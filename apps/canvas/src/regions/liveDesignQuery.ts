import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { solveLiveDesign, type LiveRequest } from "./liveDesign.ts";
import { initialLiveRequest } from "./liveDesignInitial.ts";
import { systemSpace } from "./systemGraph.ts";

/** Shared read-only interface for the headless and canvas agents. */
export function inspectLiveDesign(
  page: Page,
  problem: EngineeringProblem,
  live: true | LiveRequest,
) {
  const savedProblem = { id: problem.id, name: problem.name };
  if (live === true)
    return { savedProblem, liveRequest: initialLiveRequest(page, problem) };
  systemSpace(page, problem, false);
  return { savedProblem, live: solveLiveDesign(page, problem, live) };
}
