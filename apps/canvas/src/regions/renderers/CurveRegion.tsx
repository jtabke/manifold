import { isDialogEvent } from "../interaction/modalInput";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import { GripVertical, MoreHorizontal } from "lucide-react";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { unitLabel } from "../../notebook/math";
import { sweep } from "../worksheetProjection";
import {
  canAddResponseOutput,
  MAX_RESPONSE_LINES,
  plotOutputs,
  RESPONSE_COLORS,
  responseQuantity,
  sameResponseUnits,
  scaledResponsePlot,
} from "../responsePlot";
import {
  displayWorksheetValue,
  preferredWorksheetUnit,
} from "../worksheetDisplayUnit";
import { DisplaySettings } from "./DisplaySettings";
import {
  nearestPlotSample,
  PlotProbeGuide,
  PlotProbeReadout,
  plotPointer,
  usePlotProbe,
} from "./PlotProbe";
import {
  RegionSession,
  project,
  positions,
  type Plot,
  type Point,
} from "../document";
import { useLayoutGesture } from "../interaction/useLayoutGesture";
const format = (n: number, digits = 5) =>
  Number(n.toPrecision(digits)).toString();
const linePatterns = ["none", "7 3", "2 3", "7 3 2 3"] as const;

export function CurveRegion({
  session,
  workingPage,
  zoom,
  layoutCancelVersion,
  cancelLayout,
  comparisonContext,
  previewOnMove,
  finishInput,
  commands,
  quiet,
  revert,
  plot,
  selected,
  compare,
  select,
  move,
  resize,
  inspect,
  runChecked,
  checkedUnavailable,
  setOutputs,
  branch,
  reveal,
  setInput,
}: {
  session: RegionSession;
  zoom: number;
  layoutCancelVersion: number;
  cancelLayout: () => void;
  workingPage: import("../document").Page;
  comparisonContext?: string;
  previewOnMove: boolean;
  finishInput: () => void;
  commands: () => void;
  quiet: boolean;
  revert: () => void;
  plot: Plot;
  selected: boolean;
  compare: boolean;
  select: () => void;
  move: (at: Point) => void;
  resize: (w: number, h: number) => void;
  inspect: () => void;
  runChecked?: () => void;
  checkedUnavailable?: string;
  setOutputs: (outputs: string[], colors: Record<string, string>) => void;
  branch: () => void;
  reveal: () => void;
  setInput: (id: string, x: number, anchor?: Element) => void;
}) {
  const page = workingPage,
    p = project(page),
    at = plot.at || positions(page)[plot.id];
  const layout = useLayoutGesture({
    geometry: { ...plot, at },
    zoom,
    cancelVersion: layoutCancelVersion,
    minWidth: 380,
    minHeight: 260,
    cancel: cancelLayout,
    complete: (geometry, resizing) =>
      resizing ? resize(geometry.width, geometry.height) : move(geometry.at),
  });
  const svg = useRef<SVGSVGElement>(null);
  const [preview, setPreview] = useState<number>();
  const [lineDraft, setLineDraft] = useState<string[]>();
  const [colorDraft, setColorDraft] = useState<Record<string, string>>({});
  const [highlighted, setHighlighted] = useState<string>();
  const scrub = useRef<
    | { x: number; y: number; moved: boolean; id: number; domain: Plot }
    | undefined
  >(undefined);
  const ids = useMemo(
    () =>
      compare && comparisonContext
        ? ["original", comparisonContext]
        : [page.active],
    [compare, comparisonContext, page.active],
  );
  const output = p.statements.get(plot.output),
    input = p.statements.get(plot.input),
    q = responseQuantity(p, plot.input);
  const inputUnit = q && worksheetInputUnit(input, q);
  const acceptedInput = responseQuantity(project(session.state), plot.input);
  const outputs = plotOutputs(plot);
  const multiple = outputs.length > 1;
  const domain =
    scrub.current?.domain ??
    scaledResponsePlot(page, plot, ids, [acceptedInput?.value]);
  const { low, high } = domain;
  const rawSeries = useMemo(
    () =>
      ids.flatMap((context) =>
        sweep(
          page,
          { input: plot.input, outputs: plotOutputs(plot), low, high },
          context,
        ).map((line, index) => ({ context, index, ...line })),
      ),
    [page, plot, ids, low, high],
  );
  const axis =
    responseQuantity(p, plot.output) ??
    rawSeries.find((s) => s.index === 0 && s.unit)?.unit;
  const series = rawSeries.filter(
    (s) =>
      sameResponseUnits(axis, s.unit) &&
      sameResponseUnits(
        q,
        responseQuantity(project(page, s.context), plot.input),
      ),
  );
  const available = new Set(
    series
      .filter((line) =>
        line.points.some(({ y }) => y !== undefined && Number.isFinite(y)),
      )
      .map(({ index }) => outputs[index]),
  );
  const highlight =
    multiple && highlighted && available.has(highlighted)
      ? highlighted
      : undefined;
  const dim = (index: number) =>
    highlight !== undefined && outputs[index] !== highlight;
  const displayUnit = page.regions.find(
    (r) => r.id === plot.output,
  )?.displayUnit;
  const preferredUnit = axis && preferredWorksheetUnit(axis, displayUnit);
  const axisUnit = preferredUnit?.label ?? (axis ? unitLabel(axis) : "");
  const yValue = (n: number) =>
    preferredUnit?.fromBase(axis?.absolute ? n + 273.15 : n) ?? n;
  const designs = outputs.flatMap((id, index) => {
    const result = responseQuantity(p, id);
    return result && sameResponseUnits(axis, result)
      ? [
          {
            id,
            index,
            result,
            value: result.absolute ? result.value - 273.15 : result.value,
          },
        ]
      : [];
  });
  const values = series.flatMap((s) =>
    s.points.flatMap((pt) =>
      [pt.y, pt.limit].filter(
        (v): v is number => v !== undefined && Number.isFinite(v),
      ),
    ),
  );
  const min = values.length
      ? Math.min(...values, ...designs.map((d) => d.value))
      : 0,
    max = values.length
      ? Math.max(...values, ...designs.map((d) => d.value))
      : 1,
    pad = (max - min) * 0.12 || Math.abs(min) * 0.12 || 1;
  const width = layout.value.width,
    height = layout.value.height,
    left = 62,
    right = width - 30,
    top = outputs.length > 2 ? 126 : multiple ? 101 : 78,
    bottom = height - 78;
  const xFactor = Number.isFinite(high - low) ? 1 : 0.5;
  const x = (n: number) =>
      left +
      ((n * xFactor - low * xFactor) / (high * xFactor - low * xFactor)) *
        (right - left),
    y = (n: number) =>
      bottom - ((n - min + pad) / (max - min + 2 * pad)) * (bottom - top);
  const inDomain = (n: number) => n >= low && n <= high;
  const outputName = (id: string) => {
    const statement = p.statements.get(id);
    return statement?.anonymous ? p.texts[id] : statement?.name || id;
  };
  const customColor = (index: number) => plot.lineColors?.[outputs[index]];
  const lineColor = (index: number) =>
    customColor(index) ?? (multiple ? RESPONSE_COLORS[index] : undefined);
  const lineStyle = (index: number) =>
    ({
      "--response-color": lineColor(index),
      "--response-dash": multiple ? linePatterns[index] : undefined,
    }) as CSSProperties;
  const coloredComparison = multiple || !!customColor(0);
  const samplePoints = series[0]?.points ?? [];
  const probe = usePlotProbe(samplePoints.length);
  const sampleX =
    probe.index === undefined ? undefined : samplePoints[probe.index]?.x;
  const sampleOutputs =
    probe.index === undefined
      ? []
      : series.flatMap((line) => {
          const value = line.points[probe.index!]?.y;
          if (value === undefined || !Number.isFinite(value)) return [];
          const context =
            ids.length > 1
              ? page.contexts.find((c) => c.id === line.context)?.label
              : undefined;
          const axisValue = format(yValue(value), 6);
          return [
            {
              axisValue,
              label:
                outputName(outputs[line.index]) +
                (context ? ` (${context})` : ""),
              value: `${axisValue} ${axisUnit}`.trim(),
              y: y(value),
              color: lineColor(line.index),
            },
          ];
        });
  useEffect(() => {
    const cancel = (e: KeyboardEvent) => {
      if (isDialogEvent(e)) return;
      if (e.key !== "Escape" || !scrub.current) return;
      const id = scrub.current.id;
      if (svg.current?.hasPointerCapture(id))
        svg.current.releasePointerCapture(id);
      scrub.current = undefined;
      setPreview(undefined);
      revert();
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [revert]);
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const rect = svg.current!.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(
        1,
        (((e.clientX - rect.left) / rect.width) * width - left) /
          (right - left),
      ),
    );
    return low * (1 - fraction) + high * fraction;
  };
  const guide = preview ?? q?.value;
  const path = (
    points: readonly { x: number; y?: number; limit?: number }[],
    field: "y" | "limit",
  ) => {
    let open = false;
    return points
      .map((pt) => {
        if (pt[field] === undefined || !Number.isFinite(pt[field])) {
          open = false;
          return "";
        }
        const segment = `${open ? "L" : "M"}${x(pt.x)},${y(pt[field]!)}`;
        open = true;
        return segment;
      })
      .join(" ");
  };
  return (
    <section
      className={`er-plot ${multiple ? "er-multi-response" : ""} ${selected ? "is-selected" : ""}`}
      data-plot-id={plot.id}
      tabIndex={0}
      aria-label={`Response of ${outputs.map(outputName).join(", ")} to ${input?.name || "input"}`}
      onFocus={select}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) {
          e.stopPropagation();
          inspect();
        }
      }}
      style={{
        left: layout.value.at.x,
        top: layout.value.at.y,
        width,
        height,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={layout.move}
      onPointerUp={layout.finish}
      onPointerCancel={layout.cancel}
      onLostPointerCapture={layout.cancel}
      onClick={select}
    >
      <button
        className="er-grip"
        aria-label="Move response plot"
        onPointerDown={(e) => layout.start(e)}
      >
        <GripVertical size={15} />
      </button>
      {selected && quiet && (
        <button
          className="er-object-menu"
          aria-label="Plot commands"
          onClick={commands}
        >
          <MoreHorizontal size={16} />
        </button>
      )}
      {selected && !quiet && (
        <div className="er-region-actions">
          <button onClick={inspect}>Edit definition</button>
          <button onClick={branch}>Try alternative</button>
          <button onClick={reveal}>Reveal dependencies</button>
        </div>
      )}
      <div className="er-live-plot-controls">
        <button
          title="Choose outputs and line colors"
          onClick={() => {
            setColorDraft({ ...plot.lineColors });
            setLineDraft([...outputs.slice(1)]);
          }}
        >
          Edit lines
        </button>
        {runChecked && (
          <button
            disabled={!!checkedUnavailable}
            title={
              checkedUnavailable ||
              "Sample the primary response with the checked Python calculation"
            }
            onClick={runChecked}
          >
            Run checked calculation
          </button>
        )}
      </div>
      <header>
        <span>
          {multiple ? "Responses" : output?.name || "?"}{" "}
          <span className="er-vs">against</span> {input?.name || "?"}
        </span>
        <small>
          Live response ·{" "}
          {page.contexts.find((c) => c.id === page.active)?.label}
        </small>
      </header>
      {multiple && (
        <ul className="er-response-legend" aria-label="Response lines">
          {outputs.map((id, index) => {
            const name = outputName(id);
            const enabled = available.has(id);
            return (
              <li key={id} style={lineStyle(index)}>
                <button
                  type="button"
                  className="er-response-key"
                  disabled={!enabled}
                  aria-pressed={highlight === id}
                  aria-label={
                    enabled ? `Highlight ${name}` : `${name} unavailable`
                  }
                  title={
                    enabled
                      ? `${name} · ${highlight === id ? "Clear highlight" : "Highlight line"}`
                      : `${name} · No compatible samples`
                  }
                  onClick={() =>
                    setHighlighted(highlight === id ? undefined : id)
                  }
                >
                  <i aria-hidden="true">
                    <svg viewBox="0 0 24 8" focusable="false">
                      <line x1="0" x2="24" y1="4" y2="4" />
                    </svg>
                  </i>
                  <span>{name}</span>
                  {!enabled && <small>Unavailable</small>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {lineDraft && (
        <DisplaySettings
          title="Response lines"
          subject={`Sweeping ${input?.name || "the selected input"}`}
          close={() => setLineDraft(undefined)}
          save={() =>
            setOutputs(
              lineDraft,
              Object.fromEntries(
                Object.entries(colorDraft).filter(
                  ([id]) => id === plot.output || lineDraft.includes(id),
                ),
              ),
            )
          }
        >
          <div className="er-settings-preview">
            <span>First line</span>
            <output>{outputName(plot.output)}</output>
          </div>
          <fieldset>
            <legend>
              Additional lines ({lineDraft.length} of {MAX_RESPONSE_LINES - 1})
            </legend>
            {page.regions
              .filter(
                ({ id }) =>
                  lineDraft.includes(id) ||
                  outputs.slice(1).includes(id) ||
                  canAddResponseOutput(p, plot, id),
              )
              .map(({ id }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={lineDraft.includes(id)}
                    disabled={
                      !lineDraft.includes(id) &&
                      lineDraft.length >= MAX_RESPONSE_LINES - 1
                    }
                    onChange={(e) =>
                      setLineDraft(
                        e.target.checked
                          ? [...lineDraft, id]
                          : lineDraft.filter((entry) => entry !== id),
                      )
                    }
                  />
                  {outputName(id)}
                </label>
              ))}
            {!page.regions.some(
              ({ id }) =>
                outputs.slice(1).includes(id) ||
                canAddResponseOutput(p, plot, id),
            ) && (
              <p className="er-settings-hint">
                No other equations use this input and share the first line’s
                units.
              </p>
            )}
          </fieldset>
          <fieldset className="er-settings-line-colors">
            <legend>Line colors</legend>
            {[plot.output, ...lineDraft].map((id, index) => {
              const name = outputName(id);
              const defaultColor = lineDraft.length
                ? RESPONSE_COLORS[index]
                : page.active === "original"
                  ? "#b7b0c3"
                  : "#e8b47e";
              return (
                <div className="er-settings-line-color" key={id}>
                  <label>
                    <input
                      type="color"
                      aria-label={`Color for ${name}`}
                      value={colorDraft[id] ?? defaultColor}
                      onChange={(e) =>
                        setColorDraft({ ...colorDraft, [id]: e.target.value })
                      }
                    />
                    {name}
                  </label>
                  <button
                    type="button"
                    aria-label={`Reset color for ${name}`}
                    disabled={!Object.hasOwn(colorDraft, id)}
                    onClick={() => {
                      const next = { ...colorDraft };
                      delete next[id];
                      setColorDraft(next);
                    }}
                  >
                    Reset
                  </button>
                </div>
              );
            })}
          </fieldset>
        </DisplaySettings>
      )}
      {values.length ? (
        <svg
          ref={svg}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Live response curve"
          onPointerDown={(e) => {
            // Shift-click toggles membership in the canvas selection, not the input.
            if (e.shiftKey) return;
            e.stopPropagation();
            select();
            probe.setHover(undefined);
            e.currentTarget.setPointerCapture(e.pointerId);
            scrub.current = {
              x: e.clientX,
              y: e.clientY,
              moved: false,
              id: e.pointerId,
              domain,
            };
            setPreview(point(e));
          }}
          onPointerLeave={() => probe.setHover(undefined)}
          onPointerMove={(e) => {
            if (!scrub.current) {
              const pos = plotPointer(e);
              probe.setHover(
                pos &&
                  pos.x >= left &&
                  pos.x <= right &&
                  pos.y >= top &&
                  pos.y <= bottom
                  ? nearestPlotSample(samplePoints, point(e), (p) => p.x)
                  : undefined,
              );
            }
            if (
              scrub.current &&
              Math.hypot(
                e.clientX - scrub.current.x,
                e.clientY - scrub.current.y,
              ) > 4
            ) {
              scrub.current.moved = true;
              setPreview(point(e));
              if (previewOnMove)
                setInput(plot.input, point(e), e.currentTarget);
            }
          }}
          onPointerUp={(e) => {
            if (preview !== undefined) {
              const value = point(e);
              setPreview(undefined);
              e.currentTarget.releasePointerCapture(e.pointerId);
              if (scrub.current?.moved) {
                setInput(plot.input, value, e.currentTarget);
                if (previewOnMove) finishInput();
              }
              scrub.current = undefined;
            }
          }}
          onPointerCancel={() => {
            setPreview(undefined);
            scrub.current = undefined;
            revert();
          }}
        >
          {[0, 1, 2, 3].map((i) => {
            const value = min - pad + ((max - min + 2 * pad) * i) / 3;
            return (
              <g key={i}>
                <line
                  className="er-gridline"
                  x1={left}
                  x2={right}
                  y1={y(value)}
                  y2={y(value)}
                />
                <text x={left - 9} y={y(value) + 4} textAnchor="end">
                  {format(yValue(value), 3)}
                </text>
              </g>
            );
          })}
          <path
            className="er-response-axes"
            d={`M${left},${top}V${bottom}H${right}`}
          />
          {[low, low / 2 + high / 2, high].map((value) => (
            <text key={value} x={x(value)} y={bottom + 22} textAnchor="middle">
              {format(inputUnit?.fromBase(value) ?? value, 3)}
            </text>
          ))}
          {series.map((s) => (
            <g
              key={`${s.context}:${s.index}`}
              style={lineStyle(s.index)}
              className={`${
                s.context === "original"
                  ? `er-original-series ${ids.length > 1 ? "er-compared-original" : ""}`
                  : "er-alternative-series"
              } ${dim(s.index) ? "er-response-muted" : ""} ${customColor(s.index) ? "er-custom-response" : ""}`}
            >
              <path className="er-response-line" d={path(s.points, "y")} />
              <path
                className="er-requirement-line"
                d={path(s.points, "limit")}
              />
            </g>
          ))}
          {!multiple && series[0]?.points.at(-1)?.limit !== undefined && (
            <text
              x={right}
              y={y(series[0].points.at(-1)!.limit!) - 7}
              textAnchor="end"
            >
              Limit {format(yValue(series[0].points.at(-1)!.limit!), 4)}
            </text>
          )}
          {guide !== undefined && inDomain(guide) && (
            <line
              className="er-guide"
              x1={x(guide)}
              x2={x(guide)}
              y1={top}
              y2={bottom}
            />
          )}
          {q &&
            inDomain(q.value) &&
            designs.map(({ id, index, result, value }) => (
              <circle
                key={id}
                className={`er-design-point ${dim(index) ? "er-response-muted" : ""} ${customColor(index) ? "er-custom-response" : ""}`}
                style={lineStyle(index)}
                cx={x(q.value)}
                cy={y(value)}
                r={7}
              >
                <title>
                  {input?.name} ={" "}
                  {inputUnit?.format(q.value) ?? format(q.value)} ·{" "}
                  {outputName(id)} ={" "}
                  {displayWorksheetValue(result, displayUnit)} · drag
                  horizontally
                </title>
              </circle>
            ))}
          {acceptedInput &&
            guide !== acceptedInput.value &&
            inDomain(acceptedInput.value) && (
              <line
                className="er-accepted-guide"
                x1={x(acceptedInput.value)}
                x2={x(acceptedInput.value)}
                y1={top}
                y2={bottom}
              />
            )}
          <text x={left} y={top - 12}>
            {multiple ? "Output" : output?.name}
            {axisUnit ? ` (${axisUnit})` : ""}
          </text>
          {sampleX !== undefined && (
            <PlotProbeGuide
              x={x(sampleX)}
              xValue={format(inputUnit?.fromBase(sampleX) ?? sampleX, 6)}
              left={left}
              right={right}
              top={top}
              bottom={bottom}
              outputs={sampleOutputs}
            />
          )}
          <text x={(left + right) / 2} y={height - 34} textAnchor="middle">
            {input?.name}
            {inputUnit?.label ? ` (${inputUnit.label})` : ""}
          </text>
        </svg>
      ) : (
        <p className="er-plot-blocked">
          Resolve the plotted quantities before calculating this response.
        </p>
      )}
      {!!values.length && (
        <PlotProbeReadout
          probe={probe}
          input={
            sampleX === undefined
              ? undefined
              : {
                  label: input?.name || "x",
                  value: inputUnit?.format(sampleX) ?? format(sampleX),
                }
          }
          outputs={sampleOutputs}
        />
      )}
      <div className="er-plot-readout">
        {preview !== undefined ? "Varying " : "Drag to vary "}
        {input?.name}{" "}
        {!quiet &&
          guide !== undefined &&
          `= ${format(inputUnit?.fromBase(guide) ?? guide, 4)}`}{" "}
        {compare && comparisonContext && (
          <span>
            Original {coloredComparison ? "(dashed)" : <i />}{" "}
            <b>Alternative {coloredComparison ? "(solid)" : <i />}</b>
          </span>
        )}
      </div>
      <button
        className="er-resize"
        aria-label="Resize response plot"
        onPointerDown={(e) => layout.start(e, true)}
      />
    </section>
  );
}
