import type { AssistantProposal } from "./assistant.ts";
import {
  assistantReviewChanges,
  type AssistantReviewChange,
} from "./assistantReview.ts";
import type { Page } from "./document.ts";
import { sameJson } from "./immutableJson.ts";
import { studyReferences } from "./investigations.ts";
import { modelChecks, modelContents } from "./models.ts";
import { plotDetails } from "./plotMath.ts";
import { plotOutputs } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";
import { worksheetReadout } from "./worksheetReadout.ts";

function readings(page: Page) {
  const p = project(page);
  const units = new Map(page.regions.map((r) => [r.id, r.displayUnit]));
  const label = (id: string) => worksheetReadout(p, id)?.label;
  function output(id: string) {
    const row = worksheetReadout(p, id);
    if (row?.kind !== "value" || !row.available) return "Unavailable";
    const statement = p.statements.get(id)!;
    const quantity = p.solved.values.get(statement.name)!;
    const unit = units.get(id);
    const value =
      p.kinds[id] === "quantity" && !unit
        ? worksheetInputUnit(statement, quantity).format(quantity.value)
        : displayWorksheetValue(quantity, unit);
    return row.label + " " + value;
  }
  function status(ids: string[]) {
    if (!ids.length) return "";
    const outcomes = ids.map((id) =>
      p.errors.has(id) ? undefined : p.solved.constraints.get(id)?.pass,
    );
    const failed = outcomes.filter((v) => v === false).length;
    const missing = outcomes.filter((v) => v == null).length;
    return [
      failed && failed + " failed",
      missing && missing + " unresolved",
      !failed &&
        !missing &&
        (ids.length === 1 ? "1 check met" : ids.length + " checks met"),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  function sources(ids: string[]) {
    const reached = new Set(ids);
    for (const key of reached)
      for (const ref of Object.values(p.bindings[key] ?? {})) reached.add(ref);
    return reached;
  }
  return { label, output, status, sources };
}

/** Project the two prepared worksheets at their current values. Neither
 * sampling a plot nor unfolding a model is necessary to identify a dependency. */
export function proposalImpact(
  before: Page,
  after: Page,
  diff: AssistantProposal["diff"],
  changes = assistantReviewChanges({ diff }),
): AssistantReviewChange[] {
  if (!after.plots.length && !after.models?.length) return [];
  // Ignore presentation-only changes such as moving a worksheet row.
  const changed = new Set(
    diff.regions
      .filter(
        ({ before: a, after: b }) =>
          a?.text !== b?.text ||
          a?.diagnostic !== b?.diagnostic ||
          a?.displayUnit !== b?.displayUnit ||
          !sameJson(a?.quantity, b?.quantity) ||
          !sameJson(a?.constraint, b?.constraint),
      )
      .map(({ id }) => id),
  );
  if (!changed.size) return [];
  const direct = new Set(changes.map((c) => c.id));
  const drivers = changes.filter((c) => changed.has(c.id));
  const left = readings(before),
    right = readings(after);
  const effects: AssistantReviewChange[] = [];

  function add(
    id: string,
    kind: "plot" | "worksheet model",
    label: string,
    outputs: string[],
    links: string[],
    oldChecks: string[],
    newChecks: string[],
  ) {
    // Use both binding graphs so broken or removed references remain visible.
    const previousIds = left.sources([...links, ...outputs, ...oldChecks]);
    const nextIds = right.sources([...links, ...outputs, ...newChecks]);
    const driver = drivers.find(
      (c) => previousIds.has(c.id) || nextIds.has(c.id),
    );
    if (!driver) return;
    const output =
      outputs.find((key) => left.output(key) !== right.output(key)) ??
      outputs[0];
    const describe = (side: ReturnType<typeof readings>, checks: string[]) =>
      [output && side.output(output), side.status(checks)]
        .filter(Boolean)
        .join(" · ");
    let previous = describe(left, oldChecks),
      next = describe(right, newChecks);
    // A changed slope can leave the current output unchanged. Show the actual
    // driver in this case rather than claiming a sampled response changed.
    if (previous === next) {
      previous = driver.before ?? "Not present";
      next = driver.after ?? "Removed";
    }
    effects.push({
      id,
      kind,
      label,
      before: previous,
      after: next,
      effect: true,
    });
  }

  const checks = (page: Page, item: Page["plots"][number]) => [
    ...new Set([
      ...plotDetails(page, item).checkIds,
      ...(item.study?.space?.requirements ?? []),
      ...(item.study?.surface?.requirements ?? []),
    ]),
  ];
  const previousPlots = new Map(before.plots.map((plot) => [plot.id, plot]));
  for (const plot of after.plots) {
    const prior = previousPlots.get(plot.id);
    if (!prior || direct.has(plot.id)) continue;
    add(
      plot.id,
      "plot",
      (right.label(plot.output) ?? left.label(plot.output) ?? "Output") +
        " vs " +
        (right.label(plot.input) ?? left.label(plot.input) ?? "Input"),
      plotOutputs(plot),
      [plot.input, ...studyReferences(plot.study)],
      checks(before, prior),
      checks(after, plot),
    );
  }
  const previousModels = new Map(before.models?.map((m) => [m.id, m]));
  for (const model of after.models ?? []) {
    const prior = previousModels.get(model.id);
    if (!prior || direct.has(model.id)) continue;
    add(
      model.id,
      "worksheet model",
      model.name,
      model.outputs,
      [...model.inputs, ...modelContents(after, model.members)],
      modelChecks(before, prior).map(({ id }) => id),
      modelChecks(after, model).map(({ id }) => id),
    );
  }
  return effects;
}
