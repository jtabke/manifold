/** Typed Physical Conservation Network (Bond-Graph) Compiler & MNA Solver.
 *
 * Unifies thermal, electrical, mechanical, rotational, and fluid domains under
 * conjugate effort/flow conservation ports with automatic Kirchhoff equation
 * synthesis, spatial-proximity thermal auto-coupling, derived solid-body mass/
 * inertia/thermal-capacitance properties, and live Manifold NestedModel
 * materialization.
 */
import { same, type Dimension, type Quantity } from "../notebook/math.ts";
import { scientificQuantity } from "../notebook/scientific.ts";
import {
  evaluateNonlinearLaw,
  integrateMnaTransient,
  solveMnaState,
  type CompiledMnaSystem,
  type MnaAuxStamp,
  type MnaCapacitor,
  type MnaFlowSource,
  type MnaLinearResistor,
  type MnaNonlinearResistor,
  type NonlinearLawEvaluated,
} from "./conservationNonlinear.ts";
import type { Page, Point, RegionSession } from "./document.ts";
import {
  defaultFoldedOutputs,
  modelBoundary,
  type NestedModel,
} from "./models.ts";
import { responseQuantity } from "./responsePlot.ts";
import { project, worksheetProjection } from "./worksheetProjection.ts";

/** Physical domain registry mapping each conservation domain to its effort/flow variables and SI units. */
export const PHYSICAL_DOMAINS = {
  thermal: {
    effort: "T",
    effortUnit: "K",
    flow: "Q_dot",
    flowUnit: "W",
    powerUnit: "W",
  },
  electrical: {
    effort: "V",
    effortUnit: "V",
    flow: "I",
    flowUnit: "A",
    powerUnit: "W",
  },
  mechanical: {
    effort: "v",
    effortUnit: "m/s",
    flow: "F",
    flowUnit: "N",
    powerUnit: "W",
  },
  rotational: {
    effort: "omega",
    effortUnit: "rad/s",
    flow: "tau",
    flowUnit: "Nm",
    powerUnit: "W",
  },
  fluid: {
    effort: "P",
    effortUnit: "Pa",
    flow: "m_dot",
    flowUnit: "kg/s",
    powerUnit: "W",
  },
} as const;

export type PhysicalDomain = keyof typeof PHYSICAL_DOMAINS;

export type ConservationPortSpec = {
  id: string;
  domain: PhysicalDomain;
  label?: string;
};

/** Axis-aligned 2D/3D physical body geometry (min-corner `(x, y, z)` and extents in meters)
 * with optional material properties for automatic mass, inertia, and thermal capacitance derivation. */
export type PhysicalBodySpec = {
  x: number;
  y: number;
  z?: number;
  width: number;
  height: number;
  depth?: number;
  densityKgM3?: number;
  specificHeatJKgK?: number;
  thermalConductivityWMK?: number;
};

type ConservationComponentBase = {
  id: string;
  label?: string;
  ports: readonly ConservationPortSpec[];
  body?: PhysicalBodySpec;
};

export type EffortSourceComponentSpec = ConservationComponentBase & {
  kind: "effort-source";
  /** Fixed effort e_a - e_b (2-port) or e_a (1-port) in domain effortUnit. */
  value?: number;
  /** Optional worksheet region ID binding for dynamic effort value. */
  valueId?: string;
};

export type FlowSourceComponentSpec = ConservationComponentBase & {
  kind: "flow-source";
  /** Injected flow leaving port 0 (and returning into port 1 if 2-port) in domain flowUnit. */
  value?: number;
  /** Optional worksheet region ID binding for dynamic flow value. */
  valueId?: string;
};

export type ResistorComponentSpec = ConservationComponentBase & {
  kind: "resistor";
  /** Positive linear resistance R > 0 in effortUnit / flowUnit (`e_a - e_b = R * f`). */
  resistance?: number;
  /** Optional worksheet region ID binding for dynamic resistance. */
  resistanceId?: string;
};

export type CapacitorComponentSpec = ConservationComponentBase & {
  kind: "capacitor";
  /** Effort storage capacitance C > 0 (J/K, F, m^3/Pa, m/N). Optional if thermal `body` supplies density & specificHeat. */
  capacitance?: number;
  /** Optional worksheet region ID binding for dynamic capacitance. */
  capacitanceId?: string;
  /** Optional initial effort difference across ports at t = 0. */
  initialDeltaEffort?: number;
};

export type InductorComponentSpec = ConservationComponentBase & {
  kind: "inductor";
  /** Flow storage inductance L > 0 (H, kg, Pa*s^2/m^3). */
  inductance?: number;
  /** Optional worksheet region ID binding for dynamic inductance. */
  inductanceId?: string;
  /** Optional initial flow entering port 0 at t = 0. */
  initialFlow?: number;
};

export type NonlinearLawSpec =
  | {
      type: "power-law";
      /** f = coeff * sign(dE) * |dE|^exponent (e.g. turbulent orifice exponent=0.5, natural convection exponent=1.25). */
      coeff?: number;
      coeffId?: string;
      exponent: number;
    }
  | {
      type: "radiation";
      /** Q_dot = emissivity * sigma * areaM2 * (T_a_K^4 - T_b_K^4). */
      emissivity: number;
      areaM2?: number;
      areaM2Id?: string;
    }
  | {
      type: "diode";
      /** I = iSat * (exp(dV / (n * vThermal)) - 1). */
      iSat: number;
      ideality?: number;
      vThermal?: number;
    }
  | {
      type: "temp-resistor";
      /** R(e_avg) = r0 * max(0.05, 1 + alpha * (e_avg - refEffort)). */
      r0?: number;
      r0Id?: string;
      alpha: number;
      refEffort?: number;
    };

export type NonlinearResistorComponentSpec = ConservationComponentBase & {
  kind: "nonlinear-resistor";
  law: NonlinearLawSpec;
};

export type TransformerComponentSpec = ConservationComponentBase & {
  kind: "transformer";
  /** Power-conserving transducer ratio (`e_2 = ratio * e_1`, `f_1 = ratio * f_2`, `ratio != 0`). */
  ratio?: number;
  /** Optional worksheet region ID binding for dynamic ratio. */
  ratioId?: string;
};

export type GroundComponentSpec = ConservationComponentBase & {
  kind: "ground";
  /** Reference datum effort in domain effortUnit (defaults to 0). */
  referenceValue?: number;
  /** Optional worksheet region ID binding for dynamic ground datum (e.g. ambient temperature). */
  referenceValueId?: string;
};

export type ConservationComponentSpec =
  | EffortSourceComponentSpec
  | FlowSourceComponentSpec
  | ResistorComponentSpec
  | CapacitorComponentSpec
  | InductorComponentSpec
  | NonlinearResistorComponentSpec
  | TransformerComponentSpec
  | GroundComponentSpec;

/** Connection between two typed ports formatted as `"compId.portId"`. */
export type ConservationConnection = {
  from: string;
  to: string;
};

export type AutoSpatialCouplingSpec = {
  enabled: boolean;
  /** Maximum surface-to-surface gap [m] for proximity thermal coupling (default 0.05 m). */
  maxCouplingDistanceM?: number;
  /** Intervening air thermal conductivity [W/(m*K)] (default 0.026 W/(m*K)). */
  airConductivityWMK?: number;
  /** Minimum allowable physical clearance [m] for clearance gates (default 0.002 m). */
  minClearanceM?: number;
};

export type ConservationPhaseSpec = {
  id: string;
  name: string;
  durationS: number;
  /** Optional per-source scale multipliers keyed by component ID during this phase. */
  sourceScale?: Record<string, number>;
};

export type ConservationLimitSpec = {
  id: string;
  label: string;
  /** Component port reference `"compId.portId"` monitored by this limit. */
  portRef: string;
  /** Monitor junction effort (default) or port flow. */
  measure?: "effort" | "flow";
  min?: number;
  max?: number;
  /** Enforce on steady-state, transient, or both (default "both"). */
  scope?: "both" | "steady-state" | "transient";
};

export type ConservationTransientSpec = {
  phases: readonly ConservationPhaseSpec[];
  /** Starting condition before phase 0: "reference" (ambient/ground datum, default) or "steady-state". */
  initialMode?: "reference" | "steady-state";
  /** Optional explicit initial efforts keyed by portRef `"compId.portId"`. */
  initialEffortByPort?: Record<string, number>;
  /** Implicit steps per phase (default 40, clamped 4..200). */
  stepsPerPhase?: number;
};

export type ConservationNetworkSpec = {
  id: string;
  name: string;
  /** Temperature effort unit for thermal ports: "K" (default) or "C" (°C). */
  temperatureUnit?: "K" | "C";
  components: readonly ConservationComponentSpec[];
  connections: readonly ConservationConnection[];
  autoSpatialCoupling?: AutoSpatialCouplingSpec;
  transient?: ConservationTransientSpec;
  limits?: readonly ConservationLimitSpec[];
};

export type DerivedPhysicalBody = {
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
  center: { x: number; y: number; z: number };
  volumeM3: number;
  surfaceAreaM2: number;
  massKg?: number;
  thermalCapJK?: number;
  Ixx?: number;
  Iyy?: number;
  Izz?: number;
  quantities: {
    volume: Quantity;
    mass?: Quantity;
    thermalCap?: Quantity;
    Ixx?: Quantity;
    Iyy?: Quantity;
    Izz?: Quantity;
  };
};

export type SolvedJunctionNode = {
  id: string;
  domain: PhysicalDomain;
  effortSymbol: string;
  effortUnit: string;
  effort: number;
  quantity: Quantity;
  ports: string[];
  grounded: boolean;
  flowResidual: number;
};

export type SolvedPort = {
  ref: string;
  componentId: string;
  portId: string;
  domain: PhysicalDomain;
  nodeId: string;
  effort: number;
  effortUnit: string;
  effortQuantity: Quantity;
  /** Passive sign convention: flow entering the component at this port. */
  flow: number;
  flowUnit: string;
  flowQuantity: Quantity;
};

export type SolvedComponent = {
  id: string;
  label: string;
  kind: ConservationComponentSpec["kind"];
  domains: PhysicalDomain[];
  /** Net power absorbed under passive sign convention (>0 dissipated/sunk, <0 supplied). */
  powerW: number;
  /** Power supplied (positive when acting as a source, 0 otherwise). */
  powerSuppliedW: number;
  /** Power dissipated or sunk (positive when absorbing/dissipating, 0 otherwise). */
  powerDissipatedW: number;
  /** Through-power transferred across a 2-port resistor or multi-domain transformer. */
  powerTransferredW: number;
  ports: Record<string, SolvedPort>;
  body?: DerivedPhysicalBody;
};

export type SpatialClearanceResult = {
  fromComponentId: string;
  toComponentId: string;
  gapM: number;
  minClearanceM: number;
  marginM: number;
  pass: boolean;
  facingAreaM2: number;
  coupled: boolean;
  thermalResistanceKW?: number;
  heatFlowW?: number;
};

export type SpatialThermalCoupling = {
  id: string;
  fromComponentId: string;
  toComponentId: string;
  fromPortRef: string;
  toPortRef: string;
  fromNodeId: string;
  toNodeId: string;
  gapM: number;
  effectiveGapM: number;
  facingAreaM2: number;
  airConductivityWMK: number;
  resistanceKW: number;
  /** Heat flow [W] from `fromComponentId` to `toComponentId`. */
  heatFlowW: number;
};

export type ConservationValidationSummary = {
  ok: true;
  componentCount: number;
  portCount: number;
  connectionCount: number;
  domains: PhysicalDomain[];
};

export type ConservationTransientNodeSummary = {
  id: string;
  domain: PhysicalDomain;
  effortUnit: string;
  ports: string[];
  min: number;
  max: number;
  end: number;
  values: number[];
};

export type ConservationTransientSolution = {
  times: number[];
  nodes: ConservationTransientNodeSummary[];
  /** Quick lookup from `"compId.portId"` to its transient node summary. */
  portNodes: Record<string, ConservationTransientNodeSummary>;
  phaseBoundaries: {
    id: string;
    name: string;
    startS: number;
    endS: number;
  }[];
  maxStepResidual: number;
};

export type ConservationLimitCheck = {
  id: string;
  label: string;
  portRef: string;
  measure: "effort" | "flow";
  view: "steady-state" | "transient";
  boundKind: "min" | "max";
  value: number;
  limit: number;
  unit: string;
  margin: number;
  pass: boolean;
};

export type ConservationSolveOptions = {
  page?: Page;
  overrides?: Readonly<Record<string, number>>;
  /** Pre-evaluated region values in base SI units (fast path for compiled evaluators). */
  resolvedValues?: Readonly<Record<string, number>>;
  /** Optional map of region IDs whose values are absolute Kelvin temperatures (`q.absolute === true`). */
  absoluteTempIds?: ReadonlySet<string>;
};

export type ConservationNetworkSolution = {
  id: string;
  name: string;
  temperatureUnit: "K" | "C";
  nodes: SolvedJunctionNode[];
  ports: Record<string, SolvedPort>;
  components: Record<string, SolvedComponent>;
  spatialClearances: SpatialClearanceResult[];
  spatialCouplings: SpatialThermalCoupling[];
  maxFlowResidual: number;
  effortLawMaxResidual: number;
  totalPowerSuppliedW: number;
  totalPowerDissipatedW: number;
  powerBalanceResidualW: number;
  nonlinearIterations: number;
  transient?: ConservationTransientSolution;
  limitChecks: ConservationLimitCheck[];
  synthesizedEquations: string[];
};

export type MaterializedConservationNetwork = {
  modelId: string;
  name: string;
  prefix: string;
  regionIds: string[];
  inputs: string[];
  outputs: string[];
  equations: string[];
  solution: ConservationNetworkSolution;
};

export const MAX_PAGE_NETWORKS = 16;

const VALID_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const VALID_KINDS = new Set<ConservationComponentSpec["kind"]>([
  "effort-source",
  "flow-source",
  "resistor",
  "capacitor",
  "inductor",
  "nonlinear-resistor",
  "transformer",
  "ground",
]);
const DEFAULT_MAX_COUPLING_DISTANCE_M = 0.05;
const DEFAULT_AIR_CONDUCTIVITY_WMK = 0.026;
const DEFAULT_MIN_CLEARANCE_M = 0.002;
const CONTACT_GAP_FLOOR_M = 1e-5;

const DOMAIN_DIMENSIONS: Record<
  PhysicalDomain,
  { effort: Dimension; flow: Dimension }
> = {
  thermal: {
    effort: scientificQuantity(1, PHYSICAL_DOMAINS.thermal.effortUnit)
      .dimension,
    flow: scientificQuantity(1, PHYSICAL_DOMAINS.thermal.flowUnit).dimension,
  },
  electrical: {
    effort: scientificQuantity(1, PHYSICAL_DOMAINS.electrical.effortUnit)
      .dimension,
    flow: scientificQuantity(1, PHYSICAL_DOMAINS.electrical.flowUnit).dimension,
  },
  mechanical: {
    effort: scientificQuantity(1, PHYSICAL_DOMAINS.mechanical.effortUnit)
      .dimension,
    flow: scientificQuantity(1, PHYSICAL_DOMAINS.mechanical.flowUnit).dimension,
  },
  rotational: {
    effort: scientificQuantity(1, PHYSICAL_DOMAINS.rotational.effortUnit)
      .dimension,
    flow: scientificQuantity(1, PHYSICAL_DOMAINS.rotational.flowUnit).dimension,
  },
  fluid: {
    effort: scientificQuantity(1, PHYSICAL_DOMAINS.fluid.effortUnit).dimension,
    flow: scientificQuantity(1, PHYSICAL_DOMAINS.fluid.flowUnit).dimension,
  },
};

function isPhysicalDomain(value: unknown): value is PhysicalDomain {
  return typeof value === "string" && Object.hasOwn(PHYSICAL_DOMAINS, value);
}

function assertFinite(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error(`${label} must be a finite number.`);
  return value;
}

function assertPositive(value: unknown, label: string): number {
  const n = assertFinite(value, label);
  if (n <= 0) throw Error(`${label} must be strictly positive (got ${n}).`);
  return n;
}

function parsePortRef(ref: string): { componentId: string; portId: string } {
  if (typeof ref !== "string")
    throw Error(`Invalid port reference "${String(ref)}": expected string.`);
  const parts = ref.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1])
    throw Error(
      `Invalid port reference "${ref}": expected "componentId.portId" format.`,
    );
  return { componentId: parts[0], portId: parts[1] };
}

function sanitizeIdent(raw: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "net";
  return /^[A-Za-z]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

function formatNum(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) < 1e-15) return "0";
  return String(value);
}

function unitExprForEffort(
  domain: PhysicalDomain,
  temperatureUnit: "K" | "C" = "K",
): string {
  switch (domain) {
    case "thermal":
      return temperatureUnit === "C" ? "°C" : "[K]";
    case "electrical":
      return "[V]";
    case "mechanical":
      return "[m]/[s]";
    case "rotational":
      return "[rad]/[s]";
    case "fluid":
      return "[Pa]";
  }
}

function unitExprForFlow(domain: PhysicalDomain): string {
  switch (domain) {
    case "thermal":
      return "[W]";
    case "electrical":
      return "[A]";
    case "mechanical":
      return "[N]";
    case "rotational":
      return "[Nm]";
    case "fluid":
      return "[kg]/[s]";
  }
}

function unitExprForResistance(domain: PhysicalDomain): string {
  switch (domain) {
    case "thermal":
      return "[K]/[W]";
    case "electrical":
      return "[ohm]";
    case "mechanical":
      return "([m]/[s])/[N]";
    case "rotational":
      return "([rad]/[s])/[Nm]";
    case "fluid":
      return "[Pa]/([kg]/[s])";
  }
}

function powerExprForDomain(
  domain: PhysicalDomain,
  deltaEffortExpr: string,
  flowExpr: string,
): string | null {
  switch (domain) {
    case "thermal":
      return flowExpr;
    case "electrical":
    case "mechanical":
      return `(${deltaEffortExpr}) * (${flowExpr})`;
    case "rotational":
      return `((${deltaEffortExpr}) / (1 [rad])) * (${flowExpr})`;
    case "fluid":
      return null;
  }
}

/** Derive solid-body volume, surface area, mass, rotational inertia tensor, and
 * thermal capacitance from a `PhysicalBodySpec`. */
export function derivePhysicalBody(
  body: PhysicalBodySpec,
): DerivedPhysicalBody {
  const x = assertFinite(body.x, "body.x");
  const y = assertFinite(body.y, "body.y");
  const z = assertFinite(body.z ?? 0, "body.z");
  const width = assertPositive(body.width, "body.width");
  const height = assertPositive(body.height, "body.height");
  const depth = assertPositive(body.depth ?? 1, "body.depth");
  const volumeM3 = width * height * depth;
  const surfaceAreaM2 = 2 * (width * height + height * depth + width * depth);
  const density =
    body.densityKgM3 !== undefined
      ? assertPositive(body.densityKgM3, "body.densityKgM3")
      : undefined;
  const specificHeat =
    body.specificHeatJKgK !== undefined
      ? assertPositive(body.specificHeatJKgK, "body.specificHeatJKgK")
      : undefined;
  if (body.thermalConductivityWMK !== undefined) {
    assertPositive(body.thermalConductivityWMK, "body.thermalConductivityWMK");
  }
  const massKg = density !== undefined ? volumeM3 * density : undefined;
  const thermalCapJK =
    massKg !== undefined && specificHeat !== undefined
      ? massKg * specificHeat
      : undefined;
  const inertia =
    massKg !== undefined
      ? {
          Ixx: (massKg * (height * height + depth * depth)) / 12,
          Iyy: (massKg * (width * width + depth * depth)) / 12,
          Izz: (massKg * (width * width + height * height)) / 12,
        }
      : undefined;
  return {
    bounds: {
      minX: x,
      maxX: x + width,
      minY: y,
      maxY: y + height,
      minZ: z,
      maxZ: z + depth,
    },
    center: {
      x: x + width / 2,
      y: y + height / 2,
      z: z + depth / 2,
    },
    volumeM3,
    surfaceAreaM2,
    ...(massKg !== undefined ? { massKg } : {}),
    ...(thermalCapJK !== undefined ? { thermalCapJK } : {}),
    ...(inertia ?? {}),
    quantities: {
      volume: scientificQuantity(volumeM3, "m^3"),
      ...(massKg !== undefined
        ? { mass: scientificQuantity(massKg, "kg") }
        : {}),
      ...(thermalCapJK !== undefined
        ? { thermalCap: scientificQuantity(thermalCapJK, "J/K") }
        : {}),
      ...(inertia !== undefined
        ? {
            Ixx: scientificQuantity(inertia.Ixx, "kg*m^2"),
            Iyy: scientificQuantity(inertia.Iyy, "kg*m^2"),
            Izz: scientificQuantity(inertia.Izz, "kg*m^2"),
          }
        : {}),
    },
  };
}

/** Compute signed 2D/3D AABB surface-to-surface gap and effective facing area between two bodies. */
function computePairGeometry(
  specA: PhysicalBodySpec,
  bodyA: DerivedPhysicalBody,
  specB: PhysicalBodySpec,
  bodyB: DerivedPhysicalBody,
): { gapM: number; facingAreaM2: number } {
  const is2D =
    specA.z === undefined &&
    specA.depth === undefined &&
    specB.z === undefined &&
    specB.depth === undefined;
  const a = bodyA.bounds;
  const b = bodyB.bounds;
  const gx = Math.max(0, Math.max(a.minX - b.maxX, b.minX - a.maxX));
  const gy = Math.max(0, Math.max(a.minY - b.maxY, b.minY - a.maxY));
  const gz = is2D ? 0 : Math.max(0, Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ));

  const ox = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const oy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const oz = Math.max(0, Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ));

  const wA = a.maxX - a.minX;
  const hA = a.maxY - a.minY;
  const dA = a.maxZ - a.minZ;
  const wB = b.maxX - b.minX;
  const hB = b.maxY - b.minY;
  const dB = b.maxZ - b.minZ;

  const sep = Math.hypot(gx, gy, gz);
  let gapM: number;
  if (sep > 0) {
    gapM = sep;
  } else {
    const penetration = is2D ? Math.min(ox, oy) : Math.min(ox, oy, oz);
    gapM = -penetration;
  }

  let facingAreaM2: number;
  if (gx > 0 && gy === 0 && gz === 0 && oy > 0 && oz > 0) {
    facingAreaM2 = oy * oz;
  } else if (gy > 0 && gx === 0 && gz === 0 && ox > 0 && oz > 0) {
    facingAreaM2 = ox * oz;
  } else if (gz > 0 && gx === 0 && gy === 0 && ox > 0 && oy > 0) {
    facingAreaM2 = ox * oy;
  } else if (sep > 0) {
    const nx = gx / sep;
    const ny = gy / sep;
    const nz = gz / sep;
    const projA = nx * (hA * dA) + ny * (wA * dA) + nz * (wA * hA);
    const projB = nx * (hB * dB) + ny * (wB * dB) + nz * (wB * hB);
    facingAreaM2 = Math.min(projA, projB);
  } else {
    const minFace = Math.min(
      Math.max(oy * oz, ox * oz, ox * oy),
      Math.min(bodyA.surfaceAreaM2, bodyB.surfaceAreaM2) / 6,
    );
    facingAreaM2 = Math.max(minFace, 1e-8);
  }

  return { gapM, facingAreaM2: Math.max(facingAreaM2, 1e-12) };
}

/** Validate a conservation network specification, enforcing unique IDs, valid port
 * references, finite physical parameters, and strict physical domain matching across
 * every connection. Throws a descriptive Error on any invalid specification. */
export function validateConservationNetwork(
  spec: ConservationNetworkSpec,
): ConservationValidationSummary {
  if (!spec || typeof spec !== "object")
    throw Error("Conservation network specification must be an object.");
  if (typeof spec.id !== "string" || !VALID_ID.test(spec.id))
    throw Error(
      `Invalid conservation network id "${String(spec.id)}": use 1–64 ASCII identifier characters starting with a letter.`,
    );
  if (typeof spec.name !== "string" || !spec.name.trim())
    throw Error("Conservation network requires a non-empty name.");
  if (!Array.isArray(spec.components) || spec.components.length === 0)
    throw Error("Conservation network requires at least one component.");
  if (!Array.isArray(spec.connections))
    throw Error("Conservation network connections must be an array.");

  const componentIds = new Set<string>();
  const portLookup = new Map<string, ConservationPortSpec>();
  const domains = new Set<PhysicalDomain>();

  for (const comp of spec.components) {
    if (!comp || typeof comp !== "object")
      throw Error("Each conservation component must be an object.");
    if (typeof comp.id !== "string" || !VALID_ID.test(comp.id))
      throw Error(
        `Invalid component id "${String(comp.id)}": use 1–64 ASCII identifier characters starting with a letter.`,
      );
    if (componentIds.has(comp.id))
      throw Error(`Duplicate component id "${comp.id}".`);
    componentIds.add(comp.id);

    if (!VALID_KINDS.has(comp.kind))
      throw Error(
        `Unsupported component kind "${String(comp.kind)}" on "${comp.id}".`,
      );
    if (!Array.isArray(comp.ports) || comp.ports.length === 0)
      throw Error(`Component "${comp.id}" must define at least one port.`);

    const localPorts = new Set<string>();
    for (const port of comp.ports) {
      if (!port || typeof port !== "object")
        throw Error(`Invalid port definition on component "${comp.id}".`);
      if (typeof port.id !== "string" || !VALID_ID.test(port.id))
        throw Error(
          `Invalid port id "${String(port.id)}" on component "${comp.id}".`,
        );
      if (localPorts.has(port.id))
        throw Error(
          `Duplicate port id "${port.id}" on component "${comp.id}".`,
        );
      if (!isPhysicalDomain(port.domain))
        throw Error(
          `Unsupported physical domain "${String(port.domain)}" on port "${comp.id}.${port.id}".`,
        );
      localPorts.add(port.id);
      domains.add(port.domain);
      portLookup.set(`${comp.id}.${port.id}`, port);
    }

    switch (comp.kind) {
      case "ground": {
        if (comp.ports.length !== 1)
          throw Error(
            `Ground component "${comp.id}" must have exactly 1 port (got ${comp.ports.length}).`,
          );
        if (comp.referenceValue !== undefined)
          assertFinite(comp.referenceValue, `${comp.id}.referenceValue`);
        if (
          comp.referenceValueId !== undefined &&
          (typeof comp.referenceValueId !== "string" ||
            !comp.referenceValueId.trim())
        )
          throw Error(
            `Ground "${comp.id}.referenceValueId" must be a non-empty region ID.`,
          );
        break;
      }
      case "effort-source": {
        if (comp.ports.length !== 1 && comp.ports.length !== 2)
          throw Error(
            `Effort source "${comp.id}" must have 1 or 2 ports (got ${comp.ports.length}).`,
          );
        if (
          comp.ports.length === 2 &&
          comp.ports[0].domain !== comp.ports[1].domain
        )
          throw Error(
            `Effort source "${comp.id}" ports must share the same physical domain (${comp.ports[0].domain} vs ${comp.ports[1].domain}).`,
          );
        if (comp.value === undefined && !comp.valueId)
          throw Error(
            `Effort source "${comp.id}" requires either value or valueId.`,
          );
        if (comp.value !== undefined)
          assertFinite(comp.value, `${comp.id}.value`);
        if (
          comp.valueId !== undefined &&
          (typeof comp.valueId !== "string" || !comp.valueId.trim())
        )
          throw Error(
            `Effort source "${comp.id}.valueId" must be a non-empty region ID.`,
          );
        break;
      }
      case "flow-source": {
        if (comp.ports.length !== 1 && comp.ports.length !== 2)
          throw Error(
            `Flow source "${comp.id}" must have 1 or 2 ports (got ${comp.ports.length}).`,
          );
        if (
          comp.ports.length === 2 &&
          comp.ports[0].domain !== comp.ports[1].domain
        )
          throw Error(
            `Flow source "${comp.id}" ports must share the same physical domain (${comp.ports[0].domain} vs ${comp.ports[1].domain}).`,
          );
        if (comp.value === undefined && !comp.valueId)
          throw Error(
            `Flow source "${comp.id}" requires either value or valueId.`,
          );
        if (comp.value !== undefined)
          assertFinite(comp.value, `${comp.id}.value`);
        if (
          comp.valueId !== undefined &&
          (typeof comp.valueId !== "string" || !comp.valueId.trim())
        )
          throw Error(
            `Flow source "${comp.id}.valueId" must be a non-empty region ID.`,
          );
        break;
      }
      case "resistor": {
        if (comp.ports.length !== 2)
          throw Error(
            `Resistor "${comp.id}" must have exactly 2 ports (got ${comp.ports.length}).`,
          );
        if (comp.ports[0].domain !== comp.ports[1].domain)
          throw Error(
            `Resistor "${comp.id}" ports must share the same physical domain (${comp.ports[0].domain} vs ${comp.ports[1].domain}).`,
          );
        if (comp.resistance === undefined && !comp.resistanceId)
          throw Error(
            `Resistor "${comp.id}" requires either resistance or resistanceId.`,
          );
        if (comp.resistance !== undefined)
          assertPositive(comp.resistance, `${comp.id}.resistance`);
        if (
          comp.resistanceId !== undefined &&
          (typeof comp.resistanceId !== "string" || !comp.resistanceId.trim())
        )
          throw Error(
            `Resistor "${comp.id}.resistanceId" must be a non-empty region ID.`,
          );
        break;
      }
      case "capacitor": {
        if (comp.ports.length !== 2)
          throw Error(
            `Capacitor "${comp.id}" must have exactly 2 ports (got ${comp.ports.length}).`,
          );
        if (comp.ports[0].domain !== comp.ports[1].domain)
          throw Error(
            `Capacitor "${comp.id}" ports must share the same physical domain (${comp.ports[0].domain} vs ${comp.ports[1].domain}).`,
          );
        const bodySuppliesThermalCap =
          comp.ports[0].domain === "thermal" &&
          comp.body?.densityKgM3 !== undefined &&
          comp.body?.specificHeatJKgK !== undefined;
        if (
          comp.capacitance === undefined &&
          !comp.capacitanceId &&
          !bodySuppliesThermalCap
        )
          throw Error(
            `Capacitor "${comp.id}" requires capacitance, capacitanceId, or a thermal body with densityKgM3 and specificHeatJKgK.`,
          );
        if (comp.capacitance !== undefined)
          assertPositive(comp.capacitance, `${comp.id}.capacitance`);
        if (
          comp.capacitanceId !== undefined &&
          (typeof comp.capacitanceId !== "string" || !comp.capacitanceId.trim())
        )
          throw Error(
            `Capacitor "${comp.id}.capacitanceId" must be a non-empty region ID.`,
          );
        if (comp.initialDeltaEffort !== undefined)
          assertFinite(
            comp.initialDeltaEffort,
            `${comp.id}.initialDeltaEffort`,
          );
        break;
      }
      case "inductor": {
        if (comp.ports.length !== 2)
          throw Error(
            `Inductor "${comp.id}" must have exactly 2 ports (got ${comp.ports.length}).`,
          );
        if (comp.ports[0].domain !== comp.ports[1].domain)
          throw Error(
            `Inductor "${comp.id}" ports must share the same physical domain (${comp.ports[0].domain} vs ${comp.ports[1].domain}).`,
          );
        if (comp.inductance === undefined && !comp.inductanceId)
          throw Error(
            `Inductor "${comp.id}" requires either inductance or inductanceId.`,
          );
        if (comp.inductance !== undefined)
          assertPositive(comp.inductance, `${comp.id}.inductance`);
        if (
          comp.inductanceId !== undefined &&
          (typeof comp.inductanceId !== "string" || !comp.inductanceId.trim())
        )
          throw Error(
            `Inductor "${comp.id}.inductanceId" must be a non-empty region ID.`,
          );
        if (comp.initialFlow !== undefined)
          assertFinite(comp.initialFlow, `${comp.id}.initialFlow`);
        break;
      }
      case "nonlinear-resistor": {
        if (comp.ports.length !== 2)
          throw Error(
            `Nonlinear resistor "${comp.id}" must have exactly 2 ports (got ${comp.ports.length}).`,
          );
        if (comp.ports[0].domain !== comp.ports[1].domain)
          throw Error(
            `Nonlinear resistor "${comp.id}" ports must share the same physical domain (${comp.ports[0].domain} vs ${comp.ports[1].domain}).`,
          );
        const law = comp.law;
        if (!law || typeof law !== "object")
          throw Error(`Nonlinear resistor "${comp.id}" requires a law object.`);
        if (law.type === "power-law") {
          if (law.coeff === undefined && !law.coeffId)
            throw Error(
              `Power-law resistor "${comp.id}" requires coeff or coeffId.`,
            );
          if (law.coeff !== undefined)
            assertPositive(law.coeff, `${comp.id}.law.coeff`);
          assertPositive(law.exponent, `${comp.id}.law.exponent`);
        } else if (law.type === "radiation") {
          const eps = assertPositive(
            law.emissivity,
            `${comp.id}.law.emissivity`,
          );
          if (eps > 1)
            throw Error(
              `Radiation resistor "${comp.id}.law.emissivity" must be <= 1 (got ${eps}).`,
            );
          if (law.areaM2 === undefined && !law.areaM2Id)
            throw Error(
              `Radiation resistor "${comp.id}" requires areaM2 or areaM2Id.`,
            );
          if (law.areaM2 !== undefined)
            assertPositive(law.areaM2, `${comp.id}.law.areaM2`);
        } else if (law.type === "diode") {
          assertPositive(law.iSat, `${comp.id}.law.iSat`);
          if (law.ideality !== undefined)
            assertPositive(law.ideality, `${comp.id}.law.ideality`);
          if (law.vThermal !== undefined)
            assertPositive(law.vThermal, `${comp.id}.law.vThermal`);
        } else if (law.type === "temp-resistor") {
          if (law.r0 === undefined && !law.r0Id)
            throw Error(
              `Temperature resistor "${comp.id}" requires r0 or r0Id.`,
            );
          if (law.r0 !== undefined) assertPositive(law.r0, `${comp.id}.law.r0`);
          assertFinite(law.alpha, `${comp.id}.law.alpha`);
          if (law.refEffort !== undefined)
            assertFinite(law.refEffort, `${comp.id}.law.refEffort`);
        } else {
          throw Error(
            `Unsupported nonlinear law "${String((law as { type?: unknown }).type)}" on "${comp.id}".`,
          );
        }
        break;
      }
      case "transformer": {
        if (comp.ports.length !== 2 && comp.ports.length !== 4)
          throw Error(
            `Transformer "${comp.id}" must have 2 ports (single-ended) or 4 ports (differential) (got ${comp.ports.length}).`,
          );
        if (comp.ports.length === 4) {
          if (comp.ports[0].domain !== comp.ports[1].domain)
            throw Error(
              `Transformer "${comp.id}" primary ports must share the same domain (${comp.ports[0].domain} vs ${comp.ports[1].domain}).`,
            );
          if (comp.ports[2].domain !== comp.ports[3].domain)
            throw Error(
              `Transformer "${comp.id}" secondary ports must share the same domain (${comp.ports[2].domain} vs ${comp.ports[3].domain}).`,
            );
        }
        if (comp.ratio === undefined && !comp.ratioId)
          throw Error(
            `Transformer "${comp.id}" requires either ratio or ratioId.`,
          );
        if (comp.ratio !== undefined) {
          const ratio = assertFinite(comp.ratio, `${comp.id}.ratio`);
          if (ratio === 0)
            throw Error(`Transformer "${comp.id}.ratio" must be non-zero.`);
        }
        break;
      }
    }

    if (comp.body !== undefined) {
      derivePhysicalBody(comp.body);
    }
  }

  for (let i = 0; i < spec.connections.length; i++) {
    const conn = spec.connections[i];
    if (!conn || typeof conn !== "object")
      throw Error(`Connection at index ${i} must be an object.`);
    parsePortRef(conn.from);
    parsePortRef(conn.to);
    if (conn.from === conn.to)
      throw Error(
        `Self-connection on port "${conn.from}" is not allowed (connection index ${i}).`,
      );
    const fromPort = portLookup.get(conn.from);
    if (!fromPort)
      throw Error(
        `Unknown port reference "${conn.from}" in connection index ${i}.`,
      );
    const toPort = portLookup.get(conn.to);
    if (!toPort)
      throw Error(
        `Unknown port reference "${conn.to}" in connection index ${i}.`,
      );
    const dimA = DOMAIN_DIMENSIONS[fromPort.domain];
    const dimB = DOMAIN_DIMENSIONS[toPort.domain];
    if (
      fromPort.domain !== toPort.domain ||
      !same(dimA.effort, dimB.effort) ||
      !same(dimA.flow, dimB.flow)
    ) {
      throw Error(
        `Physical domain mismatch on connection "${conn.from}" (${fromPort.domain}: ${PHYSICAL_DOMAINS[fromPort.domain].effort}[${PHYSICAL_DOMAINS[fromPort.domain].effortUnit}] / ${PHYSICAL_DOMAINS[fromPort.domain].flow}[${PHYSICAL_DOMAINS[fromPort.domain].flowUnit}]) -> "${conn.to}" (${toPort.domain}: ${PHYSICAL_DOMAINS[toPort.domain].effort}[${PHYSICAL_DOMAINS[toPort.domain].effortUnit}] / ${PHYSICAL_DOMAINS[toPort.domain].flow}[${PHYSICAL_DOMAINS[toPort.domain].flowUnit}]). Use a transformer component to couple different physical domains.`,
      );
    }
  }

  if (spec.autoSpatialCoupling !== undefined) {
    const sc = spec.autoSpatialCoupling;
    if (typeof sc.enabled !== "boolean")
      throw Error("autoSpatialCoupling.enabled must be a boolean.");
    if (sc.maxCouplingDistanceM !== undefined)
      assertPositive(
        sc.maxCouplingDistanceM,
        "autoSpatialCoupling.maxCouplingDistanceM",
      );
    if (sc.airConductivityWMK !== undefined)
      assertPositive(
        sc.airConductivityWMK,
        "autoSpatialCoupling.airConductivityWMK",
      );
    if (sc.minClearanceM !== undefined) {
      const minC = assertFinite(
        sc.minClearanceM,
        "autoSpatialCoupling.minClearanceM",
      );
      if (minC < 0)
        throw Error(
          `autoSpatialCoupling.minClearanceM must be non-negative (got ${minC}).`,
        );
    }
  }

  if (
    spec.temperatureUnit !== undefined &&
    spec.temperatureUnit !== "K" &&
    spec.temperatureUnit !== "C"
  ) {
    throw Error(
      `Conservation network temperatureUnit must be "K" or "C" (got "${String(spec.temperatureUnit)}").`,
    );
  }

  if (spec.transient !== undefined) {
    const tr = spec.transient;
    if (!tr || typeof tr !== "object")
      throw Error("Conservation network transient spec must be an object.");
    if (!Array.isArray(tr.phases) || tr.phases.length === 0)
      throw Error("Conservation transient spec requires at least one phase.");
    if (tr.phases.length > 32)
      throw Error("Conservation transient spec supports at most 32 phases.");
    const phaseIds = new Set<string>();
    for (const ph of tr.phases) {
      if (!ph || typeof ph !== "object")
        throw Error("Each transient phase must be an object.");
      if (typeof ph.id !== "string" || !VALID_ID.test(ph.id))
        throw Error(`Invalid transient phase id "${String(ph.id)}".`);
      if (phaseIds.has(ph.id))
        throw Error(`Duplicate transient phase id "${ph.id}".`);
      phaseIds.add(ph.id);
      if (typeof ph.name !== "string" || !ph.name.trim())
        throw Error(`Transient phase "${ph.id}" requires a non-empty name.`);
      assertPositive(ph.durationS, `phase.${ph.id}.durationS`);
      if (ph.sourceScale !== undefined) {
        if (!ph.sourceScale || typeof ph.sourceScale !== "object")
          throw Error(`phase.${ph.id}.sourceScale must be an object.`);
        for (const [cid, scale] of Object.entries(ph.sourceScale)) {
          if (!componentIds.has(cid))
            throw Error(
              `Unknown component "${cid}" in phase.${ph.id}.sourceScale.`,
            );
          assertFinite(scale, `phase.${ph.id}.sourceScale.${cid}`);
        }
      }
    }
    if (
      tr.initialMode !== undefined &&
      tr.initialMode !== "reference" &&
      tr.initialMode !== "steady-state"
    )
      throw Error(
        `transient.initialMode must be "reference" or "steady-state".`,
      );
    if (tr.initialEffortByPort !== undefined) {
      for (const [ref, val] of Object.entries(tr.initialEffortByPort)) {
        if (!portLookup.has(ref))
          throw Error(
            `Unknown port reference "${ref}" in transient.initialEffortByPort.`,
          );
        assertFinite(val, `transient.initialEffortByPort.${ref}`);
      }
    }
    if (tr.stepsPerPhase !== undefined) {
      if (
        !Number.isInteger(tr.stepsPerPhase) ||
        tr.stepsPerPhase < 4 ||
        tr.stepsPerPhase > 200
      )
        throw Error(
          "transient.stepsPerPhase must be an integer between 4 and 200.",
        );
    }
  }

  if (spec.limits !== undefined) {
    if (!Array.isArray(spec.limits))
      throw Error("Conservation network limits must be an array.");
    if (spec.limits.length > 32)
      throw Error("Conservation network supports at most 32 limits.");
    const limitIds = new Set<string>();
    for (const lim of spec.limits) {
      if (!lim || typeof lim !== "object")
        throw Error("Each conservation limit must be an object.");
      if (typeof lim.id !== "string" || !VALID_ID.test(lim.id))
        throw Error(`Invalid limit id "${String(lim.id)}".`);
      if (limitIds.has(lim.id)) throw Error(`Duplicate limit id "${lim.id}".`);
      limitIds.add(lim.id);
      if (typeof lim.label !== "string" || !lim.label.trim())
        throw Error(`Limit "${lim.id}" requires a non-empty label.`);
      if (!portLookup.has(lim.portRef))
        throw Error(
          `Unknown port reference "${lim.portRef}" in limit "${lim.id}".`,
        );
      if (
        lim.measure !== undefined &&
        lim.measure !== "effort" &&
        lim.measure !== "flow"
      )
        throw Error(`Limit "${lim.id}.measure" must be "effort" or "flow".`);
      if (lim.min === undefined && lim.max === undefined)
        throw Error(`Limit "${lim.id}" must specify min, max, or both.`);
      if (lim.min !== undefined) assertFinite(lim.min, `limit.${lim.id}.min`);
      if (lim.max !== undefined) assertFinite(lim.max, `limit.${lim.id}.max`);
      if (lim.min !== undefined && lim.max !== undefined && lim.min > lim.max)
        throw Error(
          `Limit "${lim.id}" min (${lim.min}) cannot exceed max (${lim.max}).`,
        );
      if (
        lim.scope !== undefined &&
        lim.scope !== "both" &&
        lim.scope !== "steady-state" &&
        lim.scope !== "transient"
      )
        throw Error(
          `Limit "${lim.id}.scope" must be "both", "steady-state", or "transient".`,
        );
    }
  }

  return {
    ok: true,
    componentCount: spec.components.length,
    portCount: portLookup.size,
    connectionCount: spec.connections.length,
    domains: [...domains],
  };
}

/** Collect every unique worksheet region ID bound to a conservation network component parameter. */
export function conservationNetworkReferences(
  spec: ConservationNetworkSpec,
): string[] {
  const refs = new Set<string>();
  for (const comp of spec.components) {
    if (comp.kind === "ground" && comp.referenceValueId)
      refs.add(comp.referenceValueId);
    else if (
      (comp.kind === "effort-source" || comp.kind === "flow-source") &&
      comp.valueId
    )
      refs.add(comp.valueId);
    else if (comp.kind === "resistor" && comp.resistanceId)
      refs.add(comp.resistanceId);
    else if (comp.kind === "capacitor" && comp.capacitanceId)
      refs.add(comp.capacitanceId);
    else if (comp.kind === "inductor" && comp.inductanceId)
      refs.add(comp.inductanceId);
    else if (comp.kind === "transformer" && comp.ratioId)
      refs.add(comp.ratioId);
    else if (comp.kind === "nonlinear-resistor") {
      if (comp.law.type === "power-law" && comp.law.coeffId)
        refs.add(comp.law.coeffId);
      else if (comp.law.type === "radiation" && comp.law.areaM2Id)
        refs.add(comp.law.areaM2Id);
      else if (comp.law.type === "temp-resistor" && comp.law.r0Id)
        refs.add(comp.law.r0Id);
    }
  }
  return [...refs];
}

/** Rewrite any worksheet `*Id` references inside a ConservationNetworkSpec through `resolve`. */
export function resolveConservationNetworkRefs(
  spec: ConservationNetworkSpec,
  resolve: (ref: string) => string,
): ConservationNetworkSpec {
  return {
    ...spec,
    components: spec.components.map((comp) => {
      if (comp.kind === "ground" && comp.referenceValueId)
        return { ...comp, referenceValueId: resolve(comp.referenceValueId) };
      if (
        (comp.kind === "effort-source" || comp.kind === "flow-source") &&
        comp.valueId
      )
        return { ...comp, valueId: resolve(comp.valueId) };
      if (comp.kind === "resistor" && comp.resistanceId)
        return { ...comp, resistanceId: resolve(comp.resistanceId) };
      if (comp.kind === "capacitor" && comp.capacitanceId)
        return { ...comp, capacitanceId: resolve(comp.capacitanceId) };
      if (comp.kind === "inductor" && comp.inductanceId)
        return { ...comp, inductanceId: resolve(comp.inductanceId) };
      if (comp.kind === "transformer" && comp.ratioId)
        return { ...comp, ratioId: resolve(comp.ratioId) };
      if (comp.kind === "nonlinear-resistor") {
        if (comp.law.type === "power-law" && comp.law.coeffId)
          return {
            ...comp,
            law: { ...comp.law, coeffId: resolve(comp.law.coeffId) },
          };
        if (comp.law.type === "radiation" && comp.law.areaM2Id)
          return {
            ...comp,
            law: { ...comp.law, areaM2Id: resolve(comp.law.areaM2Id) },
          };
        if (comp.law.type === "temp-resistor" && comp.law.r0Id)
          return {
            ...comp,
            law: { ...comp.law, r0Id: resolve(comp.law.r0Id) },
          };
      }
      return comp;
    }),
  };
}

/** Validate a page's persisted conservation network collection and verify all bound region IDs exist. */
export function validateConservationNetworks(
  page: Pick<Page, "regions">,
  networks: readonly ConservationNetworkSpec[],
): void {
  if (!Array.isArray(networks)) throw Error("Page networks must be an array.");
  if (networks.length > MAX_PAGE_NETWORKS)
    throw Error(
      `Page supports at most ${MAX_PAGE_NETWORKS} conservation networks.`,
    );
  const regionIds = new Set(page.regions.map((r) => r.id));
  const seenIds = new Set<string>();
  for (const net of networks) {
    validateConservationNetwork(net);
    if (seenIds.has(net.id))
      throw Error(`Duplicate conservation network id "${net.id}".`);
    seenIds.add(net.id);
    for (const refId of conservationNetworkReferences(net)) {
      if (!regionIds.has(refId))
        throw Error(
          `Conservation network "${net.id}" references unknown worksheet region "${refId}".`,
        );
    }
  }
}

class UnionFind {
  private parent = new Map<string, string>();
  constructor(items: Iterable<string>) {
    for (const item of items) this.parent.set(item, item);
  }
  find(x: string): string {
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    let cur = x;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

type NodeRecord = {
  index: number;
  id: string;
  domain: PhysicalDomain;
  ports: string[];
  grounded: boolean;
};

type AuxEntry =
  | {
      kind: "ground";
      component: GroundComponentSpec;
      auxIndex: number;
      nodeIndex: number;
      referenceValue: number;
    }
  | {
      kind: "effort-source";
      component: EffortSourceComponentSpec;
      auxIndex: number;
      posNode: number;
      negNode?: number;
      value: number;
    }
  | {
      kind: "transformer";
      component: TransformerComponentSpec;
      auxIndex: number;
      ratio: number;
      p1Pos: number;
      p1Neg?: number;
      p2Pos: number;
      p2Neg?: number;
    }
  | {
      kind: "inductor";
      component: InductorComponentSpec;
      auxIndex: number;
      nodeA: number;
      nodeB: number;
      inductance: number;
    };

/** Build a scalar lookup map for all worksheet regions referenced by `spec`. */
function buildBoundValueLookup(
  spec: ConservationNetworkSpec,
  options?: ConservationSolveOptions,
): {
  read: (
    regionId: string | undefined,
    fallback: number | undefined,
    label: string,
    isThermalEffort?: boolean,
  ) => number;
} {
  const refs = conservationNetworkReferences(spec);
  const values = new Map<string, number>();
  const absTemp = new Set<string>(options?.absoluteTempIds ?? []);

  if (options?.resolvedValues) {
    for (const id of refs) {
      const v = options.resolvedValues[id];
      if (v !== undefined && Number.isFinite(v)) values.set(id, v);
    }
  } else if (options?.page && refs.length > 0) {
    const page = options.page;
    const p = project(page);
    const hasOv =
      options.overrides !== undefined &&
      Object.keys(options.overrides).length > 0;
    if (hasOv) {
      const swept = Object.keys(options.overrides!);
      const solver = worksheetProjection.studySolver(page, [...refs, ...swept]);
      const qOv: Record<string, Quantity> = {};
      for (const [id, num] of Object.entries(options.overrides!)) {
        const st = p.statements.get(id);
        const q = responseQuantity(p, id);
        if (st && q && Number.isFinite(num)) {
          qOv[st.name] = { ...q, value: num };
        }
      }
      const solved = solver(qOv);
      for (const id of refs) {
        const st = p.statements.get(id);
        const q = st ? solved.values.get(st.name) : undefined;
        if (q && Number.isFinite(q.value)) {
          values.set(id, q.value);
          if (q.absolute) absTemp.add(id);
        }
      }
    } else {
      for (const id of refs) {
        const q = responseQuantity(p, id);
        if (q && Number.isFinite(q.value)) {
          values.set(id, q.value);
          if (q.absolute) absTemp.add(id);
        }
      }
    }
  }

  const tempUnit = spec.temperatureUnit ?? "K";
  return {
    read(regionId, fallback, label, isThermalEffort = false): number {
      if (regionId) {
        const raw = values.get(regionId);
        if (raw !== undefined && Number.isFinite(raw)) {
          if (isThermalEffort && tempUnit === "C" && absTemp.has(regionId)) {
            return raw - 273.15;
          }
          return raw;
        }
        if (fallback === undefined) {
          throw Error(
            `Conservation network "${spec.id}" could not resolve bound worksheet region "${regionId}" for ${label}.`,
          );
        }
      }
      if (fallback === undefined || !Number.isFinite(fallback)) {
        throw Error(
          `Conservation network "${spec.id}" is missing a finite value for ${label}.`,
        );
      }
      return fallback;
    },
  };
}

function pickBodyThermalPort(
  comp: ConservationComponentSpec,
  portToNode: ReadonlyMap<string, NodeRecord>,
): string | null {
  const thermalPorts = comp.ports.filter((p) => p.domain === "thermal");
  if (!thermalPorts.length) return null;
  for (const p of thermalPorts) {
    const ref = `${comp.id}.${p.id}`;
    const node = portToNode.get(ref);
    if (node && !node.grounded) return ref;
  }
  return `${comp.id}.${thermalPorts[0].id}`;
}

/** Compile a typed conservation network into MNA / Bond-Graph Kirchhoff equations
 * (supporting linear resistors, storage capacitors/inductors, nonlinear constitutive laws,
 * live worksheet parameter bindings, spatial-proximity thermal auto-coupling, and dual
 * DC steady-state + implicit DAE transient views from one component model). */
export function compileAndSolveConservationNetwork(
  spec: ConservationNetworkSpec,
  prefixOverride?: string,
  options?: ConservationSolveOptions,
): ConservationNetworkSolution {
  validateConservationNetwork(spec);
  const tempUnit = spec.temperatureUnit ?? "K";
  const paramReader = buildBoundValueLookup(spec, options);

  const allPortRefs: string[] = [];
  const portMeta = new Map<
    string,
    { component: ConservationComponentSpec; port: ConservationPortSpec }
  >();
  for (const comp of spec.components) {
    for (const port of comp.ports) {
      const ref = `${comp.id}.${port.id}`;
      allPortRefs.push(ref);
      portMeta.set(ref, { component: comp, port });
    }
  }

  // 1. Group connected ports into typed Junction Nodes via Union-Find.
  const uf = new UnionFind(allPortRefs);
  for (const conn of spec.connections) uf.union(conn.from, conn.to);

  const rootToNode = new Map<string, NodeRecord>();
  const nodes: NodeRecord[] = [];
  const portToNode = new Map<string, NodeRecord>();
  for (const ref of allPortRefs) {
    const root = uf.find(ref);
    let node = rootToNode.get(root);
    if (!node) {
      const domain = portMeta.get(ref)!.port.domain;
      node = {
        index: nodes.length,
        id: `n${nodes.length + 1}`,
        domain,
        ports: [],
        grounded: false,
      };
      rootToNode.set(root, node);
      nodes.push(node);
    }
    node.ports.push(ref);
    portToNode.set(ref, node);
  }

  // Mark grounded nodes and verify no duplicate ground components on the same junction.
  const groundByNode = new Map<number, GroundComponentSpec>();
  for (const comp of spec.components) {
    if (comp.kind !== "ground") continue;
    const ref = `${comp.id}.${comp.ports[0].id}`;
    const node = portToNode.get(ref)!;
    const existing = groundByNode.get(node.index);
    if (existing) {
      throw Error(
        `Multiple ground components ("${existing.id}" and "${comp.id}") are shorted to the same junction node ${node.id}.`,
      );
    }
    groundByNode.set(node.index, comp);
    node.grounded = true;
  }

  // 2. Derive physical body properties.
  const derivedBodies = new Map<string, DerivedPhysicalBody>();
  for (const comp of spec.components) {
    if (comp.body) derivedBodies.set(comp.id, derivePhysicalBody(comp.body));
  }

  // 3. Optional spatial proximity clearance checks and thermal auto-coupling.
  const spatialClearances: SpatialClearanceResult[] = [];
  const spatialCouplings: SpatialThermalCoupling[] = [];
  if (spec.autoSpatialCoupling?.enabled) {
    const maxDist =
      spec.autoSpatialCoupling.maxCouplingDistanceM ??
      DEFAULT_MAX_COUPLING_DISTANCE_M;
    const kAir =
      spec.autoSpatialCoupling.airConductivityWMK ??
      DEFAULT_AIR_CONDUCTIVITY_WMK;
    const minClearance =
      spec.autoSpatialCoupling.minClearanceM ?? DEFAULT_MIN_CLEARANCE_M;

    const bodyComponents = spec.components.filter((c) => c.body !== undefined);
    for (let i = 0; i < bodyComponents.length; i++) {
      for (let j = i + 1; j < bodyComponents.length; j++) {
        const compA = bodyComponents[i];
        const compB = bodyComponents[j];
        const bodyA = derivedBodies.get(compA.id)!;
        const bodyB = derivedBodies.get(compB.id)!;
        const { gapM, facingAreaM2 } = computePairGeometry(
          compA.body!,
          bodyA,
          compB.body!,
          bodyB,
        );
        const portA = pickBodyThermalPort(compA, portToNode);
        const portB = pickBodyThermalPort(compB, portToNode);
        const nodeA = portA ? portToNode.get(portA) : undefined;
        const nodeB = portB ? portToNode.get(portB) : undefined;

        const canCouple =
          gapM <= maxDist &&
          portA !== null &&
          portB !== null &&
          nodeA !== undefined &&
          nodeB !== undefined &&
          nodeA.index !== nodeB.index;

        if (canCouple) {
          const effectiveGapM = Math.max(gapM, CONTACT_GAP_FLOOR_M);
          const resistanceKW = effectiveGapM / (kAir * facingAreaM2);
          spatialCouplings.push({
            id: `prox_${compA.id}_${compB.id}`,
            fromComponentId: compA.id,
            toComponentId: compB.id,
            fromPortRef: portA,
            toPortRef: portB,
            fromNodeId: nodeA.id,
            toNodeId: nodeB.id,
            gapM,
            effectiveGapM,
            facingAreaM2,
            airConductivityWMK: kAir,
            resistanceKW,
            heatFlowW: 0,
          });
          spatialClearances.push({
            fromComponentId: compA.id,
            toComponentId: compB.id,
            gapM,
            minClearanceM: minClearance,
            marginM: gapM - minClearance,
            pass: gapM >= minClearance,
            facingAreaM2,
            coupled: true,
            thermalResistanceKW: resistanceKW,
          });
        } else {
          spatialClearances.push({
            fromComponentId: compA.id,
            toComponentId: compB.id,
            gapM,
            minClearanceM: minClearance,
            marginM: gapM - minClearance,
            pass: gapM >= minClearance,
            facingAreaM2,
            coupled: false,
          });
        }
      }
    }
  }

  // 4. Resolve live worksheet bindings & compile unified MNA system (DC + transient + nonlinear).
  const nNodes = nodes.length;
  const auxEntries: AuxEntry[] = [];
  const linearResistors: MnaLinearResistor[] = [];
  const nonlinearResistors: MnaNonlinearResistor[] = [];
  const flowSources: MnaFlowSource[] = [];
  const capacitors: MnaCapacitor[] = [];

  const resolvedResistance = new Map<string, number>();
  const resolvedFlowSource = new Map<string, number>();
  const resolvedEffortSource = new Map<string, number>();
  const resolvedGroundRef = new Map<string, number>();
  const resolvedRatio = new Map<string, number>();
  const resolvedCapacitance = new Map<string, number>();
  const resolvedInductance = new Map<string, number>();
  const resolvedNonlinearLaw = new Map<string, NonlinearLawEvaluated>();

  for (const comp of spec.components) {
    if (comp.kind === "ground") {
      const nodeIndex = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const isThermal = comp.ports[0].domain === "thermal";
      const refVal =
        comp.referenceValueId !== undefined
          ? paramReader.read(
              comp.referenceValueId,
              comp.referenceValue ?? 0,
              `${comp.id}.referenceValue`,
              isThermal,
            )
          : (comp.referenceValue ?? 0);
      resolvedGroundRef.set(comp.id, refVal);
      auxEntries.push({
        kind: "ground",
        component: comp,
        auxIndex: nNodes + auxEntries.length,
        nodeIndex,
        referenceValue: refVal,
      });
    } else if (comp.kind === "effort-source") {
      const posNode = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const negNode =
        comp.ports.length === 2
          ? portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index
          : undefined;
      const isThermal = comp.ports[0].domain === "thermal";
      const val = paramReader.read(
        comp.valueId,
        comp.value,
        `${comp.id}.value`,
        isThermal && comp.ports.length === 1,
      );
      resolvedEffortSource.set(comp.id, val);
      auxEntries.push({
        kind: "effort-source",
        component: comp,
        auxIndex: nNodes + auxEntries.length,
        posNode,
        negNode,
        value: val,
      });
    } else if (comp.kind === "transformer") {
      const ratio = paramReader.read(
        comp.ratioId,
        comp.ratio,
        `${comp.id}.ratio`,
      );
      if (ratio === 0)
        throw Error(`Transformer "${comp.id}.ratio" resolved to zero.`);
      resolvedRatio.set(comp.id, ratio);
      if (comp.ports.length === 2) {
        const p1Pos = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
        const p2Pos = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
        auxEntries.push({
          kind: "transformer",
          component: comp,
          auxIndex: nNodes + auxEntries.length,
          ratio,
          p1Pos,
          p2Pos,
        });
      } else {
        const p1Pos = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
        const p1Neg = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
        const p2Pos = portToNode.get(`${comp.id}.${comp.ports[2].id}`)!.index;
        const p2Neg = portToNode.get(`${comp.id}.${comp.ports[3].id}`)!.index;
        auxEntries.push({
          kind: "transformer",
          component: comp,
          auxIndex: nNodes + auxEntries.length,
          ratio,
          p1Pos,
          p1Neg,
          p2Pos,
          p2Neg,
        });
      }
    } else if (comp.kind === "inductor") {
      const nodeA = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const nodeB = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const ind = assertPositive(
        paramReader.read(
          comp.inductanceId,
          comp.inductance,
          `${comp.id}.inductance`,
        ),
        `${comp.id}.inductance`,
      );
      resolvedInductance.set(comp.id, ind);
      auxEntries.push({
        kind: "inductor",
        component: comp,
        auxIndex: nNodes + auxEntries.length,
        nodeA,
        nodeB,
        inductance: ind,
      });
    } else if (comp.kind === "resistor") {
      const a = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const c = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const rVal = assertPositive(
        paramReader.read(
          comp.resistanceId,
          comp.resistance,
          `${comp.id}.resistance`,
        ),
        `${comp.id}.resistance`,
      );
      resolvedResistance.set(comp.id, rVal);
      linearResistors.push({ nodeA: a, nodeB: c, conductance: 1 / rVal });
    } else if (comp.kind === "flow-source") {
      const a = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const c =
        comp.ports.length === 2
          ? portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index
          : undefined;
      const val = paramReader.read(
        comp.valueId,
        comp.value,
        `${comp.id}.value`,
      );
      resolvedFlowSource.set(comp.id, val);
      flowSources.push({ id: comp.id, nodeA: a, nodeB: c, value: val });
    } else if (comp.kind === "capacitor") {
      const a = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const c = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const bodyCap = derivedBodies.get(comp.id)?.thermalCapJK;
      const cap = assertPositive(
        paramReader.read(
          comp.capacitanceId,
          comp.capacitance ?? bodyCap,
          `${comp.id}.capacitance`,
        ),
        `${comp.id}.capacitance`,
      );
      resolvedCapacitance.set(comp.id, cap);
      capacitors.push({
        id: comp.id,
        nodeA: a,
        nodeB: c,
        capacitance: cap,
        ...(comp.initialDeltaEffort !== undefined
          ? { initialDeltaEffort: comp.initialDeltaEffort }
          : {}),
      });
    } else if (comp.kind === "nonlinear-resistor") {
      const a = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const c = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const law = comp.law;
      let evaluated: NonlinearLawEvaluated;
      if (law.type === "power-law") {
        const coeff = assertPositive(
          paramReader.read(law.coeffId, law.coeff, `${comp.id}.law.coeff`),
          `${comp.id}.law.coeff`,
        );
        evaluated = { type: "power-law", coeff, exponent: law.exponent };
      } else if (law.type === "radiation") {
        const areaM2 = assertPositive(
          paramReader.read(law.areaM2Id, law.areaM2, `${comp.id}.law.areaM2`),
          `${comp.id}.law.areaM2`,
        );
        evaluated = {
          type: "radiation",
          emissivity: law.emissivity,
          areaM2,
          kelvinOffset: tempUnit === "C" ? 273.15 : 0,
        };
      } else if (law.type === "diode") {
        evaluated = {
          type: "diode",
          iSat: law.iSat,
          ideality: law.ideality ?? 1.0,
          vThermal: law.vThermal ?? 0.02585,
        };
      } else {
        const r0 = assertPositive(
          paramReader.read(law.r0Id, law.r0, `${comp.id}.law.r0`),
          `${comp.id}.law.r0`,
        );
        evaluated = {
          type: "temp-resistor",
          r0,
          alpha: law.alpha,
          refEffort: law.refEffort ?? (tempUnit === "C" ? 25 : 298.15),
        };
      }
      resolvedNonlinearLaw.set(comp.id, evaluated);
      nonlinearResistors.push({
        id: comp.id,
        nodeA: a,
        nodeB: c,
        law: evaluated,
      });
    }
  }

  // Stamp virtual spatial-proximity thermal resistors.
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  for (const coupling of spatialCouplings) {
    const a = nodeById.get(coupling.fromNodeId)!.index;
    const c = nodeById.get(coupling.toNodeId)!.index;
    linearResistors.push({
      nodeA: a,
      nodeB: c,
      conductance: 1 / coupling.resistanceKW,
    });
  }

  const mnaAuxStamps: MnaAuxStamp[] = auxEntries.map((entry) => {
    if (entry.kind === "ground") {
      return {
        kind: "ground",
        id: entry.component.id,
        auxIndex: entry.auxIndex,
        nodeIndex: entry.nodeIndex,
        referenceValue: entry.referenceValue,
      };
    }
    if (entry.kind === "effort-source") {
      return {
        kind: "effort-source",
        id: entry.component.id,
        auxIndex: entry.auxIndex,
        posNode: entry.posNode,
        negNode: entry.negNode,
        value: entry.value,
      };
    }
    if (entry.kind === "transformer") {
      return {
        kind: "transformer",
        id: entry.component.id,
        auxIndex: entry.auxIndex,
        ratio: entry.ratio,
        p1Pos: entry.p1Pos,
        p1Neg: entry.p1Neg,
        p2Pos: entry.p2Pos,
        p2Neg: entry.p2Neg,
      };
    }
    return {
      kind: "inductor",
      id: entry.component.id,
      auxIndex: entry.auxIndex,
      nodeA: entry.nodeA,
      nodeB: entry.nodeB,
      inductance: entry.inductance,
      ...(entry.component.initialFlow !== undefined
        ? { initialFlow: entry.component.initialFlow }
        : {}),
    };
  });

  const compiledSys: CompiledMnaSystem = {
    nNodes,
    size: nNodes + auxEntries.length,
    linearResistors,
    nonlinearResistors,
    flowSources,
    capacitors,
    auxEntries: mnaAuxStamps,
  };

  const dcSolved = solveMnaState(compiledSys, {
    mode: "dc",
    dt: 0,
    prevEfforts: new Array<number>(nNodes).fill(0),
    prevCapFlows: new Array<number>(capacitors.length).fill(0),
    prevIndFlows: new Array<number>(
      mnaAuxStamps.filter((e) => e.kind === "inductor").length,
    ).fill(0),
  });
  const sol = dcSolved.x;

  // 5. Extract solved DC node efforts, port efforts/flows, and verify exact conservation laws.
  const nodeEfforts = sol.slice(0, nNodes);
  const auxByCompId = new Map<string, AuxEntry>(
    auxEntries.map((entry) => [entry.component.id, entry]),
  );

  const solvedPorts: Record<string, SolvedPort> = {};
  const nodeFlowSums = new Array<number>(nNodes).fill(0);
  let effortLawMaxResidual = 0;

  const effortUnitFor = (domain: PhysicalDomain) =>
    domain === "thermal" && tempUnit === "C"
      ? "°C"
      : PHYSICAL_DOMAINS[domain].effortUnit;

  const effortQuantityFor = (
    domain: PhysicalDomain,
    effort: number,
  ): Quantity =>
    domain === "thermal" && tempUnit === "C"
      ? {
          value: effort + 273.15,
          dimension: DOMAIN_DIMENSIONS.thermal.effort,
          absolute: true,
        }
      : scientificQuantity(effort, PHYSICAL_DOMAINS[domain].effortUnit);

  const recordPort = (
    comp: ConservationComponentSpec,
    port: ConservationPortSpec,
    flow: number,
  ): SolvedPort => {
    const ref = `${comp.id}.${port.id}`;
    const node = portToNode.get(ref)!;
    const effort = nodeEfforts[node.index];
    const dom = PHYSICAL_DOMAINS[port.domain];
    const eUnit = effortUnitFor(port.domain);
    nodeFlowSums[node.index] += flow;
    const solved: SolvedPort = {
      ref,
      componentId: comp.id,
      portId: port.id,
      domain: port.domain,
      nodeId: node.id,
      effort,
      effortUnit: eUnit,
      effortQuantity: effortQuantityFor(port.domain, effort),
      flow,
      flowUnit: dom.flowUnit,
      flowQuantity: scientificQuantity(flow, dom.flowUnit),
    };
    solvedPorts[ref] = solved;
    return solved;
  };

  const solvedComponents: Record<string, SolvedComponent> = {};
  let totalPowerSuppliedW = 0;
  let totalPowerDissipatedW = 0;

  for (const comp of spec.components) {
    const compPorts: Record<string, SolvedPort> = {};
    const compDomains = [...new Set(comp.ports.map((p) => p.domain))];
    const allThermal = compDomains.every((d) => d === "thermal");
    let powerW = 0;
    let powerTransferredW = 0;

    if (comp.kind === "ground") {
      const entry = auxByCompId.get(comp.id)!;
      const fGnd = sol[entry.auxIndex];
      const refVal = resolvedGroundRef.get(comp.id) ?? 0;
      const p = recordPort(comp, comp.ports[0], fGnd);
      compPorts[comp.ports[0].id] = p;
      effortLawMaxResidual = Math.max(
        effortLawMaxResidual,
        Math.abs(p.effort - refVal),
      );
      powerW = allThermal ? p.flow : p.effort * p.flow;
    } else if (comp.kind === "effort-source") {
      const entry = auxByCompId.get(comp.id)!;
      const fOut = sol[entry.auxIndex];
      const val = resolvedEffortSource.get(comp.id)!;
      const p0 = recordPort(comp, comp.ports[0], -fOut);
      compPorts[comp.ports[0].id] = p0;
      let deltaE = p0.effort;
      if (comp.ports.length === 2) {
        const p1 = recordPort(comp, comp.ports[1], fOut);
        compPorts[comp.ports[1].id] = p1;
        deltaE = p0.effort - p1.effort;
      }
      effortLawMaxResidual = Math.max(
        effortLawMaxResidual,
        Math.abs(deltaE - val),
      );
      powerW = allThermal
        ? Object.values(compPorts).reduce((s, p) => s + p.flow, 0)
        : Object.values(compPorts).reduce((s, p) => s + p.effort * p.flow, 0);
      powerTransferredW = Math.abs(powerW);
    } else if (comp.kind === "flow-source") {
      const val = resolvedFlowSource.get(comp.id)!;
      const p0 = recordPort(comp, comp.ports[0], -val);
      compPorts[comp.ports[0].id] = p0;
      if (comp.ports.length === 2) {
        const p1 = recordPort(comp, comp.ports[1], val);
        compPorts[comp.ports[1].id] = p1;
      }
      powerW = allThermal
        ? Object.values(compPorts).reduce((s, p) => s + p.flow, 0)
        : Object.values(compPorts).reduce((s, p) => s + p.effort * p.flow, 0);
      powerTransferredW = Math.abs(powerW);
    } else if (comp.kind === "resistor") {
      const nA = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const nB = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const rVal = resolvedResistance.get(comp.id)!;
      const deltaE = nodeEfforts[nA] - nodeEfforts[nB];
      const flow = deltaE / rVal;
      const p0 = recordPort(comp, comp.ports[0], flow);
      const p1 = recordPort(comp, comp.ports[1], -flow);
      compPorts[comp.ports[0].id] = p0;
      compPorts[comp.ports[1].id] = p1;
      effortLawMaxResidual = Math.max(
        effortLawMaxResidual,
        Math.abs(deltaE - rVal * flow),
      );
      if (allThermal) {
        powerW = p0.flow + p1.flow;
        powerTransferredW = Math.abs(flow);
      } else {
        powerW = p0.effort * p0.flow + p1.effort * p1.flow;
        powerTransferredW = Math.abs(powerW);
      }
    } else if (comp.kind === "capacitor") {
      // DC steady-state: de/dt = 0 -> zero through-flow (open circuit)
      const p0 = recordPort(comp, comp.ports[0], 0);
      const p1 = recordPort(comp, comp.ports[1], 0);
      compPorts[comp.ports[0].id] = p0;
      compPorts[comp.ports[1].id] = p1;
      powerW = 0;
      powerTransferredW = 0;
    } else if (comp.kind === "inductor") {
      // DC steady-state: df/dt = 0 -> zero effort drop (short circuit)
      const entry = auxByCompId.get(comp.id)!;
      const fInd = sol[entry.auxIndex];
      const p0 = recordPort(comp, comp.ports[0], fInd);
      const p1 = recordPort(comp, comp.ports[1], -fInd);
      compPorts[comp.ports[0].id] = p0;
      compPorts[comp.ports[1].id] = p1;
      effortLawMaxResidual = Math.max(
        effortLawMaxResidual,
        Math.abs(p0.effort - p1.effort),
      );
      powerW = allThermal
        ? p0.flow + p1.flow
        : p0.effort * p0.flow + p1.effort * p1.flow;
      powerTransferredW = Math.abs(powerW);
    } else if (comp.kind === "nonlinear-resistor") {
      const nA = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const nB = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const law = resolvedNonlinearLaw.get(comp.id)!;
      const ev = evaluateNonlinearLaw(law, nodeEfforts[nA], nodeEfforts[nB]);
      const p0 = recordPort(comp, comp.ports[0], ev.flow);
      const p1 = recordPort(comp, comp.ports[1], -ev.flow);
      compPorts[comp.ports[0].id] = p0;
      compPorts[comp.ports[1].id] = p1;
      if (allThermal) {
        powerW = p0.flow + p1.flow;
        powerTransferredW = Math.abs(ev.flow);
      } else {
        powerW = p0.effort * p0.flow + p1.effort * p1.flow;
        powerTransferredW = Math.abs(powerW);
      }
    } else if (comp.kind === "transformer") {
      const entry = auxByCompId.get(comp.id)!;
      const ratio = resolvedRatio.get(comp.id)!;
      const f2 = sol[entry.auxIndex];
      const f1 = ratio * f2;
      if (comp.ports.length === 2) {
        const p1 = recordPort(comp, comp.ports[0], f1);
        const p2 = recordPort(comp, comp.ports[1], -f2);
        compPorts[comp.ports[0].id] = p1;
        compPorts[comp.ports[1].id] = p2;
        effortLawMaxResidual = Math.max(
          effortLawMaxResidual,
          Math.abs(p2.effort - ratio * p1.effort),
        );
        powerW = p1.effort * p1.flow + p2.effort * p2.flow;
        powerTransferredW = Math.abs(p1.effort * p1.flow);
      } else {
        const p1Pos = recordPort(comp, comp.ports[0], f1);
        const p1Neg = recordPort(comp, comp.ports[1], -f1);
        const p2Pos = recordPort(comp, comp.ports[2], -f2);
        const p2Neg = recordPort(comp, comp.ports[3], f2);
        compPorts[comp.ports[0].id] = p1Pos;
        compPorts[comp.ports[1].id] = p1Neg;
        compPorts[comp.ports[2].id] = p2Pos;
        compPorts[comp.ports[3].id] = p2Neg;
        const dE1 = p1Pos.effort - p1Neg.effort;
        const dE2 = p2Pos.effort - p2Neg.effort;
        effortLawMaxResidual = Math.max(
          effortLawMaxResidual,
          Math.abs(dE2 - ratio * dE1),
        );
        powerW = dE1 * f1 - dE2 * f2;
        powerTransferredW = Math.abs(dE1 * f1);
      }
    }

    const powerSuppliedW = powerW < 0 ? -powerW : 0;
    const powerDissipatedW = powerW > 0 ? powerW : 0;
    totalPowerSuppliedW += powerSuppliedW;
    totalPowerDissipatedW += powerDissipatedW;

    solvedComponents[comp.id] = {
      id: comp.id,
      label: comp.label ?? comp.id,
      kind: comp.kind,
      domains: compDomains,
      powerW,
      powerSuppliedW,
      powerDissipatedW,
      powerTransferredW,
      ports: compPorts,
      ...(derivedBodies.has(comp.id)
        ? { body: derivedBodies.get(comp.id) }
        : {}),
    };
  }

  // Update spatial thermal coupling heat flows and include them in node KCL residuals.
  const clearanceByPair = new Map<string, SpatialClearanceResult>();
  for (const cl of spatialClearances) {
    clearanceByPair.set(`${cl.fromComponentId}::${cl.toComponentId}`, cl);
  }
  for (const coupling of spatialCouplings) {
    const a = nodeById.get(coupling.fromNodeId)!.index;
    const c = nodeById.get(coupling.toNodeId)!.index;
    const qFlow = (nodeEfforts[a] - nodeEfforts[c]) / coupling.resistanceKW;
    coupling.heatFlowW = qFlow;
    nodeFlowSums[a] += qFlow;
    nodeFlowSums[c] -= qFlow;
    const cl = clearanceByPair.get(
      `${coupling.fromComponentId}::${coupling.toComponentId}`,
    );
    if (cl) cl.heatFlowW = qFlow;
  }

  let maxFlowResidual = 0;
  const solvedNodes: SolvedJunctionNode[] = nodes.map((node) => {
    const residual = Math.abs(nodeFlowSums[node.index]);
    maxFlowResidual = Math.max(maxFlowResidual, residual);
    const dom = PHYSICAL_DOMAINS[node.domain];
    const effort = nodeEfforts[node.index];
    return {
      id: node.id,
      domain: node.domain,
      effortSymbol: dom.effort,
      effortUnit: effortUnitFor(node.domain),
      effort,
      quantity: effortQuantityFor(node.domain, effort),
      ports: [...node.ports],
      grounded: node.grounded,
      flowResidual: residual,
    };
  });

  const powerBalanceResidualW = Math.abs(
    totalPowerSuppliedW - totalPowerDissipatedW,
  );

  // 5b. Transient DAE integration (when `spec.transient` is defined) derived from the exact same component model!
  let transientSolution: ConservationTransientSolution | undefined;
  if (spec.transient) {
    const tr = spec.transient;
    const initMode = tr.initialMode ?? "reference";
    let initEfforts: number[];
    let initAux: number[];
    if (initMode === "steady-state") {
      initEfforts = nodeEfforts.slice();
      initAux = sol.slice(nNodes);
    } else {
      // Set each domain's nodes to its ground datum (e.g. ambient temperature for thermal, 0 V for electrical)
      const domainDatum = new Map<PhysicalDomain, number>();
      for (const entry of auxEntries) {
        if (entry.kind === "ground") {
          const dom = entry.component.ports[0].domain;
          if (!domainDatum.has(dom)) domainDatum.set(dom, entry.referenceValue);
        }
      }
      initEfforts = nodes.map((nd) => domainDatum.get(nd.domain) ?? 0);
      initAux = auxEntries.map((entry) =>
        entry.kind === "inductor" ? (entry.component.initialFlow ?? 0) : 0,
      );
      // Apply explicit capacitor initialDeltaEffort if provided
      for (const cap of capacitors) {
        if (cap.initialDeltaEffort !== undefined) {
          initEfforts[cap.nodeA] =
            initEfforts[cap.nodeB] + cap.initialDeltaEffort;
        }
      }
    }
    if (tr.initialEffortByPort) {
      for (const [ref, val] of Object.entries(tr.initialEffortByPort)) {
        const nd = portToNode.get(ref);
        if (nd) initEfforts[nd.index] = val;
      }
    }

    const integ = integrateMnaTransient(
      compiledSys,
      tr.phases,
      { efforts: initEfforts, auxFlows: initAux },
      tr.stepsPerPhase ?? 40,
    );

    const trNodes: ConservationTransientNodeSummary[] = nodes.map((nd) => {
      const vals = integ.nodeEfforts[nd.index];
      let minV = Infinity;
      let maxV = -Infinity;
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] < minV) minV = vals[i];
        if (vals[i] > maxV) maxV = vals[i];
      }
      return {
        id: nd.id,
        domain: nd.domain,
        effortUnit: effortUnitFor(nd.domain),
        ports: [...nd.ports],
        min: minV,
        max: maxV,
        end: vals[vals.length - 1],
        values: vals,
      };
    });
    const portNodes: Record<string, ConservationTransientNodeSummary> = {};
    for (const tn of trNodes) {
      for (const ref of tn.ports) portNodes[ref] = tn;
    }
    transientSolution = {
      times: integ.times,
      nodes: trNodes,
      portNodes,
      phaseBoundaries: integ.phaseBoundaries,
      maxStepResidual: integ.maxStepResidual,
    };
  }

  // 5c. Evaluate network limits across steady-state and/or transient views
  const limitChecks: ConservationLimitCheck[] = [];
  for (const lim of spec.limits ?? []) {
    const measure = lim.measure ?? "effort";
    const scope = lim.scope ?? "both";
    const sp = solvedPorts[lim.portRef];
    if (!sp) continue;
    const unit = measure === "effort" ? sp.effortUnit : sp.flowUnit;

    if (scope === "both" || scope === "steady-state") {
      const dcVal = measure === "effort" ? sp.effort : sp.flow;
      if (lim.max !== undefined) {
        const margin = lim.max - dcVal;
        limitChecks.push({
          id: `${lim.id}:dc:max`,
          label: `${lim.label} (Steady-State)`,
          portRef: lim.portRef,
          measure,
          view: "steady-state",
          boundKind: "max",
          value: dcVal,
          limit: lim.max,
          unit,
          margin,
          pass: margin >= -1e-9,
        });
      }
      if (lim.min !== undefined) {
        const margin = dcVal - lim.min;
        limitChecks.push({
          id: `${lim.id}:dc:min`,
          label: `${lim.label} (Steady-State)`,
          portRef: lim.portRef,
          measure,
          view: "steady-state",
          boundKind: "min",
          value: dcVal,
          limit: lim.min,
          unit,
          margin,
          pass: margin >= -1e-9,
        });
      }
    }

    if (
      transientSolution &&
      measure === "effort" &&
      (scope === "both" || scope === "transient")
    ) {
      const tn = transientSolution.portNodes[lim.portRef];
      if (tn) {
        if (lim.max !== undefined) {
          const margin = lim.max - tn.max;
          limitChecks.push({
            id: `${lim.id}:tr:max`,
            label: `Peak ${lim.label}`,
            portRef: lim.portRef,
            measure,
            view: "transient",
            boundKind: "max",
            value: tn.max,
            limit: lim.max,
            unit,
            margin,
            pass: margin >= -1e-9,
          });
        }
        if (lim.min !== undefined) {
          const margin = tn.min - lim.min;
          limitChecks.push({
            id: `${lim.id}:tr:min`,
            label: `Min ${lim.label}`,
            portRef: lim.portRef,
            measure,
            view: "transient",
            boundKind: "min",
            value: tn.min,
            limit: lim.min,
            unit,
            margin,
            pass: margin >= -1e-9,
          });
        }
      }
    }
  }

  // 6. Synthesize clean, acyclic, units-checked Manifold v3 equations.
  const prefix = sanitizeIdent(prefixOverride ?? spec.id);
  const synthesizedEquations = synthesizeManifoldEquations(
    prefix,
    spec,
    solvedNodes,
    solvedComponents,
    spatialClearances,
    spatialCouplings,
    {
      resistance: resolvedResistance,
      flowSource: resolvedFlowSource,
      effortSource: resolvedEffortSource,
      ratio: resolvedRatio,
      capacitance: resolvedCapacitance,
      inductance: resolvedInductance,
    },
  );

  return {
    id: spec.id,
    name: spec.name,
    temperatureUnit: tempUnit,
    nodes: solvedNodes,
    ports: solvedPorts,
    components: solvedComponents,
    spatialClearances,
    spatialCouplings,
    maxFlowResidual,
    effortLawMaxResidual,
    totalPowerSuppliedW,
    totalPowerDissipatedW,
    powerBalanceResidualW,
    nonlinearIterations: dcSolved.iterations,
    ...(transientSolution ? { transient: transientSolution } : {}),
    limitChecks,
    synthesizedEquations,
  };
}

function synthesizeManifoldEquations(
  prefix: string,
  spec: ConservationNetworkSpec,
  nodes: readonly SolvedJunctionNode[],
  components: Readonly<Record<string, SolvedComponent>>,
  spatialClearances: readonly SpatialClearanceResult[],
  spatialCouplings: readonly SpatialThermalCoupling[],
  resolved: {
    resistance: ReadonlyMap<string, number>;
    flowSource: ReadonlyMap<string, number>;
    effortSource: ReadonlyMap<string, number>;
    ratio: ReadonlyMap<string, number>;
    capacitance: ReadonlyMap<string, number>;
    inductance: ReadonlyMap<string, number>;
  },
): string[] {
  const tempUnit = spec.temperatureUnit ?? "K";
  const eqs: string[] = [];
  const nodeSym = new Map<string, string>();
  for (const node of nodes) {
    const sym = `${prefix}_${node.id}_${PHYSICAL_DOMAINS[node.domain].effort}`;
    nodeSym.set(node.id, sym);
  }

  // Track signed symbolic flow terms entering each junction node for KCL checks.
  const nodeFlowTerms = new Map<string, { sign: 1 | -1; expr: string }[]>();
  for (const node of nodes) nodeFlowTerms.set(node.id, []);

  // Track Watt-denominated supplied and dissipated power symbols for global balance.
  const suppliedPowerSyms: string[] = [];
  const dissipatedPowerSyms: string[] = [];

  // 1. Node efforts (solved junction potentials).
  for (const node of nodes) {
    const sym = nodeSym.get(node.id)!;
    eqs.push(
      `${sym} := ${formatNum(node.effort)} ${unitExprForEffort(node.domain, tempUnit)}`,
    );
  }

  // 2. Component parameters, constitutive branch flows, powers, and derived body properties.
  for (const comp of spec.components) {
    const cid = sanitizeIdent(comp.id);
    const solved = components[comp.id];

    if (comp.kind === "resistor") {
      const domain = comp.ports[0].domain;
      const dom = PHYSICAL_DOMAINS[domain];
      const p0 = solved.ports[comp.ports[0].id];
      const p1 = solved.ports[comp.ports[1].id];
      const rSym = `${prefix}_${cid}_R`;
      const fSym = `${prefix}_${cid}_${dom.flow}`;
      const e0 = nodeSym.get(p0.nodeId)!;
      const e1 = nodeSym.get(p1.nodeId)!;

      const rVal = resolved.resistance.get(comp.id) ?? comp.resistance ?? 1;
      eqs.push(
        `${rSym} := ${formatNum(rVal)} ${unitExprForResistance(domain)}`,
      );
      eqs.push(`${fSym} := (${e0} - ${e1}) / ${rSym}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: 1, expr: fSym });
      nodeFlowTerms.get(p1.nodeId)!.push({ sign: -1, expr: fSym });

      if (domain !== "thermal") {
        const pExpr = powerExprForDomain(domain, `${e0} - ${e1}`, fSym);
        if (pExpr) {
          const pSym = `${prefix}_${cid}_P`;
          eqs.push(`${pSym} := ${pExpr}`);
          dissipatedPowerSyms.push(pSym);
        }
      }
    } else if (comp.kind === "effort-source") {
      const domain = comp.ports[0].domain;
      const dom = PHYSICAL_DOMAINS[domain];
      const p0 = solved.ports[comp.ports[0].id];
      const p1 =
        comp.ports.length === 2 ? solved.ports[comp.ports[1].id] : undefined;
      const fOut = -p0.flow;
      const vSym = `${prefix}_${cid}_${dom.effort}_src`;
      const fSym = `${prefix}_${cid}_${dom.flow}`;

      const eVal = resolved.effortSource.get(comp.id) ?? comp.value ?? 0;
      const effortUnitExpr = unitExprForEffort(
        domain,
        comp.ports.length === 1 ? tempUnit : "K",
      );
      eqs.push(`${vSym} := ${formatNum(eVal)} ${effortUnitExpr}`);
      eqs.push(`${fSym} := ${formatNum(fOut)} ${unitExprForFlow(domain)}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: -1, expr: fSym });
      if (p1) nodeFlowTerms.get(p1.nodeId)!.push({ sign: 1, expr: fSym });

      const deltaE = p1
        ? `${nodeSym.get(p0.nodeId)!} - ${nodeSym.get(p1.nodeId)!}`
        : nodeSym.get(p0.nodeId)!;
      const pExpr = powerExprForDomain(domain, deltaE, fSym);
      if (pExpr && domain !== "thermal") {
        const pSym = `${prefix}_${cid}_P`;
        eqs.push(`${pSym} := ${pExpr}`);
        if (solved.powerW < 0) suppliedPowerSyms.push(pSym);
        else if (solved.powerW > 0) dissipatedPowerSyms.push(`(-(${pSym}))`);
      } else if (domain === "thermal") {
        if (solved.powerW < 0) suppliedPowerSyms.push(fSym);
        else if (solved.powerW > 0) dissipatedPowerSyms.push(`(-(${fSym}))`);
      }
    } else if (comp.kind === "flow-source") {
      const domain = comp.ports[0].domain;
      const dom = PHYSICAL_DOMAINS[domain];
      const p0 = solved.ports[comp.ports[0].id];
      const p1 =
        comp.ports.length === 2 ? solved.ports[comp.ports[1].id] : undefined;
      const fSym = `${prefix}_${cid}_${dom.flow}`;
      const fVal = resolved.flowSource.get(comp.id) ?? comp.value ?? 0;
      eqs.push(`${fSym} := ${formatNum(fVal)} ${unitExprForFlow(domain)}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: -1, expr: fSym });
      if (p1) nodeFlowTerms.get(p1.nodeId)!.push({ sign: 1, expr: fSym });

      if (domain === "thermal") {
        if (solved.powerW < 0) suppliedPowerSyms.push(fSym);
        else if (solved.powerW > 0) dissipatedPowerSyms.push(`(-(${fSym}))`);
      } else {
        const deltaE = p1
          ? `${nodeSym.get(p0.nodeId)!} - ${nodeSym.get(p1.nodeId)!}`
          : nodeSym.get(p0.nodeId)!;
        const pExpr = powerExprForDomain(domain, deltaE, fSym);
        if (pExpr) {
          const pSym = `${prefix}_${cid}_P`;
          eqs.push(`${pSym} := ${pExpr}`);
          if (solved.powerW < 0) suppliedPowerSyms.push(pSym);
          else if (solved.powerW > 0) dissipatedPowerSyms.push(`(-(${pSym}))`);
        }
      }
    } else if (comp.kind === "ground") {
      const domain = comp.ports[0].domain;
      const dom = PHYSICAL_DOMAINS[domain];
      const p0 = solved.ports[comp.ports[0].id];
      const fSym = `${prefix}_${cid}_${dom.flow}`;
      eqs.push(`${fSym} := ${formatNum(p0.flow)} ${unitExprForFlow(domain)}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: 1, expr: fSym });
      if (domain === "thermal") {
        if (solved.powerW > 0) dissipatedPowerSyms.push(fSym);
        else if (solved.powerW < 0) suppliedPowerSyms.push(`(-(${fSym}))`);
      } else if (Math.abs(solved.powerW) > 1e-12) {
        const pExpr = powerExprForDomain(domain, nodeSym.get(p0.nodeId)!, fSym);
        if (pExpr) {
          const pSym = `${prefix}_${cid}_P`;
          eqs.push(`${pSym} := ${pExpr}`);
          if (solved.powerW > 0) dissipatedPowerSyms.push(pSym);
          else suppliedPowerSyms.push(`(-(${pSym}))`);
        }
      }
    } else if (comp.kind === "transformer") {
      const d1 = comp.ports[0].domain;
      const d2 =
        comp.ports.length === 2 ? comp.ports[1].domain : comp.ports[2].domain;
      const p1Pos = solved.ports[comp.ports[0].id];
      const p1Neg =
        comp.ports.length === 4 ? solved.ports[comp.ports[1].id] : undefined;
      const p2Pos =
        comp.ports.length === 2
          ? solved.ports[comp.ports[1].id]
          : solved.ports[comp.ports[2].id];
      const p2Neg =
        comp.ports.length === 4 ? solved.ports[comp.ports[3].id] : undefined;

      const rSym = `${prefix}_${cid}_ratio`;
      const f1Sym = `${prefix}_${cid}_f1`;
      const f2Sym = `${prefix}_${cid}_f2`;
      const ratioVal = resolved.ratio.get(comp.id) ?? comp.ratio ?? 1;
      eqs.push(`${rSym} := ${formatNum(ratioVal)}`);
      eqs.push(`${f1Sym} := ${formatNum(p1Pos.flow)} ${unitExprForFlow(d1)}`);
      eqs.push(`${f2Sym} := ${formatNum(-p2Pos.flow)} ${unitExprForFlow(d2)}`);

      nodeFlowTerms.get(p1Pos.nodeId)!.push({ sign: 1, expr: f1Sym });
      if (p1Neg)
        nodeFlowTerms.get(p1Neg.nodeId)!.push({ sign: -1, expr: f1Sym });
      nodeFlowTerms.get(p2Pos.nodeId)!.push({ sign: -1, expr: f2Sym });
      if (p2Neg)
        nodeFlowTerms.get(p2Neg.nodeId)!.push({ sign: 1, expr: f2Sym });

      const dE1 = p1Neg
        ? `${nodeSym.get(p1Pos.nodeId)!} - ${nodeSym.get(p1Neg.nodeId)!}`
        : nodeSym.get(p1Pos.nodeId)!;
      const dE2 = p2Neg
        ? `${nodeSym.get(p2Pos.nodeId)!} - ${nodeSym.get(p2Neg.nodeId)!}`
        : nodeSym.get(p2Pos.nodeId)!;
      const p1Expr = powerExprForDomain(d1, dE1, f1Sym);
      const p2Expr = powerExprForDomain(d2, dE2, f2Sym);
      if (p1Expr && p2Expr && d1 !== "thermal" && d2 !== "thermal") {
        const p1Sym = `${prefix}_${cid}_P1`;
        const p2Sym = `${prefix}_${cid}_P2`;
        eqs.push(`${p1Sym} := ${p1Expr}`);
        eqs.push(`${p2Sym} := ${p2Expr}`);
        eqs.push(`${prefix}_${cid}_P_err := abs(${p1Sym} - ${p2Sym})`);
      }
    } else if (comp.kind === "nonlinear-resistor") {
      const domain = comp.ports[0].domain;
      const dom = PHYSICAL_DOMAINS[domain];
      const p0 = solved.ports[comp.ports[0].id];
      const p1 = solved.ports[comp.ports[1].id];
      const fSym = `${prefix}_${cid}_${dom.flow}`;
      eqs.push(`${fSym} := ${formatNum(p0.flow)} ${unitExprForFlow(domain)}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: 1, expr: fSym });
      nodeFlowTerms.get(p1.nodeId)!.push({ sign: -1, expr: fSym });
      if (domain !== "thermal") {
        const e0 = nodeSym.get(p0.nodeId)!;
        const e1 = nodeSym.get(p1.nodeId)!;
        const pExpr = powerExprForDomain(domain, `${e0} - ${e1}`, fSym);
        if (pExpr) {
          const pSym = `${prefix}_${cid}_P`;
          eqs.push(`${pSym} := ${pExpr}`);
          dissipatedPowerSyms.push(pSym);
        }
      }
    } else if (comp.kind === "inductor") {
      const domain = comp.ports[0].domain;
      const dom = PHYSICAL_DOMAINS[domain];
      const p0 = solved.ports[comp.ports[0].id];
      const p1 = solved.ports[comp.ports[1].id];
      const fSym = `${prefix}_${cid}_${dom.flow}`;
      eqs.push(`${fSym} := ${formatNum(p0.flow)} ${unitExprForFlow(domain)}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: 1, expr: fSym });
      nodeFlowTerms.get(p1.nodeId)!.push({ sign: -1, expr: fSym });
    } else if (comp.kind === "capacitor") {
      // DC steady-state: open circuit (flow = 0); emit storage parameter symbol
      const cVal = resolved.capacitance.get(comp.id);
      if (cVal !== undefined) {
        eqs.push(`${prefix}_${cid}_C := ${formatNum(cVal)}`);
      }
    }

    // Derived solid-body equations.
    if (comp.body) {
      const w = comp.body.width;
      const h = comp.body.height;
      const d = comp.body.depth ?? 1;
      const volSym = `${prefix}_${cid}_vol`;
      eqs.push(
        `${volSym} := ${formatNum(w)} [m] * ${formatNum(h)} [m] * ${formatNum(d)} [m]`,
      );
      if (comp.body.densityKgM3 !== undefined) {
        const massSym = `${prefix}_${cid}_mass`;
        eqs.push(
          `${massSym} := ${volSym} * (${formatNum(comp.body.densityKgM3)} [kg] / [m]^3)`,
        );
        eqs.push(
          `${prefix}_${cid}_Ixx := ${massSym} * ((${formatNum(h)} [m])^2 + (${formatNum(d)} [m])^2) / 12`,
        );
        eqs.push(
          `${prefix}_${cid}_Iyy := ${massSym} * ((${formatNum(w)} [m])^2 + (${formatNum(d)} [m])^2) / 12`,
        );
        eqs.push(
          `${prefix}_${cid}_Izz := ${massSym} * ((${formatNum(w)} [m])^2 + (${formatNum(h)} [m])^2) / 12`,
        );
        if (comp.body.specificHeatJKgK !== undefined) {
          eqs.push(
            `${prefix}_${cid}_C_th := ${massSym} * (${formatNum(comp.body.specificHeatJKgK)} [J] / ([kg] * [K]))`,
          );
        }
      }
    }
  }

  // 3. Spatial clearance gates & auto-proximity thermal coupling equations.
  for (const cl of spatialClearances) {
    const a = sanitizeIdent(cl.fromComponentId);
    const b = sanitizeIdent(cl.toComponentId);
    const gapSym = `${prefix}_gap_${a}_${b}`;
    eqs.push(`${gapSym} := ${formatNum(cl.gapM)} [m]`);
    eqs.push(`${gapSym} >= ${formatNum(cl.minClearanceM)} [m]`);
  }

  for (const coupling of spatialCouplings) {
    const a = sanitizeIdent(coupling.fromComponentId);
    const b = sanitizeIdent(coupling.toComponentId);
    const rSym = `${prefix}_R_prox_${a}_${b}`;
    const qSym = `${prefix}_Q_prox_${a}_${b}`;
    const eA = nodeSym.get(coupling.fromNodeId)!;
    const eB = nodeSym.get(coupling.toNodeId)!;
    eqs.push(
      `${rSym} := (${formatNum(coupling.effectiveGapM)} [m]) / ((${formatNum(coupling.airConductivityWMK)} [W] / ([m] * [K])) * (${formatNum(coupling.facingAreaM2)} [m]^2))`,
    );
    eqs.push(`${qSym} := (${eA} - ${eB}) / ${rSym}`);
    nodeFlowTerms.get(coupling.fromNodeId)!.push({ sign: 1, expr: qSym });
    nodeFlowTerms.get(coupling.toNodeId)!.push({ sign: -1, expr: qSym });
  }

  // 4. Kirchhoff flow-conservation check on every junction node.
  for (const node of nodes) {
    const terms = nodeFlowTerms.get(node.id) ?? [];
    if (!terms.length) continue;
    const sumExpr = terms
      .map((t, i) => {
        if (i === 0) return t.sign === 1 ? t.expr : `-${t.expr}`;
        return t.sign === 1 ? `+ ${t.expr}` : `- ${t.expr}`;
      })
      .join(" ");
    eqs.push(`${prefix}_kcl_${node.id} := abs(${sumExpr})`);
  }

  // 5. Global Watt power-balance verification (when power-denominated domains are present).
  if (suppliedPowerSyms.length > 0 && dissipatedPowerSyms.length > 0) {
    const supSym = `${prefix}_P_supplied`;
    const disSym = `${prefix}_P_dissipated`;
    eqs.push(`${supSym} := ${suppliedPowerSyms.join(" + ")}`);
    eqs.push(`${disSym} := ${dissipatedPowerSyms.join(" + ")}`);
    eqs.push(`${prefix}_P_balance_err := abs(${supSym} - ${disSym})`);
  }

  return eqs;
}

function uniqueModelId(page: Page, base: string): string {
  const slug = base
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  const root = `conservation-${slug || "network"}`.slice(0, 88);
  const existing = new Set((page.models ?? []).map((m) => m.id));
  if (!existing.has(root)) return root;
  let suffix = 2;
  while (existing.has(`${root}-${suffix}`)) suffix++;
  return `${root}-${suffix}`;
}

function uniquePrefix(page: Page, requested: string): string {
  const base = sanitizeIdent(requested);
  const used = new Set(Object.keys(project(page).sources));
  const collides = (candidate: string) =>
    [...used].some((sym) => sym.startsWith(`${candidate}_`));
  if (!collides(base)) return base;
  let suffix = 2;
  while (collides(`${base}${suffix}`)) suffix++;
  return `${base}${suffix}`;
}

/** Compile a typed physical conservation network and materialize its derived
 * Kirchhoff equations, body properties, clearance constraints, and solved quantities
 * as a validated `NestedModel` inside a live `RegionSession` (single Undo transaction). */
export function materializeConservationNetwork(
  session: RegionSession,
  spec: ConservationNetworkSpec,
  options: { at?: Point; prefix?: string } = {},
): MaterializedConservationNetwork {
  const prefix = uniquePrefix(session.state, options.prefix ?? spec.id);
  const solution = compileAndSolveConservationNetwork(spec, prefix, {
    page: session.state,
  });
  const modelName = spec.name.trim().slice(0, 80) || "Conservation Network";
  const anchor: Point = options.at ?? {
    x: session.state.origin.x,
    y: session.state.origin.y,
  };

  return session.atomic((staged) => {
    const modelId = uniqueModelId(staged.state, spec.id);
    const regionIds: string[] = [];

    for (let i = 0; i < solution.synthesizedEquations.length; i++) {
      const text = solution.synthesizedEquations[i];
      const pos: Point = { x: anchor.x, y: anchor.y + i * 54 };
      const id = staged.create(pos);
      const written = staged.write(id, text);
      if (!written.ok) {
        throw Error(
          `Failed to materialize conservation equation "${text}": ${written.error ?? "unknown error"}`,
        );
      }
      regionIds.push(id);
    }

    const boundary = modelBoundary(staged.state, regionIds);
    const foldedOutputs = defaultFoldedOutputs(staged.state, regionIds);
    const inputs = boundary.inputs;
    const outputs = foldedOutputs.length ? foldedOutputs : boundary.outputs;

    const model: NestedModel = {
      id: modelId,
      name: modelName,
      members: regionIds,
      inputs,
      outputs,
      presentation: {
        icon: "workflow",
        shape: "frame",
        description:
          `Typed conservation network (${spec.components.length} components, ${solution.nodes.length} junctions)`.slice(
            0,
            160,
          ),
        ...(outputs[0] ? { primaryOutput: outputs[0] } : {}),
        ...(inputs[0] ? { exploreInput: inputs[0] } : {}),
      },
    };

    staged.createWorksheetModel(model, anchor, !options.at);

    const projected = project(staged.state);
    for (const id of regionIds) {
      const err = projected.errors.get(id);
      if (err) {
        const text = staged.state.regions.find((r) => r.id === id)?.text ?? id;
        throw Error(
          `Materialized conservation equation failed evaluation ("${text}"): ${err}`,
        );
      }
    }

    return {
      modelId,
      name: modelName,
      prefix,
      regionIds,
      inputs,
      outputs,
      equations: [...solution.synthesizedEquations],
      solution,
    };
  });
}
