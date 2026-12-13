import { useEffect, useRef, useState } from "react";
import {
  Box,
  CheckCircle2,
  CircleAlert,
  LockKeyhole,
  X,
  ChevronRight,
} from "lucide-react";
import { project, type Page, type RegionSession } from "../document";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { engineeringValue } from "../systemExploration";
import { modelLabel } from "./ModelViews";
import { ComparisonPlot } from "./ComparisonPlot";
import type { PlotModelPlan } from "../plotModel";
import "../styles/plotModelReview.css";

export type PlotReview = {
  plan: PlotModelPlan;
  document: RegionSession["document"];
  page: Page;
};

export function PlotModelReview({
  review,
  session,
  close,
  save,
}: {
  review: PlotReview;
  session: RegionSession;
  close: () => void;
  save: (options: {
    name: string;
    inputs: string[];
    outputs: string[];
  }) => void;
}) {
  const { page, plan } = review;
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(plan.name);
  const [inputs, setInputs] = useState(plan.inputs);
  const [outputs, setOutputs] = useState(plan.outputs);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector("input")?.select();
    return () => dialog.close();
  }, []);
  const stale = session.document !== review.document;
  const plot = page.plots.find((p) => p.id === plan.plot)!;
  const p = project(page);
  const shared = new Set(plan.shared);
  const issues = plan.checks.filter(
    (id) => !p.solved.constraints.get(id)?.pass,
  );
  const label = (id: string) => modelLabel(page, id);
  const row = (id: string, kind: "inputs" | "outputs") => {
    const input = kind === "inputs";
    const selected = input ? inputs : outputs;
    const required = (
      input ? plan.requiredInputs : plan.requiredOutputs
    ).includes(id);
    const update = input ? setInputs : setOutputs;
    const statement = p.statements.get(id);
    const value = statement && p.solved.values.get(statement.name);
    const display =
      value && p.kinds[id] === "quantity" && !p.errors.has(id)
        ? worksheetInputUnit(statement, value).format(value.value)
        : engineeringValue(page, id);
    const role = shared.has(id)
      ? "Shared"
      : id === plot.input
        ? "Plot axis"
        : id === plot.output
          ? "Main result"
          : plot.extraOutputs?.includes(id)
            ? "Plotted"
            : required
              ? "Linked"
              : undefined;
    return (
      <label key={id} className="pm-port">
        <input
          type="checkbox"
          aria-label={`${input ? "Input" : "Output"} ${label(id)}`}
          checked={selected.includes(id)}
          disabled={required}
          onChange={(e) =>
            update(
              e.target.checked
                ? [...selected, id]
                : selected.filter((v) => v !== id),
            )
          }
        />
        <span>{label(id)}</span>
        {role && <small>{role}</small>}
        <strong>{display}</strong>
      </label>
    );
  };
  const optional = plan.availableOutputs.filter(
    (id) => !plan.outputs.includes(id),
  );
  const warning = stale
    ? "The worksheet changed. Reopen the plot review to use the latest values."
    : error;
  return (
    <dialog
      ref={ref}
      className="pm-review"
      aria-labelledby="pm-title"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) {
            setError("Enter a model name.");
            return;
          }
          if (session.document !== review.document) {
            setError("The worksheet changed. Reopen the review.");
            return;
          }
          try {
            save({ name: name.trim(), inputs, outputs });
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <header>
          <Box size={20} />
          <h2 id="pm-title">Create model from plot</h2>
          <button
            type="button"
            aria-label="Close plot model review"
            onClick={close}
          >
            <X size={17} />
          </button>
        </header>
        <div className="pm-body">
          <div className="pm-preview">
            <label>
              Model name
              <input
                type="text"
                maxLength={80}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError("");
                }}
              />
            </label>
            <div className="pm-chart">
              <ComparisonPlot page={page} plot={plot} />
              {!!plan.checks.length && (
                <div className="pm-status" data-issues={!!issues.length}>
                  {issues.length ? (
                    <CircleAlert size={14} />
                  ) : (
                    <CheckCircle2 size={14} />
                  )}
                  {issues.length
                    ? `${issues.length} ${issues.length === 1 ? "check needs" : "checks need"} attention`
                    : `${plan.checks.length} check${plan.checks.length === 1 ? "" : "s"} passed`}
                </div>
              )}
            </div>
            <details className="pm-details">
              <summary>
                <ChevronRight size={14} /> {plan.equations.length}{" "}
                {plan.equations.length === 1 ? "equation" : "equations"}
                {plan.checks.length > 0 &&
                  ` and ${plan.checks.length} check${plan.checks.length === 1 ? "" : "s"}`}
              </summary>
              {plan.equations.map((id) => (
                <div key={id}>{p.texts[id]}</div>
              ))}
              {plan.checks.map((id) => (
                <div key={id} data-issue={!p.solved.constraints.get(id)?.pass}>
                  {p.texts[id]}
                  {!plan.members.includes(id) ? " · shared" : ""}
                </div>
              ))}
            </details>
          </div>
          <div className="pm-fields">
            <fieldset>
              <legend>Inputs</legend>
              {plan.availableInputs.map((id) => row(id, "inputs"))}
            </fieldset>
            <fieldset>
              <legend>Outputs</legend>
              {plan.outputs.map((id) => row(id, "outputs"))}
              {!!optional.length && (
                <details className="pm-details">
                  <summary>
                    <ChevronRight size={14} /> More outputs ({optional.length})
                  </summary>
                  {optional.map((id) => row(id, "outputs"))}
                </details>
              )}
            </fieldset>
            <p className="pm-hint">
              <LockKeyhole size={13} />
              Plot quantities and linked values stay exposed.
            </p>
            {!!plan.shared.length && (
              <p className="pm-shared">
                {plan.shared.map(label).join(", ")}{" "}
                {plan.shared.length === 1 ? "stays" : "stay"} connected in the
                original location.
              </p>
            )}
          </div>
        </div>
        {warning && <p role="alert">{warning}</p>}
        <footer>
          <span>Enter the model to edit its equations.</span>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={stale || !name.trim()}>
            Create model
          </button>
        </footer>
      </form>
    </dialog>
  );
}
