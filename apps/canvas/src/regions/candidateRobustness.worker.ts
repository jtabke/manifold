import "./liveModelWorker.ts";
import {
  discoverAssumptions,
  type AssumptionRequest,
  robustSearch,
  type RobustSearchRequest,
} from "./robustSearch.ts";
import {
  candidateRobustness,
  type RobustnessRequest,
} from "./candidateRobustness.ts";
import type { Page, Context } from "./document.ts";

export type RobustnessJob = {
  page: Page;
  ids: string[];
  request: RobustnessRequest | RobustSearchRequest | AssumptionRequest;
  trial?: Context;
};
export type RobustnessReply =
  | { result: ReturnType<typeof candidateRobustness> }
  | { optimization: ReturnType<typeof robustSearch> }
  | { discovery: ReturnType<typeof discoverAssumptions> }
  | { error: string };

self.onmessage = ({
  data: { page, ids, request, trial },
}: MessageEvent<RobustnessJob>) => {
  try {
    const working = trial
      ? { ...page, active: trial.id, contexts: [trial] }
      : undefined;
    if ("expansion" in request) {
      self.postMessage({
        discovery: discoverAssumptions(page, request, working),
      } satisfies RobustnessReply);
      return;
    }
    if ("from" in request) {
      self.postMessage({
        optimization: robustSearch(page, request, working),
      } satisfies RobustnessReply);
      return;
    }
    self.postMessage({
      result: candidateRobustness(page, ids, request, working),
    } satisfies RobustnessReply);
  } catch (error) {
    self.postMessage({
      error: (error as Error).message,
    } satisfies RobustnessReply);
  }
};
