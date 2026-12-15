import { useMemo, useState, useEffect, useLayoutEffect } from "react";
import type { JointRequest, JointResult } from "../jointTarget";
import type { SensitivityRow } from "../jointSensitivity";
import { validBounds } from "../plotView";
import { jointWork, jointWorker } from "./jointWork";
import type { FocusTrialContext } from "./FocusTrial";
import { SensitivityResults } from "./SensitivityResults";
import "../styles/sensitivity.css";

type Choice = {
  input: string;
  low: string;
  high: string;
  unit: string;
  value: string;
  label: string;
};
type Edit = { enabled?: boolean; low?: string; high?: string };
type Props = {
  context: FocusTrialContext;
  request: JointRequest;
  result?: JointResult;
  assumptions: Choice[];
  controls: ReturnType<typeof useSensitivityControls>;
  onUnlock: (row: SensitivityRow) => void;
  onTry: (row: SensitivityRow) => void;
  setValid: (ok: boolean) => void;
};
type Comparison = JointRequest & { groups: JointRequest["inputs"][] };
type Response = {
  draft: Comparison;
  baseline: JointResult;
  rows?: SensitivityRow[];
  error?: string;
  progress?: number;
};

function useComparison(
  page: FocusTrialContext["working"],
  draft?: Comparison,
  baseline?: JointResult,
) {
  const [answer, setAnswer] = useState<Response>();
  useEffect(() => {
    if (!draft || !baseline) return;
    let worker: Worker | undefined;
    let active = true;
    const receive = (data: Pick<Response, "error" | "progress" | "rows">) => {
      if (!active) return;
      if (data.progress === undefined) worker?.terminate();
      setAnswer({ draft, baseline, ...data });
    };
    const timer = window.setTimeout(() => {
      try {
        const { groups, ...request } = draft;
        const work = jointWork(page, request);
        work.comparison = { groups, baseline };
        worker = jointWorker();
        worker.onmessage = ({ data }) => receive(data);
        worker.onmessageerror = worker.onerror = () =>
          receive({
            error:
              "Could not finish comparing assumptions. Review the ranges and try again.",
          });
        worker.postMessage(work);
      } catch (e) {
        receive({ error: (e as Error).message });
      }
    }, 140);
    return () => {
      active = false;
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [page, draft, baseline]);
  return answer && answer.draft === draft && answer.baseline === baseline
    ? answer
    : undefined;
}

export function useSensitivityControls(
  assumptions: Choice[],
  saved?: JointRequest["inputs"][],
) {
  const [edits, edit] = useState<Record<string, Edit>>(() => {
    if (!saved) return {};
    const byId = new Map(saved.flat().map((a) => [a.input, a]));
    return Object.fromEntries(
      assumptions.map((a) => {
        const prev = byId.get(a.input);
        return [
          a.input,
          prev
            ? { low: String(prev.low), high: String(prev.high) }
            : { enabled: false },
        ];
      }),
    );
  });
  const [combine, together] = useState(
    () => saved?.some((g) => g.length > 1) ?? false,
  );
  return { edits, edit, combine, together };
}

export function Sensitivity({
  context: { working, shelf },
  result,
  request,
  assumptions,
  controls,
  setValid,
  onTry,
  onUnlock,
}: Props) {
  const { edits, edit, combine, together } = controls;
  function update(c: Choice, patch: Edit) {
    edit({ ...edits, [c.input]: { ...edits[c.input], ...patch } });
  }
  const { draft, error, choices, count } = useMemo(() => {
    const choices = assumptions.map((c) => ({
      enabled: true,
      ...c,
      ...edits[c.input],
    }));
    const selected = choices.filter((c) => c.enabled);
    const count = selected.length;
    const invalid = selected.find(
      (c) =>
        !c.low.trim() ||
        !c.high.trim() ||
        !validBounds(Number(c.low), Number(c.high)),
    );
    const error = invalid
      ? "Enter an increasing range for " + invalid.label + "."
      : !count
        ? "Select at least one assumption."
        : undefined;
    const axes = selected.map(({ input, unit, low, high }) => ({
      input,
      unit,
      low: Number(low),
      high: Number(high),
    }));
    const groups = axes.map((a) => [a]);
    if (combine && count > 1) groups.push(axes);
    return {
      choices,
      count,
      error,
      draft: error ? undefined : { ...request, groups },
    };
  }, [edits, assumptions, combine, request]);
  const answer = useComparison(working, draft, result);
  const ready = answer?.error ? undefined : draft;
  useLayoutEffect(() => {
    setValid(!!ready);
    shelf.sensitivity.current = ready;
    return () => {
      shelf.sensitivity.current = undefined;
      setValid(true);
    };
  }, [shelf.sensitivity, ready, setValid]);
  return (
    <section className="sp-compare" aria-label="Assumption comparison">
      <details className="sp-setup">
        <summary>
          Assumptions and ranges · {count} of {choices.length}
          {combine && count > 1 ? " + combined" : ""}
        </summary>
        <p>
          Each search adds one assumption and retunes the free inputs. Check the
          suggested ranges against your design.
        </p>
        <div className="sp-tools">
          <button
            onClick={() =>
              edit(
                Object.fromEntries(
                  choices.map((c) => [
                    c.input,
                    { ...edits[c.input], enabled: true },
                  ]),
                ),
              )
            }
          >
            Select all
          </button>
          <button
            onClick={() =>
              edit(
                Object.fromEntries(
                  choices.map((c) => [
                    c.input,
                    { ...edits[c.input], enabled: false },
                  ]),
                ),
              )
            }
          >
            Clear selection
          </button>
        </div>
        <div className="sp-range">
          <span>Input</span>
          <span>Minimum</span>
          <span>Maximum</span>
        </div>
        {choices.map((c) => (
          <div key={c.input} className="sp-range">
            <label>
              <input
                type="checkbox"
                aria-label={"Compare " + c.label}
                checked={c.enabled}
                onChange={(e) => update(c, { enabled: e.target.checked })}
              />
              <span>
                {c.label}
                <small>{c.value}</small>
              </span>
            </label>
            <input
              type="number"
              step="any"
              aria-label={c.label + " comparison minimum"}
              value={c.low}
              disabled={!c.enabled}
              onChange={(e) => update(c, { low: e.target.value })}
            />
            <input
              type="number"
              step="any"
              aria-label={c.label + " comparison maximum"}
              value={c.high}
              disabled={!c.enabled}
              onChange={(e) => update(c, { high: e.target.value })}
            />
          </div>
        ))}
        <label className="sp-combine">
          <input
            type="checkbox"
            disabled={count < 2}
            checked={combine && count > 1}
            onChange={(e) => together(e.target.checked)}
          />
          Also try selected inputs together
        </label>
      </details>
      {(error || answer?.error) && <p role="alert">{error || answer?.error}</p>}
      {result && draft && !answer?.rows && !answer?.error && (
        <div role="status">
          Comparing assumptions · {answer?.progress ?? 0}/{draft.groups.length}
        </div>
      )}
      {result && answer?.rows && (
        <SensitivityResults
          page={working}
          result={result}
          rows={answer.rows}
          onTry={onTry}
          onUnlock={onUnlock}
        />
      )}
    </section>
  );
}
