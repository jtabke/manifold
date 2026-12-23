import "./liveModelWorker.ts";
import type { Page } from "./document.ts";
import type { DesignSpace, DesignPoint } from "./designSpace.ts";
import type { DesignStress } from "./designStress.ts";
import {
  findDesignImprovements,
  type ImprovementOptions,
} from "./designImprovements.ts";

export type ImprovementRequest = {
  page: Page;
  space: DesignSpace;
  stress?: DesignStress;
  limits: Record<string, number>;
  points: DesignPoint[];
  options: ImprovementOptions;
};
export type ImprovementReply =
  | { result: ReturnType<typeof findDesignImprovements> }
  | { error: string };

self.onmessage = ({ data }: MessageEvent<ImprovementRequest>) => {
  try {
    const { page, space, stress, limits, points, options } = data;
    const result = findDesignImprovements(
      page,
      space,
      { points },
      limits,
      stress,
      options,
    );
    self.postMessage({ result } satisfies ImprovementReply);
  } catch (error) {
    self.postMessage({
      error: (error as Error).message,
    } satisfies ImprovementReply);
  }
};
