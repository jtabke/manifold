import type { CanvasGroup } from "./canvasScene.ts";
import { canvasXray, xrayPlotSources } from "./canvasXray.ts";
import type { Page, Projection } from "./document.ts";

export const lensDirections = ["upstream", "both", "downstream"] as const;
export type LensDirection = (typeof lensDirections)[number];

/** Longest path from the root puts shared nodes before all their consumers.
 * A cycle has no topological order: retain its breadth-first distances. */
function distances(id: string, links: Map<string, string[]>) {
  const depth = new Map([[id, 0]]);
  const incoming = new Map<string, number>();
  for (const [key, level] of depth) {
    for (const next of links.get(key) ?? []) {
      if (!depth.has(next)) depth.set(next, level + 1);
      incoming.set(next, (incoming.get(next) ?? 0) + 1);
    }
  }
  const ordered = new Map([[id, 0]]);
  for (const [key, level] of ordered) {
    for (const next of links.get(key) ?? []) {
      const left = incoming.get(next)! - 1;
      incoming.set(next, left);
      if (!left && next !== id) ordered.set(next, level + 1);
    }
  }
  return ordered.size === depth.size ? ordered : depth;
}

/** Keep every binding between visible nodes (including shortcuts across
 * levels), but never follow a sibling branch of an upstream input. */
export function relationshipLens(
  page: Page,
  p: Projection,
  groups: readonly CanvasGroup[],
  id: string,
  direction: LensDirection,
) {
  const result = canvasXray(page, p, id);
  if (!result || result.kind === "plot" || result.kind === "model") return;
  const members = new Map(
    groups.flatMap(({ id, name, members }) =>
      members.map((key) => [key, { id, name }] as const),
    ),
  );
  const plots = new Map(page.plots.map((plot) => [plot.id, plot]));
  const keys = new Set([id, ...result.rows.map((row) => row.id)]);
  const sources = new Map<string, string[]>(),
    uses = new Map<string, string[]>();
  for (const key of keys) {
    const plot = plots.get(key);
    const inputs = plot
      ? xrayPlotSources(plot)
      : Object.values(p.bindings[key] ?? {});
    const refs = [...new Set(inputs)].filter((ref) => keys.has(ref));
    sources.set(key, refs);
    for (const ref of refs) {
      if (!uses.has(ref)) uses.set(ref, []);
      uses.get(ref)!.push(key);
    }
  }
  const up =
    direction !== "downstream"
      ? distances(id, sources)
      : new Map<string, number>();
  const down =
    direction !== "upstream" ? distances(id, uses) : new Map<string, number>();
  const visible = (key: string) => up.has(key) || down.has(key);
  const links = (key: string) => ({
    group: members.get(key),
    level: key === id ? 0 : (down.get(key) ?? -up.get(key)!),
    sources: sources.get(key)!.filter(visible),
    shared: (uses.get(key) ?? []).filter(visible).length > 1,
  });
  return {
    ...result,
    ...links(id),
    direction,
    rows: result.rows
      .filter((row) => visible(row.id))
      .map((row) => ({ ...row, ...links(row.id) })),
  };
}
