import { useMemo } from "react";
import type { Page } from "../document";
import { evaluateProblemBaseline } from "../designSpace";
import type { DesignProblem } from "../designExplorer";
import { display, fmt } from "./designFormatting";

type Props = {
  page: Page;
  problem: DesignProblem;
  issue?: string;
  edit: () => void;
  search: () => void;
  sample: () => void;
  robust?: () => void;
  save: () => void;
  stale: boolean;
};

const verdict = (pass: boolean | null) =>
  pass === null ? "Unresolved" : pass ? "Pass" : "Fail";

export function ProblemBaseline({
  page,
  problem,
  issue,
  edit,
  search,
  sample,
  robust,
  save,
  stale,
}: Props) {
  const { space, goals, variables, requirements } = problem;
  const current = useMemo(
    () => evaluateProblemBaseline(page, space),
    [page, space],
  );
  const active = page.contexts.find((c) => c.id === page.active)?.label;
  return (
    <div
      className="dw-setup ds dw-current"
      aria-label="Worksheet evaluation"
      role="region"
    >
      <div className="dw-row">
        <h2>Current design · {active}</h2>
        <div className="dw-actions">
          <button onClick={edit}>Edit problem</button>
          {!issue && <button onClick={search}>Search designs</button>}
          <button className={issue ? "ds-primary" : ""} onClick={sample}>
            Adaptive search
          </button>
          {robust && <button onClick={robust}>Robust search</button>}
          <button
            disabled={stale}
            className={issue ? "" : "ds-primary"}
            onClick={save}
          >
            Save problem
          </button>
        </div>
      </div>
      <p>
        Using exact worksheet values across all cases. Objective filters and
        uncertainty draws do not affect check results.
      </p>
      {issue && (
        <div className="dw-hint" role="status">
          <b>Grid preview unavailable.</b> {issue} Use adaptive search to
          explore the full ranges in batches while keeping all cases.
        </div>
      )}
      <section>
        <h3>Variable values</h3>
        <div className="dw-actions">
          {variables.map((v) => (
            <span
              key={v.id}
              className={current.outsideBounds.includes(v.id) ? "dw-warn" : ""}
            >
              {v.name} <b>{display(current.inputs[v.id], v)}</b>
              {current.outsideBounds.includes(v.id) ? " · outside range" : ""}
            </span>
          ))}
        </div>
      </section>
      <section>
        <h3>
          Case results{" "}
          <span className={current.pass ? "dw-good" : "dw-warn"}>
            {current.cases.filter((c) => c.pass).length} of{" "}
            {current.cases.length} pass
          </span>
        </h3>
        <div className="dw-table">
          <table>
            <thead>
              <tr>
                <th>Case</th>
                {goals.map((g) => (
                  <th key={g.id}>
                    {g.name} {g.unit}
                  </th>
                ))}
                <th>Checks &amp; outputs</th>
              </tr>
            </thead>
            <tbody>
              {current.cases.map((c, i) => (
                <tr key={i}>
                  <td>{c.name}</td>
                  {c.values.map((value, j) => (
                    <td key={j}>{fmt(value)}</td>
                  ))}
                  <td className={c.pass ? "dw-good" : "dw-warn"}>
                    {verdict(c.pass)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {current.cases.map(
          (c, i) =>
            !c.pass && (
              <div key={i}>
                <b>{c.name}</b> {c.error}
                {c.checks.map(
                  (check, j) =>
                    !check.pass && (
                      <div className="dw-row" key={check.id}>
                        <span>{requirements[j].text}</span>
                        <span className="dw-warn">
                          {check.error ??
                            (check.margin === null
                              ? verdict(check.pass)
                              : "Margin " +
                                fmt(check.margin) +
                                " " +
                                check.unit)}
                        </span>
                      </div>
                    ),
                )}
              </div>
            ),
        )}
      </section>
    </div>
  );
}
