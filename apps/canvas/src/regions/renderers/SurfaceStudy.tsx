import type { CandidateLinkState } from "./CandidateLink";
import { CandidateMarks } from "./CandidateMarks";
import { scaleUnitValue, unscaleUnitValue } from "../../notebook/scientific";
import { memo, useId, useState, type PointerEvent } from "react";
import type { Page, Plot } from "../document";
import { responseQuantity } from "../responsePlot";
import { project } from "../worksheetProjection";
import {
  contourLevels,
  initialAxisRange,
  surfaceGrid,
  surfaceProbe,
  surfaceStudyOptions,
  validateSurfaceStudy,
  type SurfaceStudy,
  type SurfaceGrid,
  type StudyAxis,
  type StudySample,
} from "../surfaceStudy";
import { fraction, heatmapPaths, isolines, ramp } from "./surfaceGeometry";
import "../styles/surfaceStudy.css";

type Props = {
  candidates?: CandidateLinkState;
  gridPage?: Page;
  page: Page;
  plot: Plot;
  study: SurfaceStudy;
  change: (study: SurfaceStudy) => void;
  readOnly?: boolean;
  onValidityChange?: (valid: boolean) => void;
};
const fmt = (n: number, digits = 5) => String(Number(n.toPrecision(digits)));
const shown = (axis: StudyAxis, n: number) =>
  unscaleUnitValue(n - axis.offset, axis.scale);
const label = (a: { name: string; unit: string }) =>
  a.name + (a.unit ? " (" + a.unit + ")" : "");
const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);

const SurfaceLayer = memo(function SurfaceLayer({
  grid,
  contours,
  levels,
}: {
  grid: SurfaceGrid;
  contours: boolean;
  levels?: number[];
}) {
  const pattern = useId();
  const { paths, failures } = heatmapPaths(grid);
  const { min, max } = grid.summary;
  return (
    <>
      <defs>
        <pattern
          id={pattern}
          width="2.2"
          height="3.6"
          patternUnits="userSpaceOnUse"
        >
          <path d="M0 3.6 L2.2 0" stroke="#ffffff85" strokeWidth=".28" />
        </pattern>
      </defs>
      <g shapeRendering="crispEdges">
        {[...paths].map(([fill, d]) => (
          <path key={fill} fill={fill} d={d} />
        ))}
      </g>
      {failures && (
        <path
          data-study-failed=""
          d={failures}
          fill={"url(#" + pattern + ")"}
        />
      )}
      {contours &&
        min !== null &&
        max !== null &&
        min !== max &&
        contourLevels(grid, levels)
          .filter((n) => n >= min && n <= max)
          .map((level) => {
            return (
              <path
                key={level}
                data-isoline={level}
                d={isolines(grid, level)}
                fill="none"
                stroke="#171329"
                strokeOpacity=".8"
                strokeWidth="1.45"
                vectorEffect="non-scaling-stroke"
              >
                <title>
                  {fmt(level)} {grid.output.unit}
                </title>
              </path>
            );
          })}
    </>
  );
});

function AxisTicks({
  axis,
  range,
  vertical,
}: {
  axis: StudyAxis;
  range: [number, number];
  vertical?: boolean;
}) {
  return (
    <div
      className={vertical ? "surf-yticks" : "surf-xticks"}
      aria-hidden="true"
    >
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <span
          key={t}
          style={vertical ? { bottom: t * 100 + "%" } : { left: t * 100 + "%" }}
        >
          {fmt(shown(axis, range[0] + (range[1] - range[0]) * t))}
        </span>
      ))}
    </div>
  );
}

function Section({
  grid,
  selected,
  vertical,
  move,
}: {
  grid: SurfaceGrid;
  selected: StudySample;
  vertical?: boolean;
  move: (v: number) => void;
}) {
  const axis = vertical ? grid.y : grid.x;
  const coords = vertical ? grid.ys : grid.xs;
  const from = vertical ? "y" : "x",
    fixed = vertical ? "x" : "y";
  const n = coords.length;
  const index = (vertical ? grid.xs : grid.ys).indexOf(selected[fixed]);
  const values = coords.map((v, i) => {
    if (index < 0)
      return vertical ? grid.read(selected.x, v) : grid.read(v, selected.y);
    return grid.items[vertical ? i * n + index : index * n + i];
  });
  if (!coords.includes(selected[from])) {
    values.push(selected);
    values.sort((a, b) => a[from] - b[from]);
  }
  const samples = values.flatMap((p) => (p.value === null ? [] : [p.value]));
  const min = Math.min(...samples),
    max = Math.max(...samples);
  const x = (v: number) => 100 * fraction(v, coords[0], coords[n - 1]);
  const y = (value: number) => 91 - 82 * fraction(value, min, max);
  let d = "",
    join = false;
  for (const p of values) {
    if (p.value !== null)
      d += (join ? "L" : "M") + x(p[from]) + " " + y(p.value);
    join = p.value !== null;
  }
  return (
    <div className="surf-section">
      <div>
        <span>{axis.name}</span>
        <label>
          <Field
            name={"Exact " + axis.name}
            value={shown(axis, selected[from])}
            commit={(n) => move(scaleUnitValue(n, axis.scale) + axis.offset)}
          />{" "}
          {axis.unit}
        </label>
      </div>
      <div className="surf-cut" data-section={from}>
        {samples.length > 0 ? (
          <>
            <span>{fmt(max, 4)}</span>
            {min !== max && <span>{fmt(min, 4)}</span>}
          </>
        ) : (
          <span>Unavailable</span>
        )}
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <path
            d="M0 9H100M0 50H100M0 91H100"
            stroke="var(--canvas-border)"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={d}
            stroke="var(--canvas-accent)"
            strokeWidth="2"
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={"M" + x(selected[from]) + " 0V100"}
            stroke="var(--canvas-muted)"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {selected.value !== null && (
          <i
            style={{
              left: x(selected[from]) + "%",
              top: y(selected.value) + "%",
            }}
          />
        )}
      </div>
      <input
        aria-label={"Probe " + axis.name}
        type="range"
        min={0}
        max={n - 1}
        value={Math.round((x(selected[from]) * (n - 1)) / 100)}
        aria-valuetext={fmt(shown(axis, selected[from]), 7) + " " + axis.unit}
        onChange={(e) => move(coords[e.currentTarget.valueAsNumber])}
      />
      <div>
        <span>{fmt(shown(axis, coords[0]))}</span>
        <span>{fmt(shown(axis, coords[n - 1]))}</span>
      </div>
    </div>
  );
}

function Field({
  name,
  value,
  commit,
}: {
  name: string;
  value: number;
  commit: (n: number) => void;
}) {
  return (
    <input
      aria-label={name}
      type="number"
      step="any"
      defaultValue={fmt(value, 12)}
      key={value}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        if (e.currentTarget.value !== fmt(value, 12)) {
          const n = e.currentTarget.valueAsNumber;
          e.currentTarget.value = fmt(value, 12);
          commit(n);
        }
      }}
    />
  );
}

export function SurfaceStudyEditor({
  candidates,
  gridPage,
  page,
  plot,
  study,
  change,
  readOnly,
  onValidityChange,
}: Props) {
  const [message, setMessage] = useState("");
  function error(text: string) {
    setMessage(text);
    onValidityChange?.(!text);
  }
  let grid: SurfaceGrid;
  try {
    // Moving along an axis changes the probe, but all sampled pairs remain valid.
    grid = surfaceGrid(gridPage ?? page, plot, study);
    if (gridPage) {
      const p = project(page);
      const axis = (a: StudyAxis) => ({
        ...a,
        value: responseQuantity(p, a.id)?.value ?? a.value,
      });
      grid = { ...grid, x: axis(grid.x), y: axis(grid.y) };
    }
  } catch (e) {
    return <div role="alert">{(e as Error).message}</div>;
  }
  const { x, y, output, summary, items, xs, ys } = grid;
  const { selected } = surfaceProbe(grid, study.point);
  const { value, pass } = selected;
  const atEdge =
    !study.point && (x.value !== selected.x || y.value !== selected.y);
  const probe = (a: number, b: number) => {
    update({ point: [a, b] });
  };
  const reset = () => {
    const next = { ...study };
    delete next.point;
    change(next);
    error("");
  };
  const update = (patch: Partial<SurfaceStudy>) => {
    const next = { ...study, ...patch };
    if (next.requirements === undefined) delete next.requirements;
    if (next.levels === undefined) delete next.levels;
    if (next.point && (patch.xRange || patch.yRange || patch.input)) {
      const [a, b] = next.point;
      if (
        patch.input ||
        a < next.xRange[0] ||
        a > next.xRange[1] ||
        b < next.yRange[0] ||
        b > next.yRange[1]
      )
        delete next.point;
    }
    try {
      validateSurfaceStudy(page, plot, next);
      error("");
      change(next);
    } catch (e) {
      error((e as Error).message);
    }
  };
  const pin = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = (t: number) =>
      Math.round(clamp(t, 0, 1) * (study.resolution - 1));
    probe(
      xs[at((e.clientX - r.left) / r.width)],
      ys[at((r.bottom - e.clientY) / r.height)],
    );
  };
  const px = 100 * fraction(selected.x, ...study.xRange),
    py = 100 * fraction(selected.y, ...study.yRange);
  const { min, max } = summary;
  const levels = contourLevels(grid, study.levels);
  const levelText = study.levels
    ? levels.map((n) => fmt(n, 12)).join(", ")
    : "";
  const options = surfaceStudyOptions(page, plot);
  const reading =
    value === null ? "Unavailable" : fmt(value, 7) + " " + output.unit;
  const status = pass === null ? "Unchecked" : pass ? "Pass" : "Fail";
  const texts = project(page).texts;
  return (
    <div className="surf-study">
      {!readOnly && (
        <div className="surf-sampling">
          {([x, y] as const).map((a, i) => {
            const key = i ? "yRange" : "xRange";
            return (
              <div key={a.id}>
                {i && options.length > 1 ? (
                  <select
                    aria-label="Vertical input"
                    value={y.id}
                    onChange={(e) => {
                      const axis = options.find(
                        (o) => o.id === e.target.value,
                      )!;
                      update({
                        input: axis.id,
                        yRange: initialAxisRange(axis),
                      });
                    }}
                  >
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {label(o)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{label(a)}</span>
                )}
                {study[key].map((bound, j) => (
                  <Field
                    key={j}
                    name={(i ? "Y" : "X") + " " + (j ? "maximum" : "minimum")}
                    value={shown(a, bound)}
                    commit={(n) => {
                      const range = study[key].slice();
                      range[j] = scaleUnitValue(n, a.scale) + a.offset;
                      update({ [key]: range });
                    }}
                  />
                ))}
              </div>
            );
          })}
          <div>
            <span>Samples / axis</span>
            <Field
              name="Samples per axis"
              value={study.resolution}
              commit={(resolution) => update({ resolution })}
            />
          </div>
          <label>
            <input
              type="checkbox"
              checked={study.contours}
              onChange={(e) => update({ contours: e.target.checked })}
            />{" "}
            Contours
          </label>
          {study.contours && (
            <label>
              Levels {output.unit}
              <input
                type="text"
                aria-label="Contour levels"
                title="Enter comma-separated output values or leave blank for automatic levels"
                placeholder="Automatic"
                key={levelText}
                defaultValue={levelText}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => {
                  const value = e.currentTarget.value.trim();
                  if (value === levelText) return;
                  e.currentTarget.value = levelText;
                  const values = value
                    .split(",")
                    .map((part) =>
                      part.trim()
                        ? scaleUnitValue(Number(part), output.scale) +
                          output.offset
                        : NaN,
                    );
                  update({ levels: value ? values : undefined });
                }}
              />
            </label>
          )}
        </div>
      )}
      {grid.available.length > 0 && (
        <details className="surf-coverage">
          <summary>
            Checking {grid.checks.length} of {grid.available.length}{" "}
            requirements ·{" "}
            {study.requirements ? "Selected checks" : "Plotted output only"}
          </summary>
          {!readOnly && (
            <>
              <button onClick={() => update({ requirements: grid.available })}>
                Check all
              </button>
              <button onClick={() => update({ requirements: undefined })}>
                Use output checks
              </button>
              {grid.available.map((id) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={grid.checks.includes(id)}
                    onChange={(e) =>
                      update({
                        requirements: e.target.checked
                          ? [...grid.checks, id]
                          : grid.checks.filter((x) => x !== id),
                      })
                    }
                  />
                  {texts[id]}
                </label>
              ))}
            </>
          )}
        </details>
      )}
      {message && (
        <div role="alert">
          {message}{" "}
          <button type="button" onClick={() => error("")}>
            Use previous values
          </button>
        </div>
      )}
      <div className="surf-body">
        <div className="surf-map">
          <div className="surf-top">
            <b>{label(output)}</b>
            <span className="surf-count">
              {items.length.toLocaleString()} samples
            </span>
            <b className="surf-point">
              {reading}
              {grid.checks.length > 0 && " · " + status}
            </b>
          </div>
          <div className="surf-chart">
            <span className="surf-vertical">{label(y)}</span>
            <AxisTicks axis={y} range={study.yRange} vertical />
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              role="img"
              aria-label={
                "Design map of " +
                output.name +
                " against " +
                x.name +
                " and " +
                y.name
              }
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                pin(e);
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) pin(e);
              }}
            >
              <SurfaceLayer
                grid={grid}
                contours={study.contours}
                levels={study.levels}
              />
              <path
                d={"M" + px + " 0V100M0 " + (100 - py) + "H100"}
                stroke="#ffffffb0"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <i style={{ left: px + "%", bottom: py + "%" }} />
            {candidates && (
              <CandidateMarks
                link={candidates}
                page={page}
                input={x.id}
                outputs={[y.id]}
                x={(v) => 100 * fraction(v, ...study.xRange)}
                y={(v) => 100 - 100 * fraction(v, ...study.yRange)}
                operating={{ x: px, y: 100 - py }}
                surface
                bounds={[0, 0, 100, 100]}
              />
            )}
            <AxisTicks axis={x} range={study.xRange} />
            <span className="surf-horizontal">{label(x)}</span>
          </div>
          {min !== null && max !== null && (
            <div className="surf-legend">
              <span>
                {fmt(min)} {output.unit}
              </span>
              {min !== max && (
                <>
                  <div style={{ backgroundImage: ramp }}>
                    {study.contours &&
                      levels
                        .filter((n) => n >= min && n <= max)
                        .map((n) => (
                          <i
                            key={n}
                            style={{ left: fraction(n, min, max) * 100 + "%" }}
                            title={fmt(n) + " " + output.unit}
                          />
                        ))}
                  </div>
                  <span>
                    {fmt(max)} {output.unit}
                  </span>
                </>
              )}
            </div>
          )}
          {study.contours && study.levels && (
            <div className="surf-status">
              Contours ·{" "}
              {levels
                .map(
                  (n) =>
                    fmt(n) +
                    (min === null || max === null || n < min || n > max
                      ? " (outside range)"
                      : ""),
                )
                .join(", ")}{" "}
              {output.unit}
            </div>
          )}
          <div className="surf-status">
            {grid.checks.length > 0 && (
              <>
                <span>{summary.passed} passed</span>
                <span className="surf-fail">{summary.failed} failed</span>
              </>
            )}
            {summary.unavailable > 0 && (
              <span>{summary.unavailable} unavailable</span>
            )}
            {summary.unresolved > 0 && (
              <span>{summary.unresolved} unresolved checks</span>
            )}
          </div>
        </div>
        <div className="surf-details">
          <div className="surf-top">
            <b>Probe</b>
            <button type="button" disabled={!study.point} onClick={reset}>
              Reset probe
            </button>
          </div>
          <div className="surf-result" aria-live="polite">
            <strong>{reading}</strong>
            {grid.checks.length > 0 && (
              <span data-pass={pass ?? undefined}>{status}</span>
            )}
          </div>
          {grid.checks.length > 0 && (
            <div className="surf-checks">
              {grid.atPoint(selected).map(({ id, pass }) => (
                <span key={id}>
                  {texts[id]} ·{" "}
                  {pass === null ? "unresolved" : pass ? "met" : "not met"}
                </span>
              ))}
            </div>
          )}
          {atEdge && (
            <p>
              Current inputs are outside the map. The probe shows the nearest
              edge. Keeping a design uses the displayed edge values.
            </p>
          )}
          <Section
            grid={grid}
            selected={selected}
            move={(v) => probe(v, selected.y)}
          />
          <Section
            grid={grid}
            selected={selected}
            vertical
            move={(v) => probe(selected.x, v)}
          />
          <p>
            Select a point on the map or move the sliders to explore each
            section.
          </p>
        </div>
      </div>
    </div>
  );
}
