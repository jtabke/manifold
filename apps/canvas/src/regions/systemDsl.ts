/** Canonical, Git-diffable, bidirectional Declarative System DSL for Manifold.
 * Compiles to and from native Page / RegionSession state using validated
 * domain commands without duplicating the evaluator or breaking provenance. */
import {
  RegionSession,
  type Page,
  type Point,
  type Region,
} from "./document.ts";
import {
  defaultFoldedOutputs,
  modelBoundary,
  modelContents,
  modelParent,
  type NestedModel,
  type SubsystemVariant,
} from "./models.ts";
import { freeRegionPosition, positions, regionAdvance } from "./pageLayout.ts";
import type { SizingClosureLoop } from "./sizingClosure.ts";
import {
  SystemDslError,
  isExportableRegion,
  normalizeMathText,
  parseSystemDsl,
  slugifyId,
  stripAssignmentLhs,
  toSafeCanvasId,
  uniqueSafeId,
  type DslClosure,
  type DslCorner,
  type DslEquation,
  type DslNote,
  type DslSubsystem,
} from "./systemDslParser.ts";
import {
  modelMatchesSegment,
  resolveSymbolReference,
  resolveSymbolReferenceStrict,
} from "./systemDslSymbols.ts";
import { project } from "./worksheetProjection.ts";

export {
  MAX_DSL_BYTES,
  SystemDslError,
  parseSystemDsl,
  type DslClosure,
  type DslCorner,
  type DslCornerOverride,
  type DslDiagnostic,
  type DslEquation,
  type DslNote,
  type DslSubsystem,
  type DslVariant,
  type DslVariantEquation,
  type ParsedSystemDsl,
} from "./systemDslParser.ts";
export { exportPageToDsl, type ExportDslOptions } from "./systemDslExport.ts";
export {
  resolveSymbolReference,
  resolveSymbolReferenceStrict,
} from "./systemDslSymbols.ts";

export type BuildPageFromDslResult = {
  session: RegionSession;
  symbols: Record<string, string>;
  warnings: string[];
};

export type ApplyDslPatchResult = {
  updated: string[];
  added: string[];
  unchanged: number;
  symbols: Record<string, string>;
};

function writeRegionOrThrow(
  staged: RegionSession,
  id: string,
  text: string,
  line: number,
  fallbackMessage: string,
): void {
  const res = staged.write(id, text);
  if (!res.ok) {
    throw new SystemDslError(res.error || fallbackMessage, line);
  }
}

function createAndWrite(
  staged: RegionSession,
  at: Point,
  text: string,
  line: number,
  fallbackMessage: string,
  scopeModelId?: string,
): string {
  const id = staged.create(at, scopeModelId);
  writeRegionOrThrow(staged, id, text, line, fallbackMessage);
  return id;
}

function recordSymbol(
  symbols: Record<string, string>,
  key: string,
  rawSymbol: string,
  id: string,
): void {
  symbols[key] = id;
  if (key !== rawSymbol && !Object.hasOwn(symbols, rawSymbol)) {
    symbols[rawSymbol] = id;
  }
}

function resolveSubsystemInterface(
  page: Page,
  memberIds: string[],
  sub: DslSubsystem,
): { inputs: string[]; outputs: string[] } {
  const boundary = modelBoundary(page, memberIds);
  const inside = modelContents(page, memberIds);
  const proj = project(page, "original");

  const resolvePortList = (
    refs: readonly string[],
    allowed: readonly string[],
    kind: "inputs" | "outputs",
  ) => {
    const ids: string[] = [];
    for (const ref of refs) {
      let resolved: string | null = null;
      // Prefer matching inside this subsystem first
      for (const rid of inside) {
        if (proj.statements.get(rid)?.name === ref.replace(/^@/, "")) {
          resolved = rid;
          break;
        }
      }
      if (!resolved) resolved = resolveSymbolReference(page, ref);
      if (!resolved) {
        throw new SystemDslError(
          `Unknown ${kind.slice(0, -1)} port "${ref}" in subsystem "${sub.id}".`,
          sub.line,
        );
      }
      if (!allowed.includes(resolved)) {
        throw new SystemDslError(
          `Port "${ref}" is not a valid ${kind.slice(0, -1)} boundary for subsystem "${sub.id}".`,
          sub.line,
        );
      }
      ids.push(resolved);
    }
    return ids;
  };

  const inputs = sub.explicitInputs
    ? [
        ...new Set([
          ...boundary.requiredInputs,
          ...resolvePortList(sub.explicitInputs, boundary.inputs, "inputs"),
        ]),
      ]
    : [...boundary.inputs];

  const defaultOuts = defaultFoldedOutputs(page, memberIds);
  const outputs = sub.explicitOutputs
    ? [
        ...new Set([
          ...boundary.requiredOutputs,
          ...resolvePortList(sub.explicitOutputs, boundary.outputs, "outputs"),
        ]),
      ]
    : defaultOuts.length
      ? defaultOuts
      : [...boundary.outputs];

  return { inputs, outputs };
}

function buildVariantsForSubsystem(
  sub: DslSubsystem,
  memberRegionBySymbol: ReadonlyMap<string, string>,
): { variants: SubsystemVariant[]; activeVariantId?: string } {
  if (!sub.variants.length) return { variants: [] };
  const usedIds = new Set<string>();
  const rawToSafe = new Map<string, string>();
  const variants: SubsystemVariant[] = [];

  for (const v of sub.variants) {
    const safeId = uniqueSafeId(v.id, usedIds, "var");
    rawToSafe.set(v.id, safeId);
    const equations: Record<string, string> = {};
    for (const eq of v.equations) {
      const rid = memberRegionBySymbol.get(eq.symbol);
      if (!rid) {
        throw new SystemDslError(
          `Variant "${v.id}" in subsystem "${sub.id}" references "${eq.symbol}", which is not a member of "${sub.id}".`,
          eq.line,
        );
      }
      equations[rid] = eq.text;
    }
    variants.push({
      id: safeId,
      name: v.name,
      ...(v.description ? { description: v.description } : {}),
      equations,
    });
  }

  const activeVariantId = sub.activeVariant
    ? rawToSafe.get(sub.activeVariant)
    : undefined;
  return { variants, activeVariantId };
}

function attachVariants(
  staged: RegionSession,
  modelId: string,
  sub: DslSubsystem,
  memberRegionBySymbol: ReadonlyMap<string, string>,
): void {
  if (!sub.variants.length) return;
  const { variants, activeVariantId } = buildVariantsForSubsystem(
    sub,
    memberRegionBySymbol,
  );
  staged.setModelVariants(modelId, variants, activeVariantId);
  if (activeVariantId) {
    staged.switchModelVariant(modelId, activeVariantId);
  }
}

function buildNestedModelSpec(
  modelId: string,
  sub: DslSubsystem,
  members: string[],
  inputs: string[],
  outputs: string[],
  anchor: Point,
): NestedModel {
  return {
    id: modelId,
    name: sub.name,
    members,
    inputs,
    outputs,
    presentation: {
      ...(sub.folded ? { folded: true as const } : {}),
      at: anchor,
      ...(outputs[0] ? { primaryOutput: outputs[0] } : {}),
    },
  };
}

function resolveCornerOverrides(
  page: Page,
  corner: DslCorner,
): { region: string; text: string; line: number }[] {
  const proj = project(page, "original");
  return corner.overrides.map((ov) => {
    let rid: string;
    try {
      rid = resolveSymbolReferenceStrict(page, ov.ref);
    } catch (err) {
      throw new SystemDslError((err as Error).message, ov.line);
    }
    const targetSym = proj.statements.get(rid)?.name ?? ov.symbol;
    return {
      region: rid,
      text: `${targetSym} = ${stripAssignmentLhs(ov.text)}`,
      line: ov.line,
    };
  });
}

function resolveClosureEndpoints(
  page: Page,
  cl: DslClosure,
): { inputId: string; targetId: string } {
  try {
    return {
      inputId: resolveSymbolReferenceStrict(page, cl.guess),
      targetId: resolveSymbolReferenceStrict(page, cl.target),
    };
  } catch (err) {
    throw new SystemDslError((err as Error).message, cl.line);
  }
}

function buildClosureConfig(
  cl: DslClosure,
  id: string,
  inputId: string,
  targetId: string,
): SizingClosureLoop {
  return {
    id,
    name: cl.name ?? cl.id,
    inputId,
    targetId,
    ...(cl.tolerance !== undefined ? { tolerance: cl.tolerance } : {}),
    ...(cl.maxIterations !== undefined
      ? { maxIterations: cl.maxIterations }
      : {}),
    ...(cl.damping !== undefined ? { damping: cl.damping } : {}),
    ...(cl.enabled !== undefined ? { enabled: cl.enabled } : {}),
  };
}

/** Compile parsed Declarative System DSL into a live, evaluated RegionSession
 * with clean non-overlapping auto-layout via RegionSession's public commands. */
export function buildPageFromDsl(source: string): BuildPageFromDslResult {
  const parsed = parseSystemDsl(source);
  const session = new RegionSession();
  const warnings: string[] = [];
  const symbols: Record<string, string> = {};

  session.atomic((staged) => {
    if (parsed.title) {
      staged.renameDocument(parsed.title);
    }

    // 1. Place top-level notes, inputs, equations, and checks with clean non-overlapping layout
    const topInputs = parsed.statements.filter((s) => s.kind === "input");
    const topDerived = parsed.statements.filter((s) => s.kind !== "input");
    const displayUnitsToApply: { id: string; unit: string; line: number }[] =
      [];

    let yLeft = 48;
    for (const note of parsed.notes) {
      createAndWrite(
        staged,
        note.at ?? { x: 40, y: yLeft },
        note.text,
        note.line,
        "Failed to write note.",
      );
      if (!note.at) yLeft += regionAdvance(note.text);
    }

    for (const st of topInputs) {
      const id = createAndWrite(
        staged,
        st.at ?? { x: 40, y: yLeft },
        st.text,
        st.line,
        "Failed to write input.",
      );
      symbols[st.symbol] = id;
      if (st.displayUnit) {
        displayUnitsToApply.push({ id, unit: st.displayUnit, line: st.line });
      }
      if (!st.at) yLeft += regionAdvance(st.text);
    }

    let yMid = 48;
    const midX = topInputs.length || parsed.notes.length ? 430 : 40;
    for (const st of topDerived) {
      const id = createAndWrite(
        staged,
        st.at ?? { x: midX, y: yMid },
        st.text,
        st.line,
        `Failed to write ${st.kind}.`,
      );
      if (st.kind === "eq") symbols[st.symbol] = id;
      if (st.displayUnit) {
        displayUnitsToApply.push({ id, unit: st.displayUnit, line: st.line });
      }
      if (!st.at) yMid += regionAdvance(st.text);
    }

    // 2. Create all subsystem member regions first (so cross-subsystem references resolve!)
    const usedModelIds = new Set<string>(staged.state.regions.map((r) => r.id));
    type PendingSubsystem = {
      sub: DslSubsystem;
      pathPrefix: string;
      modelId: string;
      anchor: Point;
      memberIds: string[];
      memberRegionBySymbol: Map<string, string>;
      children: PendingSubsystem[];
    };

    const subBaseX =
      topDerived.length > 0
        ? 860
        : topInputs.length || parsed.notes.length
          ? 460
          : 40;
    let subSlot = 0;

    const createSubsystemMembers = (
      sub: DslSubsystem,
      parentPath: string,
    ): PendingSubsystem => {
      const pathPrefix = parentPath ? `${parentPath}.${sub.id}` : sub.id;
      const anchor = sub.at ?? {
        x: subBaseX + Math.floor(subSlot / 3) * 430,
        y: 48 + (subSlot % 3) * 300,
      };
      subSlot++;

      const memberIds: string[] = [];
      const memberRegionBySymbol = new Map<string, string>();
      let rowY = anchor.y;

      for (const note of sub.notes) {
        memberIds.push(
          createAndWrite(
            staged,
            note.at ?? { x: anchor.x, y: rowY },
            note.text,
            note.line,
            "Failed to write note.",
          ),
        );
        rowY += regionAdvance(note.text);
      }

      for (const st of sub.statements) {
        const id = createAndWrite(
          staged,
          st.at ?? { x: anchor.x, y: rowY },
          st.text,
          st.line,
          `Failed to write ${st.kind}.`,
        );
        memberIds.push(id);
        if (st.kind !== "check") {
          memberRegionBySymbol.set(st.symbol, id);
          recordSymbol(symbols, `${pathPrefix}.${st.symbol}`, st.symbol, id);
        }
        if (st.displayUnit) {
          displayUnitsToApply.push({ id, unit: st.displayUnit, line: st.line });
        }
        rowY += regionAdvance(st.text);
      }

      const children = sub.subsystems.map((child) =>
        createSubsystemMembers(child, pathPrefix),
      );
      for (const child of children) {
        for (const [sym, rid] of child.memberRegionBySymbol) {
          if (!memberRegionBySymbol.has(sym)) {
            memberRegionBySymbol.set(sym, rid);
          }
        }
      }

      const modelId = uniqueSafeId(
        sub.explicitId ?? sub.id,
        usedModelIds,
        "model",
      );
      return {
        sub,
        pathPrefix,
        modelId,
        anchor,
        memberIds,
        memberRegionBySymbol,
        children,
      };
    };

    const pendingSubsystems = parsed.subsystems.map((sub) =>
      createSubsystemMembers(sub, ""),
    );

    // 3. Apply displayUnit annotations now that all equations are present
    for (const item of displayUnitsToApply) {
      try {
        staged.setResultDisplayUnit(item.id, item.unit);
      } catch (err) {
        warnings.push(
          `Line ${item.line}: could not apply @unit(${item.unit}): ${(err as Error).message}`,
        );
      }
    }

    // 4. Wrap subsystems bottom-up into validated NestedModels + attach variants
    const finalizeSubsystem = (node: PendingSubsystem): string => {
      const childModelIds = node.children.map((c) => finalizeSubsystem(c));
      const allMemberIds = [...node.memberIds, ...childModelIds];
      if (!allMemberIds.length) {
        throw new SystemDslError(
          `Subsystem "${node.sub.id}" must contain at least one note, input, eq, check, or nested subsystem.`,
          node.sub.line,
        );
      }
      const { inputs, outputs } = resolveSubsystemInterface(
        staged.state,
        allMemberIds,
        node.sub,
      );
      staged.createWorksheetModel(
        buildNestedModelSpec(
          node.modelId,
          node.sub,
          allMemberIds,
          inputs,
          outputs,
          node.anchor,
        ),
        node.anchor,
        !node.sub.at,
      );
      attachVariants(staged, node.modelId, node.sub, node.memberRegionBySymbol);
      return node.modelId;
    };

    for (const node of pendingSubsystems) {
      finalizeSubsystem(node);
    }

    // 5. Create operating corners (`page.contexts` beyond `original`)
    let activeCornerId: string | undefined;
    for (const corner of parsed.corners) {
      const inputs = resolveCornerOverrides(staged.state, corner).map(
        ({ region, text }) => ({ region, text }),
      );
      try {
        const ctxId = staged.saveScenario(corner.label, inputs);
        if (corner.active) activeCornerId = ctxId;
      } catch (err) {
        throw new SystemDslError(
          `Corner "${corner.id}" failed: ${(err as Error).message}`,
          corner.line,
        );
      }
    }

    // 6. Create sizing closures (`page.closures`)
    const usedClosureIds = new Set<string>();
    for (const cl of parsed.closures) {
      const { inputId, targetId } = resolveClosureEndpoints(staged.state, cl);
      const closureId = uniqueSafeId(
        cl.explicitId ?? cl.id,
        usedClosureIds,
        "closure",
      );
      try {
        staged.setSizingClosure(
          buildClosureConfig(cl, closureId, inputId, targetId),
        );
      } catch (err) {
        throw new SystemDslError(
          `Closure "${cl.id}" failed: ${(err as Error).message}`,
          cl.line,
        );
      }
    }

    if (activeCornerId) {
      staged.switchContext(activeCornerId);
    }
  });

  // Collect evaluation diagnostics as non-fatal warnings
  const finalProj = project(session.state, "original");
  for (const [rid, err] of finalProj.errors) {
    const stmt = finalProj.statements.get(rid);
    warnings.push(`${stmt?.name ?? rid}: ${err}`);
  }

  return { session, symbols, warnings };
}

function findMatchingModel(
  page: Page,
  sub: DslSubsystem,
  parentModelId?: string,
): NestedModel | undefined {
  const models = page.models ?? [];
  const inScope = (m: NestedModel) =>
    parentModelId === undefined
      ? !modelParent(page, m.id)
      : modelParent(page, m.id) === parentModelId;

  if (sub.explicitId) {
    const exact = models.find((m) => m.id === sub.explicitId);
    if (exact) return exact;
  }
  const byId = models.find((m) => inScope(m) && modelMatchesSegment(m, sub.id));
  if (byId) return byId;
  return models.find(
    (m) =>
      inScope(m) &&
      (m.name.toLowerCase() === sub.name.toLowerCase() ||
        slugifyId(m.name, "") === slugifyId(sub.name, "")),
  );
}

function findFreeSpot(page: Page, scopeModelId?: string): Point {
  const pos = positions(page);
  const scopeRegions = page.regions.filter(
    (r) => modelParent(page, r.id) === scopeModelId,
  );
  const obstacles = scopeRegions.map((r) => ({
    x: pos[r.id]?.x ?? 40,
    y: pos[r.id]?.y ?? 48,
    width: 500,
    height: regionAdvance(r.text),
  }));
  const anchor = scopeRegions.length
    ? {
        x: pos[scopeRegions[0].id]?.x ?? 40,
        y:
          Math.max(
            ...scopeRegions.map(
              (r) => (pos[r.id]?.y ?? 48) + regionAdvance(r.text),
            ),
          ) + 12,
      }
    : { x: 40, y: 48 };
  return freeRegionPosition(anchor, 76, obstacles);
}

/** Apply targeted semantic edits from Declarative System DSL onto an existing live
 * RegionSession, matching equations/subsystems/corners/closures by symbol name
 * while preserving unrelated layout, plots, live views, IDs, and provenance. */
export function applyDslPatch(
  session: RegionSession,
  source: string,
): ApplyDslPatchResult {
  const parsed = parseSystemDsl(source);
  const updated: string[] = [];
  const added: string[] = [];
  let unchanged = 0;
  const symbols: Record<string, string> = {};

  session.atomic((staged) => {
    const initialActive = staged.state.active;
    if (initialActive !== "original") {
      staged.switchContext("original");
    }

    if (parsed.title !== undefined && parsed.title !== staged.state.title) {
      staged.renameDocument(parsed.title);
    }

    const pendingDisplayUnits: {
      id: string;
      unit: string;
      key: string;
      wasNew: boolean;
      wasUpdated: boolean;
    }[] = [];

    const matchExistingRegion = (
      st: DslEquation,
      scopeModelId?: string,
    ): Region | undefined => {
      const page = staged.state;
      const proj = project(page, "original");
      if (st.id) {
        const byId = page.regions.find((r) => r.id === st.id);
        if (byId) return byId;
      }
      const candidates = page.regions.filter(
        (r) =>
          isExportableRegion(r) && modelParent(page, r.id) === scopeModelId,
      );
      if (st.kind === "check") {
        const norm = st.text.trim();
        const exact = candidates.find((r) => r.text.trim() === norm);
        if (exact) return exact;
        const sameTarget = candidates.filter((r) => {
          const s = proj.statements.get(r.id);
          return s && s.relation === st.relation && s.name === st.symbol;
        });
        return sameTarget.length === 1 ? sameTarget[0] : undefined;
      }
      // Match `input` / `eq` by symbol name in the target scope first
      const inScope = candidates.find((r) => {
        const s = proj.statements.get(r.id);
        return s?.relation === "=" && !s.anonymous && s.name === st.symbol;
      });
      if (inScope) return inScope;
      // For top-level statements, also allow matching a unique global symbol so a concise patch
      // like `input r_th = 2.0 K/W` can patch a unique symbol anywhere on the page!
      if (scopeModelId === undefined) {
        const globalMatches = proj.sources[st.symbol] ?? [];
        if (globalMatches.length === 1) {
          return page.regions.find((r) => r.id === globalMatches[0]);
        }
      }
      return undefined;
    };

    const patchNote = (note: DslNote, scopeModelId?: string): string => {
      const page = staged.state;
      const existing = note.id
        ? page.regions.find((r) => r.id === note.id)
        : page.regions.find(
            (r) =>
              modelParent(page, r.id) === scopeModelId && r.text === note.text,
          );
      if (existing) {
        if (existing.text !== note.text) {
          writeRegionOrThrow(
            staged,
            existing.id,
            note.text,
            note.line,
            "Failed to update note.",
          );
          updated.push(existing.id);
        } else {
          unchanged++;
        }
        return existing.id;
      }
      const id = createAndWrite(
        staged,
        note.at ?? findFreeSpot(staged.state, scopeModelId),
        note.text,
        note.line,
        "Failed to create note.",
        scopeModelId,
      );
      added.push(id);
      return id;
    };

    const patchStatement = (
      st: DslEquation,
      scopeModelId: string | undefined,
      symbolKeyPrefix: string,
    ): string => {
      const key =
        st.kind === "check"
          ? `${symbolKeyPrefix}check:${st.symbol}`
          : `${symbolKeyPrefix}${st.symbol}`;
      const existing = matchExistingRegion(st, scopeModelId);
      let id: string;
      if (existing) {
        id = existing.id;
        const changedText =
          normalizeMathText(existing.text) !== normalizeMathText(st.text);
        if (changedText) {
          writeRegionOrThrow(
            staged,
            id,
            st.text,
            st.line,
            `Failed to update "${st.symbol}".`,
          );
          updated.push(key);
        }
        if (st.displayUnit && existing.displayUnit !== st.displayUnit) {
          pendingDisplayUnits.push({
            id,
            unit: st.displayUnit,
            key,
            wasNew: false,
            wasUpdated: changedText,
          });
        } else if (!changedText) {
          unchanged++;
        }
      } else {
        id = createAndWrite(
          staged,
          st.at ?? findFreeSpot(staged.state, scopeModelId),
          st.text,
          st.line,
          `Failed to add "${st.symbol}".`,
          scopeModelId,
        );
        added.push(key);
        if (st.displayUnit) {
          pendingDisplayUnits.push({
            id,
            unit: st.displayUnit,
            key,
            wasNew: true,
            wasUpdated: false,
          });
        }
      }
      if (st.kind !== "check") {
        recordSymbol(symbols, key, st.symbol, id);
      }
      return id;
    };

    // 1. Patch top-level notes & statements
    for (const note of parsed.notes) {
      patchNote(note, undefined);
    }
    for (const st of parsed.statements) {
      patchStatement(st, undefined, "");
    }

    // 2. Patch or create subsystems recursively
    const patchSubsystem = (
      sub: DslSubsystem,
      parentModelId: string | undefined,
      parentPath: string,
    ): string => {
      const pathPrefix = parentPath ? `${parentPath}.${sub.id}` : sub.id;
      const existingModel = findMatchingModel(staged.state, sub, parentModelId);

      if (existingModel) {
        for (const note of sub.notes) {
          patchNote(note, existingModel.id);
        }
        for (const st of sub.statements) {
          patchStatement(st, existingModel.id, `${pathPrefix}.`);
        }
        for (const child of sub.subsystems) {
          patchSubsystem(child, existingModel.id, pathPrefix);
        }

        // Refresh member map after patching/adding children
        const refreshedModel = staged.state.models!.find(
          (m) => m.id === existingModel.id,
        )!;
        const proj = project(staged.state, "original");
        const memberBySym = new Map<string, string>();
        for (const rid of modelContents(staged.state, refreshedModel.members)) {
          const s = proj.statements.get(rid);
          if (s?.relation === "=" && !s.anonymous) {
            memberBySym.set(s.name, rid);
          }
        }
        if (refreshedModel.componentOrigin) {
          for (const [localSym, rid] of Object.entries(
            refreshedModel.componentOrigin.rows,
          )) {
            if (!memberBySym.has(localSym)) memberBySym.set(localSym, rid);
          }
        }

        const { inputs, outputs } = resolveSubsystemInterface(
          staged.state,
          refreshedModel.members,
          sub,
        );
        if (
          refreshedModel.name !== sub.name ||
          JSON.stringify(refreshedModel.inputs) !== JSON.stringify(inputs) ||
          JSON.stringify(refreshedModel.outputs) !== JSON.stringify(outputs)
        ) {
          staged.exposeModel(existingModel.id, inputs, outputs, sub.name);
        }
        if (sub.folded !== undefined) {
          staged.setWorksheetModelFolded(existingModel.id, sub.folded);
        }
        const markSubsystemUpdated = () => {
          const tag = `subsystem:${pathPrefix}`;
          if (!updated.includes(tag)) updated.push(tag);
        };
        if (sub.variants.length) {
          const { variants, activeVariantId } = buildVariantsForSubsystem(
            sub,
            memberBySym,
          );
          const prevActive = refreshedModel.activeVariant;
          if (
            JSON.stringify(refreshedModel.variants ?? []) !==
            JSON.stringify(variants)
          ) {
            staged.setModelVariants(
              existingModel.id,
              variants,
              activeVariantId,
            );
            markSubsystemUpdated();
          }
          if (activeVariantId && activeVariantId !== prevActive) {
            staged.switchModelVariant(existingModel.id, activeVariantId);
            markSubsystemUpdated();
          }
        } else if (sub.activeVariant) {
          const targetId = toSafeCanvasId(sub.activeVariant, "var");
          const matchedVar = refreshedModel.variants?.find(
            (v) => v.id === sub.activeVariant || v.id === targetId,
          );
          if (!matchedVar) {
            throw new SystemDslError(
              `Active variant "${sub.activeVariant}" does not exist on subsystem "${sub.id}".`,
              sub.line,
            );
          }
          if (refreshedModel.activeVariant !== matchedVar.id) {
            staged.switchModelVariant(existingModel.id, matchedVar.id);
            markSubsystemUpdated();
          }
        }
        return existingModel.id;
      }

      // Brand-new subsystem
      if (
        !sub.notes.length &&
        !sub.statements.length &&
        !sub.subsystems.length
      ) {
        throw new SystemDslError(
          `New subsystem "${sub.id}" must contain at least one note, input, eq, check, or nested subsystem.`,
          sub.line,
        );
      }
      const anchor = sub.at ?? findFreeSpot(staged.state, parentModelId);
      const memberIds: string[] = [];
      const memberBySym = new Map<string, string>();
      let rowY = anchor.y;

      for (const note of sub.notes) {
        const id = createAndWrite(
          staged,
          note.at ?? { x: anchor.x, y: rowY },
          note.text,
          note.line,
          "Failed to add note.",
        );
        memberIds.push(id);
        added.push(id);
        rowY += regionAdvance(note.text);
      }
      for (const st of sub.statements) {
        const id = createAndWrite(
          staged,
          st.at ?? { x: anchor.x, y: rowY },
          st.text,
          st.line,
          `Failed to add "${st.symbol}".`,
        );
        memberIds.push(id);
        const key =
          st.kind === "check"
            ? `${pathPrefix}.check:${st.symbol}`
            : `${pathPrefix}.${st.symbol}`;
        added.push(key);
        if (st.kind !== "check") {
          memberBySym.set(st.symbol, id);
          recordSymbol(symbols, key, st.symbol, id);
        }
        if (st.displayUnit) {
          pendingDisplayUnits.push({
            id,
            unit: st.displayUnit,
            key,
            wasNew: true,
            wasUpdated: false,
          });
        }
        rowY += regionAdvance(st.text);
      }
      const childIds = sub.subsystems.map((c) =>
        patchSubsystem(c, undefined, pathPrefix),
      );
      const allMembers = [...memberIds, ...childIds];
      const usedIds = new Set<string>([
        ...staged.state.regions.map((r) => r.id),
        ...(staged.state.models ?? []).map((m) => m.id),
      ]);
      const modelId = uniqueSafeId(sub.explicitId ?? sub.id, usedIds, "model");
      const { inputs, outputs } = resolveSubsystemInterface(
        staged.state,
        allMembers,
        sub,
      );
      staged.createWorksheetModel(
        buildNestedModelSpec(modelId, sub, allMembers, inputs, outputs, anchor),
        anchor,
        !sub.at,
      );
      if (parentModelId) {
        staged.addModelMember(parentModelId, modelId);
      }
      attachVariants(staged, modelId, sub, memberBySym);
      return modelId;
    };

    for (const sub of parsed.subsystems) {
      patchSubsystem(sub, undefined, "");
    }

    // 3. Apply pending display unit updates after all equations have been written
    for (const item of pendingDisplayUnits) {
      staged.setResultDisplayUnit(item.id, item.unit);
      if (!item.wasNew && !item.wasUpdated) {
        updated.push(item.key);
      }
    }

    // 4. Patch or add operating corners
    let targetActiveContext = initialActive;
    for (const corner of parsed.corners) {
      const existingCtx = staged.state.contexts.find(
        (c) =>
          c.id !== "original" &&
          (c.id === corner.explicitId ||
            c.id === corner.id ||
            c.label.toLowerCase() === corner.label.toLowerCase() ||
            slugifyId(c.label, "") === slugifyId(corner.id, "")),
      );
      const resolvedOverrides = resolveCornerOverrides(staged.state, corner);

      if (existingCtx) {
        staged.switchContext(existingCtx.id);
        let cornerChanged = false;
        for (const ov of resolvedOverrides) {
          const curText =
            existingCtx.overrides[ov.region] ?? existingCtx.base[ov.region];
          if (
            curText === undefined ||
            normalizeMathText(curText) !== normalizeMathText(ov.text)
          ) {
            writeRegionOrThrow(
              staged,
              ov.region,
              ov.text,
              ov.line,
              `Failed to update corner "${corner.id}".`,
            );
            cornerChanged = true;
          }
        }
        staged.switchContext("original");
        if (cornerChanged) updated.push(`corner:${corner.id}`);
        else unchanged++;
        if (corner.active) targetActiveContext = existingCtx.id;
      } else {
        try {
          const ctxId = staged.saveScenario(
            corner.label,
            resolvedOverrides.map(({ region, text }) => ({ region, text })),
          );
          added.push(`corner:${corner.id}`);
          if (corner.active) targetActiveContext = ctxId;
        } catch (err) {
          throw new SystemDslError(
            `Corner "${corner.id}" failed: ${(err as Error).message}`,
            corner.line,
          );
        }
      }
    }

    // 5. Patch or add sizing closures
    const existingClosureIds = new Set(
      (staged.state.closures ?? []).map((c) => c.id),
    );
    for (const cl of parsed.closures) {
      const { inputId, targetId } = resolveClosureEndpoints(staged.state, cl);
      const existing: SizingClosureLoop | undefined = (
        staged.state.closures ?? []
      ).find(
        (c) =>
          (cl.explicitId && c.id === cl.explicitId) ||
          c.id === cl.id ||
          (c.name && slugifyId(c.name, "") === slugifyId(cl.id, "")) ||
          c.inputId === inputId,
      );
      const nextName = cl.name ?? cl.id;
      if (existing) {
        const sameLoop =
          existing.inputId === inputId &&
          existing.targetId === targetId &&
          existing.name === nextName &&
          existing.tolerance === cl.tolerance &&
          existing.maxIterations === cl.maxIterations &&
          existing.damping === cl.damping &&
          existing.enabled === cl.enabled;
        if (sameLoop) {
          unchanged++;
        } else {
          staged.setSizingClosure(
            buildClosureConfig(cl, existing.id, inputId, targetId),
          );
          updated.push(`closure:${cl.id}`);
        }
      } else {
        const id = uniqueSafeId(
          cl.explicitId ?? cl.id,
          existingClosureIds,
          "closure",
        );
        staged.setSizingClosure(buildClosureConfig(cl, id, inputId, targetId));
        added.push(`closure:${cl.id}`);
      }
    }

    if (
      targetActiveContext !== staged.state.active &&
      staged.state.contexts.some((c) => c.id === targetActiveContext)
    ) {
      staged.switchContext(targetActiveContext);
    }
  });

  // Populate symbols map with all resolved named regions on the patched page
  const finalProj = project(session.state, "original");
  for (const r of session.state.regions) {
    const stmt = finalProj.statements.get(r.id);
    if (stmt?.relation === "=" && !stmt.anonymous) {
      if (!Object.hasOwn(symbols, stmt.name)) {
        symbols[stmt.name] = r.id;
      }
    }
  }

  return { updated, added, unchanged, symbols };
}
