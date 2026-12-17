import type { Scrub } from "../interaction/useNumberScrub";
import { OutcomeGrip, type OutcomeTrial } from "./OutcomeGrip";
import { linkedScale } from "./linkedScale";
import { useCandidateLink } from "./CandidateLink";
import { CandidateMarks } from "./CandidateMarks";
import { ScenarioTable } from "./ScenarioBars";
import { LinkedPlot } from "./LinkedPlot";
import { PlotEditor } from "./PlotEditor";
import { GoalDialog, type AcceptGoal } from "./GoalSeek";
import type { PlotSettings } from "../plotView";
import { AskAgentButton } from "./AskAgentButton";
import { zoomBand } from "../semanticZoom";
import {
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import {
  Activity,
  ChartNetwork,
  Target,
  Maximize2,
  ChartSpline,
  GripVertical,
  MoreHorizontal,
  Play,
} from "lucide-react";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { unitLabel } from "../../notebook/math";
import { createResponseView, responsePath } from "../comparisonResponse";
import { ProposedResponse, proposedColor } from "./ProposedResponse";
import { ProposedCaption, ProposedPage } from "./ProposedPage";
import {
  canAddResponseOutput,
  linkedRenderer,
  scaledResponsePlot,
  plotOutputs,
  RESPONSE_COLORS,
  responseQuantity,
  sameResponseUnits,
} from "../responsePlot";
import {
  displayWorksheetValue,
  preferredWorksheetUnit,
} from "../worksheetDisplayUnit";
import {
  LinkedPlotData,
  PlotTabs,
  PlotData,
  PlotRows,
  type PlotTab,
} from "./PlotTabs";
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
import { pointerValue, useValueGesture } from "../interaction/useValueGesture";
import { useShortcutMatcher } from "../app/useShortcutPreferences";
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
  outcomeTrial,
  previewOnRelease,
  vary,
  finishInput,
  commands,
  askAgent,
  liveDesign,
  liveInput,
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
  investigate,
  applyGoal,
  configure,
  setOutputs,
  branch,
  reveal,
  setInput,
  mathCount,
  traceOutput,
  toggleMath,
}: {
  session: RegionSession;
  zoom: number;
  layoutCancelVersion: number;
  cancelLayout: () => void;
  workingPage: import("../document").Page;
  comparisonContext?: string;
  outcomeTrial?: OutcomeTrial;
  previewOnMove: boolean;
  previewOnRelease: boolean;
  vary: (input: string, anchor: Element, value?: number) => void;
  investigate: () => void;
  applyGoal: AcceptGoal;
  configure: (settings: PlotSettings, units: Record<string, string>) => void;
  finishInput: () => void;
  commands: () => void;
  liveDesign: () => void;
  liveInput?: Scrub | null;
  askAgent: (at: Point) => void;
  quiet: boolean;
  revert: () => void;
  plot: Plot;
  selected: boolean;
  compare: boolean;
  select: () => void;
  move: (at: Point) => void;
  resize: (w: number, h: number) => void;
  inspect: (id?: string) => void;
  runChecked?: () => void;
  checkedUnavailable?: string;
  setOutputs: (outputs: string[], colors: Record<string, string>) => void;
  branch: () => void;
  reveal: () => void;
  setInput: (id: string, x: number, anchor?: Element) => void;
  mathCount: number;
  traceOutput: (id: string) => void;
  toggleMath: () => void;
}) {
  const candidates = useCandidateLink();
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
  const [editor, setEditor] = useState<typeof session.document>();
  const [goal, openGoal] = useState<typeof session.document>();
  const [tab, setTab] = useState<PlotTab>("Response");
  const panel = useId();
  const response = tab === "Response";
  const overview = response && !selected && zoomBand(zoom) === "overview";
  const [preview, setPreview] = useState<number>();
  const [lineDraft, setLineDraft] = useState<string[]>();
  const [colorDraft, setColorDraft] = useState<Record<string, string>>({});
  const [highlighted, setHighlighted] = useState<string>();
  const matchShortcut = useShortcutMatcher();
  const scrub = useValueGesture<{ x: number; y: number; domain: Plot }>({
    preview: ({ domain }, sample, target, final) => {
      const value = dragValue(sample.clientX, target, domain);
      if (!final) setPreview(value);
      if (liveInput !== undefined) liveInput?.explore(value);
      else if (final || previewOnMove) setInput(plot.input, value, target);
    },
    finish: () => {
      if (liveInput !== undefined) liveInput?.finish();
      else if (previewOnMove) finishInput();
    },
    revert: () => {
      setPreview(undefined);
      if (liveInput !== undefined) liveInput?.revert();
      else revert();
    },
    cancelKey: (event) => {
      const action = matchShortcut(event);
      return action === "canvas.undo" || action === "canvas.redo";
    },
  });
  const sourceDocument = session.document;
  useLayoutEffect(
    () => scrub.cancel(),
    [sourceDocument, previewOnMove, liveInput?.version],
  );
  const ids: [string] | [string, string] =
    compare && comparisonContext
      ? ["original", comparisonContext]
      : [page.active];
  const output = p.statements.get(plot.output),
    input = p.statements.get(plot.input),
    q = responseQuantity(p, plot.input);
  const inputUnit = q && worksheetInputUnit(input, q);
  const acceptedInput = responseQuantity(project(session.state), plot.input);
  const outputs = plotOutputs(plot);
  const multiple = outputs.length > 1;
  const linked = linkedRenderer(plot);
  const proposed = useContext(ProposedPage);
  const caption = useContext(ProposedCaption);
  const readView = useMemo(createResponseView, []);
  const { domain, series, values, axis, overlays } = linked
    ? {
        domain: scaledResponsePlot(page, plot, ids),
        series: [],
        values: [],
        axis: responseQuantity(p, plot.output),
        overlays: [],
      }
    : readView(
        page,
        plot,
        ids,
        response ? proposed : undefined,
        scrub.pointer()?.data.domain,
        acceptedInput?.value,
      );
  const { low, high } = domain;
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
    customColor(index) ??
    (multiple
      ? `var(--response-default-${index}, ${RESPONSE_COLORS[index % RESPONSE_COLORS.length]})`
      : undefined);
  const lineStyle = (index: number) =>
    ({
      "--response-color": lineColor(index),
      "--response-dash": multiple
        ? linePatterns[index % linePatterns.length]
        : undefined,
    }) as CSSProperties;
  const coloredComparison = multiple || !!customColor(0);
  const samplePoints = series[0]?.points ?? [];
  const probe = usePlotProbe(samplePoints.length);
  const sampleX =
    probe.index === undefined ? undefined : samplePoints[probe.index]?.x;
  const sampleOutputs =
    probe.index === undefined
      ? []
      : [...series, ...overlays].flatMap((line) => {
          const value = line.points[probe.index!]?.y;
          if (value === undefined || !Number.isFinite(value)) return [];
          const context =
            "changedLimit" in line
              ? caption
              : ids.length > 1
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
              color:
                "changedLimit" in line
                  ? proposedColor(multiple ? lineColor(line.index) : undefined)
                  : lineColor(line.index),
            },
          ];
        });
  function point(clientX: number, target: Element, domain: Plot) {
    const rect = target.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(
        1,
        (((clientX - rect.left) / rect.width) * width - left) / (right - left),
      ),
    );
    return domain.low * (1 - fraction) + domain.high * fraction;
  }
  function dragValue(clientX: number, target: Element, domain: Plot) {
    const value = point(clientX, target, domain);
    if (!inputUnit || value === domain.low || value === domain.high)
      return value;
    // Plot drags pick the displayed six significant digits in authored units.
    // Preserve fine ranges where rounding would move the point on screen.
    const rounded = inputUnit.toBase(
      Number(inputUnit.fromBase(value).toPrecision(6)),
    );
    const tolerance =
      (domain.high - domain.low) / ((right - left) * zoom * 100);
    return Number.isFinite(rounded) &&
      rounded >= domain.low &&
      rounded <= domain.high &&
      Math.abs(rounded - value) <= tolerance
      ? rounded
      : value;
  }
  const hasValues = linked ? !!q : values.length > 0;
  useLayoutEffect(() => {
    if (!hasValues) scrub.cancel();
  }, [hasValues]);
  const guide = liveInput?.quantity.value ?? preview ?? q?.value;
  const pullScale =
    !linked &&
    outcomeTrial &&
    hasValues &&
    linkedScale(yValue(min - pad), yValue(max + pad), false);
  return (
    <section
      className={`er-plot ${width < 400 ? "is-narrow" : ""} ${multiple ? "er-multi-response" : ""} ${selected ? "is-selected" : ""}`}
      data-plot-id={plot.id}
      data-plot-tab={tab}
      data-zoom-summary={overview || undefined}
      tabIndex={0}
      aria-label={
        plot.view?.designs
          ? `Compare designs for ${outputs.map(outputName).join(", ")}`
          : `Response of ${outputs.map(outputName).join(", ")} to ${input?.name || "input"}`
      }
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
          <button onClick={() => inspect()}>Edit definition</button>
          <button onClick={branch}>Try alternative</button>
          <button onClick={reveal}>Reveal dependencies</button>
        </div>
      )}
      <PlotTabs
        tab={tab}
        panel={panel}
        change={(next) => {
          if (!scrub.pointer()) {
            setTab(next);
            probe.setHover(undefined);
          }
        }}
      />
      {goal && (
        <GoalDialog
          page={page}
          plot={plot}
          close={() => openGoal(undefined)}
          apply={(id, target, near) => {
            if (session.document !== goal || page !== session.state)
              throw Error(
                "The worksheet changed. Reopen goal seek to review the current values.",
              );
            applyGoal(id, target, near);
            openGoal(undefined);
          }}
        />
      )}
      {editor && (
        <PlotEditor
          page={page}
          plot={plot}
          contexts={ids}
          proposed={proposed}
          close={() => setEditor(undefined)}
          save={(settings, units) => {
            if (session.document !== editor || page !== session.state)
              throw Error(
                "The worksheet changed. Close and reopen the plot to review current values.",
              );
            configure(settings, units);
          }}
        />
      )}
      {response && (
        <div className="er-live-plot-controls">
          <button
            aria-label="Expand plot"
            title="Expand plot · Choose visualization, outputs and axes"
            disabled={page !== session.state}
            onClick={() => setEditor(session.document)}
          >
            <Maximize2 size={14} />
          </button>
          <button
            aria-label="Goal seek"
            title={
              "Goal seek · Find " +
              (input?.name || "the input") +
              " for a target " +
              outputName(plot.output)
            }
            disabled={page !== session.state}
            onClick={() => openGoal(session.document)}
          >
            <Target size={15} />
          </button>
          <button
            aria-label="Investigate"
            title="Investigate · Search the design space, map inputs and create controls"
            disabled={page !== session.state}
            className={plot.study ? "iv-saved" : ""}
            onClick={investigate}
          >
            <ChartNetwork size={15} />
          </button>
          <button
            aria-label="Live design from plot"
            title="Live design from plot"
            onClick={liveDesign}
          >
            <Activity size={15} />
          </button>
          <AskAgentButton
            name={`${outputs.map(outputName).join(", ")} vs ${input?.name || "input"}`}
            ask={askAgent}
          />
          <button
            aria-label="Edit lines"
            title="Edit lines and colors"
            onClick={() => {
              setColorDraft({ ...plot.lineColors });
              setLineDraft([...outputs.slice(1)]);
            }}
          >
            <ChartSpline size={15} />
          </button>
          {runChecked && (
            <button
              aria-label="Run checked calculation"
              disabled={!!checkedUnavailable}
              title={
                checkedUnavailable ||
                "Sample the primary response with the checked Python calculation"
              }
              onClick={runChecked}
            >
              <Play size={14} />
            </button>
          )}
        </div>
      )}
      <header
        data-canvas-controls=""
        title={
          response && page === session.state
            ? "Double-click to edit plot settings"
            : undefined
        }
        onDoubleClick={(e) => {
          if (
            response &&
            page === session.state &&
            !e.shiftKey &&
            !(e.target as Element).closest("button")
          ) {
            e.stopPropagation();
            setEditor(session.document);
          }
        }}
      >
        <span>
          {plot.view?.designs ? (
            "Design comparison"
          ) : multiple ? (
            "Responses"
          ) : (plot.mathFolded || overview) && designs[0] ? (
            <button
              className="er-folded-value"
              aria-label={`Trace ${outputName(plot.output)} from plot`}
              title="Trace the current result to its inputs"
              disabled={page !== session.state}
              onClick={(e) => {
                e.stopPropagation();
                traceOutput(plot.output);
              }}
            >
              {outputName(plot.output)} ={" "}
              {displayWorksheetValue(designs[0].result, displayUnit)}
            </button>
          ) : (
            <>
              {output?.name || "?"}
              {response && designs[0] && (
                <span className="er-plot-value">
                  {" = "}
                  {displayWorksheetValue(designs[0].result, displayUnit)}
                </span>
              )}
            </>
          )}{" "}
          {!plot.view?.designs && (
            <>
              <span className="er-vs">against</span> {input?.name || "?"}
            </>
          )}
        </span>
        <small>
          {page !== session.state
            ? "Preview"
            : plot.view?.designs
              ? "Active"
              : "Live response"}{" "}
          · {page.contexts.find((c) => c.id === page.active)?.label}
        </small>
      </header>
      {response && multiple && !linked && (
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
                  <span>
                    {name}
                    {plot.mathFolded &&
                      enabled &&
                      ` = ${displayWorksheetValue(responseQuantity(p, id), displayUnit)}`}
                  </span>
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
            <legend>Additional lines ({lineDraft.length})</legend>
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
                ? RESPONSE_COLORS[index % RESPONSE_COLORS.length]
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
      {response ? (
        <div
          role="tabpanel"
          id={panel}
          aria-labelledby={panel + tab}
          className="er-curve-panel"
          data-plot-detail
        >
          {linked ? (
            <div className="er-linked-frame">
              <LinkedPlot
                outcomeTrial={outcomeTrial}
                candidates={candidates}
                page={page}
                plot={domain}
                contexts={ids}
                proposed={proposed}
                onValue={
                  liveInput !== undefined
                    ? liveInput
                      ? (x) => {
                          liveInput.explore(x);
                          liveInput.finish();
                        }
                      : undefined
                    : previewOnMove && page === session.state
                      ? (x, anchor) => vary(plot.input, anchor, x)
                      : undefined
                }
              />
            </div>
          ) : hasValues ? (
            <svg
              viewBox={`0 0 ${width} ${height}`}
              role={candidates ? "group" : "img"}
              aria-label="Live response curve"
              aria-description={
                overlays.length
                  ? `${caption} responses are dashed with hollow design points. Read points to compare sampled values.`
                  : undefined
              }
              onPointerDown={(e) => {
                // Shift-click toggles membership in the canvas selection, not the input.
                if (e.shiftKey || liveInput === null) return;
                if (
                  !scrub.startPointer(e, { x: e.clientX, y: e.clientY, domain })
                )
                  return;
                select();
                probe.setHover(undefined);
                setPreview(dragValue(e.clientX, e.currentTarget, domain));
              }}
              onPointerLeave={() => probe.setHover(undefined)}
              onPointerMove={(e) => {
                const active = scrub.pointer();
                if (!active) {
                  const pos = plotPointer(e);
                  probe.setHover(
                    pos &&
                      pos.x >= left &&
                      pos.x <= right &&
                      pos.y >= top &&
                      pos.y <= bottom
                      ? nearestPlotSample(
                          samplePoints,
                          point(e.clientX, e.currentTarget, domain),
                          (p) => p.x,
                        )
                      : undefined,
                  );
                } else if (
                  active.id === e.pointerId &&
                  (active.moved ||
                    Math.hypot(
                      e.clientX - active.data.x,
                      e.clientY - active.data.y,
                    ) > 4)
                ) {
                  scrub.movePointer(e, pointerValue(e));
                }
              }}
              onPointerUp={(e) => {
                const active = scrub.pointer(e);
                if (!active) return;
                setPreview(undefined);
                scrub.finishPointer(
                  e,
                  pointerValue(e),
                  Math.hypot(
                    e.clientX - active.data.x,
                    e.clientY - active.data.y,
                  ) > 4,
                );
              }}
              onPointerCancel={scrub.cancel}
              onLostPointerCapture={scrub.cancel}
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
                <text
                  key={value}
                  x={x(value)}
                  y={bottom + 22}
                  textAnchor="middle"
                >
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
                  <path
                    className="er-response-line"
                    d={responsePath(s.points, "y", x, y)}
                  />
                  <path
                    className="er-requirement-line"
                    d={responsePath(s.points, "limit", x, y)}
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
              {overlays.length > 0 && (
                <ProposedResponse
                  lines={overlays}
                  x={x}
                  y={y}
                  top={top - 12}
                  right={right}
                  color={multiple ? lineColor : undefined}
                  dim={dim}
                />
              )}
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
              {candidates && (
                <CandidateMarks
                  link={candidates}
                  page={page}
                  input={plot.input}
                  outputs={highlight ? [highlight] : outputs}
                  x={x}
                  y={y}
                  bounds={[left, top, right, bottom]}
                  clearProbe={() => probe.setHover(undefined)}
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
          {pullScale && outcomeTrial && !overview && (
            <OutcomeGrip
              trial={outcomeTrial}
              page={page}
              plot={plot}
              output={plot.output}
              scale={pullScale}
              left={left}
              right={right + 12}
              top={top}
              bottom={bottom}
            />
          )}
        </div>
      ) : (
        <div
          key={tab}
          role="tabpanel"
          id={panel}
          aria-label={tab}
          className="er-plot-detail"
          data-plot-detail
          data-canvas-controls
          tabIndex={0}
        >
          {tab === "Data" && plot.view?.designs ? (
            <ScenarioTable page={page} plot={plot} />
          ) : tab === "Data" && linked ? (
            <LinkedPlotData
              page={page}
              plot={domain}
              contexts={ids}
              input={
                (input?.name ?? "Input") +
                (inputUnit?.label ? " (" + inputUnit.label + ")" : "")
              }
              x={(value) => format(inputUnit?.fromBase(value) ?? value, 6)}
            />
          ) : tab === "Data" ? (
            <PlotData
              input={
                (input?.name ?? "Input") +
                (inputUnit?.label ? " (" + inputUnit.label + ")" : "")
              }
              columns={series.map((line) => ({
                label: [
                  outputName(outputs[line.index]),
                  axisUnit ? "(" + axisUnit + ")" : "",
                  ids.length > 1
                    ? page.contexts.find((c) => c.id === line.context)?.label
                    : "",
                ]
                  .filter(Boolean)
                  .join(" "),
                points: line.points,
              }))}
              x={(value) => format(inputUnit?.fromBase(value) ?? value, 6)}
              y={(value) => format(yValue(value), 6)}
            />
          ) : (
            <PlotRows
              page={page}
              plot={plot}
              checks={tab === "Checks"}
              edit={page === session.state ? inspect : undefined}
            />
          )}
        </div>
      )}
      {response && hasValues && !linked && (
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
      {response &&
        hasValues &&
        input &&
        liveInput === undefined &&
        previewOnMove &&
        p.kinds[plot.input] === "quantity" && (
          <button
            type="button"
            className="er-plot-vary"
            data-canvas-controls
            aria-label={`Explore ${input.name} on plot`}
            title={`Preview ${input.name} without changing the current scenario`}
            onClick={(event) => {
              event.stopPropagation();
              const button = event.currentTarget;
              vary(plot.input, button.closest(".er-plot") ?? button);
              if (event.detail === 0)
                requestAnimationFrame(() => {
                  if (document.activeElement === button)
                    button
                      .closest(".er-app")
                      ?.querySelector<HTMLInputElement>(
                        '.er-exploration-controls input[type="range"]',
                      )
                      ?.focus({ preventScroll: true });
                });
            }}
          >
            <span>Explore {input.name}</span>
          </button>
        )}
      {(response || tab === "Equations") &&
        (mathCount > 0 || plot.mathFolded) && (
          <button
            className="er-plot-math"
            type="button"
            data-canvas-controls
            disabled={page !== session.state}
            aria-expanded={!plot.mathFolded}
            title={
              page !== session.state
                ? "Finish the preview before changing plot math"
                : plot.mathFolded
                  ? "Show the supporting equations for editing"
                  : "Fold calculated equations. Inputs, errors and math shared with expanded plots stay visible."
            }
            onClick={toggleMath}
          >
            {plot.mathFolded ? "Show math" : "Fold math"}
            {mathCount > 0 && <span aria-hidden="true">{mathCount}</span>}
          </button>
        )}
      {response && !linked && (
        <div className="er-plot-readout">
          <span className="er-plot-instructions">
            {hasValues &&
              (liveInput !== undefined
                ? liveInput
                  ? "Drag to explore live design"
                  : "Input outside live controls"
                : previewOnRelease
                  ? "Drag to preview only"
                  : "Drag to edit · Release applies")}
            {(!quiet || scrub.moving) &&
              guide !== undefined &&
              ` · ${input?.name} = ${inputUnit?.format(guide) ?? format(guide)}`}{" "}
          </span>
          {compare && comparisonContext && (
            <span>
              Original {coloredComparison ? "(dashed)" : <i />}{" "}
              <b>Alternative {coloredComparison ? "(solid)" : <i />}</b>
            </span>
          )}
        </div>
      )}
      <button
        className="er-resize"
        aria-label="Resize response plot"
        onPointerDown={(e) => layout.start(e, true)}
      />
    </section>
  );
}
