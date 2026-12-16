import {
  prepareCrossover,
  type CrossoverRequest,
} from "./candidateCrossover.ts";
import { studySpace } from "./studySpace.ts";
import type { Page, RegionSession } from "./document.ts";
import {
  prepareRobustness,
  type RobustnessRequest,
} from "./candidateRobustness.ts";
import {
  prepareRobustSearch,
  type RobustSearchRequest,
  type AssumptionRequest,
} from "./robustSearch.ts";

// Only inputs are durable. Results always come from the current worksheet.
type Request =
  | CrossoverRequest
  | RobustnessRequest
  | RobustSearchRequest
  | AssumptionRequest;
export type SavedInvestigation = {
  id: string;
  name: string;
  note?: string;
  ids: string[];
  request: Request;
  caseName?: string;
};
export type InvestigationSettings = Omit<
  SavedInvestigation,
  "id" | "caseName"
> & { id?: string };
export type InvestigationEdit =
  | { save: InvestigationSettings }
  | { remove: string };

const text = (value: unknown) => typeof value === "string" && !!value.trim();
const keys = (v: unknown, names: string[]) =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.keys(v).every((k) => names.includes(k));

function checkRanges(
  ranges: RobustnessRequest["ranges"],
  deviations: boolean,
  stored: boolean,
) {
  const seen = new Set<string>();
  if (!Array.isArray(ranges) || !ranges.length)
    throw Error("Choose at least one input range.");
  for (const r of ranges) {
    if (
      !keys(r, ["input", "low", "high", "unit"]) ||
      !text(r.input) ||
      seen.has(r.input) ||
      ((stored || r.unit !== undefined) && typeof r.unit !== "string") ||
      !Number.isFinite(r.low) ||
      !Number.isFinite(r.high) ||
      !Number.isFinite(r.high - r.low) ||
      r.low >= r.high ||
      (deviations && (r.low > 0 || r.high < 0))
    )
      throw Error(
        "Use distinct inputs with increasing bounds and deviations including zero.",
      );
    seen.add(r.input);
  }
}

// Admission checks the wire shape only. Invalidated dependencies are a
// recoverable replay error, never a reason to refuse the whole workspace.
function checkSettings(item: InvestigationSettings, stored: boolean) {
  if (
    !keys(item, [
      "id",
      "name",
      "note",
      "ids",
      "request",
      ...(stored ? ["caseName"] : []),
    ]) ||
    ((stored || item.id !== undefined) && !text(item.id)) ||
    !text(item.name) ||
    (item.note !== undefined && typeof item.note !== "string")
  )
    throw Error("Give the investigation a name and optional text note.");
  const { ids, request: r } = item;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.some((id) => !text(id) || id === "trial") ||
    new Set(ids).size !== ids.length
  )
    throw Error(
      "Choose distinct saved designs. Save a live trial as a candidate first.",
    );
  if (r && typeof r === "object" && "pair" in r) {
    if (
      !keys(r, [
        "plot",
        "caseIndex",
        "output",
        "target",
        "samples",
        "input",
        "low",
        "high",
        "unit",
        "outputUnit",
        "mode",
        "pair",
        "second",
        "held",
      ]) ||
      (r.second !== undefined &&
        (!keys(r.second, ["input", "low", "high", "unit", "samples"]) ||
          !text(r.second.input) ||
          r.second.input === r.input ||
          typeof r.second.unit !== "string" ||
          !Number.isFinite(r.second.low) ||
          !Number.isFinite(r.second.high) ||
          r.second.low >= r.second.high ||
          !Number.isSafeInteger(r.second.samples) ||
          r.second.samples < 2)) ||
      (r.held !== undefined &&
        (!r.second ||
          !Array.isArray(r.held) ||
          r.held.some(
            (h) =>
              !keys(h, ["input", "unit", "value"]) ||
              !text(h.input) ||
              typeof h.unit !== "string" ||
              !Number.isFinite(h.value),
          ) ||
          new Set([r.input, r.second.input, ...r.held.map((h) => h.input)])
            .size !==
            r.held.length + 2)) ||
      !text(r.plot) ||
      !text(r.input) ||
      !text(r.output) ||
      typeof r.unit !== "string" ||
      ((stored || r.outputUnit !== undefined) &&
        typeof r.outputUnit !== "string") ||
      (r.caseIndex !== "all" &&
        (!Number.isSafeInteger(r.caseIndex) || r.caseIndex < 0)) ||
      !Number.isSafeInteger(r.samples) ||
      r.samples < 2 ||
      !Array.isArray(r.pair) ||
      r.pair.length !== 2 ||
      r.pair[0] === r.pair[1] ||
      !r.pair.every((id) => ids.includes(id)) ||
      !["min", "max"].includes(r.mode) ||
      !Number.isFinite(r.low) ||
      !Number.isFinite(r.high) ||
      r.low >= r.high ||
      (r.target !== undefined && !Number.isFinite(r.target))
    )
      throw Error("Choose two saved designs and valid crossover settings.");
    return;
  }
  if (
    !keys(r, [
      "plot",
      "caseIndex",
      "output",
      "target",
      "ranges",
      "samples",
      "seed",
      "corners",
      "from",
      "inputs",
      "expansion",
    ]) ||
    !text(r.plot) ||
    ((stored || r.output !== undefined) && !text(r.output)) ||
    (r.caseIndex !== "all" &&
      (!Number.isSafeInteger(r.caseIndex) || r.caseIndex < 0)) ||
    !Number.isSafeInteger(r.samples) ||
    r.samples < 2 ||
    !Number.isInteger(r.seed) ||
    r.seed < 0 ||
    r.seed > 0xffffffff ||
    (r.corners !== undefined && typeof r.corners !== "boolean")
  )
    throw Error("Choose valid robustness settings for this investigation.");
  if (
    r.target !== undefined &&
    (!keys(r.target, ["value", "unit", "mode"]) ||
      !Number.isFinite(r.target.value) ||
      !["atLeast", "atMost"].includes(r.target.mode) ||
      ((stored || r.target.unit !== undefined) &&
        typeof r.target.unit !== "string"))
  )
    throw Error("Use a finite threshold and its display unit.");
  checkRanges(r.ranges, true, stored);
  if ("from" in r) {
    if (!ids.includes(r.from))
      throw Error("Start from a saved design in this comparison.");
    checkRanges(r.inputs, false, stored);
    if ("expansion" in r && (!Number.isFinite(r.expansion) || r.expansion <= 0))
      throw Error("Enter a positive expansion fraction.");
  } else if ("inputs" in r || "expansion" in r)
    throw Error("Choose a starting design for the search.");
}

export function validateSavedInvestigations(
  plot: string,
  entries: SavedInvestigation[],
) {
  if (!Array.isArray(entries) || !entries.length)
    throw Error("Provide a list of saved investigations.");
  for (const item of entries) {
    checkSettings(item, true);
    const { caseIndex, plot: id } = item.request;
    if (
      id !== plot ||
      (caseIndex !== "all" && caseIndex > 0
        ? !text(item.caseName)
        : item.caseName !== undefined)
    )
      throw Error("Invalid saved investigation source or case.");
  }
}

export function savedInvestigations(page: Page): SavedInvestigation[] {
  return [
    ...page.plots.flatMap((p) => p.study?.investigations ?? []),
    ...(page.problems ?? []).flatMap((p) => p.investigations ?? []),
  ];
}

export function validateInvestigationIds(
  page: Page,
  validId: (v: unknown) => boolean,
) {
  const all = savedInvestigations(page);
  if (
    all.some(
      ({ id, ids, request: r }) =>
        !validId(id) ||
        !ids.every(validId) ||
        !validId(r.output) ||
        ("pair" in r
          ? !validId(r.input) ||
            (r.second && !validId(r.second.input)) ||
            r.held?.some((h) => !validId(h.input))
          : !r.ranges.every((v) => validId(v.input))) ||
        ("from" in r && !r.inputs.every((v) => validId(v.input))),
    ) ||
    new Set(all.map((i) => i.id)).size !== all.length ||
    new Set(all.map((i) => i.name.trim().toLowerCase())).size !== all.length
  )
    throw Error("Use distinct investigation IDs and names.");
}

function validateLive(page: Page, ids: string[], request: Request) {
  const candidates = new Set(page.contexts.map((c) => c.id));
  if (ids.some((id) => !candidates.has(id)))
    throw Error(
      "A saved design is missing. Choose the comparison designs again.",
    );
  if ("pair" in request) {
    const { output } = prepareCrossover(page, ids, request);
    return {
      ...request,
      pair: [...request.pair] as [string, string],
      ...(request.second ? { second: { ...request.second } } : {}),
      ...(request.held ? { held: request.held.map((h) => ({ ...h })) } : {}),
      outputUnit: output.unit,
    };
  }
  const plan = (() => {
    if ("from" in request) {
      const { expansion: _, ...settings } = request as AssumptionRequest;
      return prepareRobustSearch(page, settings, undefined, ids.length).plan;
    }
    return prepareRobustness(page, request, ids.length);
  })();
  const units = (ranges: RobustnessRequest["ranges"]) =>
    ranges.map((v) => ({
      ...v,
      unit: plan.axes.find((a) => a.id === v.input)!.unit,
    }));
  return {
    ...request,
    output: plan.objective.output,
    ranges: units(request.ranges),
    ...("from" in request ? { inputs: units(request.inputs) } : {}),
    ...(request.target
      ? { target: { ...request.target, unit: plan.objective.unit } }
      : {}),
  };
}

export function resolveInvestigation(
  page: Page,
  saved: SavedInvestigation,
): SavedInvestigation {
  const { request, caseName } = saved;
  const space = studySpace(page, request.plot);
  if (!space)
    throw Error(
      "Restore Design Space or its saved problem to rerun the investigation.",
    );
  let resolved = saved;
  if (caseName !== undefined) {
    const index = space.cases.findIndex((c) => c.name === caseName);
    if (index < 0)
      throw Error(
        "The saved case “" +
          caseName +
          "” no longer exists. Choose a case again.",
      );
    resolved = { ...saved, request: { ...request, caseIndex: index + 1 } };
  }
  validateLive(page, resolved.ids, resolved.request);
  return resolved;
}

export function planInvestigationEdit(page: Page, change: InvestigationEdit) {
  const all = savedInvestigations(page);
  if ("remove" in change) {
    const item = all.find((i) => i.id === change.remove);
    if (!item) throw Error("Choose an existing investigation to remove.");
    const plot = item.request.plot;
    return {
      id: item.id,
      plot,
      entries: all.filter((i) => i.request.plot === plot && i !== item),
    };
  }
  const data = change.save;
  checkSettings(data, false);
  const { ids, request: r } = data;
  const name = data.name.trim();
  const plot = r.plot;
  const previous = all.find((i) => i.id === data.id);
  if (data.id !== undefined && previous?.request.plot !== plot)
    throw Error("Choose an existing investigation on this study to update.");
  if (
    all.some(
      (i) =>
        i !== previous && i.name.trim().toLowerCase() === name.toLowerCase(),
    )
  )
    throw Error("Choose a unique investigation name.");
  const request: Request = validateLive(page, ids, r);
  const id = data.id ?? "investigation-" + crypto.randomUUID();
  const updated: SavedInvestigation = {
    id,
    name,
    ids: [...ids],
    request,
    ...(data.note !== undefined ? { note: data.note } : {}),
    ...(r.caseIndex !== "all" && r.caseIndex > 0
      ? {
          caseName: studySpace(page, plot)!.cases[r.caseIndex - 1].name,
        }
      : {}),
  };
  const entries = all.filter((i) => i.request.plot === plot);
  if (previous) entries[entries.indexOf(previous)] = updated;
  else entries.push(updated);
  return { id, plot, entries };
}

export function saveInvestigation(
  session: RegionSession,
  data: InvestigationSettings,
): string {
  return session.editSavedInvestigation({ save: data });
}
export function removeInvestigation(session: RegionSession, id: string) {
  session.editSavedInvestigation({ remove: id });
}
