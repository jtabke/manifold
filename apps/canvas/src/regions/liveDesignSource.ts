import {
  designSpaceOptions,
  designSpaceDimensions,
  MAX_DESIGN_EVALUATIONS,
  validateProblemDefinition,
  type DesignSpace,
} from "./designSpaceInputs.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { defaultFoldedOutputs, modelChecks } from "./models.ts";
import { plotOutputs, scaledResponsePlot } from "./responsePlot.ts";
import {
  initialAxisRange,
  likelyConstant,
  validateSurfaceStudy,
} from "./surfaceStudy.ts";
import { affectedRows, ancestors, project } from "./worksheetProjection.ts";

export type LiveSourceOptions = {
  /** Additional fixed drivers for a saved study, or the complete list for inference. */
  fixed?: string[];
  ranges?: { id: string; low: number; high: number }[];
  modes?: { id: string; mode: "min" | "max" }[];
};

function fields(value: unknown, keys: string[]) {
  return (
    !!value &&
    typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null) &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}

// Apply changes only to the private trial copy. An explicit sample grid and its
// selection indices stop identifying the same points if a bound moves.
function configure(
  space: DesignSpace,
  options: LiveSourceOptions,
  defaults: string[],
) {
  if (
    !fields(options, ["ranges", "modes", "fixed"]) ||
    (options.fixed !== undefined && !Array.isArray(options.fixed)) ||
    (options.ranges !== undefined && !Array.isArray(options.ranges)) ||
    (options.modes !== undefined && !Array.isArray(options.modes))
  )
    throw Error("Use fixed, ranges and modes arrays for Live design options.");
  const variables = new Map(space.variables.map((v) => [v.id, v]));
  const fixed = options.fixed ?? defaults;
  let gridChanged = fixed.length > 0;
  if (gridChanged) {
    for (const id of fixed)
      if (!variables.delete(id))
        throw Error("Choose distinct Live design variables to fix.");
    if (!variables.size) throw Error("Keep at least one Live design variable.");
    space.variables = [...variables.values()];
    space.constants = [...(space.constants ?? []), ...fixed];
    // Recompute the saved dimension set after validation of the original study.
    // An input can still be referenced independently as an objective.
    delete space.dimensions;
  }
  for (const range of options.ranges ?? []) {
    const variable = variables.get(range?.id);
    if (
      !variable ||
      !fields(range, ["id", "low", "high"]) ||
      !Number.isFinite(range.low) ||
      !Number.isFinite(range.high) ||
      range.low >= range.high
    )
      throw Error("Give each Live design input one finite increasing range.");
    variables.delete(range.id);
    if (variable.low === range.low && variable.high === range.high) continue;
    variable.low = range.low;
    variable.high = range.high;
    delete variable.samples;
    gridChanged = true;
  }
  if (gridChanged) {
    delete space.selected;
    delete space.reference;
    delete space.selection;
  }
  const goals = new Map(
    [space.objective, ...(space.objectives ?? [])].map((g) => [g.id, g]),
  );
  for (const mode of options.modes ?? []) {
    const goal = goals.get(mode?.id);
    if (
      !goal ||
      !fields(mode, ["id", "mode"]) ||
      (mode.mode !== "min" && mode.mode !== "max")
    )
      throw Error("Choose min or max once per Live design goal.");
    goals.delete(mode.id);
    goal.mode = mode.mode;
    delete goal.target;
  }
}

/** Bind a trial to the selected object, without creating a saved problem.
 * A quantity starts at its downstream result, preferring an exposed endpoint. */
export function liveDesignSource(
  page: Page,
  source: string,
  options: LiveSourceOptions = {},
): EngineeringProblem {
  const plot = page.plots.find((item) => item.id === source);
  const model = page.models?.find((item) => item.id === source);
  const p = project(page);
  const { inputs, outputs, requirements } = designSpaceOptions(page);
  const names = new Map(outputs.map((item) => [item.id, item.name]));
  const preferred: string[] = [];
  const bounds = new Map<string, [number, number]>();
  let defaults: string[] = [];
  let goals: string[];
  let checks: string[] | undefined;
  let space: DesignSpace;
  if (plot?.study?.space) {
    // Keep the authored dimensions, cases, checks and objective directions.
    validateProblemDefinition(page, plot.study.space);
    space = structuredClone(plot.study.space);
  } else {
    if (plot) {
      goals = plotOutputs(plot);
      preferred.push(plot.input);
      for (const slider of plot.study?.instruments?.sliders ?? [])
        bounds.set(slider.source, [slider.low, slider.high]);
      const surface = plot.study?.surface;
      if (surface) {
        validateSurfaceStudy(page, plot, surface);
        preferred.push(surface.input);
        bounds.set(plot.input, surface.xRange);
        bounds.set(surface.input, surface.yRange);
        checks = surface.requirements?.slice();
      } else {
        const { low, high } = scaledResponsePlot(page, plot);
        bounds.set(plot.input, [low, high]);
      }
    } else if (model) {
      const primary = model.presentation?.primaryOutput;
      const exposed = model.outputs.length
        ? model.outputs
        : defaultFoldedOutputs(page, model.members);
      goals = [...new Set(primary ? [primary, ...exposed] : exposed)];
      if (model.presentation?.exploreInput)
        preferred.push(model.presentation.exploreInput);
      preferred.push(...model.inputs);
    } else if (p.kinds[source] === "equation") {
      goals = [source];
    } else if (inputs.some((item) => item.id === source)) {
      preferred.push(source);
      const downstream = affectedRows(p, [source]);
      const consumed = new Set(
        Object.entries(p.bindings).flatMap(([id, refs]) =>
          p.kinds[id] === "equation" ? Object.values(refs) : [],
        ),
      );
      const candidates = outputs.filter(
        ({ id }) => downstream.has(id) && p.kinds[id] === "equation",
      );
      const result =
        candidates.find((item) => item.model?.role === "output") ??
        candidates.find(({ id }) => !consumed.has(id)) ??
        candidates[0];
      goals = [result?.id ?? source];
    } else {
      throw Error(
        "Choose an editable quantity, equation, response plot or worksheet model for Live design.",
      );
    }
    if (!goals.length || goals.some((id) => !names.has(id)))
      throw Error("Resolve the selected Live design outputs first.");
    const upstream = new Set(goals.flatMap((id) => [id, ...ancestors(p, id)]));
    const priority = (item: (typeof inputs)[number]) => {
      const index = preferred.indexOf(item.id);
      return index >= 0
        ? index
        : preferred.length + Number(likelyConstant(item.name));
    };
    const drivers = inputs
      .filter(({ id }) => upstream.has(id))
      .sort((a, b) => priority(a) - priority(b));
    if (
      !drivers.length ||
      (plot && preferred.some((id) => !drivers.some((item) => item.id === id)))
    )
      throw Error(
        "Live design needs editable worksheet inputs driving the selected output.",
      );
    defaults = drivers
      .filter(
        ({ id, name }) =>
          !preferred.includes(id) && !bounds.has(id) && likelyConstant(name),
      )
      .map(({ id }) => id);
    // Even an equation made solely from conversion factors can be explored.
    if (defaults.length === drivers.length) defaults.shift();
    const affected = affectedRows(
      p,
      drivers.map(({ id }) => id),
    );
    if (model)
      for (const check of modelChecks(page, model)) affected.add(check.id);
    const steps = Math.max(
      2,
      Math.min(25, Math.floor(MAX_DESIGN_EVALUATIONS ** (1 / drivers.length))),
    );
    const [objective, ...objectives] = goals.map((id) => ({
      id,
      mode: "max" as const,
    }));
    space = {
      variables: drivers.map((item) => {
        const [low, high] = bounds.get(item.id) ?? initialAxisRange(item);
        return { id: item.id, low, high, steps };
      }),
      objective,
      ...(objectives.length && { objectives }),
      requirements:
        checks ??
        requirements.filter(({ id }) => affected.has(id)).map(({ id }) => id),
      cases: [],
    };
  }
  configure(space, options, defaults);
  if (
    !plot?.study?.space ||
    options.ranges?.length ||
    options.modes?.length ||
    options.fixed?.length
  )
    validateProblemDefinition(page, space);
  space.dimensions ??= designSpaceDimensions(page, space);
  const label =
    model?.name ??
    (plot && names.has(plot.output) && names.has(plot.input)
      ? `${names.get(plot.output)} vs ${names.get(plot.input)}`
      : (names.get(source) ?? names.get(space.objective.id)));
  return {
    id: source,
    name: (label ?? "Live design").replace(/\s+/g, " ").slice(0, 160).trim(),
    space,
  };
}

/** Build an exploratory search directly from a worksheet constraint without
 * changing liveDesignSource's strict contract for existing callers. */
export function constraintSearchSource(
  page: Page,
  constraintId: string,
): EngineeringProblem | undefined {
  const p = project(page);
  if (p.kinds[constraintId] !== "constraint") return;
  const { outputs } = designSpaceOptions(page);
  const available = new Set(outputs.map((o) => o.id));
  const direct = Object.values(p.bindings[constraintId] ?? {});
  const target =
    direct.find((id) => p.kinds[id] === "equation" && available.has(id)) ??
    direct.find((id) => available.has(id)) ??
    [...ancestors(p, constraintId)].find(
      (id) => p.kinds[id] === "equation" && available.has(id),
    );
  if (!target) return;
  try {
    const base = liveDesignSource(page, target);
    const requirements = base.space.requirements.includes(constraintId)
      ? base.space.requirements
      : [constraintId, ...base.space.requirements];
    const text = p.texts[constraintId] ?? "";
    const mode: "min" | "max" = /<=|<(?!=)/.test(text) ? "min" : "max";
    return {
      ...base,
      name: (text || base.name).replace(/\s+/g, " ").slice(0, 160).trim(),
      space: {
        ...base.space,
        objective: { ...base.space.objective, mode },
        requirements,
      },
    };
  } catch {
    return;
  }
}
