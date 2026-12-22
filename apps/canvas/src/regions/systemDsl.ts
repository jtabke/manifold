/** Canonical, Git-diffable, bidirectional Declarative System DSL for Manifold.
 * Compiles to and from native Page / RegionSession state using validated
 * domain commands without duplicating the evaluator or breaking provenance. */
import type {
  CatalogSourceSpec,
  CatalogSynthesizerSpec,
} from "./catalogSynthesizer.ts";
import { readCsv } from "./dataSources.ts";
import {
  RegionSession,
  type Page,
  type Point,
  type Region,
} from "./document.ts";
import type { ExternalComputeNodeSpec } from "./externalCompute.ts";
import { sameJson } from "./immutableJson.ts";
import {
  liveViewReferences,
  remapLiveView,
  type LivePanel,
  type LiveView,
} from "./liveView.ts";
import type {
  MissionExportBinding,
  MissionProfileSpec,
  PhaseRateSpec,
  StateCouplingSpec,
  StatePhaseSpec,
  StateVarSpec,
} from "./missionProfile.ts";
import {
  defaultFoldedOutputs,
  modelBoundary,
  modelContents,
  modelParent,
  type NestedModel,
  type SubsystemVariant,
} from "./models.ts";
import { freeRegionPosition, positions, regionAdvance } from "./pageLayout.ts";
import type {
  BlueprintSpec,
  ParametricClearanceSpec,
  ParametricEnvelopeSpec,
  ParametricShapeSpec,
} from "./parametricBlueprint.ts";
import type { SizingClosureLoop } from "./sizingClosure.ts";
import {
  SystemDslError,
  isExportableRegion,
  normalizeMathText,
  parseSystemDsl,
  serializeCsvTable,
  slugifyId,
  stripAssignmentLhs,
  toSafeCanvasId,
  uniqueSafeId,
  type DslBlueprint,
  type DslBom,
  type DslCatalog,
  type DslClosure,
  type DslCorner,
  type DslEquation,
  type DslExternal,
  type DslNote,
  type DslOde,
  type DslSubsystem,
  type DslValueOrRef,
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
  type DslBlueprint,
  type DslBlueprintClearance,
  type DslBlueprintEnvelope,
  type DslBlueprintShape,
  type DslBom,
  type DslBomUse,
  type DslCatalog,
  type DslClosure,
  type DslCorner,
  type DslCornerOverride,
  type DslDiagnostic,
  type DslEquation,
  type DslExternal,
  type DslExternalBinding,
  type DslNote,
  type DslOde,
  type DslOdeCoupling,
  type DslOdeExport,
  type DslOdePhase,
  type DslOdeRate,
  type DslOdeState,
  type DslSubsystem,
  type DslValueOrRef,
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

function resolveRefOrThrow(page: Page, ref: string, line: number): string {
  try {
    return resolveSymbolReferenceStrict(page, ref);
  } catch (err) {
    throw new SystemDslError((err as Error).message, line);
  }
}

function resolveConstraintReferenceStrict(
  page: Page,
  ref: string,
  line: number,
): string {
  const trimmed = ref.trim();
  const clean = trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
  const proj = project(page, "original");

  // 1. Direct region ID match
  if (
    page.regions.some((r) => r.id === clean) &&
    proj.kinds[clean] === "constraint"
  ) {
    return clean;
  }

  // 2. Scoped subsystem.symbol match
  if (clean.includes(".")) {
    const parts = clean.split(".").map((p) => p.trim());
    const modelSegments = parts.slice(0, -1);
    const leaf = parts[parts.length - 1];
    const allModels = page.models ?? [];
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
    const found = new Set<string>();
    for (const model of candidates) {
      const inside = modelContents(page, model.members);
      const prefix = model.componentOrigin?.instance;
      for (const rid of inside) {
        const stmt = proj.statements.get(rid);
        if (
          proj.kinds[rid] === "constraint" &&
          stmt &&
          (stmt.name === leaf || (prefix && stmt.name === `${prefix}_${leaf}`))
        ) {
          found.add(rid);
        }
      }
    }
    if (found.size === 1) return [...found][0];
    if (found.size > 1) {
      throw new SystemDslError(
        `Ambiguous constraint reference "${ref}" matches ${found.size} checks.`,
        line,
      );
    }
    throw new SystemDslError(
      `Unresolved constraint reference "${ref}" on workspace.`,
      line,
    );
  }

  // 3. Unqualified constraint symbol match
  const matching = page.regions.filter((r) => {
    const stmt = proj.statements.get(r.id);
    return proj.kinds[r.id] === "constraint" && stmt && stmt.name === clean;
  });
  if (matching.length === 1) return matching[0].id;
  if (matching.length > 1) {
    throw new SystemDslError(
      `Ambiguous constraint reference "${ref}" matches ${matching.length} checks. Qualify with a subsystem path or exact region ID.`,
      line,
    );
  }
  throw new SystemDslError(
    `Unresolved constraint reference "${ref}" on workspace.`,
    line,
  );
}

function resolveCatalogDatasetStrict(
  page: Page,
  catalogRef: string,
  catalogIdMap: ReadonlyMap<string, string>,
  line: number,
): Region {
  const clean = catalogRef.trim().replace(/^@/, "");
  const mappedId =
    catalogIdMap.get(clean) ?? catalogIdMap.get(slugifyId(clean, ""));
  if (mappedId) {
    const found = page.regions.find((r) => r.id === mappedId && r.data);
    if (found) return found;
  }
  const exact = page.regions.find((r) => r.id === clean && r.data);
  if (exact) return exact;

  const cleanSlug = slugifyId(clean, "");
  const matches = page.regions.filter(
    (r) =>
      !!r.data &&
      (r.data.name.toLowerCase() === clean.toLowerCase() ||
        (cleanSlug && slugifyId(r.data.name, "") === cleanSlug)),
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new SystemDslError(
      `Ambiguous catalog reference "${catalogRef}" matches ${matches.length} CSV datasets.`,
      line,
    );
  }
  throw new SystemDslError(
    `Unresolved catalog reference "${catalogRef}" on workspace.`,
    line,
  );
}

function assignValOrRef<KNum extends string, KId extends string>(
  page: Page,
  target: Partial<Record<KNum, number> & Record<KId, string>>,
  numKey: KNum,
  idKey: KId,
  val: DslValueOrRef | undefined,
  line: number,
): void {
  if (!val) return;
  if (val.kind === "number") {
    target[numKey] = val.value as never;
  } else {
    target[idKey] = resolveRefOrThrow(page, val.ref, line) as never;
  }
}

function compileBlueprintSpec(page: Page, bp: DslBlueprint): BlueprintSpec {
  const spec: BlueprintSpec = { preset: bp.preset };
  if (bp.preset === "parametric") {
    if (bp.unitLabel !== undefined) spec.unitLabel = bp.unitLabel;
    if (bp.unitScale !== undefined) spec.unitScale = bp.unitScale;
    if (bp.envelope) {
      const env: ParametricEnvelopeSpec = {};
      assignValOrRef(
        page,
        env,
        "width",
        "widthId",
        bp.envelope.width,
        bp.envelope.line,
      );
      assignValOrRef(
        page,
        env,
        "height",
        "heightId",
        bp.envelope.height,
        bp.envelope.line,
      );
      if (bp.envelope.label !== undefined) env.label = bp.envelope.label;
      spec.envelope = env;
    }
    spec.shapes = bp.shapes.map((s): ParametricShapeSpec => {
      const shape: ParametricShapeSpec = {
        id: s.id,
        label: s.label,
        kind: s.kind,
      };
      assignValOrRef(page, shape, "x", "xId", s.x, s.line);
      assignValOrRef(page, shape, "y", "yId", s.y, s.line);
      assignValOrRef(page, shape, "width", "widthId", s.width, s.line);
      assignValOrRef(page, shape, "height", "heightId", s.height, s.line);
      assignValOrRef(page, shape, "radius", "radiusId", s.radius, s.line);
      assignValOrRef(
        page,
        shape,
        "rotationDeg",
        "rotationDegId",
        s.rotationDeg,
        s.line,
      );
      if (s.points) {
        shape.points = s.points.map((pt) => ({ x: pt.x, y: pt.y }));
      }
      if (s.role !== undefined) shape.role = s.role;
      if (s.color !== undefined) shape.color = s.color;
      if (s.dragProp !== undefined && s.dragVarRef !== undefined) {
        shape.dragProp = s.dragProp;
        shape.dragVarId = resolveRefOrThrow(page, s.dragVarRef, s.line);
      }
      return shape;
    });
    if (bp.clearances.length) {
      spec.clearances = bp.clearances.map((c): ParametricClearanceSpec => {
        const clr: ParametricClearanceSpec = {
          id: c.id,
          label: c.label,
          aId: c.aId,
          bId: c.bId,
        };
        assignValOrRef(page, clr, "minGap", "minGapId", c.minGap, c.line);
        return clr;
      });
    }
  } else if (bp.preset === "aircraft-top") {
    if (bp.diskAreaRef)
      spec.diskAreaId = resolveRefOrThrow(page, bp.diskAreaRef, bp.line);
    if (bp.wingspanRef)
      spec.wingspanId = resolveRefOrThrow(page, bp.wingspanRef, bp.line);
    if (bp.wingspanM !== undefined) spec.wingspanM = bp.wingspanM;
    if (bp.ldRef) spec.ldId = resolveRefOrThrow(page, bp.ldRef, bp.line);
    if (bp.grossMassRef)
      spec.grossMassId = resolveRefOrThrow(page, bp.grossMassRef, bp.line);
    if (bp.payloadMassRef)
      spec.payloadMassId = resolveRefOrThrow(page, bp.payloadMassRef, bp.line);
    if (bp.rotorCount !== undefined) spec.rotorCount = bp.rotorCount;
    if (bp.fuselageWidthM !== undefined)
      spec.fuselageWidthM = bp.fuselageWidthM;
    if (bp.fuselageLengthM !== undefined)
      spec.fuselageLengthM = bp.fuselageLengthM;
    if (bp.boxWidthM !== undefined) spec.boxWidthM = bp.boxWidthM;
    if (bp.boxLengthM !== undefined) spec.boxLengthM = bp.boxLengthM;
    if (bp.minClearanceM !== undefined) spec.minClearanceM = bp.minClearanceM;
  } else if (bp.preset === "beam-section") {
    if (bp.widthRef)
      spec.widthId = resolveRefOrThrow(page, bp.widthRef, bp.line);
    if (bp.heightRef)
      spec.heightId = resolveRefOrThrow(page, bp.heightRef, bp.line);
    if (bp.safetyFactorRef)
      spec.safetyFactorId = resolveRefOrThrow(
        page,
        bp.safetyFactorRef,
        bp.line,
      );
    if (bp.wallFraction !== undefined) spec.wallFraction = bp.wallFraction;
  }
  return spec;
}

function compileOdeSpec(page: Page, ode: DslOde): MissionProfileSpec {
  const states: StateVarSpec[] = ode.states.map((s) => {
    const sv: StateVarSpec = {
      id: s.id,
      name: s.name,
      unit: s.unit,
    };
    assignValOrRef(page, sv, "initial", "initialId", s.initial, s.line);
    assignValOrRef(page, sv, "min", "minId", s.min, s.line);
    assignValOrRef(page, sv, "max", "maxId", s.max, s.line);
    if (s.color !== undefined) sv.color = s.color;
    return sv;
  });

  const phases: StatePhaseSpec[] = ode.phases.map((ph) => {
    const rates: Record<string, PhaseRateSpec> = {};
    for (const [sid, r] of Object.entries(ph.rates)) {
      const pr: PhaseRateSpec = {};
      assignValOrRef(page, pr, "rate", "rateId", r.rate, r.line);
      if (r.rateScale !== undefined) pr.rateScale = r.rateScale;
      assignValOrRef(page, pr, "decay", "decayId", r.decay, r.line);
      assignValOrRef(page, pr, "eq", "eqId", r.eq, r.line);
      assignValOrRef(page, pr, "stepDelta", "stepDeltaId", r.stepDelta, r.line);
      if (r.clampMin !== undefined) pr.clampMin = r.clampMin;
      if (r.clampMax !== undefined) pr.clampMax = r.clampMax;
      if (r.couplings.length) {
        pr.couplings = r.couplings.map((cp): StateCouplingSpec => {
          const out: StateCouplingSpec = { stateId: cp.stateId };
          assignValOrRef(page, out, "coeff", "coeffId", cp.coeff, cp.line);
          if (cp.power !== undefined) out.power = cp.power;
          return out;
        });
      }
      rates[sid] = pr;
    }
    const specPhase: StatePhaseSpec = {
      id: ph.id,
      name: ph.name,
      rates,
    };
    assignValOrRef(
      page,
      specPhase,
      "durationS",
      "durationId",
      ph.duration,
      ph.line,
    );
    return specPhase;
  });

  const exportBindings: MissionExportBinding[] = ode.exports.map((ex) => ({
    regionId: resolveRefOrThrow(page, ex.targetRef, ex.line),
    stateId: ex.stateId,
    metric: ex.metric,
  }));

  return {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states,
    phases,
    ...(exportBindings.length ? { exportBindings } : {}),
  };
}

function compileBomSpec(
  page: Page,
  bom: DslBom,
  catalogIdMap: ReadonlyMap<string, string>,
): CatalogSynthesizerSpec {
  const objectiveId = resolveRefOrThrow(page, bom.objectiveRef, bom.line);
  const secondaryId = bom.secondaryRef
    ? resolveRefOrThrow(page, bom.secondaryRef, bom.line)
    : undefined;

  const catalogs: CatalogSourceSpec[] = bom.uses.map((u) => {
    const dsRegion = resolveCatalogDatasetStrict(
      page,
      u.catalogRef,
      catalogIdMap,
      u.line,
    );
    const table = readCsv(dsRegion.data!);
    if (u.labelColumn && !table.headers.includes(u.labelColumn)) {
      throw new SystemDslError(
        `Catalog "${u.catalogRef}" does not contain label column "${u.labelColumn}". Available columns: ${table.headers.join(", ")}.`,
        u.line,
      );
    }
    const columnBindings: Record<string, string> = {};
    for (const [col, targetRef] of Object.entries(u.columnBindings)) {
      if (!table.headers.includes(col)) {
        throw new SystemDslError(
          `Catalog "${u.catalogRef}" does not contain column "${col}". Available columns: ${table.headers.join(", ")}.`,
          u.line,
        );
      }
      columnBindings[col] = resolveRefOrThrow(page, targetRef, u.line);
    }
    return {
      datasetId: dsRegion.id,
      ...(u.labelColumn ? { labelColumn: u.labelColumn } : {}),
      columnBindings,
    };
  });

  const continuousInputIds = bom.continuousRefs?.map((ref) =>
    resolveRefOrThrow(page, ref, bom.line),
  );
  const requirementIds = bom.requirementRefs?.map((ref) =>
    resolveConstraintReferenceStrict(page, ref, bom.line),
  );

  return {
    objectiveId,
    objectiveMode: bom.objectiveMode,
    ...(secondaryId !== undefined
      ? { secondaryId, secondaryMode: bom.secondaryMode ?? "min" }
      : {}),
    catalogs,
    ...(continuousInputIds?.length ? { continuousInputIds } : {}),
    ...(requirementIds?.length ? { requirementIds } : {}),
    ...(bom.maxCombos !== undefined ? { maxCombos: bom.maxCombos } : {}),
    ...(bom.includeLiveConstraints !== undefined
      ? { includeLiveConstraints: bom.includeLiveConstraints }
      : {}),
    ...(bom.optimizeContinuous !== undefined
      ? { optimizeContinuous: bom.optimizeContinuous }
      : {}),
  };
}

function compileExternalSpec(
  page: Page,
  ext: DslExternal,
): ExternalComputeNodeSpec {
  const inputBindings: Record<string, string> = {};
  for (const b of ext.inputs) {
    inputBindings[b.port] = resolveRefOrThrow(page, b.ref, b.line);
  }
  const outputBindings: Record<string, string> = {};
  for (const b of ext.outputs) {
    outputBindings[b.port] = resolveRefOrThrow(page, b.ref, b.line);
  }
  return {
    adapterId: ext.adapterId,
    adapterVersion: ext.adapterVersion,
    inputBindings,
    outputBindings,
    ...(ext.options && Object.keys(ext.options).length > 0
      ? { options: structuredClone(ext.options) }
      : {}),
  };
}

function findFreeCatalogSpot(page: Page): Point {
  const pos = positions(page);
  const maxY = Math.max(
    48,
    ...page.regions.map(
      (r) =>
        (pos[r.id]?.y ?? 48) +
        (r.liveView?.height ??
          (r.data || r.indexedCsv ? 350 : regionAdvance(r.text))) +
        32,
    ),
    ...page.plots.map((p) => (pos[p.id]?.y ?? 48) + p.height + 32),
  );
  return { x: 40, y: maxY };
}

function canonicalCsvSignature(name: string, csv: string): string {
  const table = readCsv({ name, csv });
  return serializeCsvTable(table.headers, table.rows);
}

function findMatchingCatalogRegion(
  page: Page,
  cat: DslCatalog,
): Region | undefined {
  if (cat.explicitId) {
    const exact = page.regions.find((r) => r.id === cat.explicitId && r.data);
    if (exact) return exact;
  }
  const idSlug = slugifyId(cat.id, "");
  const labelSlug = slugifyId(cat.label, "");
  return page.regions.find(
    (r) =>
      !!r.data &&
      (r.data.name.toLowerCase() === cat.label.toLowerCase() ||
        (idSlug && slugifyId(r.data.name, "") === idSlug) ||
        (labelSlug && slugifyId(r.data.name, "") === labelSlug)),
  );
}

function findMatchingLivePanel(
  page: Page,
  domain: "blueprint" | "ode" | "bom" | "external",
  id: string,
  title: string,
  explicitRegionId?: string,
): { region: Region; panelIndex: number } | undefined {
  const matchesKind = (p: LivePanel) =>
    domain === "blueprint"
      ? p.kind === "blueprint"
      : domain === "ode"
        ? p.kind === "mission" && p.mission.mode === "state-space"
        : domain === "bom"
          ? p.kind === "synthesizer"
          : p.kind === "external";

  if (explicitRegionId) {
    const r = page.regions.find((reg) => reg.id === explicitRegionId);
    if (r?.liveView) {
      const idx = r.liveView.panels.findIndex(matchesKind);
      if (idx >= 0) return { region: r, panelIndex: idx };
    }
  }

  const safeId = toSafeCanvasId(id, domain);
  const idSlug = slugifyId(id, "");
  const titleLow = title.toLowerCase();
  const titleSlug = slugifyId(title, "");

  for (const r of page.regions) {
    if (!r.liveView) continue;
    for (let i = 0; i < r.liveView.panels.length; i++) {
      const p = r.liveView.panels[i];
      if (!matchesKind(p)) continue;
      const pTitle = (p.title ?? r.liveView.title).trim();
      const pSlug = slugifyId(pTitle, "");
      if (
        p.id === id ||
        p.id === safeId ||
        pTitle.toLowerCase() === titleLow ||
        (idSlug && pSlug === idSlug) ||
        (titleSlug && pSlug === titleSlug)
      ) {
        return { region: r, panelIndex: i };
      }
    }
  }
  return undefined;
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

    // 7. Create embedded CSV catalogs (`catalog`)
    const catalogIdMap = new Map<string, string>();
    for (const cat of parsed.catalogs) {
      try {
        const at = cat.at ?? findFreeCatalogSpot(staged.state);
        const rid = staged.importData(cat.label, cat.csv, at);
        catalogIdMap.set(cat.id, rid);
        catalogIdMap.set(slugifyId(cat.label, cat.id), rid);
        symbols[`catalog:${cat.id}`] = rid;
      } catch (err) {
        throw new SystemDslError(
          `Catalog "${cat.id}" failed: ${(err as Error).message}`,
          cat.line,
        );
      }
    }

    // 8. Create 2D CAD Blueprint live views (`blueprint`)
    for (const bp of parsed.blueprints) {
      const spec = compileBlueprintSpec(staged.state, bp);
      const view: LiveView = {
        title: bp.title,
        width: 640,
        height: 440,
        columns: 1,
        panels: [
          {
            id: bp.id,
            title: bp.title,
            kind: "blueprint",
            blueprint: spec,
          },
        ],
      };
      try {
        const rid = staged.createLiveView(view, bp.at);
        symbols[`blueprint:${bp.id}`] = rid;
      } catch (err) {
        throw new SystemDslError(
          `Blueprint "${bp.id}" failed: ${(err as Error).message}`,
          bp.line,
        );
      }
    }

    // 9. Create Coupled State-Space ODE live views (`ode`)
    for (const ode of parsed.odes) {
      const spec = compileOdeSpec(staged.state, ode);
      const view: LiveView = {
        title: ode.title,
        width: 640,
        height: 440,
        columns: 1,
        panels: [
          {
            id: ode.id,
            title: ode.title,
            kind: "mission",
            mission: spec,
          },
        ],
      };
      try {
        const rid = staged.createLiveView(view, ode.at);
        symbols[`ode:${ode.id}`] = rid;
      } catch (err) {
        throw new SystemDslError(
          `ODE "${ode.id}" failed: ${(err as Error).message}`,
          ode.line,
        );
      }
    }

    // 10. Create Hybrid Discrete-Continuous BOM Synthesizer live views (`bom`)
    for (const bom of parsed.boms) {
      const spec = compileBomSpec(staged.state, bom, catalogIdMap);
      const view: LiveView = {
        title: bom.title,
        width: 700,
        height: 480,
        columns: 1,
        panels: [
          {
            id: bom.id,
            title: bom.title,
            kind: "synthesizer",
            synthesizer: spec,
          },
        ],
      };
      try {
        const rid = staged.createLiveView(view, bom.at);
        symbols[`bom:${bom.id}`] = rid;
      } catch (err) {
        throw new SystemDslError(
          `BOM "${bom.id}" failed: ${(err as Error).message}`,
          bom.line,
        );
      }
    }

    // 11. Create Reactive External Compute Node live views (`external`, never auto-executing!)
    for (const ext of parsed.externals) {
      const spec = compileExternalSpec(staged.state, ext);
      const view: LiveView = {
        title: ext.title,
        width: 560,
        height: 360,
        columns: 1,
        panels: [
          {
            id: ext.id,
            title: ext.title,
            kind: "external",
            external: spec,
          },
        ],
      };
      try {
        const rid = staged.createLiveView(view, ext.at);
        symbols[`external:${ext.id}`] = rid;
      } catch (err) {
        throw new SystemDslError(
          `External "${ext.id}" failed: ${(err as Error).message}`,
          ext.line,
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

    // 6. Patch or add embedded CSV catalogs (`catalog`)
    const catalogIdMap = new Map<string, string>();
    for (const cat of parsed.catalogs) {
      const existing = findMatchingCatalogRegion(staged.state, cat);
      if (existing && existing.data) {
        const sameCatalog =
          existing.data.name === cat.label &&
          canonicalCsvSignature(existing.data.name, existing.data.csv) ===
            canonicalCsvSignature(cat.label, cat.csv);
        if (sameCatalog) {
          catalogIdMap.set(cat.id, existing.id);
          catalogIdMap.set(slugifyId(cat.label, cat.id), existing.id);
          symbols[`catalog:${cat.id}`] = existing.id;
          unchanged++;
        } else {
          try {
            const pos = positions(staged.state);
            const at =
              cat.at ?? pos[existing.id] ?? findFreeCatalogSpot(staged.state);
            const scope = modelParent(staged.state, existing.id);
            const newId = staged.importData(cat.label, cat.csv, at, scope);
            const mapping = new Map([[existing.id, newId]]);
            for (const r of staged.state.regions) {
              if (
                r.liveView &&
                liveViewReferences(r.liveView).includes(existing.id)
              ) {
                staged.setLiveView(r.id, remapLiveView(r.liveView, mapping));
              }
            }
            staged.deleteRegions([existing.id]);
            catalogIdMap.set(cat.id, newId);
            catalogIdMap.set(slugifyId(cat.label, cat.id), newId);
            symbols[`catalog:${cat.id}`] = newId;
            updated.push(`catalog:${cat.id}`);
          } catch (err) {
            throw new SystemDslError(
              `Catalog "${cat.id}" update failed: ${(err as Error).message}`,
              cat.line,
            );
          }
        }
      } else {
        try {
          const at = cat.at ?? findFreeCatalogSpot(staged.state);
          const rid = staged.importData(cat.label, cat.csv, at);
          catalogIdMap.set(cat.id, rid);
          catalogIdMap.set(slugifyId(cat.label, cat.id), rid);
          symbols[`catalog:${cat.id}`] = rid;
          added.push(`catalog:${cat.id}`);
        } catch (err) {
          throw new SystemDslError(
            `Catalog "${cat.id}" failed: ${(err as Error).message}`,
            cat.line,
          );
        }
      }
    }

    const patchDomainPanel = (
      domain: "blueprint" | "ode" | "bom" | "external",
      id: string,
      title: string,
      line: number,
      explicitId: string | undefined,
      at: Point | undefined,
      makePanel: (panelId: string, curPanel?: LivePanel) => LivePanel,
      defaultSize: { width: number; height: number },
    ) => {
      const matched = findMatchingLivePanel(
        staged.state,
        domain,
        id,
        title,
        explicitId,
      );
      if (matched && matched.region.liveView) {
        const curView = matched.region.liveView;
        const curPanel = curView.panels[matched.panelIndex];
        const nextPanel = makePanel(curPanel.id, curPanel);
        const nextPanels = [...curView.panels];
        nextPanels[matched.panelIndex] = nextPanel;
        const nextView: LiveView = {
          ...curView,
          ...(curView.panels.length === 1 ? { title } : {}),
          panels: nextPanels,
        };
        symbols[`${domain}:${id}`] = matched.region.id;
        if (sameJson(curView, nextView)) {
          unchanged++;
        } else {
          try {
            staged.setLiveView(matched.region.id, nextView);
            updated.push(`${domain}:${id}`);
          } catch (err) {
            throw new SystemDslError(
              `${domain.toUpperCase()} "${id}" update failed: ${(err as Error).message}`,
              line,
            );
          }
        }
      } else {
        const newView: LiveView = {
          title,
          width: defaultSize.width,
          height: defaultSize.height,
          columns: 1,
          panels: [makePanel(id)],
        };
        try {
          const rid = staged.createLiveView(newView, at);
          symbols[`${domain}:${id}`] = rid;
          added.push(`${domain}:${id}`);
        } catch (err) {
          throw new SystemDslError(
            `${domain.toUpperCase()} "${id}" failed: ${(err as Error).message}`,
            line,
          );
        }
      }
    };

    // 7. Patch or add 2D CAD Blueprints (`blueprint`)
    for (const bp of parsed.blueprints) {
      const spec = compileBlueprintSpec(staged.state, bp);
      patchDomainPanel(
        "blueprint",
        bp.id,
        bp.title,
        bp.line,
        bp.explicitId,
        bp.at,
        (panelId) => ({
          id: panelId,
          title: bp.title,
          kind: "blueprint",
          blueprint: spec,
        }),
        { width: 640, height: 440 },
      );
    }

    // 8. Patch or add Coupled State-Space ODEs (`ode`)
    for (const ode of parsed.odes) {
      const spec = compileOdeSpec(staged.state, ode);
      patchDomainPanel(
        "ode",
        ode.id,
        ode.title,
        ode.line,
        ode.explicitId,
        ode.at,
        (panelId) => ({
          id: panelId,
          title: ode.title,
          kind: "mission",
          mission: spec,
        }),
        { width: 640, height: 440 },
      );
    }

    // 9. Patch or add Hybrid Discrete-Continuous BOM Synthesizers (`bom`)
    for (const bom of parsed.boms) {
      const spec = compileBomSpec(staged.state, bom, catalogIdMap);
      patchDomainPanel(
        "bom",
        bom.id,
        bom.title,
        bom.line,
        bom.explicitId,
        bom.at,
        (panelId) => ({
          id: panelId,
          title: bom.title,
          kind: "synthesizer",
          synthesizer: spec,
        }),
        { width: 700, height: 480 },
      );
    }

    // 10. Patch or add Reactive External Compute Nodes (`external`, never auto-executing!)
    for (const ext of parsed.externals) {
      const spec = compileExternalSpec(staged.state, ext);
      patchDomainPanel(
        "external",
        ext.id,
        ext.title,
        ext.line,
        ext.explicitId,
        ext.at,
        (panelId, curPanel) => {
          let nextSpec = spec;
          if (
            curPanel?.kind === "external" &&
            curPanel.external.cachedReceipt
          ) {
            const { cachedReceipt: _curReceipt, ...curDeclarative } =
              curPanel.external;
            if (sameJson(curDeclarative, spec)) {
              nextSpec = {
                ...spec,
                cachedReceipt: curPanel.external.cachedReceipt,
              };
            }
          }
          return {
            id: panelId,
            title: ext.title,
            kind: "external",
            external: nextSpec,
          };
        },
        { width: 560, height: 360 },
      );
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
