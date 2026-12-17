import { scaleUnitValue, unscaleUnitValue } from "../notebook/scientific.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import { designProblem } from "./designExplorer.ts";
import { expandLever } from "./designLevers.ts";
import { validateProblemDefinition } from "./designSpaceInputs.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { liveAssumptions } from "./liveAssumptions.ts";
import { validateLiveRequest, type LiveRequest } from "./liveDesign.ts";

export function branchName(page: Page, problem: EngineeringProblem) {
  const names = new Set(page.problems?.map((p) => p.name.trim().toLowerCase()));
  const prefix = problem.name.slice(0, 140).trimEnd() + " · Branch";
  let name = prefix;
  for (let i = 2; names.has(name.toLowerCase()); i++) name = prefix + " " + i;
  return name;
}

// Group a case input once even if several named cases and a grid distribution
// all override it. DesignProblem indexes Nominal as case 0, space.cases does not.
export function branchInputs(page: Page, problem: EngineeringProblem) {
  const { goals, requirements, variables, assumptions } = designProblem(
    page,
    problem.space,
  );
  const extra = new Map(liveAssumptions(page, problem).map((a) => [a.id, a]));
  const axes = new Map(variables.map((a) => [a.id, a]));
  return [...assumptions, ...variables].map((a) => {
    const axis = axes.get(a.id);
    const proposal = extra.get(a.id);
    const cases = "cases" in a ? a.cases.map((i) => i - 1) : [];
    const grid = "uncertainty" in a ? a.uncertainty : undefined;
    const fixed = "constant" in a && a.constant;
    const canRelease =
      !fixed &&
      !axis &&
      (grid || cases.length > 0) &&
      !problem.system?.variables.some((v) => v.input === a.id);
    const radius = 0.1 * (Math.abs(a.value - a.offset) || a.scale);
    const values = cases.map((i) => problem.space.cases[i].inputs[a.id]);
    const release = canRelease
      ? {
          low: Math.min(a.value - radius, grid?.low ?? a.value, ...values),
          high: Math.max(a.value + radius, grid?.high ?? a.value, ...values),
        }
      : undefined;
    return {
      release,
      id: a.id,
      name: a.name,
      unit: a.unit,
      dimension: a.dimension,
      scale: a.scale,
      offset: a.offset,
      value: a.value,
      cases,
      grid,
      fixed,
      axis,
      proposal,
      checks: requirements
        .filter((r) => r.inputs.includes(a.id))
        .map((r) => r.text),
      goals: goals.filter((g) => g.inputs.includes(a.id)).map((g) => g.name),
    };
  });
}

export type BranchInput = ReturnType<typeof branchInputs>[number];
export type AssumptionEdit = {
  low?: string;
  high?: string;
  include?: boolean;
  release?: boolean;
  overrides?: Record<number, string>;
};
export const branchValue = (a: BranchInput, base: number) =>
  String(unscaleUnitValue(base - a.offset, a.scale));

// The form records only edits in displayed units. Don't round-trip unchanged
// coordinates through text or recompute the original explicit grid samples.
function read(a: BranchInput, text: string | undefined, previous: number) {
  if (text === undefined || text === branchValue(a, previous)) return previous;
  const value = scaleUnitValue(Number(text), a.scale) + a.offset;
  if (!text.trim() || !Number.isFinite(value))
    throw Error("Enter a finite value for " + a.name + ".");
  return value;
}

export function branchStudy(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  name: string,
  edits: Record<string, AssumptionEdit>,
  names: Record<number, string>,
  pin?: LiveRequest["inputs"],
) {
  const rows = new Map(branchInputs(page, problem).map((a) => [a.id, a]));
  const inputs = { ...request.inputs };
  let space = structuredClone(problem.space);
  for (const [key, label] of Object.entries(names)) {
    const row = space.cases[Number(key)];
    if (!row) throw Error("Choose a named case from this study.");
    row.name = label.trim();
  }
  for (const [id, edit] of Object.entries(edits)) {
    const a = rows.get(id);
    if (!a) throw Error("Choose a study input.");
    if (edit.release) {
      if (!a.release || edit.include || edit.overrides)
        throw Error(
          "Choose a case or grid input to release instead of editing its overrides.",
        );
      for (const c of space.cases) delete c.inputs[id];
      if (space.uncertainty) {
        space.uncertainty.ranges = space.uncertainty.ranges.filter(
          (r) => r.id !== id,
        );
        if (!space.uncertainty.ranges.length) delete space.uncertainty;
      }
    }
    for (const [key, text] of Object.entries(edit.overrides ?? {})) {
      const i = Number(key);
      if (!a.cases.includes(i))
        throw Error("Choose an existing override for " + a.name + ".");
      const row = space.cases[i];
      row.inputs[id] = read(a, text, row.inputs[id]);
    }
    const adding = edit.include || edit.release;
    if (!adding && edit.low === undefined && edit.high === undefined) continue;
    const range = edit.release ? a.release : edit.include ? a.proposal : a.axis;
    if (!range)
      throw Error("This input cannot be changed into a search variable here.");
    const low = read(a, edit.low, range.low),
      high = read(a, edit.high, range.high);
    const seed = adding ? a.value : inputs[id];
    if (!(low < high && seed >= low && seed <= high))
      throw Error(
        "Use increasing bounds for " +
          a.name +
          " that include " +
          branchValue(a, seed) +
          " " +
          a.unit +
          ".",
      );
    if (pin && Object.hasOwn(pin, id) && (pin[id] < low || pin[id] > high))
      throw Error("Include the pinned value for " + a.name + " in its range.");
    if (adding) {
      space = expandLever(space, { input: id, low, high });
      inputs[id] = a.value;
    } else if (low !== range.low || high !== range.high) {
      const axis = space.variables.find((v) => v.id === id)!;
      axis.low = low;
      axis.high = high;
      delete axis.samples;
      delete space.selected;
      delete space.selection;
      delete space.reference;
    }
  }
  // Keep case indices stable until all overrides have been processed.
  space.cases = space.cases.filter((c) => Object.keys(c.inputs).length);
  validateProblemDefinition(page, space);
  const capacity = adaptiveCapacity(
    space,
    request.stress ? problem.stress : undefined,
  );
  const live = {
    ...request,
    inputs,
    budget: Math.min(request.budget, capacity),
  };
  validateLiveRequest(live, space, request.stress, capacity);
  return {
    settings: {
      name: name.trim(),
      space,
      limits: request.limits,
      stress: problem.stress,
    },
    live,
  };
}
