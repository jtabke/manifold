import {
  type SavedDiscovery,
  type DiscoveryEdit,
  planDiscoveryEdit,
  validateSavedDiscoveries,
} from "./savedDiscovery.ts";
import {
  saveSystem,
  validateSavedSystem,
  type SystemSpec,
  type SavedSystem,
} from "./systemGraph.ts";
import type { Page, RegionSession } from "./document.ts";
import {
  designSpaceDimensions,
  validateProblemDefinition,
  type DesignSpace,
} from "./designSpaceInputs.ts";
import { validateDesignLimits } from "./designExplorer.ts";
import { type DesignStress, validateDesignStress } from "./designStress.ts";
import type { SavedInvestigation } from "./savedInvestigations.ts";

/** A worksheet-bound problem has its own identity, independent of any plot.
 * Limits express preferences in score units. They never change check verdicts. */
export type EngineeringProblem = {
  id: string;
  name: string;
  space: DesignSpace;
  stress?: DesignStress;
  limits?: Record<string, number>;
  investigations?: SavedInvestigation[];
  discoveries?: SavedDiscovery[];
  system?: SavedSystem;
};

export type EngineeringProblemSettings = Omit<
  EngineeringProblem,
  "id" | "investigations" | "system" | "discoveries"
> & { id?: string };

export type EngineeringProblemEdit =
  | { discovery: DiscoveryEdit }
  | { save: EngineeringProblemSettings }
  | { remove: string }
  | { system: { problem: string; spec: SystemSpec } };

function validateSettings(
  page: Page,
  item: EngineeringProblemSettings,
  stored: boolean,
) {
  if (
    !item ||
    typeof item !== "object" ||
    Array.isArray(item) ||
    Object.keys(item).some(
      (k) =>
        !["id", "name", "space", "limits", "stress"].includes(k) &&
        !(
          stored &&
          (k === "investigations" || k === "system" || k === "discoveries")
        ),
    ) ||
    typeof item.name !== "string" ||
    !item.name.trim() ||
    item.name.trim().length > 160 ||
    /[\u0000-\u001f\u007f]/.test(item.name)
  )
    throw Error(
      "Provide problem settings with a name of up to 160 characters.",
    );
  validateProblemDefinition(page, item.space, stored);
  if (stored && item.space.dimensions === undefined)
    throw Error("A saved problem needs physical dimensions.");
  if (item.limits !== undefined)
    validateDesignLimits(
      [item.space.objective, ...(item.space.objectives ?? [])],
      item.limits,
    );
  if (item.stress !== undefined)
    return validateDesignStress(page, item.space, item.stress, stored);
}

// Reopening is structural. A broken or dimensionally changed formula can be
// repaired without discarding its previous settings. Evaluating checks it live.
export function validateEngineeringProblems(
  page: Page,
  validId: (id: unknown) => boolean,
) {
  if (page.problems === undefined) return;
  if (!Array.isArray(page.problems)) throw Error("Invalid problem collection.");
  const ids = new Set([
    ...page.regions.map((r) => r.id),
    ...page.plots.map((p) => p.id),
    ...page.contexts.map((c) => c.id),
    ...(page.dataRelations ?? []).map((r) => r.id),
    ...(page.models ?? []).map((m) => m.id),
  ]);
  const names = new Set<string>();
  for (const item of page.problems) {
    validateSettings(page, item, true);
    if (item.discoveries !== undefined)
      validateSavedDiscoveries(item.discoveries, validId);
    if (item.system !== undefined) validateSavedSystem(page, item, item.system);
    const name = item.name.trim().toLowerCase();
    if (
      !validId(item.id) ||
      !item.id.startsWith("problem-") ||
      ids.has(item.id) ||
      names.has(name)
    )
      throw Error("Use distinct engineering problem IDs and names.");
    ids.add(item.id);
    names.add(name);
  }
}

export function planEngineeringProblemEdit(
  page: Page,
  change: EngineeringProblemEdit,
) {
  const all = page.problems ?? [];
  if ("discovery" in change) return planDiscoveryEdit(page, change.discovery);
  if ("remove" in change) {
    if (!all.some((p) => p.id === change.remove))
      throw Error("Choose an existing problem to remove.");
    return {
      id: change.remove,
      problems: all.filter((p) => p.id !== change.remove),
    };
  }
  if ("system" in change) {
    const { problem: id, spec } = change.system;
    const previous = all.find((p) => p.id === id);
    if (!previous) throw Error("Choose an existing engineering problem.");
    const item = { ...previous };
    const system = saveSystem(page, previous, spec);
    if (system) item.system = system;
    else delete item.system;
    return { id, problems: all.map((p) => (p === previous ? item : p)) };
  }
  const settings = change.save;
  const stress = validateSettings(page, settings, false);
  const previous = all.find((p) => p.id === settings.id);
  if (settings.id !== undefined && !previous)
    throw Error("Choose an existing problem to update.");
  const name = settings.name.trim();
  if (
    all.some(
      (p) =>
        p !== previous && p.name.trim().toLowerCase() === name.toLowerCase(),
    )
  )
    throw Error("Choose a unique problem name.");
  const id = previous?.id ?? "problem-" + crypto.randomUUID();
  const space = structuredClone(settings.space);
  space.dimensions ??= designSpaceDimensions(page, space);
  const item: EngineeringProblem = {
    id,
    name,
    space,
    ...(stress ? { stress } : {}),
    ...(settings.limits && Object.keys(settings.limits).length
      ? { limits: { ...settings.limits } }
      : {}),
    ...(previous?.system ? { system: previous.system } : {}),
    ...(previous?.discoveries ? { discoveries: previous.discoveries } : {}),
    ...(previous?.investigations
      ? { investigations: previous.investigations }
      : {}),
  };
  if (item.system) validateSavedSystem(page, item, item.system);
  return {
    id,
    problems: previous
      ? all.map((p) => (p === previous ? item : p))
      : [...all, item],
  };
}

export function saveEngineeringProblem(
  session: RegionSession,
  settings: EngineeringProblemSettings,
): string {
  return session.editEngineeringProblem({ save: settings });
}

export function removeEngineeringProblem(
  session: RegionSession,
  id: string,
): void {
  session.editEngineeringProblem({ remove: id });
}
