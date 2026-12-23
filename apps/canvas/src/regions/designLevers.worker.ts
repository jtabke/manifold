import "./liveModelWorker.ts";
import type { ImprovementRequest } from "./designImprovements.worker.ts";
import { findDesignLevers, type LeverOptions } from "./designLevers.ts";

export type LeverRequest = Omit<ImprovementRequest, "options"> & {
  options: LeverOptions;
};
export type LeverReply =
  | { result: ReturnType<typeof findDesignLevers> }
  | { error: string };

self.onmessage = ({ data }: MessageEvent<LeverRequest>) => {
  try {
    const { page, space, stress, limits, points, options } = data;
    const result = findDesignLevers(
      page,
      space,
      { points },
      limits,
      stress,
      options,
    );
    self.postMessage({ result } satisfies LeverReply);
  } catch (error) {
    self.postMessage({ error: (error as Error).message } satisfies LeverReply);
  }
};
