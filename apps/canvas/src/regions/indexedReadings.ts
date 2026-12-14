import type { Page, Region } from "./document.ts";
import type { IndexedMetricResult } from "./indexedMetrics.ts";
export type Reading = {
  text?: string;
  result?: IndexedMetricResult;
  error?: string;
};

// The projected page has its own immutable array identity. Never put worker
// results into authored text, an Undo entry or a portable source descriptor.
export const readings = new WeakMap<Region[], ReadonlyMap<string, Reading>>();
export function bindingReading(page: Page, id: string) {
  return readings.get(page.regions)?.get(id);
}
