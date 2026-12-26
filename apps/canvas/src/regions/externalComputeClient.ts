/** Browser-safe HTTP client for Manifold's local External Compute endpoints.
 *
 * - Discovers server-hosted adapters via `GET /api/external-compute/capabilities`
 *   with automatic fallback to pure-TS built-in adapters when offline or in a
 *   static preview without the local Python server.
 * - Enforces explicit human execution opt-in (`allowExecution === true`) on the
 *   client before issuing `POST /api/external-compute/execute` or invoking a
 *   pure-TS fallback adapter (`atmosphere.isa`, `root.brent`).
 */

import {
  DEFAULT_EXTERNAL_TIMEOUT_MS,
  EXTERNAL_COMPUTE_PROTOCOL_VERSION,
  MAX_EXTERNAL_TIMEOUT_MS,
  MAX_EXTERNAL_VECTOR_LENGTH,
  computeAdapterDigest,
  createLocalBuiltinAdapters,
  isExternalFieldValue,
  isExternalFileValue,
  validateAdapterSpec,
  type ExternalAdapterRegistration,
  type ExternalAdapterSpec,
  type ExternalComputeStatus,
  type ExternalFieldValue,
  type ExternalFileValue,
  type ExternalRawValue,
} from "./externalCompute.ts";

export type ExternalComputeSource = "server" | "local-builtin";

export type ExternalComputeCapabilitiesResult = Readonly<{
  source: ExternalComputeSource;
  adapters: ExternalAdapterSpec[];
}>;

export type ExternalComputeExecuteRequest = Readonly<{
  adapterId: string;
  adapterVersion?: string;
  inputs: Record<
    string,
    number | readonly number[] | ExternalFileValue | ExternalFieldValue
  >;
  options?: Record<string, unknown>;
  allowExecution: boolean;
  timeoutMs?: number;
}>;

export type ExternalComputeServerResponse = Readonly<{
  protocolVersion: 1;
  source: ExternalComputeSource;
  adapterId: string;
  adapterVersion: string;
  adapterDigest: string;
  status: ExternalComputeStatus;
  outputs?: Readonly<Record<string, ExternalRawValue>>;
  diagnostics?: readonly string[];
  backend?: string;
  substituted?: string;
  elapsedMs: number;
  physicalValidity: "not-assessed";
}>;

const CAPABILITIES_ENDPOINT = "/api/external-compute/capabilities";
const EXECUTE_ENDPOINT = "/api/external-compute/execute";
const JOBS_ENDPOINT = "/api/external-compute/jobs";
const SWEEPS_ENDPOINT = "/api/external-compute/sweeps";
const ARTIFACTS_ENDPOINT = "/api/external-compute/artifacts";
const APPROVAL_REQUIRED_MESSAGE =
  "Explicit human execution approval (allowExecution: true) is required.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStatus(value: unknown): value is ExternalComputeStatus {
  return (
    value === "ok" ||
    value === "error" ||
    value === "timeout" ||
    value === "rejected"
  );
}

function normalizeRawOutputs(
  raw: unknown,
): Readonly<Record<string, ExternalRawValue>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, ExternalRawValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = Object.is(value, -0) ? 0 : value;
    } else if (
      Array.isArray(value) &&
      value.every((item) => typeof item === "number" && Number.isFinite(item))
    ) {
      out[key] = Object.freeze(
        value.map((item) => (Object.is(item, -0) ? 0 : item)),
      );
    } else if (isExternalFileValue(value) || isExternalFieldValue(value)) {
      out[key] = Object.freeze(value);
    } else if (
      isRecord(value) &&
      typeof value.value === "number" &&
      Number.isFinite(value.value)
    ) {
      out[key] = Object.is(value.value, -0) ? 0 : value.value;
    } else {
      return undefined;
    }
  }
  return Object.freeze(out);
}

function localBuiltinCapabilities(): ExternalComputeCapabilitiesResult {
  const adapters = createLocalBuiltinAdapters().map((entry) => entry.spec);
  return {
    source: "local-builtin",
    adapters,
  };
}

export async function fetchExternalComputeCapabilities(
  signal?: AbortSignal,
): Promise<{
  source: "server" | "local-builtin";
  adapters: ExternalAdapterSpec[];
}> {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
  if (typeof fetch !== "function") {
    return localBuiltinCapabilities();
  }
  try {
    const response = await fetch(CAPABILITIES_ENDPOINT, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal,
    });
    if (!response.ok) {
      return localBuiltinCapabilities();
    }
    const data: unknown = await response.json();
    if (
      !isRecord(data) ||
      data.protocolVersion !== EXTERNAL_COMPUTE_PROTOCOL_VERSION ||
      !Array.isArray(data.adapters)
    ) {
      return localBuiltinCapabilities();
    }
    const adapters: ExternalAdapterSpec[] = [];
    for (const rawAdapter of data.adapters) {
      if (!isRecord(rawAdapter)) {
        return localBuiltinCapabilities();
      }
      const { spec } = validateAdapterSpec(
        rawAdapter as unknown as ExternalAdapterSpec,
      );
      adapters.push(spec);
    }
    return {
      source: "server",
      adapters,
    };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return localBuiltinCapabilities();
  }
}

function validateRawInputsForBuiltin(
  spec: ExternalAdapterSpec,
  rawInputs: Record<string, ExternalRawValue>,
):
  | { ok: true; inputs: Readonly<Record<string, ExternalRawValue>> }
  | { ok: false; diagnostics: readonly string[] } {
  if (!isRecord(rawInputs)) {
    return { ok: false, diagnostics: ["Request 'inputs' must be an object"] };
  }
  const diagnostics: string[] = [];
  const portsByName = new Map(spec.inputs.map((port) => [port.name, port]));
  for (const key of Object.keys(rawInputs)) {
    if (!portsByName.has(key)) {
      diagnostics.push(`Unknown input port "${key}"`);
    }
  }
  const validated: Record<string, ExternalRawValue> = {};
  for (const port of spec.inputs) {
    const raw = rawInputs[port.name];
    if (raw === undefined) {
      if (port.optional) {
        if (port.default !== undefined) {
          validated[port.name] = Array.isArray(port.default)
            ? Object.freeze([...port.default])
            : port.default;
        }
        continue;
      }
      diagnostics.push(`Missing required input port "${port.name}"`);
      continue;
    }
    if ((port.kind ?? "scalar") === "vector") {
      if (!Array.isArray(raw)) {
        diagnostics.push(`Input "${port.name}" must be a numeric vector`);
        continue;
      }
      if (raw.length > MAX_EXTERNAL_VECTOR_LENGTH) {
        diagnostics.push(
          `Input vector "${port.name}" length ${raw.length} exceeds limit ${MAX_EXTERNAL_VECTOR_LENGTH}`,
        );
        continue;
      }
      const clean: number[] = [];
      let valid = true;
      for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (typeof item !== "number" || !Number.isFinite(item)) {
          diagnostics.push(
            `Input vector "${port.name}[${i}]" must be a finite number`,
          );
          valid = false;
          break;
        }
        if (port.min !== undefined && item < port.min) {
          diagnostics.push(
            `Input vector "${port.name}[${i}]" value ${item} is below minimum ${port.min}`,
          );
          valid = false;
          break;
        }
        if (port.max !== undefined && item > port.max) {
          diagnostics.push(
            `Input vector "${port.name}[${i}]" value ${item} exceeds maximum ${port.max}`,
          );
          valid = false;
          break;
        }
        clean.push(Object.is(item, -0) ? 0 : item);
      }
      if (valid) validated[port.name] = Object.freeze(clean);
    } else {
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        diagnostics.push(`Input "${port.name}" must be a finite number`);
        continue;
      }
      if (port.min !== undefined && raw < port.min) {
        diagnostics.push(
          `Input "${port.name}" value ${raw} is below minimum ${port.min}`,
        );
        continue;
      }
      if (port.max !== undefined && raw > port.max) {
        diagnostics.push(
          `Input "${port.name}" value ${raw} exceeds maximum ${port.max}`,
        );
        continue;
      }
      validated[port.name] = Object.is(raw, -0) ? 0 : raw;
    }
  }
  if (diagnostics.length > 0) {
    return { ok: false, diagnostics: Object.freeze(diagnostics) };
  }
  return { ok: true, inputs: Object.freeze(validated) };
}

function findLocalBuiltinAdapter(
  adapterId: string,
  adapterVersion?: string,
): ExternalAdapterRegistration | undefined {
  return createLocalBuiltinAdapters().find(
    (entry) =>
      entry.spec.id === adapterId &&
      (adapterVersion === undefined || entry.spec.version === adapterVersion),
  );
}

async function executeLocalBuiltin(
  req: ExternalComputeExecuteRequest,
  signal?: AbortSignal,
): Promise<ExternalComputeServerResponse> {
  const started = performance.now();
  const registration = findLocalBuiltinAdapter(
    req.adapterId,
    req.adapterVersion,
  );
  if (!registration) {
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "local-builtin",
      adapterId: req.adapterId,
      adapterVersion: req.adapterVersion ?? "",
      adapterDigest: "",
      status: "error",
      diagnostics: Object.freeze([
        `Local external compute server is unavailable and no pure-TS fallback exists for "${req.adapterId}".`,
      ]),
      elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
      physicalValidity: "not-assessed",
    });
  }

  const adapterDigest =
    registration.adapterDigest ??
    (await computeAdapterDigest(registration.spec, "builtin-ts"));
  const validated = validateRawInputsForBuiltin(registration.spec, req.inputs);
  if (!validated.ok) {
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "local-builtin",
      adapterId: registration.spec.id,
      adapterVersion: registration.spec.version,
      adapterDigest,
      status: "rejected",
      diagnostics: validated.diagnostics,
      elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
      physicalValidity: "not-assessed",
    });
  }

  const timeoutMs = Math.min(
    typeof req.timeoutMs === "number" &&
      Number.isFinite(req.timeoutMs) &&
      req.timeoutMs > 0
      ? req.timeoutMs
      : (registration.spec.timeoutMs ?? DEFAULT_EXTERNAL_TIMEOUT_MS),
    MAX_EXTERNAL_TIMEOUT_MS,
  );

  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      return Object.freeze({
        protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
        source: "local-builtin",
        adapterId: registration.spec.id,
        adapterVersion: registration.spec.version,
        adapterDigest,
        status: "rejected",
        diagnostics: Object.freeze(["Execution aborted before start"]),
        elapsedMs: 0,
        physicalValidity: "not-assessed",
      });
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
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
      registration.executor({
        spec: registration.spec,
        inputs: validated.inputs,
        options: Object.freeze({ ...(req.options ?? {}) }),
        signal: controller.signal,
        timeoutMs,
      }),
    );
    execPromise.catch(() => {});
    const result = await Promise.race([execPromise, timeoutPromise]);
    const outputs = normalizeRawOutputs(result.outputs);
    if (!outputs) {
      return Object.freeze({
        protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
        source: "local-builtin",
        adapterId: registration.spec.id,
        adapterVersion: registration.spec.version,
        adapterDigest: result.adapterDigest ?? adapterDigest,
        status: "error",
        diagnostics: Object.freeze([
          "Built-in adapter produced non-finite or malformed outputs",
        ]),
        elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
        physicalValidity: "not-assessed",
      });
    }
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "local-builtin",
      adapterId: registration.spec.id,
      adapterVersion: registration.spec.version,
      adapterDigest: result.adapterDigest ?? adapterDigest,
      status: "ok",
      outputs,
      ...(result.diagnostics && result.diagnostics.length > 0
        ? { diagnostics: Object.freeze([...result.diagnostics]) }
        : {}),
      ...(result.backend ? { backend: result.backend } : {}),
      ...(result.substituted ? { substituted: result.substituted } : {}),
      elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
      physicalValidity: "not-assessed",
    });
  } catch (error) {
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "local-builtin",
      adapterId: registration.spec.id,
      adapterVersion: registration.spec.version,
      adapterDigest,
      status: timedOut ? "timeout" : "error",
      diagnostics: Object.freeze([
        error instanceof Error ? error.message : String(error),
      ]),
      elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
      physicalValidity: "not-assessed",
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function executeExternalCompute(
  req: ExternalComputeExecuteRequest,
  signal?: AbortSignal,
): Promise<ExternalComputeServerResponse> {
  // Enforce explicit human execution approval on the client before any network or local execution.
  if (req.allowExecution !== true) {
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "local-builtin",
      adapterId: req.adapterId,
      adapterVersion: req.adapterVersion ?? "",
      adapterDigest: "",
      status: "rejected",
      diagnostics: Object.freeze([APPROVAL_REQUIRED_MESSAGE]),
      elapsedMs: 0,
      physicalValidity: "not-assessed",
    });
  }

  if (signal?.aborted) {
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "local-builtin",
      adapterId: req.adapterId,
      adapterVersion: req.adapterVersion ?? "",
      adapterDigest: "",
      status: "rejected",
      diagnostics: Object.freeze(["Execution aborted before start"]),
      elapsedMs: 0,
      physicalValidity: "not-assessed",
    });
  }

  if (typeof fetch !== "function") {
    return executeLocalBuiltin(req, signal);
  }

  const started = performance.now();
  const payload: Record<string, unknown> = {
    protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
    adapterId: req.adapterId,
    inputs: req.inputs,
    options: req.options ?? {},
    allowExecution: true,
  };
  if (req.adapterVersion !== undefined) {
    payload.adapterVersion = req.adapterVersion;
  }
  if (req.timeoutMs !== undefined) {
    payload.timeoutMs = req.timeoutMs;
  }

  let response: Response;
  try {
    response = await fetch(EXECUTE_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      cache: "no-store",
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) {
      return Object.freeze({
        protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
        source: "server",
        adapterId: req.adapterId,
        adapterVersion: req.adapterVersion ?? "",
        adapterDigest: "",
        status: "rejected",
        diagnostics: Object.freeze(["Execution aborted"]),
        elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
        physicalValidity: "not-assessed",
      });
    }
    return executeLocalBuiltin(req, signal);
  }

  // Static preview or server without external compute endpoints: fall back to pure-TS built-ins.
  if (response.status === 404 || response.status === 405) {
    return executeLocalBuiltin(req, signal);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Non-JSON response (e.g., static host SPA HTML fallback) -> try built-in fallback.
    return executeLocalBuiltin(req, signal);
  }

  const elapsedMs = Math.round((performance.now() - started) * 1000) / 1000;
  if (!response.ok) {
    const errorMessage =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `External compute request failed with HTTP ${response.status}`;
    const status: ExternalComputeStatus =
      response.status === 504
        ? "timeout"
        : response.status === 400 || response.status === 403
          ? "rejected"
          : "error";
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "server",
      adapterId: req.adapterId,
      adapterVersion: req.adapterVersion ?? "",
      adapterDigest: "",
      status,
      diagnostics: Object.freeze([errorMessage]),
      elapsedMs,
      physicalValidity: "not-assessed",
    });
  }

  if (
    !isRecord(body) ||
    body.protocolVersion !== EXTERNAL_COMPUTE_PROTOCOL_VERSION ||
    !isStatus(body.status)
  ) {
    return Object.freeze({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      source: "server",
      adapterId: req.adapterId,
      adapterVersion: req.adapterVersion ?? "",
      adapterDigest: "",
      status: "error",
      diagnostics: Object.freeze([
        "External compute server returned a malformed response payload.",
      ]),
      elapsedMs,
      physicalValidity: "not-assessed",
    });
  }

  const outputs =
    body.outputs !== undefined ? normalizeRawOutputs(body.outputs) : undefined;
  const rawDiagnostics = Array.isArray(body.diagnostics)
    ? body.diagnostics.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  const invalidOutputs =
    (body.outputs !== undefined && !outputs) ||
    (body.status === "ok" && !outputs);
  const status: ExternalComputeStatus = invalidOutputs ? "error" : body.status;
  const diagnostics = Object.freeze(
    invalidOutputs
      ? [
          ...rawDiagnostics,
          body.outputs !== undefined
            ? "External compute server produced non-finite or malformed outputs."
            : 'External compute server returned status "ok" without outputs.',
        ]
      : rawDiagnostics,
  );

  return Object.freeze({
    protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
    source: "server",
    adapterId:
      typeof body.adapterId === "string" ? body.adapterId : req.adapterId,
    adapterVersion:
      typeof body.adapterVersion === "string"
        ? body.adapterVersion
        : (req.adapterVersion ?? ""),
    adapterDigest:
      typeof body.adapterDigest === "string" ? body.adapterDigest : "",
    status,
    ...(typeof body.backend === "string" ? { backend: body.backend } : {}),
    ...(typeof body.substituted === "string"
      ? { substituted: body.substituted }
      : {}),
    ...(outputs ? { outputs } : {}),
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
    elapsedMs:
      typeof body.elapsedMs === "number" && Number.isFinite(body.elapsedMs)
        ? body.elapsedMs
        : elapsedMs,
    physicalValidity: "not-assessed",
  });
}

// ---------------------------------------------------------------------------
// Async Long-Running Jobs, Parallel Sweeps & Artifact Upload/Download
// ---------------------------------------------------------------------------

export type ExternalJobStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "timeout"
  | "cancelled";

export type ExternalComputeJobRecord = Readonly<{
  jobId: string;
  adapterId: string;
  adapterVersion: string;
  status: ExternalJobStatus;
  submittedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  elapsedMs: number;
  timeoutMs: number;
  result: ExternalComputeServerResponse | null;
  error: string | null;
}>;

export type ExternalComputeSweepRecord = Readonly<{
  sweepId: string;
  adapterId: string;
  adapterVersion: string;
  status:
    | "queued"
    | "running"
    | "completed"
    | "partial"
    | "failed"
    | "cancelled";
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  running: number;
  queued: number;
  workerPoolSize: number;
  submittedAt: number;
  results: readonly Readonly<{
    index: number;
    jobId: string;
    status: ExternalJobStatus;
    elapsedMs: number;
    result: ExternalComputeServerResponse | null;
    error: string | null;
  }>[];
}>;

export function externalArtifactDownloadUrl(artifactId: string): string {
  return `${ARTIFACTS_ENDPOINT}/${encodeURIComponent(artifactId)}`;
}

export async function uploadExternalArtifact(
  data: Blob | ArrayBuffer | Uint8Array | string,
  filename: string,
  mediaType = "application/octet-stream",
  signal?: AbortSignal,
): Promise<ExternalFileValue> {
  const response = await fetch(ARTIFACTS_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": mediaType,
      "X-Filename": filename,
    },
    body: data as BodyInit,
    signal,
  });
  const body: unknown = await response.json();
  if (!response.ok || !isExternalFileValue(body)) {
    const msg =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Artifact upload failed (HTTP ${response.status})`;
    throw new Error(msg);
  }
  return body;
}

export async function submitExternalComputeJob(
  req: ExternalComputeExecuteRequest & { bypassCache?: boolean },
  signal?: AbortSignal,
): Promise<ExternalComputeJobRecord> {
  if (req.allowExecution !== true) {
    throw new Error(APPROVAL_REQUIRED_MESSAGE);
  }
  const response = await fetch(JOBS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      adapterId: req.adapterId,
      ...(req.adapterVersion ? { adapterVersion: req.adapterVersion } : {}),
      inputs: req.inputs,
      ...(req.options ? { options: req.options } : {}),
      allowExecution: true,
      ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
      ...(req.bypassCache ? { bypassCache: true } : {}),
    }),
    signal,
  });
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.jobId !== "string") {
    const msg =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Failed to submit job (HTTP ${response.status})`;
    throw new Error(msg);
  }
  return body as unknown as ExternalComputeJobRecord;
}

export async function pollExternalComputeJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<ExternalComputeJobRecord> {
  const response = await fetch(
    `${JOBS_ENDPOINT}/${encodeURIComponent(jobId)}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal,
    },
  );
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.jobId !== "string") {
    const msg =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Failed to poll job (HTTP ${response.status})`;
    throw new Error(msg);
  }
  return body as unknown as ExternalComputeJobRecord;
}

export async function cancelExternalComputeJob(
  jobId: string,
): Promise<ExternalComputeJobRecord> {
  const response = await fetch(
    `${JOBS_ENDPOINT}/${encodeURIComponent(jobId)}/cancel`,
    { method: "POST", headers: { Accept: "application/json" } },
  );
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.jobId !== "string") {
    const msg =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Failed to cancel job (HTTP ${response.status})`;
    throw new Error(msg);
  }
  return body as unknown as ExternalComputeJobRecord;
}

export async function submitExternalComputeSweep(
  req: Readonly<{
    adapterId: string;
    adapterVersion?: string;
    points: readonly Record<
      string,
      number | readonly number[] | ExternalFileValue | ExternalFieldValue
    >[];
    options?: Record<string, unknown>;
    allowExecution: boolean;
    timeoutMs?: number;
  }>,
  signal?: AbortSignal,
): Promise<ExternalComputeSweepRecord> {
  if (req.allowExecution !== true) {
    throw new Error(APPROVAL_REQUIRED_MESSAGE);
  }
  const response = await fetch(SWEEPS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      protocolVersion: EXTERNAL_COMPUTE_PROTOCOL_VERSION,
      adapterId: req.adapterId,
      ...(req.adapterVersion ? { adapterVersion: req.adapterVersion } : {}),
      points: req.points,
      ...(req.options ? { options: req.options } : {}),
      allowExecution: true,
      ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
    }),
    signal,
  });
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.sweepId !== "string") {
    const msg =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Failed to submit sweep (HTTP ${response.status})`;
    throw new Error(msg);
  }
  return body as unknown as ExternalComputeSweepRecord;
}

export async function pollExternalComputeSweep(
  sweepId: string,
  signal?: AbortSignal,
): Promise<ExternalComputeSweepRecord> {
  const response = await fetch(
    `${SWEEPS_ENDPOINT}/${encodeURIComponent(sweepId)}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal,
    },
  );
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.sweepId !== "string") {
    const msg =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Failed to poll sweep (HTTP ${response.status})`;
    throw new Error(msg);
  }
  return body as unknown as ExternalComputeSweepRecord;
}

export async function cancelExternalComputeSweep(
  sweepId: string,
): Promise<ExternalComputeSweepRecord> {
  const response = await fetch(
    `${SWEEPS_ENDPOINT}/${encodeURIComponent(sweepId)}/cancel`,
    { method: "POST", headers: { Accept: "application/json" } },
  );
  const body: unknown = await response.json();
  if (!response.ok || !isRecord(body) || typeof body.sweepId !== "string") {
    const msg =
      isRecord(body) && typeof body.error === "string"
        ? body.error
        : `Failed to cancel sweep (HTTP ${response.status})`;
    throw new Error(msg);
  }
  return body as unknown as ExternalComputeSweepRecord;
}
