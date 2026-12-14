import { bindingReading } from "./indexedReadings.ts";
import type { Page } from "./document.ts";
import type { IndexedAnalysis } from "./indexedAnalysis.ts";
import type { IndexedModel } from "./indexedModel.ts";
import { responseQuantity } from "./responsePlot.ts";
import { ancestors, project } from "./worksheetProjection.ts";

/** Resolve the effective scenario before crossing the worker boundary.
 * Use the worksheet's own ID bindings, including forward references. */
export function compileIndexedModel(
  page: Page,
  { input, output }: NonNullable<IndexedAnalysis["model"]>,
): IndexedModel {
  const p = project(page);
  const dependencies = [output, ...ancestors(p, output)];
  const required = new Set(dependencies);
  const rows = page.regions.filter((r) => required.has(r.id));
  for (const r of rows) {
    if (!r.indexedBinding) continue;
    if (r.id === input)
      throw Error(
        "Choose an assigned input to vary. A live CSV quantity can be a fixed coefficient.",
      );
    const reading = bindingReading(page, r.id);
    if (!reading?.text)
      throw Error(
        reading?.error ??
          "Waiting for live CSV quantity " + r.indexedBinding.name + ".",
      );
  }
  const from = p.statements.get(input),
    to = p.statements.get(output),
    axis = responseQuantity(p, input),
    result = responseQuantity(p, output);
  if (
    !from ||
    !to ||
    !axis ||
    !result ||
    p.kinds[input] !== "quantity" ||
    p.kinds[output] !== "equation" ||
    !required.has(input) ||
    dependencies.some((id) => p.errors.has(id))
  )
    throw Error(
      "Resolve an assigned input and an equation that depends on it.",
    );
  return {
    dependencies,
    definitions: rows.map(({ id, mathVersion }) => ({
      id,
      text: p.texts[id].trim(),
      mathVersion,
    })),
    inputName: from.name,
    outputName: to.name,
    axis,
    result,
    header: "Model · " + (to.anonymous ? p.texts[output] : to.name),
  };
}
