import { withLiveModels } from "../liveModelClient";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Page } from "../document";
import type { DesignSpace } from "../designSpace";
import type { DesignStress } from "../designStress";
import type { RobustPlan, RobustReply } from "../adaptiveDesign.worker";
import { studyWorkerPage } from "./studyWorkerPage";

export function useRobustDesign(
  page: Page,
  space?: DesignSpace,
  stress?: DesignStress,
  budget?: number,
) {
  const plan = useMemo(
    () =>
      space && stress
        ? { page: studyWorkerPage(page), space, stress }
        : undefined,
    [page, space, stress],
  );
  const [answer, set] = useState<{ plan: RobustPlan; reply: RobustReply }>();
  const task = useRef<Worker | undefined>(undefined);
  useEffect(() => {
    if (!plan) return;
    let worker: Worker | undefined;
    const fail = (error: string) => set({ plan, reply: { error } });
    try {
      worker = withLiveModels(
        new Worker(new URL("../adaptiveDesign.worker.ts", import.meta.url), {
          type: "module",
        }),
      );
      worker.onmessage = ({ data }) => {
        if (task.current === worker) set({ plan, reply: data });
      };
      worker.onerror = worker.onmessageerror = () => {
        if (task.current === worker)
          fail(
            "Could not run the robust search. Review the problem and deviations.",
          );
      };
      worker.postMessage(plan);
      task.current = worker;
    } catch (error) {
      fail((error as Error).message);
    }
    return () => {
      task.current = undefined;
      worker?.terminate();
    };
  }, [plan]);
  useEffect(() => {
    if (plan && budget) task.current?.postMessage({ budget });
  }, [plan, budget]);
  // Only a larger budget may reuse a preview, preserving the current selection.
  return plan && answer?.plan === plan ? answer.reply : undefined;
}
