import { FocusTrial, type FocusTrialContext } from "./FocusTrial";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Columns2 } from "lucide-react";
import { display } from "../../notebook/math";
import { worksheetInputUnit } from "../worksheetInputUnit";
import type { Projection } from "../document";
import { affectedRows } from "../worksheetProjection";
import { useValueGesture } from "../interaction/useValueGesture";
import {
  boundedValue,
  type Exploration,
  type VariationRange,
} from "../exploration";
import { useAnchor } from "./Interactions";

const number = (value: number) => Number(value.toPrecision(7)).toString();

function HoldBaseline({
  active,
  show,
}: {
  active: boolean;
  show: (active: boolean) => void;
}) {
  const trigger = useRef<number | string>(undefined);
  function release() {
    trigger.current = undefined;
    show(false);
  }
  useLayoutEffect(() => {
    if (!active) return;
    // Keep other pointers and shortcuts from acting on the hidden trial.
    const block = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Tab") return release();
      block(event);
      if (event.key === "Escape") release();
    };
    const lost = () => release();
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", block, true);
    window.addEventListener("click", block, true);
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", lost);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", block, true);
      window.removeEventListener("click", block, true);
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", lost);
      if (trigger.current !== undefined) release();
    };
  }, [active, show]);
  return (
    <button
      type="button"
      className="er-hold-baseline"
      aria-pressed={active}
      aria-label="Hold to compare with baseline"
      title="Hold here or press and hold Space or Enter to see the saved worksheet"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        trigger.current = event.pointerId;
        show(true);
      }}
      onPointerUp={(event) => {
        if (event.pointerId === trigger.current) release();
      }}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onBlur={release}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        trigger.current = event.key;
        show(true);
      }}
      onKeyUp={(event) => {
        if (event.key === trigger.current) release();
      }}
    >
      <Columns2 size={13} />
      {active ? "Baseline" : "Hold to compare"}
    </button>
  );
}

/** Temporary exploration controls; the accepted document remains untouched. */
export function ExplorationControls({
  focus,
  addOutcome,
  proposal,
  accepted,
  current,
  comparingBaseline,
  setComparingBaseline,
  range,
  anchor,
  change,
  changeRange,
  accept,
  keep,
  cancel,
}: {
  focus?: FocusTrialContext;
  addOutcome?: React.ReactNode;
  proposal: Exploration;
  accepted: Projection;
  current: Projection;
  comparingBaseline: boolean;
  setComparingBaseline: (show: boolean) => void;
  range: VariationRange;
  anchor?: Element;
  change: (value: number) => void;
  changeRange: (range: VariationRange) => void;
  accept: () => void;
  keep: () => void;
  cancel: () => void;
}) {
  const name = accepted.statements.get(proposal.input)!.name;
  const original = accepted.solved.values.get(name)!;
  const unit = worksheetInputUnit(
    accepted.statements.get(proposal.input),
    original,
  );
  const shown = number(unit.fromBase(proposal.value));
  const [value, setValue] = useState(shown);
  const shownRange = () => ({
    low: number(unit.fromBase(range.low)),
    high: number(unit.fromBase(range.high)),
    step: number(range.step / unit.scale),
  });
  const [limits, setLimits] = useState(shownRange);
  const localRange = useRef(range);
  const [error, setError] = useState("");
  const [rangeError, setRangeError] = useState("");
  useEffect(() => {
    if (localRange.current !== range) {
      localRange.current = range;
      setLimits(shownRange());
      setRangeError("");
    }
  }, [range]);
  const at = useAnchor(anchor, proposal.input);
  useEffect(() => setValue(shown), [shown]);
  const rangeInput = useRef<HTMLInputElement>(null);
  const slider = useValueGesture<undefined, number>({
    preview: (_, next) => change(unit.toBase(next)),
    finish: () => {},
    revert: cancel,
  });
  useLayoutEffect(() => slider.cancel(), [proposal.key]);
  // Let the native slider track every pointer input without React restoring the
  // previous proposal between frames. Discrete controls still update it directly.
  useLayoutEffect(() => {
    if (!slider.pointer() && rangeInput.current)
      rangeInput.current.value = String(unit.fromBase(proposal.value));
  });
  const inputs = [proposal.input, ...(focus?.others ?? []).map((o) => o.input)];
  const affectedIds = affectedRows(accepted, inputs);
  const affected = [...current.statements].filter(
    ([id]) => id !== proposal.input && affectedIds.has(id),
  );
  const invalid = [...current.errors.keys()].some(
    (id) => affectedIds.has(id) || inputs.includes(id),
  );
  const updateLimits = (key: keyof VariationRange, text: string) => {
    const next = { ...limits, [key]: text };
    setLimits(next);
    try {
      if (Object.values(next).some((v) => !v.trim()))
        throw Error("Complete the exploration range and step.");
      const range = {
        low: unit.toBase(Number(next.low)),
        high: unit.toBase(Number(next.high)),
        step: Number(next.step) * unit.scale,
      };
      const value = boundedValue(proposal.value, range);
      localRange.current = range;
      changeRange(range);
      if (value !== proposal.value) change(value);
      setRangeError("");
    } catch (e) {
      setRangeError((e as Error).message);
    }
  };
  const commitValue = () => {
    try {
      if (value === shown) {
        setError("");
        return;
      }
      if (!value.trim()) throw Error("Enter a finite value.");
      const next = boundedValue(unit.toBase(Number(value)), range);
      change(next);
      setValue(number(unit.fromBase(next)));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const controls = (
    <>
      <div className="er-explore-value">
        <label>
          {inputs.length > 1 ? name : "Value"}{" "}
          <input
            aria-label={`Exploration value ${name}`}
            type="number"
            step="any"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onBlur={commitValue}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitValue();
              }
            }}
          />
        </label>
        <span>{unit.label}</span>
        <small>was {unit.format(original.value)}</small>
      </div>
      <input
        aria-label={`Vary ${name}`}
        type="range"
        min={unit.fromBase(range.low)}
        max={unit.fromBase(range.high)}
        step="any"
        ref={rangeInput}
        defaultValue={unit.fromBase(proposal.value)}
        aria-valuetext={unit.format(proposal.value)}
        onPointerDown={(e) => slider.startPointer(e, undefined)}
        onPointerUp={(e) =>
          slider.finishPointer(e, e.currentTarget.valueAsNumber)
        }
        onBlur={() => slider.cancel()}
        onPointerCancel={slider.cancel}
        onLostPointerCapture={slider.cancel}
        onChange={(e) => {
          const next = e.currentTarget.valueAsNumber;
          const active = slider.pointer();
          if (active) slider.movePointer({ pointerId: active.id }, next);
          else change(unit.toBase(next));
        }}
        onKeyDown={(e) => {
          if (
            ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"].includes(e.key)
          ) {
            e.preventDefault();
            const direction = ["ArrowLeft", "ArrowDown"].includes(e.key)
              ? -1
              : 1;
            change(
              boundedValue(
                proposal.value +
                  direction * range.step * (e.shiftKey ? 0.1 : 1),
                range,
              ),
            );
          }
        }}
      />
    </>
  );
  const rangeFields = (
    <>
      <div className="er-explore-range">
        {(
          [
            ["low", "Minimum"],
            ["high", "Maximum"],
            ["step", "Step"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              aria-label={`Exploration ${label.toLowerCase()}`}
              type="number"
              step="any"
              value={limits[key]}
              onChange={(e) => updateLimits(key, e.target.value)}
            />
          </label>
        ))}
      </div>
      <small>
        Exploration range in {unit.label || "dimensionless units"} · Shift for
        finer steps
      </small>
    </>
  );
  const notice = (
    <>
      {(rangeError || error || invalid) && (
        <p role="status">
          {rangeError ||
            error ||
            "An affected calculation is undefined. Change the value or cancel."}
        </p>
      )}
    </>
  );
  const compare = (
    <HoldBaseline active={comparingBaseline} show={setComparingBaseline} />
  );
  const actions = (
    <footer>
      <button onClick={cancel}>Cancel</button>
      <button
        disabled={comparingBaseline || !!rangeError || !!error || invalid}
        onClick={keep}
      >
        Keep as alternative
      </button>
      <button
        className="er-accept"
        disabled={comparingBaseline || !!rangeError || !!error || invalid}
        onClick={accept}
      >
        {inputs.length > 1 ? "Accept design" : "Accept value"}
      </button>
    </footer>
  );
  return (
    <aside
      className={
        focus
          ? "er-exploration-controls focus-trial"
          : "er-exploration-controls"
      }
      data-canvas-controls=""
      data-comparing-baseline={comparingBaseline}
      data-minimized={focus?.display.minimized}
      {...(focus ? {} : at)}
      aria-label={`Explore ${name}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          e.preventDefault();
          if (focus?.display.view === "Target")
            focus.update({ ...focus.display, view: "Plot", target: undefined });
          else cancel();
        }
      }}
    >
      {focus ? (
        <FocusTrial
          context={focus}
          addOutcome={addOutcome}
          proposal={proposal}
          accepted={accepted}
          current={current}
          range={range}
          change={change}
          disabled={comparingBaseline || !!rangeError || !!error || invalid}
          compare={compare}
          controls={controls}
          limits={rangeFields}
          actions={actions}
          error={notice}
        />
      ) : (
        <>
          <header>
            <strong>Explore {name}</strong>
            {compare}
          </header>
          {controls}
          {rangeFields}
          {addOutcome}
          <div className="er-explore-effects" aria-label="Exploration effects">
            {affected.length ? (
              affected.map(([id, statement]) => {
                const before = accepted.solved.values.get(statement.name);
                const after = current.solved.values.get(statement.name);
                const condition = current.solved.constraints.get(id);
                const previousCondition = accepted.solved.constraints.get(id);
                const bound =
                  condition && after
                    ? {
                        ...after,
                        value: Math.abs(condition.bound.value - after.value),
                        absolute: false,
                      }
                    : undefined;
                return (
                  <div key={id} data-effect-id={id}>
                    <strong>
                      {statement.relation === "="
                        ? statement.name
                        : current.texts[id]}
                    </strong>
                    <span>
                      {current.errors.get(id) ||
                        (condition
                          ? `${previousCondition ? (previousCondition.pass ? "Pass" : "Fail") + " → " : ""}${condition.pass ? "Pass" : "Fail"}${bound ? ` · ${display(bound)} ${condition.pass ? "to limit" : "beyond limit"}` : ""}`
                          : `${before ? display(before) : "Unresolved"} → ${after ? display(after) : "Unresolved"}`)}
                    </span>
                  </div>
                );
              })
            ) : (
              <p>
                No downstream equations yet. This varies the assigned quantity.
              </p>
            )}
          </div>
          {notice}
          {actions}
        </>
      )}
    </aside>
  );
}
