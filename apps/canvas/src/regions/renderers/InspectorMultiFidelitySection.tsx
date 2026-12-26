import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  Play,
  Sparkles,
} from "lucide-react";
import type { Page } from "../document";
import {
  ExternalComputeRegistry,
  type ExternalAdapterSpec,
  type ExternalRawValue,
} from "../externalCompute";
import {
  executeExternalCompute,
  fetchExternalComputeCapabilities,
} from "../externalComputeClient";
import {
  runMultiFidelityOptimization,
  type MultiFidelityGoal,
  type MultiFidelityResult,
} from "../multiFidelity";
import {
  effectiveQuantityRole,
  isRoleSolverAdjustable,
} from "../quantityRoles";
import { formatCompactNumber } from "../solverMath";

type EditableInputItem = {
  id: string;
  name: string;
  value: number;
  unit: string;
  fromBase: (v: number) => number;
};

type NamedEquation = {
  id: string;
  name: string;
};

function scalarPortFallback(
  port: ExternalAdapterSpec["inputs"][number],
): number {
  return typeof port.default === "number" ? port.default : (port.min ?? 1);
}

type Props = {
  page: Page;
  editableInputs: readonly EditableInputItem[];
  resolvedEquations: readonly NamedEquation[];
  includeGeometry: boolean;
  includeTransient: boolean;
  allScenarios: boolean;
  onPreviewInputs: (source: string, inputs: Record<string, number>) => void;
  onCommitInputs: (inputs: Record<string, number>, label: string) => void;
};

/** Multi-Fidelity (L0 Analytical + L2 External Oracle) Trust-Region RBF Optimizer studio panel. */
export function InspectorMultiFidelitySection({
  page,
  editableInputs,
  resolvedEquations,
  includeGeometry,
  includeTransient,
  allScenarios,
  onPreviewInputs,
  onCommitInputs,
}: Props) {
  const [adapters, setAdapters] = useState<ExternalAdapterSpec[]>([]);
  const [adapterId, setAdapterId] = useState("");
  const [outputPort, setOutputPort] = useState("");
  const [objectiveId, setObjectiveId] = useState("");
  const [goal, setGoal] = useState<MultiFidelityGoal>("minimize");
  const [maxL2, setMaxL2] = useState(10);
  const [selectedInputIds, setSelectedInputIds] = useState<string[]>([]);
  const [portMappings, setPortMappings] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [resultState, setResultState] = useState<{
    data: MultiFidelityResult | null;
    error: string;
  } | null>(null);

  const regionById = useMemo(
    () => new Map(page.regions.map((r) => [r.id, r])),
    [page.regions],
  );

  // Respect #1 quantity roles: offer decision & untagged inputs for optimization
  const decisionInputs = useMemo(
    () =>
      editableInputs.filter((inp) =>
        isRoleSolverAdjustable(effectiveQuantityRole(regionById.get(inp.id))),
      ),
    [editableInputs, regionById],
  );

  useEffect(() => {
    let active = true;
    void fetchExternalComputeCapabilities().then((caps) => {
      if (!active) return;
      const scalarCapable = caps.adapters.filter((a) =>
        a.outputs.some((o) => (o.kind ?? "scalar") === "scalar"),
      );
      setAdapters(scalarCapable);
      if (scalarCapable.length > 0 && !adapterId) {
        setAdapterId(scalarCapable[0]!.id);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const selectedAdapter = useMemo(
    () => adapters.find((a) => a.id === adapterId) ?? adapters[0] ?? null,
    [adapters, adapterId],
  );

  const scalarOutputPorts = useMemo(
    () =>
      selectedAdapter
        ? selectedAdapter.outputs.filter(
            (p) => (p.kind ?? "scalar") === "scalar",
          )
        : [],
    [selectedAdapter],
  );

  useEffect(() => {
    if (
      scalarOutputPorts.length > 0 &&
      !scalarOutputPorts.some((p) => p.name === outputPort)
    ) {
      setOutputPort(scalarOutputPorts[0]!.name);
    }
  }, [scalarOutputPorts, outputPort]);

  useEffect(() => {
    if (
      resolvedEquations.length > 0 &&
      !resolvedEquations.some((e) => e.id === objectiveId)
    ) {
      setObjectiveId(resolvedEquations[0]!.id);
    }
  }, [resolvedEquations, objectiveId]);

  const initializedInputsRef = useRef(false);
  useEffect(() => {
    const validIds = new Set(decisionInputs.map((d) => d.id));
    setSelectedInputIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id));
      if (
        !initializedInputsRef.current &&
        kept.length === 0 &&
        decisionInputs.length > 0
      ) {
        initializedInputsRef.current = true;
        return decisionInputs.slice(0, 2).map((d) => d.id);
      }
      if (decisionInputs.length > 0) {
        initializedInputsRef.current = true;
      }
      return kept.length === prev.length ? prev : kept;
    });
  }, [decisionInputs]);

  const lastAdapterKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedAdapter) return;
    const adapterKey = `${selectedAdapter.id}@${selectedAdapter.version}`;
    const byLower = new Map<string, string>();
    for (const inp of editableInputs)
      byLower.set(inp.name.toLowerCase(), inp.id);
    for (const eq of resolvedEquations)
      byLower.set(eq.name.toLowerCase(), eq.id);
    const validTargets = new Set([
      ...editableInputs.map((i) => i.id),
      ...resolvedEquations.map((e) => e.id),
    ]);

    const adapterChanged = lastAdapterKeyRef.current !== adapterKey;
    lastAdapterKeyRef.current = adapterKey;

    setPortMappings((prev) => {
      const next: Record<string, string> = {};
      let changed = adapterChanged;
      for (const port of selectedAdapter.inputs) {
        if ((port.kind ?? "scalar") !== "scalar") continue;
        if (!adapterChanged && Object.hasOwn(prev, port.name)) {
          const existing = prev[port.name]!;
          if (existing === "" || validTargets.has(existing)) {
            next[port.name] = existing;
            continue;
          }
          changed = true;
        }
        next[port.name] = byLower.get(port.name.toLowerCase()) ?? "";
        if (!adapterChanged && prev[port.name] !== next[port.name]) {
          changed = true;
        }
      }
      if (!changed && Object.keys(prev).length === Object.keys(next).length) {
        return prev;
      }
      return next;
    });
  }, [selectedAdapter, editableInputs, resolvedEquations]);

  const toggleInput = (id: string) => {
    setSelectedInputIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length < 6
          ? [...prev, id]
          : prev,
    );
  };

  const handleRun = async () => {
    if (!selectedAdapter || !objectiveId || !outputPort || running) return;
    if (selectedInputIds.length === 0) return;
    setRunning(true);
    setResultState(null);
    setCommitted(false);
    try {
      // Build a browser-safe ExternalComputeRegistry wrapping executeExternalCompute
      const registry = new ExternalComputeRegistry();
      registry.register({
        spec: selectedAdapter,
        transport: "custom",
        executor: async ({ inputs, options, timeoutMs }) => {
          const res = await executeExternalCompute({
            adapterId: selectedAdapter.id,
            adapterVersion: selectedAdapter.version,
            inputs: inputs as Record<string, ExternalRawValue>,
            options: { ...options },
            allowExecution: true,
            timeoutMs,
          });
          if (res.status !== "ok" || !res.outputs) {
            throw new Error(
              res.diagnostics?.join("; ") ||
                `External L2 adapter failed (${res.status})`,
            );
          }
          return {
            outputs: res.outputs,
            diagnostics: res.diagnostics,
            adapterDigest: res.adapterDigest,
          };
        },
      });

      const designInputs = selectedInputIds.map((id) => {
        const reg = regionById.get(id);
        const meta = editableInputs.find((e) => e.id === id);
        const val = meta?.value ?? 1;
        const lo =
          reg?.quantity?.low ??
          (val > 0 ? val * 0.5 : val - Math.max(1, Math.abs(val)));
        const hi =
          reg?.quantity?.high ??
          (val > 0 ? val * 2.0 : val + Math.max(1, Math.abs(val)));
        return { id, min: Math.min(lo, hi), max: Math.max(lo, hi) };
      });

      const inputMap: Record<string, string | number> = {};
      for (const port of selectedAdapter.inputs) {
        if ((port.kind ?? "scalar") !== "scalar") continue;
        const raw = (portMappings[port.name] ?? "").trim();
        if (!raw) {
          if (!port.optional) {
            inputMap[port.name] = scalarPortFallback(port);
          }
          continue;
        }
        if (regionById.has(raw)) {
          inputMap[port.name] = raw;
        } else {
          const num = Number(raw);
          if (!Number.isFinite(num)) {
            throw new Error(
              `Port "${port.name}" must bind to a worksheet quantity or finite number.`,
            );
          }
          inputMap[port.name] = num;
        }
      }

      const data = await runMultiFidelityOptimization({
        page,
        objective: objectiveId,
        goal,
        designInputs,
        maxL2Evaluations: maxL2,
        includeGeometry,
        includeTransient,
        allScenarios,
        l2Adapter: {
          registry,
          adapterId: selectedAdapter.id,
          adapterVersion: selectedAdapter.version,
          inputMap,
          outputPort,
          allowExecution: true,
        },
      });
      setResultState({ data, error: "" });
    } catch (err) {
      setResultState({
        data: null,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="js-body" data-multifidelity-section="">
      <section className="js-section">
        <div className="ei-form-grid">
          <label>
            L0 Objective
            <select
              value={objectiveId}
              data-mf-objective=""
              onChange={(e) => setObjectiveId(e.target.value)}
            >
              {resolvedEquations.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Direction
            <select
              value={goal}
              data-mf-goal=""
              onChange={(e) => setGoal(e.target.value as MultiFidelityGoal)}
            >
              <option value="minimize">Minimize</option>
              <option value="maximize">Maximize</option>
            </select>
          </label>
          <label>
            L2 Adapter
            <select
              value={selectedAdapter?.id ?? ""}
              data-mf-adapter=""
              onChange={(e) => setAdapterId(e.target.value)}
            >
              {adapters.map((a) => (
                <option key={`${a.id}@${a.version}`} value={a.id}>
                  {a.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            L2 Output Port
            <select
              value={outputPort}
              data-mf-output-port=""
              onChange={(e) => setOutputPort(e.target.value)}
            >
              {scalarOutputPorts.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} ({p.unit})
                </option>
              ))}
            </select>
          </label>
          <label>
            Max L2 Evals
            <input
              type="number"
              min={4}
              max={40}
              value={maxL2}
              data-mf-budget=""
              onChange={(e) =>
                setMaxL2(Math.max(4, Math.min(40, Number(e.target.value) || 8)))
              }
            />
          </label>
        </div>

        <div className="js-sec-head" style={{ marginTop: 4 }}>
          <span>Decision Variables ({selectedInputIds.length})</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {decisionInputs.slice(0, 10).map((inp) => {
            const active = selectedInputIds.includes(inp.id);
            return (
              <button
                key={inp.id}
                type="button"
                className="js-scope-pill"
                style={{ flex: "0 0 auto", padding: "3px 8px" }}
                aria-pressed={active}
                onClick={() => toggleInput(inp.id)}
              >
                {inp.name}
              </button>
            );
          })}
        </div>

        {selectedAdapter && (
          <>
            <div className="js-sec-head" style={{ marginTop: 4 }}>
              <span>L2 Input Bindings</span>
            </div>
            <div className="ei-form-grid">
              {selectedAdapter.inputs
                .filter((p) => (p.kind ?? "scalar") === "scalar")
                .map((port) => (
                  <label key={port.name}>
                    {port.name} ({port.unit})
                    <select
                      value={portMappings[port.name] ?? ""}
                      onChange={(e) =>
                        setPortMappings((prev) => ({
                          ...prev,
                          [port.name]: e.target.value,
                        }))
                      }
                    >
                      <option value="">
                        {port.optional
                          ? "(default)"
                          : `(static: ${scalarPortFallback(port)})`}
                      </option>
                      {editableInputs.map((inp) => (
                        <option key={inp.id} value={inp.id}>
                          @{inp.name}
                        </option>
                      ))}
                      {resolvedEquations.map((eq) => (
                        <option key={eq.id} value={eq.id}>
                          @{eq.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
            </div>
          </>
        )}

        <button
          type="button"
          className="cl-solve-btn"
          style={{ marginLeft: 0, justifyContent: "center" }}
          data-run-multifidelity=""
          disabled={
            running ||
            !selectedAdapter ||
            !objectiveId ||
            !outputPort ||
            selectedInputIds.length === 0
          }
          onClick={() => void handleRun()}
        >
          <Play size={12} />
          {running
            ? "Running L0 + L2 Trust-Region RBF…"
            : "Run Multi-Fidelity Optimizer (Opt-in L2)"}
        </button>
      </section>

      {resultState?.error && (
        <div className="js-banner" data-status="infeasible">
          <AlertTriangle size={14} />
          <div>
            <strong>Multi-Fidelity Error</strong>
            <small>{resultState.error}</small>
          </div>
        </div>
      )}

      {resultState?.data && (
        <section className="js-section" data-mf-results="">
          <div
            className="js-banner"
            data-status={
              resultState.data.bestFeasible ? "solved" : "no-solution-found"
            }
          >
            {resultState.data.bestFeasible ? (
              <Sparkles size={15} />
            ) : (
              <AlertTriangle size={15} />
            )}
            <div>
              <strong>
                L2: {formatCompactNumber(resultState.data.initialL2Value)} →{" "}
                {formatCompactNumber(resultState.data.bestL2Value)}
              </strong>
              <small>
                {resultState.data.l2Evaluations} L2 evals ·{" "}
                {resultState.data.l0Evaluations} L0 evals ·{" "}
                {resultState.data.speedupFactor.toFixed(1)}× speedup ·{" "}
                {resultState.data.elapsedMs.toFixed(0)} ms
              </small>
            </div>
          </div>

          <div className="js-sec-head">
            <span>Optimal Design</span>
            <div className="js-sec-acts">
              <button
                type="button"
                className="cl-try-btn"
                onClick={() =>
                  onPreviewInputs(
                    "Multi-Fidelity Optimum",
                    resultState.data!.bestInputs as Record<string, number>,
                  )
                }
              >
                Preview
              </button>
              <button
                type="button"
                className="cl-solve-btn"
                onClick={() => {
                  onCommitInputs(
                    resultState.data!.bestInputs as Record<string, number>,
                    "Multi-Fidelity L0+L2 Optimum",
                  );
                  setCommitted(true);
                  setTimeout(() => setCommitted(false), 1200);
                }}
              >
                {committed ? (
                  <>
                    <Check size={11} /> Applied
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={11} /> Commit
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="js-var-list">
            <div className="js-var-row">
              <Cpu size={12} />
              <strong>RBF Discrepancy</strong>
              <span className="js-var-vals">
                {resultState.data.surrogateSummary.sampleCount} pts · bias{" "}
                {formatCompactNumber(
                  resultState.data.surrogateSummary.meanBias,
                )}
              </span>
            </div>
            {Object.entries(resultState.data.bestInputs).map(([id, val]) => {
              const meta = editableInputs.find((e) => e.id === id);
              return (
                <div key={id} className="js-var-row">
                  <strong>{meta?.name ?? id}</strong>
                  <span className="js-var-vals">
                    <b>
                      {formatCompactNumber(meta ? meta.fromBase(val) : val)}
                      {meta?.unit ? ` ${meta.unit}` : ""}
                    </b>
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
