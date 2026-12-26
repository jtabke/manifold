import { useEffect, useRef, useState } from "react";
import { Scale } from "lucide-react";
import {
  analyzeDecisionFlip,
  type DecisionFlipOptions,
  type DecisionFlipResult,
} from "../decisionFlip";
import type { Page } from "../document";
import { needsWorker, runSolveJob } from "./jointSolveWork";

/** On request, shows the smallest error in each assumption that reverses the
 * verdict on the design the solver is showing. */
export function DecisionFlipSection({
  page,
  options,
}: {
  page: Page;
  options: DecisionFlipOptions;
}) {
  const [result, setResult] = useState<{
    data?: DecisionFlipResult;
    error?: string;
    busy?: true;
  }>();
  const jobRef = useRef<{ id: number; controller: AbortController } | null>(
    null,
  );
  const nextId = useRef(0);
  const key = JSON.stringify(options);
  // A verdict belongs to one model and one design.
  useEffect(() => {
    jobRef.current?.controller.abort();
    jobRef.current = null;
    setResult(undefined);
    return () => {
      jobRef.current?.controller.abort();
      jobRef.current = null;
    };
  }, [page, key]);

  const run = () => {
    jobRef.current?.controller.abort();
    const id = ++nextId.current;
    if (needsWorker(page)) {
      const controller = new AbortController();
      jobRef.current = { id, controller };
      setResult({ busy: true });
      runSolveJob<DecisionFlipResult>(
        { page, flip: options },
        controller.signal,
      ).then(
        (data) => {
          if (jobRef.current?.id === id && !controller.signal.aborted) {
            jobRef.current = null;
            setResult({ data });
          }
        },
        (e) => {
          if (jobRef.current?.id === id && !controller.signal.aborted) {
            jobRef.current = null;
            setResult({ error: (e as Error).message });
          }
        },
      );
      return;
    }
    jobRef.current = null;
    try {
      setResult({ data: analyzeDecisionFlip(page, options) });
    } catch (e) {
      setResult({ error: (e as Error).message });
    }
  };
  const data = result?.data;
  return (
    <section className="js-section" data-decision-flip="">
      <div className="js-sec-head">
        <span>What would change this?</span>
        <div className="js-sec-acts">
          <button
            type="button"
            className="cl-try-btn"
            data-decision-flip-run=""
            onClick={run}
            disabled={result?.busy}
          >
            <Scale size={12} />{" "}
            {result?.busy
              ? "Testing…"
              : data
                ? "Test again"
                : "Test assumptions"}
          </button>
        </div>
      </div>
      <div aria-live="polite">
        {!result && (
          <small className="ei-hint-muted">
            Finds how wrong each input or equation can be before the result
            changes.
          </small>
        )}
        {result?.error && <div className="cl-empty">{result.error}</div>}
        {data && <FlipAssumptions data={data} />}
      </div>
    </section>
  );
}

/** The closest flips first, one assumption at a time. */
export function FlipAssumptions({ data }: { data: DecisionFlipResult }) {
  return (
    <>
      {data.assumptions.length === 0 && (
        <small className="ei-hint-muted">{data.summary}</small>
      )}
      {data.assumptions.length > 0 && (
        <div className="js-var-list">
          {data.assumptions.slice(0, 5).map((a) => {
            const flip =
              a.up &&
              (!a.down || Math.abs(a.up.delta) <= Math.abs(a.down.delta))
                ? a.up
                : a.down!;
            return (
              <div key={a.id} className="js-var-row" title={a.summary}>
                <strong>
                  {a.name}
                  {a.kind === "model" ? " (modelled)" : ""}
                </strong>
                <span className="js-var-vals">
                  {flip.assumedText} → <b>{flip.valueText}</b>{" "}
                  {flip.changePct !== null && (
                    <em>
                      {flip.changePct > 0 ? "+" : ""}
                      {flip.changePct.toFixed(1)}%
                    </em>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {data.assumptions.length > 0 && (
        <small className="ei-hint-muted">
          One assumption at a time
          {data.untested.length > 0
            ? ` · ${data.untested.length} not tested`
            : ""}
          . Check the first one against a source.
        </small>
      )}
    </>
  );
}
