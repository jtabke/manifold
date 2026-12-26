import { studySpace } from "../studySpace";
import { TrialStudy } from "./CandidateStudy";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import { useMemo, useState, type ReactNode } from "react";
import {
  ChartSpline,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Bookmark,
  Plus,
  X,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import {
  previewValues,
  canVaryInput,
  type Exploration,
  type VariationRange,
} from "../exploration";
import type { HeldAxis } from "../app/useCanvasExploration";
import { explorationEffects } from "../assistantExploration";
import { ancestors } from "../worksheetProjection";
import { worksheetInputUnit } from "../worksheetInputUnit";
import type { Page, Projection } from "../document";
import { CanvasCommandMenu } from "./CanvasCommandMenu";
import { SaveCandidate } from "./CandidateShelf";
import type { TrialTargetRequest } from "../assistantExploration";
import type { JointRequest } from "../jointTarget";
import { TargetPanel } from "./TargetPanel";
import { TrialViews } from "./TrialViews";
import "../styles/focusTrial.css";

export type TrialDisplay = {
  origin?: "trace" | "plot";
  target?: TrialTargetRequest | JointRequest;
  comparisons?: JointRequest["inputs"][];
  boundary?: {
    axis: string;
    samples?: number;
    metric?: string;
    value?: number;
  };
  candidate?: string;
  referenceId?: string;
  input: string;
  output?: string;
  view?: string;
  minimized?: boolean;
};
export type FocusTrialContext = {
  shelf: ReturnType<typeof useCandidateShelf>;
  page: Page;
  working: Page;
  slicePage: Page;
  others?: HeldAxis[];
  reference?: number;
  activate: (input: string) => void;
  removeAxis: (id: string) => void;
  referenceAction: (action: "set" | "clear" | "recall") => void;
  display: TrialDisplay;
  saveCandidate: (name: string) => string;
  back?: () => void;
  update: (state: TrialDisplay) => void;
  ask: (ids: string[], question: string) => boolean;
};

// The same entry point works for a loose quantity, a selected result and
// the input ports of a folded model. Use bindings, never matching names.
export function FocusLauncher({
  page,
  p,
  id,
  exclude,
  start,
}: {
  page: Page;
  p: Projection;
  id?: string;
  exclude?: string[];
  start: (input: string, output?: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const { items, subject } = useMemo(() => {
    const plot = page.plots.find((v) => v.id === id);
    const model = page.models?.find((m) => m.id === id);
    const result = plot?.output ?? id;
    const subject = model?.name ?? (result && p.statements.get(result)?.name);
    const preferred = new Set([
      plot?.input,
      id,
      ...(model?.inputs ?? []),
      ...(result ? ancestors(p, result) : []),
    ]);
    const relevant =
      model?.outputs ??
      (result && p.kinds[result] === "equation" ? [result] : []);
    const outputs = relevant.map((output) => ({
      output,
      drivers: new Set(ancestors(p, output)),
    }));
    const items = page.regions
      .flatMap((r) => {
        const s = p.statements.get(r.id);
        if (!s || !canVaryInput(page, p, r.id)) return [];
        const q = p.solved.values.get(s.name);
        if (!q) return [];
        const linked = preferred.has(r.id);
        return [
          {
            id: r.id,
            label: s.name,
            linked,
            value: worksheetInputUnit(s, q).format(q.value),
            output: outputs.find((o) => o.drivers.has(r.id))?.output,
          },
        ];
      })
      .sort((a, b) => Number(b.linked) - Number(a.linked));
    return { items, subject };
  }, [page, p, id]);
  const available = exclude
    ? items.filter((item) => !exclude.includes(item.id))
    : items;
  if (!available.length) return null;
  const matches = available.filter((item) =>
    item.label.toLowerCase().includes(query.toLowerCase().trim()),
  );
  const choices = (
    <>
      {available.length > 6 && (
        <input
          type="search"
          className="focus-search"
          aria-label="Find an input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find an input…"
        />
      )}
      {matches.map((item, index) => (
        <div key={item.id} className="focus-input">
          {matches[index - 1]?.linked !== item.linked && (
            <span className="er-command-heading">
              {item.linked && subject ? "For " + subject : "Worksheet inputs"}
            </span>
          )}
          <button
            aria-label={(exclude ? "Add " : "Explore ") + item.label}
            onClick={() => {
              setQuery("");
              setAdding(false);
              start(item.id, item.output);
            }}
          >
            <span>{item.label}</span>
            <small>{item.value}</small>
            <ChevronRight size={13} />
          </button>
        </div>
      ))}
      {!matches.length && (
        <span className="er-command-heading">No matching inputs</span>
      )}
    </>
  );
  if (exclude)
    return (
      <div className="ft-add">
        <button aria-expanded={adding} onClick={() => setAdding(!adding)}>
          {adding ? <X size={13} /> : <Plus size={13} />} Add input
        </button>
        {adding && (
          <div
            role="group"
            aria-label="Add trial input"
            className="ft-picker"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setAdding(false);
              }
            }}
          >
            {choices}
          </div>
        )}
      </div>
    );
  return (
    <CanvasCommandMenu
      label="Explore"
      description="Try a worksheet input without changing the original"
      icon={<ChartSpline size={16} />}
      triggerClassName="focus-explore-trigger"
    >
      {choices}
    </CanvasCommandMenu>
  );
}

export function FocusTrial({
  context,
  addOutcome,
  proposal,
  accepted,
  current,
  range,
  change,
  controls,
  compare,
  disabled,
  limits,
  actions,
  error,
}: {
  context: FocusTrialContext;
  addOutcome?: ReactNode;
  proposal: Exploration;
  accepted: Projection;
  current: Projection;
  range: VariationRange;
  change: (value: number) => void;
  controls: ReactNode;
  compare: ReactNode;
  disabled: boolean;
  limits: ReactNode;
  actions: ReactNode;
  error: ReactNode;
}) {
  const {
    page,
    working,
    slicePage,
    display,
    update,
    ask,
    others,
    reference,
    activate,
    removeAxis,
    referenceAction,
  } = context;
  const { input, output, minimized } = display;
  const [canAskTarget, setCanAskTarget] = useState(false);
  const targeting = display.view === "Target";
  const source = page.contexts.find((c) => c.id === display.candidate)?.label;
  const referenceLabel = page.contexts.find(
    (c) => c.id === display.referenceId,
  )?.label;
  const scenario = page.contexts.find((c) => c.id === page.active)?.label;
  const axes = [
    { input, value: proposal.value, range, reference },
    ...(others ?? []),
  ].map((axis) => {
    const s = accepted.statements.get(axis.input)!;
    const q = accepted.solved.values.get(s.name)!;
    const unit = worksheetInputUnit(s, q);
    return {
      ...axis,
      name: s.name,
      shown: unit.format(axis.value),
      prior: unit.format(axis.reference ?? q.value),
      saved: q.value,
    };
  });
  const multi = axes.length > 1;
  const hasReference = axes.some((a) => a.reference !== undefined);
  const inputIds = axes.map((a) => a.input);
  const referencePage = useMemo(() => {
    const points = [
      ...(reference === undefined ? [] : [{ input, value: reference }]),
      ...(others ?? []).flatMap((o) =>
        o.reference === undefined
          ? []
          : [{ input: o.input, value: o.reference }],
      ),
    ];
    return points.length ? previewValues(page, points) : undefined;
  }, [page, input, reference, others]);
  const effects = useMemo(
    () =>
      explorationEffects(
        page,
        working,
        [input, ...(others ?? []).map((o) => o.input)],
        referencePage,
      ),
    [page, working, input, others, referencePage],
  );
  const checks = effects
    .filter((r) => r.kind === "constraint")
    .sort(
      (a, b) => Number(a.trial.pass === true) - Number(b.trial.pass === true),
    );
  const failures = checks.filter((r) => r.trial.pass === false);
  const unknowns = checks.filter((r) => r.trial.pass === undefined);
  const outside = axes.find((a) => {
    const value = a.reference ?? a.saved;
    return value < a.range.low || value > a.range.high;
  });
  const status = checks.length
    ? [
        checks.length +
          " affected " +
          (checks.length === 1 ? "check" : "checks"),
        failures.length ? failures.length + " failed" : "",
        unknowns.length ? unknowns.length + " unresolved" : "",
        !failures.length && !unknowns.length ? "all met" : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const askTrial = () => {
    const response = effects.find((row) => row.id === output);
    const tested = context.shelf.trade.analysis?.points.find(
      (p) => p.trial,
    )?.cases;
    const question = [
      `In ${scenario}, compare the trial ${axes.map((a) => a.name + " = " + a.shown).join(", ")} with ${axes.map((a) => (multi ? a.name + " = " : "") + a.prior).join(", ")} (${hasReference ? "reference" : "baseline"}).`,
      response
        ? `${response.label} changes from ${(response.reference ?? response.current).value} to ${response.trial.value}.`
        : "",
      status ? status + "." : "",
      tested
        ? "The trial passes " +
          tested.filter((c) => c.pass).length +
          " of " +
          tested.length +
          " study cases. Check the case results separately from the worksheet."
        : "",
      "Explain what drives the change and what to try next. Leave the worksheet unchanged.",
    ]
      .filter(Boolean)
      .join(" ");
    if (ask([...inputIds, ...(output ? [output] : [])], question))
      update({ ...display, minimized: true });
  };
  return (
    <>
      <header>
        <span className="ft-badge">Trial</span>
        <strong>
          {multi ? axes.length + " inputs" : axes[0].name}
          {minimized && !multi ? " · " + axes[0].shown : ""}
        </strong>
        {compare}
        <span className="ft-case" title={scenario}>
          {scenario}
        </span>
        {checks.length > 0 && (
          <span className="ft-status" data-fail={!!failures.length}>
            {status}
          </span>
        )}
        <button
          type="button"
          aria-label={minimized ? "Expand trial" : "Minimize trial"}
          title={minimized ? "Expand trial" : "Minimize trial"}
          onClick={() => update({ ...display, minimized: !minimized })}
        >
          <ChevronDown size={16} />
        </button>
      </header>
      <div className="ft-content" hidden={minimized}>
        {!targeting && (
          <>
            {(source || context.back) && (
              <div className="cs-origin">
                {context.back && (
                  <button onClick={context.back}>
                    <ArrowLeft size={13} /> Back to trial
                  </button>
                )}
                {source && <span title={source}>From {source}</span>}
              </div>
            )}
            <div className="ft-inputs">
              {multi && (
                <div className="ft-axes" role="group" aria-label="Trial inputs">
                  {[...axes]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((a) => (
                      <div
                        className="ft-axis"
                        key={a.input}
                        data-active={a.input === input}
                      >
                        <button
                          aria-label={"Vary " + a.name + " in trial"}
                          aria-pressed={a.input === input}
                          title={
                            "Vary " +
                            a.name +
                            " · " +
                            (a.reference === undefined
                              ? "Baseline "
                              : "Reference ") +
                            a.prior
                          }
                          onClick={() => activate(a.input)}
                        >
                          <strong>{a.name}</strong>
                          <span>
                            {a.prior !== a.shown && <>{a.prior} → </>}
                            {a.shown}
                          </span>
                        </button>
                        <button
                          aria-label={"Remove " + a.name + " from trial"}
                          title={"Restore saved " + a.name}
                          onClick={() => removeAxis(a.input)}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                </div>
              )}
              <div className="cs-actions">
                <FocusLauncher
                  page={page}
                  p={accepted}
                  id={output}
                  exclude={inputIds}
                  start={activate}
                />
                <SaveCandidate
                  page={page}
                  save={context.saveCandidate}
                  disabled={disabled}
                />
              </div>
            </div>
            <div className="ft-controls">
              {controls}
              <details className="ft-range">
                <summary>
                  <SlidersHorizontal size={13} /> Range
                </summary>
                {limits}
              </details>
            </div>
            {referenceLabel && (
              <div className="cs-reference">Reference · {referenceLabel}</div>
            )}
            <div className="ft-reference">
              <button
                title="Compare the next value with this point"
                onClick={() => referenceAction("set")}
              >
                <Bookmark size={13} />
                Set reference
              </button>
              <button
                disabled={!!outside}
                title={
                  outside
                    ? "Expand the range for " + outside.name + " to recall."
                    : "Return to this point"
                }
                onClick={() => referenceAction("recall")}
              >
                <RotateCcw size={13} /> {hasReference ? "Recall" : "Baseline"}{" "}
                {multi ? "design" : axes[0].prior}
              </button>
              {hasReference && (
                <button onClick={() => referenceAction("clear")}>Clear</button>
              )}
            </div>
          </>
        )}
        <TrialViews
          addOutcome={addOutcome}
          working={working}
          renderTarget={(id) => (
            <TargetPanel
              setValid={setCanAskTarget}
              key={id}
              output={id}
              context={context}
              range={range}
            />
          )}
          inputIds={inputIds}
          referencePage={referencePage}
          slicePage={slicePage}
          view={display.view}
          onView={(view) => update({ ...display, view, target: undefined })}
          page={page}
          accepted={accepted}
          current={current}
          proposal={proposal}
          range={range}
          output={output}
          reference={reference}
          onOutput={(id) =>
            update({ ...display, output: id, target: undefined })
          }
          change={change}
        />
        {!targeting && (
          <>
            <TrialStudy shelf={context.shelf} />
            {effects.length > 0 && (
              <details className="ft-effects">
                <summary>
                  <span data-fail={!!failures.length}>
                    {context.shelf.trade.analysis?.cases && "Worksheet · "}
                    {status || "Downstream values"}
                  </span>
                  <small>{effects.length} affected</small>
                </summary>
                {[
                  ...checks,
                  ...effects.filter((r) => r.kind !== "constraint"),
                ].map((row) => {
                  const prior = row.reference ?? row.current;
                  return (
                    <div
                      key={row.id}
                      data-effect-id={row.id}
                      data-fail={row.trial.pass === false || !!row.trial.error}
                    >
                      {row.kind === "constraint" ? (
                        <button
                          className="cs-inspect"
                          aria-label={"Investigate trial check " + row.label}
                          onClick={() =>
                            context.shelf.investigate(
                              undefined,
                              row.id,
                              "trial",
                            )
                          }
                        >
                          {row.label}
                        </button>
                      ) : (
                        <span>{row.label}</span>
                      )}
                      <span>
                        {prior.error || prior.margin || prior.value} →{" "}
                        {row.trial.error || row.trial.margin || row.trial.value}
                      </span>
                    </div>
                  );
                })}
              </details>
            )}
            {failures.length > 0 && (
              <div className="ft-fail" role="status">
                {failures.slice(0, 2).map((row) => (
                  <div key={row.id}>
                    {row.label} · {row.trial.margin || "Not met"}
                  </div>
                ))}
              </div>
            )}
            {error}
          </>
        )}
      </div>
      <div hidden={minimized} className="ft-actions">
        {targeting ? (
          <>
            <button
              onClick={() => {
                const draft = context.shelf.target.current;
                if (!draft) return;
                if ("goals" in draft) {
                  const objectives = draft.goals.map(
                    ({ output, target, unit, tolerance, mode }) => {
                      const label =
                        page.regions.find((r) => r.id === output)?.label ||
                        accepted.statements.get(output)?.name ||
                        accepted.texts[output];
                      return (
                        label +
                        (mode === "atLeast"
                          ? " ≥ "
                          : mode === "atMost"
                            ? " ≤ "
                            : " = ") +
                        target +
                        (tolerance === undefined ? "" : " ± " + tolerance) +
                        (unit ? " " + unit : "")
                      );
                    },
                  );
                  const free = draft.inputs
                    .map(({ input }) => accepted.statements.get(input)?.name)
                    .join(", ");
                  const space = studySpace(page, draft.study?.plot);
                  const conditions =
                    space && draft.study
                      ? " Require the goals and saved study checks in every selected case (" +
                        draft.study.cases
                          .map((i) =>
                            i === 0 ? "Nominal" : space.cases[i - 1].name,
                          )
                          .join(", ") +
                        "). If any fail, trace the shortfall to editable inputs and distinguish fixed case overrides."
                      : "";
                  const sensitivity = context.shelf.sensitivity.current;
                  const boundary = context.shelf.boundary.current;
                  const axis = boundary?.request.axis;
                  const axisName =
                    axis &&
                    (page.regions.find((r) => r.id === axis)?.label ||
                      accepted.statements.get(axis)?.name ||
                      axis);
                  const unit = draft.inputs.find((a) => a.input === axis)?.unit;

                  context.shelf.ask(
                    draft.goals.map((g) => g.output),
                    "Compare ways to reach " +
                      objectives.join(" and ") +
                      " together in the live trial." +
                      conditions +
                      (boundary
                        ? " Trace the limits for " +
                          axisName +
                          (boundary.point
                            ? " near " +
                              boundary.point.value +
                              (unit ? " " + unit : "")
                            : "") +
                          ". Explain which equations and cases restrict the inputs. Distinguish necessary bounds from sampled matches and inconclusive misses. Show what changes in the other inputs."
                        : sensitivity
                          ? " Start with " +
                            free +
                            ". Compare the selected assumptions using the live sensitivity groups. Separate changes with the design held fixed from changes after retuning it. Report the proposed values, limiting cases and assumptions to validate."
                          : context.shelf.findingTradeoffs.current
                            ? " Inspect the live jointTarget with tradeoffs enabled. Compare relaxing one goal at a time, keeping the other goals and selected case requirements intact. Describe the new limits, proposed inputs and remaining worksheet check failures."
                            : " Vary only " +
                              free +
                              " within the displayed ranges. Identify missed targets, worksheet margins and study failures.") +
                      " Leave the worksheet unchanged.",
                  );
                  return;
                }
                const result =
                  accepted.statements.get(draft.output)?.name ??
                  accepted.texts[draft.output];
                context.shelf.ask(
                  [draft.output],
                  "Compare ways to reach " +
                    result +
                    " = " +
                    [draft.target, draft.unit]
                      .filter((v) => v !== "")
                      .join(" ") +
                    " from the live trial. Change one input at a time within the displayed ranges. Explain the check margins and any study failures. Leave the worksheet unchanged.",
                );
              }}
              disabled={!canAskTarget}
              aria-label="Ask about output target"
            >
              <Sparkles size={14} />
              Ask
            </button>
            <button
              className="tt-return"
              onClick={() =>
                update({ ...display, view: "Plot", target: undefined })
              }
            >
              Return to trial
            </button>
          </>
        ) : (
          <>
            <button
              onClick={askTrial}
              title="Draft a question about this trial"
              aria-label="Ask about trial"
            >
              <Sparkles size={14} /> Ask
            </button>
            {actions}
          </>
        )}
      </div>
    </>
  );
}
