import { scaleUnitValue } from "../notebook/scientific.ts";
import type { Page } from "./document.ts";
import {
  createDesignSolver,
  evaluateScores,
  type DesignCheck,
  type DesignPoint,
} from "./designSpace.ts";
import {
  designSpaceOptions,
  MAX_DESIGN_CHECKS,
  MAX_DESIGN_EVALUATIONS,
  type DesignSpace,
} from "./designSpaceInputs.ts";
import { uncertaintyColumns, uncertaintyCorner } from "./designUncertainty.ts";

/** Additive deviations in authored input units. These apply after each
 * candidate assignment and case override, including on a variable itself. */
export type DesignStress = {
  ranges: { input: string; low: number; high: number; unit?: string }[];
  samples: number;
  seed: number;
  corners?: boolean;
};

export type Variation = { kind: "baseline" | "draw" | "corner"; index: number };
const tally = () => ({ passed: 0, failed: 0, unresolved: 0 });
export type DesignStressResult = {
  baselineScores: (number | null)[];
  baselinePass: boolean | null;
  draws: ReturnType<typeof tally>;
  corners: ReturnType<typeof tally>;
  limiting: ((Variation & { caseIndex: number }) | null)[];
};

// Match the independent solve and check budgets of the robust optimizer.
function capacity(space: DesignSpace, stress: DesignStress) {
  if (
    !stress ||
    !Array.isArray(stress.ranges) ||
    !stress.ranges.length ||
    !Number.isSafeInteger(stress.samples) ||
    stress.samples < 2 ||
    (stress.corners !== undefined && typeof stress.corners !== "boolean")
  )
    return 0;
  const perDesign =
    (1 + space.cases.length) *
    (1 + stress.samples + (stress.corners ? 2 ** stress.ranges.length : 0));
  const width = Math.max(
    1 + (space.objectives?.length ?? 0),
    space.requirements.length,
    space.variables.length,
    stress.ranges.length,
  );
  return Math.floor(
    Math.min(10 * MAX_DESIGN_EVALUATIONS, (10 * MAX_DESIGN_CHECKS) / width) /
      perDesign,
  );
}

function fields(value: unknown, keys: string[]) {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => keys.includes(k))
  );
}

type Axis = ReturnType<typeof designSpaceOptions>["inputs"][number];

// The candidate shelf and adaptive search must apply the same deviations.
// A unit label is optional on creation and stamped on every stored range.
export function deviationAxes(
  space: DesignSpace,
  ranges: DesignStress["ranges"],
  axes?: Axis[],
) {
  const byId = axes && new Map(axes.map((a) => [a.id, a]));
  const constants = new Set(space.constants);
  const seen = new Set<string>();
  const resolved: Axis[] = [];
  for (const r of ranges) {
    if (
      !fields(r, ["input", "low", "high", "unit"]) ||
      typeof r.input !== "string" ||
      !r.input.trim() ||
      (r.unit !== undefined && typeof r.unit !== "string")
    )
      throw Error("Use input IDs and deviation bounds.");
    const axis = byId?.get(r.input);
    if ((byId && !axis) || constants.has(r.input) || seen.has(r.input))
      throw Error(
        "Choose distinct editable inputs outside the study constants.",
      );
    seen.add(r.input);
    if (axis && r.unit !== undefined && r.unit !== axis.unit)
      throw Error("Use the authored unit for " + axis.name + ".");
    if (!validOffsets(r, axis?.scale ?? 1))
      throw Error(
        "Use finite increasing deviations including zero" +
          (axis ? " for " + axis.name : "") +
          ".",
      );
    if (axis) resolved.push(axis);
  }
  return resolved;
}

function validOffsets(
  { low, high }: DesignStress["ranges"][number],
  scale: number,
) {
  return (
    Number.isFinite(low) &&
    Number.isFinite(high) &&
    Number.isFinite(high - low) &&
    low <= 0 &&
    high >= 0 &&
    low < high &&
    Number.isFinite(scaleUnitValue(low, scale)) &&
    Number.isFinite(scaleUnitValue(high, scale))
  );
}

// Draft controls can ask for capacity before the form is complete.
export function stressCapacity(space: DesignSpace, stress: DesignStress) {
  try {
    const limit = checkShape(space, stress);
    deviationAxes(space, stress.ranges);
    return limit;
  } catch {
    return 0;
  }
}

function checkShape(space: DesignSpace, stress: DesignStress) {
  if (
    !fields(stress, ["ranges", "samples", "seed", "corners"]) ||
    !Number.isInteger(stress.seed) ||
    stress.seed < 0 ||
    stress.seed > 0xffffffff
  )
    throw Error(
      "Choose stress settings with an integer seed from 0 to 4294967295.",
    );
  const limit = capacity(space, stress);
  if (!limit)
    throw Error(
      "Supply deviations, at least two whole draws and optional endpoint checks within the stress evaluation budget.",
    );
  return limit;
}

export function validateDesignStress(
  page: Page,
  space: DesignSpace,
  stress: DesignStress,
  structuralOnly = false,
): DesignStress {
  checkShape(space, stress);
  if (structuralOnly) {
    // A changed/broken worksheet remains reopenable. Its stored unit will be
    // checked against the repaired worksheet before another run.
    deviationAxes(space, stress.ranges);
    const ids = new Set(page.regions.map((r) => r.id));
    for (const r of stress.ranges) {
      if (!ids.has(r.input) || typeof r.unit !== "string")
        throw Error(
          "Use distinct worksheet inputs with saved units and valid stress deviations.",
        );
    }
    return stress;
  }
  const axes = deviationAxes(
    space,
    stress.ranges,
    designSpaceOptions(page).inputs,
  );
  return {
    ...stress,
    ranges: stress.ranges.map((r, i) => ({ ...r, unit: axes[i].unit })),
  };
}

// Check the whole interval, even when endpoint combinations are disabled.
export function deviationCenter(
  center: number,
  range: DesignStress["ranges"][number],
  scale: number,
) {
  if (
    ![range.low, range.high].every((x) =>
      Number.isFinite(center + scaleUnitValue(x, scale)),
    )
  )
    throw Error(
      "Reduce input deviations to stay within the worksheet numeric range.",
    );
  return center;
}

function verdict(a: boolean | null, b: boolean | null) {
  return a === false || b === false
    ? false
    : a === null || b === null
      ? null
      : true;
}

function worseCheck(
  a: DesignCheck,
  b: DesignCheck,
  variation: Variation,
): DesignCheck {
  const pass = verdict(a.pass, b.pass);
  // Keep a witnessed failure even if another variation is unresolved.
  // A missing margin prevents reporting a numerical minimum.
  const missing = a.margin === null || b.margin === null;
  const next =
    a.pass !== b.pass ? pass === b.pass : !missing && b.margin! < a.margin!;
  if (!next && (!missing || a.margin === null)) return a;
  const result = next ? { ...b, variation } : { ...a };
  if (missing) result.margin = null;
  return result;
}

function severity(goal: DesignSpace["objective"], value: number) {
  return goal.mode === "max"
    ? -value
    : goal.mode === "min"
      ? value
      : Math.abs(value - goal.target!);
}

/** Compile one worksheet solver and a common draw matrix for the search.
 * Collapse each case independently. A limiting check and a limiting goal
 * need not come from the same variation. No sample matrix is retained per point. */
export function stressPointEvaluator(
  page: Page,
  space: DesignSpace,
  stress: DesignStress,
) {
  checkShape(space, stress);
  const { ranges, samples, seed } = stress;
  const axes = deviationAxes(space, ranges, designSpaceOptions(page).inputs);
  const solve = createDesignSolver(page, space);
  const goals = [space.objective, ...(space.objectives ?? [])];
  const conditions = [
    { name: "Nominal", inputs: {} as Record<string, number> },
    ...space.cases,
  ];
  const columns = uncertaintyColumns(ranges, samples, seed);
  const cornerCount = stress.corners ? 2 ** ranges.length : 0;
  const offsets = axes.map((a, j) => {
    const values = new Float64Array(samples + cornerCount);
    for (let i = 0; i < values.length; i++) {
      const delta =
        i < samples
          ? columns[j][i]
          : uncertaintyCorner(ranges[j], j, i - samples);
      values[i] = scaleUnitValue(delta, a.scale);
    }
    return values;
  });
  const baseline: Variation = { kind: "baseline", index: 0 };
  return (inputs: Record<string, number>, index: number): DesignPoint => {
    const trials = conditions.map((c) => {
      const overrides = Object.assign(
        Object.create(null) as Record<string, number>,
        inputs,
        c.inputs,
      );
      const centers = axes.map((a, j) =>
        deviationCenter(overrides[a.id] ?? a.value, ranges[j], a.scale),
      );
      const result = solve(overrides, c.name);
      for (const check of result.checks) check.variation = baseline;
      return {
        overrides,
        centers,
        result,
        limiting: goals.map(() => baseline),
      };
    });
    const cases = trials.map(({ result, limiting }) => {
      result.goalVariations = limiting;
      return result;
    });
    const fixed = evaluateScores(goals, cases);
    const draws = tally(),
      corners = tally();
    for (let i = 0; i < samples + cornerCount; i++) {
      const variation: Variation =
        i < samples
          ? { kind: "draw", index: i + 1 }
          : { kind: "corner", index: i - samples + 1 };
      let pass: boolean | null = true;
      for (const { overrides, centers, result, limiting } of trials) {
        for (let j = 0; j < axes.length; j++) {
          const value = centers[j] + offsets[j][i];
          if (!Number.isFinite(value))
            throw Error(
              "Reduce input deviations to stay within the worksheet numeric range.",
            );
          overrides[axes[j].id] = value;
        }
        const trial = solve(overrides, result.name);
        pass = verdict(pass, trial.pass);
        result.pass = verdict(result.pass, trial.pass);
        if (trial.error) result.error ??= trial.error;
        for (const [k, goal] of goals.entries()) {
          const before = result.values[k],
            after = trial.values[k];
          if (
            before !== null &&
            (after === null || severity(goal, after) > severity(goal, before))
          ) {
            result.values[k] = after;
            limiting[k] = variation;
          }
        }
        result.value = result.values[0];
        for (let k = 0; k < result.checks.length; k++) {
          result.checks[k] = worseCheck(
            result.checks[k],
            trial.checks[k],
            variation,
          );
        }
      }
      const counts = i < samples ? draws : corners;
      counts[pass === null ? "unresolved" : pass ? "passed" : "failed"]++;
    }
    const { scores, worstCases, pass } = evaluateScores(goals, cases);
    return {
      index,
      inputs,
      cases,
      pass,
      scores,
      worstCases,
      value: cases[0].value,
      score: scores[0],
      worstCase: worstCases[0],
      stress: {
        baselineScores: fixed.scores,
        baselinePass: fixed.pass,
        draws,
        corners,
        limiting: worstCases.map((caseIndex, j) =>
          caseIndex === null
            ? null
            : { caseIndex, ...trials[caseIndex].limiting[j] },
        ),
      },
    };
  };
}

// Reconstruct only the variations cited by the selected design. One draw
// or corner may explain several goals and checks across multiple cases.
export function stressWitnesses(plan: DesignStress, point: DesignPoint) {
  const variations = new Map<string, Variation>();
  const include = (v?: Variation) => {
    if (v && v.kind !== "baseline") variations.set(v.kind + v.index, v);
  };
  for (const c of point.cases) {
    c.goalVariations?.forEach(include);
    c.checks.forEach((check) => include(check.variation));
  }
  const { ranges, samples, seed } = plan;
  let columns: ReturnType<typeof uncertaintyColumns> | undefined;
  return Array.from(variations.values(), ({ kind, index }) => {
    if (kind === "draw") columns ??= uncertaintyColumns(ranges, samples, seed);
    return {
      kind,
      index,
      offsets: ranges.map((r, j) => ({
        input: r.input,
        unit: r.unit,
        delta:
          kind === "draw"
            ? columns![j][index - 1]
            : uncertaintyCorner(r, j, index - 1),
      })),
    };
  });
}
