import { DesignOptions } from "./DesignOptions";
import { useState } from "react";
import { Plus, X, ArrowUp } from "lucide-react";
import type { Page } from "../document";
import {
  type DesignSpace,
  designSpaceOptions,
  designSpaceDimensions,
  evaluateDesignSpace,
  MAX_DESIGN_EVALUATIONS,
} from "../designSpace";
import {
  validateProblemDefinition,
  designGridIssue,
} from "../designSpaceInputs";
import { likelyConstant } from "../surfaceStudy";
import { project } from "../worksheetProjection";
import { responseQuantity } from "../responsePlot";
import { worksheetInputUnit } from "../worksheetInputUnit";
type Options = ReturnType<typeof designSpaceOptions>;
type Axis = Options["inputs"][number];
import { shown, display } from "./designFormatting";
import { AdditionalGoals } from "./DesignTradeoffs";
import { UncertaintySetup } from "./DesignUncertainty";
function variable(a: Axis, steps: number) {
  const radius = Math.abs(a.value - a.offset) / 2 || a.scale;
  return { id: a.id, low: a.value - radius, high: a.value + radius, steps };
}
function Numeric({
  name,
  value,
  change,
}: {
  name: string;
  value?: number;
  change: (value: number) => void;
}) {
  return (
    <input
      aria-label={name}
      type="number"
      step="any"
      required
      defaultValue={
        Number.isFinite(value) ? Number(value!.toPrecision(15)) : ""
      }
      onChange={(e) => change(e.currentTarget.valueAsNumber)}
    />
  );
}
function replace<T>(values: T[], index: number, value: T) {
  return values.map((v, j) => (j === index ? value : v));
}
export function DesignSetup({
  page,
  options,
  initial,
  run,
  sample,
  robust,
  checkCurrent,
  saveProblem,
  cancel,
}: {
  page: Page;
  options: Options;
  initial: DesignSpace;
  run: (s: DesignSpace) => void;
  sample?: (s: DesignSpace) => void;
  robust?: (s: DesignSpace) => void;
  checkCurrent?: (s: DesignSpace) => void;
  saveProblem?: (s: DesignSpace) => void;
  cancel: () => void;
}) {
  const [draft, set] = useState(initial);
  const [caseVersion, resetCases] = useState(0);
  const [error, report] = useState("");
  const { variables, requirements, cases, objective } = draft;
  const { inputs, outputs } = options;
  const p = project(page);
  const axis = (id: string) => inputs.find((i) => i.id === id);
  const toBase = (a: Axis, value: number) =>
    worksheetInputUnit(
      p.statements.get(a.id),
      responseQuantity(p, a.id)!,
    ).toBase(value);
  const constants = draft.constants ?? [];
  const stationary = inputs
    .filter((a) => !variables.some((v) => v.id === a.id))
    .sort(
      (a, b) => Number(likelyConstant(a.name)) - Number(likelyConstant(b.name)),
    );
  const fixed = stationary.filter((a) => !constants.includes(a.id));
  const uncertain = (id: string) =>
    draft.uncertainty?.ranges.some((r) => r.id === id);
  const available = fixed.filter(
    (a) =>
      !uncertain(a.id) && !cases.some((c) => Object.hasOwn(c.inputs, a.id)),
  );
  const change = (patch: Partial<DesignSpace>) => {
    report("");
    set({ ...draft, ...patch });
  };
  const out = outputs.find((o) => o.id === objective.id);
  const count = variables.reduce((n, v) => n * v.steps, 1);
  const issue = checkCurrent ? designGridIssue(draft) : undefined;
  function submit(action?: (s: DesignSpace) => void) {
    try {
      const space: DesignSpace = {
        variables,
        requirements,
        cases,
        objective,
        ...(draft.objectives?.length ? { objectives: draft.objectives } : {}),
        ...(draft.uncertainty ? { uncertainty: draft.uncertainty } : {}),
        ...(constants.length ? { constants } : {}),
      };
      space.dimensions = designSpaceDimensions(page, space);
      if (action) validateProblemDefinition(page, space);
      const result = action ? undefined : evaluateDesignSpace(page, space);
      const sameGrid =
        JSON.stringify(variables) === JSON.stringify(initial.variables);
      if (sameGrid) {
        if (initial.reference !== undefined)
          space.reference = initial.reference;
        if (initial.selection) space.selection = initial.selection;
      }
      if (sameGrid && initial.selected !== undefined)
        space.selected = initial.selected;
      else if (result) space.selected = result.ranked[0] ?? 0;
      if (
        checkCurrent &&
        initial.focus &&
        JSON.stringify(initial.cases) === JSON.stringify(cases)
      ) {
        const { view, caseIndex, check } = initial.focus;
        if (
          (view !== "linked" && view !== "tradeoffs") ||
          space.objectives?.length
        )
          space.focus = {
            view,
            ...(caseIndex === undefined ? {} : { caseIndex }),
            ...(check && requirements.includes(check) ? { check } : {}),
          };
      }
      (action ?? run)(space);
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <div className="ds-setup">
      <div className="ds-stack">
        <section>
          <h3>Objective</h3>
          <div className="ds-line">
            <select
              aria-label="Objective direction"
              value={objective.mode}
              onChange={(e) => {
                const mode = e.target.value as DesignSpace["objective"]["mode"];
                change({
                  objective: {
                    id: objective.id,
                    mode,
                    ...(mode === "target"
                      ? { target: out?.value ?? objective.target }
                      : {}),
                  },
                });
              }}
            >
              <option value="max">Maximize</option>
              <option value="min">Minimize</option>
              <option value="target">Match target</option>
            </select>
            <select
              aria-label="Design objective"
              value={objective.id}
              onChange={(e) => {
                const id = e.target.value;
                change({
                  objective: {
                    ...objective,
                    id,
                    ...(objective.mode === "target"
                      ? { target: outputs.find((o) => o.id === id)?.value }
                      : {}),
                  },
                });
              }}
            >
              {!out && <option value={objective.id}>Unavailable</option>}
              <DesignOptions
                items={outputs.filter(
                  (o) => !draft.objectives?.some((g) => g.id === o.id),
                )}
              />
            </select>
            {objective.mode === "target" && (
              <Numeric
                key={objective.id}
                name="Objective target"
                value={objective.target}
                change={(target) =>
                  change({ objective: { ...objective, target } })
                }
              />
            )}
          </div>
          <AdditionalGoals space={draft} options={options} change={change} />
          <small>
            Rank by the primary goal’s worst{" "}
            {objective.mode === "target" ? "absolute error" : "objective value"}{" "}
            across all cases. Nominal uses the active design.
          </small>
        </section>
        <section>
          <h3>
            Design variables <small>First two form the map</small>
          </h3>
          {variables.map((v, j) => {
            const a = axis(v.id);
            const edit = (patch: Partial<typeof v>) => {
              const { samples, ...uniform } = v;
              change({
                variables: replace(variables, j, { ...uniform, ...patch }),
              });
            };
            return (
              <div key={v.id} className="ds-variable">
                <label>
                  {j === 0 ? "Horizontal" : j === 1 ? "Vertical" : "Slice"}
                  <select
                    aria-label={"Variable " + (j + 1)}
                    value={v.id}
                    onChange={(e) => {
                      const next = axis(e.target.value);
                      if (next) edit(variable(next, v.steps));
                    }}
                  >
                    {!a && <option value={v.id}>Unavailable</option>}
                    <DesignOptions items={a ? [a, ...available] : available} />
                  </select>
                </label>
                {a ? (
                  <>
                    <label>
                      Min
                      <Numeric
                        name={a.name + " minimum"}
                        value={shown(v.low, a)}
                        change={(n) => edit({ low: toBase(a, n) })}
                      />
                    </label>
                    <label>
                      Max
                      <Numeric
                        name={a.name + " maximum"}
                        value={shown(v.high, a)}
                        change={(n) => edit({ high: toBase(a, n) })}
                      />
                    </label>
                    <label>
                      Samples
                      <Numeric
                        name={a.name + " samples"}
                        value={v.steps}
                        change={(steps) => edit({ steps })}
                      />
                    </label>
                  </>
                ) : (
                  <small role="alert" style={{ gridColumn: "span 3" }}>
                    This input is no longer editable.
                  </small>
                )}
                <button
                  disabled={!j}
                  aria-label={a ? "Move " + a.name + " up" : "Move variable up"}
                  onClick={() =>
                    change({
                      variables: variables.map((w, k) =>
                        k === j - 1 ? v : k === j ? variables[j - 1] : w,
                      ),
                    })
                  }
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  disabled={variables.length === 1}
                  aria-label={
                    a ? "Fix " + a.name : "Remove unavailable variable"
                  }
                  onClick={() =>
                    change({ variables: variables.filter((w) => w !== v) })
                  }
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
          {variables.some((v) => v.samples) && (
            <div>
              <small>
                Refined spacing is preserved until you change an axis.
              </small>
              <button
                onClick={() =>
                  change({ variables: variables.map(({ samples, ...v }) => v) })
                }
              >
                Use even spacing
              </button>
            </div>
          )}
          <button
            disabled={!available.length}
            onClick={() =>
              change({ variables: [...variables, variable(available[0], 5)] })
            }
          >
            <Plus size={14} />
            Add variable
          </button>
          <details>
            <summary>
              {stationary.length} fixed inputs · {constants.length} marked
              constant
            </summary>
            <small>
              Mark constants to exclude them from variable and stress case
              choices in this search.
            </small>
            {stationary.map((a) => (
              <label className="ds-check" key={a.id}>
                <input
                  type="checkbox"
                  aria-label={"Constant " + a.name}
                  disabled={
                    uncertain(a.id) ||
                    cases.some((c) => Object.hasOwn(c.inputs, a.id))
                  }
                  checked={constants.includes(a.id)}
                  onChange={(e) =>
                    change({
                      constants: e.target.checked
                        ? [...constants, a.id]
                        : constants.filter((id) => id !== a.id),
                    })
                  }
                />
                {a.name} · {display(a.value, a)}
              </label>
            ))}
          </details>
        </section>
        <section>
          <h3>
            Stress cases <small>Optional</small>
          </h3>
          <small>
            Change one or more fixed inputs per case. Only designs that meet the
            requirements in every case qualify.
          </small>
          {cases.map((c, j) => {
            const edit = (patch: Partial<typeof c>) =>
              change({ cases: replace(cases, j, { ...c, ...patch }) });
            const remove = (id: string) =>
              Object.fromEntries(
                Object.entries(c.inputs).filter(([k]) => k !== id),
              );
            const extra = fixed.filter((a) => !Object.hasOwn(c.inputs, a.id));
            return (
              <div className="ds-case" key={caseVersion + "-" + j}>
                <div className="ds-line">
                  <input
                    aria-label={"Case " + (j + 1) + " name"}
                    value={c.name}
                    onChange={(e) => edit({ name: e.target.value })}
                  />
                  <button
                    aria-label={"Remove case " + (j + 1)}
                    onClick={() => {
                      resetCases(caseVersion + 1);
                      change({ cases: cases.filter((o) => o !== c) });
                    }}
                  >
                    <X size={15} />
                  </button>
                </div>
                {Object.entries(c.inputs).map(([id, value], k) => {
                  const a = axis(id);
                  return (
                    <div key={id} className="ds-line">
                      <select
                        aria-label={"Case " + (j + 1) + " input " + (k + 1)}
                        value={id}
                        onChange={(e) => {
                          const b = axis(e.target.value);
                          if (b)
                            edit({
                              inputs: { ...remove(id), [b.id]: b.value },
                            });
                        }}
                      >
                        {!a && <option value={id}>Unavailable</option>}
                        <DesignOptions items={a ? [a, ...extra] : extra} />
                      </select>
                      {a ? (
                        <Numeric
                          name={"Case " + (j + 1) + " " + a.name}
                          value={shown(value, a)}
                          change={(n) =>
                            edit({
                              inputs: { ...c.inputs, [id]: toBase(a, n) },
                            })
                          }
                        />
                      ) : (
                        <small role="alert">
                          This input is no longer editable.
                        </small>
                      )}
                      <button
                        aria-label={
                          a
                            ? "Remove " + a.name + " override"
                            : "Remove unavailable override"
                        }
                        disabled={Object.keys(c.inputs).length === 1}
                        onClick={() => edit({ inputs: remove(id) })}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  );
                })}
                {extra.length > 0 && (
                  <button
                    onClick={() =>
                      edit({
                        inputs: { ...c.inputs, [extra[0].id]: extra[0].value },
                      })
                    }
                  >
                    Add override
                  </button>
                )}
              </div>
            );
          })}
          <button
            disabled={!fixed.length}
            onClick={() =>
              change({
                cases: [
                  ...cases,
                  {
                    name: "Case " + (cases.length + 1),
                    inputs: { [fixed[0].id]: fixed[0].value },
                  },
                ],
              })
            }
          >
            <Plus size={14} />
            Add case
          </button>
        </section>
      </div>
      <div className="ds-stack">
        <section>
          <h3>
            Requirements{" "}
            <small>
              {requirements.length} of {options.requirements.length}
            </small>
          </h3>
          {!requirements.length && (
            <p>No checks selected. Results only rank the objective.</p>
          )}
          {options.requirements.length > 0 && (
            <button
              onClick={() =>
                change({
                  requirements:
                    requirements.length === options.requirements.length
                      ? []
                      : options.requirements.map((r) => r.id),
                })
              }
            >
              {requirements.length === options.requirements.length
                ? "Clear checks"
                : "Check all"}
            </button>
          )}
          {options.requirements.map((r) => (
            <label className="ds-check" key={r.id}>
              <input
                type="checkbox"
                checked={requirements.includes(r.id)}
                onChange={(e) =>
                  change({
                    requirements: e.target.checked
                      ? [...requirements, r.id]
                      : requirements.filter((id) => id !== r.id),
                  })
                }
              />
              {r.text}
            </label>
          ))}
        </section>
        <UncertaintySetup space={draft} options={options} change={change} />
        <section>
          <h3>
            {Number.isFinite(count) ? count.toLocaleString() : "—"} grid points
            · {cases.length + 1} {cases.length ? "cases" : "case"}
          </h3>
          <small>
            Review physical ranges before running. Each axis includes both ends.
            Up to {MAX_DESIGN_EVALUATIONS.toLocaleString()} evaluations per
            preview.
          </small>
          {(initial.reference !== undefined || initial.selection?.length) &&
          JSON.stringify(variables) !== JSON.stringify(initial.variables) ? (
            <small>
              Changing this grid clears the reference and selected group.
            </small>
          ) : null}
          {issue && <p role="status">Grid preview unavailable. {issue}</p>}
          {sample && (
            <small>
              Adaptive search samples between the bounds, independent of grid
              spacing. Add more samples to refine promising designs and
              pass/fail boundaries.
            </small>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="ds-line">
            {!issue && (
              <button className="ds-primary" onClick={() => submit()}>
                Search designs
              </button>
            )}
            {sample && (
              <button
                className={issue ? "ds-primary" : ""}
                onClick={() => submit(sample)}
              >
                Adaptive search
              </button>
            )}
            {robust && (
              <button onClick={() => submit(robust)}>Robust search</button>
            )}
            {checkCurrent && (
              <button onClick={() => submit(checkCurrent)}>
                Check current design
              </button>
            )}
            {saveProblem && (
              <button onClick={() => submit(saveProblem)}>Save problem</button>
            )}
            <button onClick={cancel}>Discard setup</button>
          </div>
        </section>
      </div>
    </div>
  );
}
