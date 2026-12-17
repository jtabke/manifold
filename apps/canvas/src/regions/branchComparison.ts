import { adaptiveCapacity } from "./adaptiveSampling.ts";
import { designSpaceOptions } from "./designSpaceInputs.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { validateLiveRequest, type LiveRequest } from "./liveDesign.ts";
import type { Field } from "./liveDesign.worker.ts";
import type { DiscoveryView } from "./savedDiscovery.ts";

export type BranchParent = NonNullable<DiscoveryView["parent"]>;
type Replay =
  | { original: EngineeringProblem; request: LiveRequest }
  | { issue: string };
const goals = (p: EngineeringProblem) => [
  p.space.objective,
  ...(p.space.objectives ?? []),
];

export function branchReference(
  page: Page,
  problem: EngineeringProblem,
  objective: string,
  parent: BranchParent,
): Replay {
  const original = page.problems?.find((p) => p.id === parent.problem);
  if (!original) return { issue: "Reference study unavailable." };
  if (parent.entry && !original.discoveries?.some((d) => d.id === parent.entry))
    return { issue: "Reference discovery unavailable." };
  const goal = goals(problem).find((g) => g.id === objective);
  const before = goals(original).find((g) => g.id === parent.live.objective);
  if (
    !goal ||
    !before ||
    before.id !== objective ||
    before.mode !== goal.mode ||
    before.target !== goal.target
  )
    return { issue: "Select the reference goal to compare." };
  if (parent.live.stress && !original.stress)
    return { issue: "Reference deviation plan unavailable." };
  try {
    validateLiveRequest(
      parent.live,
      original.space,
      parent.live.stress,
      adaptiveCapacity(
        original.space,
        parent.live.stress ? original.stress : undefined,
      ),
    );
    return { original, request: parent.live };
  } catch {
    return { issue: "Reference settings no longer fit this study." };
  }
}

// Replay the current held inputs, including the seeds and choice of Auto
// axes, under the parent limits, cases and stress plan. A changed input must
// never disappear silently when projecting a branch onto a narrower study.
export function branchReplay(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  parent: BranchParent,
): Replay {
  const reference = branchReference(page, problem, request.objective, parent);
  if ("issue" in reference) return reference;
  const { original } = reference;
  const inputs: LiveRequest["inputs"] = {};
  const name = (id: string) =>
    designSpaceOptions(page).inputs.find((a) => a.id === id)?.name ?? "Input";
  for (const { id, low, high } of original.space.variables) {
    const v = request.inputs[id];
    if (!Number.isFinite(v))
      return { issue: "Reference requires " + name(id) + "." };
    if (v < low || v > high)
      return { issue: name(id) + " is outside the reference range." };
    inputs[id] = v;
  }
  const extra = Object.keys(request.inputs).filter(
    (id) => !Object.hasOwn(inputs, id),
  );
  if (extra.length) {
    const options = designSpaceOptions(page).inputs;
    for (const id of extra) {
      const a = options.find((i) => i.id === id);
      if (request.free.includes(id) || !a || a.value !== request.inputs[id])
        return { issue: (a?.name ?? "Input") + " is fixed in the reference." };
    }
  }
  const budget = Math.min(
    request.budget,
    adaptiveCapacity(
      original.space,
      parent.live.stress ? original.stress : undefined,
    ),
  );
  return {
    original,
    request: { ...parent.live, inputs, free: request.free, budget },
  };
}

type ReplayField =
  | {
      original: EngineeringProblem;
      request: LiveRequest;
      field: Field;
      partial: boolean;
    }
  | { issue: string };
// The visible axes can be wider than the parent search. Restrict only the
// sampled overlay window, never the point being compared.
export function branchField(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  parent: BranchParent,
  field: Field,
): ReplayField {
  const reference = branchReference(page, problem, request.objective, parent);
  if ("issue" in reference) return reference;
  const axes: Field["axes"] = [];
  const inputs = { ...request.inputs };
  let partial = false;
  for (const a of field.axes) {
    const bound = reference.original.space.variables.find((b) => b.id === a.id);
    if (!bound)
      return { issue: "Overlay needs two axes shared with the reference." };
    const low = Math.max(a.low, bound.low),
      high = Math.min(a.high, bound.high);
    if (!(low < high))
      return { issue: "Zoom out to overlap the reference ranges." };
    if (low !== a.low || high !== a.high) partial = true;
    axes.push({ id: a.id, low, high });
    inputs[a.id] = low;
  }
  const replay = branchReplay(page, problem, { ...request, inputs }, parent);
  if ("issue" in replay) return replay;
  // A stress-free branch can afford many more samples than its source.
  // Match Live design's minimum of five samples on each axis.
  const capacity = adaptiveCapacity(
    replay.original.space,
    parent.live.stress ? replay.original.stress : undefined,
  );
  const size = Math.min(
    field.size,
    Math.max(5, Math.floor(Math.sqrt(capacity / replay.request.budget))),
  );
  return { ...replay, field: { size, axes }, partial };
}
