import type { Page } from "../document.ts";
import { project, rowSettingView } from "../worksheetProjection.ts";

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
    regions: page.regions.flatMap((r) => {
      if (r.data || r.indexedCsv || r.external) return [];
      if (r.liveView) {
        const liveView = rowSettingView(r);
        return liveView ? [{ id: r.id, text: r.text, liveView }] : [];
      }
      return [r.indexedBinding ? { ...r, text: texts[r.id] } : r];
    }),
    dataRelations: page.dataRelations,
    ...(page.closures?.length ? { closures: page.closures } : {}),
  };
}
