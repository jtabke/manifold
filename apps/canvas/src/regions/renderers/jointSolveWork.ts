import { useEffect, useMemo, useState } from "react";
import type { DecisionFlipOptions, DecisionFlipResult } from "../decisionFlip";
import type { Page } from "../document";
import {
  critiqueJointSolve,
  solveJointSystem,
  type JointSolveRequest,
  type JointSolveResult,
} from "../jointSolver";
import type { SolveJob } from "../jointSolve.worker";
import { withLiveModels } from "../liveModelClient";
import type { ModelCritiqueReport } from "../modelCritique";
import { project } from "../worksheetProjection";

type Solved = { data: JointSolveResult; critique: ModelCritiqueReport };
export type JointSolveState = {
  data: JointSolveResult | null;
  critique: ModelCritiqueReport | null;
  error: string;
  busy?: true;
};

/** Pages that call a Python function are solved off the page's own thread. */
export const needsWorker = (page: Page) => !!project(page).live;

export function runSolveJob<T>(
  job: SolveJob,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = withLiveModels(
      new Worker(new URL("../jointSolve.worker.ts", import.meta.url), {
        type: "module",
      }),
    );
    const finish = (done: () => void) => {
      worker.terminate();
      done();
    };
    signal?.addEventListener("abort", () =>
      finish(() => reject(new DOMException("Stopped", "AbortError"))),
    );
    worker.onmessage = ({ data }) =>
      finish(() =>
        data.error ? reject(Error(data.error)) : resolve(data.value as T),
      );
    worker.onerror = () =>
      finish(() => reject(Error("The solver could not finish.")));
    worker.postMessage(job);
  });
}

/** The solution for a page, at once or, with Python functions, when it is ready. */
export function useJointSolve(
  page: Page,
  request: JointSolveRequest | null,
): JointSolveState {
  const key = JSON.stringify(request);
  const direct = useMemo((): JointSolveState | undefined => {
    if (!request) return { data: null, critique: null, error: "" };
    if (needsWorker(page)) return undefined;
    try {
      const data = solveJointSystem(page, request);
      return {
        data,
        critique: critiqueJointSolve(page, request, data),
        error: "",
      };
    } catch (e) {
      return { data: null, critique: null, error: (e as Error).message };
    }
  }, [page, key]);
  const [later, setLater] = useState<{
    page: Page;
    key: string;
    state: JointSolveState;
  }>();
  useEffect(() => {
    if (direct || !request) return;
    const controller = new AbortController();
    const settle = (state: JointSolveState) => {
      if (!controller.signal.aborted) setLater({ page, key, state });
    };
    runSolveJob<Solved>({ page, solve: request }, controller.signal).then(
      (solved) => settle({ ...solved, error: "" }),
      (e) => settle({ data: null, critique: null, error: e.message }),
    );
    return () => controller.abort();
  }, [page, key, direct]);
  if (direct) return direct;
  return later?.page === page && later.key === key
    ? later.state
    : { data: null, critique: null, error: "", busy: true };
}

export function runFlip(
  page: Page,
  flip: DecisionFlipOptions,
): Promise<DecisionFlipResult> {
  return runSolveJob({ page, flip });
}
