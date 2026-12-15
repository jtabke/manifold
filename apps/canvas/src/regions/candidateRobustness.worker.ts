import {
  candidateRobustness,
  type RobustnessRequest,
} from "./candidateRobustness.ts";
import type { Page, Context } from "./document.ts";

export type RobustnessJob = {
  page: Page;
  ids: string[];
  request: RobustnessRequest;
  trial?: Context;
};
export type RobustnessReply =
  | { result: ReturnType<typeof candidateRobustness> }
  | { error: string };

self.onmessage = ({
  data: { page, ids, request, trial },
}: MessageEvent<RobustnessJob>) => {
  try {
    const working = trial
      ? { ...page, active: trial.id, contexts: [trial] }
      : undefined;
    self.postMessage({
      result: candidateRobustness(page, ids, request, working),
    } satisfies RobustnessReply);
  } catch (error) {
    self.postMessage({
      error: (error as Error).message,
    } satisfies RobustnessReply);
  }
};
