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

export type BlueprintPreset = "aircraft-top" | "beam-section";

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
};

const VALID_PRESETS = new Set<BlueprintPreset>([
  "aircraft-top",
  "beam-section",
]);
const validId = (s: unknown) =>
  typeof s === "string" && !!s.trim() && s.length <= 128;
const posNum = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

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
  ];
  if (Object.keys(spec).some((k) => !allowed.includes(k)))
    throw Error("Check the blueprint fields.");
  if (!VALID_PRESETS.has(spec.preset))
    throw Error(
      "Choose aircraft-top or beam-section for the blueprint preset.",
    );

  const refs = [
    spec.diskAreaId,
    spec.wingspanId,
    spec.ldId,
    spec.grossMassId,
    spec.payloadMassId,
    spec.widthId,
    spec.heightId,
    spec.safetyFactorId,
  ].filter((x): x is string => x !== undefined);
  for (const id of refs) {
    if (!validId(id))
      throw Error("Use valid region IDs in blueprint bindings.");
    if (!structuralOnly && !page.regions.some((r) => r.id === id))
      throw Error(
        `Choose an existing worksheet region for blueprint binding (${id}).`,
      );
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
  })) {
    if (v !== undefined && !posNum(v))
      throw Error(`Blueprint parameter ${k} must be a positive finite number.`);
  }
  if (
    spec.wallFraction !== undefined &&
    (!posNum(spec.wallFraction) || spec.wallFraction >= 0.49)
  )
    throw Error("Blueprint wallFraction must be between 0 and 0.49.");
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
    spec.diskAreaId,
    spec.wingspanId,
    spec.ldId,
    spec.grossMassId,
    spec.payloadMassId,
    spec.widthId,
    spec.heightId,
    spec.safetyFactorId,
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
