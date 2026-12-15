import {
  Sparkles,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  FlaskConical,
  Check,
  X,
  Minus,
} from "lucide-react";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import { candidateDrivers, driverValue } from "../candidateDrivers";
import type { TradeCheck } from "../candidateTradeSpace";
import "../styles/candidateStudy.css";

type Shelf = ReturnType<typeof useCandidateShelf>;
type Trade = Shelf["trade"];
const status = (pass?: boolean) =>
  pass === undefined ? "unresolved" : pass ? "frontier" : "failed";
const verdict = (pass?: boolean) =>
  pass === undefined ? "Unresolved" : pass ? "Pass" : "Fail";
const margin = (check: TradeCheck) =>
  check.binding
    ? check.pass
      ? "At limit"
      : "Strict limit"
    : (check.margin ?? check.error ?? verdict(check.pass));

export function StudyPicker({ trade }: { trade: Trade }) {
  const { studies, scope, setScope, study } = trade;
  if (!studies.length && !scope) return null;
  return (
    <div className="cs-studies">
      <FlaskConical size={14} />
      <select
        aria-label="Test conditions"
        value={scope?.plot ?? ""}
        onChange={(e) => {
          const plot = e.target.value;
          setScope(plot ? { plot, caseIndex: "all" } : undefined);
        }}
      >
        <option value="">Worksheet checks</option>
        {scope && !study && (
          <option value={scope.plot} disabled>
            Unavailable study
          </option>
        )}
        {studies.map((s) => (
          <option value={s.plot} key={s.plot}>
            Stress test · {s.label} · {s.cases.length}{" "}
            {s.cases.length === 1 ? "case" : "cases"}
          </option>
        ))}
      </select>
      {study && (
        <button
          className="rb-toggle"
          aria-pressed={trade.robust}
          onClick={() => trade.setRobust(!trade.robust)}
        >
          Robustness
        </button>
      )}
      {!scope && studies.length === 1 && (
        <button
          onClick={() => setScope({ plot: studies[0].plot, caseIndex: "all" })}
        >
          Stress test · {studies[0].cases.length}{" "}
          {studies[0].cases.length === 1 ? "case" : "cases"}
        </button>
      )}
    </div>
  );
}

export function CaseStrip({ trade }: { trade: Trade }) {
  const { analysis, scope, selected, setScope } = trade;
  if (!analysis?.cases || !scope) return null;
  const total = analysis.points.length;
  const passed = analysis.points.filter((p) =>
    p.cases?.every((c) => c.pass === true),
  ).length;
  const show = (i: number | "all") => setScope({ ...scope, caseIndex: i });
  return (
    <>
      <div
        className="ts-cases"
        role="group"
        aria-label="Designs passing each test"
      >
        <button
          aria-pressed={scope.caseIndex === "all"}
          onClick={() => show("all")}
          title="Rank each goal at its worst value. All checks must pass in every case."
        >
          All cases{" "}
          <b>
            {passed}/{total} pass
          </b>
        </button>
        {analysis.cases.map((c) => {
          const result = selected?.cases?.[c.caseIndex];
          return (
            <button
              key={c.caseIndex}
              data-status={status(result?.pass)}
              aria-pressed={scope.caseIndex === c.caseIndex}
              title={
                c.passed +
                " pass · " +
                c.failed +
                " fail · " +
                c.unresolved +
                " unresolved. " +
                selected?.label +
                " · " +
                verdict(result?.pass)
              }
              onClick={() => show(c.caseIndex)}
            >
              <i />
              {c.name}{" "}
              <b>
                {c.passed}/{total}
              </b>
            </button>
          );
        })}
      </div>
      <select
        className="ts-case-select"
        aria-label="Active study case"
        value={scope.caseIndex}
        onChange={(e) =>
          show(e.target.value === "all" ? "all" : Number(e.target.value))
        }
      >
        <option value="all">
          All cases · {passed}/{total} designs pass
        </option>
        {analysis.cases.map((c) => (
          <option key={c.caseIndex} value={c.caseIndex}>
            {c.name} · {c.passed}/{total} designs pass ·{" "}
            {verdict(selected?.cases?.[c.caseIndex]?.pass)} for{" "}
            {selected?.label}
          </option>
        ))}
      </select>
    </>
  );
}

export function TrialStudy({ shelf }: { shelf: Shelf }) {
  const { trade } = shelf;
  const point = trade.analysis?.points.find((p) => p.trial);
  if (!trade.scope || !point?.cases) return null;
  const failed =
    point.cases.find((c) => c.pass === false) ??
    point.cases.find((c) => c.pass === undefined);
  const passed = point.cases.filter((c) => c.pass).length;
  return (
    <button
      className="ft-study"
      data-fail={!!failed}
      title="Inspect the exact trial under the saved study cases"
      onClick={() => {
        trade.select("trial");
        trade.setScope({
          ...trade.scope!,
          caseIndex: failed?.caseIndex ?? "all",
        });
        trade.inspect(
          failed?.checks.find((c) => c.pass === false)?.id ??
            failed?.checks.find((c) => c.pass === undefined)?.id,
        );
      }}
    >
      <FlaskConical size={14} /> Trial · {passed}/{point.cases.length} cases
      pass
      {failed && (
        <span>
          {failed.name} · {verdict(failed.pass)}
        </span>
      )}
      <ChevronRight size={14} />
    </button>
  );
}

export function CheckList({
  trade,
  checks,
}: {
  trade: Trade;
  checks: TradeCheck[];
}) {
  return (
    <>
      <div className="ts-heading">
        {checks.length
          ? trade.scope
            ? "Study check margins"
            : "Check margins"
          : trade.scope
            ? "No study checks"
            : "No worksheet checks"}
      </div>
      <ul>
        {checks.map((c) => {
          const caseName =
            trade.scope?.caseIndex === "all"
              ? trade.study?.cases.find(
                  (item) => item.caseIndex === c.caseIndex,
                )?.name
              : undefined;
          return (
            <li key={c.id} data-status={status(c.pass)}>
              <button
                aria-label={"Investigate " + c.label}
                onClick={() => trade.inspect(c.id)}
              >
                {c.pass === false ? (
                  <X size={13} aria-label="Failed" />
                ) : c.pass === undefined ? (
                  <Minus size={13} aria-label="Unknown" />
                ) : (
                  <Check size={13} aria-label="Passed" />
                )}
                <span>
                  {c.label}
                  {c.provisional && " · Provisional"}
                  {caseName && <small>{caseName}</small>}
                </span>
                <strong>{margin(c)}</strong>
                <ChevronRight size={12} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function CheckInspector({
  shelf,
  report,
}: {
  shelf: Shelf;
  report: (error: string) => void;
}) {
  const { trade, page, working } = shelf;
  const { check, selected, study, scope } = trade;
  if (!check || !selected) return null;
  const context = study?.cases.find(
    (c) =>
      c.caseIndex ===
      (scope?.caseIndex === "all" ? check.caseIndex : scope?.caseIndex),
  );
  const inputs = candidateDrivers(page, check.id).sort(
    (a, b) =>
      Number(context?.inputs[b.id] !== undefined) -
      Number(context?.inputs[a.id] !== undefined),
  );
  const ask = () => {
    const test = study
      ? " in the " + study.label + " study (" + trade.scopeName + ")"
      : " on the worksheet";
    const detail =
      context && scope?.caseIndex === "all"
        ? " The limiting case is " + context.name + "."
        : "";
    shelf.ask(
      [check.id],
      "Investigate " +
        check.label +
        " for " +
        selected.label +
        test +
        ". The result is " +
        margin(check) +
        "." +
        detail +
        " Explain which inputs drive the margin and suggest a reversible trial. Leave the worksheet unchanged.",
    );
  };
  return (
    <div className="ts-inspector">
      <div className="ts-tools">
        <button
          className="ts-back"
          onClick={() => {
            trade.inspect(undefined);
            report("");
          }}
        >
          <ArrowLeft size={13} /> All checks
        </button>
        <button aria-label="Ask about this check" onClick={ask}>
          <Sparkles size={13} /> Ask
        </button>
      </div>
      <div data-status={status(check.pass)}>
        <b>
          {check.label}
          {check.provisional && " · Provisional"}
        </b>
        <strong>
          {verdict(check.pass)} · {margin(check)}
        </strong>
        {context && (
          <small>
            {scope?.caseIndex === "all" ? "Limiting case · " : ""}
            {context.name}
          </small>
        )}
      </div>
      <div className="ts-heading">Inputs that affect this check</div>
      {inputs.length === 0 && <small>No editable worksheet inputs.</small>}
      {inputs.map((d) => {
        const override = context?.inputs[d.id];
        const value = driverValue(
          selected.trial ? working : page,
          d.id,
          selected.trial ? undefined : selected.id,
          override,
        );
        return (
          <button
            className="ts-driver"
            key={d.id}
            aria-label={"Vary " + d.label + " for " + selected.label}
            onClick={() => {
              try {
                shelf.explore(selected.id, d.id);
                report("");
              } catch (e) {
                report((e as Error).message);
              }
            }}
            title={
              override !== undefined
                ? "The case overrides this value. Vary the underlying worksheet input in a temporary trial."
                : "Vary this input in a reversible trial"
            }
          >
            <span>
              {d.label}
              {override !== undefined && (
                <small>Fixed by case · Vary baseline</small>
              )}
            </span>
            <b>{value}</b>
            <ArrowUpRight size={13} />
          </button>
        );
      })}
    </div>
  );
}
