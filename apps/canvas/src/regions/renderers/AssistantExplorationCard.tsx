import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { AssistantExploration } from "../assistantExploration";
import "../styles/assistantExploration.css";

const number = (x: number) => Number(x.toPrecision(6));

/** The range and samples come from the completed tool call, never assistant
 * markdown. Missing samples break the response path. */
export function AssistantExplorationCard({
  offer,
  start,
  disabled,
}: {
  offer: AssistantExploration;
  start: (offer: AssistantExploration) => string | undefined;
  disabled: boolean;
}) {
  const [error, setError] = useState("");
  const { name, unit, low, high, response } = offer;
  const points = response?.points ?? [];
  const values = points.flatMap((p) => (p.y === undefined ? [] : [p.y]));
  const min = Math.min(...values),
    max = Math.max(...values);
  const gap = points.length - values.length,
    failed = points.filter((p) => p.pass === false).length;
  const x = (index: number) => 4 + (232 * index) / (points.length - 1);
  const y = (value: number) => {
    if (max === min) return 31;
    const fraction = Number.isFinite(max - min)
      ? (value - min) / (max - min)
      : (value / 2 - min / 2) / (max / 2 - min / 2);
    return 55 - 48 * fraction;
  };
  const path = points
    .map(({ y: value }, i) =>
      value === undefined
        ? ""
        : `${points[i - 1]?.y === undefined ? "M" : "L"}${x(i)} ${y(value)}`,
    )
    .join(" ");
  const shown = (value?: number) =>
    value === undefined
      ? "—"
      : `${number(value)} ${response?.unit ?? ""}`.trim();
  const label = `${name} · ${low}–${high} ${unit}`.trim();
  return (
    <section
      className="assistant-exploration"
      aria-label={"Exploration of " + name}
    >
      {response && (
        <>
          <div className="assistant-exploration-summary">
            <strong>{response.name}</strong>
            <span>
              {shown(points[0]?.y)} → {shown(points.at(-1)?.y)}
            </span>
          </div>
          {values.length > 0 && (
            <svg viewBox="0 0 240 62" aria-hidden="true">
              <path
                d="M4 8H236M4 31H236M4 55H236"
                stroke="var(--canvas-border)"
                strokeDasharray="2 4"
              />
              <path
                d={path}
                fill="none"
                stroke="var(--canvas-accent)"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              {points.map(
                (p, i) =>
                  p.y !== undefined &&
                  (p.pass === false ||
                    !i ||
                    i === points.length - 1 ||
                    points[i - 1]?.y === undefined) && (
                    <circle
                      key={i}
                      cx={x(i)}
                      cy={y(p.y)}
                      r={p.pass === false ? 1.7 : 2.6}
                      fill={
                        p.pass === false
                          ? "var(--canvas-danger)"
                          : "var(--canvas-accent)"
                      }
                    />
                  ),
              )}
            </svg>
          )}
          <small>
            Sampled response
            {failed > 0 && (
              <span>
                {" "}
                · {failed} of {points.length} samples fail
              </span>
            )}
            {gap > 0 && <span> · {gap} undefined</span>}
          </small>
        </>
      )}
      {offer.trial && (
        <div className="assistant-exploration-summary">
          <strong>
            Trial {number(offer.trial.value)} {unit}
          </strong>
          {offer.trial.reference !== undefined && (
            <span>
              Reference {number(offer.trial.reference)} {unit}
            </span>
          )}
        </div>
      )}
      {offer.trial?.others?.map((axis) => (
        <div key={axis.input} className="assistant-exploration-summary">
          <strong>
            {offer.trial?.names?.[axis.input]} · {number(axis.value)}{" "}
            {axis.unit}
          </strong>
          {axis.reference !== undefined && (
            <span>
              Reference {number(axis.reference)} {axis.unit}
            </span>
          )}
        </div>
      ))}
      {response?.error && <small>{response.error}</small>}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setError(start(offer) ?? "")}
      >
        <SlidersHorizontal size={15} aria-hidden="true" />
        Explore {label}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
