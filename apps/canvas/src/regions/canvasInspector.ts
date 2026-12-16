import type { Page, Projection } from "./document.ts";
import { constraintMargin } from "./constraintMargin.ts";
import { canVaryInput } from "./exploration.ts";
import { ancestors, affectedRows } from "./worksheetProjection.ts";
import { modelChecks } from "./models.ts";
import { plotDetails } from "./plotMath.ts";
import { plotOutputs } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { worksheetReadout } from "./worksheetReadout.ts";

export type InspectionLink = "input" | "output" | "consumer" | "check";
const clipped = (text: string) =>
  text.length > 240 ? text.slice(0, 239) + "…" : text;

/** Project one worksheet selection. Use actual bindings so duplicate or
 * unresolved names never pick up a similarly named row's value. */
export function inspectResult(page: Page, p: Projection, id: string) {
  return inspectSelection(page, p, id, true);
}

export function inspectSelection(
  page: Page,
  p: Projection,
  id: string,
  expand = false,
) {
  const plot = page.plots.find((item) => item.id === id);
  const model = page.models?.find((item) => item.id === id);
  const regions = new Map(page.regions.map((item) => [item.id, item]));
  const region = regions.get(id);
  if (
    !model &&
    !plot &&
    (!region ||
      region.data ||
      region.external ||
      p.kinds[id] === "note" ||
      !p.texts[id]?.trim())
  )
    return;
  const read = (key: string) => {
    const r = regions.get(key);
    const row = worksheetReadout(p, key);
    const statement = p.statements.get(key);
    const quantity =
      row?.kind === "value" && row.available && statement
        ? p.solved.values.get(statement.name)
        : undefined;
    const diagnostic = p.errors.get(key);
    const margin = row?.kind === "status" && constraintMargin(p, key);
    const consumerPlot = !r && page.plots.find((plot) => plot.id === key);
    const label =
      row?.label ||
      r?.data?.name ||
      r?.label ||
      p.texts[key] ||
      page.models?.find((m) => m.id === key)?.name ||
      (consumerPlot
        ? `Plot · ${p.statements.get(consumerPlot.output)?.name} vs ${p.statements.get(consumerPlot.input)?.name}`
        : undefined) ||
      (page.dataRelations?.some((item) => item.id === key)
        ? "Calculated data"
        : "Linked object");
    return {
      id: key,
      label: clipped(label),
      value: quantity
        ? displayWorksheetValue(
            quantity,
            r?.displayUnit,
            r?.numberFormat ?? page.numberFormat,
          )
        : (row?.text ?? (diagnostic ? "Unavailable" : "")),
      ...(row?.kind === "status"
        ? {
            pass: row.pass ?? null,
            margin: margin || null,
            provisional: !!r?.provisional,
          }
        : {}),
      ...(expand && quantity ? { quantity } : {}),
      ...(diagnostic ? { error: clipped(diagnostic) } : {}),
      traceable: !!statement,
    };
  };
  const links: { relation: InspectionLink; id: string }[] = [];
  const add = (relation: InspectionLink, keys: string[]) => {
    for (const key of new Set(keys)) links.push({ relation, id: key });
  };
  if (model) {
    add("input", model.inputs);
    add("output", model.outputs);
    add(
      "check",
      modelChecks(page, model).map((check) => check.id),
    );
  } else if (plot) {
    const { sourceIds, checkIds } = plotDetails(page, plot);
    add("input", [
      plot.input,
      ...sourceIds.filter((key) => p.kinds[key] === "quantity"),
    ]);
    add("output", plotOutputs(plot));
    add("check", checkIds);
  } else {
    add("input", Object.values(p.bindings[id] ?? {}));
    for (const [target, bindings] of Object.entries(p.bindings)) {
      if (!Object.values(bindings).includes(id)) continue;
      add(p.kinds[target] === "constraint" ? "check" : "consumer", [target]);
    }
  }
  const equation = expand && p.kinds[id] === "equation";
  const direct = new Set(links.map((link) => link.id));
  if (equation) {
    add(
      "input",
      ancestors(p, id).filter(
        (key) => p.kinds[key] === "quantity" && !direct.has(key),
      ),
    );
    add(
      "check",
      [...affectedRows(p, [id])].filter(
        (key) => p.kinds[key] === "constraint" && !direct.has(key),
      ),
    );
    add(
      "consumer",
      page.plots
        .filter((item) => plotOutputs(item).includes(id))
        .map((item) => item.id),
    );
  }
  const source = model ? undefined : (plot?.output ?? id);
  return {
    id,
    context: page.active,
    kind: model ? "model" : plot ? "plot" : p.kinds[id],
    label:
      model?.name ??
      (plot
        ? `${read(plot.output).label} vs ${read(plot.input).label}`
        : read(id).label),
    ...(model
      ? { folded: !!model.presentation?.folded }
      : plot
        ? { folded: !!plot.mathFolded }
        : {}),
    ...(source
      ? {
          source: {
            ...read(source),
            ...(expand ? { text: p.texts[source] } : {}),
            editable: !!regions.has(source) && !regions.get(source)?.source,
          },
        }
      : {}),
    related: links.map((link) => ({
      ...read(link.id),
      relation: link.relation,
      ...(equation && link.relation !== "consumer"
        ? { direct: direct.has(link.id) }
        : {}),
      ...(equation &&
      link.relation === "input" &&
      p.kinds[link.id] === "quantity"
        ? {
            governing: true,
            explorable: !p.errors.has(id) && canVaryInput(page, p, link.id),
          }
        : {}),
    })),
  };
}
