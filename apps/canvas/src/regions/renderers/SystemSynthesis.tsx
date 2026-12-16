import { ArrowRight, SlidersHorizontal } from "lucide-react";
import type { Page } from "../document";
import { project } from "../worksheetProjection";
import type {
  SynthesisPlan,
  SynthesisOptions,
  SynthesisResult,
  SynthesisCandidate,
} from "../systemSynthesis";
import "../styles/systemSynthesis.css";

type Props = {
  page: Page;
  options: SynthesisOptions;
  plan: SynthesisPlan;
  change: (value: SynthesisPlan) => void;
  generate: () => void;
  edit: () => void;
  pending: boolean;
  disabled: boolean;
  error: string;
  result?: SynthesisResult;
  selected: SynthesisCandidate[];
  select: (choices: SynthesisCandidate[]) => void;
};

function Setup({
  options,
  plan,
  change,
  generate,
  pending,
  error,
  page,
}: Props) {
  const projection = project(page);
  const targets = plan.targets ?? [];
  const required = plan.required ?? [];
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((i) => i !== id) : [...list, id];
  if (!options.targets.length)
    return (
      <div className="ax-empty">
        <h3>No inputs to reroute</h3>
        <small>
          Connect a component on a path to a goal or requirement. The component
          needs an exposed input set to a value or a single worksheet quantity.
        </small>
      </div>
    );
  return (
    <form
      id="ax-synthesis"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pending && targets.length) generate();
      }}
    >
      <fieldset disabled={pending}>
        <h3>
          Inputs to reroute <span>{targets.length} selected</span>
        </h3>
        <small>
          Find compatible sources or extend existing paths to one or more
          selected inputs.
        </small>
        <div className="ax-ports">
          {options.targets.map((t) => (
            <label key={t.id} className="ax-port">
              <input
                type="checkbox"
                checked={targets.includes(t.id)}
                onChange={() =>
                  change({ ...plan, targets: toggle(targets, t.id) })
                }
              />
              <span>
                <span className="ax-port-row">
                  {t.source && (
                    <>
                      {projection.statements.get(t.source)?.name ?? t.source}
                      <ArrowRight size={14} />
                    </>
                  )}
                  <b>{t.name}</b>
                </span>
                <small>
                  {[t.modelName, t.type, t.unit].filter(Boolean).join(" · ")}
                </small>
              </span>
            </label>
          ))}
        </div>
        <details className="ax-required" open={!!required.length || undefined}>
          <summary>
            Required components · {required.length || "Optional"}
          </summary>
          <small>
            These models must contribute to a goal or requirement in each
            proposal. Saved system rules always apply.
          </small>
          <div>
            {options.components.map((component) => (
              <label key={component.id} className="ds-check">
                <input
                  type="checkbox"
                  checked={required.includes(component.id)}
                  onChange={() => {
                    const next = toggle(required, component.id);
                    change({
                      ...plan,
                      required: next.length ? next : undefined,
                    });
                  }}
                />
                {component.name}
              </label>
            ))}
          </div>
        </details>
        <label className="ds-check">
          <input
            type="checkbox"
            checked={!!plan.typedOnly}
            onChange={(e) =>
              change({ ...plan, typedOnly: e.currentTarget.checked })
            }
          />
          Require matching type labels on every new connection
        </label>
        <div className="ax-build">
          <label>
            Generation steps
            <input
              type="number"
              min={1}
              required
              value={Number.isFinite(plan.budget) ? plan.budget : ""}
              onChange={(e) =>
                change({ ...plan, budget: e.currentTarget.valueAsNumber })
              }
            />
          </label>
          <small>
            Each step explores a partial path or checks a proposed system.
            Increase this to search further.
          </small>
        </div>
        {!targets.length && (
          <small className="ax-warning">Select at least one input.</small>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function SystemSynthesis(props: Props) {
  const { page, options, result, selected, select, edit, disabled } = props;
  if (!result) return <Setup {...props} />;
  const p = project(page);
  const name = (id: string) => p.statements.get(id)?.name ?? id;
  const models = new Map(options.components.map((c) => [c.id, c.name]));
  const { candidates, rejected, truncated, examined } = result;
  const chosen = new Set(selected);
  return (
    <fieldset className="ax-proposals" disabled={disabled}>
      <div className="dw-row">
        <h3>
          {candidates.length}{" "}
          {candidates.length === 1 ? "proposal" : "proposals"}
        </h3>
        <button onClick={edit}>
          <SlidersHorizontal size={14} /> Edit generation
        </button>
      </div>
      <small>
        {examined} generation steps ·{" "}
        {truncated
          ? "Increase the steps to explore more paths."
          : "Exploration complete for these settings."}
      </small>
      {rejected.length > 0 && (
        <details className="ax-reasons" open={!candidates.length}>
          <summary>
            Rejected proposals · {rejected.reduce((n, r) => n + r.count, 0)}
          </summary>
          {rejected.map(({ reason, count }, i) => (
            <div key={i}>
              {reason} × {count}
            </div>
          ))}
        </details>
      )}
      {!candidates.length ? (
        <p>
          No systems found. Review the selected inputs, component requirements
          and port types, or place another component on the worksheet.
        </p>
      ) : (
        <>
          <small>
            Check the physical meaning of the routes. Optimization will test the
            saved cases and goals.
          </small>
          <div className="dw-actions">
            <button onClick={() => select(candidates)}>All</button>
            <button onClick={() => select([])}>None</button>
          </div>
          {candidates.map((c, i) => (
            <div className="ax-proposal" key={i}>
              <label className="ax-port">
                <input
                  type="checkbox"
                  checked={chosen.has(c)}
                  aria-label={"System " + (i + 1) + " · " + c.name}
                  onChange={() => {
                    if (chosen.has(c)) chosen.delete(c);
                    else chosen.add(c);
                    select(
                      candidates.filter((candidate) => chosen.has(candidate)),
                    );
                  }}
                />
                <span>
                  <b>System {i + 1}</b>
                  {c.swaps.map((swap, index) => (
                    <small key={index}>Swap · {swap}</small>
                  ))}
                  {c.paths.map(({ target, source, via }, j) => (
                    <span key={j} className="ax-path">
                      <span>{name(source)}</span>
                      {via.map((id) => (
                        <span key={id}>
                          <ArrowRight size={14} />
                          <b>{models.get(id) ?? id}</b>
                        </span>
                      ))}
                      <span>
                        <ArrowRight size={14} />
                        {name(target)}
                      </span>
                    </span>
                  ))}
                </span>
              </label>
              <details>
                <summary>
                  {c.routes.length}{" "}
                  {c.routes.length === 1 ? "connection" : "connections"} ·{" "}
                  <span className={c.untyped ? "ax-warning" : ""}>
                    {c.untyped
                      ? c.untyped + " without type labels"
                      : "Types matched"}
                  </span>
                </summary>
                {c.routes.map(({ target, source }) => (
                  <div key={target}>
                    {name(target)} ← {name(source)}
                  </div>
                ))}
                <div>
                  Driving the study ·{" "}
                  {c.active.map((id) => models.get(id) ?? id).join(", ")}
                </div>
              </details>
            </div>
          ))}
        </>
      )}
    </fieldset>
  );
}
