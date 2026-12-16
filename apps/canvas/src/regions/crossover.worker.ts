import {
  candidateCrossover,
  type CrossoverRequest,
  type CrossoverResult,
} from "./candidateCrossover.ts";
import type { Page, Context } from "./document.ts";

export type CrossoverJob = {
  page: Page;
  ids: string[];
  trial?: Context;
  requests: CrossoverRequest[];
};
export type CrossoverReply = {
  key: string;
  result?: CrossoverResult;
  error?: string;
};
self.onmessage = ({
  data: { page, ids, trial, requests },
}: MessageEvent<CrossoverJob>) => {
  const working = trial
    ? { ...page, active: trial.id, contexts: [trial] }
    : undefined;
  for (const request of requests) {
    const key = JSON.stringify(request);
    try {
      const result = candidateCrossover(page, ids, request, working);
      self.postMessage({ key, result } satisfies CrossoverReply);
    } catch (e) {
      self.postMessage({
        key,
        error: (e as Error).message,
      } satisfies CrossoverReply);
    }
  }
};
