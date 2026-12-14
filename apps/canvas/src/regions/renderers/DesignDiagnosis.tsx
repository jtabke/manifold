import type {
  DesignPoint,
  DesignSpace,
  DesignSpaceResult,
  designSpaceOptions,
} from "../designSpace";
import { diagnoseDesign } from "../designDiagnosis";
import { display, fmt } from "./designFormatting";

type Props = {
  space: DesignSpace;
  result: DesignSpaceResult;
  point: DesignPoint;
  options: ReturnType<typeof designSpaceOptions>;
  pick: (index: number) => void;
};
type Blocker = ReturnType<typeof diagnoseDesign>["blockers"][number];
function shortfall(b: Blocker) {
  if (b.shortfall === null) return "Outside numeric range";
  const threshold = b.strict ? ">" : "≥";
  return `${threshold} ${fmt(b.shortfall)} ${b.unit}`.trim();
}

export function DesignDiagnosis({
  space,
  result,
  point,
  options,
  pick,
}: Props) {
  const { blockers, unresolved, conflict, nearestPassing, nearMiss } =
    diagnoseDesign(space, result, point.index);
  const alternative = nearestPassing ?? nearMiss;
  const axis = (id: string) => options.inputs.find((a) => a.id === id)!;
  const names = new Map(options.requirements.map((r) => [r.id, r.text]));
  const caseName = (i: number) => result.cases[i].name;
  const split = conflict?.separation;
  const issues = (rows: Blocker[]) => (
    <>
      <small>
        Required margin increase in base units. A strict limit must be crossed.
      </small>
      {rows.map((b) => (
        <div className="ds-row" key={b.caseIndex + "-" + b.id}>
          <span>
            {names.get(b.id)}
            <small>{caseName(b.caseIndex)}</small>
          </span>
          <b
            data-pass="false"
            title={
              b.shortfall === null
                ? undefined
                : shortfall(b) + " · gap " + b.shortfall
            }
          >
            {shortfall(b)}
          </b>
        </div>
      ))}
    </>
  );
  return (
    <section aria-label="Design diagnosis">
      <h3>Point #{point.index} · All cases</h3>
      {conflict && (
        <div>
          <b>Grid conflict</b>
          <small>
            {split
              ? `Passing ${axis(split.id).name} ranges do not overlap on this grid.`
              : conflict.rows.length === 1
                ? "One check rejects every sample."
                : `These checks together reject all ${result.points.length} samples.`}
          </small>
          {conflict.rows.map(({ id, caseIndex, failed }, i) => {
            const range = split?.ranges[i];
            const a = split && axis(split.id);
            return (
              <div className="ds-row" key={caseIndex + "-" + id}>
                <span>
                  {names.get(id)}
                  <small>{caseName(caseIndex)}</small>
                </span>
                <b>
                  {range && a
                    ? range.low === range.high
                      ? display(range.low, a)
                      : display(range.low, a) + " – " + display(range.high, a)
                    : failed + " failed"}
                </b>
              </div>
            );
          })}
        </div>
      )}
      {!result.ranked.length && !conflict && (
        <small>
          No confirmed pass. Unresolved results prevent ruling out every sample.
        </small>
      )}
      {unresolved.length > 0 && (
        <details open={!blockers.length}>
          <summary>
            Unresolved in {unresolved.length}{" "}
            {unresolved.length === 1 ? "case" : "cases"}
          </summary>
          {unresolved.map(({ checks, caseIndex, error }) => (
            <div key={caseIndex} className="ds-row">
              <span>{caseName(caseIndex)}</span>
              <span>
                {[error, ...checks.map((id) => names.get(id))]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
          ))}
        </details>
      )}
      {blockers.length > 0 ? (
        <details open={!conflict || blockers.length <= 2}>
          <summary>
            {blockers.length} failed{" "}
            {blockers.length === 1 ? "check" : "checks"} at #{point.index}
          </summary>
          {issues(blockers)}
        </details>
      ) : (
        point.pass && (
          <small data-pass="true">
            {space.requirements.length
              ? "Meets every selected check in every case."
              : "Objectives resolved. No checks selected."}
          </small>
        )
      )}
      {alternative && (
        <div>
          <h3>
            {nearMiss
              ? "Near miss"
              : space.requirements.length
                ? "Nearest passing alternative"
                : "Nearest resolved alternative"}{" "}
            · #{alternative.index}
          </h3>
          {alternative.changes.map(({ id, delta, to }) => {
            const a = axis(id);
            return (
              <div key={id} className="ds-row">
                <span>{a.name}</span>
                <b>
                  {display(to, a)} ({delta > 0 ? "+" : ""}
                  {fmt(delta / a.scale)})
                </b>
              </div>
            );
          })}
        </div>
      )}
      {nearMiss && (
        <small>
          This sample still fails. It minimizes the worst shortfall plus the
          mean total shortfall per case, each scaled to the check’s largest
          sampled deficit.
        </small>
      )}
      {nearMiss && nearMiss.index !== point.index && (
        <details>
          <summary>
            {nearMiss.blockers.length} remaining{" "}
            {nearMiss.blockers.length === 1 ? "failure" : "failures"}
          </summary>
          {issues(nearMiss.blockers)}
        </details>
      )}
      {nearestPassing && (
        <small>
          Distance uses each input change as a fraction of its search range.
        </small>
      )}
      {alternative && alternative.index !== point.index && (
        <button onClick={() => pick(alternative.index)}>
          {nearMiss
            ? "Inspect near miss"
            : space.requirements.length
              ? "Inspect nearest pass"
              : "Inspect alternative"}
        </button>
      )}
      <small>Sampled points only. Other designs may lie between them.</small>
    </section>
  );
}
