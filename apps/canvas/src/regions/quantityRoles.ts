/** First-class engineering quantity roles, physical bounds, and change costs.
 *
 * Separates design choices (`decision`) from job specifications (`requirement`),
 * operating conditions (`environment`), noise parameters (`uncertain`), and
 * fixed physical constants (`constant`) so every solver respects engineering
 * intent by default.
 */
import { canVaryInput } from "./exploration.ts";
import { responseQuantity } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  invalidatedExternalOutputs,
  type Projection,
} from "./worksheetProjection.ts";
import type { Page, Region } from "./document.ts";

export const QUANTITY_ROLES = [
  "decision",
  "requirement",
  "environment",
  "uncertain",
  "constant",
] as const;

export type QuantityRole = (typeof QUANTITY_ROLES)[number];

export const QUANTITY_PROVENANCES = [
  "datasheet",
  "bench-calibrated",
  "first-principles",
  "surrogate",
  "estimate",
] as const;

export type QuantityProvenance = (typeof QUANTITY_PROVENANCES)[number];

export type QuantitySpec = {
  /** Engineering role of this quantity. */
  role?: QuantityRole;
  /** Lower physical bound in base SI units. */
  low?: number;
  /** Upper physical bound in base SI units. */
  high?: number;
  /** Relative cost of moving this variable during minimum-effort solving (> 0, default 1). */
  changeCost?: number;
  /** Evidence provenance of this input/parameter. */
  provenance?: QuantityProvenance;
  /** Optional short citation, e.g. datasheet table or bench test ID. */
  sourceNote?: string;
};

export const MIN_CHANGE_COST = 1e-6;
export const MAX_CHANGE_COST = 1e6;

const ROLE_SET = new Set<string>(QUANTITY_ROLES);
const PROVENANCE_SET = new Set<string>(QUANTITY_PROVENANCES);
const SPEC_KEYS = new Set([
  "role",
  "low",
  "high",
  "changeCost",
  "provenance",
  "sourceNote",
]);

export function isQuantityRole(value: unknown): value is QuantityRole {
  return typeof value === "string" && ROLE_SET.has(value);
}

export function isQuantityProvenance(
  value: unknown,
): value is QuantityProvenance {
  return typeof value === "string" && PROVENANCE_SET.has(value);
}

/** Structural validator used by workspace validation and external boundary parsers. */
export function isValidQuantitySpec(value: unknown): value is QuantitySpec {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!SPEC_KEYS.has(key)) return false;
  }
  if (obj.role !== undefined && !isQuantityRole(obj.role)) return false;
  if (
    obj.low !== undefined &&
    (typeof obj.low !== "number" || !Number.isFinite(obj.low))
  ) {
    return false;
  }
  if (
    obj.high !== undefined &&
    (typeof obj.high !== "number" || !Number.isFinite(obj.high))
  ) {
    return false;
  }
  if (
    obj.low !== undefined &&
    obj.high !== undefined &&
    (obj.low as number) > (obj.high as number)
  ) {
    return false;
  }
  if (
    obj.changeCost !== undefined &&
    (typeof obj.changeCost !== "number" ||
      !Number.isFinite(obj.changeCost) ||
      obj.changeCost < MIN_CHANGE_COST ||
      obj.changeCost > MAX_CHANGE_COST)
  ) {
    return false;
  }
  if (obj.provenance !== undefined && !isQuantityProvenance(obj.provenance)) {
    return false;
  }
  if (
    obj.sourceNote !== undefined &&
    (typeof obj.sourceNote !== "string" ||
      !obj.sourceNote.trim() ||
      obj.sourceNote.length > 160 ||
      /[\x00-\x1f\x7f]/.test(obj.sourceNote))
  ) {
    return false;
  }
  return true;
}

/** Validate and strip undefined keys; returns `undefined` if all metadata fields are cleared. */
export function normalizeQuantitySpec(
  spec: QuantitySpec | null | undefined,
): QuantitySpec | undefined {
  if (spec === null || spec === undefined) return undefined;
  if (typeof spec !== "object" || Array.isArray(spec)) {
    throw Error("Quantity metadata must be an object or null.");
  }
  const raw = spec as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!SPEC_KEYS.has(key)) {
      throw Error(
        `Unknown quantity metadata field "${key}". Expected role, low, high, changeCost, provenance, or sourceNote.`,
      );
    }
  }
  const out: QuantitySpec = {};
  if (raw.role !== undefined) {
    if (!isQuantityRole(raw.role)) {
      throw Error(
        `Invalid quantity role "${String(raw.role)}". Choose one of: ${QUANTITY_ROLES.join(", ")}.`,
      );
    }
    out.role = raw.role;
  }
  if (raw.low !== undefined) {
    if (typeof raw.low !== "number" || !Number.isFinite(raw.low)) {
      throw Error("Quantity lower bound must be a finite number.");
    }
    out.low = Object.is(raw.low, -0) ? 0 : raw.low;
  }
  if (raw.high !== undefined) {
    if (typeof raw.high !== "number" || !Number.isFinite(raw.high)) {
      throw Error("Quantity upper bound must be a finite number.");
    }
    out.high = Object.is(raw.high, -0) ? 0 : raw.high;
  }
  if (out.low !== undefined && out.high !== undefined && out.low > out.high) {
    throw Error(
      `Quantity lower bound (${out.low}) cannot exceed upper bound (${out.high}).`,
    );
  }
  if (raw.changeCost !== undefined) {
    if (
      typeof raw.changeCost !== "number" ||
      !Number.isFinite(raw.changeCost) ||
      raw.changeCost < MIN_CHANGE_COST ||
      raw.changeCost > MAX_CHANGE_COST
    ) {
      throw Error(
        `Quantity changeCost must be a finite number between ${MIN_CHANGE_COST} and ${MAX_CHANGE_COST}.`,
      );
    }
    out.changeCost = raw.changeCost;
  }
  if (raw.provenance !== undefined) {
    if (!isQuantityProvenance(raw.provenance)) {
      throw Error(
        `Invalid quantity provenance "${String(raw.provenance)}". Choose one of: ${QUANTITY_PROVENANCES.join(", ")}.`,
      );
    }
    out.provenance = raw.provenance;
  }
  if (raw.sourceNote !== undefined) {
    if (
      typeof raw.sourceNote !== "string" ||
      !raw.sourceNote.trim() ||
      raw.sourceNote.length > 160 ||
      /[\x00-\x1f\x7f]/.test(raw.sourceNote)
    ) {
      throw Error("Quantity sourceNote must be text of 1–160 characters.");
    }
    out.sourceNote = raw.sourceNote.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function quantityRoleLabel(role: QuantityRole | undefined): string {
  switch (role) {
    case "decision":
      return "Decision";
    case "requirement":
      return "Requirement";
    case "environment":
      return "Environment";
    case "uncertain":
      return "Uncertain";
    case "constant":
      return "Constant";
    default:
      return "Unassigned";
  }
}

/** Collect region IDs overridden by any non-original operating corner. */
export function collectCornerOverrideIds(
  page: Page,
  allScenarios: boolean,
): Set<string> {
  const overrides = new Set<string>();
  if (allScenarios && page.contexts.length > 1) {
    for (const ctx of page.contexts) {
      if (ctx.id === "original") continue;
      for (const k of Object.keys(ctx.overrides)) overrides.add(k);
    }
  }
  return overrides;
}

/** Effective engineering role of a region.
 * Explicit `region.quantity.role` wins; legacy `region.requirement === true` maps
 * to `"requirement"`; corner-overridden inputs infer `"environment"`; untagged
 * inputs return `undefined` (eligible for solvers for backward compatibility). */
export function effectiveQuantityRole(
  region: Region | undefined,
  cornerOverrides?: ReadonlySet<string>,
): QuantityRole | undefined {
  if (!region) return undefined;
  if (region.quantity?.role !== undefined) return region.quantity.role;
  if (region.requirement === true) return "requirement";
  if (cornerOverrides?.has(region.id)) return "environment";
  return undefined;
}

/** True when a solver may adjust this quantity as a free design variable.
 * Untagged quantities (`undefined`) remain eligible for backward compatibility. */
export function isRoleSolverAdjustable(
  role: QuantityRole | undefined,
): boolean {
  return role === undefined || role === "decision";
}

export function regionByIdMap(page: Page): Map<string, Region> {
  return new Map(page.regions.map((r) => [r.id, r]));
}

/** Check if an input ID may be varied by solvers under the document's quantity roles. */
export function canSolverVaryInput(
  page: Page,
  p: Projection,
  id: string,
  options?: {
    cornerOverrides?: ReadonlySet<string>;
    allowNonDecisionInputs?: boolean;
  },
): boolean {
  if (!canVaryInput(page, p, id)) return false;
  if (options?.allowNonDecisionInputs) return true;
  const region = page.regions.find((r) => r.id === id);
  const role = effectiveQuantityRole(region, options?.cornerOverrides);
  return isRoleSolverAdjustable(role);
}

export type ResolvedBounds = {
  lo: number;
  hi: number;
  source: "explicit" | "quantity" | "scale";
};

/** Resolve search bounds for one input with precedence:
 * 1. Explicit per-request `bounds[id]`
 * 2. Persisted `region.quantity.low` / `region.quantity.high`
 * 3. Fallback `boundsScale` envelope around `x0`. */
export function resolveQuantityBounds(
  region: Region | undefined,
  x0: number,
  scale: number,
  boundsScale: number,
  explicit?: readonly [number, number],
): ResolvedBounds {
  const defaultLo = x0 > 0 ? x0 / boundsScale : x0 - scale * (boundsScale - 1);
  const defaultHi = x0 > 0 ? x0 * boundsScale : x0 + scale * (boundsScale - 1);

  if (explicit) {
    return { lo: explicit[0], hi: explicit[1], source: "explicit" };
  }
  const qLow = region?.quantity?.low;
  const qHigh = region?.quantity?.high;
  if (qLow !== undefined || qHigh !== undefined) {
    const lo =
      qLow !== undefined
        ? qLow
        : qHigh !== undefined
          ? Math.min(defaultLo, qHigh)
          : defaultLo;
    const hi =
      qHigh !== undefined
        ? qHigh
        : qLow !== undefined
          ? Math.max(defaultHi, qLow)
          : defaultHi;
    return { lo, hi, source: "quantity" };
  }
  return { lo: defaultLo, hi: defaultHi, source: "scale" };
}

export type ResolvedDecisionVar = {
  id: string;
  name: string;
  role: QuantityRole | undefined;
  changeCost: number;
  x0: number;
  scale: number;
  lo: number;
  hi: number;
  boundsSource: ResolvedBounds["source"];
  uLo: number;
  uHi: number;
  unit: string;
  fromBase: (v: number) => number;
};

export type ExcludedQuantityInfo = {
  id: string;
  name: string;
  role: QuantityRole;
  /** Set when something other than the role excludes the input. */
  reason?: string;
};

export type DecisionDiscoveryResult = {
  vars: ResolvedDecisionVar[];
  excluded: ExcludedQuantityInfo[];
  cornerOverrides: Set<string>;
};

/** Discover and validate solver decision variables from explicit `inputIds` or
 * upstream constraint/objective/live-panel ancestors, enforcing quantity roles,
 * stored bounds, and change costs consistently across all solvers. */
export function resolveSolverDecisionVariables(
  page: Page,
  p: Projection,
  options: {
    inputIds?: readonly string[];
    objectiveId?: string;
    liveReferencedIds?: Iterable<string>;
    allScenarios?: boolean;
    boundsScale: number;
    explicitBounds?: Readonly<Record<string, readonly [number, number]>>;
    excludeIds?: ReadonlySet<string>;
    allowNonDecisionInputs?: boolean;
    maxVars?: number;
    callerLabel?: string;
  },
): DecisionDiscoveryResult {
  const caller = options.callerLabel ?? "Solver";
  const maxVars = options.maxVars ?? 32;
  const cornerOverrides = collectCornerOverrideIds(
    page,
    options.allScenarios !== false,
  );
  const byId = regionByIdMap(page);
  const excluded: ExcludedQuantityInfo[] = [];

  // A stored result covers one set of inputs, so a solver cannot move them.
  const feedsExternalTool = (id: string) =>
    invalidatedExternalOutputs(p.external, [id]).size > 0;

  let chosenIds: string[];
  if (options.inputIds && options.inputIds.length > 0) {
    const deduped = [...new Set(options.inputIds)];
    for (const id of deduped) {
      if (!canVaryInput(page, p, id)) {
        throw Error(`${caller} input (${id}) must be an editable quantity.`);
      }
      if (feedsExternalTool(id))
        throw Error(
          `${caller} cannot vary "${p.statements.get(id)?.name ?? id}" because it feeds an external tool whose stored result covers only the present inputs. Use multi-fidelity, or run the tool at another value.`,
        );
      if (!options.allowNonDecisionInputs) {
        const region = byId.get(id);
        const explicitRole =
          region?.quantity?.role ??
          (region?.requirement === true ? "requirement" : undefined);
        if (
          explicitRole !== undefined &&
          !isRoleSolverAdjustable(explicitRole)
        ) {
          const name = p.statements.get(id)?.name ?? id;
          throw Error(
            `${caller} cannot vary "${name}" (${id}) because its role is "${explicitRole}". Change its role to "decision" or pass allowNonDecisionInputs: true to override.`,
          );
        }
      }
    }
    chosenIds = deduped.slice(0, maxVars);
  } else {
    const candidateSet = new Set<string>();
    if (options.objectiveId) {
      candidateSet.add(options.objectiveId);
      for (const a of ancestors(p, options.objectiveId)) candidateSet.add(a);
    }
    for (const r of page.regions) {
      if (p.kinds[r.id] !== "constraint" || p.errors.has(r.id)) continue;
      const st = p.statements.get(r.id);
      const subjId = st
        ? (p.bindings[r.id]?.[st.name] ?? p.sources[st.name]?.[0])
        : undefined;
      for (const a of ancestors(p, r.id)) candidateSet.add(a);
      if (subjId) {
        candidateSet.add(subjId);
        for (const a of ancestors(p, subjId)) candidateSet.add(a);
      }
    }
    if (options.liveReferencedIds) {
      for (const refId of options.liveReferencedIds) {
        candidateSet.add(refId);
        for (const a of ancestors(p, refId)) candidateSet.add(a);
      }
    }

    const eligible: string[] = [];
    const cornerOnlyFallback: string[] = [];
    // A sizing closure computes its own input; a solver must not choose it too.
    const closureInputs = new Set(
      (page.closures ?? [])
        .filter((c) => c.enabled !== false)
        .map((c) => c.inputId),
    );
    for (const id of candidateSet) {
      if (options.excludeIds?.has(id) || closureInputs.has(id)) continue;
      if (!canVaryInput(page, p, id)) continue;
      if (feedsExternalTool(id)) {
        excluded.push({
          id,
          name: p.statements.get(id)?.name ?? id,
          role: "decision",
          reason: "feeds an external tool; use multi-fidelity to vary it",
        });
        continue;
      }
      const region = byId.get(id);
      const explicitRole =
        region?.quantity?.role ??
        (region?.requirement === true ? "requirement" : undefined);
      if (explicitRole !== undefined) {
        if (isRoleSolverAdjustable(explicitRole)) {
          eligible.push(id);
        } else {
          excluded.push({
            id,
            name: p.statements.get(id)?.name ?? id,
            role: explicitRole,
          });
        }
        continue;
      }
      // Untagged legacy input: skip corner overrides by default, record as environment
      if (cornerOverrides.has(id)) {
        cornerOnlyFallback.push(id);
        excluded.push({
          id,
          name: p.statements.get(id)?.name ?? id,
          role: "environment",
        });
      } else {
        eligible.push(id);
      }
    }

    // Legacy fallback: only fall back to untagged corner-overridden inputs when
    // no explicit non-decision roles exist and no other editable input was found.
    const hasExplicitRoleRestriction = excluded.some((e) => {
      const reg = byId.get(e.id);
      return reg?.quantity?.role !== undefined || reg?.requirement === true;
    });
    const selected =
      eligible.length > 0
        ? eligible
        : hasExplicitRoleRestriction
          ? []
          : cornerOnlyFallback;
    chosenIds = selected.slice(0, maxVars);
  }

  const vars: ResolvedDecisionVar[] = [];
  for (const id of chosenIds) {
    const st = p.statements.get(id);
    const q = responseQuantity(p, id);
    if (!st || !q || !Number.isFinite(q.value)) continue;
    const region = byId.get(id);
    const role = effectiveQuantityRole(region, cornerOverrides);
    const u = worksheetInputUnit(st, q);
    const x0 = q.value;
    const scale = Math.max(Math.abs(x0), 1e-6);
    const resolved = resolveQuantityBounds(
      region,
      x0,
      scale,
      options.boundsScale,
      options.explicitBounds?.[id],
    );
    const changeCost = region?.quantity?.changeCost ?? 1.0;
    vars.push({
      id,
      name: st.name,
      role,
      changeCost,
      x0,
      scale,
      lo: resolved.lo,
      hi: resolved.hi,
      boundsSource: resolved.source,
      uLo: (resolved.lo - x0) / scale,
      uHi: (resolved.hi - x0) / scale,
      unit: u.label && u.label !== "1" ? u.label : "",
      fromBase: u.fromBase,
    });
  }

  return { vars, excluded, cornerOverrides };
}
