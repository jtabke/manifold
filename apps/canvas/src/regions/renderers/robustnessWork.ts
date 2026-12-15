import { useEffect, useState } from "react";
import { project } from "../worksheetProjection";
import type { Page } from "../document";
import type { RobustnessRequest } from "../candidateRobustness";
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
  request: RobustnessRequest,
  trial?: Page,
): RobustnessJob {
  const keep = new Set(ids);
  const { texts } = project(page);
  return {
    ids,
    request,
    trial: trial?.contexts.find((c) => c.id === trial.active),
    page: {
      active: page.active,
      contexts: page.contexts.filter((c) => keep.has(c.id)),
      links: page.links,
      layout: {},
      origin: page.origin,
      plots: page.plots
        .filter((p) => p.id === request.plot)
        .map((p) => ({ ...p, study: { space: p.study?.space } })),
      regions: page.regions
        .filter((r) => !r.data && !r.indexedCsv && !r.external && !r.liveView)
        .map((r) => (r.indexedBinding ? { ...r, text: texts[r.id] } : r)),
      dataRelations: page.dataRelations,
    },
  };
}

export function useRobustnessWork(
  page: Page,
  ids: string[],
  request?: RobustnessRequest,
  trial?: Page,
) {
  const [state, set] = useState<{
    page: Page;
    ids: string[];
    trial?: Page;
    request: RobustnessRequest;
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
        worker = new Worker(
          new URL("../candidateRobustness.worker.ts", import.meta.url),
          { type: "module" },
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
