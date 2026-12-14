import { useState } from "react";
import { Code2, Plus, RotateCcw, X } from "lucide-react";
import type { Page, Plot } from "../document";
import { project } from "../worksheetProjection";
import { responseQuantity } from "../responsePlot";
import { worksheetInputUnit } from "../worksheetInputUnit";
import {
  adjustable,
  inspectInstruments,
  instrumentLayer,
  instrumentSlider,
  validateInstruments,
  type Instruments,
  type RenderedMark,
} from "../instruments";
import "../styles/instruments.css";

type Props = {
  page: Page;
  plot: Plot;
  instruments: Instruments;
  change: (v: Instruments) => void;
  readOnly?: boolean;
  onValidityChange?: (valid: boolean) => void;
};

function draw(m: RenderedMark) {
  const { x, y, color = "currentColor", angle } = m;
  const transform = angle ? `rotate(${angle} ${x} ${y})` : undefined;
  switch (m.kind) {
    case "text":
      return (
        <text
          x={x}
          y={y}
          textAnchor={m.align}
          fontSize={m.size ?? 18}
          fill={color}
          transform={transform}
        >
          {m.label}
        </text>
      );
    case "rect":
      return (
        <rect
          x={x}
          y={y}
          width={m.width}
          height={m.height}
          fill={color}
          transform={transform}
        />
      );
    case "circle":
      return (
        <circle cx={x} cy={y} r={m.r} fill={color} transform={transform} />
      );
    case "line":
      return (
        <line
          x1={x}
          y1={y}
          x2={m.x2}
          y2={m.y2}
          strokeWidth={m.stroke ?? 2}
          stroke={color}
          strokeLinecap="round"
          transform={transform}
        />
      );
  }
}

const syntax =
  "Coordinates and angles can be numbers or scales. Use source IDs, base units for domain and input limits, and pixels or degrees for range. Color accepts #RRGGBB, a two-color scale, or a constraint with pass and fail colors.";
export function InstrumentsEditor({
  page,
  plot,
  instruments: v,
  change,
  readOnly,
  onValidityChange,
}: Props) {
  const p = project(page);
  const [source, setSource] = useState(plot.output);
  const [nextSlider, setSlider] = useState("");
  const [preset, setPreset] = useState<"Dial" | "Meter" | "Readout">("Dial");
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");

  const available = page.regions.filter(
    (r) => p.kinds[r.id] === "equation" || p.kinds[r.id] === "quantity",
  );
  const candidates = available.filter(
    (r) =>
      adjustable(page, p, r.id) && !v.sliders.some((s) => s.source === r.id),
  );
  const slider =
    candidates.find((r) => r.id === nextSlider)?.id ?? candidates[0]?.id;
  const live = !!v.inputs && !!Object.keys(v.inputs).length;
  const name = (id: string) => p.statements.get(id)?.name || p.texts[id] || id;
  let state: ReturnType<typeof inspectInstruments> | undefined,
    problem = "";
  try {
    state = inspectInstruments(page, plot, v);
  } catch (e) {
    problem = (e as Error).message;
  }
  function publish(next: Instruments) {
    // A linked map may have supplied a read-only probe. It stays on the
    // map and does not create an editable input on this component.
    let local = next;
    if (
      next?.inputs &&
      typeof next.inputs === "object" &&
      !Array.isArray(next.inputs)
    ) {
      const inputs = { ...next.inputs };
      for (const [id, n] of Object.entries(inputs)) {
        if (v.inputs?.[id] === n && !adjustable(page, p, id)) delete inputs[id];
      }
      local = { ...next, inputs };
    }
    validateInstruments(page, plot, local);
    change(next);
    setError("");
  }
  function edit(action: () => void) {
    try {
      action();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function close() {
    setDraft(undefined);
    setError("");
    onValidityChange?.(true);
  }
  const config = () => JSON.stringify(v, null, 2);
  const labels = state?.items
    .flatMap((m) => (m?.kind === "text" ? [m.label] : []))
    .join(" · ");
  const unavailable = state?.items.filter((m) => !m).length;
  return (
    <div
      className="ins-editor"
      data-canvas-controls=""
      data-present={readOnly || undefined}
    >
      <div className="ins-panel">
        <div className="ins-display">
          <svg
            style={{ maxWidth: Math.max(490, (380 * v.width) / v.height) }}
            role="img"
            aria-label={labels || "Custom instrument"}
            viewBox={`0 0 ${v.width} ${v.height}`}
            width={v.width}
            height={v.height}
          >
            {state?.items.map(
              (m, i) =>
                m && (
                  <g data-instrument={m.kind} key={i}>
                    {draw(m)}
                  </g>
                ),
            )}
          </svg>
          {problem && <p role="alert">{problem}</p>}
          {!!unavailable && (
            <p role="status">
              {unavailable} unavailable {unavailable === 1 ? "layer" : "layers"}
              . Check the equation or input values.
            </p>
          )}
        </div>
        <div className="ins-controls">
          <div className="ins-heading">
            <strong>{live ? "Preview inputs" : "Worksheet inputs"}</strong>
            {live && (
              <button
                disabled={draft !== undefined}
                onClick={() =>
                  edit(() => {
                    const next = { ...v };
                    delete next.inputs;
                    publish(next);
                  })
                }
              >
                <RotateCcw size={13} />
                Reset inputs
              </button>
            )}
          </div>
          {state?.sliders.map(
            ({ source: id, low, high, step, value, reading, outside }) => {
              const q = responseQuantity(p, id);
              if (!q || value === null)
                return <p key={id}>{name(id)} is unavailable</p>;
              const unit = worksheetInputUnit(p.statements.get(id), q);
              return (
                <div className="ins-knob" key={id}>
                  <label>
                    <span>{name(id)}</span>
                    <output>{reading}</output>
                    <input
                      type="range"
                      aria-label={"Preview " + name(id)}
                      aria-valuetext={reading}
                      disabled={draft !== undefined}
                      min={unit.fromBase(low)}
                      max={unit.fromBase(high)}
                      step={step === undefined ? "any" : step / unit.scale}
                      value={unit.fromBase(
                        Math.max(low, Math.min(high, value)),
                      )}
                      onChange={(e) => {
                        const n = unit.toBase(e.currentTarget.valueAsNumber);
                        edit(() =>
                          publish({ ...v, inputs: { ...v.inputs, [id]: n } }),
                        );
                      }}
                    />
                    <small>{unit.format(low)}</small>
                    <small>{unit.format(high)}</small>
                  </label>
                  {!readOnly && (
                    <button
                      disabled={draft !== undefined}
                      aria-label={"Remove slider for " + name(id)}
                      onClick={() =>
                        edit(() => {
                          const next = {
                            ...v,
                            sliders: v.sliders.filter((s) => s.source !== id),
                          };
                          publish(next);
                        })
                      }
                    >
                      <X size={14} />
                    </button>
                  )}
                  {outside && <p>Preview is outside the slider limits.</p>}
                </div>
              );
            },
          )}
          <small>
            Adjustments preview the calculation without changing worksheet
            assignments.
          </small>
        </div>
      </div>
      {!readOnly && (
        <div className="ins-right">
          {draft === undefined ? (
            <>
              <strong>Instruments</strong>
              <label>
                Value
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                >
                  {available.map(({ id }) => (
                    <option key={id} value={id}>
                      {name(id)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Style
                <select
                  value={preset}
                  onChange={(e) => setPreset(e.target.value as typeof preset)}
                >
                  {["Dial", "Meter", "Readout"].map((kind) => (
                    <option key={kind}>{kind}</option>
                  ))}
                </select>
              </label>
              <button
                onClick={() =>
                  edit(() => {
                    const layer = instrumentLayer(
                      page,
                      plot,
                      source,
                      preset,
                      v.width,
                      v.height,
                    );
                    publish({
                      ...v,
                      marks: [...v.marks, ...layer.marks],
                      height: layer.height,
                    });
                  })
                }
              >
                <Plus size={15} />
                Add instrument
              </button>
              {slider && (
                <>
                  <label>
                    Control
                    <select
                      value={slider}
                      onChange={(e) => setSlider(e.target.value)}
                    >
                      {candidates.map(({ id }) => (
                        <option value={id} key={id}>
                          {name(id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    onClick={() =>
                      edit(() =>
                        publish({
                          ...v,
                          sliders: [
                            ...v.sliders,
                            instrumentSlider(page, plot, slider),
                          ],
                        }),
                      )
                    }
                  >
                    <Plus size={15} />
                    Add slider
                  </button>
                </>
              )}
              <button
                onClick={() => {
                  setError("");
                  setDraft(config());
                }}
              >
                <Code2 size={15} />
                Edit layers
              </button>
              <small>
                Customize the drawing, bind shapes to results and adjust slider
                limits.
              </small>
            </>
          ) : (
            <>
              <strong>Layer specification</strong>
              <textarea
                aria-label="Instrument JSON"
                value={draft}
                spellCheck={false}
                onChange={(e) => {
                  const text = e.target.value;
                  setDraft(text);
                  const modified = text !== config();

                  onValidityChange?.(!modified);
                  setError("");
                }}
              />
              <div>
                <button onClick={close}>Discard</button>
                <button
                  onClick={() =>
                    edit(() => {
                      publish(JSON.parse(draft));
                      close();
                    })
                  }
                >
                  Apply layers
                </button>
              </div>
              <details>
                <summary>Bindings and source IDs</summary>
                <p>{syntax}</p>
                <code>
                  {JSON.stringify({
                    source: plot.output,
                    domain: [0, 1],
                    range: [0, 180],
                  })}
                </code>
                {page.regions
                  .filter(
                    (r) =>
                      available.includes(r) || p.kinds[r.id] === "constraint",
                  )
                  .map(({ id }) => (
                    <p key={id}>
                      {p.kinds[id] === "constraint" ? p.texts[id] : name(id)}
                      <br />
                      <code>{id}</code>
                    </p>
                  ))}
              </details>
            </>
          )}
        </div>
      )}
      {error && (
        <p className="ins-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
