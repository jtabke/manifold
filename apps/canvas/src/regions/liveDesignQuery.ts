import { adaptiveBudgets } from "./adaptiveQuery.ts";
import {
  liveDesignSource,
  type LiveSourceOptions,
} from "./liveDesignSource.ts";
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
  return { savedProblem, ...previewLive(page, problem, live) };
}

export function inspectLiveSource(
  page: Page,
  source: string,
  sourceOptions: LiveSourceOptions | undefined,
  live: true | LiveRequest,
) {
  const problem = liveDesignSource(page, source, sourceOptions);
  // The source ID identifies a worksheet object, never a saved problem.
  const { id, ...inferredProblem } = problem;
  return {
    source: id,
    inferredProblem,
    ...adaptiveBudgets(problem),
    ...previewLive(page, problem, live),
  };
}

function previewLive(
  page: Page,
  problem: EngineeringProblem,
  live: true | LiveRequest,
) {
  if (live === true) return { liveRequest: initialLiveRequest(page, problem) };
  systemSpace(page, problem, false);
  return { live: solveLiveDesign(page, problem, live) };
}
