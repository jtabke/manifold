import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { Page } from "../document";
import {
  isExternalFieldValue,
  isExternalFileValue,
  type ExternalAdapterSpec,
  type ExternalComputeNodeSpec,
  type ExternalFieldValue,
  type ExternalFileValue,
  type ExternalPortSpec,
  type ExternalRawValue,
} from "../externalCompute";
import {
  executeExternalCompute,
  externalArtifactDownloadUrl,
  fetchExternalComputeCapabilities,
  type ExternalComputeServerResponse,
  type ExternalComputeSource,
} from "../externalComputeClient";
import { formatCompactNumber } from "../solverMath";
import { project } from "../worksheetProjection";

type Props = {
  page?: Page;
  onInsertEquation?: (text: string) => void;
  onCreateExternalNode?: (
    spec: ExternalComputeNodeSpec,
    title?: string,
  ) => void;
};

type NormalizedOutput = {
  name: string;
  unit: string;
  kind: "scalar" | "vector" | "file" | "field";
  scalarValue?: number;
  vectorValue?: readonly number[];
  fileValue?: ExternalFileValue;
  fieldValue?: ExternalFieldValue;
  description?: string;
};

type UiReceipt = {
  status: ExternalComputeServerResponse["status"];
  adapterDigest: string;
  elapsedMs: number;
  diagnostics: readonly string[];
  outputs: NormalizedOutput[];
  physicalValidity: string;
  source: ExternalComputeSource;
};

type AdapterPresetConfig = {
  label: string;
  optionKey: string;
  choices: readonly string[];
};

const ADAPTER_PRESETS: Readonly<Record<string, AdapterPresetConfig>> = {
  "materials.beam": {
    label: "Material Preset",
    optionKey: "material",
    choices: [
      "Al-6061-T6",
      "Al-7075-T6",
      "Ti-6Al-4V",
      "CFRP-UD",
      "4130-Steel",
      "Cu-C110",
    ],
  },
  "ode.rk45": {
    label: "ODE Model Preset",
    optionKey: "model",
    choices: ["thermal_rc", "damped_oscillator", "rocket_ascent", "battery_rc"],
  },
  "thermo.fluid": {
    label: "Working Fluid",
    optionKey: "fluid",
    choices: ["Air", "Water", "R134a", "Nitrogen", "Glycol50"],
  },
  "cad.solid": {
    label: "3D Solid Shape",
    optionKey: "shape",
    choices: ["box", "cylinder", "tube", "i_beam", "enclosure"],
  },
  "circuit.ac": {
    label: "Circuit Topology",
    optionKey: "topology",
    choices: ["buck", "rlc_series"],
  },
};

function defaultInputString(adapterId: string, port: ExternalPortSpec): string {
  if (port.default !== undefined) {
    return Array.isArray(port.default)
      ? port.default.join(", ")
      : String(port.default);
  }
  if (adapterId === "atmosphere.isa" && port.name === "altitude") return "1000";
  if (adapterId === "root.brent") {
    if (port.name === "reynolds") return "100000";
    if (port.name === "relative_roughness") return "0.0002";
  }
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
  if (adapterId === "thermo.fluid") {
    if (port.name === "temperature") return "300";
    if (port.name === "pressure") return "101325";
  }
  if (adapterId === "cad.solid") {
    if (port.name === "length") return "0.2";
    if (port.name === "width") return "0.1";
    if (port.name === "height") return "0.05";
    if (port.name === "wall") return "0.005";
    if (port.name === "density") return "2700";
  }
  if (adapterId === "circuit.ac") {
    if (port.name === "v_in") return "24";
    if (port.name === "v_out") return "12";
    if (port.name === "i_load") return "5";
    if (port.name === "f_sw") return "100000";
    if (port.name === "l_ind") return "0.000047";
    if (port.name === "c_out") return "0.0001";
    if (port.name === "r_ds") return "0.015";
    if (port.name === "r_esr") return "0.01";
  }
  if (adapterId === "catalog.normalize") {
    if (port.name === "values") return "12.5, 18.0, 24.9, 31.2";
    if (port.name === "scale") return "1";
    if (port.name === "offset") return "0";
  }
  if (adapterId === "fea.plate_2d") {
    if (port.name === "length") return "0.1";
    if (port.name === "width") return "0.1";
    if (port.name === "thickness") return "0.005";
    if (port.name === "power") return "50";
    if (port.name === "k") return "205";
    if (port.name === "t_edge") return "298.15";
  }
  if (port.optional) return "";
  if (port.kind === "vector") return "0, 1";
  if (port.min !== undefined && port.min > 0) return String(port.min);
  return "1";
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

function normalizeResponseOutputs(
  spec: ExternalAdapterSpec,
  rawOut: Readonly<Record<string, ExternalRawValue>> | undefined,
): NormalizedOutput[] {
  if (!rawOut) return [];
  const rows: NormalizedOutput[] = [];
  for (const port of spec.outputs) {
    const val = rawOut[port.name];
    if (val === undefined) continue;
    if (isExternalFileValue(val)) {
      rows.push({
        name: port.name,
        unit: port.unit,
        kind: "file",
        fileValue: val,
        description: port.description,
      });
    } else if (isExternalFieldValue(val)) {
      rows.push({
        name: port.name,
        unit: val.unit || port.unit,
        kind: "field",
        fieldValue: val,
        scalarValue: val.summary.max,
        description: port.description,
      });
    } else if (port.kind === "vector" || Array.isArray(val)) {
      if (Array.isArray(val)) {
        rows.push({
          name: port.name,
          unit: port.unit,
          kind: "vector",
          vectorValue: val.filter((x): x is number => typeof x === "number"),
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
    }
  }
  return rows;
}

/** Opt-in External Compute Runner Studio Tab.
 * Discovers registered adapters via `fetchExternalComputeCapabilities`
 * (falling back gracefully to pure-TS built-ins when offline), supports option
 * presets for all 8 adapters, executes only on explicit human click via
 * `executeExternalCompute`, offers 1-click Insert as Equation, and can spawn a
 * reactive `ExternalComputeNodeSpec` card pre-bound to matching worksheet symbols. */
export function InspectorComputeTab({
  page,
  onInsertEquation,
  onCreateExternalNode,
}: Props) {
  const [adapters, setAdapters] = useState<ExternalAdapterSpec[]>([]);
  const [backendMode, setBackendMode] = useState<
    "loading" | ExternalComputeSource
  >("loading");
  const [selectedKey, setSelectedKey] = useState("");
  const [inputDrafts, setInputDrafts] = useState<Record<string, string>>({});
  const [presetOption, setPresetOption] = useState<string>("");
  const [optionsJson, setOptionsJson] = useState("");
  const [running, setRunning] = useState(false);
  const [receipt, setReceipt] = useState<UiReceipt | null>(null);
  const [clientError, setClientError] = useState("");
  const [insertedPort, setInsertedPort] = useState<string | null>(null);
  const [nodeCreated, setNodeCreated] = useState(false);

  const capAbortRef = useRef<AbortController | null>(null);
  const runAbortRef = useRef<AbortController | null>(null);
  const activeAdapterKeyRef = useRef("");

  const loadCapabilities = useCallback(async () => {
    capAbortRef.current?.abort();
    const controller = new AbortController();
    capAbortRef.current = controller;
    setBackendMode("loading");
    setClientError("");
    try {
      const caps = await fetchExternalComputeCapabilities(controller.signal);
      if (controller.signal.aborted) return;
      setAdapters(caps.adapters);
      setBackendMode(caps.source);
    } catch (err) {
      if (controller.signal.aborted) return;
      setClientError(err instanceof Error ? err.message : String(err));
      setBackendMode("local-builtin");
    }
  }, []);

  useEffect(() => {
    void loadCapabilities();
    return () => {
      capAbortRef.current?.abort();
      runAbortRef.current?.abort();
    };
  }, [loadCapabilities]);

  const selected = useMemo(() => {
    if (!adapters.length) return null;
    return (
      adapters.find((a) => `${a.id}@${a.version}` === selectedKey) ??
      adapters[0]
    );
  }, [adapters, selectedKey]);
  activeAdapterKeyRef.current = selected
    ? `${selected.id}@${selected.version}`
    : "";

  const activePreset = selected ? ADAPTER_PRESETS[selected.id] : undefined;

  // Reset input form defaults whenever selected adapter changes
  useEffect(() => {
    runAbortRef.current?.abort();
    runAbortRef.current = null;
    setRunning(false);
    if (!selected) return;
    const key = `${selected.id}@${selected.version}`;
    if (selectedKey !== key) setSelectedKey(key);
    const nextDrafts: Record<string, string> = {};
    for (const port of selected.inputs) {
      nextDrafts[port.name] = defaultInputString(selected.id, port);
    }
    setInputDrafts(nextDrafts);
    const presetCfg = ADAPTER_PRESETS[selected.id];
    setPresetOption(presetCfg ? presetCfg.choices[0] : "");
    setOptionsJson("");
    setReceipt(null);
    setClientError("");
  }, [selected?.id, selected?.version]);

  // Pre-match worksheet symbols for reactive External Compute Node creation
  const matchedBindings = useMemo(() => {
    const inputBindings: Record<string, string> = {};
    const outputBindings: Record<string, string> = {};
    if (!page || !selected) {
      return { inputBindings, outputBindings };
    }
    const proj = project(page);
    const regionByLowerName = new Map<string, string>();
    for (const r of page.regions) {
      if (r.data || r.liveView) continue;
      const st = proj.statements.get(r.id);
      if (!st?.name || proj.errors.has(r.id)) continue;
      const key = st.name.toLowerCase();
      if (!regionByLowerName.has(key)) {
        regionByLowerName.set(key, r.id);
      }
    }
    const usedRegions = new Set<string>();
    const prefix =
      selected.id.split(".")[0]?.replace(/[^A-Za-z0-9_]/g, "") || "ext";

    for (const port of selected.inputs) {
      if (port.kind === "vector") continue;
      const exact = regionByLowerName.get(port.name.toLowerCase());
      const prefixed = regionByLowerName.get(
        `${prefix}_${port.name}`.toLowerCase(),
      );
      const rid = exact ?? prefixed;
      if (rid) {
        inputBindings[port.name] = rid;
        usedRegions.add(rid);
      }
    }
    for (const port of selected.outputs) {
      if (port.kind === "vector") continue;
      const exact = regionByLowerName.get(port.name.toLowerCase());
      const prefixed = regionByLowerName.get(
        `${prefix}_${port.name}`.toLowerCase(),
      );
      const rid =
        exact && !usedRegions.has(exact)
          ? exact
          : prefixed && !usedRegions.has(prefixed)
            ? prefixed
            : undefined;
      if (rid) {
        outputBindings[port.name] = rid;
        usedRegions.add(rid);
      }
    }
    return { inputBindings, outputBindings };
  }, [page, selected]);

  const buildCurrentOptions = useCallback((): Record<string, unknown> => {
    let parsedOpts: Record<string, unknown> = {};
    if (activePreset && presetOption) {
      parsedOpts[activePreset.optionKey] = presetOption;
    }
    if (optionsJson.trim()) {
      const extra = JSON.parse(optionsJson);
      if (!extra || typeof extra !== "object" || Array.isArray(extra)) {
        throw new Error("Options JSON must be a plain object.");
      }
      parsedOpts = { ...parsedOpts, ...(extra as Record<string, unknown>) };
    }
    return parsedOpts;
  }, [activePreset, presetOption, optionsJson]);

  const handleRun = async () => {
    if (!selected || runAbortRef.current) return;
    const adapter = selected;
    const adapterKey = `${adapter.id}@${adapter.version}`;
    const controller = new AbortController();
    runAbortRef.current = controller;
    setRunning(true);
    setClientError("");
    try {
      const rawInputs: Record<string, number | number[]> = {};

      for (const port of adapter.inputs) {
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
        } else {
          const num = Number(text);
          if (!Number.isFinite(num)) {
            throw new Error(`Input "${port.name}" must be a finite number.`);
          }
          rawInputs[port.name] = num;
        }
      }

      const parsedOpts = buildCurrentOptions();

      const res = await executeExternalCompute(
        {
          adapterId: adapter.id,
          adapterVersion: adapter.version,
          inputs: rawInputs,
          options: parsedOpts,
          allowExecution: true,
        },
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        activeAdapterKeyRef.current !== adapterKey
      ) {
        return;
      }

      setReceipt({
        status: res.status,
        adapterDigest: res.adapterDigest,
        elapsedMs: res.elapsedMs,
        diagnostics: res.diagnostics ?? [],
        outputs: normalizeResponseOutputs(adapter, res.outputs),
        physicalValidity: res.physicalValidity,
        source: res.source,
      });
    } catch (err) {
      if (
        controller.signal.aborted ||
        activeAdapterKeyRef.current !== adapterKey
      ) {
        return;
      }
      setClientError(err instanceof Error ? err.message : String(err));
    } finally {
      if (runAbortRef.current === controller) {
        runAbortRef.current = null;
        setRunning(false);
      }
    }
  };

  const handleCreateNode = () => {
    if (!selected || !onCreateExternalNode) return;
    setClientError("");
    try {
      const parsedOpts = buildCurrentOptions();
      const spec: ExternalComputeNodeSpec = {
        adapterId: selected.id,
        adapterVersion: selected.version,
        inputBindings: { ...matchedBindings.inputBindings },
        outputBindings: { ...matchedBindings.outputBindings },
        ...(Object.keys(parsedOpts).length > 0 ? { options: parsedOpts } : {}),
      };
      onCreateExternalNode(spec, selected.label);
      setNodeCreated(true);
      setTimeout(() => setNodeCreated(false), 1400);
    } catch (err) {
      setClientError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInsert = (out: NormalizedOutput) => {
    if (!onInsertEquation || !selected || out.scalarValue === undefined) return;
    const sym = sanitizeEquationSymbol(selected.id, out.name);
    const valStr = formatEquationLiteral(out.scalarValue);
    const eqText =
      out.unit && out.unit !== "1"
        ? `${sym} = ${valStr} ${out.unit}`
        : `${sym} = ${valStr}`;
    onInsertEquation(eqText);
    setInsertedPort(out.name);
    setTimeout(() => setInsertedPort(null), 1200);
  };

  const matchedInputCount = Object.keys(matchedBindings.inputBindings).length;
  const matchedOutputCount = Object.keys(matchedBindings.outputBindings).length;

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
              ? `Host API (${adapters.length} adapters)`
              : backendMode === "local-builtin"
                ? `Local TS fallback (${adapters.length})`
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
                    value={`${selected.id}@${selected.version}`}
                    data-compute-adapter=""
                    onChange={(e) => setSelectedKey(e.target.value)}
                  >
                    {adapters.map((a) => {
                      const k = `${a.id}@${a.version}`;
                      return (
                        <option key={k} value={k}>
                          {a.id} — {a.label} (v{a.version})
                        </option>
                      );
                    })}
                  </select>
                </label>
              </div>
              {selected.description && (
                <small
                  style={{
                    fontSize: 10.5,
                    color: "var(--canvas-muted)",
                    lineHeight: 1.4,
                  }}
                >
                  {selected.description}
                </small>
              )}
            </section>

            {/* Adapter Option Preset Picker (materials.beam, ode.rk45, thermo.fluid, cad.solid, circuit.ac) */}
            {activePreset && (
              <section className="js-section">
                <div
                  className="ei-form-grid"
                  style={{ gridTemplateColumns: "1fr" }}
                >
                  <label>
                    {activePreset.label}
                    <select
                      value={presetOption}
                      data-compute-preset=""
                      onChange={(e) => setPresetOption(e.target.value)}
                    >
                      {activePreset.choices.map((choice) => (
                        <option key={choice} value={choice}>
                          {choice}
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
                <span>Input Ports ({selected.inputs.length})</span>
                <small className="ei-hint-muted">
                  {backendMode === "server" ? "host-api" : "builtin-ts"}
                </small>
              </div>
              <div className="ei-form-grid">
                {selected.inputs.map((port) => (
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

              {/* Explicit Human-Clicked Run + Optional Reactive Node Creation */}
              <div
                style={{
                  display: "flex",
                  gap: 6,
                  flexWrap: "wrap",
                  alignItems: "center",
                }}
              >
                <button
                  type="button"
                  className="cl-solve-btn"
                  style={{
                    marginLeft: 0,
                    flex: "1 1 150px",
                    justifyContent: "center",
                  }}
                  data-compute-run=""
                  disabled={running}
                  onClick={() => void handleRun()}
                >
                  <Play size={12} />{" "}
                  {running ? "Executing Adapter…" : "Run Adapter (Opt-In)"}
                </button>
                {onCreateExternalNode && (
                  <button
                    type="button"
                    className="cl-try-btn"
                    style={{
                      flex: "0 1 auto",
                      justifyContent: "center",
                      padding: "6px 10px",
                    }}
                    data-compute-create-node=""
                    onClick={handleCreateNode}
                    title={`Spawn a live External Compute Node on the canvas (${matchedInputCount} matched input${matchedInputCount === 1 ? "" : "s"}, ${matchedOutputCount} matched output${matchedOutputCount === 1 ? "" : "s"})`}
                  >
                    {nodeCreated ? (
                      <>
                        <Check size={11} /> Node Added
                      </>
                    ) : (
                      <>
                        <Layers size={11} /> Add Reactive Node
                      </>
                    )}
                  </button>
                )}
              </div>
              {onCreateExternalNode &&
                (matchedInputCount > 0 || matchedOutputCount > 0) && (
                  <small className="ei-hint-muted">
                    Auto-binds {matchedInputCount} input
                    {matchedInputCount === 1 ? "" : "s"} and{" "}
                    {matchedOutputCount} output
                    {matchedOutputCount === 1 ? "" : "s"} from matching
                    worksheet symbols.
                  </small>
                )}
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
                        ? `${selected.id} completed`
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
                        data-compute-source={receipt.source}
                      >
                        {receipt.source === "server" ? "Host API" : "Local TS"}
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
                      {receipt.adapterDigest && (
                        <span
                          title={`Adapter digest: ${receipt.adapterDigest}`}
                          style={{
                            fontFamily:
                              "ui-monospace, SFMono-Regular, Menlo, monospace",
                          }}
                        >
                          #{receipt.adapterDigest.slice(0, 10)}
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
                            ) : out.kind === "field" && out.fieldValue ? (
                              <b>
                                [{out.fieldValue.shape.join("×")}] max{" "}
                                {formatCompactNumber(
                                  out.fieldValue.summary.max,
                                )}{" "}
                                {out.unit && out.unit !== "1" ? out.unit : ""}
                              </b>
                            ) : out.kind === "file" && out.fileValue ? (
                              <a
                                href={externalArtifactDownloadUrl(
                                  out.fileValue.artifactId,
                                )}
                                download={out.fileValue.filename}
                                style={{ color: "var(--canvas-accent)" }}
                              >
                                {out.fileValue.filename} (
                                {(out.fileValue.sizeBytes / 1024).toFixed(1)}{" "}
                                KB)
                              </a>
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
