import type { Page, Plot } from "./document.ts";
import type { CanvasScene } from "./canvasScene.ts";
import { modelParent } from "./models.ts";
import { ancestors, project } from "./worksheetProjection.ts";
import { plotOutputs, responseQuantity } from "./responsePlot.ts";

/** Derive the disclosure from actual bindings. Never store a second list of
 * definitions that could go stale when equations or plotted lines change. */
export function plotMath(page: Page, scene: CanvasScene) {
  const folded = new Set<string>();
  const equations = new Map<string, string[]>();
  if (!page.plots.length) return { folded, equations };

  const projection = project(page);
  const visible = new Set(scene.groups.flatMap((g) => g.members));
  for (const relation of page.dataRelations ?? []) visible.add(relation.output);
  for (const plot of page.plots) {
    const parent = modelParent(page, plot.id);
    const sources = new Set(
      plotOutputs(plot).flatMap((id) => [id, ...ancestors(projection, id)]),
    );
    const ids = [...sources].filter(
      (id) =>
        projection.kinds[id] === "equation" &&
        responseQuantity(projection, id) &&
        modelParent(page, id) === parent,
    );
    equations.set(plot.id, ids);
    for (const id of ids) (plot.mathFolded ? folded : visible).add(id);
  }
  // A second expanded plot keeps its shared mathematics available.
  for (const id of visible) folded.delete(id);
  return { folded, equations };
}

/** Sources in worksheet order, including inputs across model boundaries.
 * A check belongs to a plotted line when that line is its constrained quantity. */
export function plotDetails(page: Page, plot: Plot) {
  const p = project(page);
  const outputs = new Set(plotOutputs(plot));
  const sources = new Set(
    [...outputs].flatMap((id) => [id, ...ancestors(p, id)]),
  );
  const sourceIds: string[] = [];
  const checkIds: string[] = [];
  for (const { id } of page.regions) {
    if (sources.has(id)) sourceIds.push(id);
    if (p.kinds[id] !== "constraint") continue;
    const name = p.statements.get(id)?.name;
    if (name && outputs.has(p.bindings[id]?.[name])) checkIds.push(id);
  }
  return { sourceIds, checkIds };
}
