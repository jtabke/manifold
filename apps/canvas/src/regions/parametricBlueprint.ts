/** Declarative 2D Parametric CAD Blueprint & Packaging Envelope Evaluator.
 * Computes live physical geometry (rotor radii, wingspan, tip clearance,
 * transport-box fit, or structural cross-sections) directly from Manifold's
 * units-aware worksheet projection & persistent closed-loop sizing. */
import type { Quantity } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

export type BlueprintPreset = "aircraft-top" | "beam-section" | "parametric";

export type ParametricShapeKind = "rect" | "circle";
export type ParametricShapeRole = "part" | "keepout" | "obstacle";
export type ParametricDragProp = "x" | "y" | "width" | "height" | "radius";

export type ParametricShapeSpec = {
  id: string;
  label: string;
  kind: ParametricShapeKind;
  x?: number;
  xId?: string;
  y?: number;
  yId?: string;
  width?: number;
  widthId?: string;
  height?: number;
  heightId?: string;
  radius?: number;
  radiusId?: string;
  color?: string;
  role?: ParametricShapeRole;
  dragVarId?: string;
  dragProp?: ParametricDragProp;
};

export type ParametricClearanceSpec = {
  id: string;
  label: string;
  aId: string;
  bId: string; // another shape ID or "envelope"
  minGap?: number;
  minGapId?: string;
};

export type ParametricEnvelopeSpec = {
  width?: number;
  widthId?: string;
  height?: number;
  heightId?: string;
  label?: string;
};

export type BlueprintSpec = {
  preset: BlueprintPreset;
  // Aircraft-top bindings
  diskAreaId?: string;
  wingspanId?: string;
  ldId?: string;
  grossMassId?: string;
  payloadMassId?: string;
  rotorCount?: 2 | 4 | 6;
  fuselageWidthM?: number;
  fuselageLengthM?: number;
  wingspanM?: number;
  boxWidthM?: number;
  boxLengthM?: number;
  minClearanceM?: number;
  // Beam-section bindings
  widthId?: string;
  heightId?: string;
  safetyFactorId?: string;
  wallFraction?: number;
  // Declarative parametric 2D geometry bindings (domain-agnostic)
  unitLabel?: string;
  unitScale?: number;
  envelope?: ParametricEnvelopeSpec;
  shapes?: ParametricShapeSpec[];
  clearances?: ParametricClearanceSpec[];
};

export type BlueprintCheck = {
  id: string;
  label: string;
  value: number;
  limit: number;
  unit: string;
  pass: boolean;
  message: string;
};

export type BlueprintRotor = {
  id: string;
  xM: number;
  yM: number;
  radiusM: number;
  collision: boolean;
};

export type EvaluatedParametricShape = {
  id: string;
  label: string;
  kind: ParametricShapeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  color: string;
  role: ParametricShapeRole;
  collision: boolean;
  dragVarId?: string;
  dragProp?: ParametricDragProp;
};

export type EvaluatedParametricClearance = {
  id: string;
  label: string;
  aId: string;
  bId: string;
  gap: number;
  minGap: number;
  pass: boolean;
  ax: number;
  ay: number;
  bx: number;
  by: number;
};

export type BlueprintEvaluation = {
  preset: BlueprintPreset;
  closedLoop: boolean;
  pass: boolean;
  checks: BlueprintCheck[];
  aircraft?: {
    rotorCount: 2 | 4 | 6;
    diskAreaM2: number;
    rotorRadiusM: number;
    rotorDiameterM: number;
    wingspanM: number;
    wingChordM: number;
    fuselageWidthM: number;
    fuselageLengthM: number;
    totalWidthM: number;
    totalLengthM: number;
    boxWidthM: number;
    boxLengthM: number;
    fuselageClearanceM: number;
    rotorGapM: number;
    grossMassKg: number;
    payloadMassKg: number;
    rotors: BlueprintRotor[];
  };
  beam?: {
    widthM: number;
    heightM: number;
    wallM: number;
    areaMm2: number;
    momentOfInertiaMm4: number;
    safetyFactor: number | null;
  };
  parametric?: {
    unitLabel: string;
    unitScale: number;
    envelope?: { width: number; height: number; label: string };
    totalWidth: number;
    totalHeight: number;
    shapes: EvaluatedParametricShape[];
    clearances: EvaluatedParametricClearance[];
  };
};

const VALID_PRESETS = new Set<BlueprintPreset>([
  "aircraft-top",
  "beam-section",
  "parametric",
]);
const VALID_SHAPE_KINDS = new Set<ParametricShapeKind>(["rect", "circle"]);
const VALID_SHAPE_ROLES = new Set<ParametricShapeRole>([
  "part",
  "keepout",
  "obstacle",
]);
const VALID_DRAG_PROPS = new Set<ParametricDragProp>([
  "x",
  "y",
  "width",
  "height",
  "radius",
]);
const validId = (s: unknown) =>
  typeof s === "string" && !!s.trim() && s.length <= 128;
const posNum = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const finNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);

export function blueprintSpecReferences(spec: BlueprintSpec): string[] {
  const refs: (string | undefined)[] = [
    spec.diskAreaId,
    spec.wingspanId,
    spec.ldId,
    spec.grossMassId,
    spec.payloadMassId,
    spec.widthId,
    spec.heightId,
    spec.safetyFactorId,
    spec.envelope?.widthId,
    spec.envelope?.heightId,
  ];
  for (const s of spec.shapes ?? []) {
    refs.push(s.xId, s.yId, s.widthId, s.heightId, s.radiusId, s.dragVarId);
  }
  for (const c of spec.clearances ?? []) {
    refs.push(c.minGapId);
  }
  return [...new Set(refs.filter((x): x is string => !!x))];
}

export function validateBlueprintSpec(
  page: Page,
  spec: BlueprintSpec,
  structuralOnly = false,
) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    throw Error("Provide a blueprint configuration object.");
  const allowed = [
    "preset",
    "diskAreaId",
    "wingspanId",
    "ldId",
    "grossMassId",
    "payloadMassId",
    "rotorCount",
    "fuselageWidthM",
    "fuselageLengthM",
    "wingspanM",
    "boxWidthM",
    "boxLengthM",
    "minClearanceM",
    "widthId",
    "heightId",
    "safetyFactorId",
    "wallFraction",
    "unitLabel",
    "unitScale",
    "envelope",
    "shapes",
    "clearances",
  ];
  if (Object.keys(spec).some((k) => !allowed.includes(k)))
    throw Error("Check the blueprint fields.");
  if (!VALID_PRESETS.has(spec.preset))
    throw Error(
      "Choose aircraft-top, beam-section, or parametric for the blueprint preset.",
    );

  const checkRegionId = (id: unknown, label: string) => {
    if (id === undefined) return;
    if (!validId(id))
      throw Error(`Use a valid region ID for blueprint ${label}.`);
    if (!structuralOnly && !page.regions.some((r) => r.id === id))
      throw Error(
        `Choose an existing worksheet region for blueprint ${label} (${id}).`,
      );
  };

  for (const [k, v] of Object.entries({
    diskAreaId: spec.diskAreaId,
    wingspanId: spec.wingspanId,
    ldId: spec.ldId,
    grossMassId: spec.grossMassId,
    payloadMassId: spec.payloadMassId,
    widthId: spec.widthId,
    heightId: spec.heightId,
    safetyFactorId: spec.safetyFactorId,
  })) {
    checkRegionId(v, k);
  }

  if (
    spec.rotorCount !== undefined &&
    spec.rotorCount !== 2 &&
    spec.rotorCount !== 4 &&
    spec.rotorCount !== 6
  )
    throw Error("Choose 2, 4, or 6 rotors for aircraft-top blueprint.");
  for (const [k, v] of Object.entries({
    fuselageWidthM: spec.fuselageWidthM,
    fuselageLengthM: spec.fuselageLengthM,
    wingspanM: spec.wingspanM,
    boxWidthM: spec.boxWidthM,
    boxLengthM: spec.boxLengthM,
    minClearanceM: spec.minClearanceM,
    unitScale: spec.unitScale,
  })) {
    if (v !== undefined && !posNum(v))
      throw Error(`Blueprint parameter ${k} must be a positive finite number.`);
  }
  if (
    spec.unitLabel !== undefined &&
    (typeof spec.unitLabel !== "string" ||
      !spec.unitLabel.trim() ||
      spec.unitLabel.length > 24)
  )
    throw Error("Blueprint unitLabel must be a short nonempty string.");
  if (
    spec.wallFraction !== undefined &&
    (!posNum(spec.wallFraction) || spec.wallFraction >= 0.49)
  )
    throw Error("Blueprint wallFraction must be between 0 and 0.49.");

  if (spec.preset === "parametric") {
    if (spec.envelope !== undefined) {
      if (
        !spec.envelope ||
        typeof spec.envelope !== "object" ||
        Array.isArray(spec.envelope)
      )
        throw Error("Blueprint envelope must be an object.");
      const envAllowed = ["width", "widthId", "height", "heightId", "label"];
      if (Object.keys(spec.envelope).some((k) => !envAllowed.includes(k)))
        throw Error("Check blueprint envelope fields.");
      if (spec.envelope.width !== undefined && !posNum(spec.envelope.width))
        throw Error("Blueprint envelope width must be positive.");
      if (spec.envelope.height !== undefined && !posNum(spec.envelope.height))
        throw Error("Blueprint envelope height must be positive.");
      checkRegionId(spec.envelope.widthId, "envelope.widthId");
      checkRegionId(spec.envelope.heightId, "envelope.heightId");
    }
    if (
      !Array.isArray(spec.shapes) ||
      spec.shapes.length < 1 ||
      spec.shapes.length > 24
    )
      throw Error("Parametric blueprint requires 1 to 24 shapes.");
    const shapeIds = new Set<string>();
    const shapeAllowed = [
      "id",
      "label",
      "kind",
      "x",
      "xId",
      "y",
      "yId",
      "width",
      "widthId",
      "height",
      "heightId",
      "radius",
      "radiusId",
      "color",
      "role",
      "dragVarId",
      "dragProp",
    ];
    for (const s of spec.shapes) {
      if (
        !s ||
        typeof s !== "object" ||
        Array.isArray(s) ||
        Object.keys(s).some((k) => !shapeAllowed.includes(k))
      )
        throw Error("Check parametric blueprint shape fields.");
      if (!validId(s.id) || s.id === "envelope" || shapeIds.has(s.id))
        throw Error(
          "Use distinct shape IDs (not 'envelope') in parametric blueprint.",
        );
      shapeIds.add(s.id);
      if (!validId(s.label))
        throw Error(`Give parametric shape ${s.id} a label.`);
      if (!VALID_SHAPE_KINDS.has(s.kind))
        throw Error(`Unsupported parametric shape kind: ${s.kind}`);
      if (s.role !== undefined && !VALID_SHAPE_ROLES.has(s.role))
        throw Error(`Unsupported parametric shape role: ${s.role}`);
      if (s.dragProp !== undefined && !VALID_DRAG_PROPS.has(s.dragProp))
        throw Error(`Unsupported parametric dragProp: ${s.dragProp}`);
      if (s.x !== undefined && !finNum(s.x))
        throw Error(`Shape ${s.label} x must be finite.`);
      if (s.y !== undefined && !finNum(s.y))
        throw Error(`Shape ${s.label} y must be finite.`);
      if (s.width !== undefined && !posNum(s.width))
        throw Error(`Shape ${s.label} width must be positive.`);
      if (s.height !== undefined && !posNum(s.height))
        throw Error(`Shape ${s.label} height must be positive.`);
      if (s.radius !== undefined && !posNum(s.radius))
        throw Error(`Shape ${s.label} radius must be positive.`);
      checkRegionId(s.xId, `${s.id}.xId`);
      checkRegionId(s.yId, `${s.id}.yId`);
      checkRegionId(s.widthId, `${s.id}.widthId`);
      checkRegionId(s.heightId, `${s.id}.heightId`);
      checkRegionId(s.radiusId, `${s.id}.radiusId`);
      checkRegionId(s.dragVarId, `${s.id}.dragVarId`);
    }
    if (spec.clearances !== undefined) {
      if (!Array.isArray(spec.clearances) || spec.clearances.length > 24)
        throw Error("Parametric blueprint supports up to 24 clearance checks.");
      const clrIds = new Set<string>();
      const clrAllowed = ["id", "label", "aId", "bId", "minGap", "minGapId"];
      for (const c of spec.clearances) {
        if (
          !c ||
          typeof c !== "object" ||
          Array.isArray(c) ||
          Object.keys(c).some((k) => !clrAllowed.includes(k))
        )
          throw Error("Check parametric blueprint clearance fields.");
        if (!validId(c.id) || clrIds.has(c.id))
          throw Error("Use distinct clearance check IDs.");
        clrIds.add(c.id);
        if (!validId(c.label))
          throw Error(`Give clearance check ${c.id} a label.`);
        if (!shapeIds.has(c.aId))
          throw Error(
            `Clearance ${c.label} references unknown shape ${c.aId}.`,
          );
        if (c.bId !== "envelope" && !shapeIds.has(c.bId))
          throw Error(
            `Clearance ${c.label} references unknown target ${c.bId}.`,
          );
        if (c.bId === "envelope" && !spec.envelope)
          throw Error(
            `Clearance ${c.label} targets 'envelope' but no envelope is defined.`,
          );
        if (c.minGap !== undefined && (!finNum(c.minGap) || c.minGap < 0))
          throw Error(`Clearance ${c.label} minGap must be non-negative.`);
        checkRegionId(c.minGapId, `${c.id}.minGapId`);
      }
    }
  }
}

function readVal(
  p: Projection,
  values: ReadonlyMap<string, Quantity>,
  id: string | undefined,
): number | undefined {
  if (!id) return undefined;
  const st = p.statements.get(id);
  const q = st ? values.get(st.name) : undefined;
  return q && Number.isFinite(q.value) ? q.value : undefined;
}

export function evaluateBlueprint(
  page: Page,
  spec: BlueprintSpec,
  overrides?: Readonly<Record<string, number>>,
): BlueprintEvaluation {
  const p = project(page);
  const compiled = compileSizingClosures(page, p);
  const closedLoop = compiled.length > 0;
  const qOverrides: Record<string, Quantity> = {};
  const overrideIds: string[] = [];
  if (overrides) {
    for (const [id, val] of Object.entries(overrides)) {
      const st = p.statements.get(id);
      const baseQ = responseQuantity(p, id);
      if (st && baseQ && Number.isFinite(val)) {
        qOverrides[st.name] = { ...baseQ, value: val };
        overrideIds.push(id);
      }
    }
  }
  const boundIds = [
    ...blueprintSpecReferences(spec),
    ...overrideIds,
    ...compiled.map((c) => c.loop.targetId),
  ].filter((x): x is string => !!x);

  const hasOverrides = overrideIds.length > 0;
  const solvedValues = closedLoop
    ? convergeSizingClosures(
        compiled,
        qOverrides,
        worksheetProjection.studySolver(page, [...new Set(boundIds)]),
      ).result.values
    : hasOverrides
      ? worksheetProjection.studySolver(page, [...new Set(boundIds)])(
          qOverrides,
        ).values
      : p.solved.values;
  const values = new Map(solvedValues);
  for (const [name, q] of Object.entries(qOverrides)) values.set(name, q);

  if (spec.preset === "parametric") {
    const unitLabel = spec.unitLabel ?? "mm";
    const unitScale = spec.unitScale ?? 1;
    const readDim = (id: string | undefined, fallback: number): number => {
      const v = readVal(p, values, id);
      return v !== undefined ? v * unitScale : fallback;
    };

    const palette = [
      "#38bdf8",
      "#34d399",
      "#fbbf24",
      "#a78bfa",
      "#f472b6",
      "#fb923c",
    ];
    const evalShapes: EvaluatedParametricShape[] = (spec.shapes ?? []).map(
      (s, idx) => {
        const x = readDim(s.xId, s.x ?? 0);
        const y = readDim(s.yId, s.y ?? 0);
        const width =
          s.kind === "rect"
            ? Math.max(1e-4, readDim(s.widthId, s.width ?? 40))
            : 0;
        const height =
          s.kind === "rect"
            ? Math.max(1e-4, readDim(s.heightId, s.height ?? 30))
            : 0;
        const radius =
          s.kind === "circle"
            ? Math.max(1e-4, readDim(s.radiusId, s.radius ?? 15))
            : 0;
        const role: ParametricShapeRole = s.role ?? "part";
        const defaultColor =
          role === "keepout"
            ? "#f59e0b"
            : role === "obstacle"
              ? "#94a3b8"
              : palette[idx % palette.length];
        return {
          id: s.id,
          label: s.label,
          kind: s.kind,
          x,
          y,
          width,
          height,
          radius,
          color: s.color ?? defaultColor,
          role,
          collision: false,
          ...(s.dragVarId ? { dragVarId: s.dragVarId } : {}),
          ...(s.dragProp ? { dragProp: s.dragProp } : {}),
        };
      },
    );
    const byId = new Map(evalShapes.map((s) => [s.id, s]));

    const env = spec.envelope
      ? {
          width: Math.max(
            1e-4,
            readDim(spec.envelope.widthId, spec.envelope.width ?? 200),
          ),
          height: Math.max(
            1e-4,
            readDim(spec.envelope.heightId, spec.envelope.height ?? 140),
          ),
          label: spec.envelope.label ?? "Envelope",
        }
      : undefined;

    const evalClearances: EvaluatedParametricClearance[] = [];
    const checks: BlueprintCheck[] = [];

    const shapeGap = (
      a: EvaluatedParametricShape,
      b: EvaluatedParametricShape,
    ): { gap: number; ax: number; ay: number; bx: number; by: number } => {
      if (a.kind === "circle" && b.kind === "circle") {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const ux = dist > 1e-9 ? dx / dist : 1;
        const uy = dist > 1e-9 ? dy / dist : 0;
        return {
          gap: dist - (a.radius + b.radius),
          ax: a.x + ux * a.radius,
          ay: a.y + uy * a.radius,
          bx: b.x - ux * b.radius,
          by: b.y - uy * b.radius,
        };
      }
      if (a.kind === "rect" && b.kind === "rect") {
        const ax0 = a.x - a.width / 2;
        const ax1 = a.x + a.width / 2;
        const ay0 = a.y - a.height / 2;
        const ay1 = a.y + a.height / 2;
        const bx0 = b.x - b.width / 2;
        const bx1 = b.x + b.width / 2;
        const by0 = b.y - b.height / 2;
        const by1 = b.y + b.height / 2;
        const dx = Math.max(0, bx0 - ax1, ax0 - bx1);
        const dy = Math.max(0, by0 - ay1, ay0 - by1);
        if (dx > 0 || dy > 0) {
          const pax = b.x > a.x ? Math.min(ax1, bx0) : Math.max(ax0, bx1);
          const pay = b.y > a.y ? Math.min(ay1, by0) : Math.max(ay0, by1);
          const pbx = Math.max(bx0, Math.min(bx1, pax));
          const pby = Math.max(by0, Math.min(by1, pay));
          return {
            gap: Math.hypot(dx, dy),
            ax: pax,
            ay: pay,
            bx: pbx,
            by: pby,
          };
        }
        const ox = Math.min(ax1, bx1) - Math.max(ax0, bx0);
        const oy = Math.min(ay1, by1) - Math.max(ay0, by0);
        return {
          gap: -Math.min(ox, oy),
          ax: (a.x + b.x) / 2,
          ay: (a.y + b.y) / 2,
          bx: (a.x + b.x) / 2,
          by: (a.y + b.y) / 2,
        };
      }
      const circ = a.kind === "circle" ? a : b;
      const rect = a.kind === "rect" ? a : b;
      const rx0 = rect.x - rect.width / 2;
      const rx1 = rect.x + rect.width / 2;
      const ry0 = rect.y - rect.height / 2;
      const ry1 = rect.y + rect.height / 2;
      const cx = Math.max(rx0, Math.min(rx1, circ.x));
      const cy = Math.max(ry0, Math.min(ry1, circ.y));
      const dx = circ.x - cx;
      const dy = circ.y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 1e-9) {
        const gap = dist - circ.radius;
        const pcx = circ.x - (dx / dist) * circ.radius;
        const pcy = circ.y - (dy / dist) * circ.radius;
        return a.kind === "circle"
          ? { gap, ax: pcx, ay: pcy, bx: cx, by: cy }
          : { gap, ax: cx, ay: cy, bx: pcx, by: pcy };
      }
      // Circle center is inside rectangle
      const insidePen = Math.min(
        circ.x - rx0,
        rx1 - circ.x,
        circ.y - ry0,
        ry1 - circ.y,
      );
      return {
        gap: -(circ.radius + insidePen),
        ax: circ.x,
        ay: circ.y,
        bx: cx,
        by: cy,
      };
    };

    const envelopeGap = (
      s: EvaluatedParametricShape,
      e: { width: number; height: number },
    ) => {
      const halfW = s.kind === "circle" ? s.radius : s.width / 2;
      const halfH = s.kind === "circle" ? s.radius : s.height / 2;
      const left = s.x - halfW - -e.width / 2;
      const right = e.width / 2 - (s.x + halfW);
      const top = s.y - halfH - -e.height / 2;
      const bottom = e.height / 2 - (s.y + halfH);
      const minSide = Math.min(left, right, top, bottom);
      if (minSide === left)
        return {
          gap: left,
          ax: s.x - halfW,
          ay: s.y,
          bx: -e.width / 2,
          by: s.y,
        };
      if (minSide === right)
        return {
          gap: right,
          ax: s.x + halfW,
          ay: s.y,
          bx: e.width / 2,
          by: s.y,
        };
      if (minSide === top)
        return {
          gap: top,
          ax: s.x,
          ay: s.y - halfH,
          bx: s.x,
          by: -e.height / 2,
        };
      return {
        gap: bottom,
        ax: s.x,
        ay: s.y + halfH,
        bx: s.x,
        by: e.height / 2,
      };
    };

    for (const c of spec.clearances ?? []) {
      const a = byId.get(c.aId);
      if (!a) continue;
      const minGap = Math.max(0, readDim(c.minGapId, c.minGap ?? 0));
      let geom: { gap: number; ax: number; ay: number; bx: number; by: number };
      if (c.bId === "envelope" && env) {
        geom = envelopeGap(a, env);
      } else {
        const b = byId.get(c.bId);
        if (!b) continue;
        geom = shapeGap(a, b);
      }
      const pass = geom.gap >= minGap - 1e-9;
      if (!pass) {
        a.collision = true;
        if (c.bId !== "envelope") {
          const b = byId.get(c.bId);
          if (b) b.collision = true;
        }
      }
      evalClearances.push({
        id: c.id,
        label: c.label,
        aId: c.aId,
        bId: c.bId,
        gap: geom.gap,
        minGap,
        pass,
        ax: geom.ax,
        ay: geom.ay,
        bx: geom.bx,
        by: geom.by,
      });
      checks.push({
        id: c.id,
        label: c.label,
        value: geom.gap,
        limit: minGap,
        unit: unitLabel,
        pass,
        message: pass
          ? `${geom.gap.toFixed(1)} ${unitLabel} ≥ ${minGap.toFixed(1)} ${unitLabel}`
          : geom.gap < 0
            ? `INTERFERENCE: ${(-geom.gap).toFixed(1)} ${unitLabel} overlap`
            : `${geom.gap.toFixed(1)} ${unitLabel} < ${minGap.toFixed(1)} ${unitLabel} min`,
      });
    }

    let maxHalfW = env ? env.width / 2 : 0;
    let maxHalfH = env ? env.height / 2 : 0;
    for (const s of evalShapes) {
      const hw = s.kind === "circle" ? s.radius : s.width / 2;
      const hh = s.kind === "circle" ? s.radius : s.height / 2;
      maxHalfW = Math.max(maxHalfW, Math.abs(s.x) + hw);
      maxHalfH = Math.max(maxHalfH, Math.abs(s.y) + hh);
    }

    return {
      preset: "parametric",
      closedLoop,
      pass: checks.every((c) => c.pass),
      checks,
      parametric: {
        unitLabel,
        unitScale,
        ...(env ? { envelope: env } : {}),
        totalWidth: Math.max(1e-3, maxHalfW * 2),
        totalHeight: Math.max(1e-3, maxHalfH * 2),
        shapes: evalShapes,
        clearances: evalClearances,
      },
    };
  }

  if (spec.preset === "beam-section") {
    const widthM = Math.max(0.005, readVal(p, values, spec.widthId) ?? 0.045);
    const heightM = Math.max(0.005, readVal(p, values, spec.heightId) ?? 0.065);
    const wallFrac = spec.wallFraction ?? 0.16;
    const wallM = Math.min(widthM, heightM) * wallFrac;
    const innerW = Math.max(0, widthM - 2 * wallM);
    const innerH = Math.max(0, heightM - 2 * wallM);
    const areaM2 = widthM * heightM - innerW * innerH;
    const inertiaM4 =
      (widthM * Math.pow(heightM, 3) - innerW * Math.pow(innerH, 3)) / 12;
    const sf = readVal(p, values, spec.safetyFactorId) ?? null;
    const checks: BlueprintCheck[] = [];
    if (sf !== null) {
      checks.push({
        id: "chk-sf",
        label: "Safety Factor",
        value: sf,
        limit: 1.5,
        unit: "×",
        pass: sf >= 1.5,
        message:
          sf >= 1.5
            ? `Safety factor ${sf.toFixed(2)}× meets 1.5× margin`
            : `Safety factor ${sf.toFixed(2)}× below 1.5× minimum`,
      });
    }
    return {
      preset: "beam-section",
      closedLoop,
      pass: checks.every((c) => c.pass),
      checks,
      beam: {
        widthM,
        heightM,
        wallM,
        areaMm2: areaM2 * 1e6,
        momentOfInertiaMm4: inertiaM4 * 1e12,
        safetyFactor: sf,
      },
    };
  }

  // aircraft-top parametric CAD blueprint
  const rotorCount = spec.rotorCount ?? 2;
  const diskAreaM2 = Math.max(0.5, readVal(p, values, spec.diskAreaId) ?? 8.5);
  const ld = Math.max(4, readVal(p, values, spec.ldId) ?? 14);
  const grossMassKg = Math.max(1, readVal(p, values, spec.grossMassId) ?? 126);
  const payloadMassKg = Math.max(
    0,
    readVal(p, values, spec.payloadMassId) ?? 99.8,
  );

  const rotorRadiusM = Math.sqrt(diskAreaM2 / (rotorCount * Math.PI));
  const rotorDiameterM = rotorRadiusM * 2;
  const fuselageWidthM = spec.fuselageWidthM ?? 0.56;
  const fuselageLengthM = spec.fuselageLengthM ?? 2.35;
  const wingspanM =
    readVal(p, values, spec.wingspanId) ??
    spec.wingspanM ??
    Math.max(2.6, Math.min(5.4, 1.5 + 0.17 * ld));
  const wingChordM = Math.max(0.24, Math.min(0.65, wingspanM / (0.68 * ld)));
  const boxWidthM = spec.boxWidthM ?? 6.2;
  const boxLengthM = spec.boxLengthM ?? 3.8;
  const minClearanceM = spec.minClearanceM ?? 0.12;

  const rotors: BlueprintRotor[] = [];
  if (rotorCount === 2) {
    // Wingtip-mounted tiltrotors (V-22 / Joby style) at 48% wingspan
    const rx = Math.max(fuselageWidthM / 2 + 0.5, wingspanM * 0.48);
    rotors.push(
      {
        id: "R-L",
        xM: -rx,
        yM: -0.1,
        radiusM: rotorRadiusM,
        collision: false,
      },
      { id: "R-R", xM: rx, yM: -0.1, radiusM: rotorRadiusM, collision: false },
    );
  } else if (rotorCount === 4) {
    // Quad / Lift+Cruise booms at 64% semi-span, fore & aft
    const rx = Math.max(fuselageWidthM / 2 + 0.35, wingspanM * 0.34);
    const ry = Math.max(0.75, fuselageLengthM * 0.36);
    rotors.push(
      { id: "R-FL", xM: -rx, yM: -ry, radiusM: rotorRadiusM, collision: false },
      { id: "R-FR", xM: rx, yM: -ry, radiusM: rotorRadiusM, collision: false },
      { id: "R-RL", xM: -rx, yM: ry, radiusM: rotorRadiusM, collision: false },
      { id: "R-RR", xM: rx, yM: ry, radiusM: rotorRadiusM, collision: false },
    );
  } else {
    // Hex ring around fuselage
    const ringR = Math.max(
      fuselageWidthM / 2 + rotorRadiusM * 0.95,
      wingspanM * 0.34,
    );
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3 + Math.PI / 6;
      rotors.push({
        id: `R-${i + 1}`,
        xM: Math.cos(ang) * ringR,
        yM: Math.sin(ang) * ringR,
        radiusM: rotorRadiusM,
        collision: false,
      });
    }
  }

  // Exact geometric clearance checks!
  let minFuseClear = Infinity;
  for (const r of rotors) {
    // Distance from rotor disk to fuselage rectangle [-fw/2, fw/2] x [-fl/2, fl/2]
    const cx = Math.max(
      -fuselageWidthM / 2,
      Math.min(fuselageWidthM / 2, r.xM),
    );
    const cy = Math.max(
      -fuselageLengthM / 2,
      Math.min(fuselageLengthM / 2, r.yM),
    );
    const dist = Math.hypot(r.xM - cx, r.yM - cy) - r.radiusM;
    minFuseClear = Math.min(minFuseClear, dist);
    if (dist < minClearanceM) r.collision = true;
  }
  let minRotorGap = Infinity;
  for (let i = 0; i < rotors.length; i++) {
    for (let j = i + 1; j < rotors.length; j++) {
      const gap =
        Math.hypot(rotors[i].xM - rotors[j].xM, rotors[i].yM - rotors[j].yM) -
        (rotors[i].radiusM + rotors[j].radiusM);
      minRotorGap = Math.min(minRotorGap, gap);
      if (gap < minClearanceM) {
        rotors[i].collision = true;
        rotors[j].collision = true;
      }
    }
  }

  const maxRotorX = Math.max(
    wingspanM / 2,
    ...rotors.map((r) => Math.abs(r.xM) + r.radiusM),
  );
  const maxRotorY = Math.max(
    fuselageLengthM / 2,
    ...rotors.map((r) => Math.abs(r.yM) + r.radiusM),
  );
  const totalWidthM = maxRotorX * 2;
  const totalLengthM = maxRotorY * 2;

  const checks: BlueprintCheck[] = [
    {
      id: "chk-fuse",
      label: "Tip–Fuselage",
      value: minFuseClear,
      limit: minClearanceM,
      unit: "m",
      pass: minFuseClear >= minClearanceM,
      message:
        minFuseClear >= minClearanceM
          ? `Rotor tip clears fuselage by ${(minFuseClear * 100).toFixed(0)} cm`
          : minFuseClear < 0
            ? `COLLISION: rotor overlaps fuselage by ${(-minFuseClear * 100).toFixed(0)} cm`
            : `Tight tip clearance (${(minFuseClear * 100).toFixed(0)} cm < ${(minClearanceM * 100).toFixed(0)} cm)`,
    },
    {
      id: "chk-rotor",
      label: "Rotor–Rotor",
      value: minRotorGap,
      limit: minClearanceM,
      unit: "m",
      pass: minRotorGap >= minClearanceM,
      message:
        minRotorGap >= minClearanceM
          ? `Rotor-to-rotor gap ${(minRotorGap * 100).toFixed(0)} cm`
          : `COLLISION: adjacent rotors interfere (${(minRotorGap * 100).toFixed(0)} cm)`,
    },
    {
      id: "chk-box",
      label: "Transport Box",
      value: Math.max(totalWidthM / boxWidthM, totalLengthM / boxLengthM),
      limit: 1,
      unit: "×",
      pass: totalWidthM <= boxWidthM && totalLengthM <= boxLengthM,
      message:
        totalWidthM <= boxWidthM && totalLengthM <= boxLengthM
          ? `Fits ${boxWidthM.toFixed(1)}×${boxLengthM.toFixed(1)} m box (${totalWidthM.toFixed(2)}×${totalLengthM.toFixed(2)} m)`
          : `Exceeds ${boxWidthM.toFixed(1)}×${boxLengthM.toFixed(1)} m box (${totalWidthM.toFixed(2)}×${totalLengthM.toFixed(2)} m)`,
    },
  ];

  return {
    preset: "aircraft-top",
    closedLoop,
    pass: checks.every((c) => c.pass),
    checks,
    aircraft: {
      rotorCount,
      diskAreaM2,
      rotorRadiusM,
      rotorDiameterM,
      wingspanM,
      wingChordM,
      fuselageWidthM,
      fuselageLengthM,
      totalWidthM,
      totalLengthM,
      boxWidthM,
      boxLengthM,
      fuselageClearanceM: minFuseClear,
      rotorGapM: minRotorGap,
      grossMassKg,
      payloadMassKg,
      rotors,
    },
  };
}

export function buildDefaultBlueprintSpec(page: Page): BlueprintSpec {
  const p = project(page);
  const find = (re: RegExp) => {
    for (const [id, st] of p.statements) {
      if (re.test(st.name)) return id;
    }
    return undefined;
  };
  const diskAreaId = find(/disk_area|a_disk/i);
  const ldId = find(/ld_cruise|l_d|ld$/i);
  const grossMassId = find(/gross|mtow|m_total/i);
  const payloadMassId = find(/cargo|payload|m_pay/i);
  if (diskAreaId || ldId) {
    return {
      preset: "aircraft-top",
      ...(diskAreaId ? { diskAreaId } : {}),
      ...(ldId ? { ldId } : {}),
      ...(grossMassId ? { grossMassId } : {}),
      ...(payloadMassId ? { payloadMassId } : {}),
      rotorCount: 2,
      boxWidthM: 6.2,
      boxLengthM: 3.8,
      minClearanceM: 0.12,
    };
  }
  const wId = find(/width|w_box|w_enc|w_mod|w_fin|w_sink/i);
  const hId = find(/height|length|h_box|l_enc|h_mod|h_fin/i);
  const rId = find(/radius|r_cell|r_bore|r_fan|r_pipe/i);
  return {
    preset: "parametric",
    unitLabel: "mm",
    unitScale: 1,
    envelope: {
      label: "Packaging Envelope",
      width: 220,
      height: 140,
    },
    shapes: [
      {
        id: "module-a",
        label: "Core Module",
        kind: "rect",
        x: -36,
        y: 0,
        ...(wId
          ? { widthId: wId, dragVarId: wId, dragProp: "width" as const }
          : { width: 88 }),
        ...(hId ? { heightId: hId } : { height: 74 }),
        role: "part",
      },
      {
        id: "module-b",
        label: "Thermal / Fan Zone",
        kind: "circle",
        x: 56,
        y: 0,
        ...(rId
          ? { radiusId: rId, dragVarId: rId, dragProp: "radius" as const }
          : { radius: 34 }),
        role: "keepout",
      },
    ],
    clearances: [
      {
        id: "clr-ab",
        label: "Module–Zone Gap",
        aId: "module-a",
        bId: "module-b",
        minGap: 8,
      },
      {
        id: "clr-env-a",
        label: "Module in Envelope",
        aId: "module-a",
        bId: "envelope",
        minGap: 6,
      },
      {
        id: "clr-env-b",
        label: "Zone in Envelope",
        aId: "module-b",
        bId: "envelope",
        minGap: 6,
      },
    ],
  };
}
