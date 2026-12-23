import "./liveModelWorker.ts";
import type { Page } from "./document.ts";
import {
  findCombinations,
  type CombinationPlan,
  type CombinationResult,
} from "./designCombinations.ts";

export type CombinationRequest = {
  page: Page;
  problem: string;
  plan: CombinationPlan;
};
export type CombinationReply =
  | { result: CombinationResult }
  | { error: string };

self.onmessage = ({ data }: MessageEvent<CombinationRequest>) => {
  const send = (reply: CombinationReply) => self.postMessage(reply);
  try {
    send({ result: findCombinations(data.page, data.problem, data.plan) });
  } catch (e) {
    send({ error: (e as Error).message });
  }
};
