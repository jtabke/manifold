import { adaptiveCapacity, type AdaptivePreview } from "./adaptiveDesign.ts";
import type { DesignStress } from "./designStress.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";

export function adaptiveBudgets({ space, stress }: EngineeringProblem) {
  return {
    adaptiveMaximum: adaptiveCapacity(space),
    ...(stress ? { stressMaximum: adaptiveCapacity(space, stress) } : {}),
  };
}

export type AdaptiveQuery = Omit<AdaptivePreview, "stress"> & {
  stress?: true | DesignStress;
};

/** Resolve the saved-plan shorthand before the domain validates the full preview. */
export function adaptiveQuery(
  query: AdaptiveQuery,
  saved?: DesignStress,
): AdaptivePreview {
  if (!query || typeof query !== "object" || Array.isArray(query))
    throw Error("Provide adaptive preview settings.");
  const { stress, ...preview } = query;
  if (stress === true) {
    if (!saved)
      throw Error(
        "Save stress settings on the problem or provide an explicit stress plan.",
      );
    return { ...preview, stress: saved };
  }
  if (stress === undefined) return preview;
  if (!stress || typeof stress !== "object" || Array.isArray(stress))
    throw Error("Use stress:true for a saved stress plan or supply the plan.");
  return { ...preview, stress };
}
