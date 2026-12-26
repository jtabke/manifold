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

export type MissionMode = "aerospace" | "state-space";

export type StateVarSpec = {
  id: string;
  name: string;
  unit: string;
  initial?: number;
  initialId?: string;
  min?: number;
  minId?: string;
  max?: number;
  maxId?: string;
  color?: string;
};

export type StateCouplingSpec = {
  stateId: string;
  coeff?: number;
  coeffId?: string;
  power?: number;
};

export type PhaseRateSpec = {
  rate?: number;
  rateId?: string;
  rateScale?: number;
  decay?: number;
  decayId?: string;
  eq?: number;
  eqId?: string;
  stepDelta?: number;
  stepDeltaId?: string;
  couplings?: StateCouplingSpec[];
  clampMin?: number;
  clampMax?: number;
};

export type StatePhaseSpec = {
  id: string;
  name: string;
  durationS?: number;
  durationId?: string;
  rates: Record<string, PhaseRateSpec>;
};

export type MissionExportMetric = "min" | "max" | "end" | "delta";

export type MissionExportBinding = {
  regionId: string;
  stateId: string;
  metric?: MissionExportMetric;
};

export type MissionProfileSpec = {
  mode?: MissionMode;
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
  // Generic domain-agnostic state-space ODE simulator
  states?: StateVarSpec[];
  phases?: StatePhaseSpec[];
  // Optional feedback bindings exporting transient summary metrics back to worksheet regions
  exportBindings?: MissionExportBinding[];
};

export type StateVarSummary = {
  id: string;
  name: string;
  unit: string;
  color: string;
  initial: number;
  min: number;
  max: number;
  end: number;
  delta: number;
  minLimit?: number;
  maxLimit?: number;
  pass: boolean;
};

export type StatePhaseResult = {
  id: string;
  name: string;
  startS: number;
  endS: number;
  durationS: number;
  endValues: Record<string, number>;
  minValues: Record<string, number>;
  maxValues: Record<string, number>;
  pass: boolean;
  violations: MissionViolation[];
};

export type StateSpaceSample = {
  tS: number;
  phaseId: string;
  values: Record<string, number>;
};

export type MissionExportValue = {
  regionId: string;
  stateId: string;
  metric: MissionExportMetric;
  value: number;
  unit: string;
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
  kind: "soc" | "fuel" | "voltage" | "thermal" | "collapse" | "state";
  stateId?: string;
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
  mode: MissionMode;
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
  stateSpace?: {
    states: StateVarSummary[];
    phases: StatePhaseResult[];
    samples: StateSpaceSample[];
  };
  exportValues?: MissionExportValue[];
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
const VALID_MODES = new Set<MissionMode>(["aerospace", "state-space"]);
const VALID_EXPORT_METRICS = new Set<MissionExportMetric>([
  "min",
  "max",
  "end",
  "delta",
]);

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
const finiteNum = (v: unknown) => typeof v === "number" && Number.isFinite(v);

export function missionSpecReferences(spec: MissionProfileSpec): string[] {
  const refs: (string | undefined)[] = [
    spec.problemId,
    spec.massId,
    spec.payloadId,
    spec.capacityWhId,
    spec.fuelMassId,
    spec.hoverPowerId,
    spec.cruisePowerId,
    spec.cruiseSpeedId,
    ...(spec.segments ?? []).map((s) => s.powerId),
  ];
  for (const st of spec.states ?? []) {
    refs.push(st.initialId, st.minId, st.maxId);
  }
  for (const ph of spec.phases ?? []) {
    refs.push(ph.durationId);
    for (const r of Object.values(ph.rates ?? {})) {
      refs.push(r.rateId, r.decayId, r.eqId, r.stepDeltaId);
      for (const c of r.couplings ?? []) {
        refs.push(c.coeffId);
      }
    }
  }
  for (const ex of spec.exportBindings ?? []) {
    refs.push(ex.regionId);
  }
  return [...new Set(refs.filter((id): id is string => !!id))];
}

export function validateMissionSpec(
  page: Page,
  spec: MissionProfileSpec,
  structuralOnly = false,
) {
  checkFields(spec, [
    "mode",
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
    "states",
    "phases",
    "exportBindings",
  ]);
  const mode: MissionMode = spec.mode ?? "aerospace";
  if (!VALID_MODES.has(mode))
    throw Error("Choose aerospace or state-space for mission mode.");
  if (spec.energyStore !== undefined && !VALID_STORES.has(spec.energyStore))
    throw Error("Choose battery, fuel, or hybrid as the mission energy store.");
  if (mode === "aerospace" && !VALID_STORES.has(spec.energyStore))
    throw Error("Choose battery, fuel, or hybrid as the mission energy store.");

  const checkRegionId = (id: unknown, label: string) => {
    if (id === undefined) return;
    if (!validName(id))
      throw Error(`Use a valid region ID for mission ${label}.`);
    if (!structuralOnly && !page.regions.some((r) => r.id === id))
      throw Error(
        `Choose an existing worksheet region for mission ${label} (${id}).`,
      );
  };

  if (
    spec.problemId !== undefined &&
    (!validName(spec.problemId) ||
      (!structuralOnly && !page.problems?.some((p) => p.id === spec.problemId)))
  )
    throw Error("Choose an existing problem for this mission profile.");

  if (mode === "state-space") {
    if (
      !Array.isArray(spec.states) ||
      spec.states.length < 1 ||
      spec.states.length > 24
    )
      throw Error("State-space mission profiles need 1 to 24 states.");
    if (
      !Array.isArray(spec.phases) ||
      spec.phases.length < 1 ||
      spec.phases.length > 32
    )
      throw Error("State-space mission profiles need 1 to 32 phases.");

    const stateIds = new Set<string>();
    for (const st of spec.states) {
      checkFields(st, [
        "id",
        "name",
        "unit",
        "initial",
        "initialId",
        "min",
        "minId",
        "max",
        "maxId",
        "color",
      ]);
      if (!validName(st.id) || stateIds.has(st.id))
        throw Error("Use distinct state IDs in the state-space mission.");
      stateIds.add(st.id);
      if (!validName(st.name, 64)) throw Error(`Give state ${st.id} a name.`);
      if (typeof st.unit !== "string" || st.unit.length > 24)
        throw Error(`State ${st.name} unit must be a short string.`);
      if (st.initial !== undefined && !finiteNum(st.initial))
        throw Error(`State ${st.name} initial must be finite.`);
      if (st.min !== undefined && !finiteNum(st.min))
        throw Error(`State ${st.name} min must be finite.`);
      if (st.max !== undefined && !finiteNum(st.max))
        throw Error(`State ${st.name} max must be finite.`);
      if (st.min !== undefined && st.max !== undefined && st.min > st.max)
        throw Error(`State ${st.name} min cannot exceed max.`);
      checkRegionId(st.initialId, `${st.id}.initialId`);
      checkRegionId(st.minId, `${st.id}.minId`);
      checkRegionId(st.maxId, `${st.id}.maxId`);
    }

    const phaseIds = new Set<string>();
    for (const ph of spec.phases) {
      checkFields(ph, ["id", "name", "durationS", "durationId", "rates"]);
      if (!validName(ph.id) || phaseIds.has(ph.id))
        throw Error("Use distinct phase IDs in the state-space mission.");
      phaseIds.add(ph.id);
      if (!validName(ph.name, 80)) throw Error(`Give phase ${ph.id} a name.`);
      if (ph.durationS !== undefined && !nonNegativeFinite(ph.durationS))
        throw Error(`Phase ${ph.name} durationS must be non-negative.`);
      checkRegionId(ph.durationId, `${ph.id}.durationId`);
      if (!ph.rates || typeof ph.rates !== "object" || Array.isArray(ph.rates))
        throw Error(`Phase ${ph.name} requires a rates object.`);
      for (const [sid, r] of Object.entries(ph.rates)) {
        if (!stateIds.has(sid))
          throw Error(`Phase ${ph.name} references unknown state ${sid}.`);
        checkFields(r, [
          "rate",
          "rateId",
          "rateScale",
          "decay",
          "decayId",
          "eq",
          "eqId",
          "stepDelta",
          "stepDeltaId",
          "couplings",
          "clampMin",
          "clampMax",
        ]);
        if (r.rate !== undefined && !finiteNum(r.rate))
          throw Error(`Phase ${ph.name} ${sid}.rate must be finite.`);
        if (r.rateScale !== undefined && !finiteNum(r.rateScale))
          throw Error(`Phase ${ph.name} ${sid}.rateScale must be finite.`);
        if (r.decay !== undefined && !nonNegativeFinite(r.decay))
          throw Error(`Phase ${ph.name} ${sid}.decay must be non-negative.`);
        if (r.eq !== undefined && !finiteNum(r.eq))
          throw Error(`Phase ${ph.name} ${sid}.eq must be finite.`);
        if (r.stepDelta !== undefined && !finiteNum(r.stepDelta))
          throw Error(`Phase ${ph.name} ${sid}.stepDelta must be finite.`);
        if (r.clampMin !== undefined && !finiteNum(r.clampMin))
          throw Error(`Phase ${ph.name} ${sid}.clampMin must be finite.`);
        if (r.clampMax !== undefined && !finiteNum(r.clampMax))
          throw Error(`Phase ${ph.name} ${sid}.clampMax must be finite.`);
        if (
          r.clampMin !== undefined &&
          r.clampMax !== undefined &&
          r.clampMin > r.clampMax
        )
          throw Error(
            `Phase ${ph.name} ${sid}.clampMin cannot exceed clampMax.`,
          );
        if (r.couplings !== undefined) {
          if (!Array.isArray(r.couplings) || r.couplings.length > 48)
            throw Error(
              `Phase ${ph.name} ${sid}.couplings supports up to 48 terms.`,
            );
          for (const cp of r.couplings) {
            checkFields(cp, ["stateId", "coeff", "coeffId", "power"]);
            if (!validName(cp.stateId) || !stateIds.has(cp.stateId))
              throw Error(
                `Phase ${ph.name} ${sid}.couplings references unknown state ${String(cp.stateId)}.`,
              );
            if (cp.coeff !== undefined && !finiteNum(cp.coeff))
              throw Error(
                `Phase ${ph.name} ${sid}.couplings.${cp.stateId}.coeff must be finite.`,
              );
            if (
              cp.power !== undefined &&
              (!finiteNum(cp.power) || Math.abs(cp.power) > 20)
            )
              throw Error(
                `Phase ${ph.name} ${sid}.couplings.${cp.stateId}.power must be finite within [-20, 20].`,
              );
            checkRegionId(
              cp.coeffId,
              `${ph.id}.${sid}.couplings.${cp.stateId}.coeffId`,
            );
          }
        }
        checkRegionId(r.rateId, `${ph.id}.${sid}.rateId`);
        checkRegionId(r.decayId, `${ph.id}.${sid}.decayId`);
        checkRegionId(r.eqId, `${ph.id}.${sid}.eqId`);
        checkRegionId(r.stepDeltaId, `${ph.id}.${sid}.stepDeltaId`);
      }
    }
  } else {
    if (
      !Array.isArray(spec.segments) ||
      spec.segments.length < 1 ||
      spec.segments.length > 16
    )
      throw Error("Mission profiles need 1 to 16 sequential segments.");

    for (const [k, id] of Object.entries({
      massId: spec.massId,
      payloadId: spec.payloadId,
      capacityWhId: spec.capacityWhId,
      fuelMassId: spec.fuelMassId,
      hoverPowerId: spec.hoverPowerId,
      cruisePowerId: spec.cruisePowerId,
      cruiseSpeedId: spec.cruiseSpeedId,
    })) {
      checkRegionId(id, k);
    }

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
    if (spec.ambientTempC !== undefined && !finiteNum(spec.ambientTempC))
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
      checkRegionId(seg.powerId, `${seg.id}.powerId`);
    }
  }

  if (spec.exportBindings !== undefined) {
    if (!Array.isArray(spec.exportBindings) || spec.exportBindings.length > 24)
      throw Error("Mission exportBindings supports up to 24 bindings.");
    for (const ex of spec.exportBindings) {
      checkFields(ex, ["regionId", "stateId", "metric"]);
      checkRegionId(ex.regionId, "exportBindings.regionId");
      if (!validName(ex.stateId))
        throw Error("Provide a valid stateId in exportBindings.");
      if (ex.metric !== undefined && !VALID_EXPORT_METRICS.has(ex.metric))
        throw Error(`Unsupported exportBindings metric: ${ex.metric}`);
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
    ...missionSpecReferences(spec),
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

  const readRaw = (
    id: string | undefined,
    fallback: number,
    unit?: string,
  ): number => {
    if (!id) return fallback;
    const st = p.statements.get(id);
    const q = st ? values.get(st.name) : undefined;
    if (!q || !Number.isFinite(q.value)) return fallback;
    if (q.absolute) {
      const trimmed = unit?.trim() ?? "";
      if (/^(?:k|kelvin)$/i.test(trimmed)) return q.value;
      if (/^(?:°?f|degf)$/i.test(trimmed)) {
        return ((q.value - 273.15) * 9) / 5 + 32;
      }
      return q.value - 273.15;
    }
    return q.value;
  };

  const mode: MissionMode = spec.mode ?? "aerospace";
  if (mode === "state-space") {
    const stateDefs = spec.states ?? [];
    const phaseDefs = spec.phases ?? [];
    const palette = [
      "#f59e0b",
      "#10b981",
      "#38bdf8",
      "#a78bfa",
      "#fb7185",
      "#2dd4bf",
    ];
    const cur: Record<string, number> = {};
    const init: Record<string, number> = {};
    const mins: Record<string, number> = {};
    const maxs: Record<string, number> = {};
    const minLim: Record<string, number | undefined> = {};
    const maxLim: Record<string, number | undefined> = {};
    const colors: Record<string, string> = {};

    for (let i = 0; i < stateDefs.length; i++) {
      const s = stateDefs[i];
      const v0 = readRaw(s.initialId, s.initial ?? 0, s.unit);
      cur[s.id] = v0;
      init[s.id] = v0;
      mins[s.id] = v0;
      maxs[s.id] = v0;
      minLim[s.id] =
        s.minId !== undefined
          ? readRaw(s.minId, s.min ?? -Infinity, s.unit)
          : s.min;
      maxLim[s.id] =
        s.maxId !== undefined
          ? readRaw(s.maxId, s.max ?? Infinity, s.unit)
          : s.max;
      colors[s.id] = s.color ?? palette[i % palette.length];
    }

    let tS = 0;
    const ssSamples: StateSpaceSample[] = [];
    const phaseResults: StatePhaseResult[] = [];
    const allViolations: MissionViolation[] = [];

    if (phaseDefs.length) {
      ssSamples.push({ tS: 0, phaseId: phaseDefs[0].id, values: { ...cur } });
    }

    for (const ph of phaseDefs) {
      const startS = tS;
      const durationS = Math.max(0, readRaw(ph.durationId, ph.durationS ?? 60));

      // Apply discrete phase-start impulses (e.g., payload drop, stage sep, step charge)
      const nStates = stateDefs.length;
      const idxById = new Map<string, number>();
      for (let i = 0; i < nStates; i++) idxById.set(stateDefs[i].id, i);

      const dynRate = new Float64Array(nStates);
      const dynDecay = new Float64Array(nStates);
      const dynEq = new Float64Array(nStates);
      const dynClampMin = new Float64Array(nStates);
      const dynClampMax = new Float64Array(nStates);
      const dynCouplings: { srcIdx: number; coeff: number; power: number }[][] =
        Array.from({ length: nStates }, () => []);

      for (let i = 0; i < nStates; i++) {
        const s = stateDefs[i];
        const r = ph.rates[s.id];
        const loC = r?.clampMin !== undefined ? r.clampMin : -Infinity;
        const hiC = r?.clampMax !== undefined ? r.clampMax : Infinity;
        dynClampMin[i] = loC;
        dynClampMax[i] = hiC;
        if (r) {
          const delta = readRaw(r.stepDeltaId, r.stepDelta ?? 0);
          if (delta !== 0) {
            cur[s.id] = Math.max(loC, Math.min(hiC, cur[s.id] + delta));
            mins[s.id] = Math.min(mins[s.id], cur[s.id]);
            maxs[s.id] = Math.max(maxs[s.id], cur[s.id]);
          }
          const baseRate = readRaw(r.rateId, r.rate ?? 0);
          const scale = r.rateScale ?? 1;
          dynRate[i] = baseRate * scale;
          dynDecay[i] = Math.max(0, readRaw(r.decayId, r.decay ?? 0));
          dynEq[i] = readRaw(r.eqId, r.eq ?? init[s.id], s.unit);
          for (const cp of r.couplings ?? []) {
            const srcIdx = idxById.get(cp.stateId);
            if (srcIdx === undefined) continue;
            const coeff = readRaw(cp.coeffId, cp.coeff ?? 1);
            const power = cp.power ?? 1;
            if (coeff !== 0) {
              dynCouplings[i].push({ srcIdx, coeff, power });
            }
          }
        } else {
          dynRate[i] = 0;
          dynDecay[i] = 0;
          dynEq[i] = init[s.id];
        }
        // Honor clamps on phase entry if configured
        if (cur[s.id] < loC || cur[s.id] > hiC) {
          cur[s.id] = Math.max(loC, Math.min(hiC, cur[s.id]));
          mins[s.id] = Math.min(mins[s.id], cur[s.id]);
          maxs[s.id] = Math.max(maxs[s.id], cur[s.id]);
        }
      }

      const phMin: Record<string, number> = { ...cur };
      const phMax: Record<string, number> = { ...cur };

      const y = new Float64Array(nStates);
      for (let i = 0; i < nStates; i++) y[i] = cur[stateDefs[i].id];

      const k1 = new Float64Array(nStates);
      const k2 = new Float64Array(nStates);
      const k3 = new Float64Array(nStates);
      const k4 = new Float64Array(nStates);
      const yTmp = new Float64Array(nStates);
      const yFull = new Float64Array(nStates);
      const yMid = new Float64Array(nStates);
      const yHalf = new Float64Array(nStates);
      const yNext = new Float64Array(nStates);

      const clampState = (arr: Float64Array): boolean => {
        let hit = false;
        for (let i = 0; i < nStates; i++) {
          let v = arr[i];
          if (v < dynClampMin[i]) {
            v = dynClampMin[i];
            hit = true;
          } else if (v > dynClampMax[i]) {
            v = dynClampMax[i];
            hit = true;
          }
          arr[i] = v;
        }
        return hit;
      };

      const evalDeriv = (state: Float64Array, out: Float64Array) => {
        for (let i = 0; i < nStates; i++) {
          let d = dynRate[i] - dynDecay[i] * (state[i] - dynEq[i]);
          const cList = dynCouplings[i];
          for (let c = 0; c < cList.length; c++) {
            const cp = cList[c];
            const xk = state[cp.srcIdx];
            let term: number;
            if (cp.power === 1) {
              term = xk;
            } else if (cp.power === 2) {
              term = xk * xk;
            } else if (cp.power === 0) {
              term = 1;
            } else if (xk === 0) {
              term = 0;
            } else if (Number.isInteger(cp.power)) {
              term = Math.pow(xk, cp.power);
            } else {
              term = Math.sign(xk) * Math.pow(Math.abs(xk), cp.power);
            }
            d += cp.coeff * term;
          }
          if (state[i] <= dynClampMin[i] && d < 0) d = 0;
          else if (state[i] >= dynClampMax[i] && d > 0) d = 0;
          out[i] = d;
        }
      };

      // Classical 4th-order Runge-Kutta step for coupled nonlinear state-space ODEs
      const rk4Step = (
        src: Float64Array,
        h: number,
        dst: Float64Array,
      ): boolean => {
        evalDeriv(src, k1);
        for (let i = 0; i < nStates; i++) yTmp[i] = src[i] + 0.5 * h * k1[i];
        let clamped = clampState(yTmp);
        evalDeriv(yTmp, k2);
        for (let i = 0; i < nStates; i++) yTmp[i] = src[i] + 0.5 * h * k2[i];
        clamped = clampState(yTmp) || clamped;
        evalDeriv(yTmp, k3);
        for (let i = 0; i < nStates; i++) yTmp[i] = src[i] + h * k3[i];
        clamped = clampState(yTmp) || clamped;
        evalDeriv(yTmp, k4);
        const h6 = h / 6;
        for (let i = 0; i < nStates; i++) {
          dst[i] = src[i] + h6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
        }
        return clampState(dst) || clamped;
      };

      const recordExtremes = (arr: Float64Array) => {
        for (let i = 0; i < nStates; i++) {
          const sid = stateDefs[i].id;
          const v = arr[i];
          if (v < phMin[sid]) phMin[sid] = v;
          if (v > phMax[sid]) phMax[sid] = v;
          if (v < mins[sid]) mins[sid] = v;
          if (v > maxs[sid]) maxs[sid] = v;
        }
      };

      if (durationS <= 0) {
        ssSamples.push({ tS, phaseId: ph.id, values: { ...cur } });
      } else {
        // Estimate stiffness / spectral radius from decay + coupling Jacobian Gershgorin bound
        let maxRateEst = 0;
        for (let i = 0; i < nStates; i++) {
          let rowSum = dynDecay[i];
          for (const cp of dynCouplings[i]) {
            const mag = Math.max(1, Math.abs(y[cp.srcIdx]));
            const derivEst =
              cp.power === 1
                ? 1
                : Math.abs(cp.power) * Math.pow(mag, Math.max(0, cp.power - 1));
            rowSum += Math.abs(cp.coeff) * Math.min(1e6, derivEst);
          }
          if (rowSum > maxRateEst) maxRateEst = rowSum;
        }

        const minSubSteps = 12;
        const maxSubSteps = 400;
        const initSteps = Math.min(
          maxSubSteps,
          Math.max(minSubSteps, Math.ceil(durationS * maxRateEst * 4)),
        );
        const maxDt = durationS / minSubSteps;
        const minDt = durationS / maxSubSteps;
        let dt = durationS / initSteps;
        let elapsed = 0;
        let acceptedSteps = 0;

        while (elapsed < durationS - 1e-12 && acceptedSteps < maxSubSteps) {
          const rem = durationS - elapsed;
          const stepsLeft = maxSubSteps - acceptedSteps;
          const floorH = rem / stepsLeft;
          let h = stepsLeft <= 1 ? rem : Math.min(rem, Math.max(dt, floorH));

          let accepted = false;
          for (let attempt = 0; attempt < 8; attempt++) {
            const cFull = rk4Step(y, h, yFull);
            const cHalf1 = rk4Step(y, 0.5 * h, yMid);
            const cHalf2 = rk4Step(yMid, 0.5 * h, yHalf);
            const anyClamped = cFull || cHalf1 || cHalf2;

            let errNorm = 0;
            for (let i = 0; i < nStates; i++) {
              const scale =
                1e-7 + 1e-6 * Math.max(Math.abs(y[i]), Math.abs(yHalf[i]));
              const e = Math.abs(yHalf[i] - yFull[i]) / scale;
              if (e > errNorm) errNorm = e;
            }

            if (
              !Number.isFinite(errNorm) ||
              (errNorm > 1.0 &&
                stepsLeft > 1 &&
                h > Math.max(minDt, floorH) * 1.01 &&
                attempt < 7)
            ) {
              const shrink = Number.isFinite(errNorm)
                ? Math.max(0.25, 0.9 * Math.pow(errNorm, -0.2))
                : 0.25;
              h = Math.max(minDt, floorH, h * shrink);
              continue;
            }

            // Accept step; use 5th-order Richardson extrapolation when smooth and unclamped
            for (let i = 0; i < nStates; i++) {
              const v = anyClamped
                ? yHalf[i]
                : yHalf[i] + (yHalf[i] - yFull[i]) / 15;
              yNext[i] = Number.isFinite(v)
                ? v
                : Number.isFinite(yHalf[i])
                  ? yHalf[i]
                  : y[i];
            }
            clampState(yNext);
            recordExtremes(yMid);
            recordExtremes(yNext);

            for (let i = 0; i < nStates; i++) {
              y[i] = yNext[i];
              cur[stateDefs[i].id] = yNext[i];
            }
            elapsed += h;
            tS = startS + elapsed;
            acceptedSteps++;
            ssSamples.push({ tS, phaseId: ph.id, values: { ...cur } });

            if (errNorm < 0.05) {
              dt = Math.min(maxDt, h * 1.5);
            } else if (errNorm > 0.5) {
              dt = Math.max(minDt, h * 0.85);
            } else {
              dt = h;
            }
            accepted = true;
            break;
          }

          if (!accepted) {
            // Safeguard: force acceptance with two half-steps
            rk4Step(y, 0.5 * h, yMid);
            rk4Step(yMid, 0.5 * h, yHalf);
            recordExtremes(yMid);
            recordExtremes(yHalf);
            for (let i = 0; i < nStates; i++) {
              const nextVal = Number.isFinite(yHalf[i]) ? yHalf[i] : y[i];
              y[i] = nextVal;
              cur[stateDefs[i].id] = nextVal;
            }
            elapsed += h;
            tS = startS + elapsed;
            acceptedSteps++;
            ssSamples.push({ tS, phaseId: ph.id, values: { ...cur } });
          }
        }
        tS = startS + durationS;
      }

      const phViolations: MissionViolation[] = [];
      for (const s of stateDefs) {
        const lo = minLim[s.id];
        const hi = maxLim[s.id];
        if (
          lo !== undefined &&
          Number.isFinite(lo) &&
          phMin[s.id] < lo - 1e-9
        ) {
          phViolations.push({
            segmentId: ph.id,
            segmentName: ph.name,
            kind: "state",
            stateId: s.id,
            message: `${s.name} dropped to ${phMin[s.id].toFixed(1)} ${s.unit} (< ${lo} ${s.unit}) in ${ph.name}`,
            value: phMin[s.id],
            limit: lo,
          });
        }
        if (
          hi !== undefined &&
          Number.isFinite(hi) &&
          phMax[s.id] > hi + 1e-9
        ) {
          phViolations.push({
            segmentId: ph.id,
            segmentName: ph.name,
            kind: "state",
            stateId: s.id,
            message: `${s.name} reached ${phMax[s.id].toFixed(1)} ${s.unit} (> ${hi} ${s.unit}) in ${ph.name}`,
            value: phMax[s.id],
            limit: hi,
          });
        }
      }
      allViolations.push(...phViolations);
      phaseResults.push({
        id: ph.id,
        name: ph.name,
        startS,
        endS: tS,
        durationS,
        endValues: { ...cur },
        minValues: phMin,
        maxValues: phMax,
        pass: phViolations.length === 0,
        violations: phViolations,
      });
    }

    const stateSummaries: StateVarSummary[] = stateDefs.map((s) => {
      const lo = minLim[s.id];
      const hi = maxLim[s.id];
      const okLo =
        lo === undefined || !Number.isFinite(lo) || mins[s.id] >= lo - 1e-9;
      const okHi =
        hi === undefined || !Number.isFinite(hi) || maxs[s.id] <= hi + 1e-9;
      return {
        id: s.id,
        name: s.name,
        unit: s.unit,
        color: colors[s.id],
        initial: init[s.id],
        min: mins[s.id],
        max: maxs[s.id],
        end: cur[s.id],
        delta: cur[s.id] - init[s.id],
        ...(lo !== undefined && Number.isFinite(lo) ? { minLimit: lo } : {}),
        ...(hi !== undefined && Number.isFinite(hi) ? { maxLimit: hi } : {}),
        pass: okLo && okHi,
      };
    });

    const summaryById = new Map(stateSummaries.map((s) => [s.id, s]));
    const exportValues: MissionExportValue[] = [];
    for (const ex of spec.exportBindings ?? []) {
      const st = summaryById.get(ex.stateId);
      if (!st) continue;
      const metric: MissionExportMetric = ex.metric ?? "max";
      const val =
        metric === "min"
          ? st.min
          : metric === "end"
            ? st.end
            : metric === "delta"
              ? st.delta
              : st.max;
      exportValues.push({
        regionId: ex.regionId,
        stateId: ex.stateId,
        metric,
        value: val,
        unit: st.unit,
      });
    }

    return {
      mode: "state-space",
      energyStore: spec.energyStore ?? "battery",
      pass: allViolations.length === 0,
      closedLoop,
      totalTimeS: tS,
      totalDistanceM: 0,
      totalEnergyWh: 0,
      initialMassKg: 0,
      finalMassKg: 0,
      fuelBurnedKg: 0,
      capacityWh: 0,
      initialFuelKg: 0,
      minSocPct: 100,
      minVoltageV: 0,
      peakMotorTempC: 0,
      peakPowerKw: 0,
      peakPackLossW: 0,
      limits: { minSocPct: 0, minVoltageV: 0, maxTempC: 0 },
      segments: [],
      samples: [],
      violations: allViolations,
      stateSpace: {
        states: stateSummaries,
        phases: phaseResults,
        samples: ssSamples,
      },
      ...(exportValues.length ? { exportValues } : {}),
    };
  }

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
  let minSocSeen = 100;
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

  const exportValues: MissionExportValue[] = [];
  for (const ex of spec.exportBindings ?? []) {
    const metric: MissionExportMetric = ex.metric ?? "max";
    let value: number | undefined;
    let unit = "";
    if (ex.stateId === "peakTempC" || ex.stateId === "temp") {
      value = peakTempSeen;
      unit = "°C";
    } else if (ex.stateId === "minSocPct" || ex.stateId === "soc") {
      value = minSocSeen;
      unit = "%";
    } else if (ex.stateId === "minVoltageV" || ex.stateId === "voltage") {
      value = minVoltageSeen;
      unit = "V";
    } else if (ex.stateId === "totalEnergyWh" || ex.stateId === "energy") {
      value = totalEnergyWh;
      unit = "Wh";
    } else if (ex.stateId === "finalMassKg" || ex.stateId === "mass") {
      value = massKg;
      unit = "kg";
    }
    if (value !== undefined) {
      exportValues.push({
        regionId: ex.regionId,
        stateId: ex.stateId,
        metric,
        value,
        unit,
      });
    }
  }

  return {
    mode: "aerospace",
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
    ...(exportValues.length ? { exportValues } : {}),
  };
}

/** Build a sensible default mission/duty-cycle spec bound to worksheet regions when available.
 * Uses aerospace VTOL segments on aircraft worksheets and generic state-space ODE phases elsewhere. */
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

  if (hoverPowerId || cruisePowerId || massId || payloadId) {
    return {
      mode: "aerospace",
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

  // Generic domain-agnostic multi-phase state-space duty cycle (thermal + charge)
  const ambId = findByPattern(/t_amb|temp_amb|ambient/i);
  const heatRateId = findByPattern(/p_loss|q_heat|heat_rate|p_diss/i);
  return {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states: [
      {
        id: "temp",
        name: "Junction Temp",
        unit: "°C",
        ...(ambId ? { initialId: ambId } : { initial: 25 }),
        max: 105,
        color: "#f59e0b",
      },
      {
        id: "soc",
        name: "State of Charge",
        unit: "%",
        initial: 100,
        min: 20,
        color: "#10b981",
      },
    ],
    phases: [
      {
        id: "ph-burst",
        name: "Peak Burst",
        durationS: 120,
        rates: {
          temp: {
            ...(heatRateId
              ? { rateId: heatRateId, rateScale: 0.008 }
              : { rate: 0.95 }),
            decay: 0.012,
            ...(ambId ? { eqId: ambId } : { eq: 25 }),
          },
          soc: { rate: -0.25 },
        },
      },
      {
        id: "ph-steady",
        name: "Nominal Load",
        durationS: 300,
        rates: {
          temp: {
            ...(heatRateId
              ? { rateId: heatRateId, rateScale: 0.004 }
              : { rate: 0.42 }),
            decay: 0.014,
            ...(ambId ? { eqId: ambId } : { eq: 25 }),
          },
          soc: { rate: -0.1 },
        },
      },
      {
        id: "ph-cool",
        name: "Cooldown / Idle",
        durationS: 180,
        rates: {
          temp: {
            rate: 0.05,
            decay: 0.018,
            ...(ambId ? { eqId: ambId } : { eq: 25 }),
          },
          soc: { rate: -0.01 },
        },
      },
    ],
  };
}
