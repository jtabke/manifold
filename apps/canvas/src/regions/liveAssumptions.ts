import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { designProblem } from "./designExplorer.ts";
import { likelyConstant } from "./surfaceStudy.ts";

// These are review candidates, never silently added to the solver. Cases,
// explicit constants and system-managed variables retain their original role.
export function liveAssumptions(page: Page, problem: EngineeringProblem) {
  const definition = designProblem(page, problem.space);
  const system = new Set(problem.system?.variables.map((v) => v.input));
  return definition.assumptions
    .filter(
      (a) =>
        !a.constant && !a.cases.length && !a.uncertainty && !system.has(a.id),
    )
    .map((a) => {
      const radius = 0.1 * (Math.abs(a.value - a.offset) || a.scale);
      return {
        id: a.id,
        name: a.name,
        value: a.value,
        unit: a.unit,
        scale: a.scale,
        offset: a.offset,
        low: a.value - radius,
        high: a.value + radius,
        likelyConstant: likelyConstant(a.name),
        goals: definition.goals
          .filter((g) => g.inputs.includes(a.id))
          .map((g) => g.id),
        checks: definition.requirements
          .filter((c) => c.inputs.includes(a.id))
          .map((c) => c.id),
      };
    })
    .sort((a, b) => Number(a.likelyConstant) - Number(b.likelyConstant));
}
