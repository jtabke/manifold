import { scenarioReading } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import {
  canVaryInput,
  previewValues,
  proposeValue,
  variationRange,
} from "./exploration.ts";
import { jointStudy, goalResidual, goalMet } from "./jointStudy.ts";
import { jointSearch } from "./jointSearch.ts";
import { validBounds } from "./plotView.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import type { TargetSolution, TargetRange } from "./trialTarget.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
} from "./worksheetProjection.ts";

export type JointRequest = {
  study?: { plot: string; cases: number[] };
  goals: {
    output: string;
    target: number;
    unit?: string;
    tolerance?: number;
    mode?: "target" | "atLeast" | "atMost";
  }[];
  inputs: { input: string; low: number; high: number; unit?: string }[];
};
export type JointSolution = {
  cases?: {
    caseIndex: number;
    name: string;
    pass: boolean;
    results: { output: string; achieved: number | null; met: boolean }[];
    checks: TargetSolution["checks"];
    error?: string;
  }[];
  matched: boolean;
  values: { input: string; value: number; text: string }[];
  results: { output: string; achieved: number; met: boolean }[];
  checks: TargetSolution["checks"];
};
export type JointResult = {
  study?: JointRequest["study"];
  goals: (Required<JointRequest["goals"][number]> & {
    label: string;
    current: number;
  })[];
  inputs: (Required<JointRequest["inputs"][number]> & {
    label: string;
    current: number;
  })[];
  solutions: JointSolution[];
  evaluations: number;
};

/** Include inputs of both sides of each saved inequality. The worksheet
 * projection resolves their source IDs, even across tabs and folded models. */
export function jointTargetInputs(
  page: Page,
  outputs: readonly string[],
  studyPlot?: string,
): TargetRange[] {
  const p = project(page);
  const space =
    studyPlot === undefined
      ? undefined
      : page.plots.find((plot) => plot.id === studyPlot)?.study?.space;
  if (studyPlot !== undefined && !space)
    throw Error("Choose a saved Design Space plot.");
  const upstream = new Set(
    [
      ...outputs.filter(
        (id) => p.kinds[id] === "equation" && responseQuantity(p, id),
      ),
      ...(space?.requirements ?? []),
    ].flatMap((id) => ancestors(p, id)),
  );
  const constants = new Set(space?.constants);
  return page.regions.flatMap(({ id: input }) => {
    if (
      !upstream.has(input) ||
      constants.has(input) ||
      !canVaryInput(page, p, input)
    )
      return [];
    const { low, high } = variationRange(
      p.statements.get(input)!,
      responseQuantity(p, input)!,
    );
    return [{ input, low, high }];
  });
}

// Keep an unchanged offset or scaled value exactly as authored. A conversion
// to display units and back may otherwise perturb its last bit.
function baseValue(
  unit: ReturnType<typeof worksheetInputUnit>,
  base: number,
  value: number,
) {
  return value === unit.fromBase(base) ? base : unit.toBase(value);
}

export function jointPoints(
  page: Page,
  solution: Pick<JointSolution, "values">,
) {
  const p = project(page);
  return solution.values.map(({ input, value }) => {
    const q = responseQuantity(p, input);
    if (!q || !canVaryInput(page, p, input))
      throw Error("Choose editable joint inputs.");
    const unit = worksheetInputUnit(p.statements.get(input), q);
    return { input, value: baseValue(unit, q.value, value) };
  });
}

/** Resolve eligible drivers once so every group in a sensitivity request
 * can be validated before running any of its numerical searches. */
export function jointInputValidator(page: Page, request: JointRequest) {
  const p = project(page);
  const rows = new Map(page.regions.map((r) => [r.id, r]));
  const upstream = new Set(
    jointTargetInputs(
      page,
      request.goals.map((goal) => goal?.output),
      request.study?.plot,
    ).map((axis) => axis.input),
  );
  return (inputs: JointRequest["inputs"]) => {
    const seen = new Set<string>();
    return inputs.map((axis) => {
      const input = axis?.input;
      const q = responseQuantity(p, input);
      if (!q || !upstream.has(input))
        throw Error("Choose editable inputs upstream of a target.");
      if (seen.has(input)) throw Error("Choose distinct joint inputs.");
      seen.add(input);
      const statement = p.statements.get(input)!;
      const unit = worksheetInputUnit(statement, q);
      if (axis.unit !== undefined && axis.unit !== unit.label)
        throw Error("Use each input's authored unit.");
      const { low, high } = axis;
      if (
        !validBounds(low, high) ||
        !validBounds(unit.toBase(low), unit.toBase(high))
      )
        throw Error("Set finite increasing bounds for each unlocked input.");
      const current = unit.fromBase(q.value);
      if (!Number.isFinite(current))
        throw Error("The current input is outside its display range.");
      const position = (current - low) / (high - low);
      const display = (v: number) =>
        v === position
          ? current
          : v === 0
            ? low
            : v === 1
              ? high
              : low + v * (high - low);
      return {
        info: {
          input,
          low,
          high,
          unit: unit.label,
          current,
          label: rows.get(input)?.label || statement.name,
        },
        position,
        display,
        unit,
        q,
        name: statement.name,
      };
    });
  };
}

/** Search in the displayed units of the trial. Only the requested inputs
 * vary. The original page and every held assignment stay unchanged. */
export function jointTarget(page: Page, request: JointRequest): JointResult {
  if (!Array.isArray(request?.goals) || !request.goals.length)
    throw Error("Choose at least one joint target.");
  if (!Array.isArray(request.inputs) || !request.inputs.length)
    throw Error("Choose at least one unlocked input.");
  const p = project(page);
  const rows = new Map(page.regions.map((r) => [r.id, r]));
  const outputs = new Set<string>();
  const goals = request.goals.map((goal) => {
    const output = goal?.output;
    const row = rows.get(output),
      q = responseQuantity(p, output),
      statement = p.statements.get(output);
    if (!row || !q || !statement || p.kinds[output] !== "equation")
      throw Error("Choose a resolved worksheet equation for each target.");
    if (outputs.has(output))
      throw Error("Choose distinct joint target outputs.");
    outputs.add(output);
    const unit =
      preferredWorksheetUnit(q, row.displayUnit) ??
      worksheetInputUnit(undefined, q);
    if (goal.unit !== undefined && goal.unit !== unit.label)
      throw Error("Use the target's displayed unit.");
    const current = unit.fromBase(q.value);
    const { target } = goal;
    if (!Number.isFinite(target) || !Number.isFinite(unit.toBase(target)))
      throw Error("Choose a finite target within the output's numeric range.");
    const mode = goal.mode === undefined ? "target" : goal.mode;
    if (mode !== "target" && mode !== "atLeast" && mode !== "atMost")
      throw Error("Use target, atLeast or atMost for each goal.");
    if (mode !== "target" && goal.tolerance !== undefined)
      throw Error("Set a tolerance only on an exact target.");
    const tolerance =
      mode !== "target"
        ? 0
        : goal.tolerance === undefined
          ? Math.max(
              Number.MIN_VALUE,
              (Math.max(Math.abs(current), Math.abs(target)) || 1) * 1e-6,
            )
          : goal.tolerance;
    if (mode === "target" && (!Number.isFinite(tolerance) || tolerance <= 0))
      throw Error("Use a positive finite target tolerance.");
    return {
      info: {
        output,
        mode,
        target,
        tolerance,
        current,
        label:
          row.label || (statement.anonymous ? p.texts[output] : statement.name),
        unit: unit.label,
      },
      unit,
      q,
      name: statement.name,
    };
  });
  const study =
    request.study === undefined
      ? undefined
      : jointStudy(page, request.study, goals);
  const inputs = jointInputValidator(page, request)(request.inputs);
  const solve = study
    ? undefined
    : worksheetProjection.studySolver(page, [...outputs]);
  const { candidates, evaluations } = jointSearch(
    inputs.map((a) => a.position),
    (x) => {
      if (study)
        return study.evaluate(
          Object.fromEntries(
            inputs.map(({ info, q, unit, display }, i) => [
              info.input,
              baseValue(unit, q.value, display(x[i])),
            ]),
          ),
        );
      const overrides = Object.fromEntries(
        inputs.map(({ name, q, unit, display }, i) => [
          name,
          { ...q, value: baseValue(unit, q.value, display(x[i])) },
        ]),
      );
      const solved = solve!(overrides);
      const residual: number[] = [];
      for (const { q, unit, info, name } of goals) {
        const actual = solved.values.get(name);
        if (
          !actual ||
          solved.errors.has(info.output) ||
          !sameResponseUnits(actual, q)
        )
          return;
        const r = goalResidual(info, unit.fromBase(actual.value));
        if (!Number.isFinite(r)) return;
        residual.push(r);
      }
      return residual;
    },
    study ?? {
      bands: goals.map(({ info }) => (info.mode === "target" ? 1 : 0)),
    },
  );
  const checks = page.regions.filter((r) => p.kinds[r.id] === "constraint");
  // Verify the ordinary combined assignment, including legacy literal rounding.
  // Never classify from the continuous numerical model alone.
  function verify(shown: number[]): JointSolution | undefined {
    const trial = previewValues(
      page,
      inputs.map(({ info, unit, q }, i) => ({
        input: info.input,
        value: baseValue(unit, q.value, shown[i]),
      })),
    );
    const result = project(trial);
    const values: JointSolution["values"] = [];
    for (const [
      i,
      {
        info: { input, low, high },
        q,
        unit,
      },
    ] of inputs.entries()) {
      const actual = responseQuantity(result, input);
      if (!actual || !sameResponseUnits(actual, q)) return;
      const value =
        baseValue(unit, q.value, shown[i]) === actual.value
          ? shown[i]
          : unit.fromBase(actual.value);
      const text = result.texts[input];
      if (
        !Number.isFinite(value) ||
        value < low ||
        value > high ||
        proposeValue(page, input, baseValue(unit, q.value, value)).text !== text
      )
        return;
      values.push({ input, value, text });
    }
    const results: JointSolution["results"] = [];
    for (const { info, unit, q } of goals) {
      const { output } = info;
      const actual = responseQuantity(result, output);
      if (!actual || !sameResponseUnits(actual, q)) return;
      const achieved = unit.fromBase(actual.value);
      if (!Number.isFinite(achieved)) return;
      results.push({
        output,
        achieved,
        met: goalMet(info, achieved),
      });
    }
    const cases = study?.verify(trial);
    if (study && !cases) return;
    const read = scenarioReading(trial);
    return {
      values,
      results,
      ...(cases ? { cases } : {}),
      matched: cases ? cases.every((c) => c.pass) : results.every((r) => r.met),
      checks: checks.map(({ id }) => {
        const { pass, margin, error } = read(id);
        return { id, label: result.texts[id], pass, margin, error };
      }),
    };
  }
  const solutions: JointSolution[] = [];
  const verified = new Set<string>();
  for (const x of candidates) {
    const raw = inputs.map((a, i) => a.display(x[i]));
    // Remove numerical noise around simple values, retaining all digits if
    // rounding changes whether a requested target is met.
    const short = raw.map((v, i) => {
      const { low, high, current } = inputs[i].info;
      const noise = (high - low) * 1e-12;
      if (current >= low && current <= high && Math.abs(v - current) <= noise)
        return current;
      if (low <= 0 && high >= 0 && Math.abs(v) <= noise) return 0;
      const n = Number(v.toPrecision(12));
      return n >= low && n <= high && Math.abs(n - v) <= noise ? n : v;
    });
    // Many starts converge to the same point. Replay identical matches once.
    const key = JSON.stringify(short);
    if (verified.has(key)) continue;
    let candidate = verify(short);
    if (candidate?.matched) verified.add(key);
    if (!candidate?.matched && raw.some((v, i) => v !== short[i]))
      candidate = verify(raw) ?? candidate;
    if (candidate) solutions.push(candidate);
  }
  const misses = (s: JointSolution) =>
    s.cases
      ? (study!.scores.get(s.cases) ?? Infinity)
      : s.results.reduce(
          (sum, r, i) => sum + goalResidual(goals[i].info, r.achieved) ** 2,
          0,
        );
  const failures = (s: JointSolution) =>
    s.checks.filter((c) => c.pass !== true).length;
  const movement = (s: JointSolution) =>
    s.values.reduce((sum, v, i) => {
      const { current, low, high } = inputs[i].info;
      return sum + ((v.value - current) / (high - low)) ** 2;
    }, 0);
  solutions.sort(
    (a, b) =>
      Number(b.matched) - Number(a.matched) ||
      (a.matched ? failures(a) - failures(b) : misses(a) - misses(b)) ||
      movement(a) - movement(b),
  );
  // One-sided targets commonly converge near the same edge from different
  // starts. Keep the preferred verified option for that neighborhood while
  // preserving the finer distinction between adjacent exact roots.
  const proximity = goals.some((g) => g.info.mode !== "target") ? 1e-4 : 1e-7;
  const distinct: JointSolution[] = [];
  for (const s of solutions) {
    if (!s.matched && distinct.length) break;
    if (
      !distinct.some((d) =>
        d.values.every(
          (v, i) =>
            Math.abs(v.value - s.values[i].value) <=
            (inputs[i].info.high - inputs[i].info.low) * proximity,
        ),
      )
    )
      distinct.push(s);
  }
  return {
    goals: goals.map((g) => g.info),
    inputs: inputs.map((a) => a.info),
    solutions: distinct,
    ...(request.study
      ? { study: { plot: request.study.plot, cases: [...request.study.cases] } }
      : {}),
    evaluations: study?.evaluations ?? evaluations,
  };
}
