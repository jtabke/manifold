import type { Page } from "./document.ts";
import { canVaryInput, previewValues } from "./exploration.ts";
import { goalCurve, solveGoal } from "./goalSeek.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { project } from "./worksheetProjection.ts";

export type PullDomain = {
  input: string;
  output: string;
  low: number;
  high: number;
};

/** Pull one response along its driver, staying near the current branch.
 * Coordinates are base quantities. A trial must reproduce the assignment, even
 * when legacy literals are less precise than the goal solver's own text. */
export function pullOutcome(
  page: Page,
  { input, output, low, high }: PullDomain,
  target: number,
  near: number,
) {
  const p = project(page);
  if (!canVaryInput(page, p, input))
    throw Error("Choose an editable worksheet input for the trial.");
  const domain = { input, output, low, high };
  const { solutions } = solveGoal(page, domain, target, near);
  const x = responseQuantity(p, input)!;
  const y = responseQuantity(p, output)!;
  function replay(value: number) {
    const result = project(previewValues(page, [{ input, value }]));
    const driver = responseQuantity(result, input);
    const actual = responseQuantity(result, output);
    if (
      !driver ||
      !actual ||
      !sameResponseUnits(x, driver) ||
      !sameResponseUnits(y, actual) ||
      driver.value < low ||
      driver.value > high ||
      !Number.isFinite(actual.value)
    )
      return;
    return { value: driver.value, achieved: actual.value };
  }
  for (const solution of solutions) {
    const trial = replay(solution.x);
    if (trial && trial.value === solution.x && trial.achieved === solution.y)
      return { ...trial, matched: true };
  }

  // Include the current assignment so e.g. a flat response doesn't move
  // the input gratuitously. Never interpolate through a gap or a jump.
  const { samples, currentX, currentY } = goalCurve(page, domain);
  const choices = [
    ...solutions,
    ...samples,
    ...(currentX >= low && currentX <= high
      ? [{ x: currentX, y: currentY }]
      : []),
  ].filter((s): s is { x: number; y: number } => s.y !== null);
  choices.sort(
    (a, b) =>
      Math.abs(a.y - target) - Math.abs(b.y - target) ||
      Math.abs(a.x - near) - Math.abs(b.x - near),
  );
  for (const sample of choices) {
    const trial = replay(sample.x);
    if (trial) return { ...trial, matched: false };
  }
}
