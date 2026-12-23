import "./liveModelWorker.ts";
import type { Page } from "./document.ts";
import {
  searchArchitectures,
  type ArchitectureSearch,
  type ArchitectureSearchResult,
} from "./architectureSearch.ts";

import {
  synthesizeSystems,
  type SynthesisPlan,
  type SynthesisResult,
} from "./systemSynthesis.ts";

export type SearchTask =
  | { search: ArchitectureSearch }
  | { synthesis: SynthesisPlan };
export type SearchPlan = SearchTask & {
  page: Page;
  problem: string;
};
export type SearchReply =
  | { synthesis: SynthesisResult }
  | { completed: number }
  | { result: ArchitectureSearchResult }
  | { error: string };

self.onmessage = ({ data }: MessageEvent<SearchPlan>) => {
  const send = (reply: SearchReply) => self.postMessage(reply);
  try {
    if ("synthesis" in data) {
      send({
        synthesis: synthesizeSystems(data.page, data.problem, data.synthesis),
      });
      return;
    }
    const result = searchArchitectures(
      data.page,
      data.problem,
      data.search,
      (completed) => send({ completed }),
    );
    send({ result });
  } catch (e) {
    send({ error: (e as Error).message });
  }
};
