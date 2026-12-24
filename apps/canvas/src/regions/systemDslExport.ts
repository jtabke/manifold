/** Canonical, deterministic exporter from a Manifold Page to Declarative System DSL. */
import type { CatalogSynthesizerSpec } from "./catalogSynthesizer.ts";
import { readCsv } from "./dataSources.ts";
import type { Page, Point, QuantitySpec, Region } from "./document.ts";
import type { ExternalComputeNodeSpec } from "./externalCompute.ts";
import type { MissionProfileSpec } from "./missionProfile.ts";
import { modelContents, modelParent, type NestedModel } from "./models.ts";
import { positions } from "./pageLayout.ts";
import type { BlueprintSpec } from "./parametricBlueprint.ts";
import {
  DSL_IDENT_RE,
  escapeDslString,
  formatCsvCell,
  isExportableRegion,
  normalizeMathText,
  slugifyId,
  stripAssignmentLhs,
  uniqueSlug,
} from "./systemDslParser.ts";
import { formatMissionBody } from "./systemDslMission.ts";
import { formatNetworkDsl } from "./systemDslNetwork.ts";
import { effective, project } from "./worksheetProjection.ts";

export type ExportDslOptions = {
  includeIds?: boolean;
  includeLayout?: boolean;
};

const UUID_MODEL_RE =
  /^model-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_CLOSURE_RE =
  /^closure-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_ANY_RE =
  /^(?:[a-z]+-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function panelSlugBase(
  panelId: string,
  title: string,
  fallback: string,
): string {
  if (!UUID_ANY_RE.test(panelId) && DSL_IDENT_RE.test(panelId)) {
    return panelId;
  }
  return slugifyId(title, fallback);
}

function formatDslNum(n: number): string {
  return String(Object.is(n, -0) ? 0 : n);
}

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
  quantity?: QuantitySpec,
): string {
  const parts: string[] = [];
  if (unit) parts.push(`@unit(${unit})`);
  if (quantity?.role) parts.push(`@role(${quantity.role})`);
  if (quantity?.low !== undefined || quantity?.high !== undefined) {
    const lo = quantity.low !== undefined ? formatDslNum(quantity.low) : "*";
    const hi = quantity.high !== undefined ? formatDslNum(quantity.high) : "*";
    parts.push(`@bounds(${lo}, ${hi})`);
  }
  if (quantity?.changeCost !== undefined) {
    parts.push(`@cost(${formatDslNum(quantity.changeCost)})`);
  }
  if (quantity?.provenance) {
    parts.push(`@provenance(${quantity.provenance})`);
  }
  if (quantity?.sourceNote) {
    parts.push(`@source(${escapeDslString(quantity.sourceNote)})`);
  }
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

  const atSymbolRef = (rid: string): string => `@${regionSymbolRef(rid)}`;

  const constraintSymbolRef = (rid: string): string => {
    const stmt = proj.statements.get(rid);
    if (!stmt || stmt.relation === "=") return `@${rid}`;
    const allMatching = origRegions.filter((r) => {
      const s = proj.statements.get(r.id);
      return s && s.relation !== "=" && s.name === stmt.name;
    });
    if (allMatching.length === 1) return `@${stmt.name}`;
    const parentId = modelParent(page, rid);
    if (parentId && modelSlug.has(parentId)) {
      const inParent = allMatching.filter(
        (r) => modelParent(page, r.id) === parentId,
      );
      if (inParent.length === 1) {
        return `@${modelSlug.get(parentId)}.${stmt.name}`;
      }
    }
    return `@${rid}`;
  };

  const formatValOrRef = (
    id: string | undefined,
    num: number | undefined,
  ): string | undefined => {
    if (id !== undefined) return atSymbolRef(id);
    if (num !== undefined) return formatDslNum(num);
    return undefined;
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
      const ann = formatAnnotations(
        r.displayUnit,
        r.id,
        pos[r.id],
        options,
        r.quantity,
      );
      lines.push(`${indent}input ${normalizeMathText(r.text)}${ann}`);
    }
    for (const r of orderedEqs) {
      const ann = formatAnnotations(
        r.displayUnit,
        r.id,
        pos[r.id],
        options,
        r.quantity,
      );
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

  // Persisted conservation networks (`page.networks`)
  const networks = [...(page.networks ?? [])].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  for (const net of networks) {
    sections.push(formatNetworkDsl(net, atSymbolRef));
  }

  // Embedded CSV catalogs (`region.data`)
  const csvRegions = origRegions
    .filter(
      (r): r is Region & { data: NonNullable<Region["data"]> } => !!r.data,
    )
    .sort(
      (a, b) =>
        slugifyId(a.data.name, "catalog").localeCompare(
          slugifyId(b.data.name, "catalog"),
        ) ||
        a.data.name.localeCompare(b.data.name) ||
        a.id.localeCompare(b.id),
    );
  const usedCatalogSlugs = new Set<string>();
  const catalogSlugById = new Map<string, string>();
  for (const r of csvRegions) {
    const slug = uniqueSlug(
      slugifyId(r.data.name, "catalog"),
      usedCatalogSlugs,
    );
    catalogSlugById.set(r.id, slug);
    const table = readCsv(r.data);
    const ann = formatAnnotations(undefined, r.id, pos[r.id], options);
    const allCells = [table.headers, ...table.rows];
    const canTripleQuote =
      allCells.every((row) =>
        row.every((c) => !/[\r\n]/.test(c) && !c.includes('"""')),
      ) && allCells.every((row) => !/^\s/.test(formatCsvCell(row[0] ?? "")));

    if (canTripleQuote) {
      const csvLines = [
        table.headers.map(formatCsvCell).join(","),
        ...table.rows.map((row) => row.map(formatCsvCell).join(",")),
      ];
      sections.push(
        [
          `catalog ${slug} ${escapeDslString(r.data.name)}${ann} {`,
          '  csv """',
          ...csvLines.map((l) => `    ${l}`),
          '  """',
          "}",
        ].join("\n"),
      );
    } else {
      sections.push(
        [
          `catalog ${slug} ${escapeDslString(r.data.name)}${ann} {`,
          `  headers ${table.headers.map(escapeDslString).join(", ")}`,
          ...table.rows.map(
            (row) => `  row ${row.map(escapeDslString).join(", ")}`,
          ),
          "}",
        ].join("\n"),
      );
    }
  }

  // LiveView multi-domain panels: blueprint, state-space ode, synthesizer bom
  type PanelEntry<T> = {
    region: Region;
    panelId: string;
    title: string;
    slugBase: string;
    spec: T;
  };
  const blueprintPanels: PanelEntry<BlueprintSpec>[] = [];
  const odePanels: PanelEntry<MissionProfileSpec>[] = [];
  const missionPanels: PanelEntry<MissionProfileSpec>[] = [];
  const bomPanels: PanelEntry<CatalogSynthesizerSpec>[] = [];
  const externalPanels: PanelEntry<ExternalComputeNodeSpec>[] = [];

  for (const r of origRegions) {
    if (!r.liveView) continue;
    for (const panel of r.liveView.panels) {
      const panelTitle = (panel.title ?? r.liveView.title).trim();
      if (panel.kind === "blueprint") {
        blueprintPanels.push({
          region: r,
          panelId: panel.id,
          title: panelTitle,
          slugBase: panelSlugBase(panel.id, panelTitle, "blueprint"),
          spec: panel.blueprint,
        });
      } else if (panel.kind === "mission") {
        const isOde = panel.mission.mode === "state-space";
        (isOde ? odePanels : missionPanels).push({
          region: r,
          panelId: panel.id,
          title: panelTitle,
          slugBase: panelSlugBase(
            panel.id,
            panelTitle,
            isOde ? "ode" : "mission",
          ),
          spec: panel.mission,
        });
      } else if (panel.kind === "synthesizer") {
        bomPanels.push({
          region: r,
          panelId: panel.id,
          title: panelTitle,
          slugBase: panelSlugBase(panel.id, panelTitle, "bom"),
          spec: panel.synthesizer,
        });
      } else if (panel.kind === "external") {
        externalPanels.push({
          region: r,
          panelId: panel.id,
          title: panelTitle,
          slugBase: panelSlugBase(panel.id, panelTitle, "external"),
          spec: panel.external,
        });
      }
    }
  }

  const sortPanels = <T>(entries: PanelEntry<T>[]) =>
    entries.sort(
      (a, b) =>
        a.slugBase.localeCompare(b.slugBase) ||
        a.title.localeCompare(b.title) ||
        a.panelId.localeCompare(b.panelId) ||
        a.region.id.localeCompare(b.region.id),
    );

  // Blueprints (2D parametric / aircraft-top / beam-section CAD)
  const usedBpSlugs = new Set<string>();
  for (const entry of sortPanels(blueprintPanels)) {
    const slug = uniqueSlug(entry.slugBase, usedBpSlugs);
    const ann = formatAnnotations(
      undefined,
      entry.region.id,
      pos[entry.region.id],
      options,
    );
    const spec = entry.spec;
    const body: string[] = [`  preset ${spec.preset}`];

    if (spec.preset === "parametric") {
      if (spec.unitLabel !== undefined) {
        const scalePart =
          spec.unitScale !== undefined
            ? ` scale ${formatDslNum(spec.unitScale)}`
            : "";
        body.push(`  unit ${escapeDslString(spec.unitLabel)}${scalePart}`);
      }
      if (spec.envelope) {
        const parts = ["envelope"];
        const w = formatValOrRef(spec.envelope.widthId, spec.envelope.width);
        const h = formatValOrRef(spec.envelope.heightId, spec.envelope.height);
        if (w !== undefined) parts.push(`width ${w}`);
        if (h !== undefined) parts.push(`height ${h}`);
        if (spec.envelope.label !== undefined) {
          parts.push(escapeDslString(spec.envelope.label));
        }
        body.push(`  ${parts.join(" ")}`);
      }
      for (const s of spec.shapes ?? []) {
        const parts = [s.kind, s.id, escapeDslString(s.label)];
        const x = formatValOrRef(s.xId, s.x);
        const y = formatValOrRef(s.yId, s.y);
        if (x !== undefined) parts.push(`x ${x}`);
        if (y !== undefined) parts.push(`y ${y}`);
        if (s.kind === "rect") {
          const w = formatValOrRef(s.widthId, s.width);
          const h = formatValOrRef(s.heightId, s.height);
          if (w !== undefined) parts.push(`width ${w}`);
          if (h !== undefined) parts.push(`height ${h}`);
        } else if (s.kind === "circle") {
          const rad = formatValOrRef(s.radiusId, s.radius);
          if (rad !== undefined) parts.push(`radius ${rad}`);
        }
        if (s.kind !== "circle") {
          const rot = formatValOrRef(s.rotationDegId, s.rotationDeg);
          if (rot !== undefined) parts.push(`rot ${rot}`);
        }
        if (s.kind === "polygon" && s.points?.length) {
          const pts = s.points
            .map((p) => `(${formatDslNum(p.x)}, ${formatDslNum(p.y)})`)
            .join(", ");
          parts.push(`points [${pts}]`);
        }
        if (s.role !== undefined) parts.push(`role ${s.role}`);
        if (s.color !== undefined)
          parts.push(`color ${escapeDslString(s.color)}`);
        if (s.dragProp !== undefined && s.dragVarId !== undefined) {
          parts.push(`drag ${s.dragProp} ${atSymbolRef(s.dragVarId)}`);
        }
        body.push(`  ${parts.join(" ")}`);
      }
      for (const c of spec.clearances ?? []) {
        const parts = [
          "clearance",
          c.id,
          escapeDslString(c.label),
          c.aId,
          "<->",
          c.bId,
        ];
        const minGap = formatValOrRef(c.minGapId, c.minGap);
        if (minGap !== undefined) parts.push(`min ${minGap}`);
        body.push(`  ${parts.join(" ")}`);
      }
    } else if (spec.preset === "aircraft-top") {
      if (spec.diskAreaId)
        body.push(`  disk_area ${atSymbolRef(spec.diskAreaId)}`);
      if (spec.wingspanId)
        body.push(`  wingspan ${atSymbolRef(spec.wingspanId)}`);
      if (spec.wingspanM !== undefined) {
        body.push(
          spec.wingspanId
            ? `  wingspan_m ${formatDslNum(spec.wingspanM)}`
            : `  wingspan ${formatDslNum(spec.wingspanM)}`,
        );
      }
      if (spec.ldId) body.push(`  ld ${atSymbolRef(spec.ldId)}`);
      if (spec.grossMassId)
        body.push(`  gross_mass ${atSymbolRef(spec.grossMassId)}`);
      if (spec.payloadMassId)
        body.push(`  payload_mass ${atSymbolRef(spec.payloadMassId)}`);
      if (spec.rotorCount !== undefined)
        body.push(`  rotors ${spec.rotorCount}`);
      if (spec.fuselageWidthM !== undefined)
        body.push(`  fuselage_width ${formatDslNum(spec.fuselageWidthM)}`);
      if (spec.fuselageLengthM !== undefined)
        body.push(`  fuselage_length ${formatDslNum(spec.fuselageLengthM)}`);
      if (spec.boxWidthM !== undefined)
        body.push(`  box_width ${formatDslNum(spec.boxWidthM)}`);
      if (spec.boxLengthM !== undefined)
        body.push(`  box_length ${formatDslNum(spec.boxLengthM)}`);
      if (spec.minClearanceM !== undefined)
        body.push(`  min_clearance ${formatDslNum(spec.minClearanceM)}`);
    } else if (spec.preset === "beam-section") {
      if (spec.widthId) body.push(`  width ${atSymbolRef(spec.widthId)}`);
      if (spec.heightId) body.push(`  height ${atSymbolRef(spec.heightId)}`);
      if (spec.safetyFactorId)
        body.push(`  safety_factor ${atSymbolRef(spec.safetyFactorId)}`);
      if (spec.wallFraction !== undefined)
        body.push(`  wall_fraction ${formatDslNum(spec.wallFraction)}`);
    }

    sections.push(
      [
        `blueprint ${slug} ${escapeDslString(entry.title)}${ann} {`,
        ...body,
        "}",
      ].join("\n"),
    );
  }

  // Coupled State-Space ODEs (`mission` panels with `mode: "state-space"`)
  const usedOdeSlugs = new Set<string>();
  for (const entry of sortPanels(odePanels)) {
    const slug = uniqueSlug(entry.slugBase, usedOdeSlugs);
    const ann = formatAnnotations(
      undefined,
      entry.region.id,
      pos[entry.region.id],
      options,
    );
    const spec = entry.spec;
    const body: string[] = [];

    for (const s of spec.states ?? []) {
      const parts = [
        "state",
        s.id,
        escapeDslString(s.name),
        `unit ${escapeDslString(s.unit)}`,
      ];
      const init = formatValOrRef(s.initialId, s.initial);
      const min = formatValOrRef(s.minId, s.min);
      const max = formatValOrRef(s.maxId, s.max);
      if (init !== undefined) parts.push(`init ${init}`);
      if (min !== undefined) parts.push(`min ${min}`);
      if (max !== undefined) parts.push(`max ${max}`);
      if (s.color !== undefined)
        parts.push(`color ${escapeDslString(s.color)}`);
      body.push(`  ${parts.join(" ")}`);
    }

    const stateOrder = (spec.states ?? []).map((s) => s.id);
    for (const ph of spec.phases ?? []) {
      const dur = formatValOrRef(ph.durationId, ph.durationS);
      const durPart = dur !== undefined ? ` duration ${dur}` : "";
      body.push(`  phase ${ph.id} ${escapeDslString(ph.name)}${durPart} {`);

      const orderedRateKeys = [
        ...stateOrder.filter((sid) => Object.hasOwn(ph.rates, sid)),
        ...Object.keys(ph.rates)
          .filter((sid) => !stateOrder.includes(sid))
          .sort(),
      ];
      for (const sid of orderedRateKeys) {
        const r = ph.rates[sid];
        if (!r) continue;
        const rateVal = formatValOrRef(r.rateId, r.rate);
        const decayVal = formatValOrRef(r.decayId, r.decay);
        const eqVal = formatValOrRef(r.eqId, r.eq);
        const stepVal = formatValOrRef(r.stepDeltaId, r.stepDelta);
        const hasClamp = r.clampMin !== undefined || r.clampMax !== undefined;
        const hasRateRule =
          rateVal !== undefined ||
          r.rateScale !== undefined ||
          decayVal !== undefined ||
          eqVal !== undefined ||
          stepVal !== undefined ||
          hasClamp;

        if (hasRateRule) {
          const rParts = ["rate", sid];
          if (rateVal !== undefined) rParts.push(rateVal);
          if (r.rateScale !== undefined)
            rParts.push(`scale ${formatDslNum(r.rateScale)}`);
          if (decayVal !== undefined) rParts.push(`decay ${decayVal}`);
          if (eqVal !== undefined) rParts.push(`eq ${eqVal}`);
          if (stepVal !== undefined) rParts.push(`step ${stepVal}`);
          if (hasClamp) {
            const lo = r.clampMin !== undefined ? formatDslNum(r.clampMin) : "";
            const hi = r.clampMax !== undefined ? formatDslNum(r.clampMax) : "";
            rParts.push(`clamp ${lo}..${hi}`);
          }
          body.push(`    ${rParts.join(" ")}`);
        }

        for (const cp of r.couplings ?? []) {
          const coeff = formatValOrRef(cp.coeffId, cp.coeff) ?? "1";
          const pow =
            cp.power !== undefined && cp.power !== 1
              ? `^${formatDslNum(cp.power)}`
              : "";
          body.push(`    couple ${sid} += ${coeff} * ${cp.stateId}${pow}`);
        }
      }
      body.push("  }");
    }

    for (const ex of spec.exportBindings ?? []) {
      const metric = ex.metric ?? "max";
      body.push(
        `  export ${ex.stateId}.${metric} -> ${atSymbolRef(ex.regionId)}`,
      );
    }

    sections.push(
      [
        `ode ${slug} ${escapeDslString(entry.title)}${ann} {`,
        ...body,
        "}",
      ].join("\n"),
    );
  }

  // Energy-store missions (`mission` panels other than state-space)
  const usedMissionSlugs = new Set<string>();
  for (const entry of sortPanels(missionPanels)) {
    const slug = uniqueSlug(entry.slugBase, usedMissionSlugs);
    const ann = formatAnnotations(
      undefined,
      entry.region.id,
      pos[entry.region.id],
      options,
    );
    sections.push(
      [
        `mission ${slug} ${escapeDslString(entry.title)}${ann} {`,
        ...formatMissionBody(entry.spec, atSymbolRef),
        "}",
      ].join("\n"),
    );
  }

  // Hybrid Discrete-Continuous BOM Synthesizers (`synthesizer` panels)
  const usedBomSlugs = new Set<string>();
  for (const entry of sortPanels(bomPanels)) {
    const slug = uniqueSlug(entry.slugBase, usedBomSlugs);
    const ann = formatAnnotations(
      undefined,
      entry.region.id,
      pos[entry.region.id],
      options,
    );
    const spec = entry.spec;
    const body: string[] = [
      `  objective ${spec.objectiveMode} ${atSymbolRef(spec.objectiveId)}`,
    ];
    if (spec.secondaryId !== undefined) {
      body.push(
        `  secondary ${spec.secondaryMode ?? "min"} ${atSymbolRef(spec.secondaryId)}`,
      );
    }
    for (const cat of spec.catalogs) {
      const catSlug = catalogSlugById.get(cat.datasetId) ?? cat.datasetId;
      const labelPart = cat.labelColumn
        ? ` label ${escapeDslString(cat.labelColumn)}`
        : "";
      const entries = Object.entries(cat.columnBindings)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([col, rid]) => `${escapeDslString(col)} -> ${atSymbolRef(rid)}`)
        .join(", ");
      body.push(`  use ${catSlug}${labelPart} { ${entries} }`);
    }
    if (spec.continuousInputIds?.length) {
      body.push(
        `  continuous ${spec.continuousInputIds.map(atSymbolRef).join(", ")}`,
      );
    }
    if (spec.requirementIds?.length) {
      body.push(
        `  require ${spec.requirementIds.map(constraintSymbolRef).join(", ")}`,
      );
    }
    if (spec.maxCombos !== undefined) {
      body.push(`  max_combos ${spec.maxCombos}`);
    }
    if (spec.includeLiveConstraints !== undefined) {
      body.push(`  live_constraints ${spec.includeLiveConstraints}`);
    }
    if (spec.optimizeContinuous !== undefined) {
      body.push(`  optimize_continuous ${spec.optimizeContinuous}`);
    }

    sections.push(
      [
        `bom ${slug} ${escapeDslString(entry.title)}${ann} {`,
        ...body,
        "}",
      ].join("\n"),
    );
  }

  // Reactive External Compute Nodes (`external` panels), ordered topologically by dataBindings
  const usedExternalSlugs = new Set<string>();
  const sortedExternals = sortPanels(externalPanels);
  const externalSlugByKey = new Map<string, string>();
  const externalEntries = sortedExternals.map((entry) => {
    const slug = uniqueSlug(entry.slugBase, usedExternalSlugs);
    externalSlugByKey.set(`${entry.region.id}:${entry.panelId}`, slug);
    return { entry, slug };
  });
  const orderedExternals = topologicalSort(
    externalEntries,
    (item) => item.slug,
    (item) => {
      const db = item.entry.spec.options?.dataBindings;
      if (!db || typeof db !== "object" || Array.isArray(db)) return [];
      const deps: string[] = [];
      for (const ref of Object.values(db as Record<string, unknown>)) {
        if (
          ref &&
          typeof ref === "object" &&
          typeof (ref as Record<string, unknown>).region === "string" &&
          typeof (ref as Record<string, unknown>).panel === "string"
        ) {
          const r = ref as Record<string, string>;
          const up = externalSlugByKey.get(`${r.region}:${r.panel}`);
          if (up) deps.push(up);
        }
      }
      return deps;
    },
    (a, b) => a.slug.localeCompare(b.slug),
  );
  for (const { entry, slug } of orderedExternals) {
    const ann = formatAnnotations(
      undefined,
      entry.region.id,
      pos[entry.region.id],
      options,
    );
    const spec = entry.spec;
    const body: string[] = [
      `  adapter ${escapeDslString(spec.adapterId)} version ${escapeDslString(spec.adapterVersion)}`,
    ];
    for (const [port, rid] of Object.entries(spec.inputBindings ?? {}).sort(
      ([a], [b]) => a.localeCompare(b),
    )) {
      body.push(`  in ${port} = ${atSymbolRef(rid)}`);
    }
    const rawDataBindings = spec.options?.dataBindings;
    let exportedDataBindings = false;
    if (
      rawDataBindings &&
      typeof rawDataBindings === "object" &&
      !Array.isArray(rawDataBindings)
    ) {
      const entries = Object.entries(
        rawDataBindings as Record<string, unknown>,
      ).sort(([a], [b]) => a.localeCompare(b));
      const lines: string[] = [];
      let allResolved = entries.length > 0;
      for (const [port, ref] of entries) {
        if (
          ref &&
          typeof ref === "object" &&
          typeof (ref as Record<string, unknown>).region === "string" &&
          typeof (ref as Record<string, unknown>).panel === "string" &&
          typeof (ref as Record<string, unknown>).port === "string"
        ) {
          const r = ref as Record<string, string>;
          const upSlug = externalSlugByKey.get(`${r.region}:${r.panel}`);
          if (upSlug) {
            lines.push(`  data_in ${port} = ${upSlug}.${r.port}`);
            continue;
          }
        }
        allResolved = false;
      }
      if (allResolved) {
        body.push(...lines);
        exportedDataBindings = true;
      }
    }
    for (const [port, rid] of Object.entries(spec.outputBindings ?? {}).sort(
      ([a], [b]) => a.localeCompare(b),
    )) {
      body.push(`  out ${port} -> ${atSymbolRef(rid)}`);
    }
    if (spec.options) {
      for (const key of Object.keys(spec.options).sort()) {
        if (key === "dataBindings" && exportedDataBindings) continue;
        const val = spec.options[key];
        if (val !== undefined) {
          body.push(`  opt ${key} = ${JSON.stringify(val)}`);
        }
      }
    }
    sections.push(
      [
        `external ${slug} ${escapeDslString(entry.title)}${ann} {`,
        ...body,
        "}",
      ].join("\n"),
    );
  }

  return sections.join("\n\n") + (sections.length ? "\n" : "");
}
