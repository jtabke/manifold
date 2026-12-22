import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { Quantity } from "../../notebook/math";
import { scientificQuantity } from "../../notebook/scientific";
import {
  createLocalBuiltinAdapters,
  ExternalComputeRegistry,
  type ExternalAdapterSpec,
  type ExternalComputeReceipt,
  type ExternalComputeValue,
  type ExternalPortSpec,
} from "../externalCompute";
import { formatCompactNumber } from "../solverMath";

type Props = {
  onInsertEquation?: (text: string) => void;
};

type UiAdapterEntry = {
  spec: ExternalAdapterSpec;
  adapterDigest: string;
  transport: string;
};

type NormalizedOutput = {
  name: string;
  unit: string;
  kind: "scalar" | "vector";
  scalarValue?: number;
  vectorValue?: readonly number[];
  description?: string;
};

type UiReceipt = {
  status: ExternalComputeReceipt["status"];
  requestKey: string;
  adapterDigest: string;
  cached: boolean;
  elapsedMs: number;
  diagnostics: readonly string[];
  outputs: NormalizedOutput[];
  physicalValidity: string;
  source: "server" | "local";
};

const MATERIAL_PRESETS = [
  "Al-6061-T6",
  "Al-7075-T6",
  "Ti-6Al-4V",
  "CFRP-UD",
  "4130-Steel",
  "Cu-C110",
] as const;

const ODE_MODEL_PRESETS = [
  "thermal_rc",
  "damped_oscillator",
  "rocket_ascent",
  "battery_rc",
] as const;

function defaultInputString(adapterId: string, port: ExternalPortSpec): string {
  if (port.default !== undefined) {
    return Array.isArray(port.default)
      ? port.default.join(", ")
      : String(port.default);
  }
  if (adapterId === "atmosphere.isa" && port.name === "altitude") return "1000";
  if (adapterId === "root.brent" && port.name === "reynolds") return "100000";
  if (adapterId === "root.brent" && port.name === "relative_roughness")
    return "0.0002";
  if (adapterId === "ode.rk45") {
    if (port.name === "t_start") return "0";
    if (port.name === "t_end") return "60";
    if (port.name === "y0") return "25, 25";
    if (port.name === "params") return "20, 0.5, 40, 25";
  }
  if (adapterId === "materials.beam") {
    if (port.name === "width") return "0.04";
    if (port.name === "height") return "0.06";
    if (port.name === "length") return "1.0";
    if (port.name === "tip_load") return "500";
  }
  if (port.optional) return "";
  if (port.kind === "vector") return "0, 1";
  if (port.min !== undefined && port.min > 0) return String(port.min);
  return "1";
}

function isQuantityValue(v: unknown): v is Quantity {
  return (
    !!v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    typeof (v as Quantity).value === "number" &&
    Array.isArray((v as Quantity).dimension)
  );
}

function quantityToPortScalar(q: Quantity, unit: string): number {
  try {
    const unitQ = scientificQuantity(1, unit);
    if (Number.isFinite(unitQ.value) && Math.abs(unitQ.value) > 1e-30) {
      return q.value / unitQ.value;
    }
  } catch {
    // Fall back to raw value
  }
  return q.value;
}

function formatEquationLiteral(val: number): string {
  if (!Number.isFinite(val)) return "0";
  if (Math.abs(val) < 1e-15) return "0";
  const abs = Math.abs(val);
  if (abs >= 1e5 || abs < 1e-3) return val.toExponential(5);
  return Number(val.toPrecision(6)).toString();
}

function sanitizeEquationSymbol(adapterId: string, portName: string): string {
  const prefix =
    adapterId.split(".")[0]?.replace(/[^A-Za-z0-9_]/g, "") || "ext";
  const cleanPort = portName.replace(/[^A-Za-z0-9_]/g, "_");
  const candidate = `${prefix}_${cleanPort}`;
  return /^[A-Za-z]/.test(candidate) ? candidate : `ext_${candidate}`;
}

function normalizeCapabilitiesResponse(raw: unknown): UiAdapterEntry[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as { adapters?: unknown[] };
  if (!Array.isArray(obj.adapters)) return [];
  const list: UiAdapterEntry[] = [];
  for (const item of obj.adapters) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.spec && typeof rec.spec === "object") {
      list.push({
        spec: rec.spec as ExternalAdapterSpec,
        adapterDigest:
          typeof rec.adapterDigest === "string" ? rec.adapterDigest : "",
        transport: typeof rec.transport === "string" ? rec.transport : "server",
      });
    } else if (typeof rec.id === "string" && Array.isArray(rec.inputs)) {
      const { adapterDigest, transport, ...specFields } = rec;
      list.push({
        spec: specFields as unknown as ExternalAdapterSpec,
        adapterDigest: typeof adapterDigest === "string" ? adapterDigest : "",
        transport:
          typeof transport === "string" ? transport : "subprocess-python",
      });
    }
  }
  return list;
}

/** Opt-in External Compute Runner Studio Tab.
 * Discovers registered adapters from `GET /api/external-compute/capabilities`
 * (falling back gracefully to local `createLocalBuiltinAdapters()` when offline),
 * never auto-executes, requires explicit human click (`allowExecution: true`),
 * shows SHA-256 cache/timing receipts, and offers 1-click Insert as Equation. */
export function InspectorComputeTab({ onInsertEquation }: Props) {
  const localRegistryRef = useRef<ExternalComputeRegistry | null>(null);
  const getLocalRegistry = useCallback(() => {
    if (!localRegistryRef.current) {
      const reg = new ExternalComputeRegistry();
      for (const adapter of createLocalBuiltinAdapters()) {
        reg.register(adapter);
      }
      localRegistryRef.current = reg;
    }
    return localRegistryRef.current;
  }, []);

  const [adapters, setAdapters] = useState<UiAdapterEntry[]>([]);
  const [backendMode, setBackendMode] = useState<
    "loading" | "server" | "local"
  >("loading");
  const [selectedKey, setSelectedKey] = useState("");
  const [inputDrafts, setInputDrafts] = useState<Record<string, string>>({});
  const [presetOption, setPresetOption] = useState<string>("");
  const [optionsJson, setOptionsJson] = useState("");
  const [running, setRunning] = useState(false);
  const [receipt, setReceipt] = useState<UiReceipt | null>(null);
  const [clientError, setClientError] = useState("");
  const [insertedPort, setInsertedPort] = useState<string | null>(null);

  const loadCapabilities = useCallback(async () => {
    setBackendMode("loading");
    setClientError("");
    try {
      const resp = await fetch("/api/external-compute/capabilities", {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      if (resp.ok) {
        const json = await resp.json();
        const remote = normalizeCapabilitiesResponse(json);
        if (remote.length > 0) {
          setAdapters(remote);
          setBackendMode("server");
          return;
        }
      }
    } catch {
      // Offline or endpoint not enabled; fall back seamlessly to local TS adapters
    }
    const localSnap = await getLocalRegistry().inspectCapabilities();
    setAdapters(
      localSnap.adapters.map((a) => ({
        spec: a.spec,
        adapterDigest: a.adapterDigest,
        transport: a.transport,
      })),
    );
    setBackendMode("local");
  }, [getLocalRegistry]);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  const selected = useMemo(() => {
    if (!adapters.length) return null;
    return (
      adapters.find((a) => `${a.spec.id}@${a.spec.version}` === selectedKey) ??
      adapters[0]
    );
  }, [adapters, selectedKey]);

  // Reset input form defaults whenever selected adapter changes
  useEffect(() => {
    if (!selected) return;
    const key = `${selected.spec.id}@${selected.spec.version}`;
    if (selectedKey !== key) setSelectedKey(key);
    const nextDrafts: Record<string, string> = {};
    for (const port of selected.spec.inputs) {
      nextDrafts[port.name] = defaultInputString(selected.spec.id, port);
    }
    setInputDrafts(nextDrafts);
    if (selected.spec.id === "materials.beam") {
      setPresetOption(MATERIAL_PRESETS[0]);
    } else if (selected.spec.id === "ode.rk45") {
      setPresetOption(ODE_MODEL_PRESETS[0]);
    } else {
      setPresetOption("");
    }
    setOptionsJson("");
    setReceipt(null);
    setClientError("");
  }, [selected?.spec.id, selected?.spec.version]);

  const handleRun = async () => {
    if (!selected || running) return;
    setRunning(true);
    setClientError("");
    try {
      const rawInputs: Record<string, number | number[]> = {};
      const qtyInputs: Record<string, ExternalComputeValue> = {};

      for (const port of selected.spec.inputs) {
        const text = (inputDrafts[port.name] ?? "").trim();
        if (!text) {
          if (port.optional) continue;
          throw new Error(
            `Required input "${port.name}" (${port.unit}) is empty.`,
          );
        }
        if (port.kind === "vector") {
          const vals = text
            .split(/[\s,]+/)
            .filter(Boolean)
            .map((tok) => Number(tok));
          if (!vals.length || vals.some((v) => !Number.isFinite(v))) {
            throw new Error(
              `Vector input "${port.name}" must be comma-separated finite numbers.`,
            );
          }
          rawInputs[port.name] = vals;
          qtyInputs[port.name] = vals;
        } else {
          const num = Number(text);
          if (!Number.isFinite(num)) {
            throw new Error(`Input "${port.name}" must be a finite number.`);
          }
          rawInputs[port.name] = num;
          qtyInputs[port.name] = scientificQuantity(num, port.unit);
        }
      }

      let parsedOpts: Record<string, unknown> = {};
      if (selected.spec.id === "materials.beam" && presetOption) {
        parsedOpts.material = presetOption;
      } else if (selected.spec.id === "ode.rk45" && presetOption) {
        parsedOpts.model = presetOption;
      }
      if (optionsJson.trim()) {
        const extra = JSON.parse(optionsJson);
        if (!extra || typeof extra !== "object" || Array.isArray(extra)) {
          throw new Error("Options JSON must be a plain object.");
        }
        parsedOpts = { ...parsedOpts, ...(extra as Record<string, unknown>) };
      }

      const normalizeOutputs = (
        rawOut: Record<string, unknown> | undefined,
      ): NormalizedOutput[] => {
        if (!rawOut) return [];
        const rows: NormalizedOutput[] = [];
        for (const port of selected.spec.outputs) {
          const val = rawOut[port.name];
          if (val === undefined) continue;
          if (port.kind === "vector" || Array.isArray(val)) {
            if (Array.isArray(val)) {
              rows.push({
                name: port.name,
                unit: port.unit,
                kind: "vector",
                vectorValue: val.filter(
                  (x): x is number => typeof x === "number",
                ),
                description: port.description,
              });
            }
          } else if (typeof val === "number") {
            rows.push({
              name: port.name,
              unit: port.unit,
              kind: "scalar",
              scalarValue: val,
              description: port.description,
            });
          } else if (isQuantityValue(val)) {
            rows.push({
              name: port.name,
              unit: port.unit,
              kind: "scalar",
              scalarValue: quantityToPortScalar(val, port.unit),
              description: port.description,
            });
          }
        }
        return rows;
      };

      if (backendMode === "server") {
        const resp = await fetch("/api/external-compute/execute", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            adapterId: selected.spec.id,
            adapterVersion: selected.spec.version,
            inputs: rawInputs,
            options: parsedOpts,
            allowExecution: true,
          }),
        });
        const payload = (await resp.json()) as Record<string, unknown>;
        if (!resp.ok && !payload.status) {
          throw new Error(
            typeof payload.error === "string"
              ? payload.error
              : `Server returned HTTP ${resp.status}`,
          );
        }
        setReceipt({
          status:
            (payload.status as ExternalComputeReceipt["status"]) ??
            (resp.ok ? "ok" : "error"),
          requestKey:
            typeof payload.requestKey === "string" ? payload.requestKey : "",
          adapterDigest:
            typeof payload.adapterDigest === "string"
              ? payload.adapterDigest
              : selected.adapterDigest,
          cached: payload.cached === true,
          elapsedMs:
            typeof payload.elapsedMs === "number" ? payload.elapsedMs : 0,
          diagnostics: Array.isArray(payload.diagnostics)
            ? payload.diagnostics.filter(
                (d): d is string => typeof d === "string",
              )
            : typeof payload.error === "string"
              ? [payload.error]
              : [],
          outputs: normalizeOutputs(
            payload.outputs as Record<string, unknown> | undefined,
          ),
          physicalValidity:
            typeof payload.physicalValidity === "string"
              ? payload.physicalValidity
              : "not-assessed",
          source: "server",
        });
      } else {
        const localReceipt = await getLocalRegistry().execute(
          {
            adapterId: selected.spec.id,
            adapterVersion: selected.spec.version,
            inputs: qtyInputs,
            options: parsedOpts,
          },
          { allowExecution: true },
        );
        setReceipt({
          status: localReceipt.status,
          requestKey: localReceipt.requestKey,
          adapterDigest: localReceipt.adapterDigest,
          cached: localReceipt.cached,
          elapsedMs: localReceipt.elapsedMs,
          diagnostics: localReceipt.diagnostics ?? [],
          outputs: normalizeOutputs(
            localReceipt.outputs as Record<string, unknown> | undefined,
          ),
          physicalValidity: localReceipt.physicalValidity,
          source: "local",
        });
      }
    } catch (err) {
      setClientError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleInsert = (out: NormalizedOutput) => {
    if (!onInsertEquation || !selected || out.scalarValue === undefined) return;
    const sym = sanitizeEquationSymbol(selected.spec.id, out.name);
    const valStr = formatEquationLiteral(out.scalarValue);
    const eqText =
      out.unit && out.unit !== "1"
        ? `${sym} = ${valStr} ${out.unit}`
        : `${sym} = ${valStr}`;
    onInsertEquation(eqText);
    setInsertedPort(out.name);
    setTimeout(() => setInsertedPort(null), 1200);
  };

  return (
    <div className="ei-scroll" data-inspector-compute="">
      <div className="ei-obj-banner">
        <Cpu size={14} />
        <div>
          <strong>External Compute Runner</strong>
          <span>
            <ShieldCheck size={11} />
            Opt-in execution ·{" "}
            {backendMode === "server"
              ? "Host API connected"
              : backendMode === "local"
                ? "Local TS fallback"
                : "Discovering adapters…"}
          </span>
        </div>
        <button
          type="button"
          className="cl-try-btn"
          style={{ marginLeft: "auto" }}
          data-compute-refresh=""
          onClick={() => void loadCapabilities()}
          title="Refresh external compute capabilities"
        >
          <RefreshCw size={11} />
        </button>
      </div>

      <div className="js-body" style={{ gap: 12 }}>
        {!selected ? (
          <div className="cl-empty">
            {backendMode === "loading"
              ? "Discovering registered compute adapters…"
              : "No external compute adapters available."}
          </div>
        ) : (
          <>
            {/* Adapter Selector */}
            <section className="js-section">
              <div
                className="ei-form-grid"
                style={{ gridTemplateColumns: "1fr" }}
              >
                <label>
                  Registered Adapter
                  <select
                    value={`${selected.spec.id}@${selected.spec.version}`}
                    data-compute-adapter=""
                    onChange={(e) => setSelectedKey(e.target.value)}
                  >
                    {adapters.map((a) => {
                      const k = `${a.spec.id}@${a.spec.version}`;
                      return (
                        <option key={k} value={k}>
                          {a.spec.id} — {a.spec.label} (v{a.spec.version})
                        </option>
                      );
                    })}
                  </select>
                </label>
              </div>
              {selected.spec.description && (
                <small
                  style={{
                    fontSize: 10.5,
                    color: "var(--canvas-muted)",
                    lineHeight: 1.4,
                  }}
                >
                  {selected.spec.description}
                </small>
              )}
            </section>

            {/* Preset Option Selector for materials.beam / ode.rk45 */}
            {selected.spec.id === "materials.beam" && (
              <section className="js-section">
                <div
                  className="ei-form-grid"
                  style={{ gridTemplateColumns: "1fr" }}
                >
                  <label>
                    Material Preset
                    <select
                      value={presetOption}
                      data-compute-preset=""
                      onChange={(e) => setPresetOption(e.target.value)}
                    >
                      {MATERIAL_PRESETS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </section>
            )}
            {selected.spec.id === "ode.rk45" && (
              <section className="js-section">
                <div
                  className="ei-form-grid"
                  style={{ gridTemplateColumns: "1fr" }}
                >
                  <label>
                    ODE Model Preset
                    <select
                      value={presetOption}
                      data-compute-preset=""
                      onChange={(e) => setPresetOption(e.target.value)}
                    >
                      {ODE_MODEL_PRESETS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </section>
            )}

            {/* Typed Unit-Labeled Inputs */}
            <section className="js-section">
              <div className="js-sec-head">
                <span>Input Ports ({selected.spec.inputs.length})</span>
                <small className="ei-hint-muted">{selected.transport}</small>
              </div>
              <div className="ei-form-grid">
                {selected.spec.inputs.map((port) => (
                  <label
                    key={port.name}
                    title={port.description}
                    style={
                      port.kind === "vector"
                        ? { gridColumn: "1 / -1" }
                        : undefined
                    }
                  >
                    <span>
                      {port.name}
                      {port.unit && port.unit !== "1" ? ` (${port.unit})` : ""}
                      {port.optional ? " · opt" : ""}
                    </span>
                    <input
                      type="text"
                      data-compute-input={port.name}
                      value={inputDrafts[port.name] ?? ""}
                      placeholder={
                        port.kind === "vector"
                          ? "e.g. 0, 1"
                          : port.default !== undefined
                            ? String(port.default)
                            : ""
                      }
                      onChange={(e) =>
                        setInputDrafts((prev) => ({
                          ...prev,
                          [port.name]: e.target.value,
                        }))
                      }
                    />
                  </label>
                ))}
              </div>

              <div
                className="ei-form-grid"
                style={{ gridTemplateColumns: "1fr" }}
              >
                <label>
                  Extra Options JSON (optional)
                  <input
                    type="text"
                    placeholder='e.g. {"force_turbulent": true}'
                    value={optionsJson}
                    onChange={(e) => setOptionsJson(e.target.value)}
                  />
                </label>
              </div>

              {/* Explicit Human-Clicked Run Button */}
              <button
                type="button"
                className="cl-solve-btn"
                style={{ marginLeft: 0, justifyContent: "center" }}
                data-compute-run=""
                disabled={running}
                onClick={() => void handleRun()}
              >
                <Play size={12} />{" "}
                {running ? "Executing Adapter…" : "Run Adapter (Opt-In)"}
              </button>
            </section>

            {clientError && (
              <div className="js-banner" data-status="infeasible">
                <AlertTriangle size={14} />
                <div>
                  <strong>Validation / Request Error</strong>
                  <small>{clientError}</small>
                </div>
              </div>
            )}

            {/* Execution Receipt & Outputs */}
            {receipt && (
              <section className="js-section" data-compute-receipt="">
                <div
                  className="js-banner"
                  data-status={
                    receipt.status === "ok" ? "already-feasible" : "infeasible"
                  }
                >
                  {receipt.status === "ok" ? (
                    <CheckCircle2 size={15} />
                  ) : (
                    <AlertTriangle size={15} />
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong>
                      {receipt.status === "ok"
                        ? `${selected.spec.id} completed`
                        : `Execution ${receipt.status}`}
                    </strong>
                    <small
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                        marginTop: 2,
                      }}
                    >
                      <span
                        className="ei-pill-tag"
                        data-compute-cache={receipt.cached ? "hit" : "miss"}
                      >
                        <Database size={9} />{" "}
                        {receipt.cached ? "SHA-256 Cache Hit" : "Fresh Run"}
                      </span>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 3,
                        }}
                      >
                        <Clock size={10} /> {receipt.elapsedMs.toFixed(1)} ms
                      </span>
                      {receipt.requestKey && (
                        <span
                          title={`SHA-256 request key: ${receipt.requestKey}`}
                          style={{
                            fontFamily:
                              "ui-monospace, SFMono-Regular, Menlo, monospace",
                          }}
                        >
                          #{receipt.requestKey.slice(0, 10)}
                        </span>
                      )}
                    </small>
                  </div>
                </div>

                {receipt.diagnostics.length > 0 && (
                  <div className="js-var-list">
                    {receipt.diagnostics.map((diag, idx) => (
                      <div
                        key={idx}
                        className="js-var-row"
                        style={{
                          fontSize: 10.5,
                          color: "var(--canvas-muted)",
                        }}
                      >
                        {diag}
                      </div>
                    ))}
                  </div>
                )}

                {receipt.outputs.length > 0 && (
                  <>
                    <div className="js-sec-head">
                      <span>Outputs ({receipt.outputs.length})</span>
                      <small className="ei-hint-muted">
                        validity: {receipt.physicalValidity}
                      </small>
                    </div>
                    <div className="js-var-list">
                      {receipt.outputs.map((out) => (
                        <div
                          key={out.name}
                          className="js-var-row"
                          title={out.description}
                        >
                          <strong>{out.name}</strong>
                          <span className="js-var-vals">
                            {out.kind === "scalar" &&
                            out.scalarValue !== undefined ? (
                              <b>
                                {Math.abs(out.scalarValue) < 1e-3 &&
                                Math.abs(out.scalarValue) > 0
                                  ? out.scalarValue.toExponential(3)
                                  : formatCompactNumber(out.scalarValue)}
                                {out.unit && out.unit !== "1"
                                  ? ` ${out.unit}`
                                  : ""}
                              </b>
                            ) : (
                              <b>
                                [{out.vectorValue?.length ?? 0} pts]
                                {out.unit && out.unit !== "1"
                                  ? ` ${out.unit}`
                                  : ""}
                              </b>
                            )}
                          </span>
                          {out.kind === "scalar" &&
                            out.scalarValue !== undefined &&
                            onInsertEquation && (
                              <button
                                type="button"
                                className="cl-try-btn"
                                data-compute-insert={out.name}
                                onClick={() => handleInsert(out)}
                                title={`Insert ${out.name} as a worksheet equation`}
                              >
                                {insertedPort === out.name ? (
                                  <>
                                    <Check size={10} /> Added
                                  </>
                                ) : (
                                  <>
                                    <Plus size={10} /> Insert
                                  </>
                                )}
                              </button>
                            )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
