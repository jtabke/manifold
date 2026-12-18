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

export type MissionSegmentKind =
  | "hover"
  | "climb"
  | "cruise"
  | "drop"
  | "return"
  | "loiter";

export type MissionSegmentSpec = {
  id: string;
  name: string;
  kind: MissionSegmentKind;
  durationS?: number;
  distanceM?: number;
  speedMps?: number;
  powerId?: string;
  powerW?: number;
  powerScale?: number;
  payloadDropKg?: number;
  coolingFactor?: number;
};

export type MissionProfileSpec = {
  problemId?: string;
  energyStore: "battery" | "fuel" | "hybrid";
  massId?: string;
  payloadId?: string;
  capacityWhId?: string;
  fuelMassId?: string;
  hoverPowerId?: string;
  cruisePowerId?: string;
  cruiseSpeedId?: string;
  initialMassKg?: number;
  capacityWh?: number;
  fuelMassKg?: number;
  fuelLhvWhPerKg?: number;
  fuelEta?: number;
  nominalVoltageV?: number;
  internalResistanceOhm?: number;
  minVoltageV?: number;
  minSocPct?: number;
  ambientTempC?: number;
  maxTempC?: number;
  motorEta?: number;
  motorThermalMassJPerK?: number;
  motorCoolingWPerK?: number;
  segments: MissionSegmentSpec[];
};

export type MissionSample = {
  tS: number;
  segmentId: string;
  massKg: number;
  powerKw: number;
  socPct: number;
  fuelKg: number;
  voltageV: number;
  currentA: number;
  packLossW: number;
  motorTempC: number;
  voltageCollapse: boolean;
};

export type MissionViolation = {
  segmentId: string;
  segmentName: string;
  kind: "soc" | "fuel" | "voltage" | "thermal" | "collapse";
  message: string;
  value: number;
  limit: number;
};

export type MissionSegmentResult = {
  id: string;
  name: string;
  kind: MissionSegmentKind;
  startS: number;
  endS: number;
  durationS: number;
  distanceM: number;
  startMassKg: number;
  endMassKg: number;
  avgPowerKw: number;
  peakPowerKw: number;
  energyWh: number;
  fuelBurnedKg: number;
  endSocPct: number;
  minVoltageV: number;
  peakMotorTempC: number;
  peakPackLossW: number;
  pass: boolean;
  violations: MissionViolation[];
};

export type MissionProfileEvaluation = {
  energyStore: MissionProfileSpec["energyStore"];
  pass: boolean;
  closedLoop: boolean;
  totalTimeS: number;
  totalDistanceM: number;
  totalEnergyWh: number;
  initialMassKg: number;
  finalMassKg: number;
  fuelBurnedKg: number;
  capacityWh: number;
  initialFuelKg: number;
  minSocPct: number;
  minVoltageV: number;
  peakMotorTempC: number;
  peakPowerKw: number;
  peakPackLossW: number;
  limits: {
    minSocPct: number;
    minVoltageV: number;
    maxTempC: number;
  };
  segments: MissionSegmentResult[];
  samples: MissionSample[];
  violations: MissionViolation[];
};

const VALID_KINDS = new Set<MissionSegmentKind>([
  "hover",
  "climb",
  "cruise",
  "drop",
  "return",
  "loiter",
]);
const VALID_STORES = new Set(["battery", "fuel", "hybrid"]);

const validName = (s: unknown, max = 128) =>
  typeof s === "string" &&
  !!s.trim() &&
  s.length <= max &&
  !/[\x00-\x1f\x7f]/.test(s);

function checkFields(value: unknown, keys: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw Error("Check the mission profile fields.");
}

const positiveFinite = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const nonNegativeFinite = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

export function validateMissionSpec(
  page: Page,
  spec: MissionProfileSpec,
  structuralOnly = false,
) {
  checkFields(spec, [
    "problemId",
    "energyStore",
    "massId",
    "payloadId",
    "capacityWhId",
    "fuelMassId",
    "hoverPowerId",
    "cruisePowerId",
    "cruiseSpeedId",
    "initialMassKg",
    "capacityWh",
    "fuelMassKg",
    "fuelLhvWhPerKg",
    "fuelEta",
    "nominalVoltageV",
    "internalResistanceOhm",
    "minVoltageV",
    "minSocPct",
    "ambientTempC",
    "maxTempC",
    "motorEta",
    "motorThermalMassJPerK",
    "motorCoolingWPerK",
    "segments",
  ]);
  if (!VALID_STORES.has(spec.energyStore))
    throw Error("Choose battery, fuel, or hybrid as the mission energy store.");
  if (
    !Array.isArray(spec.segments) ||
    spec.segments.length < 1 ||
    spec.segments.length > 16
  )
    throw Error("Mission profiles need 1 to 16 sequential segments.");

  const boundRegions = [
    spec.massId,
    spec.payloadId,
    spec.capacityWhId,
    spec.fuelMassId,
    spec.hoverPowerId,
    spec.cruisePowerId,
    spec.cruiseSpeedId,
  ].filter((id): id is string => id !== undefined);
  for (const id of boundRegions) {
    if (!validName(id))
      throw Error("Use valid region IDs in mission bindings.");
    if (!structuralOnly && !page.regions.some((r) => r.id === id))
      throw Error(
        `Choose an existing worksheet region for mission binding (${id}).`,
      );
  }
  if (
    spec.problemId !== undefined &&
    (!validName(spec.problemId) ||
      (!structuralOnly && !page.problems?.some((p) => p.id === spec.problemId)))
  )
    throw Error("Choose an existing problem for this mission profile.");

  const optPos: [string, unknown][] = [
    ["initialMassKg", spec.initialMassKg],
    ["capacityWh", spec.capacityWh],
    ["fuelLhvWhPerKg", spec.fuelLhvWhPerKg],
    ["fuelEta", spec.fuelEta],
    ["nominalVoltageV", spec.nominalVoltageV],
    ["minVoltageV", spec.minVoltageV],
    ["maxTempC", spec.maxTempC],
    ["motorEta", spec.motorEta],
    ["motorThermalMassJPerK", spec.motorThermalMassJPerK],
    ["motorCoolingWPerK", spec.motorCoolingWPerK],
  ];
  for (const [k, v] of optPos) {
    if (v !== undefined && !positiveFinite(v))
      throw Error(`Mission parameter ${k} must be a positive finite number.`);
  }
  if (spec.fuelMassKg !== undefined && !nonNegativeFinite(spec.fuelMassKg))
    throw Error("Mission fuelMassKg must be a non-negative finite number.");
  if (
    spec.internalResistanceOhm !== undefined &&
    !nonNegativeFinite(spec.internalResistanceOhm)
  )
    throw Error("Mission internalResistanceOhm must be non-negative.");
  if (
    spec.minSocPct !== undefined &&
    (!nonNegativeFinite(spec.minSocPct) || spec.minSocPct >= 100)
  )
    throw Error("Mission minSocPct must be between 0 and 100.");
  if (
    spec.ambientTempC !== undefined &&
    (typeof spec.ambientTempC !== "number" ||
      !Number.isFinite(spec.ambientTempC))
  )
    throw Error("Mission ambientTempC must be a finite number.");

  const seenSeg = new Set<string>();
  for (const seg of spec.segments) {
    checkFields(seg, [
      "id",
      "name",
      "kind",
      "durationS",
      "distanceM",
      "speedMps",
      "powerId",
      "powerW",
      "powerScale",
      "payloadDropKg",
      "coolingFactor",
    ]);
    if (!validName(seg.id) || seenSeg.has(seg.id))
      throw Error("Use distinct segment IDs in the mission profile.");
    seenSeg.add(seg.id);
    if (!validName(seg.name, 80))
      throw Error("Give each mission segment a name.");
    if (!VALID_KINDS.has(seg.kind))
      throw Error(`Unsupported mission segment kind: ${seg.kind}`);
    if (seg.durationS !== undefined && !nonNegativeFinite(seg.durationS))
      throw Error(`Segment ${seg.name} durationS must be non-negative.`);
    if (seg.distanceM !== undefined && !nonNegativeFinite(seg.distanceM))
      throw Error(`Segment ${seg.name} distanceM must be non-negative.`);
    if (seg.speedMps !== undefined && !positiveFinite(seg.speedMps))
      throw Error(`Segment ${seg.name} speedMps must be positive.`);
    if (seg.powerW !== undefined && !nonNegativeFinite(seg.powerW))
      throw Error(`Segment ${seg.name} powerW must be non-negative.`);
    if (seg.powerScale !== undefined && !positiveFinite(seg.powerScale))
      throw Error(`Segment ${seg.name} powerScale must be positive.`);
    if (
      seg.payloadDropKg !== undefined &&
      !nonNegativeFinite(seg.payloadDropKg)
    )
      throw Error(`Segment ${seg.name} payloadDropKg must be non-negative.`);
    if (seg.coolingFactor !== undefined && !positiveFinite(seg.coolingFactor))
      throw Error(`Segment ${seg.name} coolingFactor must be positive.`);
    if (seg.powerId !== undefined) {
      if (!validName(seg.powerId))
        throw Error(`Segment ${seg.name} powerId is invalid.`);
      if (!structuralOnly && !page.regions.some((r) => r.id === seg.powerId))
        throw Error(
          `Segment ${seg.name} powerId does not exist on the worksheet.`,
        );
    }
  }
}

function readSiQuantity(
  p: Projection,
  values: ReadonlyMap<string, Quantity>,
  id: string | undefined,
  kind: "mass" | "energyWh" | "powerW" | "speedMps",
): number | undefined {
  if (!id) return undefined;
  const st = p.statements.get(id);
  const q = st ? values.get(st.name) : undefined;
  if (!q || !Number.isFinite(q.value)) return undefined;
  const d = q.dimension;
  if (kind === "energyWh") {
    // SI Energy is Joules (kg·m²·s⁻²) -> convert J to Wh
    if (d[0] === 1 && d[1] === 2 && d[2] === -2) return q.value / 3600;
    return q.value;
  }
  return q.value;
}

/** Open-circuit voltage curve for a Li-ion / solid-state traction pack (fraction of nominal). */
function openCircuitVoltage(nominalV: number, socFrac: number): number {
  const s = Math.max(0, Math.min(1, socFrac));
  // Smooth nonlinear knee below 20% SoC, flat mid-band, rises near 100%
  const knee = s < 0.2 ? -0.14 * Math.pow((0.2 - s) / 0.2, 1.8) : 0;
  return nominalV * (0.9 + 0.16 * s + knee);
}

/** Solve terminal voltage and current for a constant-power bus draw across internal resistance. */
function solvePackElectrical(
  vOc: number,
  rInt: number,
  busPowerW: number,
): {
  voltageV: number;
  currentA: number;
  packLossW: number;
  collapse: boolean;
} {
  if (busPowerW <= 0 || vOc <= 0)
    return { voltageV: vOc, currentA: 0, packLossW: 0, collapse: false };
  if (rInt <= 1e-9) {
    const currentA = busPowerW / vOc;
    return { voltageV: vOc, currentA, packLossW: 0, collapse: false };
  }
  const disc = vOc * vOc - 4 * rInt * busPowerW;
  if (disc < 0) {
    // Maximum power transfer exceeded -> voltage collapse at V_oc / 2
    const iMax = vOc / (2 * rInt);
    return {
      voltageV: vOc / 2,
      currentA: iMax,
      packLossW: iMax * iMax * rInt,
      collapse: true,
    };
  }
  const currentA = (vOc - Math.sqrt(disc)) / (2 * rInt);
  const voltageV = vOc - currentA * rInt;
  const packLossW = currentA * currentA * rInt;
  return { voltageV, currentA, packLossW, collapse: false };
}

/** Evaluate a chained multi-segment engineering mission profile on the live worksheet. */
export function evaluateMissionProfile(
  page: Page,
  spec: MissionProfileSpec,
  overrides?: Readonly<Record<string, number>>,
): MissionProfileEvaluation {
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
    spec.massId,
    spec.payloadId,
    spec.capacityWhId,
    spec.fuelMassId,
    spec.hoverPowerId,
    spec.cruisePowerId,
    spec.cruiseSpeedId,
    ...spec.segments.map((s) => s.powerId),
    ...overrideIds,
    ...compiled.map((c) => c.loop.targetId),
  ].filter((id): id is string => !!id);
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

  const initialMassKg =
    readSiQuantity(p, values, spec.massId, "mass") ?? spec.initialMassKg ?? 150;
  const boundPayloadKg = readSiQuantity(p, values, spec.payloadId, "mass");
  const capacityWh = Math.max(
    1,
    readSiQuantity(p, values, spec.capacityWhId, "energyWh") ??
      spec.capacityWh ??
      8000,
  );
  const initialFuelKg = Math.max(
    0,
    readSiQuantity(p, values, spec.fuelMassId, "mass") ??
      spec.fuelMassKg ??
      (spec.energyStore === "battery" ? 0 : 12),
  );
  const baseHoverPowerW =
    readSiQuantity(p, values, spec.hoverPowerId, "powerW") ?? 28000;
  const baseCruisePowerW =
    readSiQuantity(p, values, spec.cruisePowerId, "powerW") ?? 14000;
  const baseCruiseSpeedMps =
    readSiQuantity(p, values, spec.cruiseSpeedId, "speedMps") ?? 30;

  const fuelLhvWhPerKg = spec.fuelLhvWhPerKg ?? 11900; // Jet-A ~42.8 MJ/kg
  const fuelEta = spec.fuelEta ?? 0.3;
  const nominalV = spec.nominalVoltageV ?? 400;
  const rInt = spec.internalResistanceOhm ?? 0.08;
  const minVoltageV = spec.minVoltageV ?? nominalV * 0.82;
  const minSocPct = spec.minSocPct ?? 15;
  const ambientTempC = spec.ambientTempC ?? 25;
  const maxTempC = spec.maxTempC ?? 115;
  const motorEta = Math.min(0.995, Math.max(0.5, spec.motorEta ?? 0.92));
  const cTh = spec.motorThermalMassJPerK ?? 28000;
  const gCoolBase = spec.motorCoolingWPerK ?? 65;

  let tS = 0;
  let massKg = Math.max(1, initialMassKg);
  let batteryRemainingWh = spec.energyStore === "fuel" ? 0 : capacityWh;
  let fuelRemainingKg = spec.energyStore === "battery" ? 0 : initialFuelKg;
  let tempC = ambientTempC;
  let totalEnergyWh = 0;
  let totalDistanceM = 0;
  let fuelBurnedTotalKg = 0;
  let minSocSeen = spec.energyStore === "fuel" ? 100 : 100;
  let minVoltageSeen = nominalV;
  let peakTempSeen = ambientTempC;
  let peakPowerKw = 0;
  let peakPackLossW = 0;

  const samples: MissionSample[] = [];
  const segResults: MissionSegmentResult[] = [];
  const allViolations: MissionViolation[] = [];

  for (const seg of spec.segments) {
    const startS = tS;
    const startMassKg = massKg;
    const speedMps = seg.speedMps ?? baseCruiseSpeedMps;
    const distanceM =
      seg.distanceM ??
      ((seg.kind === "cruise" || seg.kind === "return") && seg.durationS
        ? speedMps * seg.durationS
        : 0);
    const durationS =
      seg.durationS ??
      (distanceM > 0 && speedMps > 0 ? distanceM / speedMps : 0);

    // Apply payload drop at start of drop segment (or end if duration > 0? At start makes return/landing immediately lighter!)
    const dropKg =
      seg.payloadDropKg ?? (seg.kind === "drop" ? (boundPayloadKg ?? 0) : 0);
    if (dropKg > 0) {
      massKg = Math.max(1, massKg - dropKg);
    }

    const isHoverLike =
      seg.kind === "hover" ||
      seg.kind === "climb" ||
      seg.kind === "drop" ||
      seg.kind === "loiter";
    const explicitPowerW =
      readSiQuantity(p, values, seg.powerId, "powerW") ?? seg.powerW;
    const refPowerW =
      explicitPowerW ?? (isHoverLike ? baseHoverPowerW : baseCruisePowerW);
    const powerScale = seg.powerScale ?? (seg.kind === "climb" ? 1.18 : 1.0);
    const coolingFactor = seg.coolingFactor ?? (isHoverLike ? 1.0 : 1.6);
    const gCool = gCoolBase * coolingFactor;

    const subSteps =
      durationS <= 0 ? 1 : Math.min(24, Math.max(8, Math.ceil(durationS / 30)));
    const dt = durationS / subSteps;

    let segEnergyWh = 0;
    let segFuelKg = 0;
    let segPeakPowerKw = 0;
    let segMinVoltage = nominalV;
    let segPeakTemp = tempC;
    let segPeakPackLoss = 0;
    let segVoltageCollapse = false;

    for (let step = 0; step < subSteps; step++) {
      // Scale power dynamically with live aircraft mass:
      // Momentum theory for hover/climb (m^1.5), Lift/Drag for cruise/return (m^1.0)
      const massRatio = Math.max(0.05, massKg / Math.max(1, initialMassKg));
      const physicsPowerW =
        refPowerW *
        powerScale *
        (isHoverLike ? Math.pow(massRatio, 1.5) : massRatio);

      const socFrac =
        spec.energyStore === "fuel"
          ? 1
          : Math.max(0, Math.min(1, batteryRemainingWh / capacityWh));
      const vOc = openCircuitVoltage(nominalV, socFrac);

      // In hybrid mode, fuel generator supplies continuous cruise power while battery handles hover surges
      const batteryShare =
        spec.energyStore === "battery"
          ? 1
          : spec.energyStore === "fuel"
            ? 0
            : isHoverLike
              ? 0.55
              : 0.15;
      const fuelShare = 1 - batteryShare;
      const batteryBusW = physicsPowerW * batteryShare;
      const fuelBusW = physicsPowerW * fuelShare;

      const elec =
        spec.energyStore === "fuel"
          ? { voltageV: nominalV, currentA: 0, packLossW: 0, collapse: false }
          : solvePackElectrical(vOc, rInt, batteryBusW);

      const totalElecDrawW = batteryBusW + elec.packLossW;
      const dBatteryWh = (totalElecDrawW * dt) / 3600;
      const dFuelWh = (fuelBusW * dt) / 3600;
      const dFuelKg =
        fuelBusW > 0 ? dFuelWh / Math.max(1, fuelLhvWhPerKg * fuelEta) : 0;

      // Motor/drive thermal loss ODE
      const motorLossW = physicsPowerW * (1 - motorEta);
      const dT =
        dt > 0
          ? ((motorLossW - gCool * (tempC - ambientTempC)) / Math.max(1, cTh)) *
            dt
          : 0;
      tempC = Math.max(ambientTempC - 10, tempC + dT);

      if (spec.energyStore !== "fuel") {
        batteryRemainingWh -= dBatteryWh;
      }
      if (spec.energyStore !== "battery") {
        fuelRemainingKg -= dFuelKg;
        massKg = Math.max(1, massKg - dFuelKg);
        segFuelKg += dFuelKg;
        fuelBurnedTotalKg += dFuelKg;
      }

      const dTotalWh = ((physicsPowerW + elec.packLossW) * dt) / 3600;
      segEnergyWh += dTotalWh;
      totalEnergyWh += dTotalWh;
      tS += dt;

      const powerKw = physicsPowerW / 1000;
      const socPct =
        spec.energyStore === "fuel"
          ? initialFuelKg > 0
            ? (fuelRemainingKg / initialFuelKg) * 100
            : 0
          : (batteryRemainingWh / capacityWh) * 100;

      segPeakPowerKw = Math.max(segPeakPowerKw, powerKw);
      peakPowerKw = Math.max(peakPowerKw, powerKw);
      segMinVoltage = Math.min(segMinVoltage, elec.voltageV);
      minVoltageSeen = Math.min(minVoltageSeen, elec.voltageV);
      segPeakTemp = Math.max(segPeakTemp, tempC);
      peakTempSeen = Math.max(peakTempSeen, tempC);
      segPeakPackLoss = Math.max(segPeakPackLoss, elec.packLossW);
      peakPackLossW = Math.max(peakPackLossW, elec.packLossW);
      minSocSeen = Math.min(minSocSeen, socPct);
      if (elec.collapse) segVoltageCollapse = true;

      samples.push({
        tS,
        segmentId: seg.id,
        massKg,
        powerKw,
        socPct,
        fuelKg: Math.max(0, fuelRemainingKg),
        voltageV: elec.voltageV,
        currentA: elec.currentA,
        packLossW: elec.packLossW,
        motorTempC: tempC,
        voltageCollapse: elec.collapse,
      });
    }

    totalDistanceM += distanceM;
    const endSocPct =
      spec.energyStore === "fuel"
        ? initialFuelKg > 0
          ? (fuelRemainingKg / initialFuelKg) * 100
          : 0
        : (batteryRemainingWh / capacityWh) * 100;

    const segViolations: MissionViolation[] = [];
    if (segVoltageCollapse) {
      segViolations.push({
        segmentId: seg.id,
        segmentName: seg.name,
        kind: "collapse",
        message: `Battery voltage collapse on ${seg.name} (exceeded V_oc²/4R_int)`,
        value: segMinVoltage,
        limit: minVoltageV,
      });
    } else if (spec.energyStore !== "fuel" && segMinVoltage < minVoltageV) {
      segViolations.push({
        segmentId: seg.id,
        segmentName: seg.name,
        kind: "voltage",
        message: `Voltage sagged to ${segMinVoltage.toFixed(1)} V (< ${minVoltageV.toFixed(0)} V) on ${seg.name}`,
        value: segMinVoltage,
        limit: minVoltageV,
      });
    }
    if (spec.energyStore !== "fuel" && endSocPct < minSocPct) {
      segViolations.push({
        segmentId: seg.id,
        segmentName: seg.name,
        kind: "soc",
        message: `Reserve SoC violated (${endSocPct.toFixed(1)}% < ${minSocPct}%) on ${seg.name}`,
        value: endSocPct,
        limit: minSocPct,
      });
    }
    if (spec.energyStore !== "battery" && fuelRemainingKg < 0) {
      segViolations.push({
        segmentId: seg.id,
        segmentName: seg.name,
        kind: "fuel",
        message: `Fuel exhausted (${fuelRemainingKg.toFixed(2)} kg) on ${seg.name}`,
        value: fuelRemainingKg,
        limit: 0,
      });
    }
    if (segPeakTemp > maxTempC) {
      segViolations.push({
        segmentId: seg.id,
        segmentName: seg.name,
        kind: "thermal",
        message: `Motor winding reached ${segPeakTemp.toFixed(1)} °C (> ${maxTempC} °C) on ${seg.name}`,
        value: segPeakTemp,
        limit: maxTempC,
      });
    }

    allViolations.push(...segViolations);
    segResults.push({
      id: seg.id,
      name: seg.name,
      kind: seg.kind,
      startS,
      endS: tS,
      durationS,
      distanceM,
      startMassKg,
      endMassKg: massKg,
      avgPowerKw: durationS > 0 ? (segEnergyWh * 3.6) / durationS : 0,
      peakPowerKw: segPeakPowerKw,
      energyWh: segEnergyWh,
      fuelBurnedKg: segFuelKg,
      endSocPct,
      minVoltageV: segMinVoltage,
      peakMotorTempC: segPeakTemp,
      peakPackLossW: segPeakPackLoss,
      pass: segViolations.length === 0,
      violations: segViolations,
    });
  }

  return {
    energyStore: spec.energyStore,
    pass: allViolations.length === 0,
    closedLoop,
    totalTimeS: tS,
    totalDistanceM,
    totalEnergyWh,
    initialMassKg,
    finalMassKg: massKg,
    fuelBurnedKg: fuelBurnedTotalKg,
    capacityWh,
    initialFuelKg,
    minSocPct: minSocSeen,
    minVoltageV: minVoltageSeen,
    peakMotorTempC: peakTempSeen,
    peakPowerKw,
    peakPackLossW,
    limits: { minSocPct, minVoltageV, maxTempC },
    segments: segResults,
    samples,
    violations: allViolations,
  };
}

/** Build a sensible default 5-segment VTOL/aircraft mission spec bound to worksheet regions when available. */
export function buildDefaultMissionSpec(page: Page): MissionProfileSpec {
  const p = project(page);
  const findByPattern = (re: RegExp) => {
    for (const [id, st] of p.statements) {
      if (re.test(st.name)) return id;
    }
    return undefined;
  };
  const massId = findByPattern(/gross|mtow|m_total|total_mass|mass_total/i);
  const payloadId = findByPattern(/payload|m_pay/i);
  const capacityWhId = findByPattern(
    /e_pack|pack_energy|e_batt|battery_wh|energy_cap/i,
  );
  const hoverPowerId = findByPattern(/p_hover|hover_power|p_peak/i);
  const cruisePowerId = findByPattern(/p_cruise|cruise_power/i);
  const cruiseSpeedId = findByPattern(/v_cruise|cruise_speed/i);

  return {
    ...(page.problems?.[0] ? { problemId: page.problems[0].id } : {}),
    energyStore: "battery",
    ...(massId ? { massId } : {}),
    ...(payloadId ? { payloadId } : {}),
    ...(capacityWhId ? { capacityWhId } : {}),
    ...(hoverPowerId ? { hoverPowerId } : {}),
    ...(cruisePowerId ? { cruisePowerId } : {}),
    ...(cruiseSpeedId ? { cruiseSpeedId } : {}),
    nominalVoltageV: 400,
    internalResistanceOhm: 0.09,
    minVoltageV: 335,
    minSocPct: 15,
    ambientTempC: 25,
    maxTempC: 115,
    motorEta: 0.91,
    motorThermalMassJPerK: 26000,
    motorCoolingWPerK: 58,
    segments: [
      {
        id: "seg-takeoff",
        name: "Takeoff Hover",
        kind: "hover",
        durationS: 60,
      },
      {
        id: "seg-outbound",
        name: "Outbound Loaded",
        kind: "cruise",
        distanceM: 7408,
      },
      { id: "seg-drop", name: "Payload Drop", kind: "drop", durationS: 30 },
      {
        id: "seg-return",
        name: "Unloaded Return",
        kind: "return",
        distanceM: 1852,
      },
      {
        id: "seg-landing",
        name: "Landing Hover",
        kind: "hover",
        durationS: 50,
      },
    ],
  };
}
