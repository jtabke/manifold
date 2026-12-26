import {
  useState,
  useRef,
  useMemo,
  useLayoutEffect,
  type MutableRefObject,
} from "react";
import {
  Activity,
  ArrowUpRight,
  LockKeyhole,
  Maximize2,
  Minimize2,
  Pin,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { adaptiveCapacity } from "../adaptiveSampling";
import { designSpaceOptions } from "../designSpaceInputs";
import type { Scrub } from "../interaction/useNumberScrub";
import { liveDesignSource, type LiveSourceOptions } from "../liveDesignSource";
import type {
  EngineeringProblem,
  EngineeringProblemSettings,
} from "../engineeringProblems";
import type { Page } from "../document";
import { initialLiveRequest } from "../liveDesignInitial";
import type { LiveRequest } from "../liveDesign";
import type { LiveJob, Cell } from "../liveDesign.worker";
import { scaleUnitValue, unscaleUnitValue } from "../../notebook/scientific";
import { RelatedLiveStudy } from "./RelatedLiveStudy";
import { LiveFindings, type DiscoveryEditPort } from "./LiveFindings";
import { useLiveDiscovery } from "./useLiveDiscovery";
import type { DiscoveryPoint } from "../liveDiscovery";
import { LiveDesignMap } from "./LiveDesignMap";
import { fmt, display } from "./designFormatting";
import { useLiveProbe, useLiveField } from "./liveDesignWork";
import { studyWorkerPage } from "./studyWorkerPage";
import "../styles/liveDesign.css";
import { BranchBar, type Scope, ScopePanel } from "./BranchBar";
import { branchStorage, lastBranch } from "./liveBranchMemory";
import { BranchAssumptions } from "./BranchAssumptions";
import { useBranchComparison } from "./BranchComparison";
import { inheritView, type BranchLocation } from "../liveBranches";
import {
  discoveryStatus,
  type DiscoveryView,
  type SavedDiscovery,
} from "../savedDiscovery";

type Values = LiveRequest["inputs"];
export type LiveControls = {
  objective: string;
  scrub: (id: string, base: Scrub) => Scrub | undefined;
};
export type LiveAttention = {
  adjusting?: string;
  linked?: { region: string; panel: string; coordinates: Values };
  problem?: string;
  source?: string;
  sourceOptions?: LiveSourceOptions;
  live: LiveRequest;
  view: DiscoveryView;
  entry?: string;
  scope: Scope;
  discovery?: true;
  previewInputs?: Values;
  axes: string[];
  pin?: Values;
  field?: {
    axes: { id: string; low: number; high: number }[];
    size: number;
    budget: number;
  };
};
type Props = {
  page: Page;
  initial: string;
  resume?: LiveRequest;
  branchId?: string;
  placeSearch: (
    problem: EngineeringProblem,
    live: LiveRequest,
    view: DiscoveryView,
  ) => void;
  editDiscovery: DiscoveryEditPort;
  askBranches: (objective: string) => void;
  architectures: (problem: EngineeringProblem, stress: boolean) => void;
  draft?: EngineeringProblem;
  connect: (controls: LiveControls | undefined) => void;
  close: () => void;
  stale: boolean;
  refresh: (id: string) => void;
  showInputs: (v: Values | undefined) => void;
  attention: MutableRefObject<LiveAttention | undefined>;
  tryDesign: (inputs: Values, goal: string) => void;
  keep: (
    study: string | EngineeringProblemSettings,
    design?: { inputs: Values; name: string; stress: boolean },
  ) => void;
};
export function initializeLiveStudy(page: Page, problem: EngineeringProblem) {
  try {
    const request = initialLiveRequest(page, problem);
    const options = designSpaceOptions(page);
    const variables = problem.space.variables.map((a) => ({
      ...options.inputs.find((i) => a.id === i.id)!,
      ...a,
    }));
    const goals = [
      problem.space.objective,
      ...(problem.space.objectives ?? []),
    ].map((g) => ({ ...options.outputs.find((o) => o.id === g.id)!, ...g }));
    return { request, variables, goals, workerPage: studyWorkerPage(page) };
  } catch (e) {
    return (e as Error).message;
  }
}
type Setup = Exclude<ReturnType<typeof initializeLiveStudy>, string>;
type Axis = Setup["variables"][number];
const axisValue = (a: Axis, v: number) =>
  unscaleUnitValue(v - a.offset, a.scale);
const bound = (x: number, a: Axis) => Math.min(a.high, Math.max(a.low, x));

export function useLiveControls(
  problem: EngineeringProblem,
  variables: Axis[],
  request: LiveRequest,
  focus: DiscoveryView["focus"],
  setAxis: (a: Axis, n: number) => void,
  restore: (saved: LiveRequest, ranges: DiscoveryView["focus"]) => void,
) {
  // Keep the gesture in this study, even as the solver publishes new points.
  // A cancelled drag restores its start, including any map magnification.
  const gesture = useRef<
    { request: LiveRequest; focus: typeof focus } | undefined
  >(undefined);
  const { objective, inputs, free } = request;
  return useMemo<LiveControls>(
    () => ({
      objective,
      scrub(id, base) {
        const a = variables.find((v) => v.id === id);
        if (!a || free.includes(id)) return;
        return {
          version: problem,
          quantity: { ...base.quantity, value: inputs[id] },
          range: { low: a.low, high: a.high, step: (a.high - a.low) / 180 },
          explore(value) {
            gesture.current ??= { request, focus };
            setAxis(a, value);
          },
          finish() {
            gesture.current = undefined;
          },
          revert() {
            if (gesture.current) {
              restore(gesture.current.request, gesture.current.focus);
              gesture.current = undefined;
            }
          },
        };
      },
    }),
    [problem, request, focus, variables],
  );
}
export function LiveDesign(props: Props) {
  const { page, close, stale, refresh } = props;
  const [route, choose] = useState<{
    id: string;
    entry?: string | null;
    resume?: LiveRequest;
    seq: number;
  }>({
    id: props.initial,
    entry: props.branchId ?? (props.resume ? null : undefined),
    resume: props.resume,
    seq: 0,
  });
  const { id } = route;
  function open(id: string, request?: LiveRequest) {
    choose({
      id,
      resume: request,
      entry: request ? null : undefined,
      seq: route.seq + 1,
    });
  }
  function navigate(target: BranchLocation, resume?: LiveRequest) {
    choose({
      id: target.problem,
      entry: target.entry ?? null,
      resume,
      seq: route.seq + 1,
    });
  }
  const [full, expand] = useState(false);
  const [draft, configure] = useState({
    problem: props.draft,
    options: {} as LiveSourceOptions,
  });
  const temporary = draft.problem?.id === id;
  const problem = temporary
    ? draft.problem!
    : page.problems!.find((p) => p.id === id)!;
  const setup = useMemo(
    () => initializeLiveStudy(page, problem),
    [page, problem],
  );
  const entry = useMemo(() => {
    if (temporary) return;
    const saved =
      route.entry === undefined
        ? lastBranch(problem)
        : problem.discoveries?.find((e) => e.id === route.entry);
    if (
      saved &&
      (route.resume || discoveryStatus(page, problem, saved).status === "ready")
    )
      return saved;
  }, [page, problem, route, temporary]);
  return (
    <section
      className="ld"
      data-expanded={full || undefined}
      aria-label="Live design"
      data-canvas-controls=""
      onKeyDown={(e) => {
        if (e.key !== "Tab") e.stopPropagation();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="ld-header">
        <Activity size={17} />
        <strong>Live design</strong>
        <select
          aria-label="Live study"
          value={id}
          onChange={(e) => open(e.target.value)}
        >
          {draft.problem && (
            <option value={draft.problem.id}>
              Draft · {draft.problem.name}
            </option>
          )}
          {page.problems?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <button
          aria-label={full ? "Dock live design" : "Expand live design"}
          onClick={() => expand(!full)}
        >
          {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
        <button aria-label="Close live design" onClick={close}>
          <X size={16} />
        </button>
      </div>
      {stale ? (
        <div role="alert" className="ld-alert">
          The worksheet changed.{" "}
          <button onClick={() => refresh(id)}>Reload study</button>
        </div>
      ) : typeof setup === "string" ? (
        <div className="ld-alert" role="alert">
          {setup}
        </div>
      ) : (
        <Study
          key={route.seq}
          {...props}
          entry={entry}
          navigate={navigate}
          open={open}
          resume={route.resume}
          setup={setup}
          problem={problem}
          sourceOptions={temporary ? draft.options : undefined}
          configure={configure}
        />
      )}
    </section>
  );
}

export function useLiveSlice(
  page: Page,
  problem: EngineeringProblem,
  setup: Setup,
  request: LiveRequest,
  view: DiscoveryView,
  resolution?: number,
) {
  const { variables, goals, workerPage } = setup;
  const { order, focus, pin } = view;
  const { inputs, limits, objective, free, stress } = request;
  const held = order.filter((id) => !free.includes(id));
  const axes = held
    .slice(0, 2)
    .map((id) => ({ ...variables.find((v) => v.id === id)!, ...focus[id] }));
  const [x, y] = axes;
  const i = goals.findIndex((g) => g.id === objective),
    goal = goals[i];
  const limit = limits[objective];
  // The selected score is always optimized in its declared direction.
  // Its own limit only classifies the optimum. Other limits affect ranking.
  const direction = goal.mode === "max" ? 1 : -1;
  const otherLimits = { ...limits };
  delete otherLimits[objective];
  const searchKey = JSON.stringify({ ...request, limits: otherLimits });
  const job = useMemo<LiveJob>(
    () => ({ page: workerPage, problem, request: JSON.parse(searchKey), pin }),
    [workerPage, problem, searchKey, pin],
  );
  const meets = (s: number | null) =>
    limit === undefined || (s !== null && direction * (s - limit) >= 0);
  const probe = useLiveProbe(job);
  const reading = probe?.reading,
    result = reading?.result,
    point = result?.point;
  const score = point?.scores[i],
    reference = reading?.pin?.point.scores[i];
  const ci = point?.worstCases[i],
    event = point?.stress?.limiting[i];
  const cases = 1 + problem.space.cases.length;
  const stressPlan = stress ? problem.stress : undefined;
  const capacity = adaptiveCapacity(problem.space, stressPlan);
  const basePerCell = free.length
    ? Math.min(request.budget, stress ? 12 : 32)
    : 1;
  const baseSide = y
    ? capacity / basePerCell >= 289
      ? 17
      : capacity / basePerCell >= 81
        ? 9
        : 5
    : Math.min(65, Math.max(9, Math.floor(capacity / basePerCell)));
  const side =
    y && resolution && resolution > baseSide
      ? Math.min(13, resolution)
      : baseSide;
  const perCell =
    y && side > baseSide
      ? Math.max(1, Math.min(basePerCell, Math.floor(capacity / (side * side))))
      : basePerCell;
  // An axis move never invalidates its own field. Hold all other inputs,
  // including free-variable seeds, fixed across the entire slice.
  const slice = JSON.stringify({
    request: {
      ...job.request,
      budget: perCell,
      inputs: {
        ...inputs,
        ...Object.fromEntries(axes.map((a) => [a.id, a.low])),
      },
    },
    field: {
      axes: axes.map(({ id, low, high }) => ({ id, low, high })),
      size: side,
    },
  });
  const field = useMemo<LiveJob | undefined>(
    () => (x ? { page: workerPage, problem, ...JSON.parse(slice) } : undefined),
    [workerPage, problem, slice],
  );
  const comparison = useBranchComparison({
    page,
    workerPage,
    problem,
    request,
    parent: view.parent,
    score,
    field,
    unit: goal.unit,
  });
  const map = useLiveField(field);
  const match = result?.match && meets(result.point.scores[i]);
  const cells = useMemo(
    () =>
      (map?.cells ?? []).map((c) =>
        c && c.match && !meets(c.score) ? { ...c, match: false } : c,
      ),
    [map, limit, direction],
  );
  const samples = cells.filter((c): c is Cell => !!c);
  const passing = samples.filter((c) => c.match);
  return {
    held,
    axes,
    x,
    y,
    goal,
    limit,
    direction,
    probe,
    result,
    point,
    score,
    reference,
    ci,
    event,
    cases,
    stressPlan,
    capacity,
    perCell,
    side,
    field,
    comparison,
    map,
    match,
    cells,
    samples,
    passing,
  };
}

function Study({
  setup,
  open,
  resume,
  entry,
  navigate,
  editDiscovery,
  placeSearch,
  askBranches,
  architectures,
  showInputs,
  problem,
  attention,
  connect,
  sourceOptions,
  configure,
  tryDesign,
  keep,
  page,
}: Props & {
  setup: Setup;
  entry?: SavedDiscovery;
  navigate: (target: BranchLocation, resume?: LiveRequest) => void;
  open: (id: string, request?: LiveRequest) => void;
  problem: EngineeringProblem;
  sourceOptions?: LiveSourceOptions;
  configure: (draft: {
    problem: EngineeringProblem;
    options: LiveSourceOptions;
  }) => void;
}) {
  const { request: initial, variables, goals, workerPage } = setup;
  const memory = useMemo(
    () => (sourceOptions ? undefined : branchStorage(page, problem, entry?.id)),
    [page, problem, entry, sourceOptions],
  );
  const [restored] = useState(() => (resume ? undefined : memory?.load()));
  const start = restored?.view ?? entry?.view;
  const [request, set] = useState(
    resume ?? restored?.live ?? entry?.live ?? initial,
  );
  const [discovering, scan] = useState(!start?.paused);
  const [scope, visit] = useState<Scope>("Design");
  const [review, showReview] = useState(false);
  const [filter, setFilter] = useState("");
  const [expansion, extend] = useState<{ id: string; value: number }>();
  const [branchError, failBranch] = useState("");
  const discoveryJob = useMemo(
    () => ({ page: workerPage, problem, request }),
    [workerPage, problem, request],
  );
  const [highlight, show] = useState<{ job: LiveJob; point: DiscoveryPoint }>();
  const preview =
    discovering && highlight?.job === discoveryJob
      ? highlight.point
      : undefined;
  const [order, reorder] = useState(
    () => start?.order ?? variables.map((v) => v.id),
  );
  const [pin, pinAt] = useState<Values | undefined>(start?.pin);
  const [focus, zoom] = useState<Record<string, { low: number; high: number }>>(
    start?.focus ?? {},
  );
  const view = useMemo<DiscoveryView>(
    () => ({
      order,
      focus,
      ...(pin && { pin }),
      ...(!discovering && { paused: true }),
      ...(entry?.view?.parent && { parent: entry.view.parent }),
    }),
    [order, focus, pin, discovering, entry],
  );
  useLayoutEffect(() => {
    if (!memory) return;
    const write = () => memory.write({ live: request, view });
    window.addEventListener("pagehide", write);
    return () => {
      window.removeEventListener("pagehide", write);
      write();
    };
  }, [memory, view, request]);
  const [studyName, renameStudy] = useState(problem.name);
  const [saving, save] = useState<false | "study" | "design">(false),
    [name, rename] = useState("");
  const [error, report] = useState("");
  const { inputs, limits, objective, free, stress } = request;
  const {
    held,
    axes,
    x,
    y,
    goal,
    limit,
    direction,
    probe,
    result,
    point,
    score,
    reference,
    ci,
    event,
    cases,
    stressPlan,
    capacity,
    perCell,
    side,
    field,
    comparison,
    map,
    match,
    cells,
    samples,
    passing,
  } = useLiveSlice(page, problem, setup, request, view);
  useLayoutEffect(() => {
    showInputs(preview?.inputs ?? point?.inputs);
    return () => showInputs(undefined);
  }, [showInputs, point, preview]);
  const findings = useLiveDiscovery(
    discovering && point ? discoveryJob : undefined,
  );
  useLayoutEffect(() => {
    attention.current = {
      view,
      scope,
      entry: entry?.id,
      ...(sourceOptions
        ? { source: problem.id, sourceOptions }
        : { problem: problem.id }),
      live: request,
      ...(discovering && { discovery: true as const }),
      ...(preview && { previewInputs: preview.inputs }),
      axes: held.slice(0, 2),
      pin,
      ...(field?.field ? { field: { ...field.field, budget: perCell } } : {}),
    };
    return () => {
      attention.current = undefined;
    };
  }, [
    attention,
    view,
    scope,
    entry,
    problem,
    request,
    order,
    pin,
    field,
    sourceOptions,
    discovering,
    preview,
  ]);
  const distance = (c: Cell) =>
    axes.reduce(
      (s, a) => s + ((inputs[a.id] - c.inputs[a.id]) / (a.high - a.low)) ** 2,
      0,
    );
  const scores = samples.flatMap((c) => (c.score == null ? [] : [c.score]));
  const lo = Math.min(...scores),
    hi = Math.max(...scores);
  const nearest = passing.sort((a, b) => distance(a) - distance(b))[0];
  function update(changes: Partial<LiveRequest>) {
    report("");
    save(false);
    set({ ...request, ...changes });
  }
  function move(values: Values) {
    update({ inputs: { ...inputs, ...values } });
  }
  function setAxis(a: Axis, n: number) {
    const value = bound(n, a);
    const visible = focus[a.id];
    if (visible && (value < visible.low || value > visible.high)) zoom({});
    move({ [a.id]: value });
  }
  const controls = useLiveControls(
    problem,
    variables,
    request,
    focus,
    setAxis,
    (saved, ranges) => {
      set(saved);
      zoom(ranges);
    },
  );
  useLayoutEffect(() => {
    connect(controls);
    return () => connect(undefined);
  }, [connect, controls]);

  function applyOptions(options: LiveSourceOptions) {
    const next = liveDesignSource(page, problem.id, options);
    const seed = initialLiveRequest(page, next);
    const ids = next.space.variables.map((a) => a.id);
    const bounded = Object.fromEntries(
      next.space.variables.map((a) => [
        a.id,
        Math.max(a.low, Math.min(a.high, inputs[a.id] ?? seed.inputs[a.id])),
      ]),
    );
    configure({ problem: next, options });
    if (
      pin &&
      (order.length !== ids.length ||
        next.space.variables.some(
          (a) => !(a.id in pin) || pin[a.id] < a.low || pin[a.id] > a.high,
        ))
    )
      pinAt(undefined);
    reorder([
      ...order.filter((id) => ids.includes(id)),
      ...ids.filter((id) => !order.includes(id)),
    ]);
    zoom({});
    update({
      inputs: bounded,
      free: free.filter((id) => ids.includes(id)),
      budget: Math.min(request.budget, adaptiveCapacity(next.space)),
    });
  }
  function toggle(id: string) {
    const auto = free.includes(id);
    const next = auto ? free.filter((k) => k !== id) : [...free, id];
    if (auto && !point) return;
    zoom({});
    update({
      free: next,
      inputs: auto ? { ...inputs, [id]: point!.inputs[id] } : inputs,
      budget: Math.min(capacity, stress && next.length === 1 ? 16 : 64),
    });
  }
  function changeAxis(n: number, id: string) {
    const next = [...order],
      from = order.indexOf(id),
      to = order.indexOf(axes[n].id);
    [next[from], next[to]] = [next[to], next[from]];
    reorder(next);
    zoom({});
  }
  function magnify() {
    const bounds: typeof focus = {};
    for (const a of axes) {
      const v = variables.find((v) => v.id === a.id)!;
      const width = (a.high - a.low) / 4;
      const low = Math.max(
        v.low,
        Math.min(v.high - width, inputs[a.id] - width / 2),
      );
      const high = Math.min(v.high, low + width);
      if (
        high > low &&
        width > Number.EPSILON * Math.max(Math.abs(high), Math.abs(low)) * 100
      )
        bounds[a.id] = { low, high };
    }
    zoom(bounds);
  }
  function reset() {
    set(initial);
    pinAt(undefined);
    reorder(variables.map((a) => a.id));
    zoom({});
    save(false);
    report("");
  }
  function act(fn: () => void) {
    try {
      report("");
      fn();
    } catch (e) {
      report((e as Error).message);
    }
  }
  const saveView: DiscoveryEditPort = (study, live, edit, copySystemFrom) => {
    if ("remove" in edit)
      return editDiscovery(study, live, edit, copySystemFrom);
    const creating = typeof study !== "string";
    const previous = edit.id
      ? problem.discoveries?.find((d) => d.id === edit.id)
      : undefined;
    const parent =
      previous?.view?.parent ??
      (!previous && !sourceOptions && creating
        ? {
            problem: problem.id,
            ...(entry && { entry: entry.id }),
            live: request,
          }
        : undefined);
    const saved = creating
      ? inheritView(view, study.space, live, parent)
      : { ...view, parent: previous ? previous.view?.parent : view.parent };
    if (!saved.parent) delete saved.parent;
    editDiscovery(study, live, { ...edit, view: saved }, copySystemFrom);
  };
  function fork() {
    const name = (n: number) => "Branch " + n;
    let n = 1;
    const taken = new Set(
      problem.discoveries?.map((d) => d.name.toLowerCase()),
    );
    while (taken.has(name(n).toLowerCase())) n++;
    if (sourceOptions) {
      let j = 1;
      const base = problem.name.slice(0, 135) + " · Branch ";
      while (
        page.problems?.some(
          (p) => p.name.toLowerCase() === (base + j).toLowerCase(),
        )
      )
        j++;
      saveView({ name: base + j, space: problem.space, limits }, request, {
        name: name(n),
      });
    } else
      editDiscovery(problem.id, request, {
        name: name(n),
        view: {
          ...view,
          parent: {
            problem: problem.id,
            ...(entry && { entry: entry.id }),
            live: request,
          },
        },
      });
  }
  const scoreName =
    goal.mode === "target"
      ? "Absolute error"
      : goal.mode === "max"
        ? "Maximize"
        : "Minimize";
  const worst = ci == null ? undefined : point?.cases[ci]?.name;
  const changed = variables.some((a) => initial.inputs[a.id] !== a.value);
  const labels = Object.keys(limits).length > 0;
  const info = probe?.error || map?.error || error;

  return (
    <>
      <button
        type="button"
        className="ld-place"
        onClick={() => placeSearch(problem, request, view)}
      >
        <Pin size={14} />
        Place on canvas
      </button>
      <BranchBar
        {...{
          page,
          problem,
          request,
          view,
          entry,
          scope,
          visit,
          navigate,
          review,
        }}
        draft={!!sourceOptions}
        point={point}
        assumptions={() => {
          extend(undefined);
          setFilter("");
          showReview(!review);
          visit("Design");
        }}
        run={(fn) => {
          try {
            failBranch("");
            fn();
          } catch (e) {
            failBranch((e as Error).message);
          }
        }}
        ask={() => askBranches(objective)}
        fork={fork}
        update={(name) =>
          entry && saveView(problem.id, request, { name, id: entry.id })
        }
        architectures={() => architectures(problem, stress)}
      />
      {branchError && (
        <div role="alert" className="ld-alert">
          {branchError}
        </div>
      )}
      <div className="ld-scroll" key={scope + String(review)}>
        {review && scope === "Design" && (
          <BranchAssumptions
            expansion={expansion}
            pin={pin}
            initialFilter={filter}
            page={page}
            problem={problem}
            request={request}
            solved={point?.inputs}
            close={() => showReview(false)}
            branch={(study, live) =>
              saveView(
                study,
                live,
                { name: study.name },
                problem.system ? problem.id : undefined,
              )
            }
          />
        )}
        {scope !== "Design" && (
          <ScopePanel
            {...{ page, problem, request, scope, point, navigate, workerPage }}
            change={(id) => {
              visit("Design");
              showReview(false);
              extend(undefined);
              if (variables.some((v) => v.id === id)) {
                reorder([id, ...order.filter((k) => k !== id)]);
                zoom({});
                if (free.includes(id)) toggle(id);
              } else {
                setFilter(
                  designSpaceOptions(page).inputs.find((a) => a.id === id)
                    ?.name ?? "",
                );
                showReview(true);
              }
            }}
          />
        )}
        <div hidden={scope !== "Design"}>
          <div className="ld-row ld-top">
            <label>
              {sourceOptions && goal.mode !== "target" ? (
                <select
                  aria-label="Objective direction"
                  value={goal.mode}
                  onChange={(e) => {
                    const mode = e.target.value === "min" ? "min" : "max";
                    act(() =>
                      applyOptions({
                        ...sourceOptions,
                        modes: [
                          ...(sourceOptions.modes ?? []).filter(
                            (m) => m.id !== objective,
                          ),
                          { id: objective, mode },
                        ],
                      }),
                    );
                  }}
                >
                  <option value="max">Maximize</option>
                  <option value="min">Minimize</option>
                </select>
              ) : (
                scoreName
              )}
              <select
                aria-label="Live objective"
                value={objective}
                onChange={(e) => update({ objective: e.target.value })}
              >
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                    {g.mode === "target" ? " → " + fmt(g.target!) : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {direction === 1 ? "≥" : "≤"}
              <input
                type="number"
                step="any"
                aria-label="Goal limit"
                placeholder="No limit"
                value={limit ?? ""}
                min={goal.mode === "target" ? 0 : undefined}
                onChange={(e) => {
                  const next = { ...limits };
                  if (e.target.value === "") delete next[objective];
                  else if (e.target.validity.valid)
                    next[objective] = e.target.valueAsNumber;
                  else return;
                  update({ limits: next });
                }}
              />
              {goal.unit}
            </label>
            {problem.stress && (
              <button
                aria-pressed={stress}
                onClick={() =>
                  update({
                    stress: !stress,
                    budget: Math.min(
                      adaptiveCapacity(
                        problem.space,
                        !stress ? problem.stress : undefined,
                      ),
                      !stress && free.length === 1 ? 16 : 64,
                    ),
                  })
                }
              >
                Stress {stress ? "on" : "off"}
              </button>
            )}
            <button
              aria-label="Reset live design"
              title="Reset live design"
              onClick={reset}
            >
              <RotateCcw size={14} />
            </button>
          </div>
          {sourceOptions && (
            <LiveRanges
              page={page}
              source={problem.id}
              variables={variables}
              apply={(ranges, fixed) =>
                applyOptions({ ...sourceOptions, ranges, fixed })
              }
            />
          )}
          {sourceOptions && (
            <RelatedLiveStudy
              key={objective}
              page={page}
              workerPage={workerPage}
              problem={problem}
              objective={objective}
              unit={goal.unit}
              inputs={point?.inputs}
              open={open}
            />
          )}
          {info && (
            <div className="ld-alert" role="alert">
              {info}
            </div>
          )}
          {x && (
            <div className="ld-scale">
              <span>{scores.length ? fmt(lo) : "—"}</span>
              <input
                aria-label="Slide goal limit"
                type="range"
                step="any"
                min={scores.length ? lo : 0}
                max={scores.length ? hi : 1}
                value={
                  scores.length
                    ? Math.min(hi, Math.max(lo, limit ?? score ?? lo))
                    : 0
                }
                disabled={!(lo < hi)}
                onChange={(e) =>
                  update({
                    limits: { ...limits, [objective]: e.target.valueAsNumber },
                  })
                }
              />
              <span>{scores.length ? fmt(hi) : "—"}</span>
              <small>Sampled range</small>
            </div>
          )}
          {comparison.panel}
          <div className="ld-body">
            <div className="ld-field">
              {x ? (
                <>
                  <div className="ld-row ld-axes">
                    {axes.map((a, n) => (
                      <label key={n}>
                        {n ? "Y" : "X"}
                        <select
                          aria-label={
                            n ? "Vertical variable" : "Horizontal variable"
                          }
                          value={a.id}
                          onChange={(e) => changeAxis(n, e.target.value)}
                        >
                          {variables
                            .filter((v) => held.includes(v.id))
                            .map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    ))}
                    <button
                      aria-label="Zoom into design field"
                      onClick={magnify}
                    >
                      Zoom in
                    </button>
                    {!!Object.keys(focus).length && (
                      <button onClick={() => zoom({})}>Fit</button>
                    )}
                  </div>
                  {y ? (
                    <LiveDesignMap
                      overlay={comparison.overlay}
                      extend={
                        sourceOptions || review
                          ? undefined
                          : (n, value) => {
                              const axis = axes[n];
                              const range = variables.find(
                                (a) => a.id === axis.id,
                              )!;
                              if (value >= range.low && value <= range.high) {
                                zoom({});
                                return;
                              }
                              setFilter(axis.name);
                              extend({ id: axis.id, value });
                              showReview(true);
                            }
                      }
                      x={x}
                      y={y}
                      size={side}
                      cells={cells}
                      cursor={[inputs[x.id], inputs[y.id]]}
                      pin={pin ? [pin[x.id], pin[y.id]] : undefined}
                      finding={
                        preview
                          ? [preview.inputs[x.id], preview.inputs[y.id]]
                          : undefined
                      }
                      move={(a, b) => move({ [x.id]: a, [y.id]: b })}
                      better={direction === 1 ? "higher" : "lower"}
                    />
                  ) : (
                    <Curve
                      cells={cells}
                      size={side}
                      axis={x}
                      current={inputs[x.id]}
                      move={(value) => move({ [x.id]: value })}
                      goal={goal.name}
                    />
                  )}
                  <div className="ld-row ld-caption">
                    <span>
                      <i />
                      {passing.length}{" "}
                      {passing.length === 1 ? "match" : "matches"} ·{" "}
                      {samples.length}/{side ** axes.length} sampled
                    </span>
                    {nearest && !match && (
                      <button
                        onClick={() => {
                          update({ free: [], inputs: nearest.inputs });
                          zoom({});
                        }}
                        title="Hold all inputs at the nearest passing sample in this view"
                      >
                        Lock nearest match
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="ld-auto">
                  <Sparkles size={20} />
                  All variables are free.
                  <small>
                    Lock one to see its response or two to map a tradeoff.
                  </small>
                </div>
              )}
            </div>
            <div className="ld-summary">
              <div className="ld-outcome" aria-live="polite">
                <small>
                  Worst {goal.name}
                  {goal.mode === "target" ? " error" : ""}
                </small>
                <strong title={String(score ?? "")}>
                  {score == null ? "—" : fmt(score)} <small>{goal.unit}</small>
                </strong>
                <b data-ok={match}>
                  {!point
                    ? probe?.error
                      ? "Unavailable"
                      : "Evaluating…"
                    : point.pass === null
                      ? "Unresolved"
                      : !point.pass
                        ? "Check failed"
                        : !match
                          ? "Outside limits"
                          : labels
                            ? "Meets limits"
                            : "Checks pass"}
                </b>
                {limit !== undefined && score != null && (
                  <small>
                    {(score - limit) * direction >= 0 ? "Margin " : "Short by "}
                    {fmt(Math.abs(score - limit))} {goal.unit}
                  </small>
                )}
                <small>
                  {worst}
                  {event && event.kind !== "baseline"
                    ? " · " + event.kind + " " + event.index
                    : ""}
                </small>
              </div>
              <div className="ld-reference">
                {pin && (
                  <>
                    <small>
                      Pinned · {reference == null ? "—" : fmt(reference)}{" "}
                      {goal.unit}
                    </small>
                    {reference != null && score != null && (
                      <strong>
                        {score > reference ? "+" : ""}
                        {fmt(score - reference)} {goal.unit}
                      </strong>
                    )}
                  </>
                )}
                <div className="ld-row">
                  <button
                    disabled={!point}
                    aria-label="Pin design"
                    onClick={() => pinAt(point!.inputs)}
                  >
                    <Pin size={13} />
                    {pin ? "Replace" : "Pin design"}
                  </button>
                  {pin && (
                    <button
                      aria-label="Restore pin"
                      onClick={() => {
                        update({ inputs: pin, free: [] });
                        zoom({});
                      }}
                    >
                      Restore
                    </button>
                  )}
                </div>
              </div>
              <small>
                {cases} {cases === 1 ? "case" : "cases"}
                {stressPlan
                  ? " · " + stressPlan.ranges.length + " deviations"
                  : ""}{" "}
                · {result?.evaluations ?? "…"} tested here
              </small>
              {free.length > 0 && (
                <small>
                  Up to {perCell} trials per sample. A miss can hide a solution.
                </small>
              )}
              {free.length > 0 && request.budget < capacity && (
                <button
                  onClick={() =>
                    update({
                      budget: Math.min(
                        capacity,
                        Math.max(64, request.budget * 2),
                      ),
                    })
                  }
                >
                  Refine point
                </button>
              )}
            </div>
          </div>
          <LiveFindings
            page={page}
            problem={problem}
            request={request}
            draft={!!sourceOptions}
            enabled={discovering}
            toggle={() => {
              show(undefined);
              scan(!discovering);
            }}
            reply={probe?.error ? { error: probe.error } : findings}
            preview={(p) =>
              show(p ? { job: discoveryJob, point: p } : undefined)
            }
            load={(p) => {
              if (!pin && point) pinAt(point.inputs);
              show(undefined);
              // Bring the proposed movement onto the map, including narrow
              // transitions that would be invisible at the original scale.
              const axes = [
                ...p.changed,
                ...order.filter((id) => !p.changed.includes(id)),
              ];
              reorder(axes);
              const framing: typeof focus = {};
              for (const id of p.changed.slice(0, 2)) {
                const a = variables.find((v) => v.id === id)!;
                const from = (pin ?? point?.inputs ?? inputs)[id],
                  to = p.inputs[id];
                const radius = Math.max(
                  Math.abs(from - to),
                  (a.high - a.low) * 0.005,
                );
                if (radius < (a.high - a.low) / 4) {
                  const low = Math.max(a.low, Math.min(from, to) - radius);
                  const high = Math.min(a.high, Math.max(from, to) + radius);
                  if (
                    high > low &&
                    high - low >
                      100 *
                        Number.EPSILON *
                        Math.max(Math.abs(low), Math.abs(high))
                  )
                    framing[id] = { low, high };
                }
              }
              update({ inputs: p.inputs, free: [] });
              zoom(framing);
            }}
            replay={(d) =>
              navigate(
                { problem: problem.id, entry: d.id },
                structuredClone(d.live),
              )
            }
            edit={saveView}
            architectures={() => architectures(problem, stress)}
          />
          <div className="ld-row ld-title">
            <strong>Design inputs</strong>
            <small>
              {free.length} auto · {held.length} held
            </small>
            {free.length > 0 ? (
              <button
                disabled={!point}
                onClick={() => {
                  if (point) {
                    update({ inputs: point.inputs, free: [] });
                    zoom({});
                  }
                }}
              >
                Hold all
              </button>
            ) : (
              <button
                onClick={() => {
                  update({
                    free: variables.map((a) => a.id),
                    budget: Math.min(64, capacity),
                  });
                  zoom({});
                }}
              >
                Solve all
              </button>
            )}
            {page.contexts.length > 1 && (
              <select
                aria-label="Load variable values"
                value=""
                onChange={(e) =>
                  act(() => {
                    const c = page.contexts.find(
                      (c) => c.id === e.target.value,
                    )!;
                    const opts = designSpaceOptions({ ...page, active: c.id });
                    const values = Object.fromEntries(
                      variables.map((a) => {
                        const value = opts.inputs.find(
                          (o) => o.id === a.id && o.dimension === a.dimension,
                        )?.value;
                        if (value === undefined || value !== bound(value, a))
                          throw Error(
                            a.name +
                              " is unavailable or outside this study in " +
                              c.label +
                              ".",
                          );
                        return [a.id, value];
                      }),
                    );
                    update({ inputs: values, free: [] });
                    zoom({});
                  })
                }
              >
                <option value="" disabled>
                  Load inputs…
                </option>
                {page.contexts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          {changed && (
            <small>
              Starting values outside the study were moved to their nearest
              bounds.
            </small>
          )}
          {variables.map((a) => {
            const auto = free.includes(a.id),
              v = auto ? point?.inputs[a.id] : inputs[a.id];
            const setValue = (n: number) => setAxis(a, n);
            return (
              <div className="ld-input" key={a.id}>
                <span title={a.name}>{a.name}</span>
                <input
                  aria-label={"Adjust " + a.name}
                  type="range"
                  min={a.low}
                  max={a.high}
                  step="any"
                  disabled={auto}
                  value={v ?? inputs[a.id]}
                  onChange={(e) => setValue(e.target.valueAsNumber)}
                />
                <NumberEdit
                  key={String(v)}
                  name={a.name}
                  value={v == null ? undefined : axisValue(a, v)}
                  disabled={auto}
                  min={axisValue(a, a.low)}
                  max={axisValue(a, a.high)}
                  onCommit={(n) =>
                    setValue(scaleUnitValue(n, a.scale) + a.offset)
                  }
                />
                <small title={a.unit}>{a.unit}</small>
                <button
                  aria-label={"Auto-size " + a.name}
                  title={
                    auto
                      ? "Hold the solved value"
                      : "Let the solver change " + a.name
                  }
                  aria-pressed={auto}
                  disabled={auto && !point}
                  onClick={() => toggle(a.id)}
                >
                  {auto ? <Sparkles size={13} /> : <LockKeyhole size={13} />}
                  {auto ? "Auto" : "Held"}
                </button>
              </div>
            );
          })}
          {point && (
            <details className="ld-details">
              <summary>
                Goals and checks · {goals.length} goals ·{" "}
                {problem.space.requirements.length} checks
              </summary>
              {goals.map((g, j) => (
                <div key={g.id} className="ld-row">
                  <span>
                    {g.name}
                    {g.mode === "target" ? " error" : ""}
                  </span>
                  <b>
                    {fmt(point.scores[j])} {g.unit}
                  </b>
                  {limits[g.id] != null && (
                    <span>
                      {g.mode === "max" ? "≥" : "≤"} {fmt(limits[g.id])}
                    </span>
                  )}
                </div>
              ))}
              {point.cases.map((c, j) => (
                <div className="ld-row" key={j}>
                  <span>{c.name}</span>
                  <span>
                    {c.pass === true
                      ? "Checks pass"
                      : c.pass === false
                        ? "Failed"
                        : "Unresolved"}
                  </span>
                </div>
              ))}
              {stressPlan && (
                <small>
                  {stressPlan.samples} draws · seed {stressPlan.seed}
                  {stressPlan.corners ? " · corners included" : ""}
                </small>
              )}
            </details>
          )}
        </div>
      </div>
      <div
        className="ld-footer"
        style={scope === "Design" ? undefined : { display: "none" }}
      >
        {saving ? (
          <form
            className="ld-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (saving === "design" && (!point?.pass || !name.trim())) return;
              const study = sourceOptions
                ? { name: studyName.trim(), space: problem.space, limits }
                : problem.id;
              act(() =>
                keep(
                  study,
                  saving === "design"
                    ? { inputs: point!.inputs, name: name.trim(), stress }
                    : undefined,
                ),
              );
            }}
          >
            {sourceOptions && (
              <input
                autoFocus={saving === "study"}
                aria-label="Study name"
                value={studyName}
                placeholder="Study name"
                maxLength={160}
                onChange={(e) => renameStudy(e.target.value)}
              />
            )}
            {saving === "design" && (
              <input
                autoFocus
                aria-label="Design name"
                value={name}
                placeholder="Design name"
                maxLength={160}
                onChange={(e) => rename(e.target.value)}
              />
            )}
            <button type="button" onClick={() => save(false)}>
              Cancel
            </button>
            <button
              className="ld-save"
              disabled={
                (!!sourceOptions && !studyName.trim()) ||
                (saving === "design" && (!point?.pass || !name.trim()))
              }
            >
              {saving === "study"
                ? "Save study"
                : sourceOptions
                  ? "Save both"
                  : "Save design"}
            </button>
          </form>
        ) : (
          <div className="ld-row">
            {sourceOptions ? (
              <button
                title="Save bounds, goals and limits without saving a scenario"
                onClick={() => save("study")}
              >
                Save study
              </button>
            ) : (
              <small>Preview only · limits stay local</small>
            )}
            <button
              disabled={!point}
              onClick={() => act(() => tryDesign(point!.inputs, objective))}
            >
              Try on canvas <ArrowUpRight size={14} />
            </button>
            <button
              disabled={!point?.pass}
              title="Keep the exact inputs as a scenario. Goal limits are preferences."
              className="ld-save"
              onClick={() => save("design")}
            >
              Keep design
            </button>
          </div>
        )}
      </div>
    </>
  );
}
function NumberEdit({
  name,
  value,
  min,
  max,
  onCommit,
  disabled,
}: {
  name: string;
  value?: number;
  min: number;
  max: number;
  disabled: boolean;
  onCommit: (n: number) => void;
}) {
  const cancelled = useRef(false);
  const reset = value === undefined ? "" : String(value);
  return (
    <input
      type="number"
      step="any"
      min={min}
      max={max}
      aria-label={"Value of " + name}
      defaultValue={value === undefined ? "" : disabled ? fmt(value) : value}
      disabled={disabled}
      title={fmt(min) + " – " + fmt(max)}
      onFocus={() => {
        cancelled.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          cancelled.current = true;
          e.currentTarget.value = reset;
          e.currentTarget.blur();
        }
        if (e.key === "Enter") {
          e.currentTarget.reportValidity();
          if (e.currentTarget.validity.valid) e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        const el = e.currentTarget;
        if (cancelled.current) {
          cancelled.current = false;
          return;
        }
        if (el.value !== "" && el.validity.valid) onCommit(el.valueAsNumber);
        else el.value = reset;
      }}
    />
  );
}
export function Curve({
  cells,
  axis,
  current,
  linked,
  size,
  goal,
  move,
}: {
  cells: (Cell | undefined)[];
  axis: Axis;
  current: number;
  linked?: number;
  size: number;
  goal: string;
  move: (n: number) => void;
}) {
  const scores = cells.flatMap((c) => (c?.score == null ? [] : [c.score]));
  const low = Math.min(...scores),
    high = Math.max(...scores);
  return (
    <div className="ld-curve">
      <div className="ld-row">
        {goal}
        <small>
          {scores.length ? fmt(low) + " – " + fmt(high) : "Sampling…"}
        </small>
      </div>
      <div className="ld-bars">
        {Array.from({ length: size }, (_, j) => {
          const c = cells[j],
            v = c?.inputs[axis.id];
          const h =
            c?.score == null
              ? 0
              : 5 + (95 * (c.score - low)) / (high - low || 1);
          return (
            <button
              key={j}
              disabled={!c}
              style={{ height: h + "%" }}
              data-ok={c?.match}
              title={
                v == null
                  ? "Sampling"
                  : display(v, axis) + " · " + fmt(c!.score)
              }
              aria-label={"Inspect sample " + (j + 1)}
              onClick={() => move(v!)}
            />
          );
        })}
        {linked != null && (
          <span
            className="cs-curve-linked"
            aria-hidden="true"
            style={{
              left:
                ((0.5 +
                  ((linked - axis.low) / (axis.high - axis.low)) * (size - 1)) /
                  size) *
                  100 +
                "%",
            }}
          />
        )}
      </div>
      <input
        type="range"
        aria-label="Probe curve"
        min={axis.low}
        max={axis.high}
        step="any"
        value={current}
        onChange={(e) => move(e.target.valueAsNumber)}
      />
      <div className="ld-row">
        <small>{fmt(axisValue(axis, axis.low))}</small>
        {axis.name} · {display(current, axis)}
        <small>{fmt(axisValue(axis, axis.high))}</small>
      </div>
    </div>
  );
}

// Recover the full set of editable drivers so an inferred constant can
// be released. Authored plot constants remain outside this list.
function LiveRanges({
  variables,
  page,
  source,
  apply,
}: {
  page: Page;
  source: string;
  variables: Axis[];
  apply: (
    ranges: NonNullable<LiveSourceOptions["ranges"]>,
    fixed: string[],
  ) => void;
}) {
  const [error, report] = useState("");
  const candidates = useMemo(() => {
    const axes = liveDesignSource(page, source, { fixed: [] }).space.variables;
    const inputs = new Map(
      designSpaceOptions(page).inputs.map((a) => [a.id, a]),
    );
    return axes.map((a) => ({ ...inputs.get(a.id)!, ...a }));
  }, [page, source]);
  const active = new Map(variables.map((a) => [a.id, a]));
  const fixed = candidates.filter((a) => !active.has(a.id));
  return (
    <details
      className="ld-details ld-ranges"
      onToggle={(e) => {
        report("");
        if (!e.currentTarget.open)
          e.currentTarget.querySelector("form")?.reset();
      }}
    >
      <summary>
        Input ranges · {variables.length} adjustable
        {fixed.length > 0 && " · " + fixed.length + " fixed"}
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          try {
            const excluded: string[] = [];
            const ranges = candidates.flatMap((candidate, i) => {
              const a = active.get(candidate.id) ?? candidate;
              if (!form.has("vary" + i)) {
                excluded.push(a.id);
                return [];
              }
              const value = (edge: "low" | "high") => {
                const shown = Number(form.get(edge + i));
                return shown === axisValue(a, a[edge])
                  ? a[edge]
                  : scaleUnitValue(shown, a.scale) + a.offset;
              };
              return [{ id: a.id, low: value("low"), high: value("high") }];
            });
            apply(ranges, excluded);
            e.currentTarget.closest("details")!.open = false;
          } catch (e) {
            report((e as Error).message);
          }
        }}
      >
        <small>
          Uncheck inputs to fix them at their worksheet values, including during
          Solve all.
        </small>
        <div className="ld-bounds">
          <span>Adjustable</span>
          <span>Minimum</span>
          <span>Maximum</span>
        </div>
        <div className="ld-range-list">
          {candidates.map((candidate, i) => {
            const a = active.get(candidate.id) ?? candidate;
            return (
              <div className="ld-bounds" key={a.id + active.has(a.id)}>
                <label title={a.name}>
                  <input
                    aria-label={"Include " + a.name}
                    type="checkbox"
                    name={"vary" + i}
                    defaultChecked={active.has(a.id)}
                  />
                  <span>{a.name}</span>
                </label>
                {(["low", "high"] as const).map((edge) => (
                  <input
                    key={edge + a[edge]}
                    type="number"
                    step="any"
                    required
                    name={edge + i}
                    aria-label={
                      (edge === "low" ? "Minimum " : "Maximum ") + a.name
                    }
                    defaultValue={axisValue(a, a[edge])}
                  />
                ))}
                <small>{a.unit}</small>
              </div>
            );
          })}
        </div>
        {error && (
          <div className="ld-alert" role="alert">
            {error}
          </div>
        )}
        <div className="ld-row">
          <small>
            Values move inside new bounds. Changing inputs clears the pin.
          </small>
          <button>Apply ranges</button>
        </div>
      </form>
    </details>
  );
}
