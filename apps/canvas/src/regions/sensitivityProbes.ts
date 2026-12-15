import type { Page } from "./document.ts";
import { previewValues } from "./exploration.ts";
import { goalMet, jointStudy } from "./jointStudy.ts";
import {
  jointPoints,
  type JointResult,
  type JointSolution,
} from "./jointTarget.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";

type Goal = JointResult["goals"][number];
type Cases = NonNullable<JointSolution["cases"]>;
export type SensitivityProbe = {
  value: number;
  results: (Cases[number]["results"][number] & {
    caseIndex?: number;
    name?: string;
  })[];
  error?: string;
};

// Compare adverse deviation in each goal's display unit. Unresolved readings
// must never be hidden by a good reading in a different case.
export function limitingCase(goal: Goal, cases: Cases, index: number) {
  const deficit = (v: number | null) =>
    v === null
      ? Infinity
      : goal.mode === "atLeast"
        ? goal.target - v
        : goal.mode === "atMost"
          ? v - goal.target
          : Math.abs(v - goal.target);
  return cases.reduce((a, b) =>
    deficit(b.results[index].achieved) > deficit(a.results[index].achieved)
      ? b
      : a,
  );
}

/** Isolate local response from the effect of redesigning the other inputs.
 * Replay the exact assignments of option one at each new input value. */
export function sensitivityProbes(
  page: Page,
  baseline: JointResult,
  axis: JointResult["inputs"][number],
): SensitivityProbe[] {
  const best = baseline.solutions[0];
  if (!best) return [];
  const { input, current, low, high } = axis;
  const p = project(page);
  const unit = worksheetInputUnit(
    p.statements.get(input),
    responseQuantity(p, input)!,
  );
  const held = jointPoints(page, best);
  const goals = baseline.goals.map((info) => {
    const q = responseQuantity(p, info.output)!;
    const preference = page.regions.find(
      (r) => r.id === info.output,
    )?.displayUnit;
    return {
      info,
      q,
      unit:
        preferredWorksheetUnit(q, preference) ??
        worksheetInputUnit(undefined, q),
    };
  });
  const study = baseline.study && jointStudy(page, baseline.study, goals);
  const delta = (high - low) * 0.05;
  const samples = [
    ...new Set(
      [current - delta, current + delta].map((x) =>
        Math.min(high, Math.max(low, x)),
      ),
    ),
  ];
  return samples
    .filter((v) => v !== current)
    .map((value) => {
      try {
        const trial = previewValues(page, [
          ...held,
          { input, value: unit.toBase(value) },
        ]);
        const projected = project(trial);
        const actual = responseQuantity(projected, input);
        if (!actual) throw Error("The input did not resolve.");
        value = unit.fromBase(actual.value);
        const cases = study?.verify(trial);
        if (study && !cases)
          throw Error("Could not check this point within the study budget.");
        const results = goals.map(({ info, unit, q }, i) => {
          const { output } = info;
          if (cases) {
            const c = limitingCase(info, cases, i);
            return { ...c.results[i], caseIndex: c.caseIndex, name: c.name };
          }
          const reading = responseQuantity(projected, output);
          const v =
            reading && sameResponseUnits(q, reading)
              ? unit.fromBase(reading.value)
              : NaN;
          return {
            output,
            achieved: Number.isFinite(v) ? v : null,
            met: Number.isFinite(v) && goalMet(info, v),
          };
        });
        return { value, results };
      } catch (e) {
        return { value, results: [], error: (e as Error).message };
      }
    });
}
