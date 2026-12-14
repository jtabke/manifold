import type { Page, Plot } from "./document.ts";
import { previewPage } from "./exploration.ts";
import type { GoalSolution } from "./goalSeek.ts";
import { affectedRows, project, semanticKey } from "./worksheetProjection.ts";
import { worksheetReadout } from "./worksheetReadout.ts";

/** Preserve the exact assignment the solver verified, including unit conversion. */
export function goalPreview(page: Page, plot: Plot, solution: GoalSolution) {
  return previewPage(page, {
    context: page.active,
    input: plot.input,
    key: semanticKey(page),
    value: solution.x,
    text: solution.text,
  });
}

export function goalChecks(page: Page, plot: Plot) {
  const p = project(page);
  return [...affectedRows(p, [plot.input])].flatMap((id) => {
    if (p.kinds[id] !== "constraint") return [];
    const reading = worksheetReadout(p, id);
    return [
      {
        id,
        label: reading?.label ?? p.texts[id],
        text: reading?.text ?? "Unavailable",
        pass: reading?.pass ?? null,
      },
    ];
  });
}
