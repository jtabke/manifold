import {
  robustTrial,
  type RobustSearchRequest,
  type AssumptionRequest,
} from "../robustSearch";
import type { RobustnessDraft } from "../renderers/robustnessWork";
import type { RobustnessRequest } from "../candidateRobustness";
import type { BoundaryRequest } from "../jointBoundary";
import type { JointRequest } from "../jointTarget";
import { useTradeSpace } from "./useTradeSpace";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Page, RegionSession } from "../document";
import type { TradeScope } from "../candidateTradeSpace";
import { candidatePoint } from "../candidateDesigns";
import {
  canVaryInput,
  isCurrentExploration,
  proposeValue,
  previewValues,
  variationRange,
} from "../exploration";
import { ancestors, project } from "../worksheetProjection";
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
  id: string | Record<string, number>,
  previous?: TrialSnapshot,
  referenceOnly = false,
  driver?: string,
  source?: Page,
): TrialSnapshot {
  const p = project(page);
  const from = source && project(source);
  const values = new Map(
    typeof id === "string"
      ? candidatePoint(page, id).map(
          ({ input, value }) => [input, value] as const,
        )
      : Object.entries(id),
  );
  const axes = previous
    ? [
        { ...previous.variation, value: previous.proposal.value },
        ...(previous.variation.others ?? []),
      ]
    : [];
  const ids = new Set([
    ...(driver ? [driver] : []),
    ...axes.map((axis) => axis.input),
    ...values.keys(),
  ]);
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
    const assignment = values.get(input) ?? q.value;
    const reference = from?.solved.values.get(s.name)?.value ?? assignment;
    const prior = axes.find((axis) => axis.input === input);
    const value = referenceOnly ? (prior?.value ?? q.value) : assignment;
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
  activate,
  trialFromProbe,
  ask,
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
  activate: (id: string) => void;
  trialFromProbe: (points: { input: string; value: number }[]) => void;
  ask: (ids: string[], question: string) => boolean;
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
  // The continuously dragged target belongs to the local graph. Inspection
  // reads the latest committed frame without re-rendering the whole canvas.
  const target = useRef<TrialDisplay["target"]>(undefined);
  const sensitivity = useRef<
    (JointRequest & { groups: JointRequest["inputs"][] }) | undefined
  >(undefined);
  const boundary = useRef<
    | { request: BoundaryRequest; point?: { value: number; metric: string } }
    | undefined
  >(undefined);
  const assumptions = useRef<AssumptionRequest | undefined>(undefined);
  const robustRequest = useRef<RobustSearchRequest | undefined>(undefined);
  const robustness = useRef<RobustnessRequest | undefined>(undefined);
  const [variations, editVariations] = useState<RobustnessDraft>();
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
  const explore = (
    id: string | Record<string, number>,
    primary?: string,
    optimization?: RobustSearchRequest,
  ) => {
    check();
    if (primary && !canVaryInput(page, project(page), primary))
      throw Error("Choose an editable input.");
    if (id === "trial") {
      if (!primary || !display || !snapshot)
        throw Error("Select the live trial again.");
      activate(primary);
      update({ ...display, input: primary, minimized: false });
      if (narrow()) setView((v) => ({ ...v, open: false }));
      return;
    }
    if (typeof id !== "string")
      previewValues(
        page,
        Object.entries(id).map(([input, value]) => ({ input, value })),
      );
    const trial = candidateTrial(
      page,
      id,
      snapshot,
      false,
      primary ?? (typeof id === "string" ? undefined : Object.keys(id)[0]),
      optimization
        ? optimization.from === "trial"
          ? working
          : { ...page, active: optimization.from }
        : undefined,
    );
    if (snapshot && display)
      setHistory((h) => [...h, { trial: snapshot, display }]);
    resume(trial);
    update({
      input: trial.proposal.input,
      output: optimization?.output ?? display?.output,
      view: optimization ? "Plot" : display?.view,
      ...(optimization && optimization.from !== "trial"
        ? { referenceId: optimization.from }
        : {}),
      candidate: typeof id === "string" ? id : undefined,
    });
    trade.select("trial");
    refresh((n) => n + 1);
    if (narrow()) setView((v) => ({ ...v, open: false }));
  };
  const tryRobust = (
    request: RobustSearchRequest,
    option: Parameters<typeof robustTrial>[2],
    driver = request.inputs[0].input,
  ) => {
    check();
    if (
      (robustRequest.current !== request && assumptions.current !== request) ||
      trade.selectedId !== request.from
    )
      throw Error("Review the current design before trying this option.");
    const points = robustTrial(
      page,
      request,
      option,
      snapshot ? working : undefined,
    );
    explore(
      Object.fromEntries(points.map((p) => [p.input, p.value])),
      driver,
      request,
    );
  };
  const investigate = (
    scope?: TradeScope,
    checkId?: string,
    id?: string,
    inputs?: Record<string, number>,
  ) => {
    if (inputs) explore(inputs);
    trade.investigate(scope, checkId, inputs ? "trial" : id);
    setView((v) => ({ ...v, open: true }));
  };
  const tryTarget = (
    points: { input: string; value: number }[],
    draft: NonNullable<TrialDisplay["target"]>,
  ) => {
    check();
    if (
      !snapshot ||
      !display ||
      display.view !== "Target" ||
      target.current !== draft
    )
      throw Error("Review the current target before trying this change.");
    const output = "goals" in draft ? draft.goals[0].output : draft.output;
    // If the primary outcome is held fixed, keep its trial axis visible.
    // Otherwise open the curve for the first free input that drives it.
    const drivers = new Set(ancestors(project(working), output));
    const first = points.find((p) => drivers.has(p.input)) ?? snapshot.proposal;
    trialFromProbe([first, ...points.filter((p) => p.input !== first.input)]);
    setHistory((h) => [
      ...h,
      {
        trial: snapshot,
        display: {
          ...display,
          target: draft,
          comparisons: sensitivity.current?.groups,
          boundary: boundary.current && {
            axis: boundary.current.request.axis,
            samples: boundary.current.request.samples,
            ...boundary.current.point,
          },
        },
      },
    ]);
    update({
      ...display,
      input: first.input,
      output,
      view: "Plot",
      target: undefined,
      minimized: false,
    });
    trade.select("trial");
    refresh((n) => n + 1);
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
    target,
    sensitivity,
    boundary,
    tryTarget,
    tryRobust,
    robustRequest,
    assumptions,
    robustness,
    variations,
    editVariations,
    page,
    working,
    trade,
    view,
    setView,
    ids,
    save,
    explore,
    investigate,
    ask: (ids: string[], question: string) => {
      if (ask(ids, question) && display)
        update({ ...display, minimized: true });
    },
    back,
    revision,
    reference,
    referenceId: display?.referenceId,
    undoCandidate: saved.current.has(version) && session.canUndo,
    attention: open
      ? {
          open: true,
          scenarioIds: ids,
          selected: trade.selectedId,
          ...(trade.attention ? { tradeSpace: trade.attention } : {}),
          filter: view.filter,
          query: view.query,
          ...(display?.referenceId ? { referenceId: display.referenceId } : {}),
        }
      : undefined,
  };
}
