/** View-local worksheet exploration. Accepted writes/Keep/Undo remain owned by the session. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Quantity } from "../../notebook/math";
import { project, type Page, type RegionSession } from "../document";
import {
  applyTrial,
  canVaryInput,
  previewValues,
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

type Axis = {
  input: string;
  range: VariationRange;
  focusRange?: boolean;
  reference?: number;
};
export type HeldAxis = Axis & { value: number };
type Variation = Axis & { others?: HeldAxis[] };
export type TrialSnapshot = { proposal: Exploration; variation: Variation };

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
  const [variation, setVariation] = useState<Variation>();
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
  const others = variation?.others;
  const joint = !!others?.length;
  const measurementTrial =
    !!variation && !!page.regions.find((r) => r.id === variation.input)?.source;
  // Keep explicit measurement previews on the single-input path, including
  // in Focus. Never promote a measurement into a held or searchable axis.
  const canJoin = (id: string) =>
    !measurementTrial && canVaryInput(page, accepted, id);
  const valid = isCurrentExploration(page, exploration);
  // The 1D response curve and map grid can reuse this slice while only the
  // active input moves. Always evaluate the combined design against the original.
  const slicePage = useMemo(
    () => (valid && others?.length ? previewValues(page, others) : page),
    [page, valid, others],
  );
  const trialPage = useMemo(() => {
    const preview =
      valid && others?.length
        ? previewValues(page, [exploration, ...others])
        : previewPage(page, exploration);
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
  }, [page, exploration, variation, valid, others]);
  // Compare changes only what is drawn. The controls, solver and agent keep
  // the full trial (including held inputs and any independent reference).
  const trialProjection = useMemo(() => project(trialPage), [trialPage]);
  const [peek, setComparingBaseline] = useState(false);
  const comparingBaseline = peek && valid && !!variation;
  const p = comparingBaseline ? accepted : trialProjection;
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
  function publish(
    proposal: Exploration,
    anchor?: Element,
    moving = false,
    selectInput = true,
  ) {
    proposalRef.current = proposal;
    if (anchor) previewAnchor.current = anchor;
    setGestureActive(moving);
    setLastEdit(undefined);
    if (selectInput) select(proposal.input);
    setExploration(proposal);
    message("");
  }
  const initialAxis = (input: string, initial?: number): HeldAxis => {
    const s = accepted.statements.get(input);
    const q = s && accepted.solved.values.get(s.name);
    if (!s || !q)
      throw Error("Choose a resolved assigned quantity to explore.");
    const value = initial ?? q.value;
    const range = variationRange(s, q);
    return {
      input,
      value,
      range: {
        ...range,
        low: Math.min(range.low, value),
        high: Math.max(range.high, value),
      },
      reference: variation?.reference === undefined ? undefined : q.value,
    };
  };
  // Preserve each axis's own units, range and reference when the user
  // activates another input from the panel or directly on the worksheet.
  const activate = (axis: HeldAxis, anchor?: Element, dropCurrent = false) => {
    if (!variation || !valid) return;
    const remaining = (others ?? []).filter((o) => o.input !== axis.input);
    const { others: _, ...current } = variation;
    if (!dropCurrent) remaining.push({ ...current, value: exploration.value });
    const { value, ...next } = axis;
    const proposal = proposeValue(page, axis.input, value);
    setVariation({ ...next, others: remaining });
    publish(proposal, anchor);
  };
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
        if (variation.input !== id) {
          if ((reviewScrubs || joint) && !canJoin(id)) return;
          const axis = others?.find((o) => o.input === id) ?? initialAxis(id);
          value = boundedValue(value, axis.range);
          if (reviewScrubs || joint) {
            activate({ ...axis, value }, anchor);
            setGestureActive(moving);
            return;
          }
          setVariation({ input: id, range: axis.range });
        } else value = boundedValue(value, variation.range);
      }
      publish(proposeValue(page, id, value), anchor, moving);
    } catch (e) {
      if (!joint) revertExploration();
      message((e as Error).message);
    }
  };
  const startVariation = (
    id: string,
    anchor?: Element,
    requested?: VariationRange,
    initial?: number,
    design?: { reference?: number; others?: HeldAxis[] },
  ) => {
    if (bound(id) || (variation?.input === id && exploration)) return;
    if ((variation && (reviewScrubs || joint)) || design?.others?.length) {
      if (!canJoin(id)) return;
    } else if (!canVaryInput(page, accepted, id, "standalone")) return;
    const axis =
      others?.find((o) => o.input === id) ?? initialAxis(id, initial);
    if (variation && (reviewScrubs || joint)) {
      activate(axis, anchor);
      return;
    }
    previewAnchor.current = anchor;
    const range = requested ?? axis.range;
    const value = boundedValue(axis.value, range);
    setVariation({ input: id, range, focusRange: !!requested, ...design });
    publish(proposeValue(page, id, value), anchor);
  };
  // Bring a local map probe into the design without changing the saved
  // probe or discarding other trial inputs. Keep every previous reference.
  const trialFromProbe = (
    points: { input: string; value: number }[],
    pull?: { low: number; high: number; anchor: Element },
  ) => {
    if (
      session.document !== version ||
      (exploration && !valid) ||
      gestureActive
    )
      throw Error("The worksheet changed. Review the point again.");
    if (!points.length) throw Error("Choose a point on the map.");
    previewValues(page, points);
    const byId = new Map(others?.map((axis) => [axis.input, axis]));
    if (variation && valid) {
      const { others: _, ...axis } = variation;
      byId.set(axis.input, { ...axis, value: exploration.value });
    }
    for (const { input, value } of points) {
      const axis = byId.get(input) ?? initialAxis(input, value);
      const range =
        pull && !byId.has(input)
          ? { ...axis.range, low: pull.low, high: pull.high }
          : axis.range;
      byId.set(input, {
        ...axis,
        value,
        range: {
          ...range,
          low: Math.min(range.low, value),
          high: Math.max(range.high, value),
        },
      });
    }
    const { value, ...axis } = byId.get(points[0].input)!;
    byId.delete(axis.input);
    setVariation({ ...axis, others: [...byId.values()] });
    publish(proposeValue(page, axis.input, value), pull?.anchor, false, !pull);
  };
  const removeAxis = (id: string) => {
    if (!variation || !others?.length) return;
    if (id === variation.input) activate(others[0], undefined, true);
    else
      setVariation({
        ...variation,
        others: others.filter((o) => o.input !== id),
      });
  };
  const referenceAction = (action: "set" | "clear" | "recall") => {
    if (!variation || !valid) return;
    const change = (a: HeldAxis) => {
      const { input, value, reference } = a;
      if (action === "recall")
        return { ...a, value: reference ?? initialAxis(input).value };
      return { ...a, reference: action === "set" ? value : undefined };
    };
    const { value, ...next } = change({
      ...variation,
      value: exploration.value,
    });
    setVariation({ ...next, others: others?.map(change) });
    if (action === "recall")
      publish(proposeValue(page, variation.input, value));
  };
  const scrubFor = (id: string): Scrub | undefined => {
    const s = p.statements.get(id),
      q = s && p.solved.values.get(s.name);
    if (
      !scrubEnabled ||
      (variation &&
        variation.input !== id &&
        (reviewScrubs || joint) &&
        !canJoin(id)) ||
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
      range:
        variation?.input === id
          ? variation.range
          : others?.find((o) => o.input === id)?.range,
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
  const finishDesign = (keep: boolean, output?: string) => {
    if (!others?.length || !valid) return;
    try {
      const proposals = [
        exploration,
        ...others.map((o) => proposeValue(page, o.input, o.value)),
      ];
      const context = applyTrial(session, proposals, keep);
      if (context && output)
        compare({ context, output, input: exploration.input });
      revertExploration();
      setLastEdit(undefined);
      message(
        keep
          ? "Alternative preserved. The baseline is unchanged."
          : "Design accepted. Undo restores all inputs.",
      );
    } catch (e) {
      message((e as Error).message);
    }
  };
  const acceptExploration = () =>
    joint ? finishDesign(false) : applyProposal(exploration);
  const keepExploration = (selectedOutput?: string) => {
    if (joint) return finishDesign(true, selectedOutput);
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
    measurementTrial,
    slicePage,
    snapshot:
      valid && variation ? { proposal: exploration, variation } : undefined,
    resumeTrial: (snapshot: TrialSnapshot) => {
      if (!isCurrentExploration(session.state, snapshot.proposal))
        throw Error("The worksheet changed. Open the design again.");
      previewAnchor.current = undefined;
      setVariation(snapshot.variation);
      publish(snapshot.proposal);
    },
    referenceAction,
    trialFromProbe,
    removeAxis,
    gestureActive,
    lastEdit,
    working: comparingBaseline ? page : trialPage,
    p,
    trialPage,
    trialProjection,
    comparingBaseline,
    setComparingBaseline,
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
