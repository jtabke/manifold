import type { Page } from "./document.ts";
import {
  searchArchitectures,
  type ArchitectureSearch,
  type ArchitectureSearchResult,
} from "./architectureSearch.ts";

export type SearchPlan = {
  page: Page;
  problem: string;
  search: ArchitectureSearch;
};
export type SearchReply =
  | { completed: number }
  | { result: ArchitectureSearchResult }
  | { error: string };

self.onmessage = ({ data }: MessageEvent<SearchPlan>) => {
  const send = (reply: SearchReply) => self.postMessage(reply);
  try {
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
