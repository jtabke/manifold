import { useMemo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  ChartNoAxesCombined,
  Minus,
  Plus,
  RotateCcw,
  Scan,
  Ruler,
  Settings2,
  X,
} from "lucide-react";
import type { Page, Plot } from "../document";
import { unitLabel } from "../../notebook/math";
import {
  canStackOutput,
  configuredPlot,
  convertedRange,
  plotSettings,
  type PlotSettings,
  type PlotView,
} from "../plotView";
import { measurementOptions } from "../plotMeasurements";
import {
  canAddResponseOutput,
  responseQuantity,
  scaledResponsePlot,
} from "../responsePlot";
import {
  worksheetDisplayUnit,
  preferredWorksheetUnit,
} from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { project } from "../worksheetProjection";
import { plotInterval } from "../plotInterval";
import { linkedScale } from "./linkedScale";
import {
  RESPONSE_MARKS,
  VISUALIZATIONS,
  type ResponseMark,
} from "../visualization";
import { VisualizationPicker } from "./VisualizationPicker";
import { LinkedPlot } from "./LinkedPlot";
import "../styles/plotEditor.css";

type Props = {
  page: Page;
  plot: Plot;
  contexts: [string] | [string, string];
  proposed?: Page;
  save: (settings: PlotSettings, units: Record<string, string>) => void;
  close: () => void;
};
const rounded = (n: number) => Number(n.toPrecision(10));

export function PlotEditor({
  page: sourcePage,
  plot,
  contexts,
  proposed,
  save,
  close,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const rangeLabel = useRef(
    sourcePage.regions.find((r) => r.id === plot.output)?.displayUnit,
  );
  const [units, setUnits] = useState<Record<string, string>>({});
  const page = useMemo(
    () =>
      Object.keys(units).length
        ? {
            ...sourcePage,
            regions: sourcePage.regions.map((r) =>
              Object.hasOwn(units, r.id)
                ? { ...r, displayUnit: units[r.id].trim() || undefined }
                : r,
            ),
          }
        : sourcePage,
    [sourcePage, units],
  );
  const [initial] = useState(() =>
    plotSettings(page, scaledResponsePlot(page, plot, contexts)),
  );
  const [draft, set] = useState<PlotSettings>(() => ({
    ...initial,
    view: initial.view ?? {},
  }));
  const [show, setShow] = useState(true);
  const [select, setSelect] = useState(false);
  const [pins, setPins] = useState<[number, number]>();
  const [activePin, setActivePin] = useState<0 | 1>(0);
  const [feedback, message] = useState("");
  const [auto, setAuto] = useState(false);
  const p = project(page),
    q = responseQuantity(p, plot.input),
    primary = responseQuantity(p, plot.output);
  const input = q && worksheetInputUnit(p.statements.get(plot.input), q);
  const yUnit = primary
    ? (preferredWorksheetUnit(
        primary,
        page.regions.find((r) => r.id === plot.output)?.displayUnit,
      )?.label ?? unitLabel(primary))
    : "";
  const name = (id: string) =>
    p.statements.get(id)?.name ?? p.texts[id] ?? "Unavailable";
  const choices = page.regions.filter(
    ({ id }) => canStackOutput(p, plot, id) || draft.extraOutputs.includes(id),
  );
  const tables = measurementOptions(page, plot);
  const { extraOutputs, low, high } = draft,
    view = draft.view ?? {},
    m = view.measurements;
  const table = tables.find((t) => t.dataset === m?.dataset);
  const settings: PlotSettings = auto ? { ...draft, view: null } : draft;
  const axes =
    view.layout || view.designs
      ? [plot.output, ...extraOutputs]
      : [plot.output];
  const appliedUnits = Object.fromEntries(
    Object.entries(units).filter(([id]) => axes.includes(id)),
  );
  let preview: Plot | undefined,
    error = "";
  try {
    for (const [id, unit] of Object.entries(appliedUnits)) {
      const q = responseQuantity(p, id);
      if (unit.trim() && q) worksheetDisplayUnit(q, unit.trim());
    }
    preview = configuredPlot(page, plot, settings);
  } catch (e) {
    error = (e as Error).message;
  }
  function patch(changes: Partial<PlotSettings>) {
    setPins(undefined);
    message("");
    setAuto(false);
    set({ ...draft, ...changes });
  }
  function change(changes: Partial<PlotView>) {
    const next = { ...view, ...changes };
    for (const k of Object.keys(next) as (keyof PlotView)[])
      if (next[k] === undefined) delete next[k];
    patch({ view: next });
  }
  function changeKind(kind: ResponseMark | "designs") {
    setSelect(false);
    if (kind === "designs") {
      change({ designs: true });
      return;
    }
    const mixed = extraOutputs.some((id) => !canAddResponseOutput(p, plot, id));
    change({
      mark: kind === "line" ? undefined : kind,
      designs: undefined,
      ...(view.designs && mixed
        ? { layout: "stacked" as const, yRange: undefined }
        : {}),
    });
  }
  function styleSelect(id: string) {
    if (view.designs || (!extraOutputs.length && !view.marks?.[id])) return;
    return (
      <select
        aria-label={"Style for " + name(id)}
        value={view.marks?.[id] ?? ""}
        onChange={(e) => {
          const marks = { ...view.marks };
          if (e.target.value) marks[id] = e.target.value as ResponseMark;
          else delete marks[id];
          change({ marks: Object.keys(marks).length ? marks : undefined });
        }}
      >
        <option value="">Default</option>
        {RESPONSE_MARKS.map((mark) => (
          <option value={mark} key={mark}>
            {VISUALIZATIONS[mark].label}
          </option>
        ))}
      </select>
    );
  }
  function navigate(factor: number, pan = 0) {
    const encode = view.xScale ? Math.log : (x: number) => x;
    const decode = view.xScale ? Math.exp : (x: number) => x;
    const a = encode(low),
      b = encode(high),
      center = a + (b - a) * (0.5 + pan),
      span = ((b - a) * factor) / 2;
    patch({
      low: rounded(decode(center - span)),
      high: rounded(decode(center + span)),
    });
  }
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const dismiss = () => {
    ref.current?.close();
    close();
  };
  const rangeFields = (x: boolean) => {
    const axis = x ? "X" : "Y",
      bounds = x ? [low, high] : view.yRange;
    return (
      <div className="pe-bounds">
        {["Minimum", "Maximum"].map((caption, i) => (
          <label key={caption}>
            {caption}
            <input
              type="number"
              step="any"
              aria-label={axis + " " + caption.toLowerCase()}
              value={Number.isFinite(bounds?.[i]) ? bounds?.[i] : ""}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                if (x) patch(i ? { high: n } : { low: n });
                else
                  change({
                    yRange: i ? [view.yRange![0], n] : [n, view.yRange![1]],
                  });
              }}
            />
          </label>
        ))}
      </div>
    );
  };
  const stack = !!view.layout;
  const autoOutputs = extraOutputs.filter((id) =>
    canAddResponseOutput(p, plot, id),
  );
  const chart =
    preview && auto ? scaledResponsePlot(page, preview, contexts) : preview;
  let comparison: ReturnType<typeof plotInterval> | undefined;
  if (pins && chart) {
    try {
      comparison = plotInterval(page, chart, ...pins);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  function movePin(i: 0 | 1, n: number) {
    if (!pins || !Number.isInteger(n) || n < 0 || n > 80) return;
    setPins(i === 0 ? [n, pins[1]] : [pins[0], n]);
  }
  const format = (n: number | null) =>
    n === null ? "—" : Number(n.toPrecision(6)).toString();
  return createPortal(
    <dialog
      className="plot-editor"
      aria-label="Plot settings"
      ref={ref}
      data-canvas-controls=""
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <header>
        <ChartNoAxesCombined size={18} />
        <strong>
          {[plot.output, ...extraOutputs].map(name).join(", ")}{" "}
          {view.designs ? (
            <span>by design</span>
          ) : (
            <>
              <span>vs</span> {name(plot.input)}
            </>
          )}
        </strong>
        <button
          aria-expanded={show}
          aria-label="Plot settings panel"
          onClick={() => setShow(!show)}
        >
          <Settings2 size={15} />
          Settings
        </button>
        <button onClick={dismiss} aria-label="Close expanded plot">
          <X size={17} />
        </button>
      </header>
      <div className="pe-body">
        <section className="pe-stage">
          {!view.designs && (
            <div className="pe-tools">
              <button
                title="Pan left"
                aria-label="Pan left"
                disabled={!preview}
                onClick={() => navigate(1, -0.2)}
              >
                <ArrowLeft size={15} />
              </button>
              <button
                title="Zoom out"
                aria-label="Zoom out"
                disabled={!preview}
                onClick={() => navigate(2)}
              >
                <Minus size={15} />
              </button>
              <button
                title="Zoom in"
                aria-label="Zoom in"
                disabled={!preview}
                onClick={() => navigate(0.5)}
              >
                <Plus size={15} />
              </button>
              <button
                title="Pan right"
                aria-label="Pan right"
                disabled={!preview}
                onClick={() => navigate(1, 0.2)}
              >
                <ArrowRight size={15} />
              </button>
              <button
                aria-pressed={select}
                onClick={() => {
                  setPins(undefined);
                  setSelect(!select);
                }}
              >
                <Scan size={14} />
                Zoom to range
              </button>
              <button
                onClick={() => {
                  setSelect(false);
                  patch({ low: initial.low, high: initial.high });
                }}
              >
                <RotateCcw size={14} />
                Reset
              </button>
              <button
                aria-pressed={!!pins}
                disabled={!preview}
                onClick={() => {
                  setSelect(false);
                  setActivePin(0);
                  setPins(pins ? undefined : [20, 60]);
                }}
              >
                <Ruler size={15} /> Measure
              </button>
            </div>
          )}
          <div className="pe-chart">
            {chart ? (
              <LinkedPlot
                page={page}
                plot={chart}
                pins={pins}
                onValue={
                  pins && input
                    ? (n) => {
                        const scale = linkedScale(
                          input.fromBase(chart.low),
                          input.fromBase(chart.high),
                          !!view.xScale,
                        );
                        if (!scale) return;
                        movePin(
                          activePin,
                          Math.round(80 * scale.fraction(input.fromBase(n))),
                        );
                        setActivePin(activePin === 0 ? 1 : 0);
                      }
                    : undefined
                }
                contexts={contexts}
                proposed={proposed}
                onRange={
                  select && input
                    ? (a, b) => {
                        patch({
                          low: rounded(input.fromBase(a)),
                          high: rounded(input.fromBase(b)),
                        });
                        setSelect(false);
                      }
                    : undefined
                }
              />
            ) : (
              <p role="alert">{error}</p>
            )}
          </div>
          {pins && (
            <div className="pe-measure">
              <div className="pe-markers">
                {([0, 1] as const).map((i) => {
                  const mark = i ? "B" : "A",
                    n = comparison?.input[i ? "b" : "a"];
                  return (
                    <div key={mark}>
                      <button
                        aria-label={"Move marker " + mark}
                        aria-pressed={activePin === i}
                        onClick={() => setActivePin(i)}
                      >
                        {mark}
                      </button>
                      <input
                        type="range"
                        aria-label={"Sample " + mark}
                        min="0"
                        max="80"
                        value={pins[i]}
                        onFocus={() => setActivePin(i)}
                        onChange={(e) => movePin(i, e.target.valueAsNumber)}
                      />
                      <b>
                        {n === undefined ? "—" : format(n)} {input?.label}
                      </b>
                    </div>
                  );
                })}
              </div>
              {comparison ? (
                <table aria-label="Sample differences">
                  <thead>
                    <tr>
                      <th>Response</th>
                      <th>A</th>
                      <th>B</th>
                      <th>Δ</th>
                      <th title="Change in output per unit change in input">
                        Slope
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.outputs.map((r) => (
                      <tr key={r.output}>
                        <th scope="row">
                          {name(r.output)} {r.unit && "(" + r.unit + ")"}
                        </th>
                        <td>{format(r.a)}</td>
                        <td>{format(r.b)}</td>
                        <td>{format(r.delta)}</td>
                        <td>
                          {format(r.slope)}{" "}
                          {r.slope !== null &&
                            (r.unit || "1") +
                              "/" +
                              (comparison.input.unit || "1")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <small role="alert">{error}</small>
              )}
            </div>
          )}
          <p className="pe-caption">
            {pins
              ? "Click the chart to place " +
                (activePin ? "B" : "A") +
                " · Δ = B − A · Slope uses the two sampled endpoints."
              : select
                ? "Drag horizontally across a plot to zoom in."
                : "Preview · Changes stay here until you apply them."}
          </p>
        </section>
        {show && (
          <aside>
            <fieldset>
              <legend>Visualization</legend>
              <VisualizationPicker
                kinds={[...RESPONSE_MARKS, "designs"] as const}
                selected={view.designs ? "designs" : (view.mark ?? "line")}
                onSelect={changeKind}
              />
              {view.designs ? (
                <p>
                  Compare current values for the same outputs across designs.
                </p>
              ) : view.marks ? (
                <p>
                  Individual styles override the default. Choose Default to
                  follow the plot style.
                </p>
              ) : view.mark === "step" ? (
                <p>Each sample holds its value until the next sample.</p>
              ) : view.mark === "area" && view.yScale ? (
                <p>Log areas fill to the lower edge of the axis.</p>
              ) : null}
            </fieldset>
            <fieldset>
              <legend>Responses</legend>
              {!view.designs && (
                <div className="pe-mode">
                  <button
                    aria-pressed={!stack}
                    onClick={() => change({ layout: undefined })}
                  >
                    Shared axis
                  </button>
                  <button
                    aria-pressed={stack}
                    onClick={() =>
                      change({ layout: "stacked", yRange: undefined })
                    }
                  >
                    Stacked
                  </button>
                </div>
              )}
              <div className="pe-response">
                <label className="pe-check">
                  <input type="checkbox" checked disabled />
                  {name(plot.output)}
                  <small>Primary</small>
                </label>
                {styleSelect(plot.output)}
              </div>
              {choices.map(({ id }) => {
                const selected = extraOutputs.includes(id);
                const mixed = !canAddResponseOutput(p, plot, id);
                return (
                  <div key={id} className="pe-response">
                    <label className="pe-check">
                      <input
                        type="checkbox"
                        aria-label={"Show " + name(id)}
                        checked={selected}
                        onChange={() => {
                          const next = { ...view };
                          if (!selected && mixed && !view.designs) {
                            next.layout = "stacked";
                            delete next.yRange;
                          }
                          if (selected && view.marks) {
                            const marks = { ...view.marks };
                            delete marks[id];
                            if (Object.keys(marks).length) next.marks = marks;
                            else delete next.marks;
                          }
                          patch({
                            extraOutputs: selected
                              ? extraOutputs.filter((i) => i !== id)
                              : [...extraOutputs, id],
                            view: next,
                          });
                        }}
                      />
                      {name(id)}
                      {!selected && mixed && !stack && !view.designs && (
                        <small>Stacks</small>
                      )}
                    </label>
                    {selected && styleSelect(id)}
                  </div>
                );
              })}
            </fieldset>
            {!view.designs && (
              <>
                <fieldset>
                  <legend>
                    Horizontal axis{" "}
                    {input?.label && <span>· {input.label}</span>}
                  </legend>
                  {rangeFields(true)}
                  <label className="pe-check">
                    <input
                      type="checkbox"
                      checked={!!view.xScale}
                      onChange={(e) =>
                        change({ xScale: e.target.checked ? "log" : undefined })
                      }
                    />
                    Logarithmic X
                  </label>
                </fieldset>
                <fieldset>
                  <legend>
                    Vertical {stack ? "axes" : "axis"}{" "}
                    {!stack && yUnit && <span>· {yUnit}</span>}
                  </legend>
                  {!stack && (
                    <label className="pe-check">
                      <input
                        type="checkbox"
                        checked={!view.yRange}
                        onChange={(e) =>
                          change({
                            yRange: e.target.checked
                              ? undefined
                              : [view.yScale ? 1 : 0, 10],
                          })
                        }
                      />
                      Automatic limits
                    </label>
                  )}
                  {view.yRange && rangeFields(false)}
                  <details className="pe-units">
                    <summary>Display units</summary>
                    {axes.map((id) => {
                      const q = responseQuantity(p, id);
                      if (!q) return null;
                      const original = sourcePage.regions.find(
                        (r) => r.id === id,
                      )?.displayUnit;
                      return (
                        <label key={id}>
                          {name(id)}
                          <input
                            type="text"
                            aria-label={"Display unit for " + name(id)}
                            maxLength={60}
                            placeholder={unitLabel(q) || "Automatic"}
                            value={units[id] ?? original ?? ""}
                            onChange={(e) => {
                              const value = e.target.value;
                              if (id === plot.output) {
                                const label = value.trim();
                                // Retain the last valid scale while the text field is incomplete.
                                if (
                                  !label ||
                                  preferredWorksheetUnit(q, label)
                                ) {
                                  if (view.yRange) {
                                    try {
                                      change({
                                        yRange: convertedRange(
                                          view.yRange,
                                          q,
                                          rangeLabel.current,
                                          label,
                                        ),
                                      });
                                    } catch (e) {
                                      message((e as Error).message);
                                      return;
                                    }
                                  }
                                  rangeLabel.current = label;
                                }
                              }
                              setUnits({ ...units, [id]: value });
                            }}
                          />
                        </label>
                      );
                    })}
                    <p>
                      Also updates the worksheet result. Clear a field for
                      automatic units.
                    </p>
                  </details>
                  <label className="pe-check">
                    <input
                      type="checkbox"
                      checked={!!view.yScale}
                      onChange={(e) =>
                        change({ yScale: e.target.checked ? "log" : undefined })
                      }
                    />
                    Logarithmic Y
                  </label>
                </fieldset>
                <fieldset>
                  <legend>Measurements</legend>
                  <select
                    aria-label="Measurement source"
                    value={m?.dataset ?? ""}
                    onChange={(e) => {
                      const option = tables.find(
                        (t) => t.dataset === e.target.value,
                      );
                      if (!option) return change({ measurements: undefined });
                      const xColumn = option.x.find((a) =>
                        option.y.some((b) => a.index !== b.index),
                      )!.index;
                      const yColumn = option.y.find(
                        (b) => b.index !== xColumn,
                      )!.index;
                      change({
                        measurements: {
                          dataset: option.dataset,
                          xColumn,
                          yColumn,
                        },
                      });
                    }}
                  >
                    <option value="">No overlay</option>
                    {tables.map((t) => (
                      <option key={t.dataset} value={t.dataset}>
                        {t.label}
                      </option>
                    ))}
                    {m && !table && (
                      <option value={m.dataset}>Unavailable source</option>
                    )}
                  </select>
                  {table &&
                    m &&
                    (["x", "y"] as const).map((axis) => (
                      <label key={axis}>
                        {axis === "x" ? name(plot.input) : name(plot.output)}
                        <select
                          aria-label={"Measured " + axis}
                          value={m[axis === "x" ? "xColumn" : "yColumn"]}
                          onChange={(e) =>
                            change({
                              measurements: {
                                ...m,
                                [axis === "x" ? "xColumn" : "yColumn"]: Number(
                                  e.target.value,
                                ),
                              },
                            })
                          }
                        >
                          {table[axis].map((c) => (
                            <option key={c.index} value={c.index}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  {!tables.length && (
                    <p>
                      Import a CSV with matching units in the headers, such as{" "}
                      {name(plot.input)} [{input?.label || "1"}] and{" "}
                      {name(plot.output)} [{yUnit || "1"}].
                    </p>
                  )}
                </fieldset>
              </>
            )}
            {autoOutputs.length < extraOutputs.length ? (
              <p>
                Restoring automatic axes removes{" "}
                {extraOutputs
                  .filter((id) => !autoOutputs.includes(id))
                  .map(name)
                  .join(", ")}{" "}
                from this plot because the units differ.
              </p>
            ) : null}
            <button
              className="pe-restore"
              onClick={() => {
                set({
                  ...initial,
                  extraOutputs: autoOutputs,
                  view: {},
                });
                setUnits({});
                rangeLabel.current = sourcePage.regions.find(
                  (r) => r.id === plot.output,
                )?.displayUnit;
                setPins(undefined);
                setAuto(true);
                setSelect(false);
                message("");
              }}
            >
              Restore automatic plot
            </button>
          </aside>
        )}
      </div>
      <footer>
        <small role="status">
          {feedback ||
            (view.designs
              ? "Design comparison"
              : auto
                ? "Auto-fit · Shared axis without overlays"
                : "Fixed range · " +
                  (stack ? "Stacked panels" : "Shared axis"))}
        </small>
        <button onClick={dismiss}>Cancel</button>
        <button
          className="pe-apply"
          disabled={!preview}
          onClick={() => {
            try {
              save(settings, appliedUnits);
              dismiss();
            } catch (e) {
              message((e as Error).message);
            }
          }}
        >
          Apply to plot
        </button>
      </footer>
    </dialog>,
    document.querySelector(".er-app") ?? document.body,
  );
}
