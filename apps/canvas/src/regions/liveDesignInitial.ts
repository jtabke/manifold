import { adaptiveCapacity } from "./adaptiveSampling.ts";
import {
  designSpaceOptions,
  validateProblemDefinition,
} from "./designSpaceInputs.ts";
import { validateDesignStress } from "./designStress.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import type { LiveRequest } from "./liveDesign.ts";
import { systemSpace } from "./systemGraph.ts";

/** Start from the current worksheet. Clamping seeds the trial only. */
export function initialLiveRequest(
  page: Page,
  problem: EngineeringProblem,
): LiveRequest {
  const space = systemSpace(page, problem, false);
  validateProblemDefinition(page, space);
  if (problem.stress) validateDesignStress(page, space, problem.stress);
  const values = new Map(
    designSpaceOptions(page).inputs.map((a) => [a.id, a.value]),
  );
  const limits = problem.limits ?? {};
  const objective =
    [space.objective, ...(space.objectives ?? [])].find((g) =>
      Object.hasOwn(limits, g.id),
    ) ?? space.objective;
  return {
    inputs: Object.fromEntries(
      space.variables.map(({ id, low, high }) => [
        id,
        Math.max(low, Math.min(high, values.get(id)!)),
      ]),
    ),
    free: [],
    objective: objective.id,
    limits: { ...limits },
    stress: !!problem.stress,
    budget: Math.min(64, adaptiveCapacity(space, problem.stress)),
  };
}
