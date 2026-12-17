import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { designSpaceOptions } from "./designSpaceInputs.ts";
import { initialLiveRequest } from "./liveDesignInitial.ts";
import type { LiveRequest } from "./liveDesign.ts";

const goals = (p: EngineeringProblem) => [
  p.space.objective,
  ...(p.space.objectives ?? []),
];

// The goal's worksheet ID is the link. Two scopes may share a label.
export function relatedLiveStudies(page: Page, source: EngineeringProblem) {
  const ids = new Set(goals(source).map((g) => g.id));
  return [...(page.problems ?? [])]
    .reverse()
    .flatMap((p) =>
      goals(p)
        .filter((g) => ids.has(g.id) && p.id !== source.id)
        .map((g) => ({
          id: p.id,
          name: p.name,
          objective: g.id,
          cases: 1 + p.space.cases.length,
          deviations: p.stress?.ranges.length ?? 0,
          target: p.limits?.[g.id],
        })),
    )
    .sort(
      (a, b) =>
        Number(!!b.deviations) - Number(!!a.deviations) ||
        Number(b.target !== undefined) - Number(a.target !== undefined),
    );
}

// A different plan may fix a varied input or exclude the point. Never
// silently clamp or drop a change to produce a reassuring comparison.
export function sameDesignRequest(
  page: Page,
  study: EngineeringProblem,
  objective: string,
  inputs: LiveRequest["inputs"],
) {
  if (!goals(study).some((g) => g.id === objective))
    throw Error("Goal unavailable.");
  const request = initialLiveRequest(page, study);
  const worksheet = new Map(
    designSpaceOptions(page).inputs.map((a) => [a.id, a.value]),
  );
  for (const [id, value] of Object.entries(inputs)) {
    if (!Object.hasOwn(request.inputs, id) && value !== worksheet.get(id))
      return;
  }
  for (const a of study.space.variables) {
    const value = inputs[a.id] ?? worksheet.get(a.id);
    if (
      value === undefined ||
      !Number.isFinite(value) ||
      value < a.low ||
      value > a.high
    )
      return;
    request.inputs[a.id] = value;
  }
  return { ...request, objective };
}
