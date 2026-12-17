import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import type { LiveRequest } from "./liveDesign.ts";
import { initialLiveRequest } from "./liveDesignInitial.ts";
import type { LivePanel } from "./liveView.ts";
import {
  discoveryStatus,
  type SavedDiscovery,
  type DiscoveryView,
} from "./savedDiscovery.ts";

export type SearchPanel = Extract<LivePanel, { kind: "search" }>;

type SearchSource = {
  problem?: EngineeringProblem;
  entry?: SavedDiscovery;
  live?: LiveRequest;
  status: "ready" | "stale" | "unavailable";
  issue?: string;
};

/** Resolve the saved request, never run the search or silently replace a lost branch. */
export function resolveSearchPanel(
  page: Page,
  panel: SearchPanel,
): SearchSource {
  const problem = page.problems?.find((p) => p.id === panel.source);
  if (!problem)
    return {
      status: "unavailable",
      issue: "This study was removed. Edit the panel to choose a study.",
    };
  if (panel.entry !== undefined) {
    const entry = problem.discoveries?.find((e) => e.id === panel.entry);
    if (!entry)
      return {
        problem,
        status: "unavailable",
        issue:
          "This discovery was removed. Edit the panel to choose a starting point.",
      };
    const state = discoveryStatus(page, problem, entry);
    return {
      problem,
      entry,
      ...state,
      ...(state.status !== "unavailable" && { live: entry.live }),
    };
  }
  try {
    return {
      problem,
      status: "ready",
      live: initialLiveRequest(page, problem),
    };
  } catch (error) {
    return { problem, status: "unavailable", issue: (error as Error).message };
  }
}

/** Only the displayed, held coordinates travel between plots. IDs, not
 * captions, carry the units and identity across swapped axes. */
export function searchCoordinates(
  problem: EngineeringProblem,
  live: LiveRequest,
  view?: DiscoveryView,
): Record<string, number> {
  const order = view?.order ?? problem.space.variables.map((v) => v.id);
  return Object.fromEntries(
    order
      .filter((id) => !live.free.includes(id))
      .slice(0, 2)
      .map((id) => [id, live.inputs[id]]),
  );
}

export function probeSearch(
  problem: EngineeringProblem,
  live: LiveRequest,
  view: DiscoveryView | undefined,
  coordinates: unknown,
): LiveRequest {
  const ids = Object.keys(searchCoordinates(problem, live, view));
  if (
    !ids.length ||
    !coordinates ||
    typeof coordinates !== "object" ||
    Array.isArray(coordinates) ||
    Object.keys(coordinates).length !== ids.length ||
    !ids.every((id) => Object.hasOwn(coordinates, id))
  )
    throw Error("Provide the displayed search axes by input ID.");
  const inputs = { ...live.inputs };
  for (const id of ids) {
    const value = (coordinates as Record<string, unknown>)[id];
    const axis = problem.space.variables.find((v) => v.id === id)!;
    const { low, high } = view?.focus[id] ?? axis;
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < low ||
      value > high
    )
      throw Error("Linked point is outside the displayed range.");
    inputs[id] = value;
  }
  return { ...live, inputs };
}
