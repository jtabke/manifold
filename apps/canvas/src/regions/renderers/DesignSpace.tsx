import { useState, useMemo } from "react";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import type { Page } from "../document";
import {
  designSpaceOptions,
  evaluateDesignSpace,
  projectDesignCase,
  type DesignSpace,
  type DesignSpaceResult,
  type DesignPoint,
} from "../designSpace";
import { DesignSetup } from "./DesignSetup";
import { fmt, display } from "./designFormatting";
import { TradeoffChart } from "./DesignTradeoffs";
import { UncertaintyResults } from "./DesignUncertainty";
import { refinement } from "../designRefinement";
import "../styles/designSpace.css";

type Options = ReturnType<typeof designSpaceOptions>;
type Axis = Options["inputs"][number];
const verdict = (p: boolean | null) =>
  p === null ? "Unresolved" : p ? "Meets checks" : "Fails checks";
// Use the same cell boundaries for painting and hit testing. Adaptive axes
// allocate each interval to the nearest sample, preserving physical scale.
function cellsForAxis(v?: DesignSpace["variables"][number]) {
  const n = v?.steps ?? 1;
  const ticks = v?.samples;
  const edges = Array.from({ length: n + 1 }, (_, i) => {
    if (!ticks || !v || i === 0 || i === n) return i;
    return (
      (n *
        ((ticks[i - 1] - v.low) / (v.high - v.low) +
          (ticks[i] - v.low) / (v.high - v.low))) /
      2
    );
  });
  return {
    edges,
    center: (i: number) => (edges[i] + edges[i + 1]) / (2 * n),
    index: (fraction: number) => {
      const end = edges.findIndex((x) => x > fraction * n);
      return end < 0 ? n - 1 : Math.max(0, end - 1);
    },
  };
}
function MapGrid({
  space,
  result,
  point,
  axes,
  pick,
  trial,
}: {
  space: DesignSpace;
  result: DesignSpaceResult;
  point: DesignPoint;
  axes: Axis[];
  pick: (index: number) => void;
  trial: number;
}) {
  const { variables } = space;
  const nx = variables[0].steps,
    ny = variables[1]?.steps ?? 1;
  const offset = point.index - (point.index % (nx * ny));
  const bucket = useMemo(() => {
    const slice = result.points.slice(offset, offset + nx * ny);
    const cells = slice.map((p) =>
      trial < 0 ? { pass: p.pass, value: p.score } : p.cases[trial],
    );
    const scores = cells.flatMap((c) =>
      c.pass && c.value !== null ? [c.value] : [],
    );
    const low = Math.min(...scores),
      high = Math.max(...scores);
    const horizontal = cellsForAxis(variables[0]),
      vertical = cellsForAxis(variables[1]);
    const paths = new Map<number, string>();
    cells.forEach(({ pass, value }, i) => {
      const cases = trial < 0 ? slice[i].cases : [slice[i].cases[trial]];
      const failed = cases.reduce(
        (n, c) => n + c.checks.filter((r) => r.pass === false).length,
        0,
      );
      const checks = cases.length * space.requirements.length;
      const bin =
        pass === null
          ? -1
          : !pass
            ? -2 - Math.round((8 * failed) / Math.max(1, checks))
            : high === low
              ? 7
              : Math.round(7 * ((value! - low) / (high - low)));
      const col = i % nx,
        row = Math.floor(i / nx);
      const x = horizontal.edges,
        y = vertical.edges;
      const path = `M${x[col]} ${ny - y[row + 1]}H${x[col + 1]}V${ny - y[row]}H${x[col]}Z`;
      paths.set(bin, (paths.get(bin) ?? "") + path);
    });
    return { paths, horizontal, vertical, low, high, passed: scores.length };
  }, [offset, result, nx, ny, variables, trial, space.requirements.length]);
  const ix = point.index % nx,
    iy = Math.floor((point.index - offset) / nx);
  const move = (x: number, y: number) =>
    pick(
      offset +
        Math.max(0, Math.min(ny - 1, y)) * nx +
        Math.max(0, Math.min(nx - 1, x)),
    );
  const [x, y] = axes;
  const describe = axes
    .map((a) => a.name + " " + display(point.inputs[a.id], a))
    .join(", ");
  return (
    <>
      <div className="ds-map">
        {y && (
          <div className="ds-side">
            <span>{display(variables[1].high, y)}</span>
            <b>{y.name}</b>
            <span>{display(variables[1].low, y)}</span>
          </div>
        )}
        <div
          className="ds-grid"
          style={{ height: ny === 1 ? 80 : 232 }}
          role="group"
          tabIndex={0}
          aria-label={"Design grid. Arrow keys to move. " + describe}
          onKeyDown={(e) => {
            if (
              ![
                "ArrowUp",
                "ArrowDown",
                "ArrowLeft",
                "ArrowRight",
                "Home",
                "End",
              ].includes(e.key)
            )
              return;
            e.preventDefault();
            move(
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? nx - 1
                  : ix +
                    Number(e.key === "ArrowRight") -
                    Number(e.key === "ArrowLeft"),
              iy + Number(e.key === "ArrowUp") - Number(e.key === "ArrowDown"),
            );
          }}
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            move(
              bucket.horizontal.index((e.clientX - b.left) / b.width),
              bucket.vertical.index((b.bottom - e.clientY) / b.height),
            );
          }}
        >
          <svg
            width="100%"
            height="100%"
            viewBox={"0 0 " + nx + " " + ny}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {[...bucket.paths].map(([bin, d]) => (
              <path
                key={bin}
                d={d}
                fill={
                  bin === -1
                    ? "var(--canvas-muted)"
                    : bin < -1
                      ? "var(--canvas-danger)"
                      : "var(--canvas-success)"
                }
                opacity={
                  bin < 0
                    ? bin === -1
                      ? 0.55
                      : 0.12 + (-bin - 2) * 0.095
                    : 0.34 + 0.09 * bin
                }
              />
            ))}
          </svg>
          <i
            style={{
              left: bucket.horizontal.center(ix) * 100 + "%",
              top: (1 - bucket.vertical.center(iy)) * 100 + "%",
            }}
          />
        </div>
        <div className="ds-base">
          <span>{display(variables[0].low, x)}</span>
          <b>{x.name}</b>
          <span>{display(variables[0].high, x)}</span>
        </div>
      </div>
      <div className="ds-legend">
        <span data-pass="true">
          {bucket.passed} {space.requirements.length ? "pass" : "resolved"} in
          view
        </span>
        <span data-pass="false">Red intensity · share of failed checks</span>
        <span>Unresolved</span>
      </div>
      {bucket.passed > 0 && (
        <small>
          Green intensity ·{" "}
          {trial < 0 && space.objective.mode === "target"
            ? "absolute error"
            : "objective"}{" "}
          {fmt(bucket.low)} – {fmt(bucket.high)}
        </small>
      )}
    </>
  );
}
type Props = {
  page: Page;
  space: DesignSpace;
  change: (space: DesignSpace) => void;
  readOnly?: boolean;
  editing?: boolean;
  setup?: (value: boolean) => void;
};
export function DesignSpaceView({
  page,
  space,
  change,
  readOnly,
  editing,
  setup,
}: Props) {
  const options = useMemo(() => designSpaceOptions(page), [page]);
  if (editing)
    return (
      <div className="ds">
        <DesignSetup
          page={page}
          options={options}
          initial={space}
          run={change}
          cancel={() => setup?.(false)}
        />
      </div>
    );
  let result: DesignSpaceResult;
  try {
    result = evaluateDesignSpace(page, space);
  } catch (e) {
    return (
      <div role="alert">
        {(e as Error).message}{" "}
        {!readOnly && (
          <button onClick={() => setup?.(true)}>Edit search</button>
        )}
      </div>
    );
  }
  return (
    <div className="ds">
      <Results
        key={JSON.stringify([
          space.variables.map((v) => v.id),
          space.cases,
          space.objective,
          space.objectives,
          space.uncertainty,
          space.requirements,
        ])}
        {...{ page, options, space, change, result, readOnly, setup }}
      />
    </div>
  );
}
function Results({
  page,
  space,
  options,
  change,
  result,
  readOnly,
  setup,
}: Props & { options: Options; result: DesignSpaceResult }) {
  const [trial, compare] = useState(-1);
  const [start, scroll] = useState(0);
  const multi = !!space.objectives?.length;
  const chart = useMemo(
    () =>
      multi && trial >= 0 ? projectDesignCase(space, result, trial) : result,
    [multi, trial, result],
  );
  const [onlyFrontier, filter] = useState(multi);
  const [issue, report] = useState("");
  function refine(local: boolean) {
    try {
      const proposal = refinement(space, result, local);
      if (!proposal)
        throw Error(
          "No more midpoints fit. Reduce samples or cases in Edit search.",
        );
      const next = {
        ...space,
        variables: proposal.variables,
        selected: proposal.selected,
      };
      evaluateDesignSpace(page, next);
      report("");
      scroll(0);
      change(next);
    } catch (e) {
      report((e as Error).message);
    }
  }
  const list = onlyFrontier ? result.frontier : result.ranked;
  const { points, ranked, cases, sensitivity, failures } = result;
  const { variables, objective, requirements } = space;
  const point = points[space.selected ?? ranked[0] ?? 0];
  const axes = variables.map((v) => options.inputs.find((a) => a.id === v.id)!);
  const output = options.outputs.find((o) => o.id === objective.id)!;
  const names = new Map(options.requirements.map((r) => [r.id, r.text]));
  const units = (value: number | null) =>
    fmt(value) + (value === null ? "" : " " + output.unit);
  const pick = (selected: number) => change({ ...space, selected });
  const label = (pt: DesignPoint) =>
    axes.map((a) => a.name + " " + display(pt.inputs[a.id], a)).join(" · ");
  const unknown = points.filter((p) => p.pass === null).length;
  const firstFailure = point.cases.findIndex((c) => c.pass !== true);
  const inspectCase =
    trial >= 0
      ? trial
      : firstFailure >= 0
        ? firstFailure
        : (point.worstCase ?? 0);
  const perPage = 5;
  return (
    <>
      <div className="ds-top">
        <div>
          <h3>
            {objective.mode === "target"
              ? "Target " + units(objective.target!)
              : objective.mode === "max"
                ? "Maximize"
                : "Minimize"}{" "}
            · {output.name}
          </h3>
          <small>
            {multi && <>{1 + space.objectives!.length} objectives · </>}
            {variables.length} variables · {requirements.length} of{" "}
            {options.requirements.length} checks · {cases.length}{" "}
            {cases.length === 1 ? "case" : "cases"} · Active worksheet inputs
          </small>
        </div>
        {cases.length > 1 && (
          <select
            aria-label="Map case"
            value={trial}
            onChange={(e) => compare(Number(e.target.value))}
          >
            <option value={-1}>All cases</option>
            {cases.map((c, i) => (
              <option key={i} value={i}>
                {c.name} · {c.passed} pass
              </option>
            ))}
          </select>
        )}
        {!readOnly && (
          <button onClick={() => setup?.(true)}>
            <SlidersHorizontal size={15} />
            Edit search
          </button>
        )}
      </div>
      <div className="ds-results">
        <div className="ds-stack">
          {multi && trial === -1 && !ranked.length && cases[0].passed > 0 && (
            <div className="ds-top">
              <small>
                No point passes every case. Compare the nominal trade-offs.
              </small>
              <button onClick={() => compare(0)}>
                Explore nominal · {cases[0].passed} pass
              </button>
            </div>
          )}
          {multi && (
            <TradeoffChart
              caseName={cases[trial]?.name}
              {...{ space, options, pick }}
              point={chart.points[point.index]}
              result={chart}
            />
          )}
          <section>
            <div className="ds-top">
              <h3>
                {trial >= 0 ? cases[trial].passed : ranked.length} /{" "}
                {points.length}{" "}
                {requirements.length
                  ? "meet all selected checks"
                  : "resolved without checks"}
                {trial >= 0 && " · " + cases[trial].name}
              </h3>
            </div>
            {unknown > 0 && (
              <small>{unknown} unresolved points excluded from ranking</small>
            )}
            {variables.slice(2).map((v, j) => {
              const stride = variables
                .slice(0, j + 2)
                .reduce((n, a) => n * a.steps, 1);
              const at = Math.floor(point.index / stride) % v.steps;
              return (
                <label className="ds-line" key={v.id}>
                  {axes[j + 2].name}
                  <input
                    type="range"
                    aria-label={"Slice " + axes[j + 2].name}
                    min={0}
                    max={v.steps - 1}
                    step={1}
                    value={at}
                    onChange={(e) =>
                      pick(point.index + (Number(e.target.value) - at) * stride)
                    }
                  />
                  {display(point.inputs[v.id], axes[j + 2])}
                </label>
              );
            })}
            <MapGrid {...{ point, space, result, axes, pick, trial }} />
            {!readOnly && (
              <>
                <div className="ds-line">
                  <button onClick={() => refine(false)}>Refine search</button>
                  <button onClick={() => refine(true)}>
                    Refine near point
                  </button>
                </div>
                <small>
                  Keep existing points and sample between them. All-case
                  refinement favors{" "}
                  {ranked.length
                    ? "trade-offs and pass boundaries"
                    : "smaller relative violations"}
                  . Local refinement follows point #{point.index}.
                </small>
                {issue && <p role="alert">{issue}</p>}
              </>
            )}
          </section>
          {cases.length > 1 && (
            <section>
              <h3>
                Passing points by case{" "}
                <small>All {points.length} combinations</small>
              </h3>
              {cases.map((c, i) => (
                <button
                  className="ds-trial"
                  key={i}
                  aria-pressed={trial === i}
                  onClick={() => compare(trial === i ? -1 : i)}
                >
                  <span>{c.name}</span>
                  <span className="ds-track">
                    <i
                      style={{
                        width: (100 * c.passed) / points.length + "%",
                      }}
                    />
                  </span>
                  <b>{c.passed}</b>
                </button>
              ))}
              <small>
                Choose a case to inspect it. The ranking still requires every
                case.
              </small>
            </section>
          )}
          <section>
            <h3>
              Sensitivity <small>Other inputs held fixed</small>
            </h3>
            {sensitivity.map((s) => (
              <div className="ds-row" key={s.id}>
                <b>{axes.find((a) => a.id === s.id)!.name}</b>
                <span>Span {units(s.span)}</span>
                <span>
                  {s.switches}/{s.pairs} pass changes
                </span>
              </div>
            ))}
            <small>
              Largest primary objective range in a single slice and changes of
              verdict between resolved neighbors.
            </small>
          </section>
        </div>
        <div className="ds-stack">
          <section aria-label="Selected design" aria-live="polite">
            <h3>
              Point #{point.index}
              {cases.length > 1 && " · All cases"}
              <span data-pass={point.pass ?? undefined}>
                {requirements.length
                  ? verdict(point.pass)
                  : point.pass
                    ? "Resolved"
                    : "Unresolved"}
              </span>
            </h3>
            <div className="ds-tags">
              {axes.map((a) => (
                <span key={a.id}>
                  {a.name} <b>{display(point.inputs[a.id], a)}</b>
                </span>
              ))}
            </div>
            {cases.length > 1 && (
              <small>
                Meets {point.cases.filter((c) => c.pass).length} of{" "}
                {cases.length} cases ·{" "}
                {point.cases.filter((c) => c.pass === null).length} unresolved
              </small>
            )}
            {point.cases.map((c, i) => (
              <details key={i} open={inspectCase === i}>
                <summary>
                  <span data-pass={c.pass ?? undefined}>
                    {c.name} · {units(c.value)}
                    {c.pass === false
                      ? " · failed"
                      : c.pass === null
                        ? " · unresolved"
                        : ""}
                  </span>
                </summary>
                {i > 0 && (
                  <small>
                    {Object.entries(space.cases[i - 1].inputs)
                      .map(([id, n]) => {
                        const a = options.inputs.find((a) => a.id === id)!;
                        return a.name + " " + display(n, a);
                      })
                      .join(" · ")}
                  </small>
                )}
                {space.objectives?.map((goal, k) => {
                  const o = options.outputs.find((a) => a.id === goal.id)!;
                  return (
                    <div className="ds-row" key={o.id}>
                      <span>{o.name}</span>
                      <b>
                        {fmt(c.values[k + 1])} {o.unit}
                      </b>
                    </div>
                  );
                })}
                {c.error && <p>{c.error}</p>}
                {c.checks.map((r) => (
                  <div key={r.id} className="ds-row">
                    <span>
                      {names.get(r.id)}
                      {r.boundary && <small>{r.boundary}</small>}
                    </span>
                    <b
                      title={"Actual " + r.actual + " · bound " + r.bound}
                      data-pass={r.pass ?? undefined}
                    >
                      {r.error ??
                        (r.pass ? "Met" : "Failed") +
                          " · " +
                          fmt(r.margin) +
                          " " +
                          r.unit}
                    </b>
                  </div>
                ))}
              </details>
            ))}
            <small>
              Signed margins shown in base units. Keep saves only the design
              variables.
            </small>
          </section>
          {space.uncertainty && (
            <UncertaintyResults {...{ page, space, options, point }} />
          )}
          <section>
            <h3>
              {onlyFrontier ? "Frontier designs" : "Ranked designs"}
              {cases.length > 1 && " · All cases"}{" "}
              <small>
                {objective.mode === "target"
                  ? "Worst absolute error"
                  : "Worst case"}
              </small>
            </h3>
            {multi && (
              <div className="ds-line">
                <button
                  aria-pressed={onlyFrontier}
                  onClick={() => {
                    filter(true);
                    scroll(0);
                  }}
                >
                  Frontier · {result.frontier.length}
                </button>
                <button
                  aria-pressed={!onlyFrontier}
                  onClick={() => {
                    filter(false);
                    scroll(0);
                  }}
                >
                  All passing · {ranked.length}
                </button>
              </div>
            )}
            {!ranked.length && (
              <p>
                No sampled point qualifies. Review failed checks, assumptions
                and ranges.
              </p>
            )}
            {list.slice(start, start + perPage).map((idx, i) => (
              <button
                className="ds-rank"
                aria-pressed={point.index === idx}
                key={idx}
                onClick={() => pick(idx)}
              >
                <span>
                  {start + i + 1}. {label(points[idx])}
                </span>
                <b>{units(points[idx].score)}</b>
              </button>
            ))}
            {list.length > perPage && (
              <div className="ds-top">
                <button
                  disabled={!start}
                  onClick={() => scroll(start - perPage)}
                  aria-label="Previous designs"
                >
                  <ChevronLeft size={14} />
                </button>
                <small>
                  {start + 1}–{Math.min(start + perPage, list.length)} of{" "}
                  {list.length}
                </small>
                <button
                  disabled={start + perPage >= list.length}
                  onClick={() => scroll(start + perPage)}
                  aria-label="Next designs"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </section>
          {failures.length > 0 && (
            <section>
              <h3>What ruled points out?</h3>
              {failures.map((f) => (
                <div key={f.id} className="ds-row">
                  <span>{names.get(f.id)}</span>
                  <b>
                    {f.failed} failed
                    {f.unresolved ? " · " + f.unresolved + " unresolved" : ""}
                  </b>
                </div>
              ))}
              <small>
                Counts can overlap. A sampled search can miss solutions between
                points.
              </small>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
