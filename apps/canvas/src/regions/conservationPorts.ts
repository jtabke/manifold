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
import type { Page, Point, RegionSession } from "./document.ts";
import {
  defaultFoldedOutputs,
  modelBoundary,
  type NestedModel,
} from "./models.ts";
import { solveLinearSystem } from "./solverMath.ts";
import { project } from "./worksheetProjection.ts";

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
  value: number;
};

export type FlowSourceComponentSpec = ConservationComponentBase & {
  kind: "flow-source";
  /** Injected flow leaving port 0 (and returning into port 1 if 2-port) in domain flowUnit. */
  value: number;
};

export type ResistorComponentSpec = ConservationComponentBase & {
  kind: "resistor";
  /** Positive linear resistance R > 0 in effortUnit / flowUnit (`e_a - e_b = R * f`). */
  resistance: number;
};

export type TransformerComponentSpec = ConservationComponentBase & {
  kind: "transformer";
  /** Power-conserving transducer ratio (`e_2 = ratio * e_1`, `f_1 = ratio * f_2`, `ratio != 0`). */
  ratio: number;
};

export type GroundComponentSpec = ConservationComponentBase & {
  kind: "ground";
  /** Reference datum effort in domain effortUnit (defaults to 0). */
  referenceValue?: number;
};

export type ConservationComponentSpec =
  | EffortSourceComponentSpec
  | FlowSourceComponentSpec
  | ResistorComponentSpec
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

export type ConservationNetworkSpec = {
  id: string;
  name: string;
  components: readonly ConservationComponentSpec[];
  connections: readonly ConservationConnection[];
  autoSpatialCoupling?: AutoSpatialCouplingSpec;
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

export type ConservationNetworkSolution = {
  id: string;
  name: string;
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

const VALID_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const VALID_KINDS = new Set<ConservationComponentSpec["kind"]>([
  "effort-source",
  "flow-source",
  "resistor",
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

function unitExprForEffort(domain: PhysicalDomain): string {
  switch (domain) {
    case "thermal":
      return "[K]";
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
  const Ixx =
    massKg !== undefined
      ? (massKg * (height * height + depth * depth)) / 12
      : undefined;
  const Iyy =
    massKg !== undefined
      ? (massKg * (width * width + depth * depth)) / 12
      : undefined;
  const Izz =
    massKg !== undefined
      ? (massKg * (width * width + height * height)) / 12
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
    ...(Ixx !== undefined ? { Ixx, Iyy, Izz } : {}),
    quantities: {
      volume: scientificQuantity(volumeM3, "m^3"),
      ...(massKg !== undefined
        ? { mass: scientificQuantity(massKg, "kg") }
        : {}),
      ...(thermalCapJK !== undefined
        ? { thermalCap: scientificQuantity(thermalCapJK, "J/K") }
        : {}),
      ...(Ixx !== undefined
        ? {
            Ixx: scientificQuantity(Ixx, "kg*m^2"),
            Iyy: scientificQuantity(Iyy!, "kg*m^2"),
            Izz: scientificQuantity(Izz!, "kg*m^2"),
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
        `Unsupported component kind "${String((comp as { kind?: unknown }).kind)}" on "${comp.id}".`,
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
        assertFinite(comp.value, `${comp.id}.value`);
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
        assertFinite(comp.value, `${comp.id}.value`);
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
        assertPositive(comp.resistance, `${comp.id}.resistance`);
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
        const ratio = assertFinite(comp.ratio, `${comp.id}.ratio`);
        if (ratio === 0)
          throw Error(`Transformer "${comp.id}.ratio" must be non-zero.`);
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

  return {
    ok: true,
    componentCount: spec.components.length,
    portCount: portLookup.size,
    connectionCount: spec.connections.length,
    domains: [...domains],
  };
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
    }
  | {
      kind: "transformer";
      component: TransformerComponentSpec;
      auxIndex: number;
      p1Pos: number;
      p1Neg?: number;
      p2Pos: number;
      p2Neg?: number;
    };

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

/** Compile a typed conservation network into MNA / Bond-Graph Kirchhoff equations,
 * apply optional spatial-proximity thermal auto-coupling & clearance checks, solve
 * to machine precision via `solveLinearSystem`, verify global flow/power conservation
 * residuals, and synthesize live Manifold v3 equations. */
export function compileAndSolveConservationNetwork(
  spec: ConservationNetworkSpec,
  prefixOverride?: string,
): ConservationNetworkSolution {
  validateConservationNetwork(spec);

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

  // 4. Assemble exact Modified Nodal Analysis (MNA) / Bond-Graph linear system A * x = b.
  const nNodes = nodes.length;
  const auxEntries: AuxEntry[] = [];
  for (const comp of spec.components) {
    if (comp.kind === "ground") {
      const nodeIndex = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      auxEntries.push({
        kind: "ground",
        component: comp,
        auxIndex: nNodes + auxEntries.length,
        nodeIndex,
        referenceValue: comp.referenceValue ?? 0,
      });
    } else if (comp.kind === "effort-source") {
      const posNode = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const negNode =
        comp.ports.length === 2
          ? portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index
          : undefined;
      auxEntries.push({
        kind: "effort-source",
        component: comp,
        auxIndex: nNodes + auxEntries.length,
        posNode,
        negNode,
      });
    } else if (comp.kind === "transformer") {
      if (comp.ports.length === 2) {
        const p1Pos = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
        const p2Pos = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
        auxEntries.push({
          kind: "transformer",
          component: comp,
          auxIndex: nNodes + auxEntries.length,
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
          p1Pos,
          p1Neg,
          p2Pos,
          p2Neg,
        });
      }
    }
  }

  const size = nNodes + auxEntries.length;
  const A: number[][] = Array.from({ length: size }, () =>
    new Array<number>(size).fill(0),
  );
  const b = new Array<number>(size).fill(0);

  // Stamp resistors and flow sources into node KCL rows.
  for (const comp of spec.components) {
    if (comp.kind === "resistor") {
      const a = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const c = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const g = 1 / comp.resistance;
      A[a][a] += g;
      A[a][c] -= g;
      A[c][a] -= g;
      A[c][c] += g;
    } else if (comp.kind === "flow-source") {
      const a = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      // Flow leaves port 0 into node a -> f_a = -value -> RHS += value.
      b[a] += comp.value;
      if (comp.ports.length === 2) {
        const c = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
        // Flow enters port 1 from node c -> f_c = +value -> RHS -= value.
        b[c] -= comp.value;
      }
    }
  }

  // Stamp virtual spatial-proximity thermal resistors.
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  for (const coupling of spatialCouplings) {
    const a = nodeById.get(coupling.fromNodeId)!.index;
    const c = nodeById.get(coupling.toNodeId)!.index;
    const g = 1 / coupling.resistanceKW;
    A[a][a] += g;
    A[a][c] -= g;
    A[c][a] -= g;
    A[c][c] += g;
  }

  // Stamp ground, effort-source, and transformer constraints + branch flows.
  for (const entry of auxEntries) {
    const k = entry.auxIndex;
    if (entry.kind === "ground") {
      A[entry.nodeIndex][k] += 1;
      A[k][entry.nodeIndex] = 1;
      b[k] = entry.referenceValue;
    } else if (entry.kind === "effort-source") {
      A[entry.posNode][k] -= 1;
      A[k][entry.posNode] = 1;
      if (entry.negNode !== undefined) {
        A[entry.negNode][k] += 1;
        A[k][entry.negNode] = -1;
      }
      b[k] = entry.component.value;
    } else if (entry.kind === "transformer") {
      const r = entry.component.ratio;
      // Primary port flows: +r * f2 at p1+, -r * f2 at p1-
      // Secondary port flows: -f2 at p2+, +f2 at p2-
      // Effort law: (e_p2+ - e_p2-) - r * (e_p1+ - e_p1-) = 0
      A[entry.p1Pos][k] += r;
      A[k][entry.p1Pos] = -r;
      if (entry.p1Neg !== undefined) {
        A[entry.p1Neg][k] -= r;
        A[k][entry.p1Neg] = r;
      }
      A[entry.p2Pos][k] -= 1;
      A[k][entry.p2Pos] = 1;
      if (entry.p2Neg !== undefined) {
        A[entry.p2Neg][k] += 1;
        A[k][entry.p2Neg] = -1;
      }
      b[k] = 0;
    }
  }

  const sol = solveLinearSystem(A, b);
  if (!sol) {
    throw Error(
      "Conservation network MNA system is singular: ensure every disconnected domain island has a ground reference and there are no conflicting effort sources or ungrounded loops.",
    );
  }

  // 5. Extract solved node efforts, port efforts/flows, and verify exact conservation laws.
  const nodeEfforts = sol.slice(0, nNodes);
  const auxByCompId = new Map<string, AuxEntry>(
    auxEntries.map((entry) => [entry.component.id, entry]),
  );

  const solvedPorts: Record<string, SolvedPort> = {};
  const nodeFlowSums = new Array<number>(nNodes).fill(0);
  let effortLawMaxResidual = 0;

  const recordPort = (
    comp: ConservationComponentSpec,
    port: ConservationPortSpec,
    flow: number,
  ): SolvedPort => {
    const ref = `${comp.id}.${port.id}`;
    const node = portToNode.get(ref)!;
    const effort = nodeEfforts[node.index];
    const dom = PHYSICAL_DOMAINS[port.domain];
    nodeFlowSums[node.index] += flow;
    const solved: SolvedPort = {
      ref,
      componentId: comp.id,
      portId: port.id,
      domain: port.domain,
      nodeId: node.id,
      effort,
      effortUnit: dom.effortUnit,
      effortQuantity: scientificQuantity(effort, dom.effortUnit),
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
      const p = recordPort(comp, comp.ports[0], fGnd);
      compPorts[comp.ports[0].id] = p;
      effortLawMaxResidual = Math.max(
        effortLawMaxResidual,
        Math.abs(p.effort - (comp.referenceValue ?? 0)),
      );
      powerW = allThermal ? p.flow : p.effort * p.flow;
    } else if (comp.kind === "effort-source") {
      const entry = auxByCompId.get(comp.id)!;
      const fOut = sol[entry.auxIndex];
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
        Math.abs(deltaE - comp.value),
      );
      powerW = allThermal
        ? Object.values(compPorts).reduce((s, p) => s + p.flow, 0)
        : Object.values(compPorts).reduce((s, p) => s + p.effort * p.flow, 0);
      powerTransferredW = Math.abs(powerW);
    } else if (comp.kind === "flow-source") {
      const p0 = recordPort(comp, comp.ports[0], -comp.value);
      compPorts[comp.ports[0].id] = p0;
      if (comp.ports.length === 2) {
        const p1 = recordPort(comp, comp.ports[1], comp.value);
        compPorts[comp.ports[1].id] = p1;
      }
      powerW = allThermal
        ? Object.values(compPorts).reduce((s, p) => s + p.flow, 0)
        : Object.values(compPorts).reduce((s, p) => s + p.effort * p.flow, 0);
      powerTransferredW = Math.abs(powerW);
    } else if (comp.kind === "resistor") {
      const nA = portToNode.get(`${comp.id}.${comp.ports[0].id}`)!.index;
      const nB = portToNode.get(`${comp.id}.${comp.ports[1].id}`)!.index;
      const deltaE = nodeEfforts[nA] - nodeEfforts[nB];
      const flow = deltaE / comp.resistance;
      const p0 = recordPort(comp, comp.ports[0], flow);
      const p1 = recordPort(comp, comp.ports[1], -flow);
      compPorts[comp.ports[0].id] = p0;
      compPorts[comp.ports[1].id] = p1;
      effortLawMaxResidual = Math.max(
        effortLawMaxResidual,
        Math.abs(deltaE - comp.resistance * flow),
      );
      if (allThermal) {
        // Heat is conserved across a thermal resistor (Q_in + Q_out = 0).
        powerW = p0.flow + p1.flow;
        powerTransferredW = Math.abs(flow);
      } else {
        powerW = p0.effort * p0.flow + p1.effort * p1.flow;
        powerTransferredW = Math.abs(powerW);
      }
    } else if (comp.kind === "transformer") {
      const entry = auxByCompId.get(comp.id)!;
      const f2 = sol[entry.auxIndex];
      const f1 = comp.ratio * f2;
      if (comp.ports.length === 2) {
        const p1 = recordPort(comp, comp.ports[0], f1);
        const p2 = recordPort(comp, comp.ports[1], -f2);
        compPorts[comp.ports[0].id] = p1;
        compPorts[comp.ports[1].id] = p2;
        effortLawMaxResidual = Math.max(
          effortLawMaxResidual,
          Math.abs(p2.effort - comp.ratio * p1.effort),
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
          Math.abs(dE2 - comp.ratio * dE1),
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
      effortUnit: dom.effortUnit,
      effort,
      quantity: scientificQuantity(effort, dom.effortUnit),
      ports: [...node.ports],
      grounded: node.grounded,
      flowResidual: residual,
    };
  });

  const powerBalanceResidualW = Math.abs(
    totalPowerSuppliedW - totalPowerDissipatedW,
  );

  // 6. Synthesize clean, acyclic, units-checked Manifold v3 equations.
  const prefix = sanitizeIdent(prefixOverride ?? spec.id);
  const synthesizedEquations = synthesizeManifoldEquations(
    prefix,
    spec,
    solvedNodes,
    solvedComponents,
    spatialClearances,
    spatialCouplings,
  );

  return {
    id: spec.id,
    name: spec.name,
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
): string[] {
  const eqs: string[] = [];
  const nodeSym = new Map<string, string>();
  for (const node of nodes) {
    const sym = `${prefix}_${node.id}_${PHYSICAL_DOMAINS[node.domain].effort}`;
    nodeSym.set(node.id, sym);
  }

  // Track signed symbolic flow terms entering each junction node for KCL checks.
  const nodeFlowTerms = new Map<
    string,
    { sign: 1 | -1; expr: string; domain: PhysicalDomain }[]
  >();
  for (const node of nodes) nodeFlowTerms.set(node.id, []);

  // Track Watt-denominated supplied and dissipated power symbols for global balance.
  const suppliedPowerSyms: string[] = [];
  const dissipatedPowerSyms: string[] = [];

  // 1. Node efforts (solved junction potentials).
  for (const node of nodes) {
    const sym = nodeSym.get(node.id)!;
    eqs.push(
      `${sym} := ${formatNum(node.effort)} ${unitExprForEffort(node.domain)}`,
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

      eqs.push(
        `${rSym} := ${formatNum(comp.resistance)} ${unitExprForResistance(domain)}`,
      );
      eqs.push(`${fSym} := (${e0} - ${e1}) / ${rSym}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: 1, expr: fSym, domain });
      nodeFlowTerms.get(p1.nodeId)!.push({ sign: -1, expr: fSym, domain });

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

      eqs.push(
        `${vSym} := ${formatNum(comp.value)} ${unitExprForEffort(domain)}`,
      );
      eqs.push(`${fSym} := ${formatNum(fOut)} ${unitExprForFlow(domain)}`);
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: -1, expr: fSym, domain });
      if (p1)
        nodeFlowTerms.get(p1.nodeId)!.push({ sign: 1, expr: fSym, domain });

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
      eqs.push(
        `${fSym} := ${formatNum(comp.value)} ${unitExprForFlow(domain)}`,
      );
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: -1, expr: fSym, domain });
      if (p1)
        nodeFlowTerms.get(p1.nodeId)!.push({ sign: 1, expr: fSym, domain });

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
      nodeFlowTerms.get(p0.nodeId)!.push({ sign: 1, expr: fSym, domain });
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
      eqs.push(`${rSym} := ${formatNum(comp.ratio)}`);
      eqs.push(`${f1Sym} := ${formatNum(p1Pos.flow)} ${unitExprForFlow(d1)}`);
      eqs.push(`${f2Sym} := ${formatNum(-p2Pos.flow)} ${unitExprForFlow(d2)}`);

      nodeFlowTerms
        .get(p1Pos.nodeId)!
        .push({ sign: 1, expr: f1Sym, domain: d1 });
      if (p1Neg)
        nodeFlowTerms
          .get(p1Neg.nodeId)!
          .push({ sign: -1, expr: f1Sym, domain: d1 });
      nodeFlowTerms
        .get(p2Pos.nodeId)!
        .push({ sign: -1, expr: f2Sym, domain: d2 });
      if (p2Neg)
        nodeFlowTerms
          .get(p2Neg.nodeId)!
          .push({ sign: 1, expr: f2Sym, domain: d2 });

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
    nodeFlowTerms
      .get(coupling.fromNodeId)!
      .push({ sign: 1, expr: qSym, domain: "thermal" });
    nodeFlowTerms
      .get(coupling.toNodeId)!
      .push({ sign: -1, expr: qSym, domain: "thermal" });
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
  const solution = compileAndSolveConservationNetwork(spec, prefix);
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
