import { withLiveModels } from "../liveModelClient";
import { useEffect, useState, useRef } from "react";
import type { Cell, LiveJob, LiveReply } from "../liveDesign.worker";
type Reading = Extract<LiveReply, { result: unknown }>;
type Progress = {
  job: LiveJob;
  cells: (Cell | undefined)[];
  reading?: Reading;
  error?: string;
};
// Keep the probe warm and coalesce edits during a solve. A single pending
// request replaces all intermediate pointer positions. Never publish a
// previous result against the new inputs, including during study switches.
export function useLiveProbe(job: LiveJob | undefined) {
  const [state, set] = useState<Progress>();
  const queue = useRef<((job: LiveJob) => void) | undefined>(undefined);
  const page = job?.page,
    problem = job?.problem,
    stress = job?.request.stress;
  useEffect(() => {
    if (!page || !problem) return;
    let active = true,
      started = false;
    let busy: LiveJob | undefined,
      latest: LiveJob | undefined,
      worker: Worker | undefined;
    function dispatch(next: LiveJob) {
      if (busy) {
        latest = next;
        return;
      }
      busy = next;
      try {
        if (!worker) {
          worker = withLiveModels(
            new Worker(new URL("../liveDesign.worker.ts", import.meta.url), {
              type: "module",
            }),
          );
          worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
            if (!active || !busy) return;
            if (!latest && !("cells" in data))
              set({
                job: busy,
                cells: [],
                ...("result" in data ? { reading: data } : data),
              });
            busy = undefined;
            if (latest) {
              const pending = latest;
              latest = undefined;
              dispatch(pending);
            }
          };
          worker.onerror = worker.onmessageerror = () =>
            fail("Live evaluation failed. Change the design to retry.");
        }
        worker.postMessage(
          started ? { request: next.request, pin: next.pin } : next,
        );
        started = true;
      } catch (e) {
        fail((e as Error).message);
      }
    }
    function fail(error: string) {
      if (active && busy) set({ job: latest ?? busy, cells: [], error });
      worker?.terminate();
      worker = undefined;
      started = false;
      busy = latest = undefined;
    }
    queue.current = dispatch;
    return () => {
      active = false;
      worker?.terminate();
      queue.current = undefined;
    };
  }, [page, problem, stress]);
  useEffect(() => {
    if (job) queue.current?.(job);
  }, [job]);
  return state?.job === job ? state : undefined;
}
// Probe and field have independent lifetimes. Terminating obsolete jobs also
// interrupts synchronous stress searches instead of queuing pointer events.
export function useLiveField(job: LiveJob | undefined) {
  const [state, set] = useState<Progress>();
  useEffect(() => {
    if (!job) return;
    let worker: Worker | undefined,
      active = true;
    const fail = (error: string) => {
      if (active) set({ job, cells: [], error });
      worker?.terminate();
    };
    const timer = setTimeout(() => {
      try {
        worker = withLiveModels(
          new Worker(new URL("../liveDesign.worker.ts", import.meta.url), {
            type: "module",
          }),
        );
        const cells: Progress["cells"] = [];
        worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
          if (!active) return;
          if ("error" in data) fail(data.error);
          else if ("cells" in data) {
            for (const [i, c] of data.cells) cells[i] = c;
            set({ job, cells: cells.slice() });
            if (
              job.field &&
              cells.filter(Boolean).length ===
                job.field.size ** job.field.axes.length
            )
              worker?.terminate();
          }
        };
        worker.onerror = worker.onmessageerror = () =>
          fail("Live evaluation failed. Change the design to retry.");
        worker.postMessage(job);
      } catch (e) {
        fail((e as Error).message);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [job]);
  return state?.job === job ? state : undefined;
}
