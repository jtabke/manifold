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

/** Collect all current variable coordinates (held and solved Auto) by input ID
 * so compatible plots with different displayed axes can still link through the model. */
export function sharedSearchInputs(
  problem: EngineeringProblem,
  live: LiveRequest,
  solved?: LiveRequest["inputs"],
): Record<string, number> {
  return Object.fromEntries(
    problem.space.variables.flatMap(({ id }) => {
      const value = live.free.includes(id)
        ? (solved?.[id] ?? live.inputs[id])
        : live.inputs[id];
      return Number.isFinite(value) ? [[id, value]] : [];
    }),
  );
}

export type LinkedSearchMatch = {
  live: LiveRequest;
  matchedIds: string[];
  displayedIds: string[];
  partial: boolean;
};

/** Project a shared model design vector onto a target search study.
 * Only non-Auto variables shared with the target are applied; the target
 * continues to solve its own Auto inputs, cases and non-shared variables. */
export function linkSearch(
  problem: EngineeringProblem,
  live: LiveRequest,
  view: DiscoveryView | undefined,
  sharedInputs: unknown,
): LinkedSearchMatch {
  if (
    !sharedInputs ||
    typeof sharedInputs !== "object" ||
    Array.isArray(sharedInputs)
  )
    throw Error("Provide shared input values by input ID.");
  const record = sharedInputs as Record<string, unknown>;
  const displayed = Object.keys(searchCoordinates(problem, live, view));
  const inputs = { ...live.inputs };
  const matchedIds: string[] = [];
  const displayedIds: string[] = [];
  for (const axis of problem.space.variables) {
    if (!Object.hasOwn(record, axis.id) || live.free.includes(axis.id))
      continue;
    const value = record[axis.id];
    if (typeof value !== "number" || !Number.isFinite(value))
      throw Error("Shared input values must be finite numbers.");
    const onAxis = displayed.includes(axis.id);
    const { low, high } = onAxis ? (view?.focus[axis.id] ?? axis) : axis;
    if (value < low || value > high)
      throw Error("Linked point is outside this plot's range.");
    inputs[axis.id] = value;
    matchedIds.push(axis.id);
    if (onAxis) displayedIds.push(axis.id);
  }
  if (!matchedIds.length)
    throw Error("No shared held inputs match this search.");
  return {
    live: { ...live, inputs },
    matchedIds,
    displayedIds,
    partial: displayedIds.length < displayed.length,
  };
}
