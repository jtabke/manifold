/** Names workspace content that System DSL text cannot carry, so an export or a
 * rebuild from it never drops work silently. */
import { drawings } from "./drawing.ts";
import type { RegionSession } from "./document.ts";

export type DslOmission = {
  kind: string;
  count: number;
  /** Up to 20 affected object IDs. */
  ids: string[];
  note: string;
};

const DSL_PANELS = new Set(["blueprint", "mission", "synthesizer", "external"]);

export function dslOmissions(
  session: RegionSession,
  scalarModelIds: readonly string[] = [],
): DslOmission[] {
  const page = session.state;
  const found: DslOmission[] = [];
  const add = (kind: string, ids: readonly string[], note: string) => {
    if (ids.length)
      found.push({ kind, count: ids.length, ids: ids.slice(0, 20), note });
  };
  const views = page.regions.filter((r) => r.liveView);
  const panels = views.flatMap((r) =>
    r.liveView!.panels.map((panel) => ({ region: r.id, panel })),
  );
  add(
    "live-panel",
    panels.filter((p) => !DSL_PANELS.has(p.panel.kind)).map((p) => p.region),
    "Only blueprint, mission, ode, bom and external panels have DSL blocks.",
  );
  add(
    "view-layout",
    views.filter((r) => r.liveView!.panels.length > 1).map((r) => r.id),
    "Panels sharing one card become separate cards in a new workspace.",
  );
  add(
    "external-receipt",
    panels
      .filter(
        (p) => p.panel.kind === "external" && p.panel.external.cachedReceipt,
      )
      .map((p) => p.region),
    "External results must be run again in a new workspace.",
  );
  add(
    "mission-problem-link",
    panels
      .filter((p) => p.panel.kind === "mission" && p.panel.mission.problemId)
      .map((p) => p.region),
    "The link from a mission to a saved problem is not exported.",
  );
  add(
    "answer",
    page.answer ? ["answer"] : [],
    "The answer page is not exported.",
  );
  add(
    "plot",
    page.plots.map((p) => p.id),
    "Plots and their design spaces are not exported.",
  );
  add(
    "engineering-problem",
    (page.problems ?? []).map((p) => p.id),
    "Saved problems and discoveries are not exported.",
  );
  add(
    "indexed-csv",
    page.regions
      .filter((r) => r.indexedCsv || r.indexedBinding)
      .map((r) => r.id),
    "Large indexed CSV data and its live quantities are not exported.",
  );
  add(
    "external-reference",
    page.regions.filter((r) => r.external).map((r) => r.id),
    "Links to outside sources are not exported.",
  );
  add(
    "scalar-model",
    scalarModelIds,
    "Independent scalar model instances are not exported.",
  );
  add(
    "group",
    session.scene.groups.map((g) => g.id),
    "Canvas groups and calculation sections are not exported.",
  );
  add(
    "drawing",
    drawings(session.document).map((d) => d.id),
    "Drawings are not exported.",
  );
  return found;
}
