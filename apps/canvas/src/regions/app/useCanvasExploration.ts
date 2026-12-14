/** View-local worksheet exploration. Accepted writes/Keep/Undo remain owned by the session. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Quantity } from "../../notebook/math";
import { project, type Page, type RegionSession } from "../document";
import {
  proposeValue,
  isCurrentExploration,
  previewPage,
  responseFor,
  boundedValue,
  variationRange,
  worksheetScrub,
  type Exploration,
  type VariationRange,
} from "../exploration";
import { affectedRows } from "../worksheetProjection";
import type { Scrub } from "../renderers/Interactions";

type Options = {
  session: RegionSession;
  page: Page;
  accepted: ReturnType<typeof project>;
  explicit: boolean;
  reviewScrubs: boolean;
  scrubEnabled: boolean;
  select: (id: string) => void;
  message: (text: string) => void;
  compare: (value: { context: string; output: string; input?: string }) => void;
};

export function useCanvasExploration({
  session,
  page,
  accepted,
  explicit,
  reviewScrubs,
  scrubEnabled,
  select,
  message,
  compare,
}: Options) {
  const [exploration, setExploration] = useState<Exploration>();
  const [variation, setVariation] = useState<{
    input: string;
    range: VariationRange;
    focusRange?: boolean;
  }>();
  const proposalRef = useRef<Exploration | undefined>(undefined);
  const previewAnchor = useRef<Element | undefined>(undefined);
  const [gestureActive, setGestureActive] = useState(false);
  const [lastEdit, setLastEdit] = useState<{
    page: typeof page;
    before: typeof page;
    previous: Quantity;
    input: string;
    anchor?: Element;
  }>();
  const version = session.document;
  const working = useMemo(() => {
    const preview = previewPage(page, exploration);
    if (preview === page || !variation?.focusRange) return preview;
    // Scope an offered domain to this preview. Accept only the chosen input,
    // preserving the worksheet's saved plot bounds on both Accept and Cancel.
    const { low, high } = variation.range;
    return {
      ...preview,
      plots: preview.plots.map((plot) =>
        plot.input === variation.input ? { ...plot, low, high } : plot,
      ),
    };
  }, [page, exploration, variation]);
  const p = useMemo(() => project(working), [working]);
  const immediate = !explicit && !variation;
  function revertExploration() {
    proposalRef.current = undefined;
    setExploration(undefined);
    setGestureActive(false);
    setVariation(undefined);
  }
  useEffect(() => {
    if (exploration && !isCurrentExploration(page, exploration)) {
      revertExploration();
    }
  }, [page, exploration]);
  const bound = (id: string) =>
    page.regions.some((r) => r.id === id && r.indexedBinding);
  const exploreValue = (
    id: string,
    value: number,
    anchor?: Element,
    moving = true,
  ) => {
    if (bound(id)) return;
    try {
      if (session.document !== version)
        throw Error("The worksheet changed. Try again.");
      if (session.foundation.preview()) session.cancelPreview();
      if (variation) {
        const statement = accepted.statements.get(id);
        const quantity =
          statement && accepted.solved.values.get(statement.name);
        if (!statement || !quantity)
          throw Error("Choose a resolved assigned quantity to explore.");
        const range =
          variation.input === id
            ? variation.range
            : variationRange(statement, quantity);
        if (variation.input !== id) setVariation({ input: id, range });
        value = boundedValue(value, range);
      }
      const proposal = proposeValue(page, id, value);
      proposalRef.current = proposal;
      if (anchor) previewAnchor.current = anchor;
      setGestureActive(moving);
      setLastEdit(undefined);
      select(id);
      setExploration(proposal);
      message("");
    } catch (e) {
      revertExploration();
      message((e as Error).message);
    }
  };
  const startVariation = (
    id: string,
    anchor?: Element,
    requested?: VariationRange,
    initial?: number,
  ) => {
    if (bound(id) || (variation?.input === id && exploration)) return;
    const statement = accepted.statements.get(id);
    const quantity = statement && accepted.solved.values.get(statement.name);
    if (
      !statement ||
      !quantity ||
      accepted.kinds[id] !== "quantity" ||
      accepted.errors.has(id)
    )
      return;
    previewAnchor.current = anchor;
    const defaults = variationRange(statement, quantity);
    const range =
      requested ??
      (initial === undefined
        ? defaults
        : {
            ...defaults,
            low: Math.min(defaults.low, initial),
            high: Math.max(defaults.high, initial),
          });
    setVariation({ input: id, range, focusRange: !!requested });
    exploreValue(
      id,
      initial ??
        (requested ? boundedValue(quantity.value, range) : quantity.value),
      anchor,
    );
    setGestureActive(false);
  };
  const scrubFor = (id: string): Scrub | undefined => {
    const s = p.statements.get(id),
      q = s && p.solved.values.get(s.name);
    if (
      !scrubEnabled ||
      bound(id) ||
      !s ||
      !q ||
      p.kinds[id] !== "quantity" ||
      p.errors.has(id)
    )
      return;
    return {
      quantity: q,
      version,
      worksheet: worksheetScrub(s, q),
      range: variation?.input === id ? variation.range : undefined,
      explore: (value, anchor) => exploreValue(id, value, anchor),
      finish: reviewScrubs ? finishAsTrial : finishValue,
      revert: revertExploration,
    };
  };
  const applyProposal = (proposal?: Exploration) => {
    if (!isCurrentExploration(session.state, proposal)) {
      revertExploration();
      return;
    }
    if (proposal.text === accepted.texts[proposal.input]) {
      revertExploration();
      return;
    }
    const projection = project(previewPage(page, proposal));
    const invalid = () => {
      if (!projection.errors.size) return false;
      const affected = affectedRows(projection, [proposal.input]);
      return [...projection.errors.keys()].some((id) => affected.has(id));
    };
    if (invalid()) {
      if (immediate) {
        revertExploration();
        message("Undefined result. The value was restored.");
      }
      return;
    }
    const name = accepted.statements.get(proposal.input)?.name;
    const previous = name && accepted.solved.values.get(name);
    const result = session.write(proposal.input, proposal.text);
    if (result.ok) {
      if (previous)
        setLastEdit({
          page: session.state,
          before: page,
          previous,
          input: proposal.input,
          anchor: previewAnchor.current,
        });
      revertExploration();
    } else {
      revertExploration();
      message(result.error || "Could not change this value.");
    }
  };
  function finishValue() {
    setGestureActive(false);
    if (immediate) applyProposal(proposalRef.current);
  }
  // Promote a completed direct manipulation into the existing temporary
  // variation. Ordinary editing and model slider transactions stay separate.
  function finishAsTrial() {
    setGestureActive(false);
    const proposal = proposalRef.current;
    if (variation || !isCurrentExploration(page, proposal)) return;
    const statement = accepted.statements.get(proposal.input);
    const quantity = statement && accepted.solved.values.get(statement.name);
    if (!statement || !quantity) return revertExploration();
    const range = variationRange(statement, quantity);
    setVariation({
      input: proposal.input,
      range: {
        ...range,
        low: Math.min(proposal.value, range.low),
        high: Math.max(proposal.value, range.high),
      },
    });
  }
  const acceptExploration = () => applyProposal(exploration);
  const keepExploration = (selectedOutput?: string) => {
    if (!isCurrentExploration(page, exploration)) {
      revertExploration();
      return;
    }
    try {
      const input = exploration.input;
      const context = session.keepAlternative(
        input,
        exploration.text,
        exploration,
      );
      const output = selectedOutput ?? responseFor(page, input)?.output;
      if (output) compare({ context, output, input });
      revertExploration();
      setLastEdit(undefined);
      message(
        "Alternative preserved. The baseline is unchanged; switch scenarios to compare.",
      );
    } catch (e) {
      message((e as Error).message);
    }
  };
  const setInput = (id: string, value: number, anchor?: Element) => {
    if (scrubEnabled) exploreValue(id, value, anchor);
    else {
      try {
        const proposal = proposeValue(page, id, value);
        const result = session.write(id, proposal.text);
        if (!result.ok) message(result.error || "Could not change this input.");
      } catch (e) {
        message((e as Error).message);
      }
    }
  };

  return {
    exploration,
    variation,
    gestureActive,
    lastEdit,
    working,
    p,
    anchor: previewAnchor.current,
    revertExploration,
    exploreValue,
    startVariation,
    scrubFor,
    finishValue,
    finishAsTrial,
    acceptExploration,
    keepExploration,
    setInput,
    clearRecovery: () => setLastEdit(undefined),
    changeRange: (range: VariationRange) => {
      if (variation) setVariation({ ...variation, range });
    },
  };
}
