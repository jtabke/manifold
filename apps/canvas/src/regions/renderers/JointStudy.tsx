import { studySpace } from "../studySpace";
import { useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import { tradeStudies } from "../candidateCases";
import { driverValue } from "../candidateDrivers";
import type { Page } from "../document";
import {
  jointPoints,
  type JointRequest,
  type JointResult,
} from "../jointTarget";
import { canVaryInput } from "../exploration";
import { ancestors, project } from "../worksheetProjection";
import "../styles/jointStudy.css";

type Study = NonNullable<JointRequest["study"]>;
type Props = {
  page: Page;
  study?: Study;
  change: (next?: Study) => void;
};

export function JointStudy({ page, study, change }: Props) {
  const studies = useMemo(() => tradeStudies(page), [page]);
  if (!studies.length && !study) return null;
  const chosen = studies.find((s) => s.plot === study?.plot);
  const p = project(page);
  const label = (id: string) =>
    page.regions.find((r) => r.id === id)?.label ||
    p.statements.get(id)?.name ||
    id;
  const all = chosen?.cases.map((c) => c.caseIndex) ?? [];
  return (
    <div className="jt-study">
      <label className="jt-scope">
        <FlaskConical size={14} /> Solve for
        <select
          aria-label="Solve for"
          value={study?.plot ?? ""}
          onChange={(e) => {
            const s = studies.find((item) => item.plot === e.target.value);
            change(
              s
                ? { plot: s.plot, cases: s.cases.map((c) => c.caseIndex) }
                : undefined,
            );
          }}
        >
          <option value="">Worksheet only</option>
          {studies.map((s, i) => (
            <option key={s.plot} value={s.plot}>
              {studies.length > 1 ? i + 1 + ". " : ""}
              {s.label} · {s.cases.length}{" "}
              {s.cases.length === 1 ? "case" : "cases"}
            </option>
          ))}
        </select>
      </label>
      {study && chosen && (
        <details key={chosen.plot}>
          <summary aria-label="Choose search cases">
            {study.cases.length === all.length
              ? "All " + all.length
              : study.cases.length + " of " + all.length}{" "}
            {all.length === 1 ? "case" : "cases"} · {chosen.requirements.length}{" "}
            {chosen.requirements.length === 1 ? "requirement" : "requirements"}
          </summary>
          <div className="jt-choices">
            <div className="jt-case-tools">
              <span>Require every selected case</span>
              <button
                disabled={study.cases.length === all.length}
                onClick={() => change({ ...study, cases: all })}
              >
                Select all
              </button>
            </div>
            {chosen.cases.map((c) => {
              const checked = study.cases.includes(c.caseIndex);
              return (
                <label key={c.caseIndex}>
                  <input
                    type="checkbox"
                    aria-label={"Solve for " + c.name}
                    checked={checked}
                    onChange={() =>
                      change({
                        ...study,
                        cases: all.filter((i) =>
                          i === c.caseIndex
                            ? !checked
                            : study.cases.includes(i),
                        ),
                      })
                    }
                  />
                  <span>{c.name}</span>
                  <small>
                    {Object.entries(c.inputs)
                      .map(
                        ([id, value]) =>
                          label(id) +
                          " = " +
                          driverValue(page, id, undefined, value),
                      )
                      .join(", ") || "Trial inputs"}
                  </small>
                </label>
              );
            })}
            {chosen.requirements.length > 0 && (
              <div className="jt-required">
                {chosen.requirements.map((id) => (
                  <span key={id}>{p.texts[id]}</span>
                ))}
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

// Follow worksheet bindings from the missed outcome or requirement. An
// upstream dependency is a possible lever, not evidence that it will suffice.
export function JointShortfall({
  page,
  result,
  unlock,
}: {
  page: Page;
  result: JointResult;
  unlock: (input: string) => void;
}) {
  const [selected, select] = useState("");
  const solution = result.solutions[0];
  if (!solution?.cases || solution.matched || !result.study) return null;
  const space = studySpace(page, result.study!.plot);
  if (!space) return null;
  const p = project(page);
  const misses = solution.cases.flatMap((c) => {
    const row = (id: string, label: string) => ({
      key: c.caseIndex + ":" + id,
      id,
      caseIndex: c.caseIndex,
      label: c.name + " · " + label,
    });
    return [
      ...c.checks.filter((k) => !k.pass).map((k) => row(k.id, k.label)),
      ...c.results
        .filter((g) => !g.met)
        .map((g) =>
          row(g.output, result.goals.find((o) => o.output === g.output)!.label),
        ),
    ];
  });
  const current = misses.find((m) => m.key === selected) ?? misses[0];
  if (!current) return null;
  const fixed = space.cases[current.caseIndex - 1]?.inputs ?? {};
  const proposed = Object.fromEntries(
    jointPoints(page, solution).map((a) => [a.input, a.value]),
  );
  const sources = new Set(ancestors(p, current.id));
  const options = page.regions.flatMap(({ id, label }) => {
    if (!sources.has(id) || !canVaryInput(page, p, id)) return [];
    const kind = Object.hasOwn(fixed, id)
      ? "Fixed by case"
      : space.constants?.includes(id)
        ? "Constant"
        : result.inputs.some((a) => a.input === id)
          ? "Free"
          : "Locked";
    return [{ id, label: label || p.statements.get(id)!.name, kind }];
  });
  return (
    <details className="jt-shortfall">
      <summary>Inputs behind missed goals and checks</summary>
      <select
        aria-label="Inspect shortfall"
        value={current.key}
        onChange={(e) => select(e.target.value)}
      >
        {misses.map((m) => (
          <option key={m.key} value={m.key}>
            {m.label}
          </option>
        ))}
      </select>
      {options.map(({ id, label, kind }) => (
        <div key={id}>
          <span>{label}</span>
          <span>
            {driverValue(page, id, undefined, fixed[id] ?? proposed[id])}
          </span>
          {kind === "Locked" ? (
            <button
              aria-label={"Unlock " + label + " for search"}
              onClick={() => unlock(id)}
            >
              Unlock
            </button>
          ) : (
            <small>{kind}</small>
          )}
        </div>
      ))}
      {!options.length && <p>No editable inputs drive this result.</p>}
    </details>
  );
}
