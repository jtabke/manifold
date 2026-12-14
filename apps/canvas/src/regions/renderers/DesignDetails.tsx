import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type {
  DesignSpace,
  DesignSpaceResult,
  DesignPoint,
  designSpaceOptions,
} from "../designSpace";
import { fmt, display } from "./designFormatting";
type Details = {
  space: DesignSpace;
  result: DesignSpaceResult;
  point: DesignPoint;
  options: ReturnType<typeof designSpaceOptions>;
};
const verdict = (p: boolean | null) =>
  p === null ? "Unresolved" : p ? "Meets checks" : "Fails checks";
function pointLabels({ space, options }: Details) {
  const axes = space.variables.map(
    (v) => options.inputs.find((a) => a.id === v.id)!,
  );
  const output = options.outputs.find((o) => o.id === space.objective.id)!;
  const units = (value: number | null) =>
    fmt(value) + (value === null ? "" : " " + output.unit);
  return { axes, units };
}
export function PointDetails(props: Details & { trial: number }) {
  const { space, point, options, result, trial } = props;
  const { cases } = result;
  const { objective, requirements } = space;
  const multi = !!space.objectives?.length;
  const names = new Map(options.requirements.map((r) => [r.id, r.text]));
  const { axes, units } = pointLabels(props);
  const firstFailure = point.cases.findIndex((c) => c.pass !== true);
  const inspectCase =
    trial >= 0
      ? trial
      : firstFailure >= 0
        ? firstFailure
        : (point.worstCase ?? 0);
  return (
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
          Meets {point.cases.filter((c) => c.pass).length} of {cases.length}{" "}
          cases · {point.cases.filter((c) => c.pass === null).length} unresolved
        </small>
      )}
      {multi && (
        <div className="ds-scores">
          <small>Worst case per goal</small>
          {[objective, ...(space.objectives ?? [])].map((goal, k) => {
            const o = options.outputs.find((o) => o.id === goal.id)!;
            return (
              <div key={o.id} className="ds-row">
                <span>
                  {o.name}
                  {goal.mode === "target" ? " error" : ""}
                </span>
                <b>
                  {fmt(point.scores[k])} {o.unit}
                </b>
              </div>
            );
          })}
        </div>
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
  );
}
export function RankedDesigns(
  props: Details & {
    pick: (index: number) => void;
    peek: (index?: number) => void;
  },
) {
  const { space, point, result, pick } = props;
  const { cases, points, ranked } = result;
  const { objective } = space;
  const { axes, units } = pointLabels(props);
  const multi = !!space.objectives?.length;
  const [onlyFrontier, filter] = useState(multi);
  const [offset, scroll] = useState(0);
  const perPage = 5;
  const list = onlyFrontier ? result.frontier : ranked;
  const start = offset >= list.length ? 0 : offset;
  const label = (pt: DesignPoint) =>
    axes.map((a) => a.name + " " + display(pt.inputs[a.id], a)).join(" · ");
  return (
    <section>
      <h3>
        {onlyFrontier ? "Frontier designs" : "Ranked designs"}
        {cases.length > 1 && " · All cases"}{" "}
        <small>
          {objective.mode === "target" ? "Worst absolute error" : "Worst case"}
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
          No sampled point qualifies. Review failed checks, assumptions and
          ranges.
        </p>
      )}
      {list.slice(start, start + perPage).map((idx, i) => (
        <button
          className="ds-rank"
          aria-pressed={point.index === idx}
          key={idx}
          onPointerMove={(e) => {
            if (e.pointerType !== "touch" && !e.buttons)
              props.peek(idx === point.index ? undefined : idx);
          }}
          onPointerLeave={() => props.peek()}
          onClick={() => {
            props.peek();
            pick(idx);
          }}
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
  );
}
