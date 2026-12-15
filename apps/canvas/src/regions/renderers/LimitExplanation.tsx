import { studySpace } from "../studySpace";
import type { Page } from "../document";
import type { NecessaryBounds } from "../necessaryBounds";
import type { JointResult } from "../jointTarget";
import { project } from "../worksheetProjection";
import { driverValue } from "../candidateDrivers";
import "../styles/boundary.css";

type Range = { low: number; high: number };
type Axis = JointResult["inputs"][number];
export function shown(value: number, unit = "", digits = 7) {
  return (Number(value.toPrecision(digits)) + " " + unit).trim();
}
function limits(range: Range, unit: string, prior?: Range) {
  const { low, high } = range;
  if (low === high) return "= " + shown(low, unit);
  if (prior && high === prior.high) return "≥ " + shown(low, unit);
  if (prior && low === prior.low) return "≤ " + shown(high, unit);
  return shown(low) + " – " + shown(high, unit);
}

type Props = {
  page: Page;
  necessary: NecessaryBounds;
  result: JointResult;
  trace?: (id: string) => void;
  axis?: string;
};
export function narrowed(
  necessary: NecessaryBounds | undefined,
  inputs: Axis[],
) {
  return inputs.flatMap((a) => {
    const bound = necessary?.bounds.find((b) => b.input === a.input);
    if (!bound || (bound.low <= a.low && bound.high >= a.high)) return [];
    return [{ a, bound }];
  });
}

export function LimitExplanation({
  page,
  necessary,
  result,
  trace,
  axis,
}: Props) {
  const { conflict, contradiction, steps } = necessary;
  const options = narrowed(necessary, result.inputs);
  const lead =
    options.find((o) => o.a.input === axis) ??
    options.find(
      (o) => o.a.current < o.bound.low || o.a.current > o.bound.high,
    ) ??
    options[0];
  if (!lead && !conflict) return null;
  const p = project(page);
  const space = studySpace(page, result.study?.plot);
  const condition = (index?: number) => {
    if (!index) return "";
    const values = space?.cases[index - 1]?.inputs ?? {};
    return Object.entries(values)
      .map(
        ([id, v]) =>
          (p.statements.get(id)?.name ?? id) +
          " = " +
          driverValue(page, id, undefined, v),
      )
      .join(", ");
  };
  return (
    <details className="bl-why" data-conflict={conflict}>
      <summary>
        {conflict ? (
          "Conflicting limits"
        ) : (
          <>
            Required · {lead.a.label} {limits(lead.bound, lead.a.unit, lead.a)}
            {!axis && options.length > 1 ? " · +" + (options.length - 1) : ""}
          </>
        )}
      </summary>
      {conflict ? (
        <p>
          The equations rule out a match within these ranges and conditions.
        </p>
      ) : (
        <p>
          These limits follow from the equations. A design must still meet every
          goal and selected study requirement.
        </p>
      )}
      {contradiction && (
        <div className="bl-conflict">
          <strong>
            {contradiction.name} · {contradiction.label}
          </strong>
          {contradiction.requiredLow !== undefined &&
          contradiction.high < contradiction.requiredLow ? (
            <span>
              At most {shown(contradiction.high, contradiction.unit)}, needs ≥{" "}
              {shown(contradiction.requiredLow, contradiction.unit)}
            </span>
          ) : contradiction.requiredHigh !== undefined &&
            contradiction.low > contradiction.requiredHigh ? (
            <span>
              At least {shown(contradiction.low, contradiction.unit)}, needs ≤{" "}
              {shown(contradiction.requiredHigh, contradiction.unit)}
            </span>
          ) : (
            <span>{limits(contradiction, contradiction.unit)}</span>
          )}
          <code>{contradiction.equation}</code>
        </div>
      )}
      {!conflict &&
        options.map(({ a, bound }) => (
          <div
            key={a.input}
            className="bl-rule"
            title={bound.low + " – " + bound.high + " " + a.unit}
          >
            <strong>{a.label}</strong>
            <span>{limits(bound, a.unit, a)}</span>
            {trace && (
              <button
                aria-label={"Trace limits for " + a.label}
                onClick={() => trace(a.input)}
              >
                Trace
              </button>
            )}
          </div>
        ))}
      {steps.length > 0 && (
        <ol>
          {steps.map((step, i) => {
            const path = [...new Set([step.source, ...step.path])];
            return (
              <li key={i}>
                <div>
                  {step.name} ·{" "}
                  <b>
                    {step.label} {step.edge === "low" ? "≥" : "≤"}{" "}
                    {shown(step[step.edge], step.unit, step.excluded ? 9 : 7)}
                  </b>
                </div>
                <details>
                  <summary>
                    {step.excluded ? "Range test" : "Show equations"}
                  </summary>
                  {step.excluded && (
                    <div>
                      The equations conflict across the full range from{" "}
                      {step.excluded.low} to {step.excluded.high} {step.unit}{" "}
                      with the other input ranges unchanged.
                    </div>
                  )}
                  {step.caseIndex !== undefined && (
                    <div>{condition(step.caseIndex)}</div>
                  )}
                  {path.map((id) => (
                    <code key={id}>{p.texts[id] || step.equation}</code>
                  ))}
                </details>
              </li>
            );
          })}
        </ol>
      )}
      <small>
        Values shown are rounded. Unsupported expressions can leave wider
        bounds.
      </small>
    </details>
  );
}
