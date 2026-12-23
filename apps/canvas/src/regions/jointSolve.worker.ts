import "./liveModelWorker.ts";
import {
  analyzeDecisionFlip,
  type DecisionFlipOptions,
} from "./decisionFlip.ts";
import type { Page } from "./document.ts";
import {
  critiqueJointSolve,
  solveJointSystem,
  type JointSolveRequest,
} from "./jointSolver.ts";

export type SolveJob =
  | { page: Page; solve: JointSolveRequest }
  | { page: Page; flip: DecisionFlipOptions };

self.onmessage = ({ data }: MessageEvent<SolveJob>) => {
  try {
    if ("flip" in data)
      self.postMessage({ value: analyzeDecisionFlip(data.page, data.flip) });
    else {
      const result = solveJointSystem(data.page, data.solve);
      self.postMessage({
        value: {
          data: result,
          critique: critiqueJointSolve(data.page, data.solve, result),
        },
      });
    }
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
