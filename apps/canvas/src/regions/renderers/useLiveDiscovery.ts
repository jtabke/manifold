import { withLiveModels } from "../liveModelClient";
import { useState, useEffect } from "react";
import type { DiscoveryReply } from "../liveDiscovery.worker";
import type { LiveJob } from "../liveDesign.worker";

// The probe and map have priority. Invalidate on input, objective, limit,
// or plan changes and stop the previous synchronous solve immediately.
export function useLiveDiscovery(job: LiveJob | undefined) {
  const [reply, set] = useState<{ job: LiveJob; data: DiscoveryReply }>();
  useEffect(() => {
    if (!job) return;
    let active = true,
      worker: Worker | undefined;
    const finish = (data: DiscoveryReply) => {
      if (active) set({ job, data });
      worker?.terminate();
    };
    const timer = setTimeout(() => {
      try {
        worker = withLiveModels(
          new Worker(new URL("../liveDiscovery.worker.ts", import.meta.url), {
            type: "module",
          }),
        );
        worker.onmessage = ({ data }: MessageEvent<DiscoveryReply>) =>
          finish(data);
        worker.onerror = worker.onmessageerror = () =>
          finish({ error: "Discovery stopped. Resume to retry." });
        worker.postMessage(job);
      } catch (e) {
        finish({ error: (e as Error).message });
      }
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [job]);
  return reply?.job === job ? reply?.data : undefined;
}
