import { withLiveModels } from "../liveModelClient";
import { useEffect, useState } from "react";
import type { Page } from "../document";
import type { CrossoverJob, CrossoverReply } from "../crossover.worker";
import { studyContext } from "../studySpace";
import { studyWorkerPage } from "./studyWorkerPage";

// Reuse complete series only for exactly the same immutable worksheet (and
// live assignments when included). A superseded worker cannot publish results.
type Results = Map<string, CrossoverReply>;
const cache = new WeakMap<Page, WeakMap<Page, Results>>();
export function useCrossovers(
  page: Page,
  requests: CrossoverJob["requests"],
  trial?: Page,
) {
  const signature = JSON.stringify(requests);
  const source = requests[0]?.pair.includes("trial") ? trial : undefined;
  const [state, publish] = useState<{
    page: Page;
    source?: Page;
    signature: string;
    series: Map<string, CrossoverReply>;
  }>();
  useEffect(() => {
    if (!requests.length) return;
    const series = new Map<string, CrossoverReply>();
    let worker: Worker | undefined;
    let active = true;
    const snapshot = source ?? page;
    let versions = cache.get(page);
    if (!versions) {
      versions = new WeakMap();
      cache.set(page, versions);
    }
    let recent = versions.get(snapshot);
    if (!recent) {
      recent = new Map();
      versions.set(snapshot, recent);
    }
    const pending = requests.filter((r) => {
      const key = JSON.stringify(r),
        hit = recent.get(key);
      if (hit) series.set(key, hit);
      return !hit;
    });
    function emit() {
      if (active) publish({ page, source, signature, series: new Map(series) });
    }
    emit();
    if (!pending.length) return;
    const timer = window.setTimeout(() => {
      const fail = (error: string) => {
        if (!active) return;
        worker?.terminate();
        for (const r of pending) {
          const key = JSON.stringify(r);
          if (!series.has(key)) series.set(key, { key, error });
        }
        emit();
      };
      try {
        const { plot, pair } = pending[0];
        const ids = pair.filter((id) => id !== "trial");
        const job: CrossoverJob = {
          page: { ...studyWorkerPage(page, ids), ...studyContext(page, plot) },
          ids,
          trial: source?.contexts.find((c) => c.id === source.active),
          requests: pending,
        };
        worker = withLiveModels(
          new Worker(new URL("../crossover.worker.ts", import.meta.url), {
            type: "module",
          }),
        );
        worker.onerror = worker.onmessageerror = () =>
          fail("The comparison could not finish. Review the study inputs.");
        worker.onmessage = ({ data }: MessageEvent<CrossoverReply>) => {
          if (!active) return;
          series.set(data.key, data);
          if (!data.error) {
            recent.set(data.key, data);
            if (recent.size > 32) recent.delete(recent.keys().next().value!);
          }
          emit();
          if (series.size === requests.length) worker?.terminate();
        };
        worker.postMessage(job);
      } catch (e) {
        fail((e as Error).message);
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [page, source, signature]);
  return state?.page === page &&
    state.source === source &&
    state.signature === signature
    ? state.series
    : undefined;
}
