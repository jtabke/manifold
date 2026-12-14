import { useMemo, useState, type ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import {
  compareDesignPoints,
  summarizeDesignSelection,
} from "../designPointComparison";
import type {
  DesignPoint,
  DesignSpace,
  DesignSpaceResult,
  designSpaceOptions,
} from "../designSpace";
import { fmt, shown } from "./designFormatting";
import "../styles/designPointComparison.css";

type Props = {
  space: DesignSpace;
  result: DesignSpaceResult;
  options: ReturnType<typeof designSpaceOptions>;
  point: DesignPoint;
  pick: (index: number) => void;
  change: (space: DesignSpace) => void;
};

type Status = boolean | null;
type Pair = { a: number | null; b: number | null; delta: number | null };
const number = (n: number | null) => (n === null ? "—" : fmt(n));
const status = (p: Status, checked: boolean) =>
  p === null ? "Unresolved" : !p ? "Fail" : checked ? "Pass" : "Resolved";
const withUnit = (label: string, unit: string) =>
  unit ? label + " (" + unit + ")" : label;

function PairTable({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <table className="ds-pairs" aria-label={heading}>
      <thead>
        <tr>
          <th scope="col">{heading}</th>
          <th scope="col">A</th>
          <th scope="col">B</th>
          <th scope="col">B − A</th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function PairRow({
  label,
  pair,
  improve,
  checks,
  cases,
}: {
  label: string;
  pair: Pair;
  improve?: "min" | "max" | "target";
  checks?: [Status, Status];
  cases?: [string | undefined, string | undefined];
}) {
  const { delta } = pair;
  const gain =
    improve && delta !== null && delta !== 0
      ? improve === "max"
        ? delta > 0
        : delta < 0
      : undefined;
  return (
    <tr>
      <th scope="row">{label}</th>
      {[pair.a, pair.b].map((n, i) => (
        <td
          key={i}
          data-pass={checks?.[i] ?? undefined}
          title={n === null ? "Unavailable" : String(n)}
        >
          {number(n)}
          {checks && <small>{status(checks[i], true)}</small>}
          {cases?.[i] && <small>{cases[i]}</small>}
        </td>
      ))}
      <td
        data-pass={gain}
        title={delta === null ? "Unavailable" : String(delta)}
      >
        {delta !== null && delta > 0 ? "+" : ""}
        {number(delta)}
      </td>
    </tr>
  );
}

// Render the detailed rows only while the case is expanded. A large
// sweep can have thousands of check margins for each pair of points.
function CaseDetails({
  summary,
  rows,
}: {
  summary: ReactNode;
  rows: () => ReactNode;
}) {
  const [open, toggle] = useState(false);
  return (
    <details
      className="ds-pair-case"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>{summary}</summary>
      {open && rows()}
    </details>
  );
}

export function DesignPointComparison({
  space,
  result,
  point,
  options,
  change,
}: Props) {
  const comparison = compareDesignPoints(space, result, point.index);
  if (!comparison)
    return (
      <section aria-label="Point comparison">
        Choose <b>Set reference</b> at the first point, then pick another point
        to compare.
      </section>
    );
  const { reference, selected, referencePass, selectedPass, cases } =
    comparison;
  const checked = space.requirements.length > 0;
  const outputs = new Map(options.outputs.map((o) => [o.id, o]));
  const requirements = new Map(options.requirements.map((r) => [r.id, r.text]));
  return (
    <section aria-label="Point comparison">
      <div className="ds-top">
        <h3>
          A #{reference} · B #{selected}
        </h3>
        <button
          disabled={reference === selected}
          onClick={() =>
            change({ ...space, selected: reference, reference: selected })
          }
        >
          <ArrowLeftRight size={14} /> Swap A and B
        </button>
      </div>
      {reference === selected ? (
        <small>Pick a different point for B. A stays fixed.</small>
      ) : (
        <small>
          Across all cases ·{" "}
          <span data-pass={referencePass ?? undefined}>
            A {status(referencePass, checked)}
          </span>{" "}
          →{" "}
          <span data-pass={selectedPass ?? undefined}>
            B {status(selectedPass, checked)}
          </span>
        </small>
      )}
      <PairTable heading="Inputs">
        {comparison.inputs.map((row) => {
          const axis = options.inputs.find((v) => v.id === row.id)!;
          const scaled = row.delta === null ? null : row.delta / axis.scale;
          return (
            <PairRow
              key={row.id}
              label={withUnit(axis.name, axis.unit)}
              pair={{
                a: shown(row.a!, axis),
                b: shown(row.b!, axis),
                delta: Number.isFinite(scaled) ? scaled : null,
              }}
            />
          );
        })}
      </PairTable>
      <PairTable heading="Worst case">
        {comparison.objectives.map((row) => {
          const o = outputs.get(row.id)!;
          return (
            <PairRow
              key={row.id}
              label={withUnit(
                o.name +
                  (row.mode === "target"
                    ? " error"
                    : row.mode === "max"
                      ? " ↑"
                      : " ↓"),
                o.unit,
              )}
              pair={row}
              improve={row.mode}
              cases={
                cases.length > 1
                  ? [
                      row.aWorstCase === null
                        ? undefined
                        : cases[row.aWorstCase].name,
                      row.bWorstCase === null
                        ? undefined
                        : cases[row.bWorstCase].name,
                    ]
                  : undefined
              }
            />
          );
        })}
      </PairTable>
      <small>Green deltas improve the goal. A dash means unavailable.</small>
      {cases.map((c) => (
        <CaseDetails
          key={c.name}
          summary={
            <>
              {c.name}
              <span>
                <span data-pass={c.aPass ?? undefined}>
                  A {status(c.aPass, checked)}
                </span>{" "}
                →{" "}
                <span data-pass={c.bPass ?? undefined}>
                  B {status(c.bPass, checked)}
                </span>
              </span>
            </>
          }
          rows={() => (
            <>
              <PairTable heading="Outputs">
                {c.objectives.map((row) => {
                  const o = outputs.get(row.id)!;
                  return (
                    <PairRow
                      key={row.id}
                      label={withUnit(o.name, o.unit)}
                      pair={row}
                    />
                  );
                })}
              </PairTable>
              {checked && (
                <PairTable heading="Margins">
                  {c.margins.map((row) => (
                    <PairRow
                      key={row.id}
                      label={withUnit(requirements.get(row.id)!, row.unit)}
                      pair={row}
                      checks={[row.aPass, row.bPass]}
                    />
                  ))}
                </PairTable>
              )}
            </>
          )}
        />
      ))}
    </section>
  );
}

function bounds(low: number | null, high: number | null, unit: string) {
  if (low === null || high === null) return "Unavailable";
  return (low === high ? fmt(low) : fmt(low) + " – " + fmt(high)) + " " + unit;
}

export function DesignSelectionSummary({
  space,
  result,
  point,
  options,
  pick,
  trial = -1,
}: Props & { trial?: number }) {
  const selection = useMemo(
    () => summarizeDesignSelection(space, result),
    [space.selection, result],
  );
  if (!selection)
    return (
      <section aria-label="Selection summary">
        Select a region of the plot to inspect its points together.
      </section>
    );
  const {
    total,
    failed,
    unresolved,
    frontier,
    inputs,
    objectives,
    candidates,
  } = selection;
  const outputs = new Map(options.outputs.map((o) => [o.id, o]));
  const primary = outputs.get(space.objective.id)!;
  const checked = space.requirements.length > 0;
  const scoped = selection.cases.length > 1 && selection.cases[trial];
  function counts(name: string, row: { passed: number; failed: number }) {
    return (
      <div>
        <div className="ds-top">
          <span>{name}</span>
          <b>
            {row.passed} / {total} {checked ? "pass" : "resolved"}
          </b>
        </div>
        <div className="ds-track ds-selection-track" aria-hidden="true">
          <i style={{ width: (row.passed / total) * 100 + "%" }} />
          <i style={{ width: (row.failed / total) * 100 + "%" }} />
        </div>
      </div>
    );
  }
  return (
    <section aria-label="Selection summary">
      <h3>
        {total} {total === 1 ? "point" : "points"} selected
      </h3>
      {scoped && counts(scoped.name, scoped)}
      {counts(selection.cases.length > 1 ? "All cases" : "Nominal", selection)}
      <small>
        All cases · {failed} failed · {unresolved} unresolved
        {space.objectives?.length
          ? " · " + frontier + " on the overall frontier"
          : ""}
      </small>
      <div>
        <h3>Input ranges</h3>
        {inputs.map((row) => {
          const axis = options.inputs.find((v) => v.id === row.id)!;
          return (
            <div className="ds-row" key={row.id}>
              <span>{axis.name}</span>
              <b>
                {bounds(
                  shown(row.low!, axis),
                  shown(row.high!, axis),
                  axis.unit,
                )}
              </b>
            </div>
          );
        })}
      </div>
      <div>
        <h3>Worst-case scores</h3>
        {objectives.map((row) => {
          const o = outputs.get(row.id)!;
          return (
            <div className="ds-row" key={row.id}>
              <span>
                {o.name}
                {row.mode === "target" ? " error" : ""}
                {row.resolved < total && <small>{row.resolved} resolved</small>}
              </span>
              <b>{bounds(row.low, row.high, o.unit)}</b>
            </div>
          );
        })}
        <small>Ranges include failed designs.</small>
      </div>
      {!!candidates.length && (
        <div>
          <h3>
            {candidates.length === 1
              ? "Best eligible"
              : "Top " + candidates.length + " eligible"}{" "}
            <small>
              {primary.name}
              {space.objective.mode === "target" ? " error" : ""}
            </small>
          </h3>
          {candidates.map((i) => (
            <button
              key={i}
              className="ds-rank"
              aria-label={"Inspect point #" + i}
              aria-pressed={i === point.index}
              onClick={() => pick(i)}
            >
              <span>#{i}</span>
              <b>
                {number(result.points[i].score)} {primary.unit}
              </b>
            </button>
          ))}
        </div>
      )}
      {selection.cases.length > 1 && (
        <div>
          <h3>{checked ? "Passing" : "Resolved"} by case</h3>
          {selection.cases.map((c) => (
            <div key={c.name} className="ds-row">
              <span>{c.name}</span>
              <b>
                {c.passed} / {total}
              </b>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
