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

export type ParametricShapeKind = "rect" | "circle" | "polygon";
export type ParametricShapeRole = "part" | "keepout" | "obstacle";
export type ParametricDragProp = "x" | "y" | "width" | "height" | "radius";
export type ParametricPoint = { x: number; y: number };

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
  rotationDeg?: number;
  rotationDegId?: string;
  points?: readonly ParametricPoint[];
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
  rotationDeg: number;
  points?: ParametricPoint[];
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
const VALID_SHAPE_KINDS = new Set<ParametricShapeKind>([
  "rect",
  "circle",
  "polygon",
]);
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
    refs.push(
      s.xId,
      s.yId,
      s.widthId,
      s.heightId,
      s.radiusId,
      s.rotationDegId,
      s.dragVarId,
    );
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
      "rotationDeg",
      "rotationDegId",
      "points",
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
      if (s.rotationDeg !== undefined && !finNum(s.rotationDeg))
        throw Error(`Shape ${s.label} rotationDeg must be finite.`);
      if (s.kind === "polygon") {
        if (
          !Array.isArray(s.points) ||
          s.points.length < 3 ||
          s.points.length > 64
        )
          throw Error(
            `Polygon shape ${s.label} requires 3 to 64 2D vertices in points.`,
          );
      }
      if (s.points !== undefined) {
        if (
          !Array.isArray(s.points) ||
          s.points.length < 3 ||
          s.points.length > 64
        )
          throw Error(`Shape ${s.label} points must contain 3 to 64 vertices.`);
        for (const pt of s.points) {
          if (
            !pt ||
            typeof pt !== "object" ||
            Array.isArray(pt) ||
            Object.keys(pt).some((k) => k !== "x" && k !== "y") ||
            !finNum(pt.x) ||
            !finNum(pt.y)
          )
            throw Error(
              `Shape ${s.label} points entries must be { x, y } finite coordinate pairs.`,
            );
        }
      }
      checkRegionId(s.xId, `${s.id}.xId`);
      checkRegionId(s.yId, `${s.id}.yId`);
      checkRegionId(s.widthId, `${s.id}.widthId`);
      checkRegionId(s.heightId, `${s.id}.heightId`);
      checkRegionId(s.radiusId, `${s.id}.radiusId`);
      checkRegionId(s.rotationDegId, `${s.id}.rotationDegId`);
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

// ============================================================================
// Exact 2D Computational Geometry Engine (OBB / SAT, Polygons, Circles, Envelope)
// ============================================================================

type GapWitness = {
  gap: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
};

function transformPoints(
  pts: readonly ParametricPoint[],
  cx: number,
  cy: number,
  rotationDeg: number,
): ParametricPoint[] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return pts.map((pt) => ({
    x: cx + pt.x * cos - pt.y * sin,
    y: cy + pt.x * sin + pt.y * cos,
  }));
}

function shapeWorldVertices(s: EvaluatedParametricShape): ParametricPoint[] {
  if (s.kind === "polygon" && s.points && s.points.length >= 3) {
    return s.points;
  }
  const hw = s.width / 2;
  const hh = s.height / 2;
  const local: ParametricPoint[] = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];
  return Math.abs(s.rotationDeg) > 1e-12
    ? transformPoints(local, s.x, s.y, s.rotationDeg)
    : local.map((pt) => ({ x: s.x + pt.x, y: s.y + pt.y }));
}

function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { x: number; y: number; dist: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 1e-18) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  }
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return { x: qx, y: qy, dist: Math.hypot(px - qx, py - qy) };
}

function closestPointOnPolygonBoundary(
  px: number,
  py: number,
  poly: readonly ParametricPoint[],
): { x: number; y: number; dist: number } {
  let best = { x: poly[0].x, y: poly[0].y, dist: Infinity };
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const cand = closestPointOnSegment(px, py, a.x, a.y, b.x, b.y);
    if (cand.dist < best.dist) best = cand;
  }
  return best;
}

/** Exact even-odd ray-casting point-in-polygon test (works for convex & concave polygons). */
function pointInPolygon(
  px: number,
  py: number,
  poly: readonly ParametricPoint[],
): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersects =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function polygonSignedArea(poly: readonly ParametricPoint[]): number {
  let area2 = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  return 0.5 * area2;
}

function ensureCCW(poly: readonly ParametricPoint[]): ParametricPoint[] {
  return polygonSignedArea(poly) < 0 ? [...poly].reverse() : [...poly];
}

function isConvexPolygon(poly: readonly ParametricPoint[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const c = poly[(i + 2) % n];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) <= 1e-10) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return sign !== 0;
}

function segmentsIntersect(
  a1: ParametricPoint,
  a2: ParametricPoint,
  b1: ParametricPoint,
  b2: ParametricPoint,
): boolean {
  const cross = (p: ParametricPoint, q: ParametricPoint, r: ParametricPoint) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const onSeg = (p: ParametricPoint, q: ParametricPoint, r: ParametricPoint) =>
    q.x <= Math.max(p.x, r.x) + 1e-10 &&
    q.x >= Math.min(p.x, r.x) - 1e-10 &&
    q.y <= Math.max(p.y, r.y) + 1e-10 &&
    q.y >= Math.min(p.y, r.y) - 1e-10;

  const d1 = cross(a1, a2, b1);
  const d2 = cross(a1, a2, b2);
  const d3 = cross(b1, b2, a1);
  const d4 = cross(b1, b2, a2);

  if (
    ((d1 > 1e-10 && d2 < -1e-10) || (d1 < -1e-10 && d2 > 1e-10)) &&
    ((d3 > 1e-10 && d4 < -1e-10) || (d3 < -1e-10 && d4 > 1e-10))
  ) {
    return true;
  }
  if (Math.abs(d1) <= 1e-10 && onSeg(a1, b1, a2)) return true;
  if (Math.abs(d2) <= 1e-10 && onSeg(a1, b2, a2)) return true;
  if (Math.abs(d3) <= 1e-10 && onSeg(b1, a1, b2)) return true;
  if (Math.abs(d4) <= 1e-10 && onSeg(b1, a2, b2)) return true;
  return false;
}

function polygonsOverlap(
  polyA: readonly ParametricPoint[],
  polyB: readonly ParametricPoint[],
): boolean {
  const nA = polyA.length;
  const nB = polyB.length;
  for (let i = 0; i < nA; i++) {
    const a1 = polyA[i];
    const a2 = polyA[(i + 1) % nA];
    for (let j = 0; j < nB; j++) {
      if (segmentsIntersect(a1, a2, polyB[j], polyB[(j + 1) % nB])) return true;
    }
  }
  for (const v of polyA) {
    if (pointInPolygon(v.x, v.y, polyB)) return true;
  }
  for (const v of polyB) {
    if (pointInPolygon(v.x, v.y, polyA)) return true;
  }
  return false;
}

function polygonDistanceSeparated(
  polyA: readonly ParametricPoint[],
  polyB: readonly ParametricPoint[],
): GapWitness {
  let best: GapWitness = { gap: Infinity, ax: 0, ay: 0, bx: 0, by: 0 };
  for (const v of polyA) {
    const q = closestPointOnPolygonBoundary(v.x, v.y, polyB);
    if (q.dist < best.gap) {
      best = { gap: q.dist, ax: v.x, ay: v.y, bx: q.x, by: q.y };
    }
  }
  for (const v of polyB) {
    const q = closestPointOnPolygonBoundary(v.x, v.y, polyA);
    if (q.dist < best.gap) {
      best = { gap: q.dist, ax: q.x, ay: q.y, bx: v.x, by: v.y };
    }
  }
  return best;
}

/** Exact SAT Minimum Translation Vector penetration depth & witness points for two convex polygons. */
function convexSatPenetration(
  polyA: readonly ParametricPoint[],
  polyB: readonly ParametricPoint[],
): GapWitness | null {
  const centroid = (poly: readonly ParametricPoint[]) => {
    let sx = 0;
    let sy = 0;
    for (const p of poly) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / poly.length, y: sy / poly.length };
  };
  const cA = centroid(polyA);
  const cB = centroid(polyB);

  let minOverlap = Infinity;
  let bestNx = 1;
  let bestNy = 0;
  let bestAMax = 0;
  let bestBMin = 0;

  const testAxes = (poly: readonly ParametricPoint[]) => {
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % n];
      const ex = p2.x - p1.x;
      const ey = p2.y - p1.y;
      const len = Math.hypot(ex, ey);
      if (len < 1e-12) continue;
      let nx = -ey / len;
      let ny = ex / len;
      let aMin = Infinity;
      let aMax = -Infinity;
      for (const v of polyA) {
        const pr = v.x * nx + v.y * ny;
        if (pr < aMin) aMin = pr;
        if (pr > aMax) aMax = pr;
      }
      let bMin = Infinity;
      let bMax = -Infinity;
      for (const v of polyB) {
        const pr = v.x * nx + v.y * ny;
        if (pr < bMin) bMin = pr;
        if (pr > bMax) bMax = pr;
      }
      const dPlus = aMax - bMin;
      const dMinus = bMax - aMin;
      if (dPlus <= 0 || dMinus <= 0) return false; // separating axis found!

      // Orient normal along the minimum separation direction (B pushed along +n);
      // break exact distance ties using centroid vector A -> B.
      const flip =
        dMinus < dPlus - 1e-12 ||
        (Math.abs(dMinus - dPlus) <= 1e-12 &&
          (cB.x - cA.x) * nx + (cB.y - cA.y) * ny < 0);
      const ov = flip ? dMinus : dPlus;
      if (flip) {
        nx = -nx;
        ny = -ny;
      }
      if (ov < minOverlap) {
        minOverlap = ov;
        bestNx = nx;
        bestNy = ny;
        bestAMax = flip ? -aMin : aMax;
        bestBMin = flip ? -bMax : bMin;
      }
    }
    return true;
  };

  if (!testAxes(polyA) || !testAxes(polyB) || !Number.isFinite(minOverlap))
    return null;

  // Compute exact witness points on supporting faces separated by minOverlap along bestN
  const tx = -bestNy;
  const ty = bestNx;
  const tol =
    1e-9 * Math.max(1, minOverlap, Math.abs(bestAMax), Math.abs(bestBMin));
  let tAMin = Infinity;
  let tAMax = -Infinity;
  for (const v of polyA) {
    if (bestAMax - (v.x * bestNx + v.y * bestNy) <= tol) {
      const t = v.x * tx + v.y * ty;
      if (t < tAMin) tAMin = t;
      if (t > tAMax) tAMax = t;
    }
  }
  let tBMin = Infinity;
  let tBMax = -Infinity;
  for (const v of polyB) {
    if (v.x * bestNx + v.y * bestNy - bestBMin <= tol) {
      const t = v.x * tx + v.y * ty;
      if (t < tBMin) tBMin = t;
      if (t > tBMax) tBMax = t;
    }
  }
  const tLo = Math.max(tAMin, tBMin);
  const tHi = Math.min(tAMax, tBMax);
  const t =
    tLo <= tHi + tol
      ? 0.5 * (tLo + tHi)
      : tAMax - tAMin <= tBMax - tBMin
        ? 0.5 * (tAMin + tAMax)
        : 0.5 * (tBMin + tBMax);

  return {
    gap: -minOverlap,
    ax: bestNx * bestAMax + tx * t,
    ay: bestNy * bestAMax + ty * t,
    bx: bestNx * bestBMin + tx * t,
    by: bestNy * bestBMin + ty * t,
  };
}

/** Ear-clipping triangulation for simple concave/convex polygons. */
function triangulatePolygon(
  poly: readonly ParametricPoint[],
): [ParametricPoint, ParametricPoint, ParametricPoint][] {
  const ccw = ensureCCW(poly);
  const n = ccw.length;
  if (n < 3) return [];
  if (n === 3) return [[ccw[0], ccw[1], ccw[2]]];
  const idx = ccw.map((_, i) => i);
  const tris: [ParametricPoint, ParametricPoint, ParametricPoint][] = [];

  const inTri = (
    p: ParametricPoint,
    a: ParametricPoint,
    b: ParametricPoint,
    c: ParametricPoint,
  ) => {
    const c1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const c2 = (c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x);
    const c3 = (a.x - c.x) * (p.y - c.y) - (a.y - c.y) * (p.x - c.x);
    return c1 >= -1e-10 && c2 >= -1e-10 && c3 >= -1e-10;
  };

  let guard = n * n;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const prev = ccw[idx[(i - 1 + idx.length) % idx.length]];
      const curr = ccw[idx[i]];
      const next = ccw[idx[(i + 1) % idx.length]];
      const cross =
        (curr.x - prev.x) * (next.y - curr.y) -
        (curr.y - prev.y) * (next.x - curr.x);
      if (cross <= 1e-10) continue; // reflex vertex
      let hasInside = false;
      for (let j = 0; j < idx.length; j++) {
        if (
          j === i ||
          j === (i - 1 + idx.length) % idx.length ||
          j === (i + 1) % idx.length
        )
          continue;
        if (inTri(ccw[idx[j]], prev, curr, next)) {
          hasInside = true;
          break;
        }
      }
      if (!hasInside) {
        tris.push([prev, curr, next]);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idx.length === 3) {
    tris.push([ccw[idx[0]], ccw[idx[1]], ccw[idx[2]]]);
  }
  return tris;
}

function polygonPairGap(
  polyA: readonly ParametricPoint[],
  polyB: readonly ParametricPoint[],
): GapWitness {
  const convexA = isConvexPolygon(polyA);
  const convexB = isConvexPolygon(polyB);
  if (convexA && convexB) {
    const sat = convexSatPenetration(polyA, polyB);
    if (sat) return sat;
    return polygonDistanceSeparated(polyA, polyB);
  }
  // General simple polygon pair (convex or concave)
  if (!polygonsOverlap(polyA, polyB)) {
    return polygonDistanceSeparated(polyA, polyB);
  }
  // Overlapping concave pair: compute exact deepest penetration witness
  let deepest: GapWitness | null = null;
  for (const v of polyA) {
    if (pointInPolygon(v.x, v.y, polyB)) {
      const q = closestPointOnPolygonBoundary(v.x, v.y, polyB);
      if (!deepest || -q.dist < deepest.gap) {
        deepest = { gap: -q.dist, ax: v.x, ay: v.y, bx: q.x, by: q.y };
      }
    }
  }
  for (const v of polyB) {
    if (pointInPolygon(v.x, v.y, polyA)) {
      const q = closestPointOnPolygonBoundary(v.x, v.y, polyA);
      if (!deepest || -q.dist < deepest.gap) {
        deepest = { gap: -q.dist, ax: q.x, ay: q.y, bx: v.x, by: v.y };
      }
    }
  }
  if (deepest && deepest.gap < -1e-9) return deepest;

  // Crossing edges without vertex containment: triangulate and evaluate triangle SAT pairs
  const trisA = convexA ? [polyA] : triangulatePolygon(polyA);
  const trisB = convexB ? [polyB] : triangulatePolygon(polyB);
  for (const tA of trisA) {
    for (const tB of trisB) {
      const sat = convexSatPenetration(tA, tB);
      if (sat && (!deepest || sat.gap < deepest.gap)) {
        deepest = sat;
      }
    }
  }
  return (
    deepest ?? {
      gap: 0,
      ax: polyA[0].x,
      ay: polyA[0].y,
      bx: polyB[0].x,
      by: polyB[0].y,
    }
  );
}

function circlePolygonGap(
  circ: { x: number; y: number; radius: number },
  poly: readonly ParametricPoint[],
  circleIsA: boolean,
): GapWitness {
  const q = closestPointOnPolygonBoundary(circ.x, circ.y, poly);
  const inside = pointInPolygon(circ.x, circ.y, poly);
  const dx = q.x - circ.x;
  const dy = q.y - circ.y;
  const dist = q.dist;
  const ux = dist > 1e-12 ? dx / dist : 1;
  const uy = dist > 1e-12 ? dy / dist : 0;

  let gap: number;
  let cx: number;
  let cy: number;
  if (!inside) {
    gap = dist - circ.radius;
    cx = circ.x + ux * circ.radius;
    cy = circ.y + uy * circ.radius;
  } else {
    gap = -(dist + circ.radius);
    cx = circ.x - ux * circ.radius;
    cy = circ.y - uy * circ.radius;
  }
  return circleIsA
    ? { gap, ax: cx, ay: cy, bx: q.x, by: q.y }
    : { gap, ax: q.x, ay: q.y, bx: cx, by: cy };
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

    const readAngleDeg = (id: string | undefined, fallback: number): number => {
      const v = readVal(p, values, id);
      return v !== undefined ? v : fallback;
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
        const rotationDeg = readAngleDeg(s.rotationDegId, s.rotationDeg ?? 0);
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
        const worldPoints =
          s.kind === "polygon" && s.points
            ? transformPoints(s.points, x, y, rotationDeg)
            : undefined;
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
          rotationDeg,
          ...(worldPoints ? { points: worldPoints } : {}),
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
    ): GapWitness => {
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
      // Fast exact path for unrotated axis-aligned rect-rect
      if (
        a.kind === "rect" &&
        b.kind === "rect" &&
        Math.abs(a.rotationDeg) <= 1e-12 &&
        Math.abs(b.rotationDeg) <= 1e-12
      ) {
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
      // Circle vs (rotated) rect or arbitrary polygon
      if (a.kind === "circle" || b.kind === "circle") {
        const circleIsA = a.kind === "circle";
        const circ = circleIsA ? a : b;
        const other = circleIsA ? b : a;
        if (other.kind === "rect" && Math.abs(other.rotationDeg) <= 1e-12) {
          const rx0 = other.x - other.width / 2;
          const rx1 = other.x + other.width / 2;
          const ry0 = other.y - other.height / 2;
          const ry1 = other.y + other.height / 2;
          const cx = Math.max(rx0, Math.min(rx1, circ.x));
          const cy = Math.max(ry0, Math.min(ry1, circ.y));
          const dx = circ.x - cx;
          const dy = circ.y - cy;
          const dist = Math.hypot(dx, dy);
          if (dist > 1e-9) {
            const gap = dist - circ.radius;
            const pcx = circ.x - (dx / dist) * circ.radius;
            const pcy = circ.y - (dy / dist) * circ.radius;
            return circleIsA
              ? { gap, ax: pcx, ay: pcy, bx: cx, by: cy }
              : { gap, ax: cx, ay: cy, bx: pcx, by: pcy };
          }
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
        }
        return circlePolygonGap(circ, shapeWorldVertices(other), circleIsA);
      }
      // Rotated rect (OBB) / Polygon vs Rotated rect (OBB) / Polygon
      return polygonPairGap(shapeWorldVertices(a), shapeWorldVertices(b));
    };

    const envelopeGap = (
      s: EvaluatedParametricShape,
      e: { width: number; height: number },
    ): GapWitness => {
      if (s.kind === "circle") {
        const halfW = s.radius;
        const halfH = s.radius;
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
      }
      const verts = shapeWorldVertices(s);
      let vMinX = verts[0];
      let vMaxX = verts[0];
      let vMinY = verts[0];
      let vMaxY = verts[0];
      for (const v of verts) {
        if (v.x < vMinX.x) vMinX = v;
        if (v.x > vMaxX.x) vMaxX = v;
        if (v.y < vMinY.y) vMinY = v;
        if (v.y > vMaxY.y) vMaxY = v;
      }
      const left = vMinX.x - -e.width / 2;
      const right = e.width / 2 - vMaxX.x;
      const top = vMinY.y - -e.height / 2;
      const bottom = e.height / 2 - vMaxY.y;
      const minSide = Math.min(left, right, top, bottom);
      if (minSide === left)
        return {
          gap: left,
          ax: vMinX.x,
          ay: vMinX.y,
          bx: -e.width / 2,
          by: vMinX.y,
        };
      if (minSide === right)
        return {
          gap: right,
          ax: vMaxX.x,
          ay: vMaxX.y,
          bx: e.width / 2,
          by: vMaxX.y,
        };
      if (minSide === top)
        return {
          gap: top,
          ax: vMinY.x,
          ay: vMinY.y,
          bx: vMinY.x,
          by: -e.height / 2,
        };
      return {
        gap: bottom,
        ax: vMaxY.x,
        ay: vMaxY.y,
        bx: vMaxY.x,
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
      if (s.kind === "circle") {
        maxHalfW = Math.max(maxHalfW, Math.abs(s.x) + s.radius);
        maxHalfH = Math.max(maxHalfH, Math.abs(s.y) + s.radius);
      } else {
        for (const v of shapeWorldVertices(s)) {
          maxHalfW = Math.max(maxHalfW, Math.abs(v.x));
          maxHalfH = Math.max(maxHalfH, Math.abs(v.y));
        }
      }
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
