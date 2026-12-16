import type { CanvasGroup } from "./canvasScene.ts";
import type { Page } from "./document.ts";
import type { Projection } from "./worksheetProjection.ts";
import { worksheetReadout } from "./worksheetReadout.ts";

/** Use worksheet order, not the order in which stars were picked. Checks
 * consume results but don't turn them into intermediate equations. */
export function calculationHighlights(
  group: CanvasGroup,
  p: Projection,
): {
  inputs: readonly string[];
  outputs: readonly string[];
} {
  const starred = new Set(group.calculation?.important);
  const inputs = group.members.filter((id) => p.kinds[id] === "quantity");
  const results = group.members.filter((id) => p.kinds[id] === "equation");
  const chosenInputs = inputs.filter((id) => starred.has(id));
  const chosenResults = results.filter((id) => starred.has(id));
  const intermediate = new Set(
    results.flatMap((id) => Object.values(p.bindings[id] ?? {})),
  );
  const terminal = results.filter((id) => !intermediate.has(id));
  return {
    inputs: chosenInputs.length ? chosenInputs : inputs.slice(0, 3),
    outputs: chosenResults.length
      ? chosenResults
      : (terminal.length ? terminal : results).slice(-3),
  };
}

export function calculationSummary(
  group: CanvasGroup,
  p: Projection,
  page: Page,
) {
  const { inputs, outputs } = calculationHighlights(group, p);
  const reading = (id: string) => {
    const value = worksheetReadout(p, id, page);
    return {
      id,
      label:
        group.calculation?.descriptions[id] ??
        value?.label ??
        p.texts[id] ??
        id,
      text: value?.text ?? "Unavailable",
      detail: value?.detail ?? p.errors.get(id),
    };
  };
  const checks = { passed: 0, failed: 0, unavailable: 0 };
  for (const id of group.members) {
    if (p.kinds[id] !== "constraint") continue;
    const status = worksheetReadout(p, id, page);
    if (status?.kind !== "status" || status.pass === undefined)
      checks.unavailable++;
    else if (status.pass) checks.passed++;
    else checks.failed++;
  }
  return { inputs: inputs.map(reading), outputs: outputs.map(reading), checks };
}
