/** Canonical, deterministic exporter from a Manifold Page to Declarative System DSL. */
import type { Page, Point, Region } from "./document.ts";
import { modelContents, modelParent, type NestedModel } from "./models.ts";
import { positions } from "./pageLayout.ts";
import {
  DSL_IDENT_RE,
  escapeDslString,
  isExportableRegion,
  normalizeMathText,
  slugifyId,
  stripAssignmentLhs,
  uniqueSlug,
} from "./systemDslParser.ts";
import { effective, project } from "./worksheetProjection.ts";

export type ExportDslOptions = {
  includeIds?: boolean;
  includeLayout?: boolean;
};

const UUID_MODEL_RE =
  /^model-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_CLOSURE_RE =
  /^closure-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function modelSlugForExport(
  model: NestedModel,
  usedSlugs: Set<string>,
): string {
  if (
    model.componentOrigin?.instance &&
    DSL_IDENT_RE.test(model.componentOrigin.instance) &&
    !usedSlugs.has(model.componentOrigin.instance)
  ) {
    usedSlugs.add(model.componentOrigin.instance);
    return model.componentOrigin.instance;
  }
  if (!UUID_MODEL_RE.test(model.id) && DSL_IDENT_RE.test(model.id)) {
    return uniqueSlug(model.id, usedSlugs);
  }
  return uniqueSlug(slugifyId(model.name, "subsystem"), usedSlugs);
}

/** Deterministic Kahn topological sort with tie-breaking and cyclic fallback. */
function topologicalSort<T>(
  items: readonly T[],
  getId: (item: T) => string,
  getDeps: (item: T) => Iterable<string>,
  compare: (a: T, b: T) => number,
): T[] {
  const byId = new Map(items.map((item) => [getId(item), item]));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const item of items) {
    const id = getId(item);
    inDegree.set(id, 0);
    dependents.set(id, []);
  }
  for (const item of items) {
    const id = getId(item);
    const deps = new Set<string>();
    for (const dep of getDeps(item)) {
      if (dep !== id && byId.has(dep)) deps.add(dep);
    }
    inDegree.set(id, deps.size);
    for (const dep of deps) {
      dependents.get(dep)!.push(id);
    }
  }

  const ready = items
    .filter((item) => (inDegree.get(getId(item)) ?? 0) === 0)
    .sort(compare);
  const ordered: T[] = [];

  while (ready.length > 0) {
    const current = ready.shift()!;
    ordered.push(current);
    for (const nextId of dependents.get(getId(current)) ?? []) {
      const deg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) {
        ready.push(byId.get(nextId)!);
        ready.sort(compare);
      }
    }
  }

  if (ordered.length < items.length) {
    const placed = new Set(ordered.map(getId));
    ordered.push(
      ...items.filter((item) => !placed.has(getId(item))).sort(compare),
    );
  }
  return ordered;
}

function formatAnnotations(
  unit: string | undefined,
  id: string | undefined,
  at: Point | undefined,
  options: ExportDslOptions,
): string {
  const parts: string[] = [];
  if (unit) parts.push(`@unit(${unit})`);
  if (options.includeIds && id) parts.push(`@id(${id})`);
  if (options.includeLayout && at) {
    parts.push(`@at(${Math.round(at.x)}, ${Math.round(at.y)})`);
  }
  return parts.length ? " " + parts.join(" ") : "";
}

/** Export a Manifold Page into deterministic, canonical, Git-diffable Declarative System DSL. */
export function exportPageToDsl(
  page: Page,
  options: ExportDslOptions = {},
): string {
  const origRegions = effective(page, "original");
  const regionById = new Map(origRegions.map((r) => [r.id, r]));
  const proj = project(page, "original");
  const pos = positions(page);
  const allModels = page.models ?? [];
  const modelById = new Map(allModels.map((m) => [m.id, m]));

  // Map each model ID to a stable canonical slug
  const usedModelSlugs = new Set<string>();
  const modelSlug = new Map<string, string>();
  const sortedAllModels = [...allModels].sort(
    (a, b) =>
      slugifyId(a.name).localeCompare(slugifyId(b.name)) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  for (const m of sortedAllModels) {
    modelSlug.set(m.id, modelSlugForExport(m, usedModelSlugs));
  }

  // Map region ID -> canonical DSL reference (symbol or subsystem.symbol if duplicated)
  const regionSymbolRef = (rid: string): string => {
    const stmt = proj.statements.get(rid);
    if (!stmt || stmt.anonymous) return rid;
    if ((proj.sources[stmt.name]?.length ?? 0) === 1) return stmt.name;
    const parentId = modelParent(page, rid);
    if (parentId && modelSlug.has(parentId)) {
      return `${modelSlug.get(parentId)}.${stmt.name}`;
    }
    return rid;
  };

  const compareBySymbolText = (a: Region, b: Region) =>
    (proj.statements.get(a.id)?.name ?? a.text).localeCompare(
      proj.statements.get(b.id)?.name ?? b.text,
    ) || a.text.localeCompare(b.text);

  const compareBySymbolId = (a: Region, b: Region) =>
    (proj.statements.get(a.id)?.name ?? a.id).localeCompare(
      proj.statements.get(b.id)?.name ?? b.id,
    ) || a.text.localeCompare(b.text);

  const emitRegionLines = (
    regions: readonly Region[],
    indent: string,
  ): string[] => {
    const exportable = regions.filter(
      (r) => isExportableRegion(r) && r.text.trim().length > 0,
    );
    const notes: Region[] = [];
    const inputs: Region[] = [];
    const eqs: Region[] = [];
    const checks: Region[] = [];

    for (const r of exportable) {
      const kind = proj.kinds[r.id];
      const stmt = proj.statements.get(r.id);
      if (kind === "note") notes.push(r);
      else if (kind === "constraint" || (stmt && stmt.relation !== "="))
        checks.push(r);
      else if (kind === "quantity") inputs.push(r);
      else if (stmt && stmt.relation === "=") eqs.push(r);
      else notes.push(r);
    }

    notes.sort((a, b) => {
      const pa = pos[a.id];
      const pb = pos[b.id];
      return (
        (pa?.y ?? 0) - (pb?.y ?? 0) ||
        (pa?.x ?? 0) - (pb?.x ?? 0) ||
        a.text.localeCompare(b.text)
      );
    });
    inputs.sort(compareBySymbolText);
    const orderedEqs = topologicalSort(
      eqs,
      (r) => r.id,
      (r) => Object.values(proj.bindings[r.id] ?? {}),
      compareBySymbolId,
    );
    checks.sort(compareBySymbolText);

    const lines: string[] = [];
    for (const r of notes) {
      const ann = formatAnnotations(undefined, r.id, pos[r.id], options);
      lines.push(`${indent}note ${escapeDslString(r.text)}${ann}`);
    }
    if (notes.length && (inputs.length || orderedEqs.length || checks.length)) {
      lines.push("");
    }
    for (const r of inputs) {
      const ann = formatAnnotations(r.displayUnit, r.id, pos[r.id], options);
      lines.push(`${indent}input ${normalizeMathText(r.text)}${ann}`);
    }
    for (const r of orderedEqs) {
      const ann = formatAnnotations(r.displayUnit, r.id, pos[r.id], options);
      lines.push(`${indent}eq ${normalizeMathText(r.text)}${ann}`);
    }
    for (const r of checks) {
      const ann = formatAnnotations(undefined, r.id, pos[r.id], options);
      lines.push(`${indent}check ${r.text.trim()}${ann}`);
    }
    return lines;
  };

  const sortModelsCanonically = (
    models: readonly NestedModel[],
  ): NestedModel[] => {
    const insideById = new Map(
      models.map((m) => [m.id, modelContents(page, m.members)]),
    );
    return topologicalSort(
      models,
      (m) => m.id,
      (m) => {
        const inside = insideById.get(m.id)!;
        const deps: string[] = [];
        for (const rid of inside) {
          for (const src of Object.values(proj.bindings[rid] ?? {})) {
            if (inside.has(src)) continue;
            for (const other of models) {
              if (other.id !== m.id && insideById.get(other.id)!.has(src)) {
                deps.push(other.id);
              }
            }
          }
        }
        return deps;
      },
      (a, b) =>
        (modelSlug.get(a.id) ?? a.id).localeCompare(
          modelSlug.get(b.id) ?? b.id,
        ) || a.name.localeCompare(b.name),
    );
  };

  const emitModelBlock = (model: NestedModel, indent: string): string[] => {
    const slug = modelSlug.get(model.id)!;
    const foldedFlag = model.presentation?.folded ? " folded" : "";
    const modelAt = page.layout[model.id] ?? model.presentation?.at;
    const ann = formatAnnotations(undefined, model.id, modelAt, options);
    const header = `${indent}subsystem ${slug} ${escapeDslString(model.name)}${foldedFlag}${ann} {`;
    const innerIndent = indent + "  ";
    const bodyLines: string[] = [];

    const directRegions = model.members
      .map((id) => regionById.get(id))
      .filter((r): r is Region => !!r);
    bodyLines.push(...emitRegionLines(directRegions, innerIndent));

    // Nested child subsystems
    const childModels = sortModelsCanonically(
      model.members
        .map((id) => modelById.get(id))
        .filter((m): m is NestedModel => !!m),
    );
    for (const child of childModels) {
      if (bodyLines.length) bodyLines.push("");
      bodyLines.push(...emitModelBlock(child, innerIndent));
    }

    // Polymorphic physics variants
    if (model.variants?.length) {
      const sortedVariants = [...model.variants].sort((a, b) =>
        a.id.localeCompare(b.id),
      );
      // Emit `active` only when the active variant's equations actually match current baseline texts
      const activeV = model.activeVariant
        ? sortedVariants.find((v) => v.id === model.activeVariant)
        : undefined;
      const activeMatchesBaseline =
        !!activeV &&
        Object.entries(activeV.equations).every(([rid, eqText]) => {
          const cur = regionById.get(rid);
          return (
            !!cur && normalizeMathText(cur.text) === normalizeMathText(eqText)
          );
        });

      for (const v of sortedVariants) {
        const isAct = activeMatchesBaseline && v.id === model.activeVariant;
        bodyLines.push(
          `${innerIndent}variant ${v.id} ${escapeDslString(v.name)}${isAct ? " active" : ""} {`,
        );
        if (v.description?.trim()) {
          bodyLines.push(
            `${innerIndent}  description ${escapeDslString(v.description.trim())}`,
          );
        }
        const eqEntries = Object.entries(v.equations)
          .map(([rid, text]) => ({
            symbol: proj.statements.get(rid)?.name ?? rid,
            text: normalizeMathText(text),
          }))
          .sort(
            (a, b) =>
              a.symbol.localeCompare(b.symbol) || a.text.localeCompare(b.text),
          );
        for (const entry of eqEntries) {
          bodyLines.push(`${innerIndent}  ${entry.text}`);
        }
        bodyLines.push(`${innerIndent}}`);
      }
    }

    return [header, ...bodyLines, `${indent}}`];
  };

  const sections: string[] = [];

  if (page.title?.trim()) {
    sections.push(`workspace ${escapeDslString(page.title.trim())}`);
  }

  // Top-level regions (not owned by any NestedModel)
  const ownedIds = new Set(allModels.flatMap((m) => m.members));
  const topLines = emitRegionLines(
    origRegions.filter((r) => !ownedIds.has(r.id)),
    "",
  );
  if (topLines.length) {
    sections.push(topLines.join("\n"));
  }

  // Top-level subsystems
  for (const m of sortModelsCanonically(
    allModels.filter((m) => !ownedIds.has(m.id)),
  )) {
    sections.push(emitModelBlock(m, "").join("\n"));
  }

  // Operating corners (`page.contexts` beyond `original`)
  const cornerContexts = page.contexts
    .filter((c) => c.id !== "original")
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const usedCornerSlugs = new Set<string>();
  for (const ctx of cornerContexts) {
    const overrideEntries = effective(page, ctx.id)
      .filter((r) => {
        if (!isExportableRegion(r) || proj.kinds[r.id] !== "quantity") {
          return false;
        }
        const orig = regionById.get(r.id);
        return (
          !!orig && normalizeMathText(r.text) !== normalizeMathText(orig.text)
        );
      })
      .map((r) => ({
        ref: regionSymbolRef(r.id),
        text: normalizeMathText(r.text),
      }))
      .sort((a, b) => a.ref.localeCompare(b.ref));
    if (!overrideEntries.length) continue;
    const slug = uniqueSlug(slugifyId(ctx.label, "corner"), usedCornerSlugs);
    const actFlag = page.active === ctx.id ? " active" : "";
    const ann = formatAnnotations(undefined, ctx.id, undefined, options);
    sections.push(
      [
        `corner ${slug} ${escapeDslString(ctx.label)}${actFlag}${ann} {`,
        ...overrideEntries.map(
          (e) => `  ${e.ref} = ${stripAssignmentLhs(e.text)}`,
        ),
        "}",
      ].join("\n"),
    );
  }

  // Sizing closures (`page.closures`)
  const closures = [...(page.closures ?? [])].sort((a, b) => {
    const ka = a.name ?? a.id;
    const kb = b.name ?? b.id;
    return (
      ka.localeCompare(kb) ||
      regionSymbolRef(a.inputId).localeCompare(regionSymbolRef(b.inputId)) ||
      regionSymbolRef(a.targetId).localeCompare(regionSymbolRef(b.targetId))
    );
  });
  const usedClosureSlugs = new Set<string>();
  for (const loop of closures) {
    const slugSource =
      loop.name && DSL_IDENT_RE.test(loop.name)
        ? loop.name
        : !UUID_CLOSURE_RE.test(loop.id) && DSL_IDENT_RE.test(loop.id)
          ? loop.id
          : slugifyId(loop.name ?? loop.id, "closure");
    const slug = uniqueSlug(slugSource, usedClosureSlugs);
    const namePart =
      loop.name && loop.name !== slug ? ` ${escapeDslString(loop.name)}` : "";
    const disabledPart = loop.enabled === false ? " disabled" : "";
    const ann = formatAnnotations(undefined, loop.id, undefined, options);
    const opts: string[] = [];
    if (loop.tolerance !== undefined) opts.push(`tol ${loop.tolerance}`);
    if (loop.maxIterations !== undefined)
      opts.push(`max ${loop.maxIterations}`);
    if (loop.damping !== undefined) opts.push(`damping ${loop.damping}`);
    const optTail = opts.length ? " " + opts.join(" ") : "";
    sections.push(
      [
        `closure ${slug}${namePart}${disabledPart}${ann} {`,
        `  guess ${regionSymbolRef(loop.inputId)} -> target ${regionSymbolRef(loop.targetId)}${optTail}`,
        "}",
      ].join("\n"),
    );
  }

  return sections.join("\n\n") + (sections.length ? "\n" : "");
}
