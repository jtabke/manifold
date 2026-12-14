import { useMemo } from "react";
import { designCheckAt } from "../designSpace";
import type {
  designSpaceOptions,
  DesignSpace,
  DesignSpaceResult,
  DesignPoint,
} from "../designSpace";
import { fmt, display } from "./designFormatting";
import {
  PreviewMarker,
  ReferenceMarker,
  useDesignGesture,
  type BrushControls,
} from "./DesignGesture";
type Axis = ReturnType<typeof designSpaceOptions>["inputs"][number];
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
export function MapGrid({
  space,
  result,
  point,
  axes,
  pick,
  trial,
  check,
  brushMode,
  brush,
  peek,
  previewIndex,
}: BrushControls & {
  space: DesignSpace;
  result: DesignSpaceResult;
  point: DesignPoint;
  axes: Axis[];
  pick: (index: number) => void;
  trial: number;
  check?: string;
}) {
  const { variables } = space;
  const nx = variables[0].steps,
    ny = variables[1]?.steps ?? 1;
  const offset = point.index - (point.index % (nx * ny));
  const bucket = useMemo(() => {
    const slice = result.points.slice(offset, offset + nx * ny);
    const cells = slice.map((p) => {
      if (!check)
        return trial < 0 ? { pass: p.pass, value: p.score } : p.cases[trial];
      const margin = designCheckAt(p, trial, check);
      return {
        pass: margin?.margin == null ? null : margin.pass,
        value: margin?.margin ?? null,
        unit: margin?.unit,
      };
    });
    const margins = check
      ? cells.flatMap((c) => (c.value === null ? [] : [c.value]))
      : [];
    const minimum = Math.min(...margins);
    const maximum = Math.max(...margins);
    const extent = Math.max(-minimum, maximum);
    const sample = cells.find((c) => c.value !== null);
    const scores = cells.flatMap((c) =>
      c.pass && c.value !== null ? [c.value] : [],
    );
    const low = Math.min(...scores),
      high = Math.max(...scores);
    const horizontal = cellsForAxis(variables[0]),
      vertical = cellsForAxis(variables[1]);
    const paths = new Map<number, string>();
    const cellPath = (i: number) => {
      const col = i % nx,
        row = Math.floor(i / nx);
      const x = horizontal.edges,
        y = vertical.edges;
      return `M${x[col]} ${ny - y[row + 1]}H${x[col + 1]}V${ny - y[row]}H${x[col]}Z`;
    };
    cells.forEach(({ pass, value }, i) => {
      const cases = trial < 0 ? slice[i].cases : [slice[i].cases[trial]];
      const failed = cases.reduce(
        (n, c) => n + c.checks.filter((r) => r.pass === false).length,
        0,
      );
      const checks = cases.length * space.requirements.length;
      // For one check scale intensity by absolute margin on either side
      // of zero. Keep the solver's strict/inclusive verdict at the boundary.
      const intensity =
        extent > 0 ? Math.round(7 * (Math.abs(value ?? 0) / extent)) : 0;
      const bin =
        pass === null
          ? -1
          : check
            ? pass
              ? intensity
              : -3 - intensity
            : !pass
              ? -2 - Math.round((8 * failed) / Math.max(1, checks))
              : high === low
                ? 7
                : Math.round(7 * ((value! - low) / (high - low)));
      const path = cellPath(i);
      paths.set(bin, (paths.get(bin) ?? "") + path);
    });
    return {
      paths,
      cellPath,
      horizontal,
      vertical,
      low,
      high,
      passed: scores.length,
      range: margins.length ? [minimum, maximum] : undefined,
      unit: sample && "unit" in sample ? sample.unit : "",
    };
  }, [
    offset,
    result,
    nx,
    ny,
    variables,
    trial,
    check,
    space.requirements.length,
  ]);
  const ix = point.index % nx,
    iy = Math.floor((point.index - offset) / nx);
  const reference = space.reference;
  const visible = (id: number) => id >= offset && id < offset + nx * ny;
  const marker = (index: number) => ({
    index,
    u: bucket.horizontal.center(index % nx) * 100,
    v: (1 - bucket.vertical.center(Math.floor((index - offset) / nx))) * 100,
  });
  const marked = useMemo(
    () =>
      space.selection
        ?.filter((id) => id >= offset && id < offset + nx * ny)
        .map((id) => bucket.cellPath(id - offset))
        .join(""),
    [space.selection, offset, nx, ny, bucket],
  );
  const column = (u: number) => bucket.horizontal.index(u / 100);
  const row = (v: number) => bucket.vertical.index(1 - v / 100);
  const { handlers, rectangle } = useDesignGesture({
    index: point.index,
    selection: space.selection,
    brushMode,
    brush,
    peek,
    previewIndex,
    pick,
    oneAxis: ny === 1,
    hit: ({ u, v }) => offset + row(v) * nx + column(u),
    within: ({ left, top, right, bottom }) => {
      const start = column(left),
        end = column(right),
        low = row(bottom),
        high = row(top);
      const indices = [];
      for (let r = low; r <= high; r++)
        for (let c = start; c <= end; c++) indices.push(offset + r * nx + c);
      return indices;
    },
  });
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
          style={{ height: ny === 1 ? 96 : "var(--ds-chart-height, 320px)" }}
          role="group"
          tabIndex={0}
          aria-label={"Design grid. Arrow keys to move. " + describe}
          aria-description="Hover to preview. Click or drag to hold. Shift-drag to select a region. Space toggles a point."
          {...handlers}
          onKeyDown={(e) => {
            handlers.onKeyDown(e);
            if (e.defaultPrevented) return;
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
            e.stopPropagation();
            peek?.();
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
            {marked && <path className="ds-brushed" d={marked} />}
          </svg>
          {previewIndex !== undefined && visible(previewIndex) && (
            <PreviewMarker {...marker(previewIndex)} />
          )}
          {reference !== undefined && visible(reference) && (
            <ReferenceMarker {...marker(reference)} />
          )}
          <i
            style={{
              left: bucket.horizontal.center(ix) * 100 + "%",
              top: (1 - bucket.vertical.center(iy)) * 100 + "%",
            }}
          />
          {rectangle}
        </div>
        <div className="ds-base">
          <span>{display(variables[0].low, x)}</span>
          <b>{x.name}</b>
          <span>{display(variables[0].high, x)}</span>
        </div>
      </div>
      <div className="ds-legend">
        <span data-pass="true">
          {bucket.passed}{" "}
          {check
            ? "meet this check"
            : space.requirements.length
              ? "pass"
              : "resolved"}{" "}
          in view
        </span>
        <span data-pass="false">
          {check ? "Fails this check" : "Share of failed checks"}
        </span>
        <span>Unresolved</span>
        {reference !== undefined && !visible(reference) && (
          <small>A is on a different slice</small>
        )}
      </div>
      {check && (
        <small className="ds-margin-scale">
          {trial < 0 && result.cases.length > 1
            ? "Worst margin"
            : "Signed margin"}{" "}
          ·{" "}
          {bucket.range ? (
            <>
              {fmt(bucket.range[0])} to {fmt(bucket.range[1])} {bucket.unit}
            </>
          ) : (
            "Unavailable"
          )}{" "}
          · All checks still apply
        </small>
      )}
      {!check && bucket.passed > 0 && (
        <small>
          Green ·{" "}
          {trial < 0 && space.objective.mode === "target"
            ? "absolute error"
            : "objective"}{" "}
          {fmt(bucket.low)} – {fmt(bucket.high)}
        </small>
      )}
    </>
  );
}
