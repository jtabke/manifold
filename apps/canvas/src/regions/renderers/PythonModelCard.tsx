import {
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Loader2, Play, Scale } from "lucide-react";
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
  pythonModels,
} from "../pythonModelRunner";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { externalReceiptFor, project } from "../worksheetProjection";
import { FlipAssumptions } from "./DecisionFlipSection";
import "../styles/pythonModel.css";

type Props = {
  page: Page;
  spec: ExternalComputeNodeSpec;
  title: string;
  readOnly?: boolean;
  onTrace?: (regionId: string) => void;
};

/** A Python function as a block: what goes in, what comes out, and whether the
 * shown results belong to the present inputs and code. */
export function PythonModelCard({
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
  // A verdict belongs to one design and one version of the code.
  useEffect(() => setCheck(undefined), [page, approved]);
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
  const current = live || (status.state === "current" && !oldCode);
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
                : oldCode || (receipt === undefined && codeMoved(spec, entry))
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
                          text: live
                            ? "Live. Results follow every change."
                            : "Up to date. Reruns when an input changes.",
                        }
                      : state.running
                        ? { state: "idle", text: "Running…" }
                        : {
                            state: "changed",
                            text: !spec.cachedReceipt
                              ? "Not run yet."
                              : "The inputs changed since the last run.",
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
        {!(approved && current) && (
          <button
            type="button"
            className="cl-try-btn"
            data-python-run=""
            disabled={!canRun || state.running}
            onClick={run}
          >
            {state.running ? (
              <Loader2 size={12} className="pm-spin" />
            ) : (
              <Play size={12} />
            )}{" "}
            Run
          </button>
        )}
      </div>
      <p className="pm-say" aria-live="polite" data-python-say="">
        {say.text}
      </p>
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
      {approved && current && !readOnly && (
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
