import { useDeferredValue, useMemo } from "react";
import { Plus, X } from "lucide-react";
import { scaleUnitValue } from "../../notebook/scientific";
import type { Page } from "../document";
import type {
  designSpaceOptions,
  DesignSpace,
  DesignPoint,
} from "../designSpace";
import { evaluateDesignUncertainty } from "../designUncertainty";
import { likelyConstant } from "../surfaceStudy";
import { fmt, shown, display } from "./designFormatting";

type Props = {
  space: DesignSpace;
  options: ReturnType<typeof designSpaceOptions>;
};
type Axis = Props["options"]["inputs"][number];
type Settings = NonNullable<DesignSpace["uncertainty"]>;

function initialRange(a: Axis) {
  const radius = Math.abs(a.value - a.offset) * 0.1 || a.scale;
  return { id: a.id, low: a.value - radius, high: a.value + radius };
}

export function UncertaintySetup({
  space,
  options,
  change,
}: Props & { change: (space: DesignSpace) => void }) {
  const settings: Settings = space.uncertainty ?? {
    ranges: [],
    samples: 128,
    seed: 1,
  };
  const { ranges } = settings;
  const available = options.inputs
    .filter(
      (a) =>
        !space.variables.some((v) => v.id === a.id) &&
        !space.constants?.includes(a.id) &&
        !ranges.some((r) => r.id === a.id),
    )
    .sort(
      (a, b) => Number(likelyConstant(a.name)) - Number(likelyConstant(b.name)),
    );
  const update = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    change({ ...space, uncertainty: next.ranges.length ? next : undefined });
  };
  return (
    <section>
      <h3>
        Uncertainty <small>Optional</small>
      </h3>
      <small>
        Sample fixed inputs together at the selected point. Each input varies
        independently and uniformly within its range. Stress cases and ranking
        stay separate.
      </small>
      {ranges.map((range, i) => {
        const a = options.inputs.find((o) => o.id === range.id);
        const remove = () =>
          update({ ranges: ranges.filter((r) => r !== range) });
        if (!a)
          return (
            <div key={range.id} role="alert">
              This input is no longer editable.{" "}
              <button onClick={remove}>Remove unavailable range</button>
            </div>
          );
        const edit = (patch: Partial<typeof range>) =>
          update({
            ranges: ranges.map((r) =>
              r === range ? { ...range, ...patch } : r,
            ),
          });
        return (
          <div className="ds-case" key={a.id}>
            <div className="ds-line">
              <select
                aria-label={"Uncertain input " + (i + 1)}
                value={a.id}
                onChange={(e) =>
                  edit(
                    initialRange(
                      available.find((o) => o.id === e.target.value)!,
                    ),
                  )
                }
              >
                {[a, ...available].map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                    {o.unit ? " (" + o.unit + ")" : ""}
                  </option>
                ))}
              </select>
              <button
                aria-label={"Remove uncertainty for " + a.name}
                onClick={remove}
              >
                <X size={14} />
              </button>
            </div>
            <div className="ds-line">
              {(["low", "high"] as const).map((side) => (
                <label key={side} style={{ minWidth: 0 }}>
                  {side === "low" ? "Min" : "Max"}
                  <input
                    type="number"
                    required
                    step="any"
                    aria-label={
                      a.name +
                      " uncertainty " +
                      (side === "low" ? "minimum" : "maximum")
                    }
                    defaultValue={
                      Number.isFinite(range[side])
                        ? Number(shown(range[side], a).toPrecision(15))
                        : ""
                    }
                    onChange={(e) =>
                      edit({
                        [side]:
                          scaleUnitValue(
                            e.currentTarget.valueAsNumber,
                            a.scale,
                          ) + a.offset,
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </div>
        );
      })}
      <button
        disabled={!available.length}
        onClick={() =>
          update({ ranges: [...ranges, initialRange(available[0])] })
        }
      >
        <Plus size={14} />
        Add uncertain input
      </button>
      {ranges.length > 0 ? (
        <>
          <div className="ds-line">
            {(["samples", "seed"] as const).map((k) => (
              <label key={k} style={{ minWidth: 0 }}>
                {k === "samples" ? "Samples" : "Seed"}
                <input
                  type="number"
                  step={1}
                  min={k === "samples" ? 2 : 0}
                  required
                  aria-label={"Uncertainty " + k}
                  defaultValue={Number.isFinite(settings[k]) ? settings[k] : ""}
                  onChange={(e) =>
                    update({ [k]: e.currentTarget.valueAsNumber })
                  }
                />
              </label>
            ))}
          </div>
          <small>
            Review the suggested ranges. The same seed repeats the draws across
            designs.
          </small>
        </>
      ) : (
        !available.length && (
          <small>
            Fix a variable or unmark a constant to make an input available.
          </small>
        )
      )}
    </section>
  );
}

export function UncertaintyResults({
  page,
  space,
  point,
  options,
}: Props & { page: Page; point: DesignPoint }) {
  // Let navigation update first and keep old results off a new point.
  const current = useDeferredValue(point);
  const result = useMemo(
    () =>
      current === point ? evaluateDesignUncertainty(page, space, point) : null,
    [current, page, space, point],
  );
  if (!space.uncertainty) return null;
  if (!result)
    return <section aria-busy="true">Sampling point #{point.index}…</section>;
  const { samples, passed, failed, unresolved, requirements } = result;
  const verb = requirements.length ? "passed" : "resolved";
  return (
    <section aria-label="Uncertainty at selected point">
      <h3>
        Uncertainty · #{point.index}
        <span>
          {Number(((100 * passed) / samples).toFixed(1))}% {verb}
        </span>
      </h3>
      <div className="ds-track" aria-hidden="true" style={{ display: "flex" }}>
        <i style={{ width: (100 * passed) / samples + "%" }} />
        <i
          style={{
            width: (100 * failed) / samples + "%",
            background: "var(--canvas-danger)",
          }}
        />
      </div>
      <small>
        Nominal draws · {passed} of {samples} {verb} · {failed} failed ·{" "}
        {unresolved} unresolved
      </small>
      {result.objectives.map((o) => {
        const output = options.outputs.find((a) => a.id === o.id)!;
        return (
          <div key={o.id} className="ds-row">
            <b>
              {output.name} {output.unit}
            </b>
            <span>Median {fmt(o.p50)}</span>
            <span>
              P5–P95 {fmt(o.p05)} – {fmt(o.p95)}
            </span>
            {o.resolved !== samples && <small>{o.resolved} resolved</small>}
          </div>
        );
      })}
      <small>
        Percentiles use all available readings, including failed draws. Sample
        counts do not change ranking.
      </small>
      <details>
        <summary>Ranges and checks · Seed {result.seed}</summary>
        <small>
          Independent uniform inputs under nominal conditions. Each range is
          split into {samples} equal intervals with one random draw in each.
        </small>
        {space.uncertainty.ranges.map((r) => {
          const a = options.inputs.find((o) => o.id === r.id)!;
          return (
            <div className="ds-row" key={r.id}>
              <b>{a.name}</b>
              <span>
                {display(r.low, a)} – {display(r.high, a)}
              </span>
            </div>
          );
        })}
        {requirements.map((r) => (
          <div key={r.id} className="ds-row">
            <span>{options.requirements.find((o) => o.id === r.id)!.text}</span>
            <b>
              {r.failed} failed · {r.unresolved} unresolved
            </b>
          </div>
        ))}
      </details>
    </section>
  );
}
