import type { Page } from "./document.ts";
import { project } from "./worksheetProjection.ts";

/** Attribute each binding to its nearest displayed ancestors. If both a model
 * and a nested model are shown, an edge still appears only once. */
export function dashboardConnections(page: Page, ids: readonly string[]) {
  const displayed = new Set(ids);
  const parent = new Map<string, string>();
  for (const model of page.models ?? [])
    for (const member of model.members) parent.set(member, model.id);

  function card(id: string) {
    let owner = parent.get(id);
    while (owner && !displayed.has(owner)) owner = parent.get(owner);
    return owner;
  }

  const rows: { from: string; to: string; source: string; target: string }[] =
    [];
  for (const [target, bindings] of Object.entries(project(page).bindings)) {
    const to = card(target);
    if (!to) continue;
    for (const source of new Set(Object.values(bindings))) {
      const from = card(source);
      if (from && from !== to) rows.push({ from, to, source, target });
    }
  }
  return rows;
}
