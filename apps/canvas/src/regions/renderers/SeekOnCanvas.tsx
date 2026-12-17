import type { Page } from "../document";
import { ScanSearch } from "lucide-react";
export type SearchMetric = { region: string; panel: string; metric: string };
export function SeekOnCanvas({
  page,
  metric,
  check,
  seek,
}: {
  page: Page;
  metric: string;
  check: boolean;
  seek: (target: SearchMetric) => void;
}) {
  const targets = page.regions.flatMap(
    ({ id, liveView: view }) =>
      view?.panels.flatMap((panel) => {
        if (panel.kind !== "search") return [];
        const space = page.problems?.find(
          (problem) => problem.id === panel.source,
        )?.space;
        if (
          !space ||
          !(check
            ? space.requirements.includes(metric)
            : [space.objective, ...(space.objectives ?? [])].some(
                (goal) => goal.id === metric,
              ))
        )
          return [];
        return [
          {
            label:
              view.title +
              (view.panels.length === 1
                ? ""
                : " · " + (panel.title || panel.id)),
            target: { region: id, panel: panel.id, metric },
          },
        ];
      }) ?? [],
  );
  if (!targets.length) return null;
  const label = check ? "Seek margin" : "Seek score";
  if (targets.length === 1)
    return (
      <button
        onClick={() => seek(targets[0].target)}
        title={label + " on " + targets[0].label}
      >
        <ScanSearch size={14} />
        {label}
      </button>
    );
  return (
    <select
      className="cs-seek"
      aria-label={label + " on plot"}
      value=""
      onChange={(e) => {
        if (e.target.value) seek(targets[Number(e.target.value)].target);
      }}
    >
      <option value="" disabled>
        {label}…
      </option>
      {targets.map(({ label }, i) => (
        <option key={i} value={i}>
          {label}
        </option>
      ))}
    </select>
  );
}
