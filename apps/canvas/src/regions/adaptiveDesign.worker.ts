import "./liveModelWorker.ts";
import { evaluateAdaptiveDesign } from "./adaptiveDesign.ts";
import type { Page } from "./document.ts";
import type { DesignSpace } from "./designSpace.ts";
import type { DesignStress } from "./designStress.ts";

export type RobustPlan = {
  page: Page;
  space: DesignSpace;
  stress: DesignStress;
};
export type RobustReply =
  | { result: ReturnType<typeof evaluateAdaptiveDesign> }
  | { error: string };

// Keep the worksheet projection and its sampler alive between budget increases.
let plan: RobustPlan;
self.onmessage = ({ data }: MessageEvent<RobustPlan | { budget: number }>) => {
  if ("page" in data) {
    plan = data;
    return;
  }
  try {
    const result = evaluateAdaptiveDesign(
      plan.page,
      plan.space,
      data.budget,
      plan.stress,
    );
    self.postMessage({ result } satisfies RobustReply);
  } catch (error) {
    self.postMessage({ error: (error as Error).message } satisfies RobustReply);
  }
};
