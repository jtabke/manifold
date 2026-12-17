import { branchContext, branchFamily } from "./liveBranches.ts";
import { branchReplay } from "./branchComparison.ts";
import { branchInputs } from "./branchAssumptions.ts";
import { discoveryStatus } from "./savedDiscovery.ts";
import { liveAssumptions } from "./liveAssumptions.ts";
import { solveAndDiscoverLive } from "./liveDiscovery.ts";
import { relatedLiveStudies, sameDesignRequest } from "./relatedLiveStudies.ts";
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
  discovery?: unknown,
) {
  const savedProblem = { id: problem.id, name: problem.name };
  const preview = previewLive(page, problem, live, discovery);
  const request =
    "liveRequest" in preview && preview.liveRequest
      ? preview.liveRequest
      : (live as LiveRequest);
  const point = preview.live?.point;
  const i = [
    problem.space.objective,
    ...(problem.space.objectives ?? []),
  ].findIndex((g) => g.id === request.objective);
  return {
    savedProblem,
    ...preview,
    exploration: {
      ...branchContext(
        page,
        problem,
        request,
        point?.inputs,
        point?.worstCases[i],
      ),
      ...((live === true || discovery === true) && {
        overrides: branchInputs(page, problem).flatMap((a) =>
          a.cases.length || a.release
            ? [
                {
                  id: a.id,
                  name: a.name,
                  release: a.release,
                  grid: a.grid,
                  unit: a.unit,
                  scale: a.scale,
                  offset: a.offset,
                  cases: a.cases.map((index) => ({
                    index: index + 1,
                    value: problem.space.cases[index].inputs[a.id],
                  })),
                },
              ]
            : [],
        ),
        branches: branchFamily(page, problem).map(({ study, entry }) => {
          const parent = entry.view?.parent;
          const status = discoveryStatus(page, study, entry);
          const replay =
            parent && study.id === problem.id && status.status === "ready"
              ? branchReplay(page, problem, request, parent)
              : undefined;
          return {
            problem: study.id,
            entry: entry.id,
            name: entry.name,
            ...status,
            ...(replay && {
              replay:
                "issue" in replay
                  ? replay
                  : { problem: replay.original.id, live: replay.request },
            }),
          };
        }),
      }),
    },
    ...((live === true || discovery === true) && {
      omittedInputs: liveAssumptions(page, problem),
    }),
  };
}

export function inspectLiveSource(
  page: Page,
  source: string,
  sourceOptions: LiveSourceOptions | undefined,
  live: true | LiveRequest,
  discovery?: unknown,
) {
  const problem = liveDesignSource(page, source, sourceOptions);
  // The source ID identifies a worksheet object, never a saved problem.
  const { id, ...inferredProblem } = problem;
  const relatedStudies = relatedLiveStudies(page, problem);
  const preview = previewLive(page, problem, live, discovery);
  const related =
    live !== true && relatedStudies.find((s) => s.objective === live.objective);
  const relatedPreview =
    related && preview.live
      ? relatedRequest(page, related, preview.live.point.inputs)
      : undefined;
  return {
    source: id,
    inferredProblem,
    ...adaptiveBudgets(problem),
    relatedStudies,
    ...(relatedPreview && { relatedPreview }),
    ...preview,
  };
}

// Do not replace a trial with the saved seed or quietly clamp it to fit.
// Return a replay request so inspecting an inferred trial stays a single solve.
function relatedRequest(
  page: Page,
  { id: problem, objective }: { id: string; objective: string },
  inputs: LiveRequest["inputs"],
) {
  const study = page.problems!.find((s) => s.id === problem)!;
  try {
    const live = sameDesignRequest(page, study, objective, inputs);
    return live
      ? { problem, live }
      : {
          problem,
          issue:
            "Trial does not fit the saved study. Inspect its worksheet seed separately.",
        };
  } catch (error) {
    return { problem, issue: (error as Error).message };
  }
}

function previewLive(
  page: Page,
  problem: EngineeringProblem,
  live: true | LiveRequest,
  discovery?: unknown,
) {
  if (discovery !== undefined && (discovery !== true || live === true))
    throw Error("Use discovery:true with a complete live request.");
  if (live === true) return { liveRequest: initialLiveRequest(page, problem) };
  systemSpace(page, problem, false);
  if (discovery) return solveAndDiscoverLive(page, problem, live);
  return { live: solveLiveDesign(page, problem, live) };
}
