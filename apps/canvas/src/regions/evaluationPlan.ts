/** Analyses as plans over any model that can be evaluated.
 *
 * A plan asks for points and receives their gate results. It does not know whether
 * a worksheet answers at once or a separate process answers later, so both kinds of
 * model get the same analysis, not two versions of it. */
import { batched } from "./liveModels.ts";
import type { UnifiedEvalSummary } from "./unifiedSystem.ts";

export type EvaluationPoint = Readonly<{
  /** Input ID -> value. Absent inputs keep their present value. */
  inputs: Readonly<Record<string, number>>;
  /** Scenario ID -> input ID -> value, for corners that set their own. */
  cornerInputs?: Readonly<Record<string, Readonly<Record<string, number>>>>;
}>;

export type EvaluationPlan<T> = Generator<
  readonly EvaluationPoint[],
  T,
  readonly UnifiedEvalSummary[]
>;

export function runPlan<T>(
  plan: EvaluationPlan<T>,
  evaluate: (point: EvaluationPoint) => UnifiedEvalSummary,
): T {
  let step = plan.next();
  while (!step.done) {
    const points = step.value;
    step = plan.next(batched(() => points.map(evaluate)));
  }
  return step.value;
}

export async function runPlanAsync<T>(
  plan: EvaluationPlan<T>,
  evaluate: (
    points: readonly EvaluationPoint[],
  ) => Promise<readonly UnifiedEvalSummary[]>,
): Promise<T> {
  let step = plan.next();
  while (!step.done) step = plan.next(await evaluate(step.value));
  return step.value;
}
