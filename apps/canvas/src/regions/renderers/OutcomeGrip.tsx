import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { TrialTargetRequest } from "../assistantExploration";
import type { Page, Plot } from "../document";
import { canVaryInput } from "../exploration";
import { ancestors, project } from "../worksheetProjection";
import { responseQuantity } from "../responsePlot";
import { pullOutcome, type PullDomain } from "../pullOutcome";
import { trialTargetUnit } from "../trialTarget";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { useValueGesture } from "../interaction/useValueGesture";
import { useShortcutMatcher } from "../app/useShortcutPreferences";
import type { linkedScale } from "./linkedScale";
import "../styles/outcomeGrip.css";

// Only the displayed request belongs in live inspection. The actual input
// values and references continue to come from the normal exploration.
export const PullAttention = createContext<
  RefObject<TrialTargetRequest | undefined> | undefined
>(undefined);

export type OutcomeTrial = {
  comparing?: boolean;
  version: unknown;
  active: boolean;
  range?: { low: number; high: number };
  preview: (
    domain: PullDomain,
    value: number,
    anchor: Element,
    moving: boolean,
  ) => void;
  restore: () => void;
};
type Props = {
  trial: OutcomeTrial;
  page: Page;
  plot: Plot;
  output: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  scale: NonNullable<ReturnType<typeof linkedScale>>;
};

export function OutcomeGrip(props: Props) {
  const { page, plot, output, trial } = props;
  const p = project(page);
  const input = plot.input;
  const q = responseQuantity(p, input);
  if (
    !q ||
    !canVaryInput(page, p, input) ||
    p.kinds[output] !== "equation" ||
    !responseQuantity(p, output) ||
    !ancestors(p, output).includes(input)
  )
    return null;
  const low = Math.max(plot.low, trial.range?.low ?? plot.low);
  const high = Math.min(plot.high, trial.range?.high ?? plot.high);
  if (!(high > low)) return null;
  return (
    <OutcomeHandle
      {...props}
      domain={{ input, output, low, high }}
      near={q.value}
    />
  );
}

type Feedback = {
  requested: number;
  result?: NonNullable<ReturnType<typeof pullOutcome>>;
  error?: string;
};

export function OutcomeHandle({
  hint,
  trial,
  page,
  output,
  domain,
  near,
  left,
  right,
  top,
  bottom,
  scale,
}: Omit<Props, "plot"> & { domain: PullDomain; near: number; hint?: string }) {
  const { unit, q } = trialTargetUnit(page, output);
  const p = project(page);
  const driver = p.statements.get(domain.input)!;
  const input = worksheetInputUnit(driver, responseQuantity(p, domain.input)!);
  const name = p.statements.get(output)!;
  const label = name.anonymous ? p.texts[output] : name.name;
  const current = unit.fromBase(q.value);
  const height = bottom - top;
  const format = (n: number) =>
    (Number(n.toPrecision(6)) + " " + unit.label).trim();
  const [feedback, setFeedback] = useState<Feedback>();
  const attention = useContext(PullAttention);
  const track = useRef<HTMLDivElement>(null);
  const match = useShortcutMatcher();
  const cancel = useRef<(() => void) | undefined>(undefined);

  // Freeze both axes and the worksheet slice for the entire gesture. Only
  // branch preference follows the last point actually reproduced in a trial.
  function start(anchor: Element) {
    let branch = near;
    let changed = false;
    return {
      restore: () => {
        if (changed) trial.restore();
        setFeedback(feedback);
      },
      pull: (fraction: number, moving = false) => {
        const requested = scale.value(fraction);
        try {
          const result = pullOutcome(
            page,
            domain,
            unit.toBase(requested),
            branch,
          );
          if (!result) throw Error("No reproducible sample in range");
          trial.preview(domain, result.value, anchor, moving);
          branch = result.value;
          changed = true;
          setFeedback({ requested, result });
        } catch (e) {
          setFeedback({ requested, error: (e as Error).message });
        }
      },
    };
  }
  const gesture = useValueGesture<
    {
      y: number;
      pixels: number;
      initial: number;
      pull: (fraction: number, moving: boolean) => void;
    },
    number
  >({
    preview: ({ y, pixels, initial, pull }, clientY, _, final) =>
      pull(initial + (y - clientY) / pixels, !final),
    finish: () => {
      cancel.current = undefined;
    },
    revert: () => {
      cancel.current?.();
      cancel.current = undefined;
    },
    cancelKey: (e) => ["canvas.undo", "canvas.redo"].includes(match(e) ?? ""),
  });
  useLayoutEffect(() => {
    gesture.cancel();
    setFeedback(undefined);
  }, [trial.version, domain.input, output]);
  const result = feedback?.result;
  const visible =
    result &&
    trial.active &&
    near === result.value &&
    q.value === result.achieved;
  useLayoutEffect(() => {
    if (!attention || !visible) return;
    const request = {
      output,
      target: feedback.requested,
      unit: unit.label,
      inputs: [
        {
          input: domain.input,
          low: input.fromBase(domain.low),
          high: input.fromBase(domain.high),
          unit: input.label,
        },
      ],
    };
    attention.current = request;
    return () => {
      if (attention.current === request) attention.current = undefined;
    };
  }, [
    attention,
    visible,
    feedback,
    output,
    domain.low,
    domain.high,
    domain.input,
    unit.label,
    input.label,
  ]);
  // A cancelled trial must not reappear when a later edit happens to
  // land on the same point. Comparison only changes what is displayed.
  useLayoutEffect(() => {
    if (result && !visible && !trial.comparing) setFeedback(undefined);
  }, [result, visible, trial.comparing]);
  const fraction = (n: number) => Math.min(1, Math.max(0, scale.fraction(n)));
  if (!Number.isFinite(fraction(current)) || height <= 0) return null;
  const at = visible ? feedback.requested : current;
  const level = bottom - height * fraction(at);
  const text = visible
    ? (result.matched
        ? "Reached " + format(current)
        : "Target " + format(at) + " · Closest sample " + format(current)) +
      " · " +
      driver.name +
      " " +
      input.format(near)
    : feedback?.error;
  return (
    <>
      <div
        ref={track}
        hidden={trial.comparing}
        className="outcome-grip"
        style={{ left, width: right - left, top, height }}
        data-miss={(visible && !result.matched) || undefined}
      >
        <div className="og-level" style={{ top: level - top }}>
          <div
            role="slider"
            tabIndex={0}
            data-canvas-controls=""
            title={
              "Drag vertically to try " +
              label +
              " by varying " +
              driver.name +
              " · ↑ ↓ to step · Shift for fine steps"
            }
            aria-label={"Pull " + label + " by varying " + driver.name}
            aria-orientation="vertical"
            aria-valuemin={scale.low}
            aria-valuemax={scale.high}
            aria-valuenow={scale.value(fraction(at))}
            aria-valuetext={text ?? format(current)}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              const pixels = track.current?.getBoundingClientRect().height;
              if (!pixels) return;
              const action = start(
                e.currentTarget.closest(".er-plot") ?? e.currentTarget,
              );
              if (
                gesture.startPointer(e, {
                  y: e.clientY,
                  pixels,
                  initial: fraction(at),
                  pull: action.pull,
                })
              ) {
                cancel.current = action.restore;
                e.currentTarget.focus({ preventScroll: true });
              }
            }}
            onPointerMove={(e) => {
              const active = gesture.pointer(e);
              if (
                active &&
                (active.moved || Math.abs(e.clientY - active.data.y) > 2)
              )
                gesture.movePointer(e, e.clientY);
            }}
            onPointerUp={(e) => {
              const active = gesture.pointer(e);
              if (active)
                gesture.finishPointer(
                  e,
                  e.clientY,
                  Math.abs(e.clientY - active.data.y) > 2,
                );
            }}
            onPointerCancel={gesture.cancel}
            onLostPointerCapture={gesture.cancel}
            onKeyDown={(e) => {
              if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
                return;
              e.preventDefault();
              e.stopPropagation();
              if (gesture.pointer()) return;
              const delta =
                (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 0.001 : 0.01);
              start(
                e.currentTarget.closest(".er-plot") ?? e.currentTarget,
              ).pull(
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? 1
                    : fraction(at) + delta,
              );
            }}
          >
            <span aria-hidden="true" />
          </div>
        </div>
        {!hint && text && (
          <span
            role="status"
            className="og-reading"
            data-above={fraction(at) <= 0.5}
          >
            {text}
          </span>
        )}
      </div>
      {hint && (
        <div
          className="tv-pull-hint"
          data-miss={visible && !result.matched}
          role="status"
        >
          {text ?? hint}
        </div>
      )}
    </>
  );
}
