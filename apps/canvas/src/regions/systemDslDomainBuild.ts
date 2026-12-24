/** Multi-domain compilers and build/patch helpers for `catalog`, `blueprint`,
 * `ode`, `bom`, and `external` blocks in Manifold's Declarative System DSL. */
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
import { modelContents, modelParent } from "./models.ts";
import { positions, regionAdvance } from "./pageLayout.ts";
import type {
  BlueprintSpec,
  ParametricClearanceSpec,
  ParametricEnvelopeSpec,
  ParametricShapeSpec,
} from "./parametricBlueprint.ts";
import { compileMissionSpec } from "./systemDslMission.ts";
import type { SizingClosureLoop } from "./sizingClosure.ts";
import {
  SystemDslError,
  normalizeMathText,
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
  type DslExternal,
  type DslOde,
  type DslValueOrRef,
  type ParsedSystemDsl,
} from "./systemDslParser.ts";
import {
  modelMatchesSegment,
  resolveSymbolReferenceStrict,
} from "./systemDslSymbols.ts";
import { project } from "./worksheetProjection.ts";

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

export function compileBlueprintSpec(
  page: Page,
  bp: DslBlueprint,
): BlueprintSpec {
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

export function compileOdeSpec(page: Page, ode: DslOde): MissionProfileSpec {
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

export function compileBomSpec(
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

export function compileExternalSpec(
  page: Page,
  ext: DslExternal,
  externalTargets?: ReadonlyMap<string, { region: string; panel: string }>,
): ExternalComputeNodeSpec {
  const inputBindings: Record<string, string> = {};
  for (const b of ext.inputs) {
    inputBindings[b.port] = resolveRefOrThrow(page, b.ref, b.line);
  }
  const outputBindings: Record<string, string> = {};
  for (const b of ext.outputs) {
    outputBindings[b.port] = resolveRefOrThrow(page, b.ref, b.line);
  }
  const options: Record<string, unknown> | undefined =
    ext.options && Object.keys(ext.options).length > 0
      ? structuredClone(ext.options)
      : ext.dataInputs?.length
        ? {}
        : undefined;
  if (ext.dataInputs?.length && options) {
    const dataBindings: Record<
      string,
      { region: string; panel: string; port: string }
    > = {};
    for (const db of ext.dataInputs) {
      const target = externalTargets?.get(db.upstreamId);
      if (!target) {
        throw new SystemDslError(
          `Unknown upstream external block "${db.upstreamId}" in data_in ${db.port}. Declare upstream external blocks before downstream ones.`,
          db.line,
        );
      }
      dataBindings[db.port] = {
        region: target.region,
        panel: target.panel,
        port: db.upstreamPort,
      };
    }
    options.dataBindings = dataBindings;
  }
  return {
    adapterId: ext.adapterId,
    adapterVersion: ext.adapterVersion,
    inputBindings,
    outputBindings,
    ...(options && Object.keys(options).length > 0 ? { options } : {}),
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

type DomainPanelKind = "blueprint" | "ode" | "mission" | "bom" | "external";

function findMatchingLivePanel(
  page: Page,
  domain: DomainPanelKind,
  id: string,
  title: string,
  explicitRegionId?: string,
): { region: Region; panelIndex: number } | undefined {
  const matchesKind = (p: LivePanel) =>
    domain === "blueprint"
      ? p.kind === "blueprint"
      : domain === "ode"
        ? p.kind === "mission" && p.mission.mode === "state-space"
        : domain === "mission"
          ? p.kind === "mission" && p.mission.mode !== "state-space"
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

function createDomainLiveView(
  staged: RegionSession,
  symbols: Record<string, string>,
  domain: DomainPanelKind,
  errorLabel: string,
  id: string,
  title: string,
  line: number,
  at: Point | undefined,
  size: { width: number; height: number },
  panel: LivePanel,
): string {
  const view: LiveView = {
    title,
    width: size.width,
    height: size.height,
    columns: 1,
    panels: [panel],
  };
  try {
    const rid = staged.createLiveView(view, at);
    symbols[`${domain}:${id}`] = rid;
    return rid;
  } catch (err) {
    throw new SystemDslError(
      `${errorLabel} "${id}" failed: ${(err as Error).message}`,
      line,
    );
  }
}

function resolveCornerOverrides(
  page: Page,
  corner: DslCorner,
): { region: string; text: string; line: number }[] {
  const proj = project(page, "original");
  return corner.overrides.map((ov) => {
    const rid = resolveRefOrThrow(page, ov.ref, ov.line);
    const targetSym = proj.statements.get(rid)?.name ?? ov.symbol;
    return {
      region: rid,
      text: `${targetSym} = ${stripAssignmentLhs(ov.text)}`,
      line: ov.line,
    };
  });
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

/** Build or patch operating corners (`corner`) onto a staged session. */
export function applyCorners(
  staged: RegionSession,
  corners: readonly DslCorner[],
  initialActive: string,
  patch?: { updated: string[]; added: string[] },
): { activeContext: string; unchanged: number } {
  let activeContext = initialActive;
  let unchanged = 0;
  for (const corner of corners) {
    const resolvedOverrides = resolveCornerOverrides(staged.state, corner);
    const existingCtx = patch
      ? staged.state.contexts.find(
          (c) =>
            c.id !== "original" &&
            (c.id === corner.explicitId ||
              c.id === corner.id ||
              c.label.toLowerCase() === corner.label.toLowerCase() ||
              slugifyId(c.label, "") === slugifyId(corner.id, "")),
        )
      : undefined;

    if (existingCtx && patch) {
      let cornerChanged = false;
      // Corner text states only what differs, so the corner follows the design.
      if (Object.keys(existingCtx.base).length > 0) {
        staged.inheritScenario(existingCtx.id);
        cornerChanged = true;
      }
      const currentCtx = staged.state.contexts.find(
        (c) => c.id === existingCtx.id,
      )!;
      staged.switchContext(existingCtx.id);
      for (const ov of resolvedOverrides) {
        const curText =
          currentCtx.overrides[ov.region] ?? currentCtx.base[ov.region];
        if (
          curText === undefined ||
          normalizeMathText(curText) !== normalizeMathText(ov.text)
        ) {
          const res = staged.write(ov.region, ov.text);
          if (!res.ok) {
            throw new SystemDslError(
              res.error || `Failed to update corner "${corner.id}".`,
              ov.line,
            );
          }
          cornerChanged = true;
        }
      }
      staged.switchContext("original");
      if (cornerChanged) patch.updated.push(`corner:${corner.id}`);
      else unchanged++;
      if (corner.active) activeContext = existingCtx.id;
    } else {
      try {
        const ctxId = staged.saveScenario(
          corner.label,
          resolvedOverrides.map(({ region, text }) => ({ region, text })),
          { inherit: true },
        );
        patch?.added.push(`corner:${corner.id}`);
        if (corner.active) activeContext = ctxId;
      } catch (err) {
        throw new SystemDslError(
          `Corner "${corner.id}" failed: ${(err as Error).message}`,
          corner.line,
        );
      }
    }
  }
  return { activeContext, unchanged };
}

/** Build or patch sizing closures (`closure`) onto a staged session. */
export function applyClosures(
  staged: RegionSession,
  closures: readonly DslClosure[],
  patch?: { updated: string[]; added: string[] },
): number {
  let unchanged = 0;
  const usedClosureIds = new Set(
    (staged.state.closures ?? []).map((c) => c.id),
  );
  for (const cl of closures) {
    const inputId = resolveRefOrThrow(staged.state, cl.guess, cl.line);
    const targetId = resolveRefOrThrow(staged.state, cl.target, cl.line);
    const existing: SizingClosureLoop | undefined = patch
      ? (staged.state.closures ?? []).find(
          (c) =>
            (cl.explicitId && c.id === cl.explicitId) ||
            c.id === cl.id ||
            (c.name && slugifyId(c.name, "") === slugifyId(cl.id, "")) ||
            c.inputId === inputId,
        )
      : undefined;
    if (existing && patch) {
      const nextName = cl.name ?? cl.id;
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
        patch.updated.push(`closure:${cl.id}`);
      }
    } else {
      const id = uniqueSafeId(
        cl.explicitId ?? cl.id,
        usedClosureIds,
        "closure",
      );
      try {
        staged.setSizingClosure(buildClosureConfig(cl, id, inputId, targetId));
        patch?.added.push(`closure:${cl.id}`);
      } catch (err) {
        throw new SystemDslError(
          `Closure "${cl.id}" failed: ${(err as Error).message}`,
          cl.line,
        );
      }
    }
  }
  return unchanged;
}

/** Build `catalog`, `blueprint`, `ode`, `bom`, and `external` blocks onto a fresh staged session. */
export function buildDomainBlocks(
  staged: RegionSession,
  parsed: ParsedSystemDsl,
  symbols: Record<string, string>,
): void {
  // 1. Embedded CSV catalogs (`catalog`)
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

  // 2. 2D CAD Blueprint live views (`blueprint`)
  for (const bp of parsed.blueprints) {
    const spec = compileBlueprintSpec(staged.state, bp);
    createDomainLiveView(
      staged,
      symbols,
      "blueprint",
      "Blueprint",
      bp.id,
      bp.title,
      bp.line,
      bp.at,
      { width: 640, height: 440 },
      { id: bp.id, title: bp.title, kind: "blueprint", blueprint: spec },
    );
  }

  // 3. Coupled State-Space ODE live views (`ode`)
  for (const ode of parsed.odes) {
    const spec = compileOdeSpec(staged.state, ode);
    createDomainLiveView(
      staged,
      symbols,
      "ode",
      "ODE",
      ode.id,
      ode.title,
      ode.line,
      ode.at,
      { width: 640, height: 440 },
      { id: ode.id, title: ode.title, kind: "mission", mission: spec },
    );
  }

  // Energy-store missions (`mission`)
  for (const mission of parsed.missions) {
    const spec = compileMissionSpec(mission, (ref, line) =>
      resolveRefOrThrow(staged.state, ref, line),
    );
    createDomainLiveView(
      staged,
      symbols,
      "mission",
      "Mission",
      mission.id,
      mission.title,
      mission.line,
      mission.at,
      { width: 760, height: 410 },
      { id: mission.id, title: mission.title, kind: "mission", mission: spec },
    );
  }

  // 4. Hybrid Discrete-Continuous BOM Synthesizer live views (`bom`)
  for (const bom of parsed.boms) {
    const spec = compileBomSpec(staged.state, bom, catalogIdMap);
    createDomainLiveView(
      staged,
      symbols,
      "bom",
      "BOM",
      bom.id,
      bom.title,
      bom.line,
      bom.at,
      { width: 700, height: 480 },
      { id: bom.id, title: bom.title, kind: "synthesizer", synthesizer: spec },
    );
  }

  // 5. Reactive External Compute Node live views (`external`, never auto-executing!)
  const externalTargets = new Map<string, { region: string; panel: string }>();
  for (const ext of parsed.externals) {
    const spec = compileExternalSpec(staged.state, ext, externalTargets);
    const viewId = createDomainLiveView(
      staged,
      symbols,
      "external",
      "External",
      ext.id,
      ext.title,
      ext.line,
      ext.at,
      { width: 560, height: 360 },
      { id: ext.id, title: ext.title, kind: "external", external: spec },
    );
    externalTargets.set(ext.id, { region: viewId, panel: ext.id });
  }
}

/** Patch or add `catalog`, `blueprint`, `ode`, `bom`, and `external` blocks onto a live staged session. */
export function patchDomainBlocks(
  staged: RegionSession,
  parsed: ParsedSystemDsl,
  symbols: Record<string, string>,
  updated: string[],
  added: string[],
): number {
  let unchanged = 0;

  // 1. Patch or add embedded CSV catalogs (`catalog`)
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
    domain: DomainPanelKind,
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

  // 2. Patch or add 2D CAD Blueprints (`blueprint`)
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

  // 3. Patch or add Coupled State-Space ODEs (`ode`)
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

  // Patch or add energy-store missions (`mission`)
  for (const mission of parsed.missions) {
    const spec = compileMissionSpec(mission, (ref, line) =>
      resolveRefOrThrow(staged.state, ref, line),
    );
    patchDomainPanel(
      "mission",
      mission.id,
      mission.title,
      mission.line,
      mission.explicitId,
      mission.at,
      (panelId, curPanel) => {
        const current =
          curPanel?.kind === "mission" ? curPanel.mission : undefined;
        return {
          id: panelId,
          title: mission.title,
          kind: "mission",
          mission: {
            ...(current?.mode ? { mode: current.mode } : {}),
            // DSL text cannot name a saved problem; keep an existing link.
            ...(current?.problemId ? { problemId: current.problemId } : {}),
            ...spec,
          },
        };
      },
      { width: 760, height: 410 },
    );
  }

  // 4. Patch or add Hybrid Discrete-Continuous BOM Synthesizers (`bom`)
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

  // 5. Patch or add Reactive External Compute Nodes (`external`, never auto-executing!)
  const patchedExternals = new Map<string, { region: string; panel: string }>();
  const extColumnX = staged.state.origin.x + 480;
  let nextExtY = staged.state.origin.y;
  for (const r of staged.state.regions) {
    if (!r.liveView?.panels.some((p) => p.kind === "external")) continue;
    const p = staged.state.layout[r.id];
    if (p && Math.abs(p.x - extColumnX) < 420)
      nextExtY = Math.max(nextExtY, p.y + (r.liveView.height ?? 360) + 24);
  }
  for (const ext of parsed.externals) {
    const spec = compileExternalSpec(staged.state, ext, patchedExternals);
    let resolvedPanelId = ext.id;
    const defaultAt = ext.at ?? { x: extColumnX, y: nextExtY };
    const matchedBefore = findMatchingLivePanel(
      staged.state,
      "external",
      ext.id,
      ext.title,
      ext.explicitId,
    );
    patchDomainPanel(
      "external",
      ext.id,
      ext.title,
      ext.line,
      ext.explicitId,
      defaultAt,
      (panelId, curPanel) => {
        resolvedPanelId = panelId;
        let nextSpec = spec;
        if (curPanel?.kind === "external" && curPanel.external.cachedReceipt) {
          const curDeclarative = { ...curPanel.external };
          delete curDeclarative.cachedReceipt;
          delete curDeclarative.otherReceipts;
          if (sameJson(curDeclarative, spec)) {
            nextSpec = {
              ...spec,
              cachedReceipt: curPanel.external.cachedReceipt,
              ...(curPanel.external.otherReceipts
                ? { otherReceipts: curPanel.external.otherReceipts }
                : {}),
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
    if (!matchedBefore && !ext.at) nextExtY += 384;
    const region = staged.state.regions.find((r) =>
      r.liveView?.panels.some(
        (p) => p.kind === "external" && p.id === resolvedPanelId,
      ),
    );
    if (region)
      patchedExternals.set(ext.id, {
        region: region.id,
        panel: resolvedPanelId,
      });
  }

  return unchanged;
}
