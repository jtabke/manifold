/** Semantic symbol indexing and reference resolution for Manifold System DSL. */
import type { Page } from "./document.ts";
import { modelContents, modelParent, type NestedModel } from "./models.ts";
import { slugifyId } from "./systemDslParser.ts";
import { project } from "./worksheetProjection.ts";

export function modelMatchesSegment(
  model: NestedModel,
  segment: string,
): boolean {
  const segLow = segment.toLowerCase();
  const segHyphen = segLow.replace(/_/g, "-");
  const segSlug = slugifyId(segment, "");
  return (
    model.id === segment ||
    model.id === segHyphen ||
    model.id === `model-${segHyphen}` ||
    model.componentOrigin?.instance?.toLowerCase() === segLow ||
    model.name.toLowerCase() === segLow ||
    Boolean(segSlug && slugifyId(model.name, "") === segSlug)
  );
}

function collectSymbolMatches(
  page: Page,
  ref: string,
): { ids: string[]; descriptions: string[] } {
  const trimmed = ref.trim();
  if (!trimmed) return { ids: [], descriptions: [] };

  const regionById = new Map(page.regions.map((r) => [r.id, r]));

  // 1. Direct region ID match
  if (regionById.has(trimmed)) {
    return { ids: [trimmed], descriptions: [trimmed] };
  }

  const clean = trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
  if (!clean) return { ids: [], descriptions: [] };

  const projection = project(page, "original");
  const allModels = page.models ?? [];

  // 2. Hierarchical path: e.g. `thermal.t_j` or `pod1.temp_steady` or `outer.inner.x`
  if (clean.includes(".")) {
    const parts = clean.split(".").map((p) => p.trim());
    if (parts.some((p) => !p)) return { ids: [], descriptions: [] };
    const modelSegments = parts.slice(0, -1);
    const leaf = parts[parts.length - 1];

    // Walk nested model chain starting from models matching first segment
    let candidates = allModels.filter((m) =>
      modelMatchesSegment(m, modelSegments[0]),
    );
    for (let depth = 1; depth < modelSegments.length; depth++) {
      const seg = modelSegments[depth];
      candidates = candidates.flatMap((parent) =>
        allModels.filter(
          (child) =>
            parent.members.includes(child.id) &&
            modelMatchesSegment(child, seg),
        ),
      );
    }

    const found = new Map<string, string>();
    for (const model of candidates) {
      const inside = modelContents(page, model.members);
      // Direct componentOrigin row lookup (e.g. `pod1.temp_steady` -> region for `pod1_temp_steady`)
      const originRow = model.componentOrigin?.rows[leaf];
      if (originRow && inside.has(originRow)) {
        found.set(originRow, `${model.name}.${leaf} (${originRow})`);
      }
      // Statement name lookup inside model
      const prefix = model.componentOrigin?.instance;
      for (const rid of inside) {
        const stmt = projection.statements.get(rid);
        if (
          stmt?.relation === "=" &&
          !stmt.anonymous &&
          (stmt.name === leaf || (prefix && stmt.name === `${prefix}_${leaf}`))
        ) {
          found.set(rid, `${model.name}.${stmt.name} (${rid})`);
        }
        if (regionById.get(rid)?.indexedBinding?.name === leaf) {
          found.set(rid, `${model.name}.${leaf} (${rid})`);
        }
      }
    }
    return { ids: [...found.keys()], descriptions: [...found.values()] };
  }

  // 3. Unqualified symbol name: look up authoritative definitions first
  const sources = projection.sources[clean] ?? [];
  if (sources.length > 0) {
    return {
      ids: [...sources],
      descriptions: sources.map((id) => {
        const parentId = modelParent(page, id);
        const parent = parentId
          ? allModels.find((m) => m.id === parentId)
          : undefined;
        return parent ? `${parent.name}.${clean} (${id})` : `${clean} (${id})`;
      }),
    };
  }

  // 4. Fallback: check local symbols in scoped component instances (componentOrigin.rows)
  const scopedFound = new Map<string, string>();
  for (const model of allModels) {
    const rid = model.componentOrigin?.rows[clean];
    if (rid && regionById.has(rid)) {
      const label = model.componentOrigin?.instance || model.name;
      scopedFound.set(rid, `${label}.${clean} (${rid})`);
    }
  }
  return {
    ids: [...scopedFound.keys()],
    descriptions: [...scopedFound.values()],
  };
}

/** Resolve `@symbol`, `subsystem.symbol`, or raw region IDs to an exact region ID.
 * Returns `null` if missing or ambiguous. */
export function resolveSymbolReference(page: Page, ref: string): string | null {
  const { ids } = collectSymbolMatches(page, ref);
  return ids.length === 1 ? ids[0] : null;
}

/** Resolve `@symbol`, `subsystem.symbol`, or raw region IDs to an exact region ID,
 * throwing a detailed error if missing or ambiguous (listing all candidate matches). */
export function resolveSymbolReferenceStrict(page: Page, ref: string): string {
  const { ids, descriptions } = collectSymbolMatches(page, ref);
  if (ids.length === 1) return ids[0];
  if (ids.length > 1) {
    throw Error(
      `Ambiguous symbol reference "${ref}" matches ${ids.length} regions: ${descriptions.join(", ")}. Qualify with a subsystem path or exact region ID.`,
    );
  }
  throw Error(`Unresolved symbol reference "${ref}" on workspace.`);
}
