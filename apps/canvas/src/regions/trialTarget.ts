import { scenarioReading } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { canVaryInput, previewValues, variationRange } from "./exploration.ts";
import { goalCurve, solveGoal } from "./goalSeek.ts";
import { validBounds } from "./plotView.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { ancestors, project } from "./worksheetProjection.ts";

export type TargetRange = { input: string; low: number; high: number };
export type TargetSolution = {
  value: number;
  achieved: number;
  text: string;
  checks: {
    id: string;
    label: string;
    pass?: boolean;
    margin?: string;
    error?: string;
  }[];
};
export type TargetDriver = TargetRange & {
  label: string;
  unit: string;
  current: number;
  samples: { x: number; y: number | null }[];
  solutions: TargetSolution[];
  error?: string;
};

/** Discover editable inputs in worksheet order, independently of any saved plot. */
export function trialTargetInputs(page: Page, output: string): TargetRange[] {
  const p = project(page);
  if (p.kinds[output] !== "equation" || !responseQuantity(p, output)) return [];
  const upstream = new Set(ancestors(p, output));
  return page.regions.flatMap(({ id: input }) => {
    if (!upstream.has(input) || !canVaryInput(page, p, input)) return [];
    const { low, high } = variationRange(
      p.statements.get(input)!,
      responseQuantity(p, input)!,
    );
    return [{ input, low, high }];
  });
}

/** Invert one input at a time around the full trial. All output coordinates
 * use the chart's display unit. Input coordinates use worksheet base units,
 * so a solution can be handed directly to the normal trial operation. */
export function trialTarget(
  page: Page,
  output: string,
  target?: number,
  ranges?: readonly TargetRange[],
) {
  const p = project(page);
  const { unit, q, source } = trialTargetUnit(page, output);
  const current = unit.fromBase(q.value);
  const desired = target === undefined ? current : target;
  if (!Number.isFinite(desired))
    throw Error("Use a finite target in the output's displayed unit.");
  const base = desired === current ? q.value : unit.toBase(desired);
  if (!Number.isFinite(base))
    throw Error("The target is outside the numeric range of the output.");
  const defaults = trialTargetInputs(page, output);
  const inputs = new Set(defaults.map((d) => d.input));
  if (ranges !== undefined) {
    if (!Array.isArray(ranges) || !ranges.length)
      throw Error("Choose at least one target input.");
    const seen = new Set<string>();
    for (const range of ranges) {
      if (!range || !inputs.has(range.input))
        throw Error("Choose editable upstream inputs for this output.");
      if (seen.has(range.input)) throw Error("Choose distinct target inputs.");
      if (!validBounds(range.low, range.high))
        throw Error("Set finite increasing bounds for each target input.");
      seen.add(range.input);
    }
  }
  const checks = page.regions.filter((r) => p.kinds[r.id] === "constraint");
  const requested = ranges ?? defaults;
  const drivers = requested.map(({ input, low, high }): TargetDriver => {
    const statement = p.statements.get(input)!;
    const quantity = responseQuantity(p, input)!;
    const driver: TargetDriver = {
      input,
      low,
      high,
      label: page.regions.find((r) => r.id === input)?.label || statement.name,
      unit: worksheetInputUnit(statement, quantity).label,
      current: quantity.value,
      samples: [],
      solutions: [],
    };
    const domain = { input, output, low, high };
    if (!validBounds(low, high)) {
      driver.error = "Choose a smaller search range in this input's unit.";
      return driver;
    }
    const curve = goalCurve(page, domain);
    driver.samples = curve.samples.map(({ x, y }) => {
      const value = y === null ? NaN : unit.fromBase(y);
      return { x, y: Number.isFinite(value) ? value : null };
    });
    for (const solution of solveGoal(page, domain, base).solutions) {
      // Goal seek can preserve an unusually precise literal. Reproduce the
      // regular trial assignment before offering it, including legacy formats.
      const preview = previewValues(page, [{ input, value: solution.x }]);
      const result = project(preview);
      const actual = responseQuantity(result, output);
      const assigned = responseQuantity(result, input);
      if (
        !actual ||
        !sameResponseUnits(q, actual) ||
        actual.value !== solution.y ||
        !sameResponseUnits(quantity, assigned) ||
        assigned?.value !== solution.x ||
        !Number.isFinite(unit.fromBase(actual.value))
      ) {
        driver.error =
          "A solution could not be reproduced at worksheet precision.";
        continue;
      }
      const read = scenarioReading(preview);
      driver.solutions.push({
        value: solution.x,
        achieved: unit.fromBase(actual.value),
        text: result.texts[input],
        checks: checks.map(({ id }) => {
          const { pass, margin, error } = read(id);
          return { id, label: result.texts[id], pass, margin, error };
        }),
      });
    }
    return driver;
  });
  const statement = p.statements.get(output)!;
  return {
    output,
    label:
      source.label || (statement.anonymous ? p.texts[output] : statement.name),
    unit: unit.label,
    current,
    target: desired,
    drivers,
  };
}

export function trialTargetUnit(page: Page, output: string) {
  const p = project(page);
  const source = page.regions.find((r) => r.id === output);
  const q = responseQuantity(p, output);
  if (!source || p.kinds[output] !== "equation" || !q)
    throw Error("Choose a resolved worksheet equation to target.");
  const unit =
    preferredWorksheetUnit(q, source.displayUnit) ??
    worksheetInputUnit(undefined, q);
  return { unit, q, source };
}
