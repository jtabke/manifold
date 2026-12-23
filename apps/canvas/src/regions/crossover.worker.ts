import "./liveModelWorker.ts";
import {
  candidateCrossover,
  type CrossoverRequest,
  type CrossoverResult,
} from "./candidateCrossover.ts";
import {
  discoverInteractions,
  candidateInteractionMap,
} from "./candidateInteractions.ts";
import { discoverCombinations } from "./candidateCombinations.ts";
import type { InteractionRequest } from "./candidateCrossover.ts";
import type { Page, Context } from "./document.ts";

export type CrossoverJob = {
  page: Page;
  ids: string[];
  trial?: Context;
  requests: (CrossoverRequest | InteractionRequest)[];
};
export type CrossoverReply = {
  key: string;
  result?: CrossoverResult;
  map?: ReturnType<typeof candidateInteractionMap>;
  pairs?: ReturnType<typeof discoverInteractions>;
  groups?: ReturnType<typeof discoverCombinations>;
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
      const reply = !("input" in request)
        ? {
            pairs: discoverInteractions(page, ids, request, working),
            groups: discoverCombinations(page, ids, request, working),
          }
        : request.second
          ? { map: candidateInteractionMap(page, ids, request, working) }
          : { result: candidateCrossover(page, ids, request, working) };
      self.postMessage({ key, ...reply } satisfies CrossoverReply);
    } catch (e) {
      self.postMessage({
        key,
        error: (e as Error).message,
      } satisfies CrossoverReply);
    }
  }
};
