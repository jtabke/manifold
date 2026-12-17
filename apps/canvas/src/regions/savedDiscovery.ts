import { canonical, type Json } from "@manifold/foundation";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import {
  type DesignSpace,
  designSpaceDimensions,
  validateProblemDefinition,
} from "./designSpaceInputs.ts";
import { validateDesignStress } from "./designStress.ts";
import type { Page, RegionSession } from "./document.ts";
import { hashDocument } from "./documentHash.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { sameJson } from "./immutableJson.ts";
import { validateLiveRequest, type LiveRequest } from "./liveDesign.ts";
import { systemSpace } from "./systemGraph.ts";
import { semanticKey } from "./worksheetProjection.ts";

export type DiscoveryView = {
  order: string[];
  focus: Record<string, { low: number; high: number }>;
  pin?: Record<string, number>;
  paused?: boolean;
  parent?: { problem: string; entry?: string; live: LiveRequest };
};

// Only the question and view are durable. Recompute findings on the active worksheet.
export type SavedDiscovery = {
  id: string;
  name: string;
  live: LiveRequest;
  view?: DiscoveryView;
  scenario: string;
  fingerprint: string;
  dimensions: Record<string, string>;
};
export type DiscoverySettings = {
  problem: string;
  id?: string;
  name: string;
  live: LiveRequest;
  view?: DiscoveryView;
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

function validateShape(r: LiveRequest, validId = text) {
  const values = (map: Record<string, number>) =>
    record(map) &&
    Object.entries(map).every(([id, n]) => validId(id) && Number.isFinite(n));
  if (
    !keys(r, ["inputs", "limits", "objective", "free", "stress", "budget"]) ||
    !values(r.inputs) ||
    !Object.keys(r.inputs).length ||
    !values(r.limits) ||
    !validId(r.objective) ||
    !Array.isArray(r.free) ||
    new Set(r.free).size !== r.free.length ||
    r.free.some((id) => !text(id) || !Object.hasOwn(r.inputs, id)) ||
    typeof r.stress !== "boolean" ||
    !Number.isSafeInteger(r.budget) ||
    r.budget < 1
  )
    throw Error("Provide a complete Live design request to save a discovery.");
}

function validateView(live: LiveRequest, view: DiscoveryView, validId = text) {
  const input = (id: string) => text(id) && Object.hasOwn(live.inputs, id);
  if (
    !keys(view, ["order", "focus", "pin", "paused", "parent"]) ||
    !Array.isArray(view.order) ||
    view.order.length !== Object.keys(live.inputs).length ||
    new Set(view.order).size !== view.order.length ||
    !view.order.every(input) ||
    !record(view.focus) ||
    !Object.entries(view.focus).every(
      ([id, range]) =>
        input(id) &&
        keys(range, ["low", "high"]) &&
        Number.isFinite(range.low) &&
        Number.isFinite(range.high) &&
        range.low < range.high,
    ) ||
    (view.pin !== undefined &&
      (!record(view.pin) ||
        Object.keys(view.pin).length !== view.order.length ||
        !Object.entries(view.pin).every(
          ([id, n]) => input(id) && Number.isFinite(n),
        ))) ||
    (view.paused !== undefined && typeof view.paused !== "boolean")
  )
    throw Error(
      "Include every variable once in the axis order, increasing focus bounds and a complete optional pin.",
    );
  if (view.parent !== undefined) {
    if (
      !keys(view.parent, ["problem", "entry", "live"]) ||
      (view.parent.entry !== undefined &&
        (!validId(view.parent.entry) ||
          !view.parent.entry.startsWith("discovery-"))) ||
      !validId(view.parent.problem) ||
      !view.parent.problem.startsWith("problem-")
    )
      throw Error("Choose the source study and its Live design request.");
    validateShape(view.parent.live, validId);
  }
}

export function validateDiscoveryView(
  view: DiscoveryView,
  live: LiveRequest,
  space: DesignSpace,
) {
  validateView(live, view);
  for (const { id, low, high } of space.variables) {
    const range = view.focus[id],
      pin = view.pin?.[id];
    if (
      (range && (range.low < low || range.high > high)) ||
      (pin !== undefined && (pin < low || pin > high))
    )
      throw Error("Keep the focus and pin within the study bounds.");
  }
}

function sourceOf(page: Page, parent: NonNullable<DiscoveryView["parent"]>) {
  const source = page.problems?.find((p) => p.id === parent.problem);
  const entry = source?.discoveries?.find((e) => e.id === parent.entry);
  if (!source || (parent.entry && !entry)) return;
  return { source, entry };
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
        "view",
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
    validateShape(entry.live, validId);
    if (entry.view !== undefined) validateView(entry.live, entry.view, validId);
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
  view?: DiscoveryView,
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
  if (view !== undefined) validateDiscoveryView(view, live, space);
  const dimensions = space.dimensions ?? designSpaceDimensions(page, space);
  // A parent may have been edited or removed. Its old request remains
  // readable, and cannot prevent replay of a compatible child.
  const parent = view?.parent;
  const origin = parent && sourceOf(page, parent);
  const source = origin?.source;
  const inputs = [space, stress, problem.system, live];
  const settings = canonical(
    JSON.parse(
      JSON.stringify(
        parent
          ? [
              ...inputs,
              parent,
              source?.space,
              parent.live.stress && source?.stress,
              source?.system,
              origin?.entry?.live,
            ]
          : inputs,
      ),
    ) as Json,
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
    const now = provenance(page, problem, entry.live, entry.view);
    for (const [id, dimension] of Object.entries(entry.dimensions))
      if (Object.hasOwn(now.dimensions, id) && now.dimensions[id] !== dimension)
        throw Error(
          "A physical dimension changed. Review the inputs and goals before saving again.",
        );
    if (entry.view?.parent && !sourceOf(page, entry.view.parent))
      return {
        status: "stale",
        issue:
          "The source study or discovery was removed. You can still rerun this branch.",
      };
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
    const { name, live, view } = edit.save;
    if (
      !keys(edit.save, ["problem", "id", "name", "live", "view"]) ||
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
      ...provenance(page, problem, live, view),
      ...(view !== undefined && { view: structuredClone(view) }),
    };
    const parent = view?.parent;
    if (parent && !sameJson(parent, previous?.view?.parent)) {
      const origin = sourceOf(page, parent);
      if (!origin || (origin.source.id === problem.id && parent.entry === id))
        throw Error(
          "Choose an existing source study and a different source discovery.",
        );
      provenance(page, origin.source, parent.live);
    }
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
