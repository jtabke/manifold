/** Definition-linked scoped subsystem instancing & live template synchronization.
 * Every instance produces native prefixed Manifold equations and a NestedModel
 * whose componentOrigin tracks { definition, definitionRevision, rows }, enabling
 * simultaneous propagation of template physics updates while preserving each
 * instance's prefix, external port bindings, active variant, and user input overrides. */
import type * as f from "@manifold/foundation";
import {
  parse,
  references,
  type Expression,
  type MathVersion,
} from "../notebook/math.ts";
import { itemId } from "./canvasSchemas.ts";
import type { Page, Point, RegionSession } from "./document.ts";
import { sameJson } from "./immutableJson.ts";
import {
  modelBoundary,
  modelContents,
  type NestedModel,
  type SubsystemVariant,
} from "./models.ts";
import { freeRegionPosition, positions } from "./pageLayout.ts";
import { project } from "./worksheetProjection.ts";

export type SubsystemTemplateInput = {
  symbol: string;
  defaultText: string;
  displayUnit?: string;
  label?: string;
};

export type SubsystemTemplateEquation = {
  symbol: string;
  text: string;
  displayUnit?: string;
  label?: string;
};

export type SubsystemTemplateVariant = {
  id: string;
  name: string;
  description?: string;
  /** Map of local symbol -> full local equation text for this variant. */
  equations: Record<string, string>;
};

export type SubsystemTemplate = {
  id: string;
  name: string;
  description?: string;
  inputs: SubsystemTemplateInput[];
  equations: SubsystemTemplateEquation[];
  outputs: string[];
  variants?: SubsystemTemplateVariant[];
};

export type InstantiateScopedSubsystemOptions = {
  prefix: string;
  name?: string;
  /** Map of local input symbol -> upstream region ID on the worksheet. */
  bindings?: Record<string, string>;
  at?: Point;
  folded?: boolean;
};

export type InstantiateScopedSubsystemResult = {
  modelId: string;
  prefix: string;
  definitionRevision: string;
  regionBySymbol: Record<string, string>;
  inputs: Record<string, string>;
  outputs: Record<string, string>;
};

export type SyncScopedInstancesOptions = {
  instanceIds?: string[];
  preserveInputOverrides?: boolean;
};

export type SyncScopedInstancesResult = {
  synced: string[];
  updatedRegions: number;
  skipped: string[];
  definitionRevision: string;
};

export type ScopedInstanceInfo = {
  modelId: string;
  name: string;
  prefix: string;
  definition: string;
  definitionRevision: string;
  rows: Record<string, string>;
  inputs: Record<string, string>;
  outputs: Record<string, string>;
  bindings: Record<string, string>;
  activeVariant?: string;
  expectedRevision?: string;
  inSync?: boolean;
  drifted?: boolean;
  localDrift: string[];
};

const SAFE_ID_RE = /^[a-z][a-z0-9-]{0,99}$/;
const SYMBOL_RE = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
const PREFIX_RE = /^[A-Za-z][A-Za-z0-9_]{0,30}$/;

function canonicalizeValue(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalizeValue).join(",") + "]";
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return (
    "{" +
    entries
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeValue(v)}`)
      .join(",") +
    "}"
  );
}

/** Deterministic, synchronous, browser-and-Node-safe 64-bit content hash for a template. */
export function computeTemplateRevision(template: SubsystemTemplate): string {
  const payload = canonicalizeValue({
    id: template.id,
    name: template.name,
    description: template.description,
    inputs: template.inputs.map((i) => ({
      symbol: i.symbol,
      defaultText: i.defaultText.trim(),
      displayUnit: i.displayUnit,
    })),
    equations: template.equations.map((e) => ({
      symbol: e.symbol,
      text: e.text.trim(),
      displayUnit: e.displayUnit,
    })),
    outputs: [...template.outputs],
    variants: (template.variants ?? []).map((v) => ({
      id: v.id,
      name: v.name,
      description: v.description,
      equations: Object.fromEntries(
        Object.entries(v.equations)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, eq]) => [k, eq.trim()]),
      ),
    })),
  });

  // Dual 32-bit FNV-1a hashes with distinct seeds for a compact 16-hex-char revision ID
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `rev-${hex1}${hex2}`;
}

function normalizeVariantId(raw: string, used: Set<string>): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
  const base =
    cleaned &&
    SAFE_ID_RE.test(cleaned) &&
    !["constructor", "prototype"].includes(cleaned)
      ? cleaned
      : `var-${cleaned.replace(/^[^a-z0-9]+/, "") || "variant"}`.slice(0, 99);
  let candidate = base;
  let idx = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 92)}-${idx++}`;
  }
  used.add(candidate);
  return candidate;
}

/** AST-verified equation rewriter that renames local symbols while preserving
 * units (including `°C`, `[lb]`, `[nmi]`, `K/W`, `m/s^2`), scientific constants,
 * function calls, and implicit multiplication. */
export function rewriteTemplateEquation(
  rawText: string,
  renameMap: ReadonlyMap<string, string>,
  mathVersion: MathVersion = 3,
): string {
  const statement = parse(rawText, undefined, mathVersion);
  const mappedLhs = renameMap.get(statement.name) ?? statement.name;
  const tokens = [mappedLhs];

  function rewrite(e: Expression): Expression {
    if (e.kind === "number") return e;
    if (e.kind === "binary")
      return { ...e, left: rewrite(e.left), right: rewrite(e.right) };
    if (e.kind === "unary") return { ...e, expression: rewrite(e.expression) };
    const name = e.kind === "name" ? (renameMap.get(e.name) ?? e.name) : e.name;
    tokens.push(name);
    if (e.kind === "call") return { ...e, args: e.args.map(rewrite) };
    return { ...e, name };
  }

  const expected = rewrite(statement.expression);
  let cursor = 0;
  const text = rawText.replace(
    /(?:\d*\.\d+|\d+(?:\.\d*)?)(?:[eE][+−-]?\d+)?|°[CF]|\[[A-Za-z_]\w*\]|[A-Za-z_]\w*/g,
    (token, offset: number) => {
      if (/^[\d.]/.test(token)) return token;
      if (token === "°C" || token === "°F" || token.startsWith("[")) {
        cursor++;
        return token;
      }
      const next = tokens[cursor++];
      return next !== token && /[\d.]/.test(rawText[offset - 1])
        ? " " + next
        : next;
    },
  );
  const parsed = parse(text, undefined, mathVersion);
  if (
    cursor !== tokens.length ||
    parsed.name !== mappedLhs ||
    !sameJson(parsed.expression, expected)
  ) {
    throw Error(
      `Could not safely scope equation "${rawText}". Choose another prefix.`,
    );
  }
  return text;
}

function validateTemplate(template: SubsystemTemplate): void {
  if (
    !template ||
    typeof template !== "object" ||
    typeof template.id !== "string" ||
    !template.id.trim() ||
    template.id.length > 200
  ) {
    throw Error(
      "Subsystem template requires a non-empty id up to 200 characters.",
    );
  }
  if (
    typeof template.name !== "string" ||
    !template.name.trim() ||
    template.name.length > 80
  ) {
    throw Error("Subsystem template requires a name of 1–80 characters.");
  }
  if (!Array.isArray(template.inputs) || !Array.isArray(template.equations)) {
    throw Error("Subsystem template requires inputs and equations arrays.");
  }
  if (template.inputs.length + template.equations.length === 0) {
    throw Error(
      "Subsystem template must define at least one input or equation.",
    );
  }
  if (template.inputs.length + template.equations.length > 32) {
    throw Error(
      "Subsystem template supports up to 32 rows (inputs + equations).",
    );
  }

  const allSymbols = new Set<string>();
  for (const inp of template.inputs) {
    if (!SYMBOL_RE.test(inp.symbol)) {
      throw Error(`Invalid template input symbol "${inp.symbol}".`);
    }
    if (allSymbols.has(inp.symbol)) {
      throw Error(`Duplicate template symbol "${inp.symbol}".`);
    }
    allSymbols.add(inp.symbol);
    const stmt = parse(inp.defaultText, undefined, 3);
    if (stmt.relation !== "=" || stmt.name !== inp.symbol) {
      throw Error(
        `Template input "${inp.symbol}" defaultText must assign "${inp.symbol}".`,
      );
    }
  }
  for (const eq of template.equations) {
    if (!SYMBOL_RE.test(eq.symbol)) {
      throw Error(`Invalid template equation symbol "${eq.symbol}".`);
    }
    if (allSymbols.has(eq.symbol)) {
      throw Error(`Duplicate template symbol "${eq.symbol}".`);
    }
    allSymbols.add(eq.symbol);
    const stmt = parse(eq.text, undefined, 3);
    if (stmt.name !== eq.symbol) {
      throw Error(
        `Template equation "${eq.symbol}" text must define "${eq.symbol}".`,
      );
    }
  }
  if (!Array.isArray(template.outputs) || !template.outputs.length) {
    throw Error("Subsystem template must declare at least one output symbol.");
  }
  for (const out of template.outputs) {
    if (!allSymbols.has(out)) {
      throw Error(
        `Template output "${out}" does not match any template input or equation.`,
      );
    }
  }
  if (template.variants) {
    if (template.variants.length > 12) {
      throw Error("Subsystem template supports up to 12 variants.");
    }
    const seen = new Set<string>();
    for (const v of template.variants) {
      if (!v.id || seen.has(v.id)) {
        throw Error(`Duplicate or empty variant id "${v.id}".`);
      }
      seen.add(v.id);
      const entries = Object.entries(v.equations);
      if (!entries.length) {
        throw Error(`Variant "${v.id}" must define at least one equation.`);
      }
      for (const [sym, eqText] of entries) {
        if (!allSymbols.has(sym)) {
          throw Error(
            `Variant "${v.id}" references unknown template symbol "${sym}".`,
          );
        }
        const stmt = parse(eqText, undefined, 3);
        if (stmt.name !== sym) {
          throw Error(
            `Variant "${v.id}" equation for "${sym}" must assign "${sym}".`,
          );
        }
      }
    }
  }
}

function collectUsedWorksheetNames(page: Page): Set<string> {
  const used = new Set<string>();
  for (const ctx of page.contexts) {
    const p = project(page, ctx.id);
    for (const name of Object.keys(p.sources)) used.add(name);
    for (const s of p.statements.values()) {
      used.add(s.name);
      for (const ref of references(s.expression)) used.add(ref);
    }
  }
  for (const r of page.regions) {
    if (r.indexedBinding) used.add(r.indexedBinding.name);
  }
  return used;
}

function findFreeSubsystemAnchor(page: Page): Point {
  const pos = positions(page);
  const hidden = new Set<string>();
  for (const m of page.models ?? []) {
    if (m.presentation?.folded) {
      for (const id of modelContents(page, m.members)) hidden.add(id);
    }
  }
  const obstacles: { x: number; y: number; width: number; height: number }[] =
    [];
  for (const r of page.regions) {
    if (!r.liveView && hidden.has(r.id)) continue;
    const pt = pos[r.id];
    if (!pt) continue;
    obstacles.push({
      x: pt.x,
      y: pt.y,
      width: r.liveView ? r.liveView.width : 500,
      height: r.liveView ? r.liveView.height + 160 : 76,
    });
  }
  for (const m of page.models ?? []) {
    const at = page.layout[m.id] ?? m.presentation?.at;
    if (m.presentation?.folded && at) {
      obstacles.push({ x: at.x, y: at.y, width: 390, height: 290 });
    }
  }
  return freeRegionPosition({ x: 640, y: 80 }, 290, obstacles);
}

function buildRenameMap(
  template: SubsystemTemplate,
  prefix: string,
): Map<string, string> {
  const allLocal = [
    ...template.inputs.map((i) => i.symbol),
    ...template.equations.map((e) => e.symbol),
  ];
  return new Map(allLocal.map((sym) => [sym, `${prefix}_${sym}`]));
}

function buildScopedVariants(
  template: SubsystemTemplate,
  renameMap: ReadonlyMap<string, string>,
  regionBySymbol: Readonly<Record<string, string>>,
): SubsystemVariant[] | undefined {
  if (!template.variants?.length) return undefined;
  const usedIds = new Set<string>();
  return template.variants.map((v) => {
    const equations: Record<string, string> = {};
    for (const [sym, eqText] of Object.entries(v.equations)) {
      const rid = regionBySymbol[sym];
      if (!rid) continue;
      equations[rid] = rewriteTemplateEquation(eqText, renameMap, 3);
    }
    return {
      id: normalizeVariantId(v.id, usedIds),
      name: v.name,
      ...(v.description ? { description: v.description } : {}),
      equations,
    };
  });
}

function inferInstancePrefix(page: Page, model: NestedModel): string {
  const origin = model.componentOrigin;
  if (!origin) {
    throw Error(`Model "${model.id}" has no componentOrigin.`);
  }
  if (PREFIX_RE.test(origin.instance)) {
    return origin.instance;
  }
  const proj = project(page, "original");
  for (const [localSym, rid] of Object.entries(origin.rows)) {
    const stmt = proj.statements.get(rid);
    if (stmt && stmt.name.endsWith(`_${localSym}`)) {
      const inferred = stmt.name.slice(0, -(localSym.length + 1));
      if (PREFIX_RE.test(inferred)) return inferred;
    }
  }
  throw Error(
    `Could not determine scoped prefix for instance "${model.name}" (${model.id}).`,
  );
}

function isExternallyBoundInput(page: Page, rid: string): boolean {
  const links = page.links?.[rid];
  if (links && Object.keys(links).length > 0) return true;
  const proj = project(page, "original");
  const stmt = proj.statements.get(rid);
  if (stmt?.relation === "=" && stmt.expression.kind === "name") {
    const target = proj.bindings[rid]?.[stmt.expression.name];
    if (target) return true;
  }
  return false;
}

/** Instantiate a definition-linked scoped subsystem onto `session`.
 * Creates `${prefix}_${symbol}` equations via AST-safe rewriting, wires optional
 * external port bindings, attaches polymorphic variants, and records
 * `componentOrigin = { instance, revision, definition, definitionRevision, rows }`. */
export function instantiateScopedSubsystem(
  session: RegionSession,
  template: SubsystemTemplate,
  options: InstantiateScopedSubsystemOptions,
): InstantiateScopedSubsystemResult {
  validateTemplate(template);
  const prefix = options.prefix?.trim() ?? "";
  if (!PREFIX_RE.test(prefix)) {
    throw Error(
      "Start the instance prefix with a letter and use up to 31 letters, numbers, or underscores.",
    );
  }

  const definitionRevision = computeTemplateRevision(template);
  const renameMap = buildRenameMap(template, prefix);
  const inputSet = new Set(template.inputs.map((i) => i.symbol));

  // Validate requested bindings before mutating session
  const beforePage = session.state;
  const beforeProj = project(beforePage, "original");
  const usedNames = collectUsedWorksheetNames(beforePage);
  for (const scopedName of renameMap.values()) {
    if (usedNames.has(scopedName)) {
      throw Error(
        `Symbol "${scopedName}" already exists on the worksheet. Choose another prefix.`,
      );
    }
  }

  const resolvedBindings = new Map<
    string,
    { upstreamId: string; upstreamSymbol: string }
  >();
  if (options.bindings) {
    for (const [port, upstreamId] of Object.entries(options.bindings)) {
      if (!inputSet.has(port)) {
        throw Error(
          `Unknown input port "${port}" on template "${template.id}".`,
        );
      }
      const stmt = beforeProj.statements.get(upstreamId);
      if (
        !stmt ||
        stmt.relation !== "=" ||
        stmt.anonymous ||
        beforeProj.errors.has(upstreamId)
      ) {
        throw Error(
          `Cannot bind input "${port}" to unresolved or invalid source region "${upstreamId}".`,
        );
      }
      if ((beforeProj.sources[stmt.name]?.length ?? 0) !== 1) {
        throw Error(
          `Upstream source "${stmt.name}" (${upstreamId}) is ambiguous.`,
        );
      }
      resolvedBindings.set(port, { upstreamId, upstreamSymbol: stmt.name });
    }
  }

  let result!: InstantiateScopedSubsystemResult;

  session.atomic((staged) => {
    const prevActive = staged.state.active;
    if (prevActive !== "original") {
      staged.switchContext("original");
    }

    const anchor = options.at ?? findFreeSubsystemAnchor(staged.state);
    const regionBySymbol: Record<string, string> = {};
    const inputs: Record<string, string> = {};
    const outputs: Record<string, string> = {};
    const members: string[] = [];
    const displayUnits: { id: string; unit: string }[] = [];
    let rowY = anchor.y;

    for (const inp of template.inputs) {
      const scopedName = renameMap.get(inp.symbol)!;
      const binding = resolvedBindings.get(inp.symbol);
      const id = staged.create({ x: anchor.x, y: rowY });
      const text = binding
        ? `${scopedName} = ${binding.upstreamSymbol}`
        : rewriteTemplateEquation(inp.defaultText, renameMap, 3);
      const writeRes = staged.write(
        id,
        text,
        false,
        binding ? { [binding.upstreamSymbol]: binding.upstreamId } : undefined,
      );
      if (!writeRes.ok) {
        throw Error(writeRes.error || `Failed writing input "${inp.symbol}".`);
      }
      regionBySymbol[inp.symbol] = id;
      inputs[inp.symbol] = id;
      if (template.outputs.includes(inp.symbol)) outputs[inp.symbol] = id;
      if (inp.displayUnit) displayUnits.push({ id, unit: inp.displayUnit });
      members.push(id);
      rowY += 72;
    }

    for (const eq of template.equations) {
      const id = staged.create({ x: anchor.x, y: rowY });
      const text = rewriteTemplateEquation(eq.text, renameMap, 3);
      const writeRes = staged.write(id, text);
      if (!writeRes.ok) {
        throw Error(
          writeRes.error || `Failed writing equation "${eq.symbol}".`,
        );
      }
      regionBySymbol[eq.symbol] = id;
      if (template.outputs.includes(eq.symbol)) outputs[eq.symbol] = id;
      if (eq.displayUnit) displayUnits.push({ id, unit: eq.displayUnit });
      members.push(id);
      rowY += 76;
    }

    const afterProj = project(staged.state, "original");
    for (const rid of members) {
      const err = afterProj.errors.get(rid);
      if (err) {
        const sym = afterProj.statements.get(rid)?.name ?? rid;
        throw Error(
          `Instance "${prefix}" of "${template.name}" failed validation at "${sym}": ${err}`,
        );
      }
    }

    for (const { id, unit } of displayUnits) {
      staged.setResultDisplayUnit(id, unit);
    }

    const variants = buildScopedVariants(template, renameMap, regionBySymbol);
    const boundary = modelBoundary(staged.state, members);
    const modelInputs = [
      ...new Set([
        ...boundary.requiredInputs,
        ...template.inputs.map((i) => inputs[i.symbol]),
      ]),
    ];
    const modelOutputs = [
      ...new Set([
        ...boundary.requiredOutputs,
        ...template.outputs.map((sym) => outputs[sym]),
      ]),
    ];
    const primaryOutput = outputs[template.outputs[0]] ?? modelOutputs[0];
    const modelId = `model-${crypto.randomUUID()}`;
    const modelName = (
      options.name?.trim() || `${template.name} (${prefix})`
    ).slice(0, 80);

    const model: NestedModel = {
      id: modelId,
      name: modelName,
      members,
      inputs: modelInputs,
      outputs: modelOutputs,
      ...(variants?.length ? { variants, activeVariant: variants[0].id } : {}),
      componentOrigin: {
        instance: prefix,
        revision: definitionRevision,
        definition: template.id,
        definitionRevision,
        rows: { ...regionBySymbol },
      },
      presentation: {
        ...(options.folded !== false ? { folded: true as const } : {}),
        at: anchor,
        ...(primaryOutput ? { primaryOutput } : {}),
      },
    };

    staged.createWorksheetModel(model, anchor, !options.at);

    if (prevActive !== "original") {
      staged.switchContext(prevActive);
    }

    result = {
      modelId,
      prefix,
      definitionRevision,
      regionBySymbol,
      inputs,
      outputs,
    };
  });

  return result;
}

/** Synchronize all (or selected) definition-linked instances of `template` to its
 * latest equations, display units, outputs, and variants while preserving each
 * instance's unique prefix, external port bindings, active variant choice, and
 * user-overridden input values. */
export function syncScopedInstances(
  session: RegionSession,
  template: SubsystemTemplate,
  options: SyncScopedInstancesOptions = {},
): SyncScopedInstancesResult {
  validateTemplate(template);
  const preserveInputOverrides = options.preserveInputOverrides ?? true;
  const targetRevision = computeTemplateRevision(template);
  const filterIds = options.instanceIds ? new Set(options.instanceIds) : null;

  const synced: string[] = [];
  const skipped: string[] = [];
  let updatedRegions = 0;

  session.atomic((staged) => {
    const prevActive = staged.state.active;
    if (prevActive !== "original") {
      staged.switchContext("original");
    }

    const matchingModels = (staged.state.models ?? []).filter(
      (m) => m.componentOrigin?.definition === template.id,
    );

    for (const initialModel of matchingModels) {
      if (filterIds && !filterIds.has(initialModel.id)) {
        skipped.push(initialModel.id);
        continue;
      }

      const model = staged.state.models!.find((m) => m.id === initialModel.id)!;
      const origin = model.componentOrigin!;
      const prefix = inferInstancePrefix(staged.state, model);
      const renameMap = buildRenameMap(template, prefix);
      const rows: Record<string, string> = { ...origin.rows };

      // Build expected variants early to know what active variant equations look like
      const usedVarIds = new Set<string>();
      const templateVariantById = new Map<string, SubsystemTemplateVariant>();
      for (const v of template.variants ?? []) {
        templateVariantById.set(normalizeVariantId(v.id, usedVarIds), v);
      }
      const activeTemplateVariant = model.activeVariant
        ? templateVariantById.get(model.activeVariant)
        : undefined;

      let instanceTouched = origin.definitionRevision !== targetRevision;
      const existingRegionIds = new Set(staged.state.regions.map((r) => r.id));
      const usedNames = collectUsedWorksheetNames(staged.state);
      const pendingDisplayUnits: { id: string; unit: string }[] = [];

      // 1. Sync inputs (preserving external bindings and user overrides when requested)
      for (const inp of template.inputs) {
        const existingId = rows[inp.symbol];
        if (existingId && existingRegionIds.has(existingId)) {
          const bound = isExternallyBoundInput(staged.state, existingId);
          if (!bound && !preserveInputOverrides) {
            const desired = rewriteTemplateEquation(
              inp.defaultText,
              renameMap,
              3,
            );
            const cur = staged.state.regions.find((r) => r.id === existingId)!;
            if (cur.text.trim() !== desired.trim()) {
              const res = staged.write(existingId, desired);
              if (!res.ok) {
                throw Error(
                  res.error ||
                    `Failed syncing input "${inp.symbol}" on "${model.name}".`,
                );
              }
              updatedRegions++;
              instanceTouched = true;
            }
          }
          if (inp.displayUnit) {
            const cur = staged.state.regions.find((r) => r.id === existingId)!;
            if (!cur.displayUnit) {
              pendingDisplayUnits.push({
                id: existingId,
                unit: inp.displayUnit,
              });
            }
          }
        } else {
          // Template added a brand-new input port
          const scopedName = renameMap.get(inp.symbol)!;
          if (usedNames.has(scopedName)) {
            throw Error(
              `Cannot add template input "${scopedName}" to "${model.name}": symbol already exists.`,
            );
          }
          usedNames.add(scopedName);
          const id = staged.create(undefined, model.id);
          const text = rewriteTemplateEquation(inp.defaultText, renameMap, 3);
          const res = staged.write(id, text);
          if (!res.ok) {
            throw Error(
              res.error ||
                `Failed adding new input "${inp.symbol}" on "${model.name}".`,
            );
          }
          rows[inp.symbol] = id;
          existingRegionIds.add(id);
          if (inp.displayUnit) {
            pendingDisplayUnits.push({ id, unit: inp.displayUnit });
          }
          updatedRegions++;
          instanceTouched = true;
        }
      }

      // 2. Sync equations (respecting the instance's active variant if applicable)
      for (const eq of template.equations) {
        const rawSource =
          activeTemplateVariant?.equations[eq.symbol] ?? eq.text;
        const desiredText = rewriteTemplateEquation(rawSource, renameMap, 3);
        const existingId = rows[eq.symbol];

        if (existingId && existingRegionIds.has(existingId)) {
          const cur = staged.state.regions.find((r) => r.id === existingId)!;
          if (cur.text.trim() !== desiredText.trim()) {
            const res = staged.write(existingId, desiredText);
            if (!res.ok) {
              throw Error(
                res.error ||
                  `Failed syncing equation "${eq.symbol}" on "${model.name}".`,
              );
            }
            updatedRegions++;
            instanceTouched = true;
          }
          if (eq.displayUnit && cur.displayUnit !== eq.displayUnit) {
            pendingDisplayUnits.push({ id: existingId, unit: eq.displayUnit });
            instanceTouched = true;
          }
        } else {
          // Template added a brand-new internal equation
          const scopedName = renameMap.get(eq.symbol)!;
          if (usedNames.has(scopedName)) {
            throw Error(
              `Cannot add template equation "${scopedName}" to "${model.name}": symbol already exists.`,
            );
          }
          usedNames.add(scopedName);
          const id = staged.create(undefined, model.id);
          const res = staged.write(id, desiredText);
          if (!res.ok) {
            throw Error(
              res.error ||
                `Failed adding new equation "${eq.symbol}" on "${model.name}".`,
            );
          }
          rows[eq.symbol] = id;
          existingRegionIds.add(id);
          if (eq.displayUnit) {
            pendingDisplayUnits.push({ id, unit: eq.displayUnit });
          }
          updatedRegions++;
          instanceTouched = true;
        }
      }

      // Apply display units after all equations are written
      for (const { id, unit } of pendingDisplayUnits) {
        staged.setResultDisplayUnit(id, unit);
      }

      // 3. Rebuild variants & check if model metadata needs updating
      const nextVariants = buildScopedVariants(template, renameMap, rows);
      const nextActiveVariant = nextVariants?.length
        ? model.activeVariant &&
          nextVariants.some((v) => v.id === model.activeVariant)
          ? model.activeVariant
          : nextVariants[0].id
        : undefined;

      const latestModel = staged.state.models!.find((m) => m.id === model.id)!;
      const boundary = modelBoundary(staged.state, latestModel.members);
      const nextInputs = [
        ...new Set([
          ...boundary.requiredInputs,
          ...template.inputs
            .map((i) => rows[i.symbol])
            .filter((id): id is string => !!id && existingRegionIds.has(id)),
        ]),
      ];
      const nextOutputs = [
        ...new Set([
          ...boundary.requiredOutputs,
          ...template.outputs
            .map((sym) => rows[sym])
            .filter((id): id is string => !!id && existingRegionIds.has(id)),
        ]),
      ];

      const variantsChanged = !sameJson(
        latestModel.variants ?? null,
        nextVariants ?? null,
      );
      const interfaceChanged =
        !sameJson(latestModel.inputs, nextInputs) ||
        !sameJson(latestModel.outputs, nextOutputs) ||
        latestModel.activeVariant !== nextActiveVariant;

      if (!instanceTouched && !variantsChanged && !interfaceChanged) {
        skipped.push(model.id);
        continue;
      }

      // Validate that all member regions evaluate cleanly after sync
      const afterProj = project(staged.state, "original");
      for (const rid of latestModel.members) {
        const err = afterProj.errors.get(rid);
        if (err) {
          const sym = afterProj.statements.get(rid)?.name ?? rid;
          throw Error(
            `Synced instance "${model.name}" failed validation at "${sym}": ${err}`,
          );
        }
      }

      const nextPresentation = latestModel.presentation
        ? { ...latestModel.presentation }
        : undefined;
      if (
        nextPresentation?.primaryOutput &&
        !nextOutputs.includes(nextPresentation.primaryOutput)
      ) {
        nextPresentation.primaryOutput = nextOutputs[0];
      }

      const updatedModel: NestedModel = {
        ...latestModel,
        inputs: nextInputs,
        outputs: nextOutputs,
        ...(nextVariants?.length
          ? { variants: nextVariants, activeVariant: nextActiveVariant }
          : {}),
        componentOrigin: {
          instance: prefix,
          revision: targetRevision,
          definition: template.id,
          definitionRevision: targetRevision,
          rows,
        },
        ...(nextPresentation ? { presentation: nextPresentation } : {}),
      };
      if (!nextVariants?.length) {
        delete updatedModel.variants;
        delete updatedModel.activeVariant;
      }

      const revision: f.Revision = {
        id: `revision:${crypto.randomUUID()}`,
        item: itemId("models", updatedModel.id),
        schema: "canvas-record@1",
        required: true,
        body: {
          document: staged.document.document,
          kind: "model",
          value: updatedModel as unknown as f.Json,
        },
      };
      staged.applyCommands([{ kind: "revise", item: revision.item, revision }]);

      synced.push(model.id);
    }

    if (prevActive !== "original") {
      staged.switchContext(prevActive);
    }
  });

  return {
    synced,
    updatedRegions,
    skipped,
    definitionRevision: targetRevision,
  };
}

/** Inspect all definition-linked scoped subsystem instances on `page`, reporting
 * their current `definitionRevision`, port bindings, and whether they are in sync
 * or drifted from a provided `SubsystemTemplate`. */
export function listScopedInstances(
  page: Page,
  definitionOrTemplate?: string | SubsystemTemplate,
  templateArg?: SubsystemTemplate,
): ScopedInstanceInfo[] {
  const template =
    typeof definitionOrTemplate === "object" && definitionOrTemplate !== null
      ? definitionOrTemplate
      : templateArg;
  const definitionId =
    typeof definitionOrTemplate === "string"
      ? definitionOrTemplate
      : template?.id;

  const expectedRevision = template
    ? computeTemplateRevision(template)
    : undefined;
  const proj = project(page, "original");
  const regionById = new Map(page.regions.map((r) => [r.id, r]));

  const results: ScopedInstanceInfo[] = [];

  for (const model of page.models ?? []) {
    const origin = model.componentOrigin;
    if (!origin) continue;
    if (definitionId !== undefined && origin.definition !== definitionId) {
      continue;
    }

    let prefix = origin.instance;
    try {
      prefix = inferInstancePrefix(page, model);
    } catch {
      /* Keep recorded origin.instance if inference fails */
    }

    const inputs: Record<string, string> = {};
    const outputs: Record<string, string> = {};
    const bindings: Record<string, string> = {};

    for (const [localSym, rid] of Object.entries(origin.rows)) {
      if (model.inputs.includes(rid)) inputs[localSym] = rid;
      if (model.outputs.includes(rid)) outputs[localSym] = rid;
      const explicitLinks = page.links?.[rid];
      if (explicitLinks && Object.keys(explicitLinks).length > 0) {
        bindings[localSym] = Object.values(explicitLinks)[0];
      } else {
        const stmt = proj.statements.get(rid);
        if (stmt?.relation === "=" && stmt.expression.kind === "name") {
          const target = proj.bindings[rid]?.[stmt.expression.name];
          if (target) bindings[localSym] = target;
        }
      }
    }

    const localDrift: string[] = [];
    let inSync: boolean | undefined;
    let drifted: boolean | undefined;

    if (template && expectedRevision && origin.definition === template.id) {
      const renameMap = buildRenameMap(template, prefix);
      const usedVarIds = new Set<string>();
      const variantById = new Map<string, SubsystemTemplateVariant>();
      for (const v of template.variants ?? []) {
        variantById.set(normalizeVariantId(v.id, usedVarIds), v);
      }
      const activeVar = model.activeVariant
        ? variantById.get(model.activeVariant)
        : undefined;

      for (const eq of template.equations) {
        const rid = origin.rows[eq.symbol];
        const region = rid ? regionById.get(rid) : undefined;
        if (!region) {
          localDrift.push(eq.symbol);
          continue;
        }
        const rawSource = activeVar?.equations[eq.symbol] ?? eq.text;
        try {
          const expectedText = rewriteTemplateEquation(rawSource, renameMap, 3);
          if (region.text.trim() !== expectedText.trim()) {
            localDrift.push(eq.symbol);
          }
        } catch {
          localDrift.push(eq.symbol);
        }
      }

      const revisionMatches = origin.definitionRevision === expectedRevision;
      inSync = revisionMatches && localDrift.length === 0;
      drifted = !inSync;
    }

    results.push({
      modelId: model.id,
      name: model.name,
      prefix,
      definition: origin.definition,
      definitionRevision: origin.definitionRevision,
      rows: { ...origin.rows },
      inputs,
      outputs,
      bindings,
      ...(model.activeVariant ? { activeVariant: model.activeVariant } : {}),
      ...(expectedRevision ? { expectedRevision } : {}),
      ...(inSync !== undefined ? { inSync, drifted } : {}),
      localDrift,
    });
  }

  return results;
}
