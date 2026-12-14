import { useMemo, useState, type ReactNode } from "react";
import {
  ChartSpline,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Bookmark,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import {
  previewPage,
  proposeValue,
  type Exploration,
  type VariationRange,
} from "../exploration";
import { explorationEffects } from "../assistantExploration";
import { ancestors } from "../worksheetProjection";
import { worksheetInputUnit } from "../worksheetInputUnit";
import type { Page, Projection } from "../document";
import { CanvasCommandMenu } from "./CanvasCommandMenu";
import { TrialViews } from "./TrialViews";
import "../styles/focusTrial.css";

export type TrialDisplay = {
  input: string;
  output?: string;
  reference?: number;
  minimized?: boolean;
};
export type FocusTrialContext = {
  page: Page;
  working: Page;
  display: TrialDisplay;
  update: (state: TrialDisplay) => void;
  ask: (ids: string[], question: string) => boolean;
};

// The same entry point works for a loose quantity, a selected result and
// the input ports of a folded model. Use bindings, never matching names.
export function FocusLauncher({
  page,
  p,
  id,
  start,
}: {
  page: Page;
  p: Projection;
  id?: string;
  start: (input: string, output?: string) => void;
}) {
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
        if (
          !s ||
          p.kinds[r.id] !== "quantity" ||
          p.errors.has(r.id) ||
          r.indexedBinding ||
          r.external ||
          r.source ||
          p.sources[s.name]?.length !== 1
        )
          return [];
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
  if (!items.length) return null;
  const matches = items.filter((item) =>
    item.label.toLowerCase().includes(query.toLowerCase().trim()),
  );
  return (
    <CanvasCommandMenu
      label="Explore"
      description="Try a worksheet input without changing the original"
      icon={<ChartSpline size={16} />}
      triggerClassName="focus-explore-trigger"
    >
      {items.length > 6 && (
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
            aria-label={"Explore " + item.label}
            onClick={() => {
              setQuery("");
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
    </CanvasCommandMenu>
  );
}

export function FocusTrial({
  context,
  proposal,
  accepted,
  current,
  range,
  change,
  controls,
  limits,
  actions,
  error,
}: {
  context: FocusTrialContext;
  proposal: Exploration;
  accepted: Projection;
  current: Projection;
  range: VariationRange;
  change: (value: number) => void;
  controls: ReactNode;
  limits: ReactNode;
  actions: ReactNode;
  error: ReactNode;
}) {
  const { page, working, display, update, ask } = context;
  const { input, output, reference, minimized } = display;
  const s = accepted.statements.get(input)!;
  const q = accepted.solved.values.get(s.name)!;
  const unit = worksheetInputUnit(s, q);
  const scenario = page.contexts.find((c) => c.id === page.active)?.label;
  const referencePage = useMemo(
    () =>
      reference === undefined
        ? undefined
        : previewPage(page, proposeValue(page, input, reference)),
    [page, input, reference],
  );
  const effects = useMemo(
    () => explorationEffects(page, working, input, referencePage),
    [page, working, input, referencePage],
  );
  const checks = effects
    .filter((r) => r.kind === "constraint")
    .sort(
      (a, b) => Number(a.trial.pass === true) - Number(b.trial.pass === true),
    );
  const failures = checks.filter((r) => r.trial.pass === false);
  const unknowns = checks.filter((r) => r.trial.pass === undefined);
  const referenceValue = reference ?? q.value;
  const outside = referenceValue < range.low || referenceValue > range.high;
  const status = checks.length
    ? [
        checks.length + " " + (checks.length === 1 ? "check" : "checks"),
        failures.length ? failures.length + " failed" : "",
        unknowns.length ? unknowns.length + " unresolved" : "",
        !failures.length && !unknowns.length ? "all met" : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const askTrial = () => {
    const response = effects.find((row) => row.id === output);
    const question = [
      `In ${scenario}, compare the trial ${s.name} = ${unit.format(proposal.value)} with ${unit.format(referenceValue)} (${reference === undefined ? "baseline" : "reference"}).`,
      response
        ? `${response.label} changes from ${(response.reference ?? response.current).value} to ${response.trial.value}.`
        : "",
      status ? status + "." : "",
      "Explain what drives the change and what to try next. Leave the worksheet unchanged.",
    ]
      .filter(Boolean)
      .join(" ");
    if (ask([input, ...(output ? [output] : [])], question))
      update({ ...display, minimized: true });
  };
  return (
    <>
      <header>
        <span className="ft-badge">Trial</span>
        <strong>
          {s.name}
          {minimized ? " · " + unit.format(proposal.value) : ""}
        </strong>
        <span className="ft-case" title={scenario}>
          {scenario}
        </span>
        {minimized && checks.length > 0 && (
          <span data-fail={!!failures.length}>{status}</span>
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
        <div className="ft-controls">
          {controls}
          <details className="ft-range">
            <summary>
              <SlidersHorizontal size={13} /> Range
            </summary>
            {limits}
          </details>
        </div>
        <div className="ft-reference">
          <button
            title="Compare the next value with this point"
            onClick={() => update({ ...display, reference: proposal.value })}
          >
            <Bookmark size={13} />
            Set reference
          </button>
          <button
            disabled={outside}
            title={
              outside
                ? "Outside the current range. Expand the range to recall."
                : "Return to this point"
            }
            onClick={() => change(referenceValue)}
          >
            <RotateCcw size={13} />{" "}
            {reference === undefined ? "Baseline" : "Recall"}{" "}
            {unit.format(referenceValue)}
          </button>
          {reference !== undefined && (
            <button
              onClick={() => update({ ...display, reference: undefined })}
            >
              Clear
            </button>
          )}
        </div>
        <TrialViews
          page={page}
          accepted={accepted}
          current={current}
          proposal={proposal}
          range={range}
          output={output}
          reference={reference}
          onOutput={(id) => update({ ...display, output: id })}
          change={change}
        />
        {effects.length > 0 && (
          <details className="ft-effects">
            <summary>
              <span data-fail={!!failures.length}>
                {status || "Downstream values"}
              </span>
              <small>{effects.length} affected</small>
            </summary>
            {[...checks, ...effects.filter((r) => r.kind !== "constraint")].map(
              (row) => {
                const prior = row.reference ?? row.current;
                return (
                  <div
                    key={row.id}
                    data-effect-id={row.id}
                    data-fail={row.trial.pass === false || !!row.trial.error}
                  >
                    <span>{row.label}</span>
                    <span>
                      {prior.error || prior.margin || prior.value} →{" "}
                      {row.trial.error || row.trial.margin || row.trial.value}
                    </span>
                  </div>
                );
              },
            )}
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
      </div>
      <div hidden={minimized} className="ft-actions">
        <button
          onClick={askTrial}
          title="Draft a question about this trial"
          aria-label="Ask about trial"
        >
          <Sparkles size={14} /> Ask
        </button>
        {actions}
      </div>
    </>
  );
}
