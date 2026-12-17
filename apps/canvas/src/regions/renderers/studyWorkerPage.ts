import type { Page } from "../document";
import { project } from "../worksheetProjection";

// Solve the same active worksheet in workers without cloning saved studies,
// dataset payloads or unrelated scenarios. Freeze indexed cells at their values.
export function studyWorkerPage(page: Page, ids: string[] = []): Page {
  const keep = new Set([page.active, ...ids]);
  const { texts } = project(page);
  return {
    active: page.active,
    contexts: page.contexts.filter((c) => keep.has(c.id)),
    links: page.links,
    layout: {},
    origin: page.origin,
    plots: [],
    regions: page.regions
      .filter((r) => !r.data && !r.indexedCsv && !r.external && !r.liveView)
      .map((r) => (r.indexedBinding ? { ...r, text: texts[r.id] } : r)),
    dataRelations: page.dataRelations,
    ...(page.closures?.length ? { closures: page.closures } : {}),
  };
}
