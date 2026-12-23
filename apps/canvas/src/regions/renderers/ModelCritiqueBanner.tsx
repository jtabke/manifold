import { HelpCircle } from "lucide-react";
import type { ModelCritiqueReport } from "../modelCritique";

/** Questions a passing result leaves open, shown beside every joint solution. */
export function ModelCritiqueBanner({
  critique,
}: {
  critique: ModelCritiqueReport | null | undefined;
}) {
  const warnings =
    critique?.findings.filter((f) => f.severity === "warning") ?? [];
  if (!warnings.length) return null;
  return (
    <div
      className="js-banner"
      data-status="no-solution-found"
      data-model-critique=""
      role="note"
    >
      <HelpCircle size={15} />
      <div>
        <strong>
          {warnings.length} question{warnings.length === 1 ? "" : "s"} about
          this model
        </strong>
        {warnings.slice(0, 3).map((f) => (
          <small key={f.id} title={f.suggestion}>
            {f.summary}
          </small>
        ))}
        {warnings.length > 3 && (
          <details>
            <summary>{warnings.length - 3} more</summary>
            {warnings.slice(3).map((f) => (
              <small key={f.id} title={f.suggestion}>
                {f.summary}
              </small>
            ))}
          </details>
        )}
      </div>
    </div>
  );
}
