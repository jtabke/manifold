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
  Pin,
  RotateCcw,
  SlidersHorizontal,
  ScanSearch,
  Save,
  Pause,
  Play,
} from "lucide-react";
import type { Page } from "../document";
import {
  probeSearch,
  searchCoordinates,
  resolveSearchPanel,
  type SearchPanel,
} from "../searchPanel";
import type { SearchEdit } from "../canvasSearchEdits";
import type { LiveRequest } from "../liveDesign";
import type { EngineeringProblem } from "../engineeringProblems";
import type { DiscoveryView } from "../savedDiscovery";
import { sameJson } from "../immutableJson";
import { branchContext, inheritView } from "../liveBranches";
import { useLiveDiscovery } from "./useLiveDiscovery";
import { SearchAdjustment } from "./SearchAdjustment";
import { project } from "../worksheetProjection";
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
      probes: Map<string, CanvasLink>;
      seek?: SearchMetric;
      arrived: () => void;
      link?: CanvasLink;
      setLink?: React.Dispatch<React.SetStateAction<CanvasLink | undefined>>;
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
      ([entry]) => {
        if (entry.isIntersecting) show(true);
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
  const [request, set] = useState(live);
  const [view, frame] = useState(initial);
  const [adjusting, adjust] = useState<string>();
  const [drivers, open] = useState<string>();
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
  } = useLiveSlice(page, problem, setup, request, view);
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
  ) {
    if (!actions || !origin)
      throw Error("Finish the worksheet trial before branching.");
    try {
      const edit = { origin, problem, trial: { live: request, view } };
      actions.commit(
        kind === "save" ? { ...edit, kind } : { ...edit, kind, alternative },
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
  const projection = useMemo<CanvasLink | undefined>(
    () =>
      region
        ? {
            page,
            controls,
            score,
            goal,
            solved: point?.inputs,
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
    [page, region, panel, controls, point, problem, sharedAxes, score, goal],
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
  const peer = useMemo(() => {
    if (!region || linked || !coordinates || !x) return;
    const ids = Object.keys(searchCoordinates(problem, request, view));
    if (
      ids.length !== Object.keys(coordinates).length ||
      !ids.every((id) => Object.hasOwn(coordinates, id))
    )
      return;
    try {
      return { request: probeSearch(problem, request, view, coordinates) };
    } catch (e) {
      return { issue: (e as Error).message };
    }
  }, [region, linked, coordinates, problem, request, view]);
  const reading = useLinkedProbe(workerPage, problem, peer?.request);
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
  return (
    <div
      className="cs-search"
      data-dirty={dirty || undefined}
      data-linked={linked ? "source" : peer ? "peer" : undefined}
      data-compact={actions?.compact || undefined}
      onPointerDownCapture={inspect}
      onFocusCapture={inspect}
      onKeyDown={(e) => {
        if (e.key === "Escape" && drivers !== undefined) {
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
            {score == null ? "—" : fmt(score)} {goal.unit}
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
            value={limit ?? ""}
            onChange={(e) => {
              if (e.target.validity.valid)
                target(
                  e.target.value === "" ? undefined : e.target.valueAsNumber,
                );
            }}
          />
        </label>
        {high > low && (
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
      <div className="cs-plot" onPointerDown={() => open(undefined)}>
        {y ? (
          <CanvasSearchField
            axisControl={axisControl}
            {...{ x, y, limit, cells }}
            size={side}
            compact={!!actions?.compact}
            cursor={position(inputs)!}
            pin={position(view.pin)}
            linked={position(peer?.request?.inputs)}
            label={
              linked ? { score, match } : peer?.request ? reading : undefined
            }
            finding={position(finding?.inputs)}
            overlay={comparison.overlay}
            better={direction === 1 ? "higher" : "lower"}
            scoreUnit={goal.unit}
            move={(a, b) =>
              set({ ...request, inputs: { ...inputs, [x.id]: a, [y.id]: b } })
            }
          />
        ) : x ? (
          <Curve
            cells={cells}
            size={side}
            axis={x}
            current={inputs[x.id]}
            linked={peer?.request?.inputs[x.id]}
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
          {...{ goals, point, request, cells, target }}
          texts={project(page).texts}
          requirements={problem.space.requirements}
          metric={adjusting}
          field={field?.field}
          choose={adjust}
          move={(inputs) => set({ ...request, inputs })}
        />
      )}
      {peer && link ? (
        peer.request ? (
          <LinkedProbe
            link={link}
            reading={reading}
            unit={goal.unit}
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
                      {fmt(low)} – {fmt(high)} {goal.unit}
                    </span>
                  )}
                </>
              ) : (
                <span>
                  Pin {fmt(reference)} {goal.unit}
                  {score != null && " · Δ " + fmt(score - reference)}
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
                {better
                  ? "Try " + fmt(better.score) + " " + goal.unit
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
    </div>
  );
}
