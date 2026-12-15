import {
  validateDesignSpace,
  validateProblemDefinition,
} from "./designSpaceInputs.ts";
import type { Page } from "./document.ts";

// The existing trade, solve and robustness requests call the source ID "plot".
// A named problem supplies the same cases and checks without a canvas plot.
export function studySpace(page: Page, id?: string) {
  if (!id) return;
  return (
    page.problems?.find((problem) => problem.id === id)?.space ??
    page.plots.find((plot) => plot.id === id)?.study?.space
  );
}

// Case-based tools evaluate their own bounded sample set, independent of
// the grid a user might choose later in the explorer.
export function validatedStudySpace(page: Page, id: string) {
  const space = studySpace(page, id);
  if (!space)
    throw Error("Choose a saved engineering problem or Design Space plot.");
  if (page.problems?.some((problem) => problem.id === id))
    validateProblemDefinition(page, space);
  else validateDesignSpace(page, space);
  return space;
}

// Send only the requested problem or plot to an analysis worker. Exclude
// investigation notes and saved comparisons from this evaluation snapshot.
export function studyContext(
  page: Page,
  id?: string,
): Pick<Page, "plots" | "problems"> {
  if (!id) return { plots: [] };
  const problem = page.problems?.find((p) => p.id === id);
  if (problem) {
    const { name, space } = problem;
    return { plots: [], problems: [{ id, name, space }] };
  }
  const plot = page.plots.find((p) => p.id === id);
  return {
    plots: plot ? [{ ...plot, study: { space: plot.study?.space } }] : [],
  };
}
