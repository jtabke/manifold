/** Sanctioned, typed, unit-checked, content-addressed External Compute Node contract.
 *
 * Connects trusted external solvers (SciPy, CoolProp, SPICE, CadQuery, local Python
 * workers) into Manifold while preserving strict trust boundaries:
 * - No auto-execution on open: `allowExecution` defaults to `false`.
 * - Trusted adapters are registered explicitly by the host, never loaded from
 *   untrusted `.manifold` workspace files.
 * - All inputs and outputs are strictly dimension-checked against Manifold's
 *   SI `Quantity` system before and after executor invocation.
 * - Every invocation produces an immutable, content-addressed `ExternalComputeReceipt`
 *   with `physicalValidity: "not-assessed"`.
 */

import { immutable } from "../notebook/immutable.ts";
import { same, type Dimension, type Quantity } from "../notebook/math.ts";
import { canonicalUnit, scientificQuantity } from "../notebook/scientific.ts";
import {
  ADAPTER_ID_PATTERN,
  MAX_EXTERNAL_PAYLOAD_BYTES,
  PORT_NAME_PATTERN,
  canonicalJson,
} from "./externalComputeNode.ts";

export {
  MAX_EXTERNAL_PAYLOAD_BYTES,
  canonicalJson,
  computeNodeInputKey,
  evaluateExternalNodeStatus,
  externalNodeReferences,
  validateExternalNodeSpec,
  type ExternalComputeCachedReceipt,
  type ExternalComputeNodeSpec,
  type ExternalNodeState,
  type ExternalNodeStatus,
} from "./externalComputeNode.ts";

export const EXTERNAL_COMPUTE_PROTOCOL_VERSION = 1 as const;
export const DEFAULT_EXTERNAL_TIMEOUT_MS = 10_000;
export const MAX_EXTERNAL_TIMEOUT_MS = 3_600_000;
export const DEFAULT_RECEIPT_CACHE_SIZE = 256;
export const MAX_EXTERNAL_VECTOR_LENGTH = 65_536;

export type ExternalPortKind = "scalar" | "vector" | "file" | "field";

export type ExternalFileValue = Readonly<{
  kind: "file";
  artifactId: string;
  filename: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
}>;

export type ExternalFieldSummary = Readonly<{
  min: number;
  max: number;
  mean: number;
  l2Norm: number;
  count: number;
}>;

export type ExternalFieldValue = Readonly<{
  kind: "field";
  artifactId: string;
  shape: readonly number[];
  dtype: "float32" | "float64";
  unit: string;
  sizeBytes: number;
  sha256: string;
  summary: ExternalFieldSummary;
  preview?: readonly number[];
}>;

export type ExternalPortSpec = Readonly<{
  name: string;
  unit: string;
  description?: string;
  min?: number;
  max?: number;
  kind?: ExternalPortKind;
  optional?: boolean;
  default?: number | readonly number[];
}>;

export type ExternalAdapterSpec = Readonly<{
  id: string;
  version: string;
  label: string;
  description?: string;
  inputs: readonly ExternalPortSpec[];
  outputs: readonly ExternalPortSpec[];
  deterministic?: boolean;
  timeoutMs?: number;
}>;

export type ExternalComputeValue =
  | Quantity
  | readonly number[]
  | ExternalFileValue
  | ExternalFieldValue;
export type ExternalRawValue =
  | number
  | readonly number[]
  | ExternalFileValue
  | ExternalFieldValue;

export type ExternalComputeRequest = Readonly<{
  adapterId: string;
  adapterVersion: string;
  inputs: Readonly<Record<string, ExternalComputeValue>>;
  /** Resolved content-addressed artifact handles for non-scalar data input ports. */
  dataInputs?: Readonly<Record<string, string>>;
  options?: Readonly<Record<string, unknown>>;
}>;

export type ExternalComputeStatus = "ok" | "error" | "timeout" | "rejected";

export type ExternalComputeReceipt = Readonly<{
  protocolVersion: 1;
  requestKey: string;
  adapterId: string;
  adapterVersion: string;
  adapterDigest: string;
  status: ExternalComputeStatus;
  outputs?: Readonly<Record<string, ExternalComputeValue>>;
  diagnostics?: readonly string[];
  /** Implementation that produced the outputs, when the adapter has several. */
  backend?: string;
  /** Why the preferred implementation was not used. */
  substituted?: string;
  elapsedMs: number;
  cached: boolean;
  executedAt: string;
  physicalValidity: "not-assessed";
}>;

export type ExternalExecutorResult = Readonly<{
  outputs: Readonly<Record<string, ExternalRawValue | Quantity>>;
  diagnostics?: readonly string[];
  adapterDigest?: string;
  backend?: string;
  substituted?: string;
}>;

export type ExternalExecutorContext = Readonly<{
  spec: ExternalAdapterSpec;
  inputs: Readonly<Record<string, ExternalRawValue>>;
  options: Readonly<Record<string, unknown>>;
  signal: AbortSignal;
  timeoutMs: number;
}>;

export type ExternalExecutor = (
  context: ExternalExecutorContext,
) => Promise<ExternalExecutorResult> | ExternalExecutorResult;

export type ExternalAdapterTransport =
  | "builtin-ts"
  | "subprocess-python"
  | "custom";

export type ExternalAdapterRegistration = Readonly<{
  spec: ExternalAdapterSpec;
  executor: ExternalExecutor;
  adapterDigest?: string;
  transport?: ExternalAdapterTransport;
}>;

export type ExternalExecuteOptions = Readonly<{
  /** Must be explicitly `true` to permit execution. Defaults to `false`. */
  allowExecution?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  bypassCache?: boolean;
}>;

export type ExternalAdapterCapability = Readonly<{
  spec: ExternalAdapterSpec;
  adapterDigest: string;
  transport: ExternalAdapterTransport;
  physicalValidity: "not-assessed";
}>;

export type ExternalCapabilitiesSnapshot = Readonly<{
  protocolVersion: 1;
  executionRequiresOptIn: true;
  cacheCapacity: number;
  cacheSize: number;
  limits: Readonly<{
    maxVectorLength: number;
    maxPayloadBytes: number;
    maxTimeoutMs: number;
  }>;
  adapters: readonly ExternalAdapterCapability[];
}>;

export type ValidationResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; diagnostics: readonly string[] }>;

type FrozenPortMeta = Readonly<{
  spec: ExternalPortSpec;
  kind: ExternalPortKind;
  unitQuantity: Quantity;
}>;

type RegisteredEntry = Readonly<{
  spec: ExternalAdapterSpec;
  executor: ExternalExecutor;
  transport: ExternalAdapterTransport;
  explicitDigest?: string;
  inputPorts: ReadonlyMap<string, FrozenPortMeta>;
  outputPorts: ReadonlyMap<string, FrozenPortMeta>;
}>;

// ---------------------------------------------------------------------------
// SHA-256 content addressing
// ---------------------------------------------------------------------------

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function isQuantity(value: unknown): value is Quantity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as { value?: unknown; dimension?: unknown };
  if (typeof candidate.value !== "number") return false;
  if (!Array.isArray(candidate.dimension) || candidate.dimension.length < 4) {
    return false;
  }
  return candidate.dimension.every(
    (entry) => typeof entry === "number" && Number.isFinite(entry),
  );
}

function normalizeDimensionKey(dimension: Dimension): number[] {
  const copy = Array.from(dimension, (d) => (Math.abs(d) < 1e-12 ? 0 : d));
  while (copy.length > 4 && copy[copy.length - 1] === 0) copy.pop();
  return copy;
}

function canonicalizeInputValue(value: ExternalComputeValue): unknown {
  if (Array.isArray(value)) {
    return { kind: "vector", values: Array.from(value) };
  }
  if (isQuantity(value)) {
    return {
      kind: "quantity",
      value: Object.is(value.value, -0) ? 0 : value.value,
      dimension: normalizeDimensionKey(value.dimension),
      ...(value.absolute ? { absolute: true } : {}),
    };
  }
  return value;
}

export async function computeAdapterDigest(
  spec: ExternalAdapterSpec,
  implementationDigest = "spec-only",
): Promise<string> {
  const canonical = canonicalJson({
    protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
    spec,
    implementationDigest,
  });
  return sha256Hex(canonical);
}

export async function computeRequestKey(
  spec: ExternalAdapterSpec,
  inputs: Readonly<Record<string, ExternalComputeValue>>,
  options?: Readonly<Record<string, unknown>>,
  adapterDigest?: string,
): Promise<string> {
  const digest = adapterDigest ?? (await computeAdapterDigest(spec));
  const canonicalInputs: Record<string, unknown> = {};
  for (const key of Object.keys(inputs).sort()) {
    canonicalInputs[key] = canonicalizeInputValue(inputs[key]!);
  }
  const payload = canonicalJson({
    protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
    adapterId: spec.id,
    adapterVersion: spec.version,
    adapterDigest: digest,
    inputs: canonicalInputs,
    options: options ?? {},
  });
  return sha256Hex(payload);
}

// ---------------------------------------------------------------------------
// Port & Adapter validation + unit conversion
// ---------------------------------------------------------------------------

function normalizeUnitAlias(unit: string): string {
  // Base Henry (H) and Farad (F) aliases in terms of Manifold's scientific units.
  if (unit === "H") return "ohm*s";
  if (unit === "F") return "s/ohm";
  return unit;
}

function resolvePortUnit(unit: string, portName: string): Quantity {
  try {
    return scientificQuantity(1, normalizeUnitAlias(unit));
  } catch (error) {
    throw new Error(
      `Invalid unit '${unit}' on port '${portName}': ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function freezeQuantity(q: Quantity): Quantity {
  const dim: Dimension = Object.freeze<Dimension>([
    q.dimension[0],
    q.dimension[1],
    q.dimension[2],
    q.dimension[3],
    ...q.dimension.slice(4),
  ]);
  return Object.freeze({
    value: Object.is(q.value, -0) ? 0 : q.value,
    dimension: dim,
    ...(q.absolute ? { absolute: true } : {}),
  });
}

function compilePorts(
  ports: readonly ExternalPortSpec[],
  role: "input" | "output",
): ReadonlyMap<string, FrozenPortMeta> {
  const map = new Map<string, FrozenPortMeta>();
  for (const port of ports) {
    if (!PORT_NAME_PATTERN.test(port.name)) {
      throw new Error(`Invalid ${role} port name '${port.name}'`);
    }
    if (map.has(port.name)) {
      throw new Error(`Duplicate ${role} port '${port.name}'`);
    }
    const kind: ExternalPortKind = port.kind ?? "scalar";
    if (
      kind !== "scalar" &&
      kind !== "vector" &&
      kind !== "file" &&
      kind !== "field"
    ) {
      throw new Error(
        `Unsupported port kind '${String(kind)}' on '${port.name}'`,
      );
    }
    if (port.min !== undefined && !Number.isFinite(port.min)) {
      throw new Error(`Non-finite min bound on ${role} port '${port.name}'`);
    }
    if (port.max !== undefined && !Number.isFinite(port.max)) {
      throw new Error(`Non-finite max bound on ${role} port '${port.name}'`);
    }
    if (
      port.min !== undefined &&
      port.max !== undefined &&
      port.min > port.max
    ) {
      throw new Error(
        `Port '${port.name}' min (${port.min}) exceeds max (${port.max})`,
      );
    }
    const unitQuantity = resolvePortUnit(port.unit, port.name);
    map.set(
      port.name,
      Object.freeze({
        spec: immutable({ ...port, kind }),
        kind,
        unitQuantity: freezeQuantity(unitQuantity),
      }),
    );
  }
  return map;
}

export function validateAdapterSpec(spec: ExternalAdapterSpec): {
  spec: ExternalAdapterSpec;
  inputPorts: ReadonlyMap<string, FrozenPortMeta>;
  outputPorts: ReadonlyMap<string, FrozenPortMeta>;
} {
  if (!spec || typeof spec !== "object") {
    throw new Error("Adapter spec must be an object");
  }
  if (!ADAPTER_ID_PATTERN.test(spec.id)) {
    throw new Error(`Invalid adapter id '${String(spec.id)}'`);
  }
  if (typeof spec.version !== "string" || spec.version.trim().length === 0) {
    throw new Error(`Invalid adapter version '${String(spec.version)}'`);
  }
  if (typeof spec.label !== "string" || spec.label.trim().length === 0) {
    throw new Error(`Invalid adapter label for '${spec.id}'`);
  }
  if (!Array.isArray(spec.inputs) || !Array.isArray(spec.outputs)) {
    throw new Error(
      `Adapter '${spec.id}' must define input and output port arrays`,
    );
  }
  const timeoutMs = spec.timeoutMs ?? DEFAULT_EXTERNAL_TIMEOUT_MS;
  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs < 10 ||
    timeoutMs > MAX_EXTERNAL_TIMEOUT_MS
  ) {
    throw new Error(
      `Adapter '${spec.id}' timeoutMs must be within [10, ${MAX_EXTERNAL_TIMEOUT_MS}]`,
    );
  }
  const inputPorts = compilePorts(spec.inputs, "input");
  const outputPorts = compilePorts(spec.outputs, "output");
  const frozenSpec: ExternalAdapterSpec = immutable({
    id: spec.id,
    version: spec.version,
    label: spec.label,
    ...(spec.description !== undefined
      ? { description: spec.description }
      : {}),
    inputs: [...inputPorts.values()].map((m) => m.spec),
    outputs: [...outputPorts.values()].map((m) => m.spec),
    deterministic: spec.deterministic ?? true,
    timeoutMs,
  });
  return { spec: frozenSpec, inputPorts, outputPorts };
}

function validateVectorPort(
  role: "Input" | "Output",
  name: string,
  raw: unknown,
  meta: FrozenPortMeta,
  diagnostics: string[],
): readonly number[] | undefined {
  if (!Array.isArray(raw)) {
    diagnostics.push(`${role} "${name}" must be a numeric vector`);
    return undefined;
  }
  if (raw.length > MAX_EXTERNAL_VECTOR_LENGTH) {
    diagnostics.push(
      `${role} vector "${name}" length ${raw.length} exceeds limit ${MAX_EXTERNAL_VECTOR_LENGTH}`,
    );
    return undefined;
  }
  const clean: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const elem = raw[i];
    if (typeof elem !== "number" || !Number.isFinite(elem)) {
      diagnostics.push(
        `${role} vector "${name}[${i}]" must be a finite number`,
      );
      return undefined;
    }
    if (meta.spec.min !== undefined && elem < meta.spec.min) {
      diagnostics.push(
        `${role} vector "${name}[${i}]" value ${elem} is below minimum ${meta.spec.min}`,
      );
      return undefined;
    }
    if (meta.spec.max !== undefined && elem > meta.spec.max) {
      diagnostics.push(
        `${role} vector "${name}[${i}]" value ${elem} exceeds maximum ${meta.spec.max}`,
      );
      return undefined;
    }
    clean.push(Object.is(elem, -0) ? 0 : elem);
  }
  return Object.freeze(clean);
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function isExternalFileValue(
  value: unknown,
): value is ExternalFileValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.kind === "file" &&
    typeof obj.artifactId === "string" &&
    SHA256_HEX_RE.test(obj.artifactId) &&
    typeof obj.sha256 === "string" &&
    obj.sha256 === obj.artifactId &&
    typeof obj.filename === "string" &&
    obj.filename.length > 0 &&
    obj.filename.length <= 128 &&
    typeof obj.mediaType === "string" &&
    obj.mediaType.length > 0 &&
    typeof obj.sizeBytes === "number" &&
    Number.isInteger(obj.sizeBytes) &&
    obj.sizeBytes > 0
  );
}

export function isExternalFieldValue(
  value: unknown,
): value is ExternalFieldValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (
    obj.kind !== "field" ||
    typeof obj.artifactId !== "string" ||
    !SHA256_HEX_RE.test(obj.artifactId) ||
    typeof obj.sha256 !== "string" ||
    obj.sha256 !== obj.artifactId ||
    !Array.isArray(obj.shape) ||
    obj.shape.length < 1 ||
    obj.shape.length > 4 ||
    !obj.shape.every(
      (d) => typeof d === "number" && Number.isInteger(d) && d > 0,
    ) ||
    (obj.dtype !== "float32" && obj.dtype !== "float64") ||
    typeof obj.unit !== "string" ||
    obj.unit.length === 0 ||
    typeof obj.sizeBytes !== "number" ||
    !Number.isInteger(obj.sizeBytes) ||
    obj.sizeBytes <= 0 ||
    !obj.summary ||
    typeof obj.summary !== "object" ||
    Array.isArray(obj.summary)
  ) {
    return false;
  }
  const s = obj.summary as Record<string, unknown>;
  if (
    typeof s.min !== "number" ||
    !Number.isFinite(s.min) ||
    typeof s.max !== "number" ||
    !Number.isFinite(s.max) ||
    typeof s.mean !== "number" ||
    !Number.isFinite(s.mean) ||
    typeof s.l2Norm !== "number" ||
    !Number.isFinite(s.l2Norm) ||
    typeof s.count !== "number" ||
    !Number.isInteger(s.count) ||
    s.count <= 0
  ) {
    return false;
  }
  if (
    obj.preview !== undefined &&
    (!Array.isArray(obj.preview) ||
      !obj.preview.every((v) => typeof v === "number" && Number.isFinite(v)))
  ) {
    return false;
  }
  return true;
}

function validateFilePort(
  role: "Input" | "Output",
  name: string,
  raw: unknown,
  diagnostics: string[],
): ExternalFileValue | undefined {
  if (!isExternalFileValue(raw)) {
    diagnostics.push(
      `${role} "${name}" must be a valid SHA-256 content-addressed file artifact reference`,
    );
    return undefined;
  }
  return immutable({
    kind: "file" as const,
    artifactId: raw.artifactId,
    filename: raw.filename,
    mediaType: raw.mediaType,
    sizeBytes: raw.sizeBytes,
    sha256: raw.sha256,
  });
}

function validateFieldPort(
  role: "Input" | "Output",
  name: string,
  raw: unknown,
  meta: FrozenPortMeta,
  diagnostics: string[],
): ExternalFieldValue | undefined {
  if (!isExternalFieldValue(raw)) {
    diagnostics.push(
      `${role} "${name}" must be a valid structured field artifact reference`,
    );
    return undefined;
  }
  const normalizedUnit = normalizeUnitAlias(raw.unit);
  let fieldUnit: Quantity;
  try {
    fieldUnit = scientificQuantity(1, normalizedUnit);
  } catch (error) {
    diagnostics.push(
      `${role} "${name}" has invalid unit "${raw.unit}": ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
  if (!same(fieldUnit.dimension, meta.unitQuantity.dimension)) {
    diagnostics.push(
      `${role} "${name}" unit mismatch: expected dimension "${canonicalUnit(meta.unitQuantity.dimension)}" (${meta.spec.unit}), received "${canonicalUnit(fieldUnit.dimension)}" (${raw.unit})`,
    );
    return undefined;
  }
  const sameUnit = normalizedUnit === normalizeUnitAlias(meta.spec.unit);
  const toPortUnit = (value: number): number | undefined => {
    if (sameUnit) return value;
    try {
      const scaled =
        scientificQuantity(value, normalizedUnit).value /
        meta.unitQuantity.value;
      return Number.isFinite(scaled) ? scaled : undefined;
    } catch {
      return undefined;
    }
  };
  if (meta.spec.min !== undefined) {
    const minVal = toPortUnit(raw.summary.min);
    if (minVal === undefined) {
      diagnostics.push(
        `${role} "${name}" overflowed unit conversion to "${meta.spec.unit}"`,
      );
      return undefined;
    }
    if (minVal < meta.spec.min) {
      diagnostics.push(
        `${role} "${name}" minimum ${minVal} ${meta.spec.unit} is below minimum ${meta.spec.min} ${meta.spec.unit}`,
      );
      return undefined;
    }
  }
  if (meta.spec.max !== undefined) {
    const maxVal = toPortUnit(raw.summary.max);
    if (maxVal === undefined) {
      diagnostics.push(
        `${role} "${name}" overflowed unit conversion to "${meta.spec.unit}"`,
      );
      return undefined;
    }
    if (maxVal > meta.spec.max) {
      diagnostics.push(
        `${role} "${name}" maximum ${maxVal} ${meta.spec.unit} exceeds maximum ${meta.spec.max} ${meta.spec.unit}`,
      );
      return undefined;
    }
  }
  return immutable({
    kind: "field" as const,
    artifactId: raw.artifactId,
    shape: [...raw.shape],
    dtype: raw.dtype,
    unit: raw.unit,
    sizeBytes: raw.sizeBytes,
    sha256: raw.sha256,
    summary: {
      min: raw.summary.min,
      max: raw.summary.max,
      mean: raw.summary.mean,
      l2Norm: raw.summary.l2Norm,
      count: raw.summary.count,
    },
    ...(raw.preview ? { preview: [...raw.preview] } : {}),
  });
}

function validateInputsWithMeta(
  inputPorts: ReadonlyMap<string, FrozenPortMeta>,
  inputs: Readonly<Record<string, ExternalComputeValue>>,
): ValidationResult<Readonly<Record<string, ExternalRawValue>>> {
  const diagnostics: string[] = [];
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) {
    return { ok: false, diagnostics: ["Inputs must be an object map"] };
  }
  for (const key of Object.keys(inputs)) {
    if (!inputPorts.has(key)) {
      diagnostics.push(`Unknown input port "${key}"`);
    }
  }
  const normalized: Record<string, ExternalRawValue> = {};
  for (const [name, meta] of inputPorts) {
    const raw = inputs[name];
    if (raw === undefined) {
      if (meta.spec.optional) continue;
      diagnostics.push(
        `Missing required input port "${name}" (${meta.spec.unit})`,
      );
      continue;
    }
    if (meta.kind === "vector") {
      const vec = validateVectorPort("Input", name, raw, meta, diagnostics);
      if (vec) normalized[name] = vec;
    } else if (meta.kind === "file") {
      const fileVal = validateFilePort("Input", name, raw, diagnostics);
      if (fileVal) normalized[name] = fileVal;
    } else if (meta.kind === "field") {
      const fieldVal = validateFieldPort("Input", name, raw, meta, diagnostics);
      if (fieldVal) normalized[name] = fieldVal;
    } else {
      if (!isQuantity(raw)) {
        diagnostics.push(
          `Input "${name}" must be a Manifold Quantity with unit compatible with "${meta.spec.unit}"`,
        );
        continue;
      }
      if (!Number.isFinite(raw.value)) {
        diagnostics.push(`Input "${name}" must have a finite numeric value`);
        continue;
      }
      if (!same(raw.dimension, meta.unitQuantity.dimension)) {
        diagnostics.push(
          `Input "${name}" unit mismatch: expected dimension "${canonicalUnit(meta.unitQuantity.dimension)}" (${meta.spec.unit}), received "${canonicalUnit(raw.dimension)}"`,
        );
        continue;
      }
      const portValue = raw.value / meta.unitQuantity.value;
      if (!Number.isFinite(portValue)) {
        diagnostics.push(
          `Input "${name}" overflowed unit conversion to "${meta.spec.unit}"`,
        );
        continue;
      }
      if (meta.spec.min !== undefined && portValue < meta.spec.min) {
        diagnostics.push(
          `Input "${name}" value ${portValue} ${meta.spec.unit} is below minimum ${meta.spec.min} ${meta.spec.unit}`,
        );
        continue;
      }
      if (meta.spec.max !== undefined && portValue > meta.spec.max) {
        diagnostics.push(
          `Input "${name}" value ${portValue} ${meta.spec.unit} exceeds maximum ${meta.spec.max} ${meta.spec.unit}`,
        );
        continue;
      }
      normalized[name] = Object.is(portValue, -0) ? 0 : portValue;
    }
  }
  if (diagnostics.length > 0) {
    return { ok: false, diagnostics: Object.freeze(diagnostics) };
  }
  return { ok: true, value: Object.freeze(normalized) };
}

export function validateExternalInputs(
  spec: ExternalAdapterSpec,
  inputs: Readonly<Record<string, ExternalComputeValue>>,
): ValidationResult<Readonly<Record<string, ExternalRawValue>>> {
  const compiled = validateAdapterSpec(spec);
  return validateInputsWithMeta(compiled.inputPorts, inputs);
}

function validateOutputsWithMeta(
  outputPorts: ReadonlyMap<string, FrozenPortMeta>,
  rawOutputs: Readonly<Record<string, ExternalRawValue | Quantity>>,
): ValidationResult<Readonly<Record<string, ExternalComputeValue>>> {
  const diagnostics: string[] = [];
  if (
    !rawOutputs ||
    typeof rawOutputs !== "object" ||
    Array.isArray(rawOutputs)
  ) {
    return { ok: false, diagnostics: ["Executor returned non-object outputs"] };
  }
  for (const key of Object.keys(rawOutputs)) {
    if (!outputPorts.has(key)) {
      diagnostics.push(`Executor returned undeclared output port "${key}"`);
    }
  }
  const converted: Record<string, ExternalComputeValue> = {};
  for (const [name, meta] of outputPorts) {
    const raw = rawOutputs[name];
    if (raw === undefined) {
      if (meta.spec.optional) continue;
      diagnostics.push(`Executor omitted required output port "${name}"`);
      continue;
    }
    if (meta.kind === "vector") {
      const vec = validateVectorPort("Output", name, raw, meta, diagnostics);
      if (vec) converted[name] = vec;
    } else if (meta.kind === "file") {
      const fileVal = validateFilePort("Output", name, raw, diagnostics);
      if (fileVal) converted[name] = fileVal;
    } else if (meta.kind === "field") {
      const fieldVal = validateFieldPort(
        "Output",
        name,
        raw,
        meta,
        diagnostics,
      );
      if (fieldVal) converted[name] = fieldVal;
    } else {
      let portValue: number;
      let quantity: Quantity;
      if (typeof raw === "number") {
        if (!Number.isFinite(raw)) {
          diagnostics.push(`Output "${name}" is not a finite number`);
          continue;
        }
        portValue = raw;
        try {
          quantity = freezeQuantity(
            scientificQuantity(raw, normalizeUnitAlias(meta.spec.unit)),
          );
        } catch (error) {
          diagnostics.push(
            `Output "${name}" failed unit conversion: ${error instanceof Error ? error.message : String(error)}`,
          );
          continue;
        }
      } else if (isQuantity(raw)) {
        if (!Number.isFinite(raw.value)) {
          diagnostics.push(`Output "${name}" quantity is not finite`);
          continue;
        }
        if (!same(raw.dimension, meta.unitQuantity.dimension)) {
          diagnostics.push(
            `Output "${name}" unit mismatch: expected "${canonicalUnit(meta.unitQuantity.dimension)}" (${meta.spec.unit}), received "${canonicalUnit(raw.dimension)}"`,
          );
          continue;
        }
        portValue = raw.value / meta.unitQuantity.value;
        quantity = freezeQuantity(raw);
      } else {
        diagnostics.push(
          `Output "${name}" must be a finite number or Quantity`,
        );
        continue;
      }
      if (meta.spec.min !== undefined && portValue < meta.spec.min) {
        diagnostics.push(
          `Output "${name}" value ${portValue} ${meta.spec.unit} is below minimum ${meta.spec.min} ${meta.spec.unit}`,
        );
        continue;
      }
      if (meta.spec.max !== undefined && portValue > meta.spec.max) {
        diagnostics.push(
          `Output "${name}" value ${portValue} ${meta.spec.unit} exceeds maximum ${meta.spec.max} ${meta.spec.unit}`,
        );
        continue;
      }
      converted[name] = quantity;
    }
  }
  if (diagnostics.length > 0) {
    return { ok: false, diagnostics: Object.freeze(diagnostics) };
  }
  return { ok: true, value: Object.freeze(converted) };
}

export function validateExternalOutputs(
  spec: ExternalAdapterSpec,
  rawOutputs: Readonly<Record<string, ExternalRawValue | Quantity>>,
): ValidationResult<Readonly<Record<string, ExternalComputeValue>>> {
  const compiled = validateAdapterSpec(spec);
  return validateOutputsWithMeta(compiled.outputPorts, rawOutputs);
}

// ---------------------------------------------------------------------------
// ExternalComputeRegistry (explicit registration, trust gate, LRU cache)
// ---------------------------------------------------------------------------

export type ExternalComputeRegistryOptions = Readonly<{
  maxCacheEntries?: number;
}>;

export class ExternalComputeRegistry {
  readonly #adapters = new Map<string, RegisteredEntry>();
  readonly #digests = new Map<string, string>();
  readonly #cache = new Map<string, ExternalComputeReceipt>();
  readonly #maxCacheEntries: number;

  constructor(options: ExternalComputeRegistryOptions = {}) {
    const capacity = options.maxCacheEntries ?? DEFAULT_RECEIPT_CACHE_SIZE;
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > 10_000) {
      throw new Error("maxCacheEntries must be an integer in [0, 10000]");
    }
    this.#maxCacheEntries = capacity;
  }

  static #adapterKey(id: string, version: string): string {
    return `${id}@${version}`;
  }

  register(registration: ExternalAdapterRegistration): ExternalAdapterSpec {
    if (!registration || typeof registration.executor !== "function") {
      throw new Error(
        "Adapter registration requires a valid executor function",
      );
    }
    const { spec, inputPorts, outputPorts } = validateAdapterSpec(
      registration.spec,
    );
    const key = ExternalComputeRegistry.#adapterKey(spec.id, spec.version);
    const entry: RegisteredEntry = Object.freeze({
      spec,
      executor: registration.executor,
      transport: registration.transport ?? "custom",
      ...(registration.adapterDigest
        ? { explicitDigest: registration.adapterDigest }
        : {}),
      inputPorts,
      outputPorts,
    });
    this.#adapters.set(key, entry);
    if (registration.adapterDigest) {
      this.#digests.set(key, registration.adapterDigest);
    } else {
      this.#digests.delete(key);
    }
    return spec;
  }

  unregister(adapterId: string, adapterVersion: string): boolean {
    const key = ExternalComputeRegistry.#adapterKey(adapterId, adapterVersion);
    this.#digests.delete(key);
    return this.#adapters.delete(key);
  }

  getSpec(
    adapterId: string,
    adapterVersion: string,
  ): ExternalAdapterSpec | undefined {
    return this.#adapters.get(
      ExternalComputeRegistry.#adapterKey(adapterId, adapterVersion),
    )?.spec;
  }

  /** Identity of the registered tool build, or undefined if unregistered. */
  async digestOf(id: string, version: string): Promise<string | undefined> {
    const key = ExternalComputeRegistry.#adapterKey(id, version);
    const entry = this.#adapters.get(key);
    return entry && this.#resolveDigest(key, entry);
  }

  clearCache(): void {
    this.#cache.clear();
  }

  cacheStats(): Readonly<{ size: number; capacity: number }> {
    return Object.freeze({
      size: this.#cache.size,
      capacity: this.#maxCacheEntries,
    });
  }

  async #resolveDigest(key: string, entry: RegisteredEntry): Promise<string> {
    const cached = this.#digests.get(key);
    if (cached) return cached;
    const computed =
      entry.explicitDigest ??
      (await computeAdapterDigest(entry.spec, entry.transport));
    this.#digests.set(key, computed);
    return computed;
  }

  #cacheGet(requestKey: string): ExternalComputeReceipt | undefined {
    const hit = this.#cache.get(requestKey);
    if (!hit) return undefined;
    // Refresh LRU recency
    this.#cache.delete(requestKey);
    this.#cache.set(requestKey, hit);
    return hit;
  }

  #cacheSet(requestKey: string, receipt: ExternalComputeReceipt): void {
    if (this.#maxCacheEntries <= 0) return;
    if (this.#cache.has(requestKey)) {
      this.#cache.delete(requestKey);
    }
    this.#cache.set(requestKey, receipt);
    while (this.#cache.size > this.#maxCacheEntries) {
      const oldestKey = this.#cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.#cache.delete(oldestKey);
    }
  }

  async inspectCapabilities(): Promise<ExternalCapabilitiesSnapshot> {
    const adapters: ExternalAdapterCapability[] = [];
    const sortedKeys = [...this.#adapters.keys()].sort();
    for (const key of sortedKeys) {
      const entry = this.#adapters.get(key)!;
      const adapterDigest = await this.#resolveDigest(key, entry);
      adapters.push(
        Object.freeze({
          spec: entry.spec,
          adapterDigest,
          transport: entry.transport,
          physicalValidity: "not-assessed",
        }),
      );
    }
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      executionRequiresOptIn: true,
      cacheCapacity: this.#maxCacheEntries,
      cacheSize: this.#cache.size,
      limits: Object.freeze({
        maxVectorLength: MAX_EXTERNAL_VECTOR_LENGTH,
        maxPayloadBytes: MAX_EXTERNAL_PAYLOAD_BYTES,
        maxTimeoutMs: MAX_EXTERNAL_TIMEOUT_MS,
      }),
      adapters: Object.freeze(adapters),
    });
  }

  async execute(
    request: ExternalComputeRequest,
    options: ExternalExecuteOptions = {},
  ): Promise<ExternalComputeReceipt> {
    const started = performance.now();
    const adapterId = request?.adapterId ?? "";
    const adapterVersion = request?.adapterVersion ?? "";
    const key = ExternalComputeRegistry.#adapterKey(adapterId, adapterVersion);
    const entry = this.#adapters.get(key);
    const adapterDigest = entry
      ? await this.#resolveDigest(key, entry)
      : "unregistered";

    const buildReceipt = (
      status: ExternalComputeStatus,
      fields: {
        requestKey: string;
        outputs?: Readonly<Record<string, ExternalComputeValue>>;
        diagnostics?: readonly string[];
        cached?: boolean;
        elapsedMs?: number;
        digest?: string;
        backend?: string;
        substituted?: string;
      },
    ): ExternalComputeReceipt =>
      Object.freeze({
        protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
        requestKey: fields.requestKey,
        adapterId,
        adapterVersion,
        adapterDigest: fields.digest ?? adapterDigest,
        status,
        ...(fields.outputs ? { outputs: fields.outputs } : {}),
        ...(fields.diagnostics && fields.diagnostics.length > 0
          ? { diagnostics: Object.freeze([...fields.diagnostics]) }
          : {}),
        ...(fields.backend ? { backend: fields.backend } : {}),
        ...(fields.substituted ? { substituted: fields.substituted } : {}),
        elapsedMs:
          fields.elapsedMs ??
          Math.round((performance.now() - started) * 1000) / 1000,
        cached: fields.cached ?? false,
        executedAt: new Date().toISOString(),
        physicalValidity: "not-assessed",
      });

    // Compute a safe fallback key even if inputs contain non-finite values.
    const safeRequestKey = async (): Promise<string> => {
      if (entry) {
        try {
          return await computeRequestKey(
            entry.spec,
            request.inputs,
            request.options,
            adapterDigest,
          );
        } catch {
          // Fall back to deterministic error key when inputs are non-canonical (e.g. NaN)
        }
      }
      return sha256Hex(
        `rejected:${adapterId}@${adapterVersion}:${adapterDigest}:${Object.keys(
          request?.inputs ?? {},
        )
          .sort()
          .join(",")}`,
      );
    };

    // 1. Explicit trust boundary: no execution without explicit approval.
    if (options.allowExecution !== true) {
      return buildReceipt("rejected", {
        requestKey: await safeRequestKey(),
        diagnostics: ["Explicit execution approval required"],
        elapsedMs: 0,
      });
    }

    // 2. Adapter must be explicitly registered.
    if (!entry) {
      return buildReceipt("rejected", {
        requestKey: await safeRequestKey(),
        diagnostics: [
          `Adapter "${adapterId}@${adapterVersion}" is not registered`,
        ],
        elapsedMs: 0,
      });
    }

    // 3. Validate inputs strictly BEFORE calling any executor.
    const validatedInputs = validateInputsWithMeta(
      entry.inputPorts,
      request.inputs,
    );
    if (!validatedInputs.ok) {
      return buildReceipt("rejected", {
        requestKey: await safeRequestKey(),
        diagnostics: validatedInputs.diagnostics,
        elapsedMs: 0,
      });
    }

    // Validate options are canonical JSON-compatible and bounded.
    const cleanOptions = request.options ?? {};
    let requestKey: string;
    try {
      const encodedOpts = canonicalJson(cleanOptions);
      if (
        new TextEncoder().encode(encodedOpts).byteLength >
        MAX_EXTERNAL_PAYLOAD_BYTES
      ) {
        return buildReceipt("rejected", {
          requestKey: await safeRequestKey(),
          diagnostics: ["Request options exceed maximum payload budget"],
          elapsedMs: 0,
        });
      }
      requestKey = await computeRequestKey(
        entry.spec,
        request.inputs,
        cleanOptions,
        adapterDigest,
      );
    } catch (error) {
      return buildReceipt("rejected", {
        requestKey: await safeRequestKey(),
        diagnostics: [
          `Invalid request options: ${error instanceof Error ? error.message : String(error)}`,
        ],
        elapsedMs: 0,
      });
    }

    // 4. Deterministic LRU cache lookup.
    const deterministic = entry.spec.deterministic !== false;
    if (deterministic && !options.bypassCache) {
      const cached = this.#cacheGet(requestKey);
      if (cached) {
        return Object.freeze({
          ...cached,
          cached: true,
          elapsedMs: 0,
        });
      }
    }

    // 5. Execute with bounded timeout & AbortController cancellation.
    if (
      options.timeoutMs !== undefined &&
      (typeof options.timeoutMs !== "number" ||
        !Number.isFinite(options.timeoutMs) ||
        options.timeoutMs < 1)
    ) {
      return buildReceipt("rejected", {
        requestKey,
        diagnostics: ["Execution timeoutMs must be a positive finite number"],
        elapsedMs: 0,
      });
    }
    const timeoutMs = Math.min(
      options.timeoutMs ?? entry.spec.timeoutMs ?? DEFAULT_EXTERNAL_TIMEOUT_MS,
      MAX_EXTERNAL_TIMEOUT_MS,
    );
    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onCallerAbort = () => controller.abort(options.signal?.reason);
    if (options.signal) {
      if (options.signal.aborted) {
        return buildReceipt("rejected", {
          requestKey,
          diagnostics: ["Execution aborted before start"],
        });
      }
      options.signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort(
            new Error(`Execution timed out after ${timeoutMs} ms`),
          );
          reject(new Error(`Execution timed out after ${timeoutMs} ms`));
        }, timeoutMs);
      });

      const execPromise = Promise.resolve().then(() =>
        entry.executor({
          spec: entry.spec,
          inputs: validatedInputs.value,
          options: Object.freeze({ ...cleanOptions }),
          signal: controller.signal,
          timeoutMs,
        }),
      );
      // Avoid unhandled rejection if the executor rejects after timeout wins the race.
      execPromise.catch(() => {});

      const rawResult = await Promise.race([execPromise, timeoutPromise]);

      // 6. Strictly validate & unit-convert outputs into Manifold Quantities.
      const validatedOutputs = validateOutputsWithMeta(
        entry.outputPorts,
        rawResult.outputs,
      );
      if (!validatedOutputs.ok) {
        return buildReceipt("error", {
          requestKey,
          diagnostics: validatedOutputs.diagnostics,
          digest: rawResult.adapterDigest ?? adapterDigest,
        });
      }

      const receipt = buildReceipt("ok", {
        requestKey,
        outputs: validatedOutputs.value,
        diagnostics: rawResult.diagnostics,
        digest: rawResult.adapterDigest ?? adapterDigest,
        backend: rawResult.backend,
        substituted: rawResult.substituted,
      });

      if (deterministic) {
        this.#cacheSet(requestKey, receipt);
      }
      return receipt;
    } catch (error) {
      if (timedOut) {
        return buildReceipt("timeout", {
          requestKey,
          diagnostics: [`Execution exceeded timeout of ${timeoutMs} ms`],
        });
      }
      return buildReceipt("error", {
        requestKey,
        diagnostics: [error instanceof Error ? error.message : String(error)],
      });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onCallerAbort);
    }
  }
}

// ---------------------------------------------------------------------------
// Built-in pure-TS reference adapters (`createLocalBuiltinAdapters`)
// ---------------------------------------------------------------------------

const ISA_G0 = 9.80665;
const ISA_R = 287.05287;
const ISA_GAMMA = 1.4;
const ISA_BETA_S = 1.458e-6;
const ISA_S = 110.4;
const ISA_LAYERS: readonly (readonly [number, number, number])[] = [
  [0, 288.15, -0.0065],
  [11_000, 216.65, 0],
  [20_000, 216.65, 0.001],
  [32_000, 228.65, 0.0028],
  [47_000, 270.65, 0],
  [51_000, 270.65, -0.0028],
  [71_000, 214.65, -0.002],
];

const ISA_BASE_PRESSURES: readonly number[] = (() => {
  const pressures = [101_325];
  for (let i = 0; i < ISA_LAYERS.length - 1; i++) {
    const [hB, tB, lapse] = ISA_LAYERS[i]!;
    const hNext = ISA_LAYERS[i + 1]![0];
    const pB = pressures[pressures.length - 1]!;
    const dh = hNext - hB;
    pressures.push(
      lapse === 0
        ? pB * Math.exp((-ISA_G0 * dh) / (ISA_R * tB))
        : pB * ((tB + lapse * dh) / tB) ** (-ISA_G0 / (ISA_R * lapse)),
    );
  }
  return pressures;
})();

function brentqTs(
  fn: (x: number) => number,
  a0: number,
  b0: number,
  xtol = 1e-12,
  maxIter = 200,
): { root: number; iterations: number; converged: boolean } {
  let a = a0;
  let b = b0;
  let fa = fn(a);
  let fb = fn(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) {
    throw new Error(
      "Residual evaluated to a non-finite number at bracket endpoints",
    );
  }
  if (fa === 0) return { root: a, iterations: 0, converged: true };
  if (fb === 0) return { root: b, iterations: 0, converged: true };
  if ((fa > 0 && fb > 0) || (fa < 0 && fb < 0)) {
    throw new Error("Root is not bracketed by [bracket_low, bracket_high]");
  }
  let c = a;
  let fc = fa;
  let d = b - a;
  let e = d;
  const rtol = 4 * Number.EPSILON;
  for (let iter = 1; iter <= maxIter; iter++) {
    if ((fb > 0 && fc > 0) || (fb < 0 && fc < 0)) {
      c = a;
      fc = fa;
      d = b - a;
      e = d;
    }
    if (Math.abs(fc) < Math.abs(fb)) {
      a = b;
      b = c;
      c = a;
      fa = fb;
      fb = fc;
      fc = fa;
    }
    const tol = 2 * rtol * Math.abs(b) + 0.5 * xtol;
    const xm = 0.5 * (c - b);
    if (Math.abs(xm) <= tol || fb === 0) {
      return { root: b, iterations: iter, converged: true };
    }
    if (Math.abs(e) >= tol && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa;
      let p: number;
      let q: number;
      if (a === c) {
        p = 2 * xm * s;
        q = 1 - s;
      } else {
        q = fa / fc;
        const r = fb / fc;
        p = s * (2 * xm * q * (q - r) - (b - a) * (r - 1));
        q = (q - 1) * (r - 1) * (s - 1);
      }
      if (p > 0) q = -q;
      p = Math.abs(p);
      const min1 = 3 * xm * q - Math.abs(tol * q);
      const min2 = Math.abs(e * q);
      if (2 * p < Math.min(min1, min2)) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    fa = fb;
    b += Math.abs(d) > tol ? d : xm >= 0 ? tol : -tol;
    fb = fn(b);
    if (!Number.isFinite(fb)) {
      throw new Error(
        "Residual evaluated to a non-finite number during Brent search",
      );
    }
  }
  return { root: b, iterations: maxIter, converged: false };
}

export function createLocalBuiltinAdapters(): readonly ExternalAdapterRegistration[] {
  const isaAdapter: ExternalAdapterRegistration = {
    transport: "builtin-ts",
    spec: {
      id: "atmosphere.isa",
      version: "1.0.0",
      label: "ISA 1976 Standard Atmosphere (TS)",
      description:
        "Pure-TypeScript ISA 1976 atmosphere reference (0-86 km) with optional delta_T offset.",
      deterministic: true,
      timeoutMs: 2_000,
      inputs: [
        {
          name: "altitude",
          unit: "m",
          min: -5_000,
          max: 86_000,
          description: "Geopotential altitude above mean sea level",
        },
        {
          name: "delta_T",
          unit: "K",
          min: -100,
          max: 100,
          optional: true,
          default: 0,
          description: "ISA temperature offset",
        },
      ],
      outputs: [
        { name: "temperature", unit: "K" },
        { name: "pressure", unit: "Pa" },
        { name: "density", unit: "kg/m^3" },
        { name: "speed_of_sound", unit: "m/s" },
        { name: "dynamic_viscosity", unit: "Pa*s" },
      ],
    },
    executor: ({ inputs }) => {
      const h = inputs.altitude as number;
      const deltaT = (inputs.delta_T as number | undefined) ?? 0;
      let layer = 0;
      for (let i = 0; i < ISA_LAYERS.length; i++) {
        if (h >= ISA_LAYERS[i]![0]) layer = i;
        else break;
      }
      const [hB, tB, lapse] = ISA_LAYERS[layer]!;
      const pB = ISA_BASE_PRESSURES[layer]!;
      const dh = h - hB;
      const tIsa = tB + lapse * dh;
      const pressure =
        lapse === 0
          ? pB * Math.exp((-ISA_G0 * dh) / (ISA_R * tB))
          : pB * (tIsa / tB) ** (-ISA_G0 / (ISA_R * lapse));
      const temperature = tIsa + deltaT;
      if (temperature <= 1) {
        throw new Error("Resulting temperature must exceed 1 K");
      }
      const density = pressure / (ISA_R * temperature);
      const speed_of_sound = Math.sqrt(ISA_GAMMA * ISA_R * temperature);
      const dynamic_viscosity =
        (ISA_BETA_S * temperature ** 1.5) / (temperature + ISA_S);
      return {
        outputs: {
          temperature,
          pressure,
          density,
          speed_of_sound,
          dynamic_viscosity,
        },
        diagnostics: [`ISA 1976 TS reference layer ${layer}`],
      };
    },
  };

  const brentAdapter: ExternalAdapterRegistration = {
    transport: "builtin-ts",
    spec: {
      id: "root.brent",
      version: "1.0.0",
      label: "Brent Root Finder (Colebrook-White TS)",
      description:
        "Pure-TypeScript bracketed Brent solver for implicit Colebrook-White Darcy friction factor.",
      deterministic: true,
      timeoutMs: 2_000,
      inputs: [
        { name: "reynolds", unit: "1", min: 1e-3, max: 1e12 },
        { name: "relative_roughness", unit: "1", min: 0, max: 0.5 },
        {
          name: "bracket_low",
          unit: "1",
          min: 1e-8,
          max: 0.99,
          optional: true,
          default: 1e-5,
        },
        {
          name: "bracket_high",
          unit: "1",
          min: 1e-6,
          max: 2.0,
          optional: true,
          default: 1.0,
        },
        {
          name: "xtol",
          unit: "1",
          min: 1e-15,
          max: 1e-2,
          optional: true,
          default: 1e-12,
        },
      ],
      outputs: [
        { name: "friction_factor", unit: "1" },
        { name: "residual", unit: "1" },
        { name: "iterations", unit: "1" },
        { name: "converged", unit: "1" },
      ],
    },
    executor: ({ inputs, options }) => {
      const re = inputs.reynolds as number;
      const eps = inputs.relative_roughness as number;
      const low = (inputs.bracket_low as number | undefined) ?? 1e-5;
      const high = (inputs.bracket_high as number | undefined) ?? 1.0;
      const xtol = (inputs.xtol as number | undefined) ?? 1e-12;
      if (low >= high) {
        throw new Error("bracket_low must be strictly less than bracket_high");
      }
      if (re < 2300 && !options.force_turbulent) {
        return {
          outputs: {
            friction_factor: 64 / re,
            residual: 0,
            iterations: 0,
            converged: 1,
          },
          diagnostics: [
            "Laminar flow regime (Re < 2300): analytical f = 64/Re",
          ],
        };
      }
      const residualFn = (f: number): number => {
        const s = Math.sqrt(f);
        return 1 / s + 2 * Math.log10(eps / 3.7 + 2.51 / (re * s));
      };
      const { root, iterations, converged } = brentqTs(
        residualFn,
        low,
        high,
        xtol,
      );
      return {
        outputs: {
          friction_factor: root,
          residual: residualFn(root),
          iterations,
          converged: converged ? 1 : 0,
        },
        diagnostics: [
          `Colebrook-White solved via builtin-ts Brent in ${iterations} iterations`,
        ],
      };
    },
  };

  return Object.freeze([isaAdapter, brentAdapter]);
}

// ---------------------------------------------------------------------------
// Subprocess Python bridge descriptor (`createSubprocessPythonExecutor`)
// ---------------------------------------------------------------------------

const PYTHON_THREAD_ENV: Readonly<Record<string, string>> = Object.freeze({
  OPENBLAS_NUM_THREADS: "1",
  OMP_NUM_THREADS: "1",
  MKL_NUM_THREADS: "1",
  BLIS_NUM_THREADS: "1",
  VECLIB_MAXIMUM_THREADS: "1",
  NUMEXPR_NUM_THREADS: "1",
  PYTHONHASHSEED: "0",
});

type MinimalChildStream = {
  on(event: string, listener: (...args: unknown[]) => void): void;
  write?(data: string): void;
  end?(data?: string): void;
};

type MinimalChildProcess = {
  stdin: MinimalChildStream | null;
  stdout: MinimalChildStream | null;
  stderr: MinimalChildStream | null;
  killed?: boolean;
  kill(signal?: string): boolean;
  on(event: string, listener: (...args: unknown[]) => void): void;
};

type SpawnFn = (
  command: string,
  args: readonly string[],
  options: {
    env: Record<string, string>;
    stdio: ["pipe", "pipe", "pipe"];
  },
) => MinimalChildProcess;

export type SubprocessPythonExecutorOptions = Readonly<{
  pythonExecutable?: string;
  workerScriptPath: string;
  isolatedMode?: boolean;
  maxPayloadBytes?: number;
  defaultTimeoutMs?: number;
}>;

export type PythonWorkerCapabilities = Readonly<{
  protocolVersion: 1;
  workerVersion: string;
  workerSha256: string;
  runtime: Readonly<Record<string, string | null>>;
  limits: Readonly<{
    maxRequestBytes: number;
    maxResponseBytes: number;
    maxVectorLength: number;
  }>;
  adapters: readonly (ExternalAdapterSpec & {
    readonly adapterDigest: string;
  })[];
}>;

export type SubprocessPythonBridgeDescriptor = Readonly<{
  kind: "subprocess-python";
  pythonExecutable: string;
  workerScriptPath: string;
  isolatedMode: boolean;
  maxPayloadBytes: number;
  defaultTimeoutMs: number;
  threadEnv: Readonly<Record<string, string>>;
  executor: ExternalExecutor;
  probeCapabilities: (options?: {
    allowExecution?: boolean;
    timeoutMs?: number;
  }) => Promise<PythonWorkerCapabilities>;
  createAdapterRegistrations: (options?: {
    allowExecution?: boolean;
    timeoutMs?: number;
  }) => Promise<readonly ExternalAdapterRegistration[]>;
}>;

async function loadNodeSpawn(): Promise<SpawnFn> {
  const specifier = "node:child_process";
  const mod = (await import(/* @vite-ignore */ specifier)) as {
    spawn?: SpawnFn;
  };
  if (typeof mod.spawn !== "function") {
    throw new Error(
      "Subprocess Python execution requires a Node.js host with child_process.spawn",
    );
  }
  return mod.spawn;
}

async function runPythonWorker(
  config: {
    pythonExecutable: string;
    workerScriptPath: string;
    isolatedMode: boolean;
    maxPayloadBytes: number;
  },
  args: readonly string[],
  stdinPayload: string | undefined,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<string> {
  if (signal?.aborted) {
    throw new Error("Python worker execution aborted");
  }
  const spawn = await loadNodeSpawn();
  if (signal?.aborted) {
    throw new Error("Python worker execution aborted");
  }
  if (stdinPayload !== undefined) {
    const requestBytes = new TextEncoder().encode(stdinPayload).byteLength;
    if (requestBytes > config.maxPayloadBytes) {
      throw new Error(
        `Subprocess request size ${requestBytes} bytes exceeds limit ${config.maxPayloadBytes}`,
      );
    }
  }
  const fullArgs = [
    ...(config.isolatedMode ? ["-I"] : []),
    config.workerScriptPath,
    ...args,
  ];

  return new Promise<string>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Python worker execution aborted"));
      return;
    }
    const child = spawn(config.pythonExecutable, fullArgs, {
      env: { ...PYTHON_THREAD_ENV },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdoutChunks: Uint8Array[] = [];
    let stdoutBytes = 0;
    const stderrChunks: Uint8Array[] = [];
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (err: Error | null, output?: string) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve(output ?? "");
    };

    const killChild = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Process already exited.
      }
    };

    const onAbort = () => {
      killChild();
      finish(new Error("Python worker execution aborted"));
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    timer = setTimeout(() => {
      killChild();
      finish(new Error(`Python worker timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    child.stdout?.on("data", (chunk: unknown) => {
      const bytes =
        chunk instanceof Uint8Array
          ? chunk
          : new TextEncoder().encode(String(chunk));
      stdoutBytes += bytes.byteLength;
      if (stdoutBytes > config.maxPayloadBytes) {
        killChild();
        finish(
          new Error(
            `Python worker response exceeded limit of ${config.maxPayloadBytes} bytes`,
          ),
        );
        return;
      }
      stdoutChunks.push(bytes);
    });

    child.stderr?.on("data", (chunk: unknown) => {
      if (stderrChunks.length < 16) {
        const bytes =
          chunk instanceof Uint8Array
            ? chunk
            : new TextEncoder().encode(String(chunk));
        stderrChunks.push(bytes);
      }
    });

    child.on("error", (err: unknown) => {
      finish(err instanceof Error ? err : new Error(String(err)));
    });

    child.on("close", (code: unknown) => {
      if (settled) return;
      const merged = new Uint8Array(stdoutBytes);
      let offset = 0;
      for (const part of stdoutChunks) {
        merged.set(part, offset);
        offset += part.byteLength;
      }
      const text = new TextDecoder().decode(merged).trim();
      if (code !== 0) {
        const errBytes = stderrChunks.reduce((n, b) => n + b.byteLength, 0);
        const errBuf = new Uint8Array(errBytes);
        let eOff = 0;
        for (const part of stderrChunks) {
          errBuf.set(part, eOff);
          eOff += part.byteLength;
        }
        const errMsg = new TextDecoder().decode(errBuf).trim();
        finish(
          new Error(
            `Python worker exited with code ${String(code)}${errMsg ? `: ${errMsg.slice(0, 400)}` : ""}`,
          ),
        );
        return;
      }
      finish(null, text);
    });

    if (stdinPayload !== undefined) {
      child.stdin?.end?.(stdinPayload);
    } else {
      child.stdin?.end?.();
    }
  });
}

export function createSubprocessPythonExecutor(
  options: SubprocessPythonExecutorOptions,
): SubprocessPythonBridgeDescriptor {
  if (
    !options ||
    typeof options.workerScriptPath !== "string" ||
    !options.workerScriptPath.trim()
  ) {
    throw new Error(
      "createSubprocessPythonExecutor requires a non-empty workerScriptPath",
    );
  }
  const pythonExecutable = options.pythonExecutable ?? "python3";
  const workerScriptPath = options.workerScriptPath;
  const isolatedMode = options.isolatedMode ?? true;
  if (
    options.maxPayloadBytes !== undefined &&
    (typeof options.maxPayloadBytes !== "number" ||
      !Number.isFinite(options.maxPayloadBytes) ||
      options.maxPayloadBytes < 1)
  ) {
    throw new Error("maxPayloadBytes must be a positive finite number");
  }
  if (
    options.defaultTimeoutMs !== undefined &&
    (typeof options.defaultTimeoutMs !== "number" ||
      !Number.isFinite(options.defaultTimeoutMs) ||
      options.defaultTimeoutMs < 1)
  ) {
    throw new Error("defaultTimeoutMs must be a positive finite number");
  }
  const maxPayloadBytes = Math.min(
    options.maxPayloadBytes ?? MAX_EXTERNAL_PAYLOAD_BYTES,
    MAX_EXTERNAL_PAYLOAD_BYTES,
  );
  const defaultTimeoutMs = Math.min(
    options.defaultTimeoutMs ?? DEFAULT_EXTERNAL_TIMEOUT_MS,
    MAX_EXTERNAL_TIMEOUT_MS,
  );

  const workerConfig = {
    pythonExecutable,
    workerScriptPath,
    isolatedMode,
    maxPayloadBytes,
  };

  const executor: ExternalExecutor = async ({
    spec,
    inputs,
    options: reqOptions,
    signal,
    timeoutMs,
  }) => {
    const requestJson = canonicalJson({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      adapterId: spec.id,
      adapterVersion: spec.version,
      inputs,
      options: reqOptions,
    });
    const rawStdout = await runPythonWorker(
      workerConfig,
      ["--execute"],
      requestJson,
      signal,
      timeoutMs,
    );
    let parsed: {
      protocolVersion?: unknown;
      status?: unknown;
      outputs?: Readonly<Record<string, ExternalRawValue>>;
      diagnostics?: unknown;
      adapterDigest?: unknown;
      backend?: unknown;
      substituted?: unknown;
    };
    try {
      parsed = JSON.parse(rawStdout);
    } catch (error) {
      throw new Error(
        `Python worker emitted invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (parsed.protocolVersion !== EXTERNAL_COMPUTE_PROTOCOL_VERSION) {
      throw new Error(
        `Python worker protocolVersion mismatch: ${String(parsed.protocolVersion)}`,
      );
    }
    const diagnostics = Array.isArray(parsed.diagnostics)
      ? parsed.diagnostics.filter((d): d is string => typeof d === "string")
      : [];
    if (parsed.status !== "ok" || !parsed.outputs) {
      throw new Error(
        diagnostics.join("; ") ||
          `Python worker returned status "${String(parsed.status)}"`,
      );
    }
    return {
      outputs: parsed.outputs,
      diagnostics,
      ...(typeof parsed.adapterDigest === "string"
        ? { adapterDigest: parsed.adapterDigest }
        : {}),
      ...(typeof parsed.backend === "string"
        ? { backend: parsed.backend }
        : {}),
      ...(typeof parsed.substituted === "string"
        ? { substituted: parsed.substituted }
        : {}),
    };
  };

  const probeCapabilities = async (
    probeOpts: { allowExecution?: boolean; timeoutMs?: number } = {},
  ): Promise<PythonWorkerCapabilities> => {
    if (probeOpts.allowExecution !== true) {
      throw new Error(
        "Explicit execution approval required to probe local Python worker capabilities",
      );
    }
    if (
      probeOpts.timeoutMs !== undefined &&
      (typeof probeOpts.timeoutMs !== "number" ||
        !Number.isFinite(probeOpts.timeoutMs) ||
        probeOpts.timeoutMs < 1)
    ) {
      throw new Error(
        "probeCapabilities timeoutMs must be a positive finite number",
      );
    }
    const raw = await runPythonWorker(
      workerConfig,
      ["--capabilities"],
      undefined,
      undefined,
      Math.min(
        probeOpts.timeoutMs ?? defaultTimeoutMs,
        MAX_EXTERNAL_TIMEOUT_MS,
      ),
    );
    const parsed = JSON.parse(raw) as PythonWorkerCapabilities;
    if (
      !parsed ||
      parsed.protocolVersion !== EXTERNAL_COMPUTE_PROTOCOL_VERSION ||
      !Array.isArray(parsed.adapters)
    ) {
      throw new Error("Python worker returned malformed capabilities response");
    }
    return immutable(parsed);
  };

  const createAdapterRegistrations = async (
    probeOpts: { allowExecution?: boolean; timeoutMs?: number } = {},
  ): Promise<readonly ExternalAdapterRegistration[]> => {
    const caps = await probeCapabilities(probeOpts);
    return Object.freeze(
      caps.adapters.map((adapter) => {
        const { adapterDigest, ...specFields } = adapter;
        return Object.freeze({
          spec: specFields,
          executor,
          adapterDigest,
          transport: "subprocess-python" as const,
        });
      }),
    );
  };

  return Object.freeze({
    kind: "subprocess-python",
    pythonExecutable,
    workerScriptPath,
    isolatedMode,
    maxPayloadBytes,
    defaultTimeoutMs,
    threadEnv: PYTHON_THREAD_ENV,
    executor,
    probeCapabilities,
    createAdapterRegistrations,
  });
}
