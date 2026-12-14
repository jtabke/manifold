import { useTradeSpace } from "./useTradeSpace";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Page, RegionSession } from "../document";
import { candidatePoint } from "../candidateDesigns";
import {
  canVaryInput,
  isCurrentExploration,
  proposeValue,
  variationRange,
} from "../exploration";
import { project } from "../worksheetProjection";
import type { TrialDisplay } from "../renderers/FocusTrial";
import type { TrialSnapshot } from "./useCanvasExploration";

export type ShelfView = {
  open: boolean;
  filter: "all" | "quantity" | "equation" | "constraint";
  query: string;
  selected?: string[];
};
const initial: ShelfView = { open: false, filter: "all", query: "" };

// Start from the saved values in the working worksheet. Inputs in the previous
// trial but absent from the diff must return to the working value, not leak
// into the candidate. Keep their useful ranges and the horizontal axis.
function candidateTrial(
  page: Page,
  id: string,
  previous?: TrialSnapshot,
  referenceOnly = false,
): TrialSnapshot {
  const p = project(page);
  const values = new Map(
    candidatePoint(page, id).map(({ input, value }) => [input, value]),
  );
  const axes = previous
    ? [
        { ...previous.variation, value: previous.proposal.value },
        ...(previous.variation.others ?? []),
      ]
    : [];
  const ids = new Set([...axes.map((axis) => axis.input), ...values.keys()]);
  if (!ids.size) {
    const first =
      page.plots.find((plot) => canVaryInput(page, p, plot.input))?.input ??
      page.regions.find((r) => canVaryInput(page, p, r.id))?.id;
    if (!first) throw Error("This design has no editable worksheet inputs.");
    ids.add(first);
  }
  const [primary, ...others] = [...ids].map((input) => {
    const s = p.statements.get(input)!;
    const q = p.solved.values.get(s.name)!;
    const reference = values.get(input) ?? q.value;
    const prior = axes.find((axis) => axis.input === input);
    const value = referenceOnly ? (prior?.value ?? q.value) : reference;
    const range = prior?.range ?? variationRange(s, q);
    return {
      input,
      value,
      reference,
      focusRange: prior?.focusRange,
      range: {
        ...range,
        low: Math.min(range.low, value, reference),
        high: Math.max(range.high, value, reference),
      },
    };
  });
  const { value, ...axis } = primary;
  return {
    proposal: proposeValue(page, axis.input, value),
    variation: { ...axis, others },
  };
}

export function useCandidateShelf({
  working,
  session,
  page,
  enabled,
  snapshot,
  resume,
  display,
  update,
  busy,
  narrow,
}: {
  working: Page;
  session: RegionSession;
  page: Page;
  enabled: boolean;
  snapshot?: TrialSnapshot;
  resume: (s: TrialSnapshot) => void;
  display?: TrialDisplay;
  update: (d: TrialDisplay) => void;
  busy: () => boolean;
  narrow: () => boolean;
}) {
  const version = session.document;
  const [view, setView] = useState<ShelfView>(initial);
  const [history, setHistory] = useState<
    { trial: TrialSnapshot; display: TrialDisplay }[]
  >([]);
  const saved = useRef(new WeakSet<RegionSession["document"]>());
  const [revision, refresh] = useState(0);
  const active = !!snapshot;
  useEffect(() => {
    if (!active) {
      setHistory((h) => (h.length ? [] : h));
      saved.current = new WeakSet();
    } else if (narrow()) setView((v) => ({ ...v, open: false }));
  }, [active]);
  const ids = useMemo(
    () => [
      page.active,
      ...page.contexts
        .map((c) => c.id)
        .reverse()
        .filter(
          (id) =>
            id !== page.active &&
            (!view.selected || view.selected.includes(id)),
        ),
    ],
    [page.active, page.contexts, view.selected],
  );
  const open = enabled && view.open;
  const trade = useTradeSpace(
    page,
    ids,
    open,
    snapshot ? working : undefined,
    display?.input,
    display?.output,
  );
  const check = () => {
    if (
      session.document !== version ||
      (snapshot && !isCurrentExploration(session.state, snapshot.proposal))
    )
      throw Error("The worksheet changed. Review the design again.");
    if (busy())
      throw Error("Finish the current edit before changing candidates.");
  };
  const save = (name: string) => {
    check();
    if (!snapshot) throw Error("Start a trial before saving a candidate.");
    const inputs = [
      snapshot.proposal,
      ...(snapshot.variation.others ?? []).map((o) =>
        proposeValue(page, o.input, o.value),
      ),
    ];
    const id = session.saveScenario(
      name,
      inputs.map(({ input, text }) => ({ region: input, text })),
    );
    saved.current.add(session.document);
    setView({
      ...view,
      open: true,
      selected: view.selected && [...view.selected, id],
    });
    return id;
  };
  const explore = (id: string) => {
    check();
    const trial = candidateTrial(page, id, snapshot);
    if (snapshot && display)
      setHistory((h) => [...h, { trial: snapshot, display }]);
    resume(trial);
    update({
      input: trial.proposal.input,
      output: display?.output,
      view: display?.view,
      candidate: id,
    });
    refresh((n) => n + 1);
    if (narrow()) setView((v) => ({ ...v, open: false }));
  };
  const reference = (id: string) => {
    check();
    if (!snapshot || !display) return;
    resume(candidateTrial(page, id, snapshot, true));
    update({ ...display, referenceId: id, minimized: false });
    if (narrow()) setView((v) => ({ ...v, open: false }));
  };
  const previous = history.at(-1);
  const back =
    previous && snapshot
      ? () => {
          resume(previous.trial);
          update({ ...previous.display, minimized: false });
          refresh((n) => n + 1);
          setHistory((h) => h.slice(0, -1));
        }
      : undefined;
  return {
    open,
    trade,
    view,
    setView,
    ids,
    save,
    explore,
    back,
    revision,
    reference,
    referenceId: display?.referenceId,
    undoCandidate: saved.current.has(version) && session.canUndo,
    attention: open
      ? {
          open: true,
          scenarioIds: ids,
          ...(trade.attention ? { tradeSpace: trade.attention } : {}),
          filter: view.filter,
          query: view.query,
          ...(display?.referenceId ? { referenceId: display.referenceId } : {}),
        }
      : undefined,
  };
}
