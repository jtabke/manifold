/** Reactive External Compute Panel node contract, synchronous staleness checks,
 * reference extraction, and structural/worksheet validation.
 *
 * Kept decoupled from the async executor registry (`externalCompute.ts`) so
 * synchronous canvas/projection consumers stay lean and cycle-free.
 */

import type { Page } from "./document.ts";
import {
  externalReceiptFor,
  inspectExternalNodeProjection,
  project,
  type Projection,
} from "./worksheetProjection.ts";

export const MAX_EXTERNAL_PAYLOAD_BYTES = 1_048_576; // 1 MiB
export const ADAPTER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const PORT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const MAX_NODE_BINDINGS = 64;

export type ExternalRegimeCheck = {
  name: string;
  ok: boolean;
  detail?: string;
};

export type ExternalComputeCachedReceipt = {
  requestKey: string;
  adapterDigest: string;
  outputs: Record<string, number>; // SI base scalar values
  /** Content-addressed artifact handles for declared non-scalar data outputs. */
  dataOutputs?: Record<string, string>;
  /** Physical validity regime checks reported by the model. */
  regimes?: ExternalRegimeCheck[];
  executedAt: string;
  elapsedMs?: number;
  /** Implementation that produced the outputs, when the tool has several. */
  backend?: string;
  /** Why the preferred implementation was not used. */
  substituted?: string;
};

export type ExternalComputeNodeSpec = {
  adapterId: string;
  adapterVersion: string;
  inputBindings: Record<string, string>; // portName -> upstream regionId
  options?: Record<string, unknown>;
  outputBindings: Record<string, string>; // outputPortName -> target worksheet regionId
  cachedReceipt?: ExternalComputeCachedReceipt;
  /** Results for other inputs, such as other operating corners. */
  otherReceipts?: ExternalComputeCachedReceipt[];
};

export const MAX_OTHER_RECEIPTS = 32;

/** Store a result as the latest one and keep earlier results from the same tool
 * build, so each operating corner can retain its own. */
export function withExternalReceipt(
  spec: ExternalComputeNodeSpec,
  receipt: ExternalComputeCachedReceipt,
): ExternalComputeNodeSpec {
  const { cachedReceipt, otherReceipts, ...rest } = spec;
  const others = [cachedReceipt, ...(otherReceipts ?? [])]
    .filter(
      (r): r is ExternalComputeCachedReceipt =>
        !!r &&
        r.requestKey !== receipt.requestKey &&
        r.adapterDigest === receipt.adapterDigest,
    )
    .slice(0, MAX_OTHER_RECEIPTS);
  return {
    ...rest,
    cachedReceipt: receipt,
    ...(others.length ? { otherReceipts: others } : {}),
  };
}

export type ExternalNodeState =
  | "uncomputed"
  | "current"
  | "stale"
  | "unresolved";

export type ExternalNodeStatus = Readonly<{
  state: ExternalNodeState;
  currentKey: string;
  missingInputs: readonly string[];
  resolvedInputs: Readonly<Record<string, number>>;
}>;

// ---------------------------------------------------------------------------
// Canonical JSON serialization (shared by async registry & sync node validator)
// ---------------------------------------------------------------------------

function normalizeForCanonical(value: unknown, depth = 0): unknown {
  if (depth > 64) {
    throw new Error("Canonical JSON nesting limit exceeded");
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Non-finite number cannot be canonically hashed");
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForCanonical(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        out[key] = normalizeForCanonical(entry, depth + 1);
      }
    }
    return out;
  }
  throw new Error(
    `Unsupported value type '${typeof value}' in canonical payload`,
  );
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeForCanonical(value));
}

// ---------------------------------------------------------------------------
// Reactive External Compute Panel helpers (synchronous staleness & validation)
// ---------------------------------------------------------------------------

function isValidNodeId(s: unknown, max = 128): s is string {
  return (
    typeof s === "string" &&
    !!s.trim() &&
    s.length <= max &&
    !/[\x00-\x1f\x7f]/.test(s)
  );
}

function checkNodeFields(value: unknown, keys: readonly string[], msg: string) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  ) {
    throw Error(msg);
  }
}

/** Fast synchronous canonical input signature for a live external compute panel.
 * Runs in <0.1ms without async Web Crypto and NEVER triggers execution. */
export function computeNodeInputKey(
  page: Page,
  spec: ExternalComputeNodeSpec,
  projection?: Projection,
): string {
  const proj = projection ?? project(page);
  return inspectExternalNodeProjection(proj, spec).currentKey;
}

/** Evaluates live staleness status of an external compute panel synchronously. */
export function evaluateExternalNodeStatus(
  page: Page,
  spec: ExternalComputeNodeSpec,
  projection?: Projection,
): ExternalNodeStatus {
  const proj = projection ?? project(page);
  const { missingInputs, resolvedInputs, currentKey } =
    inspectExternalNodeProjection(proj, spec);
  let state: ExternalNodeState;
  const rows = Object.values(spec.outputBindings ?? {});
  if (missingInputs.length > 0) {
    state = "unresolved";
  } else if (rows.length && rows.every((id) => proj.live?.has(id))) {
    // An approved function answers for any inputs, unless it fails at these.
    state = rows.some((id) => proj.errors.has(id)) ? "uncomputed" : "current";
  } else if (!spec.cachedReceipt) {
    state = "uncomputed";
  } else if (externalReceiptFor(spec, currentKey)) {
    state = "current";
  } else {
    state = "stale";
  }
  return Object.freeze({
    state,
    currentKey,
    missingInputs: Object.freeze(missingInputs),
    resolvedInputs: Object.freeze({ ...resolvedInputs }),
  });
}

/** Returns all unique worksheet region IDs referenced by an external compute panel. */
export function externalNodeReferences(
  spec: ExternalComputeNodeSpec,
): string[] {
  const refs: string[] = [];
  for (const id of Object.values(spec.inputBindings ?? {})) {
    if (id) refs.push(id);
  }
  for (const id of Object.values(spec.outputBindings ?? {})) {
    if (id) refs.push(id);
  }
  return [...new Set(refs)];
}

/** Validates an ExternalComputeNodeSpec stored inside a LivePanel (`kind: "external"`). */
export function validateExternalNodeSpec(
  page: Page,
  spec: ExternalComputeNodeSpec,
  structuralOnly = false,
): void {
  checkNodeFields(
    spec,
    [
      "adapterId",
      "adapterVersion",
      "inputBindings",
      "options",
      "outputBindings",
      "cachedReceipt",
      "otherReceipts",
    ],
    "Check the external compute panel fields.",
  );
  if (
    typeof spec.adapterId !== "string" ||
    !ADAPTER_ID_PATTERN.test(spec.adapterId)
  ) {
    throw Error("Choose a valid external compute adapter ID.");
  }
  if (!isValidNodeId(spec.adapterVersion, 64)) {
    throw Error("Choose a valid external compute adapter version.");
  }
  if (
    !spec.inputBindings ||
    typeof spec.inputBindings !== "object" ||
    Array.isArray(spec.inputBindings)
  ) {
    throw Error("External compute inputBindings must be a port-to-region map.");
  }
  if (
    !spec.outputBindings ||
    typeof spec.outputBindings !== "object" ||
    Array.isArray(spec.outputBindings)
  ) {
    throw Error(
      "External compute outputBindings must be a port-to-region map.",
    );
  }
  const inputEntries = Object.entries(spec.inputBindings);
  const outputEntries = Object.entries(spec.outputBindings);
  if (
    inputEntries.length > MAX_NODE_BINDINGS ||
    outputEntries.length > MAX_NODE_BINDINGS
  ) {
    throw Error(
      `External compute panel supports at most ${MAX_NODE_BINDINGS} bindings per side.`,
    );
  }

  const checkBindingEntries = (
    entries: [string, string][],
    role: "input" | "output",
  ) => {
    for (const [portName, regionId] of entries) {
      if (!PORT_NAME_PATTERN.test(portName)) {
        throw Error(
          `Invalid external compute ${role} port name "${portName}".`,
        );
      }
      if (!isValidNodeId(regionId)) {
        throw Error(
          `Invalid worksheet region ID for external compute ${role} port "${portName}".`,
        );
      }
      if (!structuralOnly) {
        const region = page.regions.find((r) => r.id === regionId);
        if (!region || region.data || region.liveView) {
          throw Error(
            `External compute ${role} port "${portName}" must reference an existing worksheet region.`,
          );
        }
      }
    }
  };
  checkBindingEntries(inputEntries, "input");
  checkBindingEntries(outputEntries, "output");

  if (spec.options !== undefined) {
    if (
      !spec.options ||
      typeof spec.options !== "object" ||
      Array.isArray(spec.options)
    ) {
      throw Error("External compute options must be a JSON object.");
    }
    try {
      const encoded = canonicalJson(spec.options);
      if (
        new TextEncoder().encode(encoded).byteLength >
        MAX_EXTERNAL_PAYLOAD_BYTES
      ) {
        throw Error("External compute options exceed payload size limit.");
      }
    } catch (error) {
      throw Error(
        `Invalid external compute options: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (
    spec.otherReceipts !== undefined &&
    (!Array.isArray(spec.otherReceipts) ||
      spec.otherReceipts.length > MAX_OTHER_RECEIPTS ||
      !spec.cachedReceipt)
  )
    throw Error(
      `External compute panel keeps at most ${MAX_OTHER_RECEIPTS} earlier results after its latest one.`,
    );
  for (const rc of [spec.cachedReceipt, ...(spec.otherReceipts ?? [])]) {
    if (rc === undefined) continue;
    checkNodeFields(
      rc,
      [
        "requestKey",
        "adapterDigest",
        "outputs",
        "dataOutputs",
        "regimes",
        "executedAt",
        "elapsedMs",
        "backend",
        "substituted",
      ],
      "Check the external compute cachedReceipt fields.",
    );
    for (const field of ["backend", "substituted"] as const)
      if (rc[field] !== undefined && !isValidNodeId(rc[field], 240))
        throw Error(`cachedReceipt.${field} must be a short string.`);
    if (!isValidNodeId(rc.requestKey, 256)) {
      throw Error("cachedReceipt.requestKey must be a non-empty string.");
    }
    if (!isValidNodeId(rc.adapterDigest, 256)) {
      throw Error("cachedReceipt.adapterDigest must be a non-empty string.");
    }
    if (!isValidNodeId(rc.executedAt, 128)) {
      throw Error("cachedReceipt.executedAt must be a non-empty timestamp.");
    }
    if (
      rc.elapsedMs !== undefined &&
      (typeof rc.elapsedMs !== "number" ||
        !Number.isFinite(rc.elapsedMs) ||
        rc.elapsedMs < 0)
    ) {
      throw Error("cachedReceipt.elapsedMs must be a non-negative number.");
    }
    if (
      !rc.outputs ||
      typeof rc.outputs !== "object" ||
      Array.isArray(rc.outputs)
    ) {
      throw Error("cachedReceipt.outputs must be a port-to-number map.");
    }
    for (const [portName, value] of Object.entries(rc.outputs)) {
      if (!PORT_NAME_PATTERN.test(portName)) {
        throw Error(`Invalid cachedReceipt output port "${portName}".`);
      }
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw Error(
          `cachedReceipt output "${portName}" must be a finite scalar number.`,
        );
      }
    }
    if (rc.dataOutputs !== undefined) {
      if (
        !rc.dataOutputs ||
        typeof rc.dataOutputs !== "object" ||
        Array.isArray(rc.dataOutputs)
      ) {
        throw Error(
          "cachedReceipt.dataOutputs must be a port-to-handle string map.",
        );
      }
      for (const [portName, handle] of Object.entries(rc.dataOutputs)) {
        if (!PORT_NAME_PATTERN.test(portName)) {
          throw Error(`Invalid cachedReceipt data output port "${portName}".`);
        }
        if (!isValidNodeId(handle, 256)) {
          throw Error(
            `cachedReceipt data output "${portName}" must be a short handle string.`,
          );
        }
      }
    }
    if (rc.regimes !== undefined) {
      if (!Array.isArray(rc.regimes) || rc.regimes.length > 32) {
        throw Error(
          "cachedReceipt.regimes must be a list of at most 32 checks.",
        );
      }
      for (const item of rc.regimes) {
        checkNodeFields(
          item,
          ["name", "ok", "detail"],
          "Check cachedReceipt.regimes fields.",
        );
        if (!isValidNodeId(item.name, 80) || typeof item.ok !== "boolean") {
          throw Error("Each regime check needs a short name and boolean ok.");
        }
        if (item.detail !== undefined && !isValidNodeId(item.detail, 240)) {
          throw Error("cachedReceipt.regimes[].detail must be a short string.");
        }
      }
    }
  }
}
