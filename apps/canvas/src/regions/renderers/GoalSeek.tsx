import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, RotateCcw, Target, X } from "lucide-react";
import type { Page, Plot } from "../document";
import { goalCurve, solveGoal } from "../goalSeek";
import { goalPreview, goalChecks } from "../goalPreview";
import { autoScale, linkedScale } from "./linkedScale";
import "../styles/goalSeek.css";

type Result = ReturnType<typeof solveGoal>;
type Curve = ReturnType<typeof goalCurve>;
export type GoalDraft = {
  page: Page;
  field: string;
  result?: Result;
  error?: string;
  preview?: Page;
};
export type AcceptGoal = (plotId: string, target: number, near: number) => void;
type Props = {
  page: Page;
  plot: Plot;
  draft?: GoalDraft;
  change: (next?: GoalDraft) => void;
  apply?: AcceptGoal;
};

const short = (v: number, digits = 6) =>
  Number(v.toPrecision(digits)).toString();
function preview(
  page: Page,
  plot: Plot,
  field: string,
  target: number,
  near?: number,
): GoalDraft {
  if (!field.trim()) return { page, field };
  try {
    if (!Number.isFinite(target)) throw Error("Enter a finite output target.");
    const result = solveGoal(page, plot, target, near);
    const choice = result.solutions[0];
    if (!choice)
      return {
        page,
        field,
        result,
        error:
          "No solution found in the plot range. Try another target or adjust the input range.",
      };
    return { page, field, result, preview: goalPreview(page, plot, choice) };
  } catch (e) {
    return { page, field, error: (e as Error).message };
  }
}

export function GoalSeek(props: Props) {
  const { page, plot } = props;
  const curve = useMemo(() => {
    try {
      return goalCurve(page, plot);
    } catch (e) {
      return (e as Error).message;
    }
  }, [page, plot]);
  if (typeof curve === "string") return <p role="alert">{curve}</p>;
  return <GoalGraph {...props} curve={curve} />;
}

function GoalGraph({
  page,
  plot,
  curve,
  draft,
  change,
  apply,
}: Props & { curve: Curve }) {
  const [error, report] = useState("");
  const {
    inputName,
    outputName,
    inputUnit,
    outputUnit,
    currentX,
    currentY,
    samples,
  } = curve;
  const input = (x: number) => (x - curve.inputOffset) / curve.inputScale;
  const output = (y: number) => (y - curve.outputOffset) / curve.outputScale;
  const xs = linkedScale(
    input(plot.low),
    input(plot.high),
    !!plot.view?.xScale,
  );
  const ys = autoScale(
    samples.flatMap((p) => (p.y === null ? [] : [output(p.y)])),
    false,
  );
  if (!xs || !ys)
    return <p role="alert">No response to solve in this range.</p>;
  const result = draft?.result;
  const choice = result?.solutions[0];
  const checks = goalChecks(draft?.preview ?? page, plot);
  const feedback = checks.some((c) => c.pass === false)
    ? "var(--canvas-danger)"
    : checks.length && checks.every((c) => c.pass)
      ? "var(--canvas-success)"
      : "var(--canvas-accent)";
  const desired = result ? output(result.target) : output(currentY);
  const range = samples.flatMap((p) => (p.y === null ? [] : [output(p.y)]));
  const low = Math.min(...range),
    high = Math.max(...range);
  const x = (n: number) => 62 + xs.fraction(input(n)) * 356;
  const y = (n: number) => 168 - ys.fraction(n) * 151;
  const line = samples
    .map((p, i) =>
      p.y === null
        ? ""
        : (i && samples[i - 1].y !== null ? "L" : "M") +
          x(p.x) +
          "," +
          y(output(p.y)),
    )
    .join("");
  const setTarget = (field: string, near?: number) => {
    report("");
    change(
      preview(
        page,
        plot,
        field,
        Number(field) * curve.outputScale + curve.outputOffset,
        near,
      ),
    );
  };
  const drag = (e: PointerEvent<SVGSVGElement>) => {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    const v = Math.max(low, Math.min(high, ys.value((168 - point.y) / 151)));
    const near =
      xs.value((point.x - 62) / 356) * curve.inputScale + curve.inputOffset;
    setTarget(v === low || v === high ? String(v) : short(v, 7), near);
  };
  const targetLabel = "Target " + outputName;
  const showInput = (n: number) => short(input(n), 8) + " " + inputUnit;
  const currentLabel = short(output(currentY)) + " " + outputUnit;
  const newInput = choice && choice.x !== currentX;
  return (
    <div className="gs-panel">
      <div className="gs-controls">
        <label>
          {targetLabel}
          <span>
            <input
              aria-label={targetLabel}
              type="number"
              step="any"
              value={draft?.field ?? short(output(currentY), 10)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setTarget(e.target.value, choice?.x)}
            />
            {outputUnit}
          </span>
        </label>
        <ArrowRight aria-hidden="true" size={16} />
        <div>
          <small>Required {inputName}</small>
          <strong aria-live="polite">
            {choice ? showInput(choice.x) : draft ? "—" : showInput(currentX)}
          </strong>
        </div>
        <button
          disabled={!draft}
          aria-label="Reset target"
          title="Reset target"
          onClick={() => {
            report("");
            change();
          }}
        >
          <RotateCcw size={15} />
        </button>
      </div>
      <svg
        className="gs-chart"
        role="slider"
        tabIndex={0}
        aria-label={"Drag target for " + outputName}
        aria-orientation="vertical"
        aria-valuemin={Math.min(low, desired)}
        aria-valuemax={Math.max(high, desired)}
        aria-valuenow={desired}
        aria-valuetext={short(desired) + " " + outputUnit}
        viewBox="0 0 440 202"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
        }}
        onKeyDown={(e) => {
          const direction = ["ArrowUp", "ArrowRight"].includes(e.key)
            ? 1
            : ["ArrowLeft", "ArrowDown"].includes(e.key)
              ? -1
              : 0;
          if (!direction && !["Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const v =
            e.key === "Home"
              ? low
              : e.key === "End"
                ? high
                : ys.value(
                    ys.fraction(desired) +
                      direction * (e.shiftKey ? 0.1 : 0.01),
                  );
          setTarget(
            v <= low ? String(low) : v >= high ? String(high) : short(v, 8),
            choice?.x,
          );
        }}
      >
        {ys.ticks(5).map((n) => (
          <g key={n}>
            <path d={"M62 " + y(n) + "H418"} stroke="var(--canvas-border)" />
            <text x={53} y={y(n) + 4} textAnchor="end">
              {short(n, 4)}
            </text>
          </g>
        ))}
        {xs.ticks(6).map((n) => (
          <text
            key={n}
            x={62 + xs.fraction(n) * 356}
            y={187}
            textAnchor="middle"
          >
            {short(n, 4)}
          </text>
        ))}
        <path
          d={line}
          strokeWidth={2.25}
          stroke="var(--canvas-accent)"
          fill="none"
        />
        {xs.contains(input(currentX)) && ys.contains(output(currentY)) && (
          <circle
            cx={x(currentX)}
            cy={y(output(currentY))}
            r={4}
            fill="var(--canvas-text)"
          />
        )}
        {ys.contains(desired) && (
          <path
            d={"M62 " + y(desired) + "H418"}
            fill="none"
            stroke={choice ? feedback : "var(--canvas-muted)"}
            strokeDasharray="5 4"
          />
        )}
        {result?.solutions.map((root, i) => (
          <g key={root.x}>
            {i === 0 && (
              <path
                d={"M" + x(root.x) + "," + y(output(root.y)) + "V168"}
                stroke={feedback}
                strokeDasharray="3 4"
              />
            )}
            <circle
              cx={x(root.x)}
              cy={y(output(root.y))}
              r={i === 0 ? 6 : 4}
              fill={i === 0 ? feedback : "var(--canvas-bg)"}
              stroke="var(--canvas-text)"
              strokeWidth={1.4}
            />
          </g>
        ))}
      </svg>
      <div className="gs-caption">
        <span>
          {outputName} {outputUnit && "(" + outputUnit + ")"}
        </span>
        <span>
          {inputName} {inputUnit && "(" + inputUnit + ")"}
        </span>
      </div>
      {result && result.solutions.length > 1 && (
        <div className="gs-roots" role="group" aria-label="Choose a solution">
          <small>{result.solutions.length} solutions</small>
          {[...result.solutions]
            .sort((a, b) => a.x - b.x)
            .map((root) => (
              <button
                key={root.x}
                aria-pressed={root === choice}
                onClick={() => setTarget(draft!.field, root.x)}
              >
                {showInput(root.x)}
              </button>
            ))}
        </div>
      )}
      <div className="gs-base">
        Current · {showInput(currentX)} → {currentLabel}
      </div>
      {error || draft?.error ? (
        <div role="alert">{error || draft?.error}</div>
      ) : (
        <>
          {!!checks.length && (
            <div className="gs-checks" aria-live="polite">
              {checks.map(({ id, pass, label, text }) => (
                <span key={id} data-pass={pass ?? undefined}>
                  {label} · {text}
                </span>
              ))}
            </div>
          )}
          {!draft && (
            <small>
              Drag on the graph or enter a target. Move left or right to choose
              between solutions.
            </small>
          )}
        </>
      )}
      {apply && (
        <div className="gs-apply">
          <small>
            {page.contexts.find((c) => c.id === page.active)?.label}
          </small>
          <button
            disabled={!newInput}
            onClick={() => {
              if (!choice || !result || !draft) return;
              try {
                if (draft.page !== page)
                  throw Error("The worksheet changed. Set your target again.");
                apply(plot.id, result.target, choice.x);
                change();
              } catch (e) {
                report((e as Error).message);
              }
            }}
          >
            Apply {inputName}
          </button>
        </div>
      )}
    </div>
  );
}

export function GoalDialog({
  page,
  plot,
  apply,
  close,
}: Pick<Props, "page" | "plot" | "apply"> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, change] = useState<GoalDraft>();
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="gs-dialog"
      aria-label="Goal seek"
      data-canvas-controls=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <Target size={18} />
        <strong>Goal seek</strong>
        <button aria-label="Close goal seek" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <GoalSeek
        page={page}
        plot={plot}
        draft={draft?.page === page ? draft : undefined}
        change={change}
        apply={apply}
      />
    </dialog>,
    document.querySelector(".er-app") ?? document.body,
  );
}
