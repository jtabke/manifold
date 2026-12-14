import type { Page } from "./document.ts";
import { indexedLinks } from "./indexedLinks.ts";
import { ancestors, project } from "./worksheetProjection.ts";
import type { IndexedFilter } from "./indexedSelection.ts";

type Step = {
  dataset: string;
  active?: IndexedFilter;
  required: string[];
  cycle?: boolean;
};

export const feedbackError =
  "This model would use a quantity calculated from its own predictions. Use an independent calibration analysis.";

/** Schedule measurements in dependency order, including any model used
 * to decide membership in a linked selection. A raw lookup never depends
 * on the analysis displayed on that card. */
export function bindingOrder(page: Page) {
  const owners = new Map<string, string>();
  for (const r of page.regions)
    if (r.indexedBinding) owners.set(r.id, r.indexedBinding.dataset);
  const ordered: Step[] = [];
  const steps = new Map<string, Step>();
  const stack: Step[] = [];
  function visit(dataset: string) {
    const existing = steps.get(dataset);
    if (existing) {
      const loop = stack.indexOf(existing);
      if (loop >= 0) for (const step of stack.slice(loop)) step.cycle = true;
      return;
    }
    const { active } = indexedLinks(page.regions, dataset);
    const analysis = page.regions.find(
      (r) => r.id === dataset,
    )?.indexedAnalysis;
    const required = new Set<string>();
    for (const model of [analysis?.model, active?.analysis.model]) {
      if (!model) continue;
      for (const ref of ancestors(project(page), model.output))
        if (owners.has(ref)) required.add(ref);
    }
    const step = { dataset, active, required: [...required] };
    steps.set(dataset, step);
    stack.push(step);
    for (const ref of required) visit(owners.get(ref)!);
    stack.pop();
    ordered.push(step);
  }
  for (const dataset of owners.values()) visit(dataset);
  return ordered;
}

export function rejectBindingFeedback(page: Page) {
  if (bindingOrder(page).some((step) => step.cycle)) throw Error(feedbackError);
}
