import type { Artifact } from "./artifacts.ts";
import type { CanvasScene } from "./canvasScene.ts";
import type { Page, Point } from "./document.ts";
import { worksheetDeletionReferences } from "./deletionReferences.ts";
import { modelBoundary, modelParent, worksheetMemberId } from "./models.ts";
import { canStackOutput } from "./plotView.ts";
import { plotDetails } from "./plotMath.ts";
import {
  canAddResponseOutput,
  plotOutputs,
  responseQuantity,
} from "./responsePlot.ts";
import { ancestors, project } from "./worksheetProjection.ts";

export type PlotModelOptions = {
  id?: string;
  name?: string;
  inputs?: string[];
  outputs?: string[];
  at?: Point;
};

export type PlotModelPlan = ReturnType<typeof planModelFromPlot>;

/** Rebuild the proposal from worksheet bindings on both preview and commit.
 * Never copy equations, sample a curve, or move another model's members. */
export function planModelFromPlot(
  page: Page,
  scene: CanvasScene,
  artifacts: readonly Artifact[],
  id: string,
) {
  const plot = page.plots.find((p) => p.id === id);
  if (!plot) throw Error("Choose an existing worksheet plot.");
  if ((page.models?.length ?? 0) >= 32)
    throw Error("This worksheet already contains 32 models.");
  const p = project(page);
  const lines = plotOutputs(plot);
  if (
    p.kinds[plot.input] !== "quantity" ||
    !responseQuantity(p, plot.input) ||
    p.kinds[plot.output] !== "equation" ||
    !responseQuantity(p, plot.output) ||
    !ancestors(p, plot.output).includes(plot.input) ||
    lines
      .slice(1)
      .some(
        (line) =>
          !(
            plot.view?.layout || plot.view?.designs
              ? canStackOutput
              : canAddResponseOutput
          )(p, plot, line),
      )
  )
    throw Error(
      "Resolve the plot input and response equations before creating a model.",
    );

  const scope = modelParent(page, plot.id);
  const local = (key: string) => modelParent(page, key) === scope;
  if (!lines.every(local))
    throw Error(
      "The plot and its response equations must be in the same model scope.",
    );
  const { sourceIds, checkIds } = plotDetails(page, plot);
  // Include private assumptions behind the limit as well as the response.
  // An unresolved check is still visible and its missing inputs stay explicit.
  const sources = new Set(sourceIds);
  for (const check of checkIds)
    for (const source of ancestors(p, check)) sources.add(source);
  const checks = new Set(checkIds);
  const inside = new Set(
    page.regions
      .filter(
        ({ id }) =>
          local(id) &&
          (checks.has(id) || (sources.has(id) && responseQuantity(p, id))),
      )
      .map((r) => r.id),
  );
  inside.add(plot.id);

  // Plotted lines always become exposed outputs, so their outside consumers
  // keep the original IDs. Shared upstream work stays visible at its source.
  const outside = new Set<string>();
  const retain = (key: string) => {
    if (key !== id && !lines.includes(key) && inside.delete(key))
      outside.add(key);
  };
  for (const consumer of worksheetDeletionReferences(page, artifacts, inside))
    for (const { id: source } of consumer.sources) retain(source);
  for (const r of page.regions) if (r.source) retain(r.id);
  const groups = scene.groups.map((group) =>
    group.members.map((key) => worksheetMemberId(key, artifacts, scene.tools)),
  );
  // Set iteration visits newly retained dependencies. Repeat the group
  // check only if moving a whole group out could affect another one.
  const contexts = page.contexts.map((c) => project(page, c.id));
  let changed;
  do {
    for (const key of outside)
      for (const context of contexts)
        for (const source of Object.values(context.bindings[key] ?? {}))
          retain(source);
    const size = inside.size;
    for (const ids of groups) {
      if (ids.every((key) => inside.has(key))) continue;
      if (ids.some((key) => key === plot.id || lines.includes(key)))
        throw Error(
          "Ungroup the plot or its response equations before creating a model.",
        );
      for (const peer of ids) retain(peer);
    }
    changed = inside.size !== size;
  } while (changed);

  const members = [...inside];
  const boundary = modelBoundary(page, members, [...artifacts]);
  const requiredInputs = [...new Set([plot.input, ...boundary.requiredInputs])];
  const requiredOutputs = [...new Set([...lines, ...boundary.requiredOutputs])];
  const availableInputs = [...new Set([...requiredInputs, ...boundary.inputs])];
  const availableOutputs = [
    ...new Set([...requiredOutputs, ...boundary.outputs]),
  ];
  const shared = [...sources].filter((key) => !inside.has(key));
  if (
    [members, availableInputs, availableOutputs, shared, checkIds].some(
      (list) => list.length > 256,
    )
  )
    throw Error(
      "Choose a smaller calculation. A worksheet model supports up to 256 members and ports per list.",
    );
  const label = (key: string) => {
    const s = p.statements.get(key)!;
    return s.anonymous ? p.texts[key] : s.name;
  };
  return {
    plot: plot.id,
    scope: scope ?? null,
    name: `${label(plot.output)} vs ${label(plot.input)}`.slice(0, 80),
    members,
    inputs: [...availableInputs],
    outputs: [...requiredOutputs],
    requiredInputs,
    requiredOutputs,
    availableInputs,
    availableOutputs,
    shared,
    checks: checkIds,
    equations: members.filter((key) => p.kinds[key] === "equation"),
    primaryOutput: plot.output,
    exploreInput: plot.input,
  };
}
