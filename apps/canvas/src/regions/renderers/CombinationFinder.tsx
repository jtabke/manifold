import { withLiveModels } from "../liveModelClient";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import type { ArchitectureRequest } from "../designArchitecture";
import {
  combinationOptions,
  type CombinationPlan,
  type CombinationResult,
} from "../designCombinations";
import type {
  CombinationRequest,
  CombinationReply,
} from "../designCombinations.worker";
import { designSpaceOptions } from "../designSpace";
import { project } from "../worksheetProjection";
import { studyWorkerPage } from "./studyWorkerPage";
import { fmt } from "./designFormatting";
import "../styles/combinationFinder.css";

type Props = {
  page: Page;
  problem: EngineeringProblem;
  unsaved: boolean;
  save: (request: ArchitectureRequest) => void;
};
type Options = ReturnType<typeof combinationOptions>;
type Variable = Options["variables"][number];
type Choice = CombinationResult["alternatives"][number];
const value = (n: number, v: Variable) => fmt((n - v.offset) / v.scale);
const outside = (v: Variable) => v.value < v.low || v.value > v.high;
const status = (pass: boolean | null) =>
  pass === null ? "Unresolved" : pass ? "Pass" : "Fail";

function useCombinations(
  page: Page,
  problem: EngineeringProblem,
  request?: CombinationPlan,
) {
  const [answer, set] = useState<{
    request: CombinationPlan;
    reply: CombinationReply;
  }>();
  useEffect(() => {
    if (!request) return;
    let current = true;
    let worker: Worker | undefined;
    const finish = (reply: CombinationReply) => {
      if (current) set({ request, reply });
      worker?.terminate();
    };
    try {
      worker = withLiveModels(
        new Worker(
          new URL("../designCombinations.worker.ts", import.meta.url),
          { type: "module" },
        ),
      );
      worker.onmessage = ({ data }: MessageEvent<CombinationReply>) =>
        finish(data);
      worker.onmessageerror = worker.onerror = () =>
        finish({
          error: "Search interrupted. Check the saved problem and try again.",
        });
      worker.postMessage({
        page: {
          ...studyWorkerPage(page),
          models: page.models,
          problems: [problem],
        },
        problem: problem.id,
        plan: request,
      } satisfies CombinationRequest);
    } catch (e) {
      finish({ error: (e as Error).message });
    }
    return () => {
      current = false;
      worker?.terminate();
    };
  }, [page, problem, request]);
  return request && answer?.request === request ? answer.reply : undefined;
}

function Range({ axis, after }: { axis: Variable; after?: number }) {
  const { low, high } = axis;
  const pos = (x: number) =>
    100 * Math.min(1, Math.max(0, (x - low) / (high - low)));
  const a = pos(axis.value),
    b = pos(after ?? axis.value);
  return (
    <div className="cf-range">
      <div aria-hidden="true">
        <i
          style={{ left: Math.min(a, b) + "%", width: Math.abs(a - b) + "%" }}
        />
        <span style={{ left: a + "%" }} data-out={outside(axis)} />
        {after !== undefined && <b style={{ left: b + "%" }} />}
      </div>
      <small>
        {value(low, axis)}{" "}
        <span>
          {value(high, axis)} {axis.unit}
        </span>
      </small>
    </div>
  );
}

function Goals({
  page,
  problem,
  report,
  choice,
}: Pick<Props, "page" | "problem"> & {
  report?: CombinationResult;
  choice?: Choice;
}) {
  const p = project(page);
  const quantities = useMemo(
    () => new Map(designSpaceOptions(page).outputs.map((o) => [o.id, o])),
    [page],
  );
  const { space } = problem;
  const goals = [space.objective, ...(space.objectives ?? [])];
  const point = choice?.point ?? report?.baseline;
  return (
    <>
      <h3>{report ? "Worst scores" : "Saved goals"}</h3>
      {goals.map((g, i) => {
        const output = quantities.get(g.id)!;
        const limit = problem.limits?.[g.id];
        const k = point?.worstCases[i];
        const variation = point?.stress?.limiting[i];
        return (
          <div className="cf-score dw-row" key={g.id}>
            <div>
              {output.name}{" "}
              {g.mode === "target" ? "error" : g.mode === "max" ? "↑" : "↓"}{" "}
              {output.unit}
              <small>
                {g.mode === "target" && "Target " + fmt(g.target!) + " · "}
                {limit === undefined
                  ? "No limit"
                  : (g.mode === "max" ? "Minimum " : "Maximum ") + fmt(limit)}
              </small>
            </div>
            {report && point && (
              <div>
                {choice && <>{fmt(report.baseline.scores[i])} → </>}
                <b>{fmt(point.scores[i])}</b>
                {k != null && (
                  <small>
                    {point.cases[k].name}
                    {variation &&
                      variation.kind !== "baseline" &&
                      " · " + variation.kind + " " + variation.index}
                  </small>
                )}
              </div>
            )}
          </div>
        );
      })}
      {point ? (
        <>
          <h3>
            Operating cases <small>Checks and margins</small>
          </h3>
          {point.cases.map((c, i) => (
            <details className="ws-case" key={i}>
              <summary>
                {c.name}{" "}
                <span data-result={status(c.pass)}>{status(c.pass)}</span>
              </summary>
              {goals.map((g, j) => (
                <div key={g.id} className="ds-row">
                  {quantities.get(g.id)!.name}
                  <b>
                    {fmt(c.values[j])} {quantities.get(g.id)!.unit}
                  </b>
                </div>
              ))}
              {c.checks.map((check) => (
                <div key={check.id} className="ds-row">
                  <div>
                    {p.texts[check.id]}
                    <small>
                      {status(check.pass)}
                      {check.variation &&
                        check.variation.kind !== "baseline" &&
                        " · " +
                          check.variation.kind +
                          " " +
                          check.variation.index}
                      {check.error && " · " + check.error}
                    </small>
                  </div>
                  <b>
                    {fmt(check.margin)} {check.unit}
                  </b>
                </div>
              ))}
              {c.error && <small role="alert">{c.error}</small>}
            </details>
          ))}
        </>
      ) : (
        <>
          <h3>
            Requirements{" "}
            <small>All {space.cases.length + 1} operating cases</small>
          </h3>
          {space.requirements.map((id) => (
            <div key={id}>{p.texts[id]}</div>
          ))}
          {!space.requirements.length && (
            <small>No saved worksheet checks.</small>
          )}
        </>
      )}
    </>
  );
}

function Review({
  page,
  problem,
  save,
  options,
  report,
  plan,
  edit,
}: Props & {
  options: Options;
  report: CombinationResult;
  plan: CombinationPlan;
  edit: () => void;
}) {
  const [index, pick] = useState(0);
  const [name, rename] = useState("");
  const [error, fail] = useState("");
  const { alternatives, closest, tested, matched, unresolved, baselineIssues } =
    report;
  const choice = alternatives[index] ?? closest;
  const axis = new Map(options.variables.map((v) => [v.id, v]));
  const eligible = !!alternatives[index];
  return (
    <>
      <div className="sg-work cf">
        <div className="sg-view">
          <div className="dw-row">
            <h3>
              {eligible
                ? alternatives.length +
                  (alternatives.length === 1 ? " combination" : " combinations")
                : baselineIssues.length
                  ? "No match in this sample"
                  : "Current design meets the saved targets"}
            </h3>
            <button onClick={edit}>
              <SlidersHorizontal size={14} />
              Edit search
            </button>
          </div>
          <small role="status">
            {matched} matched · {tested} tested · {unresolved} unresolved · All
            cases{plan.stress ? " with saved deviations" : ""}
          </small>
          {!!baselineIssues.length && (
            <details>
              <summary>Current design · {baselineIssues.length} issues</summary>
              {baselineIssues.map((x, i) => (
                <small key={i}>{x}</small>
              ))}
            </details>
          )}
          {eligible && (
            <>
              <small>
                One result per set of changed inputs, ranked by fewest changes
                then total movement within the saved ranges.
              </small>
              <div className="cf-list">
                {alternatives.map((a, i) => (
                  <button
                    key={i}
                    aria-pressed={index === i}
                    onClick={() => {
                      pick(i);
                      rename("");
                      fail("");
                    }}
                  >
                    <strong>{i + 1}</strong>
                    <span>
                      {a.changes
                        .map((c) => axis.get(c.input)!.name)
                        .join(" + ")}
                    </span>
                    <small>{fmt(a.distance)} spans</small>
                  </button>
                ))}
              </div>
            </>
          )}
          {choice && (
            <>
              <h3>
                {eligible ? "Changes from current design" : "Closest sample"}
              </h3>
              {choice.issues.map((x, i) => (
                <small className="sg-warning" key={i}>
                  {x}
                </small>
              ))}
              {eligible && (
                <small>
                  Each reset tests the original value of one input, keeping the
                  other changes.
                </small>
              )}
              <div>
                {choice.changes.map((c) => {
                  const v = axis.get(c.input)!;
                  return (
                    <div key={v.id} className="cf-change">
                      <div className="cf-axis">
                        <strong>{v.name}</strong>
                        <div>
                          {value(c.before, v)} →{" "}
                          <b>
                            {value(c.after, v)} {v.unit}
                          </b>
                        </div>
                        <Range axis={v} after={c.after} />
                      </div>
                      {eligible &&
                        (c.without?.length === 1 ? (
                          <small>
                            Reset {v.name} · {c.without[0]}
                          </small>
                        ) : c.without?.length ? (
                          <details>
                            <summary>
                              Reset {v.name} · {c.without[0]}
                            </summary>
                            {c.without.slice(1).map((x, i) => (
                              <small key={i}>{x}</small>
                            ))}
                          </details>
                        ) : (
                          <small>
                            {c.without
                              ? "Still matches after reset"
                              : "Reset untested"}
                          </small>
                        ))}
                    </div>
                  );
                })}
              </div>
              <details>
                <summary>All design inputs</summary>
                {options.variables.map((v) => (
                  <div className="dw-row" key={v.id}>
                    {v.name}
                    <b>
                      {value(choice.point.inputs[v.id], v)} {v.unit}
                    </b>
                  </div>
                ))}
              </details>
            </>
          )}
          {!eligible && !!baselineIssues.length && (
            <small>
              Try more samples or unlock more variables. A missed target can
              still be feasible.
            </small>
          )}
        </div>
        <aside key={index}>
          <h3>{problem.name}</h3>
          {choice && (
            <small>
              Current →{" "}
              {eligible ? "Combination " + (index + 1) : "Closest sample"}
            </small>
          )}
          <Goals
            page={page}
            problem={problem}
            report={report}
            choice={choice}
          />
        </aside>
      </div>
      <footer className="dw-row">
        <small>
          {eligible
            ? "Saving rechecks all cases and activates a new scenario."
            : "Worksheet unchanged."}
        </small>
        {eligible && choice && (
          <form
            className="dw-actions cf-save"
            onSubmit={(e) => {
              e.preventDefault();
              try {
                save({
                  problem: problem.id,
                  name: name.trim(),
                  inputs: choice.point.inputs,
                  routes: [],
                  ...(plan.stress ? { stress: true } : {}),
                });
              } catch (e) {
                fail((e as Error).message);
              }
            }}
          >
            {error && <small role="alert">{error}</small>}
            <input
              aria-label="Scenario name"
              placeholder="Scenario name"
              maxLength={80}
              required
              value={name}
              onChange={(e) => {
                rename(e.target.value);
                fail("");
              }}
            />
            <button className="ds-primary" disabled={!name.trim()}>
              Save and activate
            </button>
          </form>
        )}
      </footer>
    </>
  );
}

function Setup(props: Props & { options: Options }) {
  const { options, page, problem } = props;
  const { variables } = options;
  const [inputs, set] = useState(() => variables.map((v) => v.id));
  const [stress, include] = useState(false);
  const capacity = stress ? (options.stressCapacity ?? 0) : options.capacity;
  const [budget, count] = useState(String(Math.min(capacity, 256)));
  const [request, start] = useState<CombinationPlan>();
  const answer = useCombinations(page, problem, request);
  const pending = !!request && !answer;
  if (answer && "result" in answer && request)
    return (
      <Review
        {...props}
        report={answer.result}
        plan={request}
        edit={() => start(undefined)}
      />
    );
  return (
    <>
      <div className="sg-work cf">
        <div className="sg-view">
          <h3>{problem.name}</h3>
          <small>
            Find changes from{" "}
            {page.contexts.find((c) => c.id === page.active)?.label} that meet
            all saved limits and checks. Unchecked inputs stay at their current
            values.
          </small>
          <div className="dw-row">
            <h3>
              Inputs to vary{" "}
              <small>
                {inputs.length} of {variables.length}
              </small>
            </h3>
            <div className="dw-actions">
              <button
                disabled={pending}
                onClick={() => set(variables.map((v) => v.id))}
              >
                All
              </button>
              <button
                disabled={pending}
                onClick={() => set(variables.filter(outside).map((v) => v.id))}
              >
                Clear optional
              </button>
            </div>
          </div>
          <div>
            {variables.map((v) => (
              <label key={v.id} className="cf-axis cf-change">
                <span>
                  <input
                    type="checkbox"
                    checked={inputs.includes(v.id)}
                    disabled={outside(v) || pending}
                    onChange={(e) =>
                      set(
                        e.currentTarget.checked
                          ? [...inputs, v.id]
                          : inputs.filter((id) => id !== v.id),
                      )
                    }
                  />
                  {v.name}
                </span>
                <div>
                  {value(v.value, v)} {v.unit}
                  {outside(v) && (
                    <small className="sg-warning">
                      Outside range · required
                    </small>
                  )}
                </div>
                <Range axis={v} />
              </label>
            ))}
          </div>
        </div>
        <aside>
          <h3>Search settings</h3>
          <form
            id="cf-settings"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pending && inputs.length)
                start({ budget: Number(budget), inputs, stress });
            }}
          >
            <label>
              Sample budget
              <input
                type="number"
                required
                min={1}
                max={capacity}
                value={budget}
                disabled={pending}
                onChange={(e) => count(e.target.value)}
              />
            </label>
            <small>Up to {capacity} designs, including reset checks.</small>
            {problem.stress && (
              <label className="sg-check">
                <input
                  type="checkbox"
                  checked={stress}
                  disabled={pending || !options.stressCapacity}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    if (
                      checked &&
                      options.stressCapacity &&
                      Number(budget) > options.stressCapacity
                    )
                      count(String(options.stressCapacity));
                    include(checked);
                  }}
                />
                Include saved deviations
              </label>
            )}
          </form>
          <Goals page={page} problem={problem} />
          {answer && "error" in answer && <p role="alert">{answer.error}</p>}
        </aside>
      </div>
      <footer className="dw-row">
        {pending ? (
          <span role="status">Testing combinations…</span>
        ) : (
          <small>Preview only · Worksheet stays unchanged.</small>
        )}
        {pending ? (
          <button key="cancel" onClick={() => start(undefined)}>
            Cancel search
          </button>
        ) : (
          <button
            key="run"
            className="ds-primary"
            type="submit"
            form="cf-settings"
            disabled={!inputs.length || !capacity}
          >
            Search combinations <ArrowRight size={14} />
          </button>
        )}
      </footer>
    </>
  );
}

export function CombinationFinder(props: Props) {
  const data = useMemo(() => {
    try {
      return { options: combinationOptions(props.page, props.problem.id) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [props.page, props.problem]);
  if (!data.options)
    return (
      <p role="alert" className="dw-notice">
        {data.error}
      </p>
    );
  return (
    <>
      {props.unsaved && (
        <small className="sg-warning dw-notice">
          This search uses saved study settings. Saving a design closes unsaved
          previews.
        </small>
      )}
      <Setup {...props} options={data.options} />
    </>
  );
}
