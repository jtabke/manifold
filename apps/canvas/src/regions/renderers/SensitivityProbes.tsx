import type { JointResult } from "../jointTarget";
import type { SensitivityRow } from "../jointSensitivity";
import { comparison, limiting, pair } from "./JointResults";

export function SensitivityProbes({
  row,
  result,
}: {
  row: SensitivityRow;
  result: JointResult;
}) {
  const baseline = result.solutions[0];
  if (!row.probes?.length || !baseline) return null;
  const axis = row.axes[0];
  return (
    <details className="sp-probes">
      <summary>Change {axis.label} alone</summary>
      <p>
        Hold the original option fixed. Step 5% of the range in either
        direction, within bounds.
      </p>
      {result.goals.map((g, i) => {
        const start = limiting(g, baseline, i);
        return (
          <div key={g.output}>
            <strong>
              {g.label}
              {baseline.cases ? " · worst case" : ""}
            </strong>
            <div className="sp-reading">
              <span>{pair(axis.current, axis.current, axis.unit)[0]}</span>
              <span>{comparison(g, start.reading).actual}</span>
              <small>{start.name ?? "Original"}</small>
            </div>
            {row.probes!.map((s, j) => {
              const r = s.results[i];
              return (
                <div key={j} className="sp-reading">
                  <span>{pair(axis.current, s.value, axis.unit)[1]}</span>
                  {r ? (
                    <>
                      <span>{comparison(g, r).actual}</span>
                      <small>{r.name ?? (r.met ? "Met" : "Missed")}</small>
                    </>
                  ) : (
                    <small>{s.error ?? "Unresolved"}</small>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </details>
  );
}
