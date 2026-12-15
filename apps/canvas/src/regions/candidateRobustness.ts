import { immutable } from "../notebook/immutable.ts";
import { scaleUnitValue } from "../notebook/scientific.ts";
import { candidateHeaders } from "./candidateDesigns.ts";
import { scenarioPage } from "./designScenarios.ts";
import {
  createDesignSolver,
  designSpaceOptions,
  MAX_DESIGN_CHECKS,
  MAX_DESIGN_EVALUATIONS,
  validateDesignSpace,
} from "./designSpace.ts";
import { quantile, uncertaintyColumns } from "./designUncertainty.ts";
import type { Page } from "./document.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { effective, project } from "./worksheetProjection.ts";

export type RobustnessRequest = {
  plot: string;
  caseIndex: number | "all";
  output?: string;
  target?: { value: number; mode: "atLeast" | "atMost"; unit?: string };
  ranges: { input: string; low: number; high: number; unit?: string }[];
  samples: number;
  seed: number;
  corners?: boolean;
};

type Worst = {
  caseIndex: number;
  name: string;
  value: number;
  pass: boolean | null;
  deviations: { input: string; value: number }[];
};

function settings(page: Page, plot: string, output?: string) {
  const space = page.plots.find((p) => p.id === plot)?.study?.space;
  if (!space) throw Error("Choose a saved Design Space plot.");
  validateDesignSpace(page, space);
  const p = project(page);
  const options = designSpaceOptions(page);
  const regions = new Map(page.regions.map((r) => [r.id, r]));
  const inputs = options.inputs
    .filter((a) => !space.constants?.includes(a.id))
    .map((a) => ({
      input: a.id,
      label: regions.get(a.id)?.label || a.name,
      unit: a.unit,
      current: worksheetInputUnit(
        p.statements.get(a.id),
        responseQuantity(p, a.id)!,
      ).fromBase(a.value),
    }));
  const unitFor = (id: string) => {
    const q = responseQuantity(p, id)!;
    return (
      preferredWorksheetUnit(q, regions.get(id)?.displayUnit) ??
      worksheetInputUnit(
        p.kinds[id] === "quantity" ? p.statements.get(id) : undefined,
        q,
      )
    );
  };
  const outputs = options.outputs.map(({ id, name }) => ({
    output: id,
    label: regions.get(id)?.label || name,
    unit: unitFor(id).label,
  }));
  const id = output === undefined ? space.objective.id : output;
  const metric = outputs.find((m) => m.output === id);
  if (!metric) throw Error("Choose a resolved worksheet objective.");
  const saved = [space.objective, ...(space.objectives ?? [])].find(
    (g) => g.id === id,
  );
  const unit = unitFor(id);
  const objective = {
    ...metric,
    current: unit.fromBase(responseQuantity(p, id)!.value),
    mode: saved?.mode ?? ("max" as const),
    ...(saved?.target === undefined
      ? {}
      : { target: unit.fromBase(saved.target) }),
  };
  if (
    !Number.isFinite(objective.current) ||
    (objective.target !== undefined && !Number.isFinite(objective.target))
  )
    throw Error(
      "Choose an objective and target within the display unit's range.",
    );
  return {
    space,
    p,
    unit,
    axes: options.inputs,
    info: { inputs, outputs, objective },
  };
}

/** Input offsets use the working worksheet's authored units even if another
 * saved design uses a different literal suffix for the same dimension. */
export function robustnessInputs(page: Page, plot: string, output?: string) {
  return settings(page, plot, output).info;
}

function evaluationsPerDraw(inputs: number) {
  // With one input the paired draw without that deviation IS the baseline.
  return inputs === 1 ? 1 : inputs + 1;
}

export function robustnessSampleLimit(
  designs: number,
  cases: number,
  inputs: number,
  requirements: number,
  corners = false,
) {
  const solves = Math.min(
    MAX_DESIGN_EVALUATIONS,
    MAX_DESIGN_CHECKS / Math.max(1, inputs, requirements),
  );
  return Math.max(
    0,
    Math.floor(
      (Math.floor(solves / Math.max(1, designs * cases)) -
        1 -
        (corners ? 2 ** inputs : 0)) /
        evaluationsPerDraw(inputs),
    ),
  );
}

function fields(value: unknown, allowed: string[]) {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => allowed.includes(k))
  );
}
function counts() {
  return { passed: 0, failed: 0, unresolved: 0 };
}
function count(tally: ReturnType<typeof counts>, pass: boolean | null) {
  tally[pass === null ? "unresolved" : pass ? "passed" : "failed"]++;
}

/** Every design faces the same deviations in the same order. Cases within a
 * draw share those deviations, applied after each case's fixed overrides.
 * Retest with just one deviation removed, never retuning the design. */
export function candidateRobustness(
  page: Page,
  ids: readonly string[],
  request: RobustnessRequest,
  trial?: Page,
) {
  const columns = candidateHeaders(page, ids, trial);
  // Saving leaves the trial open. A saved copy can share that calculation
  // only while all worksheet expressions, including held inputs, agree.
  const live = trial?.regions === page.regions ? effective(trial) : undefined;
  const shared = new Set(
    columns.filter(
      (column) =>
        live &&
        !column.trial &&
        effective(page, column.id).every((r, i) => r.text === live[i].text),
    ),
  );
  const { evaluate, objective, evaluations, severity } = prepareRobustness(
    page,
    request,
    columns.length - shared.size,
  );
  const trialResult = trial && evaluate(trial, "Trial", true);
  const rows = columns.map((column) => {
    const { summary, incomplete } =
      trialResult && (column.trial || shared.has(column))
        ? trialResult
        : evaluate(scenarioPage(page, column.id), column.label, true);
    const { baseline, worst, corners, failed, unresolved, cases } = summary;
    const missing = baseline.pass === null || unresolved || corners?.unresolved;
    const pass =
      baseline.pass === false || failed || corners?.failed
        ? false
        : missing
          ? null
          : true;
    const readings = [
      {
        value: baseline.value,
        name: cases.find((c) => c.caseIndex === baseline.caseIndex)?.name,
      },
      worst,
      corners?.worst,
    ].flatMap((p) =>
      p && p.value !== null ? [{ value: p.value, name: p.name }] : [],
    );
    const limiting =
      !incomplete &&
      !missing &&
      baseline.value !== null &&
      readings.length === 2 + Number(!!corners)
        ? readings.sort((a, b) => severity(b.value) - severity(a.value))[0]
        : undefined;
    const overall = {
      pass,
      worst: limiting?.value ?? null,
      ...(limiting && { caseName: limiting.name }),
    };
    return { ...column, ...summary, overall };
  });
  return immutable({
    rows,
    objective,
    samples: request.samples,
    seed: request.seed,
    evaluations,
  });
}

// Prepare the exact same thresholds, case order and draw matrix for an
// optimizer. Searching scores fixed designs without the extra paired reruns
// used for measurement attribution in the shelf comparison.
export function prepareRobustness(
  page: Page,
  request: RobustnessRequest,
  designCount: number,
) {
  if (
    !fields(request, [
      "plot",
      "caseIndex",
      "output",
      "target",
      "ranges",
      "samples",
      "seed",
      "corners",
    ])
  )
    throw Error("Choose a candidate robustness study.");
  const { plot, caseIndex, target, ranges, samples, seed } = request;
  const {
    space,
    p,
    unit,
    axes,
    info: { objective },
  } = settings(page, plot, request.output);
  if (
    caseIndex !== "all" &&
    (!Number.isInteger(caseIndex) ||
      caseIndex < 0 ||
      caseIndex > space.cases.length)
  )
    throw Error("Choose nominal, a saved case or all cases from this study.");
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw Error("Choose an integer seed from 0 to 4294967295.");
  if (
    target !== undefined &&
    (!fields(target, ["value", "mode", "unit"]) ||
      !["atLeast", "atMost"].includes(target.mode) ||
      !Number.isFinite(target.value) ||
      !Number.isFinite(unit.toBase(target.value)) ||
      (target.unit !== undefined && target.unit !== unit.label))
  )
    throw Error(
      "Choose a finite threshold in the objective display unit and a direction.",
    );
  if (!Array.isArray(ranges) || !ranges.length)
    throw Error("Add an input deviation range.");
  if (request.corners !== undefined && typeof request.corners !== "boolean")
    throw Error("Choose whether to check all endpoint combinations.");
  const cornerCount = request.corners ? 2 ** ranges.length : 0;
  const conditions = [
    { name: "Nominal", inputs: {} as Record<string, number> },
    ...space.cases,
  ]
    .map((c, i) => ({ ...c, caseIndex: i }))
    .filter((c) => caseIndex === "all" || c.caseIndex === caseIndex);
  const limit = robustnessSampleLimit(
    designCount,
    conditions.length,
    ranges.length,
    space.requirements.length,
    request.corners,
  );
  if (limit < 2 && request.corners)
    throw Error(
      "Too many endpoint combinations for the Design Space evaluation budget. Turn off corners or show fewer designs, inputs or cases.",
    );
  if (limit < 2)
    throw Error(
      "Show fewer designs, inputs or cases to fit the Design Space evaluation budget.",
    );
  if (!Number.isInteger(samples) || samples < 2 || samples > limit)
    throw Error(
      `Choose 2–${limit} whole draws or reduce the number of designs, inputs or cases.`,
    );
  const seen = new Set<string>();
  const scales = ranges.map((r) => {
    if (!fields(r, ["input", "low", "high", "unit"]))
      throw Error("Use input IDs and deviation bounds.");
    const axis = axes.find((a) => a.id === r.input);
    if (!axis || space.constants?.includes(r.input) || seen.has(r.input))
      throw Error(
        "Choose distinct editable inputs outside the study constants.",
      );
    seen.add(r.input);
    if (r.unit !== undefined && r.unit !== axis.unit)
      throw Error("Use the authored unit for " + axis.name + ".");
    if (
      ![
        r.low,
        r.high,
        r.high - r.low,
        scaleUnitValue(r.low, axis.scale),
        scaleUnitValue(r.high, axis.scale),
      ].every(Number.isFinite) ||
      r.low > 0 ||
      r.high < 0 ||
      r.low >= r.high
    )
      throw Error(
        "Use finite increasing deviations including zero for " +
          axis.name +
          ".",
      );
    return axis.scale;
  });
  let draws: ReturnType<typeof uncertaintyColumns> | undefined;
  const mode = target
    ? target.mode === "atLeast"
      ? "max"
      : "min"
    : objective.mode;
  const severity = (v: number) =>
    mode === "max" ? -v : mode === "min" ? v : Math.abs(v - objective.target!);
  const evaluations =
    designCount *
    conditions.length *
    (1 + cornerCount + samples * evaluationsPerDraw(ranges.length));
  const overrides = new Set([
    ...seen,
    ...conditions.flatMap((c) => Object.keys(c.inputs)),
  ]);
  function score(design: Page, label: string, paired: boolean) {
    const candidate = project(design);
    for (const id of overrides) {
      if (
        candidate.kinds[id] !== "quantity" ||
        candidate.statements.get(id)?.name !== p.statements.get(id)?.name ||
        !sameResponseUnits(
          responseQuantity(candidate, id),
          responseQuantity(p, id),
        )
      )
        throw Error(
          "Resolve the case and deviation inputs in compatible units for " +
            label +
            ".",
        );
    }
    const solve = createDesignSolver(
      design,
      {
        ...space,
        objective: {
          id: objective.output,
          mode,
          ...(mode === "target"
            ? { target: unit.toBase(objective.target!) }
            : {}),
        },
        objectives: undefined,
      },
      p,
    );
    const cases = conditions.map(({ caseIndex, name }) => ({
      caseIndex,
      name,
      ...counts(),
      limiting: 0,
    }));
    const drivers = ranges.map(({ input }) => ({
      input,
      flips: 0,
      rescued: 0,
      lost: 0,
      unresolved: 0,
    }));
    const tally = counts();
    let missedChecks = 0,
      incomplete = false;
    let maxViolation = 0;
    const models = conditions.map((c) => {
      const centers = ranges.map(({ input, low, high }, j) => {
        const center =
          c.inputs[input] ?? responseQuantity(candidate, input)!.value;
        if (
          ![low, high].every((x) =>
            Number.isFinite(center + scaleUnitValue(x, scales[j])),
          )
        )
          throw Error(
            "Reduce input deviations to stay within the worksheet numeric range.",
          );
        return center;
      });
      return { ...c, centers };
    });
    // A known failure in any case rules out the draw. Its worst objective
    // reading still requires a resolved value from every selected case.
    function evaluate(offsets?: number[], held?: number, record = false) {
      let pass: boolean | null = true;
      let limiting: number | null = null,
        value: number | null = null;
      let complete = true;
      for (const [k, c] of models.entries()) {
        const inputs = Object.assign(Object.create(null), c.inputs);
        if (offsets)
          ranges.forEach(({ input }, j) => {
            if (j !== held)
              inputs[input] =
                c.centers[j] + scaleUnitValue(offsets[j], scales[j]);
          });
        const result = solve(inputs, c.name);
        const v = result.value === null ? NaN : unit.fromBase(result.value);
        if (!paired) {
          for (const check of result.checks) {
            if (check.pass === null) incomplete = true;
            else if (!check.pass) {
              missedChecks++;
              if (check.margin !== null)
                maxViolation = Math.max(
                  maxViolation,
                  -check.margin /
                    Math.max(
                      Number.MIN_VALUE,
                      Math.abs(check.actual!),
                      Math.abs(check.bound!),
                    ),
                );
            }
          }
        }
        let status = result.pass;
        if (!Number.isFinite(v) || !Number.isFinite(severity(v))) {
          complete = false;
          if (held === undefined) incomplete = true;
          if (status !== false) status = null;
        } else {
          if (value === null || severity(v) > severity(value)) {
            value = v;
            limiting = k;
          }
          if (
            target &&
            (target.mode === "atLeast" ? v < target.value : v > target.value)
          )
            status = false;
        }
        if (status === false || pass === true) pass = status;
        if (record) count(cases[k], status);
      }
      if (!complete || limiting === null)
        return { pass, value: null, caseIndex: null };
      if (record) cases[limiting].limiting++;
      return { pass, value, caseIndex: cases[limiting].caseIndex };
    }
    function witness(
      point: ReturnType<typeof evaluate>,
      offsets: number[],
      prior?: Worst,
    ): Worst | undefined {
      const { pass, value, caseIndex } = point;
      if (
        value === null ||
        caseIndex === null ||
        (prior && severity(value) <= severity(prior.value))
      )
        return;
      return {
        caseIndex,
        name: cases.find((c) => c.caseIndex === caseIndex)!.name,
        value,
        pass,
        deviations: ranges.map(({ input }, j) => ({
          input,
          value: offsets[j],
        })),
      };
    }

    const baseline = evaluate();
    const readings: number[] = [];
    let worst: (Worst & { draw: number }) | undefined;
    draws ??= uncertaintyColumns(ranges, samples, seed);
    for (let i = 0; i < samples; i++) {
      const offsets = draws.map((values) => values[i]);
      const point = evaluate(offsets, undefined, true);
      const { pass, value } = point;
      count(tally, pass);
      if (value !== null) readings.push(value);
      const next = witness(point, offsets, worst);
      if (next) worst = { draw: i + 1, ...next };
      if (paired)
        drivers.forEach((d, j) => {
          const paired = (
            drivers.length === 1 ? baseline : evaluate(offsets, j)
          ).pass;
          if (paired === null || pass === null) d.unresolved++;
          else if (paired !== pass) {
            d.flips++;
            if (paired) d.rescued++;
            else d.lost++;
          }
        });
    }
    // Endpoints are deterministic stress tests. Do not mix them into draw
    // counts, percentiles, case statistics or paired measurement rankings.
    const corners = counts();
    let extreme: (Worst & { index: number }) | undefined;
    for (let i = 0; i < cornerCount; i++) {
      // First input varies fastest, starting with all deviations low.
      const offsets = ranges.map(({ low, high }, j) =>
        i & (1 << j) ? high : low,
      );
      const point = evaluate(offsets);
      count(corners, point.pass);
      const next = witness(point, offsets, extreme);
      if (next) extreme = { index: i + 1, ...next };
    }
    readings.sort((a, b) => a - b);
    return {
      missedChecks,
      maxViolation,
      incomplete,
      summary: {
        baseline,
        ...tally,
        resolved: readings.length,
        p05: quantile(readings, 0.05),
        p50: quantile(readings, 0.5),
        p95: quantile(readings, 0.95),
        cases,
        drivers: drivers.sort((a, b) => b.flips - a.flips),
        ...(worst ? { worst } : {}),
        ...(cornerCount
          ? { corners: { ...corners, ...(extreme ? { worst: extreme } : {}) } }
          : {}),
      },
    };
  }
  return {
    evaluate: score,
    objective,
    mode,
    severity,
    evaluations,
    perDesign: conditions.length * (1 + cornerCount + samples),
    checks: space.requirements.length,
    axes: axes.filter((a) => !space.constants?.includes(a.id)),
  };
}
