import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Code2,
  FlaskConical,
  Link2,
  Loader2,
  Play,
  Scale,
  Square,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { PythonModelRunnerContext } from "../app/usePythonModels";
import type { DeclaredModelCheck } from "../declaredModel";
import { scenarioPage } from "../designScenarios";
import type { Page } from "../document";
import {
  evaluateExternalNodeStatus,
  type ExternalComputeNodeSpec,
} from "../externalComputeNode";
import {
  inspectPythonModels,
  pythonModelLimits,
  pythonModelNode,
} from "../pythonModel";
import type { BenchVerificationResult } from "../pythonBenchVerify";
import {
  approvedVersion,
  checkPythonBlock,
  isSlow,
  shownFor,
  stopPythonModel,
  pythonModels,
} from "../pythonModelRunner";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { externalReceiptFor, project } from "../worksheetProjection";
import { fitErrorPct } from "../modelApproximation";
import { FlipAssumptions } from "./DecisionFlipSection";
import { PythonCode } from "./PythonCode";
import { PythonShown } from "./PythonShown";
import "../styles/pythonModel.css";

type Props = {
  region?: string;
  page: Page;
  spec: ExternalComputeNodeSpec;
  title: string;
  readOnly?: boolean;
  onTrace?: (regionId: string) => void;
};

/** A Python function as a block: what goes in, what comes out, and whether the
 * shown results belong to the present inputs and code. */
export function PythonModelCard({
  region,
  page,
  spec,
  title,
  readOnly,
  onTrace,
}: Props) {
  const runner = useContext(PythonModelRunnerContext);
  const state = useSyncExternalStore(pythonModels.subscribe, pythonModels.get);
  const node = pythonModelNode(spec)!;
  const entry = state.models.find((m) => m.id === node.model);
  const approved = approvedVersion(node.model);

  const projection = useMemo(() => project(page), [page]);
  const status = useMemo(
    () => evaluateExternalNodeStatus(page, spec, projection),
    [page, spec, projection],
  );
  const liveApproval = state.live[node.model];
  const live = liveApproval !== undefined && !!approved;
  const pairedFast =
    live &&
    typeof liveApproval === "object" &&
    "fidelity" in liveApproval &&
    liveApproval.fidelity === "fast";
  const receipt = externalReceiptFor(spec, status.currentKey);
  const oldCode =
    !live &&
    !!receipt &&
    !!entry?.sha256 &&
    receipt.adapterDigest !== entry.sha256;
  const corners = useMemo(
    () =>
      page.contexts.length > 1
        ? page.contexts.map((c) => {
            const p = project(scenarioPage(page, c.id));
            const limits = pythonModelLimits(page, spec).map((l) =>
              p.solved.constraints.get(l.region),
            );
            return {
              id: c.id,
              label: c.label,
              known: limits.length > 0 && limits.every((l) => l),
              failed: limits.filter((l) => l && !l.pass).length,
            };
          })
        : [],
    [page, spec],
  );

  const [check, setCheck] = useState<{
    busy?: boolean;
    data?: DeclaredModelCheck;
    error?: string;
  }>();
  const [pressed, setPressed] = useState("");

  const run = () => {
    setPressed("");
    runner
      ?.approveAndRun(node.model)
      .catch((e) => setPressed((e as Error).message));
  };
  const test = async () => {
    setCheck({ busy: true });
    try {
      setCheck({ data: await checkPythonBlock(page, spec, title) });
    } catch (e) {
      setCheck({ error: (e as Error).message });
    }
  };

  // A live function can fail at the values shown now.
  const failure = live
    ? Object.values(spec.outputBindings)
        .map((id) => projection.errors.get(id))
        .find((e) => e)
    : undefined;
  const error = pressed || failure || state.errors[node.model];
  const speed = isSlow(node.model);
  const fit = state.fits[node.model];
  const fitted =
    live && speed.slow && fit?.step === "ready" && !pairedFast
      ? fit
      : undefined;
  const approxMode = !!(fitted || pairedFast);
  /** A real run of the present code for exactly these inputs. */
  const confirmed = !!receipt && receipt.adapterDigest === entry?.sha256;
  const current = approxMode
    ? confirmed
    : live || (status.state === "current" && !oldCode);
  // A verdict belongs to one design and one version of the code.
  useEffect(
    () => setCheck(undefined),
    [page, approved, fitted?.fit, pairedFast],
  );
  const gap = approved ? state.fidelityGap[node.model] : undefined;
  const gapEntries = gap
    ? Object.entries(gap).filter(
        ([port, delta]) =>
          Number.isFinite(delta) &&
          Math.abs(delta) > 1e-9 &&
          Object.hasOwn(spec.outputBindings, port),
      )
    : [];
  const run1 = state.running ? state.runs[node.model] : undefined;
  const fitting = fit?.step === "running" ? fit : undefined;
  const busy = state.running || !!fitting;
  const codeChanged =
    !!entry?.sha256 && !approved && (oldCode || codeMoved(spec, entry));
  const [showCode, setShowCode] = useState(false);
  const [showWire, setShowWire] = useState(false);
  const [wireError, setWireError] = useState("");
  const [showBench, setShowBench] = useState(false);
  const [benchCsv, setBenchCsv] = useState("");
  const [bench, setBench] = useState<{
    busy?: boolean;
    data?: BenchVerificationResult;
    error?: string;
  }>();
  const csvDatasets = useMemo(
    () =>
      page.regions
        .filter((r) => !!r.data)
        .map((r) => ({ id: r.id, name: r.data!.name })),
    [page.regions],
  );
  const allBlocks = useMemo(() => inspectPythonModels(page), [page]);
  const ownPanel = useMemo(
    () =>
      allBlocks.find((b) => b.region === region && b.model === node.model)
        ?.panel ?? "python-1",
    [allBlocks, region, node.model],
  );
  const regimes = useMemo(() => {
    if (!region) return [];
    return projection.externalRegimes?.get(`${region}:${ownPanel}`) ?? [];
  }, [projection, region, ownPanel]);
  const breachedRegimes = useMemo(
    () => regimes.filter((r) => !r.ok),
    [regimes],
  );
  const runBench = async (csvId: string) => {
    if (!runner || !csvId) return;
    setBench({ busy: true });
    try {
      setBench({ data: await runner.verifyBench(spec, csvId) });
    } catch (e) {
      setBench({ error: (e as Error).message });
    }
  };
  const dataProviders = useMemo(
    () =>
      allBlocks
        .filter((b) => b.region !== region && (b.dataOutputs?.length ?? 0) > 0)
        .flatMap((b) =>
          (b.dataOutputs ?? []).map((port) => ({
            value: `${b.region}\0${b.panel}\0${port}`,
            region: b.region,
            panel: b.panel,
            port,
            label: `${b.title}.${port}`,
          })),
        ),
    [allBlocks, region],
  );
  const ownOutputs = useMemo(
    () => new Set(Object.values(spec.outputBindings)),
    [spec.outputBindings],
  );
  const scalarSources = useMemo(
    () =>
      page.regions.flatMap((r) => {
        if (r.data || r.liveView || ownOutputs.has(r.id)) return [];
        const s = projection.statements.get(r.id);
        if (!s || s.relation !== "=" || s.anonymous) return [];
        return [{ id: r.id, name: s.name }];
      }),
    [page.regions, projection, ownOutputs],
  );
  const hasDataPorts =
    (node.dataInputs?.length ?? 0) > 0 || (node.dataOutputs?.length ?? 0) > 0;
  const blockTitle = (id: string) =>
    allBlocks.find((b) => b.region === id)?.title ?? id;
  const before = state.previous[node.model]?.find(
    (r) => r.requestKey === status.currentKey,
  );
  const view = useMemo(() => shownFor(page, spec), [page, spec, state]);
  const shown = view && state.shown.get(view.key);
  // Pictures follow a moving value a moment later, so they never hold it up.
  const wantsView = !!view && !shown && live && !approxMode;
  useEffect(() => {
    if (!wantsView) return;
    const timer = setTimeout(() => void view!.load().catch(() => {}), 60);
    return () => clearTimeout(timer);
  }, [wantsView, view?.key]);
  const lastShown = useRef(shown);
  if (shown) lastShown.current = shown;
  const say: { state: string; text: string } =
    state.folder === undefined
      ? { state: "idle", text: "Looking for the model…" }
      : state.folder === null
        ? {
            state: "off",
            text: `To run this, choose the folder that holds ${node.file} under Insert, Python model.`,
          }
        : !entry
          ? {
              state: "off",
              text: `${node.model} is not in ${state.folder}.`,
            }
          : entry.error
            ? { state: "error", text: entry.error }
            : status.missingInputs.length
              ? {
                  state: "off",
                  text: `Needs a value for ${status.missingInputs.join(", ")}.`,
                }
              : error
                ? { state: "error", text: error }
                : busy && (run1 || fitting)
                  ? { state: "idle", text: runText(run1, fitting) }
                  : codeChanged
                    ? {
                        state: "changed",
                        text: `${node.file} changed. Review it, then run the new version.`,
                      }
                    : !approved
                      ? {
                          state: current ? "idle" : "changed",
                          text: current
                            ? "Saved results for these inputs. Run once to keep them up to date."
                            : `Runs ${node.file} on this computer. Review the file first.`,
                        }
                      : current
                        ? {
                            state: "live",
                            text: approxMode
                              ? "Confirmed by a real run."
                              : live
                                ? "Live. Results follow every change."
                                : "Up to date. Reruns when an input changes.",
                          }
                        : pairedFast
                          ? {
                              state: "changed",
                              text: `Fast model ${entry?.declaration?.fastFunction ?? "fast"}() (≈). Press Run to confirm with ${node.function}().`,
                            }
                          : fitted
                            ? {
                                state: "changed",
                                text: `Approximate, usually within ${fitErrorPct(fitted.fit, Object.keys(spec.outputBindings)).toPrecision(2)}% of each result's range. Run to confirm.`,
                              }
                            : state.running
                              ? { state: "idle", text: "Running…" }
                              : {
                                  state: "changed",
                                  text: !spec.cachedReceipt
                                    ? "Not run yet."
                                    : `The inputs changed since the last run.${speed.manual ? ` A run takes about ${Math.round(speed.ms / 1000)} s.` : ""}`,
                                };
  const canRun =
    !readOnly &&
    !!runner &&
    !!entry?.sha256 &&
    !entry.error &&
    !status.missingInputs.length;

  const value = (id: string) => {
    const name = projection.statements.get(id)?.name;
    const q = name ? projection.solved.values.get(name) : undefined;
    const region = page.regions.find((r) => r.id === id);
    return q && !projection.errors.has(id)
      ? displayWorksheetValue(
          q,
          region?.displayUnit,
          region?.numberFormat ?? page.numberFormat,
        )
      : undefined;
  };
  const row = (port: string, id: string, extra?: React.ReactNode) => {
    const unit = node.units[port] ?? "";
    const shown = value(id);
    const name = projection.statements.get(id)?.name ?? port;
    const label = name !== port ? `${port} ← ${name}` : name;
    const qSpec = page.regions.find((r) => r.id === id)?.quantity;
    const provTag =
      qSpec?.provenance === "estimate"
        ? "est."
        : qSpec?.provenance === "bench-calibrated"
          ? "bench"
          : qSpec?.provenance === "first-principles"
            ? "physics"
            : qSpec?.provenance;
    return (
      <div key={port} className="pm-row" data-python-port={port}>
        {onTrace ? (
          <button type="button" onClick={() => onTrace(id)} title={label}>
            {label}
          </button>
        ) : (
          <span title={label}>{label}</span>
        )}
        {provTag && (
          <em
            className="pm-prov"
            data-provenance={qSpec?.provenance}
            title={qSpec?.sourceNote ?? qSpec?.provenance}
          >
            {provTag}
          </em>
        )}
        <b>
          {shown ?? "–"}
          {/* Units the worksheet does not know are kept as a label. */}
          {shown && unit && /^[-\d.,\s]+$/.test(shown) ? ` ${unit}` : ""}
        </b>
        {extra}
      </div>
    );
  };
  const limits = pythonModelLimits(page, spec);
  /** The same inputs before the code changed, when the result differs. */
  const wasText = (id: string, port: string) => {
    const old = before?.outputs[port];
    const name = projection.statements.get(id)?.name;
    const q = name ? projection.solved.values.get(name) : undefined;
    if (!approved || old === undefined || !q) return undefined;
    const region = page.regions.find((r) => r.id === id);
    const text = displayWorksheetValue(
      { ...q, value: old },
      region?.displayUnit,
      region?.numberFormat ?? page.numberFormat,
    );
    return text === value(id) ? undefined : text;
  };

  return (
    <div
      className="pm-card"
      role="region"
      aria-label={`Python model ${title}`}
      data-python-model={node.model}
      data-python-state={say.state}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="pm-head">
        <code>
          {node.function}() in {node.file}
        </code>
        {!readOnly && !!runner && !!region && (
          <button
            type="button"
            className="cl-try-btn"
            data-python-wire-toggle=""
            aria-expanded={showWire}
            onClick={() => {
              setWireError("");
              setShowWire((v) => !v);
            }}
          >
            <Link2 size={12} /> Wire
          </button>
        )}
        {entry?.sha256 && (
          <button
            type="button"
            className="cl-try-btn"
            data-python-code-toggle=""
            aria-expanded={showCode || codeChanged}
            onClick={() => setShowCode((v) => !v)}
          >
            <Code2 size={12} /> Code
          </button>
        )}
        {busy && (run1 || fitting) ? (
          <button
            type="button"
            className="cl-try-btn"
            data-python-stop=""
            onClick={() => void stopPythonModel(node.model)}
          >
            <Square size={11} /> Stop
          </button>
        ) : (
          !(approved && current) && (
            <button
              type="button"
              className="cl-try-btn"
              data-python-run=""
              disabled={!canRun || busy}
              onClick={run}
            >
              {state.running ? (
                <Loader2 size={12} className="pm-spin" />
              ) : (
                <Play size={12} />
              )}{" "}
              Run
            </button>
          )
        )}
      </div>
      <p className="pm-say" aria-live="polite" data-python-say="">
        {say.text}
      </p>
      {breachedRegimes.length > 0 && (
        <div className="pm-regime" role="alert" data-python-regime="breached">
          <TriangleAlert size={13} aria-hidden="true" />
          <div>
            <strong>Out of model regime</strong>
            {breachedRegimes.map((r) => (
              <span key={r.name}>
                {r.name}
                {r.detail ? ` — ${r.detail}` : ""}
              </span>
            ))}
          </div>
        </div>
      )}
      {breachedRegimes.length === 0 && regimes.length > 0 && (
        <p className="pm-regime-ok" data-python-regime="ok">
          Regime valid ({regimes.map((r) => r.name).join(", ")})
        </p>
      )}
      {gapEntries.length > 0 && (
        <p className="pm-gap" data-python-fidelity-gap="">
          <strong>{pairedFast ? "Fast vs. full:" : "Approx vs. full:"}</strong>{" "}
          {gapEntries
            .map(([port, delta]) => {
              const unit = node.units[port];
              const sign = delta >= 0 ? "+" : "";
              return `${port} ${sign}${Number(delta.toPrecision(3))}${unit ? ` ${unit}` : ""}`;
            })
            .join(" · ")}
        </p>
      )}
      {(run1?.progress !== undefined || fitting) && (
        <progress
          value={fitting ? fitting.done / fitting.total : run1!.progress}
          aria-label="Progress"
        />
      )}
      {(showCode || codeChanged) && entry?.sha256 && (
        <PythonCode
          model={node.model}
          sha256={entry.sha256}
          readOnly={readOnly}
          onSaved={run}
        />
      )}
      {showWire && !readOnly && !!runner && !!region && (
        <div className="pm-wire" data-python-wire="">
          {Object.entries(spec.inputBindings).map(([port, id]) => (
            <label key={port} className="pm-wire-row">
              <span>{port}</span>
              <select
                aria-label={`Source for ${port}`}
                value={id}
                onChange={(e) => {
                  setWireError("");
                  try {
                    runner.rebind({
                      region,
                      bindings: { [port]: e.target.value },
                    });
                  } catch (err) {
                    setWireError((err as Error).message);
                  }
                }}
              >
                {scalarSources.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {(node.dataInputs ?? []).map((port) => {
            const bound = node.dataBindings?.[port];
            const currentValue = bound
              ? `${bound.region}\0${bound.panel}\0${bound.port}`
              : "";
            return (
              <label key={`data:${port}`} className="pm-wire-row">
                <span>{port} (data)</span>
                <select
                  aria-label={`Data source for ${port}`}
                  value={currentValue}
                  onChange={(e) => {
                    setWireError("");
                    const v = e.target.value;
                    try {
                      if (!v) {
                        runner.rebind({
                          region,
                          dataBindings: { [port]: null },
                        });
                      } else {
                        const [srcRegion, srcPanel, srcPort] = v.split("\0");
                        runner.rebind({
                          region,
                          dataBindings: {
                            [port]: {
                              region: srcRegion,
                              panel: srcPanel,
                              port: srcPort,
                            },
                          },
                        });
                      }
                    } catch (err) {
                      setWireError((err as Error).message);
                    }
                  }}
                >
                  <option value="">Default (none)</option>
                  {dataProviders.map((prov) => (
                    <option key={prov.value} value={prov.value}>
                      {prov.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          {wireError && (
            <p className="pm-say" role="alert">
              {wireError}
            </p>
          )}
        </div>
      )}
      <h4>Inputs</h4>
      <div className="pm-inputs">
        {Object.entries(spec.inputBindings).map(([port, id]) => row(port, id))}
      </div>
      {hasDataPorts && (
        <div className="pm-data-ports" data-python-data-ports="">
          {(node.dataInputs ?? []).map((port) => {
            const bound = node.dataBindings?.[port];
            const ready =
              bound &&
              !!projection.externalDataOutputs?.get(
                `${bound.region}:${bound.panel}`,
              )?.[bound.port];
            return (
              <div
                key={`in:${port}`}
                className="pm-row"
                data-python-data-in={port}
              >
                <span>
                  {bound
                    ? `${port} ← ${blockTitle(bound.region)}.${bound.port}`
                    : port}
                </span>
                <b>{bound ? (ready ? "data" : "waiting") : "default"}</b>
              </div>
            );
          })}
          {(node.dataOutputs ?? []).map((port) => {
            const ownPanel =
              allBlocks.find(
                (b) => b.region === region && b.model === node.model,
              )?.panel ?? "python-1";
            const ready =
              !!receipt?.dataOutputs?.[port] ||
              (region &&
                !!projection.externalDataOutputs?.get(
                  `${region}:${ownPanel}`,
                )?.[port]);
            return (
              <div
                key={`out:${port}`}
                className="pm-row"
                data-python-data-out={port}
              >
                <span>{port} →</span>
                <b>{ready ? "data" : "–"}</b>
              </div>
            );
          })}
        </div>
      )}
      <h4>Results</h4>
      <div data-python-old={oldCode || undefined}>
        {Object.entries(spec.outputBindings).map(([port, id]) => {
          const own = limits.filter((l) => l.output === port);
          return row(
            port,
            id,
            <span className="pm-limits">
              {wasText(id, port) && (
                <em data-was="">was {wasText(id, port)}</em>
              )}
              {own.map((l) => {
                const checked = projection.solved.constraints.get(l.region);
                return (
                  <em key={l.region} data-pass={checked?.pass}>
                    {l.limit !== undefined &&
                      `${l.kind === "max" ? "max" : "min"} ${l.limit}`}
                    {checked && !checked.pass ? " · fails" : ""}
                  </em>
                );
              })}
            </span>,
          );
        })}
      </div>
      {corners.length > 0 && (
        <p className="pm-corners">
          {corners.map((c) => (
            <span key={c.id} data-pass={c.known ? c.failed === 0 : undefined}>
              {c.label}:{" "}
              {!c.known
                ? "not run"
                : c.failed
                  ? `${c.failed} ${c.failed === 1 ? "limit fails" : "limits fail"}`
                  : "all pass"}
            </span>
          ))}
        </p>
      )}
      {(shown || lastShown.current) && (
        <PythonShown
          shown={(shown ?? lastShown.current)!}
          onAdd={
            readOnly
              ? undefined
              : (name, csv) => runner?.addData(name, csv, region)
          }
        />
      )}
      {approved && speed.slow && !approxMode && !fitting && !readOnly && (
        <div className="pm-flip">
          <button
            type="button"
            className="cl-try-btn"
            data-python-fit=""
            disabled={busy}
            onClick={() => void runner?.approximate(spec)}
          >
            <Zap size={12} /> Explore with an approximation
          </button>
          <p className="pm-say">
            {fit?.step === "failed"
              ? fit.error
              : "Runs the model at spread-out inputs, then estimates the rest, so you can drag values and use the solver."}
          </p>
        </div>
      )}
      {approved && (live || current) && csvDatasets.length > 0 && !readOnly && (
        <div className="pm-flip" aria-live="polite">
          <button
            type="button"
            className="cl-try-btn"
            data-python-bench-toggle=""
            aria-expanded={showBench}
            onClick={() => {
              const next = !showBench;
              setShowBench(next);
              if (next && !benchCsv && csvDatasets[0])
                setBenchCsv(csvDatasets[0].id);
            }}
          >
            <FlaskConical size={12} /> Compare bench CSV
          </button>
          {showBench && (
            <div className="pm-bench" data-python-bench="">
              <div className="pm-wire-row">
                <select
                  aria-label="Bench CSV dataset"
                  value={benchCsv || csvDatasets[0]?.id || ""}
                  onChange={(e) => setBenchCsv(e.target.value)}
                >
                  {csvDatasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="cl-try-btn"
                  data-python-bench-run=""
                  disabled={bench?.busy}
                  onClick={() =>
                    void runBench(benchCsv || csvDatasets[0]?.id || "")
                  }
                >
                  {bench?.busy ? "Comparing…" : "Compare"}
                </button>
              </div>
              {bench?.error && (
                <p className="pm-say" role="alert">
                  {bench.error}
                </p>
              )}
              {bench?.data && (
                <div className="pm-bench-results" data-python-bench-results="">
                  <p className="pm-say">
                    {bench.data.rowsEvaluated} bench rows from{" "}
                    {bench.data.csvName}
                    {bench.data.regimeBreaches > 0
                      ? ` · ${bench.data.regimeBreaches} out of regime`
                      : ""}
                  </p>
                  {bench.data.outputs.map((o) => (
                    <div key={o.output} className="pm-row">
                      <span>{o.output}</span>
                      <b>
                        RMSE {Number(o.rmse.toPrecision(3))}
                        {o.unit ? ` ${o.unit}` : ""} · bias{" "}
                        {o.bias >= 0 ? "+" : ""}
                        {Number(o.bias.toPrecision(3))} · max{" "}
                        {Number(o.maxAbsError.toPrecision(3))} (row {o.worstRow}
                        )
                      </b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {approved &&
        (live || current) &&
        (!speed.slow || approxMode) &&
        !readOnly && (
          <div className="pm-flip" aria-live="polite">
            <button
              type="button"
              className="cl-try-btn"
              data-python-flip=""
              disabled={check?.busy}
              onClick={test}
            >
              <Scale size={12} />{" "}
              {check?.busy ? "Testing…" : "What would change this?"}
            </button>
            {check?.error && <p className="pm-say">{check.error}</p>}
            {check?.data && !check.data.repeatable && (
              <p className="pm-say">
                The function gave different results for the same inputs, so this
                test cannot be trusted.
              </p>
            )}
            {check?.data?.repeatable && check.data.flip && (
              <FlipAssumptions data={check.data.flip} />
            )}
          </div>
        )}
    </div>
  );
}

function runText(
  run: { seconds: number; progress?: number } | undefined,
  fit: { done: number; total: number } | undefined,
): string {
  if (fit) return `Learning the model: run ${fit.done + 1} of ${fit.total}.`;
  const { seconds, progress } = run!;
  const left =
    progress && progress > 0.05
      ? `, about ${Math.max(1, Math.round((seconds * (1 - progress)) / progress))} s left`
      : "";
  return `Running for ${seconds} s${left}.`;
}

/** The latest stored result came from another version of the code. */
function codeMoved(
  spec: ExternalComputeNodeSpec,
  entry: { sha256?: string },
): boolean {
  return (
    !!spec.cachedReceipt &&
    !!entry.sha256 &&
    spec.cachedReceipt.adapterDigest !== entry.sha256
  );
}
