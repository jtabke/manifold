import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Code2, Loader2, Play, Scale, Square, Zap } from "lucide-react";
import { PythonModelRunnerContext } from "../app/usePythonModels";
import type { DeclaredModelCheck } from "../declaredModel";
import { scenarioPage } from "../designScenarios";
import type { Page } from "../document";
import {
  evaluateExternalNodeStatus,
  type ExternalComputeNodeSpec,
} from "../externalComputeNode";
import { pythonModelLimits, pythonModelNode } from "../pythonModel";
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
  const live = state.live[node.model] !== undefined && !!approved;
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
  const fitted = live && speed.slow && fit?.step === "ready" ? fit : undefined;
  /** A real run of the present code for exactly these inputs. */
  const confirmed = !!receipt && receipt.adapterDigest === entry?.sha256;
  const current = fitted
    ? confirmed
    : live || (status.state === "current" && !oldCode);
  // A verdict belongs to one design and one version of the code.
  useEffect(() => setCheck(undefined), [page, approved, fitted?.fit]);
  const run1 = state.running ? state.runs[node.model] : undefined;
  const fitting = fit?.step === "running" ? fit : undefined;
  const busy = state.running || !!fitting;
  const codeChanged =
    !!entry?.sha256 && !approved && (oldCode || codeMoved(spec, entry));
  const [showCode, setShowCode] = useState(false);
  const before = state.previous[node.model]?.find(
    (r) => r.requestKey === status.currentKey,
  );
  const view = useMemo(() => shownFor(page, spec), [page, spec, state]);
  const shown = view && state.shown.get(view.key);
  // Pictures follow a moving value a moment later, so they never hold it up.
  const wantsView = !!view && !shown && live && !fitted;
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
                            text: fitted
                              ? "Confirmed by a real run."
                              : live
                                ? "Live. Results follow every change."
                                : "Up to date. Reruns when an input changes.",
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
    return (
      <div key={port} className="pm-row" data-python-port={port}>
        {onTrace ? (
          <button type="button" onClick={() => onTrace(id)}>
            {name}
          </button>
        ) : (
          <span>{name}</span>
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
      <h4>Inputs</h4>
      <div className="pm-inputs">
        {Object.entries(spec.inputBindings).map(([port, id]) => row(port, id))}
      </div>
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
      {approved && speed.slow && !fitted && !fitting && !readOnly && (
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
      {approved &&
        (live || current) &&
        (!speed.slow || fitted) &&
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
