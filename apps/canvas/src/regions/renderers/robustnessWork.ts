import { withLiveModels } from "../liveModelClient";
import { studyContext } from "../studySpace";
import { useEffect, useState } from "react";
import { studyWorkerPage } from "./studyWorkerPage";
import type { Page } from "../document";
import type {
  RobustnessJob,
  RobustnessReply,
} from "../candidateRobustness.worker";

export type RobustnessDraft = {
  plot: string;
  output?: string;
  mode: "checks" | "atLeast" | "atMost";
  target: string;
  samples: string;
  seed: string;
  corners?: boolean;
  targetUnit?: string;
  ranges: { input: string; unit: string; low: string; high: string }[];
};

// Keep the paired comparison off the interaction thread. A live trial differs
// only in its active assignments. Omit data tables and other saved studies.
function job(
  page: Page,
  ids: string[],
  request: RobustnessJob["request"],
  trial?: Page,
): RobustnessJob {
  return {
    ids,
    request,
    trial: trial?.contexts.find((c) => c.id === trial.active),
    page: {
      ...studyWorkerPage(page, ids),
      ...studyContext(page, request.plot),
    },
  };
}

export function useRobustnessWork(
  page: Page,
  ids: string[],
  request?: RobustnessJob["request"],
  trial?: Page,
) {
  const [state, set] = useState<{
    page: Page;
    ids: string[];
    trial?: Page;
    request: RobustnessJob["request"];
    reply: RobustnessReply;
  }>();
  useEffect(() => {
    if (!request) return;
    let worker: Worker | undefined;
    let active = true;
    const ready = (reply: RobustnessReply) => {
      if (!active) return;
      worker?.terminate();
      set({ page, ids, request, trial, reply });
    };
    const timer = window.setTimeout(() => {
      try {
        worker = withLiveModels(
          new Worker(
            new URL("../candidateRobustness.worker.ts", import.meta.url),
            { type: "module" },
          ),
        );
        worker.onmessage = ({ data }) => ready(data);
        worker.onerror = worker.onmessageerror = () =>
          ready({
            error:
              "Could not complete the comparison. Review the study inputs.",
          });
        worker.postMessage(job(page, ids, request, trial));
      } catch (e) {
        ready({ error: (e as Error).message });
      }
    }, 140);
    return () => {
      active = false;
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [page, ids, request, trial]);
  return state?.page === page &&
    state.ids === ids &&
    state.request === request &&
    state.trial === trial
    ? state.reply
    : undefined;
}
