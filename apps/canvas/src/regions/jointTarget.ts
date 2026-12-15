import { scenarioReading } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { canVaryInput, previewValues, proposeValue } from "./exploration.ts";
import { jointSearch } from "./jointSearch.ts";
import { validBounds } from "./plotView.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import type { TargetSolution } from "./trialTarget.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
} from "./worksheetProjection.ts";

export type JointRequest = {
  goals: {
    output: string;
    target: number;
    unit?: string;
    tolerance?: number;
  }[];
  inputs: { input: string; low: number; high: number; unit?: string }[];
};
export type JointSolution = {
  matched: boolean;
  values: { input: string; value: number; text: string }[];
  results: { output: string; achieved: number; met: boolean }[];
  checks: TargetSolution["checks"];
};
export type JointResult = {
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

/** Search in the displayed units of the trial. Only the requested inputs
 * vary. The original page and every held assignment stay unchanged. */
export function jointTarget(page: Page, request: JointRequest): JointResult {
  if (!Array.isArray(request?.goals) || !request.goals.length)
    throw Error("Choose at least one joint target.");
  if (!Array.isArray(request.inputs) || !request.inputs.length)
    throw Error("Choose at least one unlocked input.");
  const p = project(page);
  const rows = new Map(page.regions.map((r) => [r.id, r]));
  const outputs = new Set<string>(),
    upstream = new Set<string>();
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
    for (const id of ancestors(p, output)) upstream.add(id);
    const unit =
      preferredWorksheetUnit(q, row.displayUnit) ??
      worksheetInputUnit(undefined, q);
    if (goal.unit !== undefined && goal.unit !== unit.label)
      throw Error("Use the target's displayed unit.");
    const current = unit.fromBase(q.value);
    const { target } = goal;
    if (!Number.isFinite(target) || !Number.isFinite(unit.toBase(target)))
      throw Error("Choose a finite target within the output's numeric range.");
    const tolerance =
      goal.tolerance === undefined
        ? Math.max(
            Number.MIN_VALUE,
            (Math.max(Math.abs(current), Math.abs(target)) || 1) * 1e-6,
          )
        : goal.tolerance;
    if (!Number.isFinite(tolerance) || tolerance <= 0)
      throw Error("Use a positive finite target tolerance.");
    return {
      info: {
        output,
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
  const seen = new Set<string>();
  const inputs = request.inputs.map((axis) => {
    const input = axis?.input;
    const q = responseQuantity(p, input);
    if (!q || !upstream.has(input) || !canVaryInput(page, p, input))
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
  const solve = worksheetProjection.studySolver(page, [...outputs]);
  const { candidates, evaluations } = jointSearch(
    inputs.map((a) => a.position),
    (x) => {
      const overrides = Object.fromEntries(
        inputs.map(({ name, q, unit, display }, i) => [
          name,
          { ...q, value: baseValue(unit, q.value, display(x[i])) },
        ]),
      );
      const solved = solve(overrides);
      const residual: number[] = [];
      for (const { q, unit, info, name } of goals) {
        const actual = solved.values.get(name);
        if (
          !actual ||
          solved.errors.has(info.output) ||
          !sameResponseUnits(actual, q)
        )
          return;
        const r = (unit.fromBase(actual.value) - info.target) / info.tolerance;
        if (!Number.isFinite(r)) return;
        residual.push(r);
      }
      return residual;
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
    for (const {
      info: { output, target, tolerance },
      unit,
      q,
    } of goals) {
      const actual = responseQuantity(result, output);
      if (!actual || !sameResponseUnits(actual, q)) return;
      const achieved = unit.fromBase(actual.value);
      if (!Number.isFinite(achieved)) return;
      results.push({
        output,
        achieved,
        met: Math.abs(achieved - target) <= tolerance,
      });
    }
    const read = scenarioReading(trial);
    return {
      values,
      results,
      matched: results.every((r) => r.met),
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
    s.results.reduce(
      (sum, r, i) =>
        sum +
        ((r.achieved - goals[i].info.target) / goals[i].info.tolerance) ** 2,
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
  const distinct: JointSolution[] = [];
  for (const s of solutions) {
    if (!s.matched && distinct.length) break;
    if (
      !distinct.some((d) =>
        d.values.every(
          (v, i) =>
            Math.abs(v.value - s.values[i].value) <=
            (inputs[i].info.high - inputs[i].info.low) * 1e-7,
        ),
      )
    )
      distinct.push(s);
  }
  return {
    goals: goals.map((g) => g.info),
    inputs: inputs.map((a) => a.info),
    solutions: distinct,
    evaluations,
  };
}
