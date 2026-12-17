import { canonical, type Json } from "@manifold/foundation";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import {
  designSpaceDimensions,
  validateProblemDefinition,
} from "./designSpaceInputs.ts";
import { validateDesignStress } from "./designStress.ts";
import type { Page, RegionSession } from "./document.ts";
import { hashDocument } from "./documentHash.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { validateLiveRequest, type LiveRequest } from "./liveDesign.ts";
import { systemSpace } from "./systemGraph.ts";
import { semanticKey } from "./worksheetProjection.ts";

// Only the question is durable. Recompute findings on the active worksheet.
export type SavedDiscovery = {
  id: string;
  name: string;
  live: LiveRequest;
  scenario: string;
  fingerprint: string;
  dimensions: Record<string, string>;
};
export type DiscoverySettings = {
  problem: string;
  id?: string;
  name: string;
  live: LiveRequest;
};
export type DiscoveryEdit =
  | { save: DiscoverySettings }
  | { remove: { problem: string; id: string } };
const text = (v: unknown) => typeof v === "string" && !!v.trim();
const record = (v: unknown) =>
  !!v && typeof v === "object" && !Array.isArray(v);
const keys = (v: unknown, allowed: string[]) =>
  record(v) && Object.keys(v as object).every((k) => allowed.includes(k));
const validName = (name: string) =>
  text(name) &&
  name.trim().length <= 160 &&
  !/[\u0000-\u001f\u007f]/.test(name);

function validateShape(r: LiveRequest) {
  const values = (map: Record<string, number>) =>
    record(map) &&
    Object.entries(map).every(([id, n]) => text(id) && Number.isFinite(n));
  if (
    !keys(r, ["inputs", "limits", "objective", "free", "stress", "budget"]) ||
    !values(r.inputs) ||
    !Object.keys(r.inputs).length ||
    !values(r.limits) ||
    !text(r.objective) ||
    !Array.isArray(r.free) ||
    new Set(r.free).size !== r.free.length ||
    r.free.some((id) => !text(id) || !Object.hasOwn(r.inputs, id)) ||
    typeof r.stress !== "boolean" ||
    !Number.isSafeInteger(r.budget) ||
    r.budget < 1
  )
    throw Error("Provide a complete Live design request to save a discovery.");
}

// Admission is structural. A model edit can leave a valid saved request
// unavailable without preventing the worksheet from reopening.
export function validateSavedDiscoveries(
  entries: SavedDiscovery[],
  validId: (id: unknown) => boolean,
) {
  if (!Array.isArray(entries) || !entries.length)
    throw Error("Provide named discoveries.");
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const entry of entries) {
    if (
      !keys(entry, [
        "id",
        "live",
        "name",
        "scenario",
        "fingerprint",
        "dimensions",
      ]) ||
      !validId(entry.id) ||
      !entry.id.startsWith("discovery-") ||
      ids.has(entry.id) ||
      !validName(entry.name) ||
      names.has(entry.name.trim().toLowerCase()) ||
      !validId(entry.scenario) ||
      typeof entry.fingerprint !== "string" ||
      !/^[0-9a-z]{1,7}$/.test(entry.fingerprint) ||
      !record(entry.dimensions) ||
      !Object.entries(entry.dimensions).every(
        ([id, d]) => validId(id) && typeof d === "string",
      )
    )
      throw Error("Provide distinct, valid discovery records.");
    validateShape(entry.live);
    const { inputs, objective, limits } = entry.live;
    if (
      ![...Object.keys(inputs), objective, ...Object.keys(limits)].every((id) =>
        Object.hasOwn(entry.dimensions, id),
      )
    )
      throw Error("Missing discovery dimensions.");
    ids.add(entry.id);
    names.add(entry.name.trim().toLowerCase());
  }
}

function provenance(
  page: Page,
  problem: EngineeringProblem,
  live: LiveRequest,
) {
  validateShape(live);
  const space = systemSpace(page, problem, false);
  validateProblemDefinition(page, space);
  const stress = live.stress ? problem.stress : undefined;
  if (live.stress && !stress)
    throw Error(
      "Restore the saved deviation plan before replaying this discovery.",
    );
  if (stress) validateDesignStress(page, space, stress);
  validateLiveRequest(
    live,
    space,
    live.stress,
    adaptiveCapacity(space, stress),
  );
  const dimensions = space.dimensions ?? designSpaceDimensions(page, space);
  const settings = canonical(
    JSON.parse(JSON.stringify([space, stress, problem.system, live])) as Json,
  );
  const fingerprint = hashDocument(semanticKey(page) + "\n" + settings);
  return { dimensions, fingerprint, scenario: page.active };
}

export function discoveryStatus(
  page: Page,
  problem: EngineeringProblem,
  entry: SavedDiscovery,
): { status: "ready" | "stale" | "unavailable"; issue?: string } {
  try {
    const now = provenance(page, problem, entry.live);
    for (const [id, dimension] of Object.entries(entry.dimensions))
      if (Object.hasOwn(now.dimensions, id) && now.dimensions[id] !== dimension)
        throw Error(
          "A physical dimension changed. Review the inputs and goals before saving again.",
        );
    return entry.scenario !== now.scenario ||
      entry.fingerprint !== now.fingerprint
      ? {
          status: "stale",
          issue:
            "The worksheet, scenario or study changed. Rerun against the current settings.",
        }
      : { status: "ready" };
  } catch (error) {
    return { status: "unavailable", issue: (error as Error).message };
  }
}
export function inspectDiscoveries(page: Page, problem: EngineeringProblem) {
  return problem.discoveries
    ? {
        discoveries: problem.discoveries.map((entry) => ({
          ...entry,
          ...discoveryStatus(page, problem, entry),
        })),
      }
    : {};
}

export function planDiscoveryEdit(page: Page, edit: DiscoveryEdit) {
  const all = page.problems ?? [];
  const change = "remove" in edit ? edit.remove : edit.save;
  const problem = all.find((p) => p.id === change.problem);
  if (!problem) throw Error("Choose an existing problem for discovery.");
  const entries = problem.discoveries ?? [];
  const previous = entries.find((e) => e.id === change.id);
  if ((change.id !== undefined || "remove" in edit) && !previous)
    throw Error("Choose an existing discovery in this problem.");
  const next = { ...problem };
  const id = previous?.id ?? "discovery-" + crypto.randomUUID();
  if ("remove" in edit) {
    next.discoveries = entries.filter((e) => e !== previous);
    if (!next.discoveries.length) delete next.discoveries;
  } else {
    const { name, live } = edit.save;
    if (
      !keys(edit.save, ["problem", "id", "name", "live"]) ||
      !validName(name) ||
      entries.some(
        (e) =>
          e !== previous && e.name.toLowerCase() === name.trim().toLowerCase(),
      )
    )
      throw Error("Give this discovery a unique name of up to 160 characters.");
    const entry: SavedDiscovery = {
      id,
      name: name.trim(),
      live: structuredClone(live),
      ...provenance(page, problem, live),
    };
    next.discoveries = previous
      ? entries.map((e) => (e === previous ? entry : e))
      : [...entries, entry];
  }
  return { id, problems: all.map((p) => (p === problem ? next : p)) };
}

export function saveDiscovery(
  session: RegionSession,
  settings: DiscoverySettings,
) {
  return session.editEngineeringProblem({ discovery: { save: settings } });
}
export function removeDiscovery(
  session: RegionSession,
  problem: string,
  id: string,
) {
  session.editEngineeringProblem({ discovery: { remove: { problem, id } } });
}
