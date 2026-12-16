import { studySpace } from "../studySpace";
import { useLayoutEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  Lock,
  LockOpen,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { TrialTargetRequest } from "../assistantExploration";
import { useJointWork } from "./jointWork";
import { Sensitivity, useSensitivityControls } from "./Sensitivity";
import {
  jointPoints,
  jointTargetInputs,
  type JointRequest,
  type JointSolution,
} from "../jointTarget";
import { JointStudy, JointShortfall } from "./JointStudy";
import { project } from "../worksheetProjection";
import { responseQuantity } from "../responsePlot";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { metrics } from "./AddOutcome";
import { GoalRail } from "./GoalRail";
import { Tradeoffs } from "./Tradeoffs";
import { validBounds } from "../plotView";
import { previewValues } from "../exploration";

import type { TargetProps } from "./TargetPanel";
import { BoundaryView, useBoundaryControls } from "./BoundaryView";
import { LimitExplanation } from "./LimitExplanation";
import { JointResults, limiting } from "./JointResults";

type Mode = NonNullable<JointRequest["goals"][number]["mode"]>;
type Goal = { mode: Mode; output: string; target: string; tolerance: string };
type Axis = { input: string; low: string; high: string; free: boolean };
const number = (s: string) => (s.trim() ? Number(s) : NaN);
const short = (v: number) => Number(v.toPrecision(7));

type Props = TargetProps & {
  saved?: JointRequest;
  single?: TrialTargetRequest;
};
export function JointTargetView({
  output,
  context,
  range,
  setValid,
  saved,
  single,
}: Props) {
  const { working, display, shelf, others } = context;
  const outputs = useMemo(() => metrics(working), [working]);
  const [study, selectStudy] = useState<JointRequest["study"]>(saved?.study);
  const space = studySpace(working, study?.plot);
  const [goals, editGoals] = useState<Goal[]>(
    () =>
      saved?.goals.map((g) => ({
        output: g.output,
        mode: g.mode ?? "target",
        target: String(g.target),
        tolerance: String(g.tolerance ?? ""),
      })) ?? [
        {
          output,
          mode: "target",
          target: String(
            single?.target ??
              outputs.find((o) => o.output === output)?.current ??
              "",
          ),
          tolerance: "",
        },
      ],
  );
  const [tolerances, showTolerances] = useState(
    goals.some((g) => !!g.tolerance),
  );
  const [axes, editAxes] = useState<Axis[]>(
    () =>
      saved?.inputs.map((a) => ({
        input: a.input,
        low: String(a.low),
        high: String(a.high),
        free: true,
      })) ?? [],
  );
  const [expanded, expand] = useState("");
  const [issue, report] = useState("");
  const drivers = useMemo(() => {
    const p = project(working);
    const trial = [{ input: display.input, range }, ...(others ?? [])];
    return jointTargetInputs(
      working,
      goals.map((g) => g.output),
      space ? study?.plot : undefined,
    )
      .map((d) => {
        const input = d.input;
        const statement = p.statements.get(input)!;
        const q = responseQuantity(p, input)!;
        const unit = worksheetInputUnit(statement, q);
        const prior = trial.find((t) => t.input === input);
        const variable = space?.variables.find((v) => v.id === input);
        const bounds = variable ?? prior?.range ?? d;
        const seeded = variable
          ? undefined
          : single?.inputs.find(
              (t) => t.input === input && t.unit === unit.label,
            );
        const defaults: Axis = {
          input,
          low: String(seeded?.low ?? unit.fromBase(bounds.low)),
          high: String(seeded?.high ?? unit.fromBase(bounds.high)),
          free: !saved && !!prior,
        };
        const custom = axes.find((a) => a.input === input);
        return {
          input,
          unit,
          label:
            working.regions.find((r) => r.id === input)?.label ||
            statement.name,
          value: unit.format(q.value),
          axis: custom ?? defaults,
          visible: !!prior || !!custom,
        };
      })
      .sort(
        (a, b) =>
          Number(b.input === display.input) - Number(a.input === display.input),
      );
  }, [
    working,
    goals,
    display.input,
    range,
    others,
    single,
    saved,
    axes,
    study,
    space,
  ]);
  const { request, error } = useMemo(() => {
    if (study && !space) return { error: "Choose an available design study." };
    if (study && !study.cases.length)
      return { error: "Select at least one case to search." };
    const targets: JointRequest["goals"] = [];
    for (const g of goals) {
      const metric = outputs.find((o) => o.output === g.output);
      if (!metric) return { error: "Choose a resolved result." };
      const target = number(g.target);
      if (!Number.isFinite(target))
        return { error: "Enter a finite target for " + metric.label + "." };
      const tolerance =
        g.mode !== "target" || g.tolerance === ""
          ? undefined
          : number(g.tolerance);
      if (
        tolerance !== undefined &&
        (!Number.isFinite(tolerance) || tolerance <= 0)
      )
        return { error: "Use a positive tolerance or leave it on Auto." };
      targets.push({
        output: g.output,
        target,
        unit: metric.unit,
        ...(g.mode === "target" ? {} : { mode: g.mode }),
        ...(tolerance !== undefined ? { tolerance } : {}),
      });
    }
    const inputs: JointRequest["inputs"] = [];
    for (const { axis, unit, label } of drivers) {
      if (!axis.free) continue;
      const low = number(axis.low),
        high = number(axis.high);
      if (
        !validBounds(low, high) ||
        !validBounds(unit.toBase(low), unit.toBase(high))
      )
        return { error: "Enter an increasing range for " + label + "." };
      inputs.push({ input: axis.input, low, high, unit: unit.label });
    }
    if (!inputs.length) return { error: "Unlock an input to search." };
    return { request: { goals: targets, inputs, ...(study ? { study } : {}) } };
  }, [goals, outputs, drivers, study, space]);
  const answer = useJointWork(working, request);
  const draft = answer?.error ? undefined : request;
  const [comparisonValid, validComparison] = useState(true);
  useLayoutEffect(() => {
    setValid(!!draft && comparisonValid);
    shelf.target.current = draft;
    return () => {
      shelf.target.current = undefined;
    };
  }, [shelf.target, draft, setValid, comparisonValid]);
  function updateGoal(g: Goal, fields: Partial<Goal>) {
    editGoals(goals.map((v) => (v === g ? { ...v, ...fields } : v)));
    report("");
  }
  function updateAxis(axis: Axis, fields: Partial<Axis>) {
    editAxes([
      ...axes.filter((a) => a.input !== axis.input),
      { ...axis, ...fields },
    ]);
    report("");
  }
  function attempt(solution?: JointSolution) {
    if (!draft || !answer?.result || !solution) return;
    try {
      const points = jointPoints(working, solution);
      const replay = project(previewValues(working, points));
      if (solution.values.some((v) => replay.texts[v.input] !== v.text))
        throw Error("The trial changed. Review the input assignments again.");
      shelf.tryTarget(points, draft);
    } catch (e) {
      report((e as Error).message);
    }
  }
  const extra = outputs.filter(
    (o) => !goals.some((g) => g.output === o.output),
  );
  const restored =
    saved && saved === display.target ? display.boundary : undefined;
  const [mode, setMode] = useState<"options" | "compare" | "limits">(
    restored
      ? "limits"
      : saved && saved === display.target && display.comparisons
        ? "compare"
        : "options",
  );
  const boundaryControls = useBoundaryControls(restored);
  const [axis, setAxis] = useState(restored?.axis);
  const canTrace = !!request && request.inputs.length > 1;
  const assumptions = useMemo(
    () =>
      drivers
        .filter((d) => !d.axis.free)
        .map(({ label, axis, unit, value }) => ({
          ...axis,
          label,
          unit: unit.label,
          value,
        })),
    [drivers],
  );
  const comparing = mode === "compare" && assumptions.length > 0;
  const trace = mode === "limits" && canTrace;
  const controls = useSensitivityControls(
    assumptions,
    saved && saved === display.target ? display.comparisons : undefined,
  );
  const locked = drivers.filter((d) => !d.visible);
  const visible = drivers.filter((d) => d.visible);
  return (
    <section className="joint-target" aria-label="Joint target search">
      <JointStudy
        page={working}
        study={study}
        change={(next) => {
          selectStudy(next);
          report("");
        }}
      />
      <div className="jt-title">
        <strong>Outcomes</strong>
        {goals.some((g) => g.mode === "target") && (
          <button
            aria-pressed={tolerances}
            onClick={() => showTolerances(!tolerances)}
          >
            ± Tolerance
          </button>
        )}
        {extra.length > 0 && (
          <label className="jt-add">
            <Plus size={13} />
            Add outcome
            <select
              aria-label="Add outcome"
              value=""
              onChange={(e) => {
                const m = extra.find((o) => o.output === e.target.value);
                if (m)
                  editGoals([
                    ...goals,
                    {
                      output: m.output,
                      mode: "target",
                      target: String(m.current),
                      tolerance: "",
                    },
                  ]);
              }}
            >
              <option disabled value="">
                Choose a result
              </option>
              {extra.map((o) => (
                <option key={o.output} value={o.output}>
                  {o.label}
                  {o.unit ? " · " + o.unit : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {goals.map((g, i) => {
        const metric = outputs.find((o) => o.output === g.output);
        const label = metric?.label ?? "Unavailable";
        const best = answer?.result?.solutions[0];
        const worst =
          best && answer?.result && limiting(answer.result.goals[i], best, i);
        return (
          <div key={g.output}>
            <div className="jt-goal">
              <label title={label} htmlFor={"joint-goal-" + i}>
                <span>{label}</span>
                <small>
                  {metric && short(metric.current)} {metric?.unit}
                </small>
              </label>
              <div
                className="jt-relation"
                title={
                  g.mode === "target"
                    ? "Target within tolerance"
                    : g.mode === "atLeast"
                      ? "At least"
                      : "At most"
                }
              >
                {g.mode === "target" ? "=" : g.mode === "atLeast" ? "≥" : "≤"}
                <ChevronDown size={11} />
                <select
                  aria-label={"Goal for " + label}
                  value={g.mode}
                  onChange={(e) =>
                    updateGoal(g, { mode: e.target.value as Mode })
                  }
                >
                  <option value="target">= Target</option>
                  <option value="atLeast">≥ At least</option>
                  <option value="atMost">≤ At most</option>
                </select>
              </div>
              <input
                id={"joint-goal-" + i}
                aria-label={"Target " + label}
                type="number"
                step="any"
                value={g.target}
                onChange={(e) => updateGoal(g, { target: e.target.value })}
              />
              {tolerances && g.mode === "target" && (
                <>
                  <span>±</span>
                  <input
                    aria-label={"Tolerance for " + label}
                    type="number"
                    step="any"
                    title="Absolute tolerance in the displayed unit. Leave blank for automatic."
                    placeholder={
                      answer?.result
                        ? String(short(answer.result.goals[i].tolerance))
                        : "Auto"
                    }
                    value={g.tolerance}
                    onChange={(e) =>
                      updateGoal(g, { tolerance: e.target.value })
                    }
                  />
                </>
              )}
              <span className="jt-unit">
                {!tolerances && g.mode === "target" && g.tolerance !== ""
                  ? "± " + g.tolerance + " "
                  : ""}
                {metric?.unit}
              </span>
              {i > 0 ? (
                <button
                  aria-label={"Remove outcome " + label}
                  onClick={() => editGoals(goals.filter((v) => v !== g))}
                >
                  <X size={14} />
                </button>
              ) : (
                <span className="jt-space" />
              )}
            </div>
            {metric && Number.isFinite(number(g.target)) && (
              <GoalRail
                label={label}
                unit={metric.unit}
                current={metric.current}
                mode={g.mode}
                target={number(g.target)}
                achieved={worst?.reading.achieved ?? undefined}
                met={worst?.reading.met}
                caseName={worst?.name}
                onChange={(value) => updateGoal(g, { target: String(value) })}
              />
            )}
          </div>
        );
      })}
      <div className="jt-title">
        <strong>Inputs</strong>
        <small>
          {drivers.filter((d) => d.axis.free).length} free ·{" "}
          {drivers.filter((d) => !d.axis.free).length} locked
        </small>
        {locked.length > 0 && (
          <label className="jt-add">
            <Plus size={13} />
            Unlock
            <select
              aria-label="Unlock another input"
              value=""
              onChange={(e) => {
                const d = locked.find((v) => v.input === e.target.value);
                if (d) updateAxis(d.axis, { free: true });
              }}
            >
              <option disabled value="">
                Choose an input
              </option>
              {locked.map((d) => (
                <option key={d.input} value={d.input}>
                  {d.label} · {d.value}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {visible.map(({ input, label, value, axis, unit }) => (
        <div className="jt-axis" key={input} data-free={axis.free}>
          <div className="jt-driver">
            <button
              aria-label={(axis.free ? "Lock " : "Unlock ") + label}
              title={
                axis.free
                  ? "Lock at the current value"
                  : "Allow this input to vary"
              }
              onClick={() => {
                if (expanded === input) expand("");
                updateAxis(axis, { free: !axis.free });
              }}
            >
              {axis.free ? <LockOpen size={13} /> : <Lock size={13} />}
              <span>{label}</span>
            </button>
            <span>{value}</span>
            {axis.free ? (
              <button
                className="jt-bounds"
                aria-label={"Edit range for " + label}
                aria-expanded={expanded === input}
                onClick={() => expand(expanded === input ? "" : input)}
              >
                <SlidersHorizontal size={12} />
                {axis.low && axis.high
                  ? short(Number(axis.low)) + " – " + short(Number(axis.high))
                  : "Range"}
              </button>
            ) : (
              <small>Locked</small>
            )}
          </div>
          {axis.free && expanded === input && (
            <div className="jt-range">
              <label>
                Min
                <input
                  aria-label={label + " minimum"}
                  type="number"
                  step="any"
                  value={axis.low}
                  onChange={(e) => updateAxis(axis, { low: e.target.value })}
                />
              </label>
              <label>
                Max
                <input
                  aria-label={label + " maximum"}
                  type="number"
                  step="any"
                  value={axis.high}
                  onChange={(e) => updateAxis(axis, { high: e.target.value })}
                />
              </label>
              <span>{unit.label}</span>
            </div>
          )}
        </div>
      ))}
      {(error || answer?.error || issue) && (
        <p role="alert">{error || answer?.error || issue}</p>
      )}
      {request && !answer && <p role="status">Finding options…</p>}
      {request && (canTrace || assumptions.length > 0) && (
        <div
          className="jt-mode jt-results-mode"
          role="group"
          aria-label="Search results"
        >
          <button
            aria-pressed={!trace && !comparing}
            onClick={() => setMode("options")}
          >
            Options
          </button>
          {!!assumptions.length && (
            <button aria-pressed={comparing} onClick={() => setMode("compare")}>
              Compare assumptions
            </button>
          )}
          {canTrace && (
            <button aria-pressed={trace} onClick={() => setMode("limits")}>
              Limits
            </button>
          )}
        </div>
      )}
      {draft && trace && answer?.result ? (
        <BoundaryView
          context={context}
          request={draft}
          baseline={answer.result}
          necessary={answer.necessary}
          axis={axis}
          setAxis={setAxis}
          controls={boundaryControls}
          onTry={attempt}
          setValid={validComparison}
        />
      ) : draft && comparing ? (
        <Sensitivity
          context={context}
          request={draft}
          result={answer?.result}
          assumptions={assumptions}
          controls={controls}
          setValid={validComparison}
          onTry={(row) => attempt(row.solution)}
          onUnlock={({ axes: added }, showLimits) => {
            editAxes([
              ...axes.filter((a) => !added.some((b) => b.input === a.input)),
              ...added.map(({ input, low, high }) => ({
                input,
                low: String(low),
                high: String(high),
                free: true,
              })),
            ]);
            report("");
            if (showLimits) setAxis(added[0].input);
            setMode(showLimits ? "limits" : "options");
          }}
        />
      ) : (
        answer?.result && (
          <>
            {draft &&
              goals.length > 1 &&
              !answer.result.solutions[0]?.matched && (
                <Tradeoffs
                  context={context}
                  request={draft}
                  baseline={answer.result}
                  onTry={attempt}
                />
              )}
            {answer.necessary && (
              <LimitExplanation
                page={working}
                necessary={answer.necessary}
                result={answer.result}
                trace={
                  canTrace
                    ? (id) => {
                        setAxis(id);
                        setMode("limits");
                      }
                    : undefined
                }
              />
            )}
            <JointResults
              result={answer.result}
              context={context}
              onTry={(i) => attempt(answer.result?.solutions[i])}
            />
            <JointShortfall
              page={working}
              result={answer.result}
              unlock={(id) => {
                const d = drivers.find((d) => d.input === id);
                if (d) updateAxis(d.axis, { free: true });
              }}
            />
          </>
        )
      )}
    </section>
  );
}
