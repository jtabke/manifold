import "./liveModelWorker.ts";
import { discoverLive, type LiveDiscovery } from "./liveDiscovery.ts";
import type { LiveJob } from "./liveDesign.worker.ts";
export type DiscoveryReply = { result: LiveDiscovery } | { error: string };
self.onmessage = ({
  data: { page, problem, request },
}: MessageEvent<LiveJob>) => {
  try {
    self.postMessage({
      result: discoverLive(page, problem, request),
    } satisfies DiscoveryReply);
  } catch (e) {
    self.postMessage({ error: (e as Error).message } satisfies DiscoveryReply);
  }
};
