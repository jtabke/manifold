import type { SearchMetric } from "./SeekOnCanvas";
import { useLinkedProbe, LinkedProbe, type CanvasLink } from "./LinkedProbe";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  GitBranch,
  Link2,
  Unlink,
  ChevronDown,
  Crosshair,
  Crown,
  Grid3x3,
  Pin,
  RotateCcw,
  SlidersHorizontal,
  ScanSearch,
  Save,
  Sparkles,
  Pause,
  Play,
  Zap,
} from "lucide-react";
import {
  CanvasSearchAnalytics,
  type SearchCardMode,
} from "./CanvasSearchAnalytics";
import { optimizeAllVariables, type OptimizeSummary } from "../searchAnalysis";
import { SearchPieMenu, type PieAction } from "./SearchPieMenu";
import type { Page } from "../document";
import {
  linkSearch,
  probeSearch,
  searchCoordinates,
  sharedSearchInputs,
  resolveSearchPanel,
  type SearchPanel,
} from "../searchPanel";
import type { SearchEdit } from "../canvasSearchEdits";
import { branchStudy } from "../branchAssumptions";
import { analyzeBudgetBreakdown } from "../architectureTrade";
import { findInverseLevers, type InverseLever } from "../inverseLevers";
import type { LiveRequest } from "../liveDesign";
import type { EngineeringProblem } from "../engineeringProblems";
import type { DiscoveryView } from "../savedDiscovery";
import { sameJson } from "../immutableJson";
import { branchContext, inheritView } from "../liveBranches";
import { useLiveDiscovery } from "./useLiveDiscovery";
import { SearchAdjustment } from "./SearchAdjustment";
import { project } from "../worksheetProjection";
import { measurementUnit } from "../dataSources";
import { responseQuantity } from "../responsePlot";
import { same } from "../../notebook/math";
import { CanvasDrivers } from "./CanvasDrivers";
import { CanvasSearchField } from "./CanvasSearchField";
import {
  Curve,
  initializeLiveStudy,
  useLiveSlice,
  useLiveControls,
  type LiveAttention,
} from "./LiveDesign";
import { fmt, display } from "./designFormatting";
import "../styles/canvasSearch.css";

export const SearchActions = createContext<
  | {
      compact: boolean;
      lens?: "design" | "heat" | "flow" | "concepts";
      leaderRegion?: string;
      probes: Map<string, CanvasLink>;
      seek?: SearchMetric;
      arrived: () => void;
      link?: CanvasLink;
      setLink?: React.Dispatch<React.SetStateAction<CanvasLink | undefined>>;
      liveTrial?: { source: string; inputs: Record<string, number> };
      broadcastTrial?: (trial?: {
        source: string;
        inputs: Record<string, number>;
      }) => void;
      baselinePage?: Page;
      commitInputs?: (inputs: Record<string, number>, label?: string) => void;
      highlightedId?: string;
      ask?: (region: string, prompt: string) => void;
      commit: (edit: SearchEdit) => void;
      inspect: (
        region: string,
        panel: string,
        attention: LiveAttention | undefined,
        active?: boolean,
      ) => void;
    }
  | undefined
>(undefined);

type Props = { page: Page; panel: SearchPanel; region?: string };
// Defer off-screen studies until the user approaches them. After the first
// visit, panning away must not clear a draft or restart a costly field.
export function CanvasSearch(props: Props) {
  const [seen, show] = useState(false);
  const placeholder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (seen || !placeholder.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) show(true);
      },
      { rootMargin: "240px" },
    );
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [seen]);
  return seen ? (
    <ReadySearch {...props} />
  ) : (
    <div className="cs-search" ref={placeholder}>
      Preparing plot…
    </div>
  );
}
function ReadySearch({ page, panel, region }: Props) {
  const { problem, live, entry, issue, status } = useMemo(
    () => resolveSearchPanel(page, panel),
    [page, panel],
  );
  const previous = useRef<Page | undefined>(undefined);
  const setup = useMemo(() => {
    if (!problem || !live) return;
    const next = initializeLiveStudy(page, problem);
    // Moving another plot changes page identity but leaves solver inputs intact.
    if (
      typeof next !== "string" &&
      previous.current &&
      sameJson(previous.current, next.workerPage)
    )
      next.workerPage = previous.current;
    return next;
  }, [page, problem, live]);
  useEffect(() => {
    previous.current =
      setup && typeof setup !== "string" ? setup.workerPage : undefined;
  }, [setup]);
  if (!problem || !live || !setup || typeof setup === "string")
    return (
      <p>
        {issue || (typeof setup === "string" ? setup : "Search unavailable")}
      </p>
    );
  const view = entry?.view ?? {
    order: problem.space.variables.map((v) => v.id),
    focus: {},
  };
  return (
    <Experiment
      key={JSON.stringify([
        problem.id,
        panel.entry,
        live,
        view,
        problem.space,
        page.active,
      ])}
      {...{ page, panel, region, problem, live, view, setup }}
      stale={status === "stale"}
    />
  );
}

function Experiment({
  page,
  panel,
  region,
  problem,
  live,
  view: initial,
  setup,
  stale,
}: Props & {
  problem: EngineeringProblem;
  live: LiveRequest;
  view: DiscoveryView;
  setup: Exclude<ReturnType<typeof initializeLiveStudy>, string>;
  stale: boolean;
}) {
  const actions = useContext(SearchActions);
  const [request, setRequest] = useState(live);
  const set = (next: LiveRequest) => {
    setRequest(next);
    if (next.inputs !== request.inputs) {
      actions?.broadcastTrial?.({ source: problem.name, inputs: next.inputs });
    }
  };
  const [view, frame] = useState(initial);
  const [adjusting, adjust] = useState<string>();
  const [drivers, open] = useState<string>();
  const [pie, setPie] = useState<{
    x: number;
    y: number;
    releaseKey?: string;
  }>();
  const [modalTarget, setModalTarget] = useState<{
    startLimit?: number;
    startValue: number;
    startX?: number;
    typed: string;
  }>();
  const [cardMode, setCardMode] = useState<SearchCardMode>("map");
  const [resolution, setResolution] = useState<number>();
  const [optSummary, setOptSummary] = useState<OptimizeSummary>();
  const [previewLever, setPreviewLever] = useState<InverseLever>();
  const [leverState, setLeverState] = useState<{
    key: string;
    items: InverseLever[];
  }>();
  const cardRef = useRef<HTMLDivElement>(null);
  const pointerPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const seek = actions?.seek;
  useEffect(() => {
    if (!seek || seek.region !== region || seek.panel !== panel.id) return;
    open(undefined);
    adjust(seek.metric);
    actions?.arrived();
  }, [seek, region, panel.id]);
  const [error, report] = useState("");
  const { inputs, objective } = request;
  const { variables, goals, workerPage } = setup;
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
    side,
    field,
    comparison,
    map,
    match,
    cells,
    samples,
    passing,
    perCell,
  } = useLiveSlice(page, problem, setup, request, view, resolution);
  const leverKey = useMemo(
    () =>
      !match && result && !view.paused
        ? JSON.stringify([problem.id, request, result.point.scores])
        : "",
    [match, result, view.paused, problem.id, request],
  );
  useEffect(() => {
    if (!leverKey || !result) {
      setPreviewLever(undefined);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        // useLiveSlice omits request.limits[objective] from result.match so
        // scrubbing the limit reuses the probe; pass the true limit-checked match.
        const items = findInverseLevers(workerPage, problem, request, {
          ...result,
          match: !!match,
        });
        if (!cancelled) setLeverState({ key: leverKey, items });
      } catch {
        if (!cancelled) setLeverState({ key: leverKey, items: [] });
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [leverKey, workerPage, problem, request, result]);
  const levers =
    leverKey && leverState?.key === leverKey ? leverState.items : [];
  const budgetBreakdown = useMemo(() => {
    try {
      return analyzeBudgetBreakdown(page, problem, request);
    } catch {
      return null;
    }
  }, [page, problem, request]);
  const hasClosedLoop = !!page.closures?.some((c) => c.enabled !== false);
  const texts = useMemo(() => project(page).texts, [page]);
  const checkLabels = useMemo(
    () => problem.space.requirements.map((id) => texts[id] ?? id),
    [problem.space.requirements, texts],
  );
  const focusCheck = useMemo(() => {
    if (!adjusting) return undefined;
    const idx = problem.space.requirements.indexOf(adjusting);
    return idx >= 0 ? idx : undefined;
  }, [adjusting, problem.space.requirements]);
  const job = useMemo(
    () => ({ page: workerPage, problem, request }),
    [workerPage, problem, request],
  );
  const reply = useLiveDiscovery(point && !view.paused ? job : undefined);
  const data = reply && "result" in reply ? reply.result : undefined;
  const better = data?.improvements[0];
  const risk = data?.risks[0];
  const finding = better ?? risk?.outside;
  const context = useMemo(
    () => branchContext(page, problem, request, point?.inputs, ci),
    [page, problem, request, point, ci],
  );
  const edge = context.bounds[0];
  const worst = context.cases.find((c) => c.limiting);
  const warning =
    error ||
    probe?.error ||
    map?.error ||
    (reply && "error" in reply && reply.error);
  const dirty = !sameJson(request, live) || !sameJson(initial, view);
  const goalDisp = useMemo(() => {
    const raw = page.regions.find((r) => r.id === goal.id)?.displayUnit?.trim();
    if (raw) {
      try {
        const u = measurementUnit(raw);
        const q = responseQuantity(project(page), goal.id);
        if (q && same(u.dimension, q.dimension)) {
          return {
            unit: raw === "degC" ? "°C" : raw,
            scale: u.absolute ? 1 : u.value,
            offset: u.absolute ? 273.15 : 0,
          };
        }
      } catch {
        /* fall back to canonical goal unit */
      }
    }
    return { unit: goal.unit, scale: 1, offset: 0 };
  }, [page, goal.id, goal.unit]);
  const toGoalDisplay = (v: number) => (v - goalDisp.offset) / goalDisp.scale;
  const fromGoalDisplay = (v: number) => v * goalDisp.scale + goalDisp.offset;
  const fmtScore = (v: number) => fmt(toGoalDisplay(v));
  const dispUnit = goalDisp.unit;
  const vals = samples.flatMap((c) => (c.score == null ? [] : [c.score]));
  const low = Math.min(...vals),
    high = Math.max(...vals);
  const origin = region ? { region, panel: panel.id } : undefined;
  const change = (next: LiveRequest) => {
    set(next);
    frame(inheritView(view, problem.space, next, view.parent));
    report("");
  };
  const reset = () => {
    set(live);
    frame(initial);
    report("");
    open(undefined);
  };
  function commit(
    kind: "save" | "fork",
    alternative?: Extract<SearchEdit, { kind: "fork" }>["alternative"],
    at?: { x: number; y: number },
  ) {
    if (!actions || !origin)
      throw Error("Finish the worksheet trial before branching.");
    try {
      const edit = { origin, problem, trial: { live: request, view } };
      actions.commit(
        kind === "save"
          ? { ...edit, kind }
          : { ...edit, kind, alternative, ...(at && { at }) },
      );
      open(undefined);
      report("");
    } catch (e) {
      report((e as Error).message);
    }
  }
  function target(value?: number, id = objective) {
    if (
      value !== undefined &&
      (!Number.isFinite(value) ||
        (goals.find((g) => g.id === id)?.mode === "target" && value < 0))
    )
      return;
    const limits = { ...request.limits };
    if (value === undefined) delete limits[id];
    else limits[id] = value;
    set({ ...request, limits });
  }
  function axis(slot: number, id: string) {
    const order = [...view.order];
    const from = order.indexOf(id),
      to = order.indexOf(axes[slot].id);
    [order[from], order[to]] = [order[to], order[from]];
    frame({ ...view, order, focus: {} });
  }
  function axisControl(i: number) {
    const a = axes[i];
    const value = display(inputs[a.id], a);
    const caption = (
      <>
        {a.name} <b>{value}</b>
      </>
    );
    if (held.length < 2) return caption;
    return (
      <label className="cs-axis" title={"Change " + a.name + " · " + value}>
        {caption}
        <ChevronDown size={12} />
        <select
          aria-label={i ? "Vertical variable" : "Horizontal variable"}
          value={a.id}
          onChange={(e) => axis(i, e.target.value)}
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
    );
  }
  const position = (v?: LiveRequest["inputs"]): [number, number] | undefined =>
    v && x && y ? [v[x.id], v[y.id]] : undefined;
  const link = actions?.link;
  const setLink = actions?.setLink;
  const linked =
    !!link && link.source.region === region && link.source.panel === panel.id;
  const controls = useLiveControls(
    problem,
    variables,
    request,
    view.focus,
    (a, value) => {
      const v = Math.max(a.low, Math.min(a.high, value));
      set({ ...request, inputs: { ...request.inputs, [a.id]: v } });
      const range = view.focus[a.id];
      if (range && (v < range.low || v > range.high))
        frame((prev) => ({ ...prev, focus: {} }));
    },
    (saved, focus) => {
      set(saved);
      frame((prev) => ({ ...prev, focus }));
    },
  );
  const sharedAxes = useMemo(
    () => searchCoordinates(problem, request, view),
    [problem, request, view],
  );
  const sharedInputs = useMemo(
    () => sharedSearchInputs(problem, request, point?.inputs),
    [problem, request, point],
  );
  function runOptimizeAll() {
    try {
      const summary = optimizeAllVariables(workerPage, problem, request);
      setOptSummary(summary);
      set({ ...request, inputs: summary.inputs });
      report("");
    } catch (e) {
      report((e as Error).message);
    }
  }
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const cmdRef = useRef({
    optimize: () => {},
    openDrivers: () => {},
    seekWall: () => {},
    askWhy: undefined as (() => void) | undefined,
  });
  cmdRef.current = {
    optimize: runOptimizeAll,
    openDrivers: () => open(drivers === undefined ? "" : undefined),
    seekWall: () =>
      adjust(
        adjusting ? undefined : (problem.space.requirements[0] ?? objective),
      ),
    askWhy:
      actions?.ask && region
        ? () =>
            actions.ask!(
              region,
              `Inspect "${problem.name}" (current ${goal.name}: ${score == null ? "unresolved" : fmt(score) + " " + goal.unit}${limit !== undefined ? `, target ${direction === 1 ? "≥" : "≤"} ${fmt(limit)} ${goal.unit}` : ""}). What assumptions or constraints are limiting this design, and what branches should we test next?`,
            )
        : undefined,
  };
  const canAsk = !!(actions?.ask && region);
  const deltaLabels = useMemo(
    () => comparison.pills?.map((p) => p.label),
    [comparison.pills],
  );
  const canFork = !!(actions && origin);
  const commands = useMemo<CanvasLink["commands"]>(
    () => ({
      fork: canFork ? () => commitRef.current("fork") : undefined,
      optimize: () => cmdRef.current.optimize(),
      openDrivers: () => cmdRef.current.openDrivers(),
      seekWall: () => cmdRef.current.seekWall(),
      askWhy: canAsk ? () => cmdRef.current.askWhy?.() : undefined,
    }),
    [canFork, canAsk],
  );
  const projection = useMemo<CanvasLink | undefined>(
    () =>
      region
        ? {
            page,
            controls,
            score,
            match,
            passCount: passing.length,
            sampleCount: samples.length,
            deltas: deltaLabels,
            unit: goal.unit,
            goal,
            inputs: sharedInputs,
            solved: point?.inputs,
            forkAt: canFork
              ? (at) => commitRef.current("fork", undefined, at)
              : undefined,
            commands,
            name:
              panel.title ||
              page.regions.find((r) => r.id === region)?.liveView?.title ||
              problem.name,
            source: {
              region,
              panel: panel.id,
              coordinates: sharedAxes,
            },
          }
        : undefined,
    [
      page,
      region,
      panel,
      controls,
      point,
      problem,
      sharedAxes,
      sharedInputs,
      score,
      match,
      passing.length,
      samples.length,
      deltaLabels,
      goal,
      canFork,
      commands,
    ],
  );
  const probes = actions?.probes;
  useLayoutEffect(() => {
    if (!probes || !projection || !region) return;
    probes.set(region, projection);
    return () => {
      if (probes.get(region) === projection) probes.delete(region);
    };
  }, [probes, region, projection]);
  useLayoutEffect(() => {
    if (linked && setLink) setLink(projection);
  }, [linked, projection, setLink]);
  useLayoutEffect(
    () => () =>
      setLink?.((prev) =>
        prev && prev.source.region === region && prev.source.panel === panel.id
          ? undefined
          : prev,
      ),
    [setLink, region, panel.id],
  );
  const coordinates = link?.source.coordinates;
  const linkInputs = link?.inputs;
  const hasX = !!x;
  const peer = useMemo(() => {
    if (!region || linked || !coordinates || !hasX) return;
    const ids = Object.keys(searchCoordinates(problem, request, view));
    const exactAxes =
      ids.length === Object.keys(coordinates).length &&
      ids.every((id) => Object.hasOwn(coordinates, id));
    if (exactAxes) {
      try {
        return {
          request: probeSearch(problem, request, view, coordinates),
          displayedIds: ids,
          matchedIds: ids,
          partial: false,
        };
      } catch (e) {
        return { issue: (e as Error).message };
      }
    }
    if (!linkInputs) return;
    const overlap = problem.space.variables.some(
      (v) => !request.free.includes(v.id) && Object.hasOwn(linkInputs, v.id),
    );
    if (!overlap) return;
    try {
      const matched = linkSearch(problem, request, view, linkInputs);
      return {
        request: matched.live,
        displayedIds: matched.displayedIds,
        matchedIds: matched.matchedIds,
        partial: matched.partial,
      };
    } catch (e) {
      return { issue: (e as Error).message };
    }
  }, [region, linked, coordinates, linkInputs, problem, request, view, hasX]);
  const peerRequestKey = peer?.request ? JSON.stringify(peer.request) : "";
  const stablePeerRequest = useMemo<LiveRequest | undefined>(
    () => (peerRequestKey ? JSON.parse(peerRequestKey) : undefined),
    [peerRequestKey],
  );
  const reading = useLinkedProbe(workerPage, problem, stablePeerRequest);
  const linkedPoint =
    peer?.request &&
    (!peer.partial ||
      (x &&
        y &&
        peer.displayedIds?.includes(x.id) &&
        peer.displayedIds?.includes(y.id)))
      ? position(peer.request.inputs)
      : undefined;
  const linkedAxes =
    peer?.request && peer.partial && x && y
      ? {
          ...(peer.displayedIds?.includes(x.id) && {
            x: peer.request.inputs[x.id],
          }),
          ...(peer.displayedIds?.includes(y.id) && {
            y: peer.request.inputs[y.id],
          }),
        }
      : undefined;
  const previewPos =
    previewLever?.inputs && x && y ? position(previewLever.inputs) : undefined;
  function applyLever(lever: InverseLever) {
    setPreviewLever(undefined);
    if (lever.inputs) {
      set({ ...request, inputs: lever.inputs });
      return;
    }
    if (lever.branchEdit && actions && origin) {
      try {
        const nextName =
          problem.name.slice(0, 120).trimEnd() +
          " · " +
          lever.name +
          " " +
          lever.deltaText;
        const { settings, live: branchedLive } = branchStudy(
          page,
          problem,
          request,
          nextName,
          lever.branchEdit,
          {},
          view.pin,
        );
        const liveWithTarget =
          lever.kind === "bound" || lever.kind === "assumption"
            ? {
                ...branchedLive,
                inputs: { ...branchedLive.inputs, [lever.id]: lever.proposed },
              }
            : branchedLive;
        commit("fork", { settings, live: liveWithTarget });
      } catch (e) {
        report((e as Error).message);
      }
    }
  }
  const attention: LiveAttention = {
    ...(adjusting && { adjusting }),
    ...(link && (linked || peer) && { linked: link.source }),
    problem: problem.id,
    entry: panel.entry,
    live: request,
    view,
    scope: "Design",
    axes: held.slice(0, 2),
    pin: view.pin,
    ...(!view.paused && { discovery: true }),
    ...(field?.field && { field: { ...field.field, budget: perCell } }),
  };

  const inspect = () => {
    if (region) actions?.inspect(region, panel.id, attention, true);
  };
  useEffect(() => {
    if (!region || !actions) return;
    actions.inspect(region, panel.id, attention);
    return () => {
      actions.inspect(region, panel.id, undefined);
    };
  }, [request, view, page, region, actions, adjusting]);
  // Blender-style Modal Target Scrub (press T over a plot): drag mouse
  // anywhere to scrub threshold or type digits directly; Enter locks, Esc reverts.
  useEffect(() => {
    if (!modalTarget) return;
    const span =
      high > low ? high - low : Math.abs(modalTarget.startValue) || 1;
    const onMove = (e: PointerEvent) => {
      if (modalTarget.typed) return;
      const sx = modalTarget.startX ?? e.clientX;
      if (modalTarget.startX === undefined) {
        setModalTarget((prev) => (prev ? { ...prev, startX: sx } : prev));
        return;
      }
      const scale = e.shiftKey ? 0.1 : 1;
      const delta = ((e.clientX - sx) / 260) * span * scale;
      const raw = modalTarget.startValue + delta;
      const clamped = goal.mode === "target" ? Math.max(0, raw) : raw;
      target(Number(clamped.toPrecision(5)));
    };
    const onDown = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button === 2) target(modalTarget.startLimit);
      setModalTarget(undefined);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        target(modalTarget.startLimit);
        setModalTarget(undefined);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        setModalTarget(undefined);
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        setModalTarget((prev) => {
          if (!prev) return prev;
          const next = prev.typed.slice(0, -1);
          const n = Number(next);
          if (next && Number.isFinite(n)) target(n);
          else if (!next) target(prev.startLimit);
          return { ...prev, typed: next };
        });
        return;
      }
      if (/^[0-9.\-]$/.test(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        setModalTarget((prev) => {
          if (!prev) return prev;
          const next = prev.typed + e.key;
          const n = Number(next);
          if (Number.isFinite(n)) target(n);
          return { ...prev, typed: next };
        });
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [modalTarget, high, low, goal.mode]);

  const pieActions: PieAction[] = [
    {
      id: "branch",
      label: "Branch",
      icon: <GitBranch size={14} />,
      disabled: !(origin && actions),
      run: () => commit("fork"),
    },
    {
      id: "seek",
      label: "Seek wall",
      icon: <Crosshair size={14} />,
      active: !!adjusting,
      run: () =>
        adjust(
          adjusting ? undefined : (problem.space.requirements[0] ?? objective),
        ),
    },
    {
      id: "link",
      label: linked ? "Unlink" : "Link",
      icon: linked ? <Unlink size={14} /> : <Link2 size={14} />,
      active: linked,
      disabled: !(origin && setLink),
      run: () => setLink?.(linked ? undefined : projection),
    },
    {
      id: "drivers",
      label: "Drivers",
      icon: <SlidersHorizontal size={14} />,
      active: drivers !== undefined,
      run: () => open(drivers === undefined ? "" : undefined),
    },
    {
      id: "pin",
      label: view.pin ? "Unpin" : "Pin",
      icon: <Pin size={14} />,
      active: !!view.pin,
      disabled: !point && !view.pin,
      run: () => {
        const next = { ...view };
        if (next.pin) delete next.pin;
        else next.pin = point!.inputs;
        frame(next);
      },
    },
    {
      id: "ask",
      label: "Ask why",
      icon: <Sparkles size={14} />,
      disabled: !(actions?.ask && region),
      run: () =>
        actions?.ask?.(
          region!,
          `Inspect "${problem.name}" (current ${goal.name}: ${score == null ? "unresolved" : fmt(score) + " " + goal.unit}${limit !== undefined ? `, target ${direction === 1 ? "≥" : "≤"} ${fmt(limit)} ${goal.unit}` : ""}). What assumptions or constraints are limiting this design, and what branches should we test next?`,
        ),
    },
  ];

  const isLeader = !!region && actions?.leaderRegion === region;
  const passPct =
    samples.length > 0
      ? Math.round((passing.length / samples.length) * 100)
      : 0;

  return (
    <div
      ref={cardRef}
      className="cs-search"
      data-dirty={dirty || undefined}
      data-linked={linked ? "source" : peer ? "peer" : undefined}
      data-compact={actions?.compact || undefined}
      data-lens={actions?.lens || "design"}
      data-match={match}
      data-leader={isLeader || undefined}
      onPointerMove={(e) => {
        pointerPos.current = { x: e.clientX, y: e.clientY };
      }}
      onContextMenu={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest("input, textarea, select")) return;
        e.preventDefault();
        e.stopPropagation();
        inspect();
        setPie({ x: e.clientX, y: e.clientY });
      }}
      onPointerDownCapture={inspect}
      onFocusCapture={inspect}
      onKeyDown={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        const typing =
          tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
        if (
          !typing &&
          e.code === "Space" &&
          !e.repeat &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey
        ) {
          e.preventDefault();
          e.stopPropagation();
          const rect = cardRef.current?.getBoundingClientRect();
          const x =
            pointerPos.current.x || (rect ? rect.left + rect.width / 2 : 400);
          const y =
            pointerPos.current.y || (rect ? rect.top + rect.height / 2 : 300);
          setPie({ x, y, releaseKey: "Space" });
          return;
        }
        if (
          !typing &&
          (e.key === "t" || e.key === "T") &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          high > low
        ) {
          e.preventDefault();
          e.stopPropagation();
          setModalTarget({
            startLimit: limit,
            startValue: limit ?? score ?? low,
            startX: pointerPos.current.x || undefined,
            typed: "",
          });
          return;
        }
        if (e.key === "Escape" && pie) {
          setPie(undefined);
          e.preventDefault();
        } else if (e.key === "Escape" && drivers !== undefined) {
          open(undefined);
          e.preventDefault();
        } else if (e.key === "Escape" && adjusting) {
          adjust(undefined);
          e.preventDefault();
        } else if (e.key === "Escape" && link) {
          setLink?.(undefined);
          e.preventDefault();
        }
      }}
    >
      {modalTarget && (
        <div
          className="cs-modal-hud"
          role="status"
          aria-live="polite"
          aria-label="Modal target scrub"
        >
          <span>
            TARGET {direction === 1 ? "≥" : "≤"}{" "}
            <b>
              {modalTarget.typed || (limit !== undefined ? fmt(limit) : "—")}{" "}
              {goal.unit}
            </b>
          </span>
          <small>
            Move mouse · Type number · Shift fine · Enter lock · Esc
          </small>
        </div>
      )}
      <div className="cs-readout">
        {goals.length === 1 ? (
          <b title={goal.name}>{goal.name}</b>
        ) : (
          <select
            aria-label="Optimize for"
            value={objective}
            onChange={(e) => set({ ...request, objective: e.target.value })}
          >
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
        {goal.mode === "target" && <span>error</span>}
        <button
          aria-label="Inspect score drivers"
          className="cs-score"
          title="Inspect the inputs behind this score"
          onClick={() => open(edge?.id ?? "")}
        >
          <strong
            data-match={match}
            title={
              point?.pass === false
                ? "Check failed"
                : match
                  ? "Meets limits and checks"
                  : "Current score"
            }
          >
            {score == null ? "—" : fmtScore(score)} {dispUnit}
          </strong>
        </button>
        <label title="Set a goal or clear for no limit">
          {direction === 1 ? "≥" : "≤"}
          <input
            aria-label="Score limit"
            type="number"
            step="any"
            min={goal.mode === "target" ? 0 : undefined}
            placeholder="Goal"
            value={
              limit === undefined
                ? ""
                : Number(toGoalDisplay(limit).toPrecision(5))
            }
            onChange={(e) => {
              if (e.target.validity.valid)
                target(
                  e.target.value === ""
                    ? undefined
                    : fromGoalDisplay(e.target.valueAsNumber),
                );
            }}
          />
        </label>
        {!y && high > low && (
          <input
            type="range"
            className="cs-goal"
            aria-label="Drag goal"
            title="Highlight samples meeting this goal"
            min={low}
            max={high}
            step="any"
            value={limit ?? score ?? low}
            onChange={(e) => target(e.target.valueAsNumber)}
          />
        )}
        <button
          aria-label="Goals and checks"
          aria-expanded={!!adjusting}
          onClick={() =>
            adjust(
              adjusting
                ? undefined
                : (problem.space.requirements[0] ?? objective),
            )
          }
          className="cs-count"
          title={
            perCell +
            " trials at most per sample · " +
            request.budget +
            " at probe. Seek by score or check margin. Sampled matches are not a guarantee."
          }
        >
          {x ? passing.length + " / " + samples.length + " pass" : "Auto"}
          {x && samples.length < side ** axes.length && " …"}
          <ChevronDown size={12} />
        </button>
      </div>
      {(budgetBreakdown || hasClosedLoop) && (
        <div
          className="cs-budget-strip"
          data-diverged={budgetBreakdown?.diverged || undefined}
          title={
            budgetBreakdown
              ? `${budgetBreakdown.totalName}: ${fmt(budgetBreakdown.totalDisplay)} ${budgetBreakdown.unit}`
              : "Active closed-loop sizing"
          }
        >
          {hasClosedLoop && (
            <span
              className="cs-loop-badge"
              title="Every point on this map converges active canvas sizing closure loops"
            >
              ⟲ Closed loop
            </span>
          )}
          {budgetBreakdown && (
            <>
              <div className="cs-budget-bar" aria-hidden="true">
                {budgetBreakdown.items.slice(0, 5).map((item, idx) => (
                  <span
                    key={item.id}
                    className={`cs-budget-seg cs-seg-${idx}`}
                    style={{ width: `${Math.max(3, item.share)}%` }}
                    title={`${item.name}: ${fmt(item.displayValue)} ${item.unit} (${Math.round(item.share)}%)${item.regime ? ` · ${item.regime}` : ""}`}
                  />
                ))}
              </div>
              <div className="cs-budget-labels">
                {budgetBreakdown.items.slice(0, 4).map((item, idx) => (
                  <span key={item.id} className={`cs-budget-lbl cs-seg-${idx}`}>
                    <i />
                    {item.name.replace(/^m_/, "")} {Math.round(item.share)}%
                    {item.regime && (
                      <em className="cs-regime-tag">{item.regime}</em>
                    )}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {!!comparison.pills?.length && (
        <div
          className="cs-deltas"
          role="group"
          aria-label="Branch assumption changes"
        >
          {comparison.pills.slice(0, 4).map((pill) => (
            <button
              key={pill.key}
              type="button"
              className="cs-delta-pill"
              data-kind={pill.kind}
              title={
                pill.detail + "\nClick to adjust or branch this assumption"
              }
              onClick={() => open(pill.inputId ?? "")}
            >
              {pill.label}
            </button>
          ))}
          {comparison.pills.length > 4 && (
            <button
              type="button"
              className="cs-delta-pill cs-delta-more"
              title={comparison.pills
                .slice(4)
                .map((p) => p.detail)
                .join("\n")}
              onClick={() => open("")}
            >
              +{comparison.pills.length - 4} more
            </button>
          )}
        </div>
      )}
      {actions?.lens === "concepts" && x && (
        <div className="cs-concept-meter" aria-label="Feasible space coverage">
          {isLeader && (
            <span
              className="cs-leader-badge"
              title="Highest-scoring feasible concept on canvas"
            >
              <Crown size={12} /> Leader
            </span>
          )}
          <div className="cs-concept-bar">
            <span style={{ width: passPct + "%" }} />
          </div>
          <b>{passPct}% feasible</b>
          <small>
            {passing.length} / {samples.length} tested
          </small>
        </div>
      )}
      {actions?.lens !== "concepts" && (
        <div className="cs-mode-bar">
          <div
            className="cs-mode-tabs"
            role="group"
            aria-label="Design space view"
          >
            {(
              [
                ["map", "Map"],
                ["tornado", "Tornado"],
                ["pareto", "Pareto"],
                ["swaps", "Swaps"],
                ["yield", "Yield"],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                aria-pressed={cardMode === id}
                onClick={() => setCardMode(id)}
              >
                {text}
              </button>
            ))}
          </div>
          <div className="cs-mode-actions">
            {cardMode === "map" && y && (
              <button
                type="button"
                aria-label="Refine map grid"
                title={`Adaptive grid resolution (currently ${side}×${side}) · Click to cycle 5×5 → 9×9 → 13×13`}
                onClick={() =>
                  setResolution((r) =>
                    (r ?? side) < 9 ? 9 : (r ?? side) < 13 ? 13 : 5,
                  )
                }
              >
                <Grid3x3 size={11} />
                {side}×{side}
              </button>
            )}
            <button
              type="button"
              className="cs-opt-btn"
              aria-label="Optimize all variables"
              title="Solve all design variables simultaneously across all stress cases"
              onClick={runOptimizeAll}
            >
              <Zap size={11} />
              Optimize
            </button>
          </div>
        </div>
      )}
      {optSummary && actions?.lens !== "concepts" && (
        <div className="cs-opt-banner" role="status">
          <Zap size={12} />
          <span>
            Multi-var optimum:{" "}
            <b>
              {optSummary.afterScore != null
                ? fmtScore(optSummary.afterScore) + " " + dispUnit
                : "—"}
            </b>
            {optSummary.delta != null &&
              Math.abs(optSummary.delta) > 1e-9 &&
              ` (${optSummary.delta > 0 ? "+" : ""}${fmt(optSummary.delta / goalDisp.scale)})`}
            {" · "}
            {optSummary.evaluations} evals
          </span>
          <button type="button" onClick={() => setOptSummary(undefined)}>
            Dismiss
          </button>
        </div>
      )}
      <div className="cs-plot" onPointerDown={() => open(undefined)}>
        {cardMode !== "map" ? (
          <CanvasSearchAnalytics
            mode={cardMode}
            page={page}
            problem={problem}
            request={request}
            point={point}
            current={result ? { ...result, match: !!match } : undefined}
            cells={cells}
            goalUnit={goal.unit}
            canFork={canFork}
            onApplyInputs={(nextInputs) => {
              set({ ...request, inputs: nextInputs });
            }}
            onBranchEdit={(edit, branchName) => {
              try {
                const next = branchStudy(
                  page,
                  problem,
                  request,
                  branchName || problem.name + " · Branch",
                  edit,
                  {},
                );
                commit("fork", {
                  settings: next.settings,
                  live: next.live,
                });
              } catch (e) {
                report((e as Error).message);
              }
            }}
            onForkPoint={(branchName, nextInputs) => {
              try {
                commit("fork", {
                  settings: {
                    name: branchName,
                    space: problem.space,
                    limits: request.limits,
                    stress: problem.stress,
                  },
                  live: { ...request, inputs: nextInputs },
                });
              } catch (e) {
                report((e as Error).message);
              }
            }}
            onPlotAxes={(a, b) => {
              const order = [
                a,
                ...(b ? [b] : []),
                ...view.order.filter((id) => id !== a && id !== b),
              ];
              const nextFree = request.free.filter(
                (id) => id !== a && id !== b,
              );
              if (nextFree.length !== request.free.length) {
                set({ ...request, free: nextFree });
              }
              frame({ ...view, order, focus: {} });
              setCardMode("map");
            }}
          />
        ) : y ? (
          <CanvasSearchField
            axisControl={axisControl}
            {...{ x, y, limit, cells, focusCheck, checkLabels }}
            size={side}
            compact={!!actions?.compact}
            cursor={position(inputs)!}
            pin={position(view.pin)}
            linked={linkedPoint}
            linkedAxes={linkedAxes}
            preview={previewPos}
            scoreRange={high > low ? [low, high] : undefined}
            currentScore={score}
            onLimit={(v) => target(v)}
            onInspectWall={(checkIdx) =>
              adjust(
                checkIdx !== undefined
                  ? (problem.space.requirements[checkIdx] ??
                      problem.space.requirements[0] ??
                      objective)
                  : (problem.space.requirements[0] ?? objective),
              )
            }
            label={
              linked ? { score, match } : peer?.request ? reading : undefined
            }
            finding={position(finding?.inputs)}
            overlay={comparison.overlay}
            overlayEnvelope={comparison.overlayEnvelope}
            better={direction === 1 ? "higher" : "lower"}
            scoreUnit={dispUnit}
            scoreScale={goalDisp.scale}
            scoreOffset={goalDisp.offset}
            move={(a, b) => {
              set({ ...request, inputs: { ...inputs, [x.id]: a, [y.id]: b } });
            }}
          />
        ) : x ? (
          <Curve
            cells={cells}
            size={side}
            axis={x}
            current={inputs[x.id]}
            linked={
              peer?.request && peer.displayedIds?.includes(x.id)
                ? peer.request.inputs[x.id]
                : undefined
            }
            move={(v) => set({ ...request, inputs: { ...inputs, [x.id]: v } })}
            goal={goal.name}
          />
        ) : (
          <button onClick={() => open("")}>
            All inputs on Auto · Hold a driver to plot it
          </button>
        )}
      </div>
      {adjusting && (
        <SearchAdjustment
          {...{ goals, point, request, cells, target, texts }}
          requirements={problem.space.requirements}
          metric={adjusting}
          field={field?.field}
          choose={adjust}
          move={(inputs) => set({ ...request, inputs })}
        />
      )}
      {!match &&
        !adjusting &&
        (levers.length > 0 ||
          (actions?.ask && region && limit !== undefined)) && (
          <div className="cs-levers" role="group" aria-label="Suggested levers">
            <span className="cs-levers-label">
              {levers.some((l) => l.match) ? "Reach goal:" : "Best moves:"}
            </span>
            {levers.slice(0, 3).map((lever) => (
              <button
                key={lever.id + lever.kind}
                type="button"
                className="cs-lever"
                data-match={lever.match || undefined}
                data-branch={lever.branchEdit ? "true" : undefined}
                title={
                  (lever.branchEdit ? "Branch with " : "Move probe: ") +
                  `${lever.name} ${lever.deltaText} (→ ${lever.valueText})` +
                  (lever.score != null
                    ? ` · ${fmt(lever.score)} ${goal.unit}`
                    : "") +
                  (lever.caseNames?.length
                    ? ` · Cases: ${lever.caseNames.join(", ")}`
                    : "")
                }
                onMouseEnter={() =>
                  lever.inputs ? setPreviewLever(lever) : undefined
                }
                onMouseLeave={() => setPreviewLever(undefined)}
                onFocus={() =>
                  lever.inputs ? setPreviewLever(lever) : undefined
                }
                onBlur={() => setPreviewLever(undefined)}
                onClick={() => applyLever(lever)}
              >
                {lever.branchEdit && <GitBranch size={11} />}
                <span>
                  {lever.name} {lever.deltaText}
                </span>
                {lever.score != null && (
                  <b>
                    {fmt(lever.score)} {goal.unit}
                  </b>
                )}
              </button>
            ))}
            {actions?.ask && region && (
              <button
                type="button"
                className="cs-lever cs-lever-ask"
                aria-label="Ask why this misses"
                title="Draft an in-context agent question about what blocks this goal"
                onClick={() =>
                  actions.ask!(
                    region,
                    `Why is "${problem.name}" missing ${goal.name}${limit !== undefined ? ` (${direction === 1 ? "≥" : "≤"} ${fmt(limit)} ${goal.unit})` : ""}? Inspect the limiting checks, case overrides, and bounds on this plot, and propose 1–2 concrete branches that reach the goal.`,
                  )
                }
              >
                <Sparkles size={11} />
                Ask why
              </button>
            )}
          </div>
        )}
      {peer && link ? (
        peer.request ? (
          <LinkedProbe
            link={link}
            reading={reading}
            unit={goal.unit}
            sharedCount={peer.matchedIds?.length}
            partial={peer.partial}
            adopt={() => set(peer.request!)}
          />
        ) : (
          <div className="cs-linked-reading">
            <Link2 size={14} />
            {peer.issue}
          </div>
        )
      ) : (
        !adjusting &&
        (comparison.panel ??
          (x && (
            <div className="cs-summary">
              {reference == null ? (
                <>
                  <span>
                    {vals.length
                      ? "Sampled " + goal.name
                      : samples.length
                        ? "No resolved scores"
                        : "Sampling…"}
                  </span>
                  {!!vals.length && (
                    <span>
                      {fmtScore(low)} – {fmtScore(high)} {dispUnit}
                    </span>
                  )}
                </>
              ) : (
                <span>
                  Pin {fmtScore(reference)} {dispUnit}
                  {score != null &&
                    " · Δ " +
                      fmt(toGoalDisplay(score) - toGoalDisplay(reference))}
                </span>
              )}
            </div>
          )))
      )}
      <div className="cs-line">
        <button
          aria-label={view.paused ? "Resume discovery" : "Pause discovery"}
          title={view.paused ? "Resume discovery" : "Pause discovery"}
          onClick={() => {
            const next = { ...view };
            if (next.paused) delete next.paused;
            else next.paused = true;
            frame(next);
          }}
        >
          {view.paused ? <Play size={13} /> : <Pause size={13} />}
        </button>
        {stale && (
          <span title="The worksheet changed since this point was saved">
            Recomputed
          </span>
        )}
        {warning ? (
          <span role="alert" title={warning}>
            {warning}
          </span>
        ) : (
          <>
            {edge && (
              <button onClick={() => open(edge.id)}>
                {variables.find((a) => a.id === edge.id)?.name} at {edge.edge}{" "}
                bound
              </button>
            )}
            {worst && (
              <button onClick={() => open(worst.inputs[0])}>
                {worst.name} limits
              </button>
            )}
            {!worst && !edge && (
              <span>
                {point
                  ? point.pass === false
                    ? "Check failed"
                    : match
                      ? "Meets checks and limits"
                      : "Outside limits"
                  : "Solving…"}
              </span>
            )}
            {finding ? (
              <button
                className="cs-find"
                data-risk={!better || undefined}
                aria-label="Inspect finding"
                title="Move to this tested design and hold its inputs"
                onClick={() =>
                  change({ ...request, inputs: finding.inputs, free: [] })
                }
              >
                <ScanSearch size={14} />
                {better && better.score != null
                  ? "Try " + fmtScore(better.score) + " " + dispUnit
                  : "Inspect nearby failure"}
              </button>
            ) : (
              !view.paused && (
                <span className="cs-find">
                  {data ? "No improvement sampled" : "Exploring…"}
                </span>
              )
            )}
          </>
        )}
      </div>
      <div className="cs-tools">
        <span className="cs-rest" aria-hidden="true">
          <span>
            {problem.space.cases.length + 1}{" "}
            {problem.space.cases.length ? "cases" : "case"}
            {request.stress && " · Stress on"}
            {!!request.free.length && " · " + request.free.length + " Auto"}
            {view.paused && " · Paused"}
          </span>
          {linked && (
            <span>
              <Link2 size={13} /> Linked
            </span>
          )}
          {dirty && <span>Unsaved trial</span>}
        </span>
        <button
          aria-label="Drivers"
          aria-pressed={drivers !== undefined}
          onClick={() => open(drivers === undefined ? "" : undefined)}
        >
          <SlidersHorizontal size={14} />
          Drivers
        </button>

        {request.free.length > 0 && (
          <button
            className="cs-auto"
            title={
              "Adjust automatically solved inputs · " +
              (problem.space.cases.length + 1) +
              " cases" +
              (request.stress ? " · Stress on" : "")
            }
            onClick={() => open(request.free[0])}
          >
            {request.free.length} Auto
          </button>
        )}
        {origin && setLink && (
          <button
            type="button"
            className="cs-link"
            aria-label="Link canvas"
            aria-pressed={linked}
            title={
              linked
                ? "Unlink this preview · Escape"
                : "Preview nominal worksheet values and compare the same axes in other plots"
            }
            onClick={() => setLink(linked ? undefined : projection)}
          >
            {linked ? <Unlink size={14} /> : <Link2 size={14} />}
            {linked ? "Linked" : "Link canvas"}
          </button>
        )}
        <span className="cs-space" />
        <button
          aria-label="Reset search"
          title="Return to saved search"
          disabled={!dirty}
          onClick={reset}
        >
          <RotateCcw size={14} />
        </button>
        <button
          aria-label="Pin design"
          title="Pin solved position"
          aria-pressed={!!view.pin}
          disabled={!point && !view.pin}
          onClick={() => {
            const next = { ...view };
            if (next.pin) delete next.pin;
            else next.pin = point!.inputs;
            frame(next);
          }}
        >
          <Pin size={14} />
        </button>
        {origin && actions && (
          <>
            <button
              aria-label="Save search"
              title="Save a new snapshot on this plot"
              disabled={!dirty && !stale}
              onClick={() => commit("save")}
            >
              <Save size={14} />
              {dirty ? "Save" : "Saved"}
            </button>
            <button
              className="cs-branch"
              title="Create an independent search beside this one"
              onClick={() => commit("fork")}
            >
              <GitBranch size={14} />
              Branch
            </button>
          </>
        )}
      </div>
      {drivers !== undefined && (
        <div className="cs-pop" role="group" aria-label="Search drivers">
          <CanvasDrivers
            key={drivers}
            {...{ page, problem, request, change }}
            solved={point?.inputs}
            pin={view.pin}
            initial={drivers}
            close={() => open(undefined)}
            branch={
              actions && origin
                ? (settings, live) => commit("fork", { settings, live })
                : undefined
            }
          />
          {error && <span role="alert">{error}</span>}
        </div>
      )}
      {pie && (
        <SearchPieMenu
          x={pie.x}
          y={pie.y}
          title={problem.name}
          actions={pieActions}
          releaseKey={pie.releaseKey}
          close={() => setPie(undefined)}
        />
      )}
    </div>
  );
}
