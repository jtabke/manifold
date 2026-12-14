import { unitLabel, type Quantity } from "../notebook/math.ts";
import { scenarioPage, scenarioReading } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { deeplyFrozen } from "./immutableJson.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { affectedRows, project } from "./worksheetProjection.ts";

/** Recover a scenario as a temporary point relative to the current scenario.
 * Use both snapshots: an unchanged saved input can undo a more recent edit. */
export function candidatePoint(page: Page, id: string) {
  const target = scenarioPage(page, id);
  const current = project(page),
    saved = project(target);
  const points: { input: string; value: number }[] = [];
  const keys = new Set(page.regions.map((r) => r.id));
  for (const c of page.contexts) {
    if (c.id !== id && c.id !== page.active) continue;
    for (const input of [...Object.keys(c.base), ...Object.keys(c.overrides)]) {
      if (!keys.has(input))
        throw Error("An input in this design no longer exists.");
    }
    const projection = c.id === id ? saved : current;
    for (const [input, text] of Object.entries(c.overrides)) {
      if (
        projection.texts[input] !== text ||
        !responseQuantity(projection, input)
      )
        throw Error("Resolve the saved input before reopening this design.");
    }
  }
  for (const { id: input } of page.regions) {
    if (current.texts[input] === saved.texts[input]) continue;
    const before = responseQuantity(current, input);
    const after = responseQuantity(saved, input);
    if (
      !before ||
      !after ||
      !canVaryInput(page, current, input) ||
      !canVaryInput(target, saved, input) ||
      current.statements.get(input)?.name !==
        saved.statements.get(input)?.name ||
      !sameResponseUnits(before, after)
    )
      throw Error(
        "This design no longer matches the resolved input names or units.",
      );
    if (before.value !== after.value)
      points.push({ input, value: after.value });
  }
  if (saved.errors.size) {
    const affected = affectedRows(
      saved,
      points.map((point) => point.input),
    );
    if ([...saved.errors.keys()].some((key) => affected.has(key)))
      throw Error(
        "Resolve the affected calculations before reopening this design.",
      );
  }
  return points;
}

function readings(page: Page) {
  const p = project(page),
    read = scenarioReading(page);
  return new Map(
    page.regions.map(({ id, label }) => {
      const kind = p.kinds[id];
      const quantity = responseQuantity(p, id);
      const condition = p.solved.constraints.get(id);
      return [
        id,
        {
          kind,
          label:
            kind === "constraint"
              ? p.texts[id]
              : label || p.statements.get(id)?.name || p.texts[id],
          cell: Object.freeze(read(id)),
          quantity,
          binding: !!condition && quantity?.value === condition.bound.value,
          marginValue:
            condition && quantity
              ? condition.statement.relation.startsWith("<")
                ? condition.bound.value - quantity.value
                : quantity.value - condition.bound.value
              : undefined,
        },
      ] as const;
    }),
  );
}

export function candidateQuantity(page: Page, scenario: string, id: string) {
  return column(page, scenario).get(id)?.quantity;
}

// An open shelf can contain more designs than the worksheet's solve cache.
// Keep only displayed readings and exact quantities, never old projections.
const savedReadings = new WeakMap<
  Page,
  Map<string, ReturnType<typeof readings>>
>();
function column(page: Page, id: string) {
  if (!deeplyFrozen(page)) return readings(scenarioPage(page, id));
  let cache = savedReadings.get(page);
  if (!cache) {
    cache = new Map();
    savedReadings.set(page, cache);
  }
  const cached = cache.get(id);
  if (cached) return cached;
  const result = readings(scenarioPage(page, id));
  cache.set(id, result);
  return result;
}

function precise(q: Quantity, displayed: string) {
  const label = displayed.split(" ").slice(1).join(" ");
  const unit = preferredWorksheetUnit(q, label);
  if (unit) return `${unit.fromBase(q.value)} ${unit.label}`;
  return `${q.absolute ? q.value - 273.15 : q.value} ${unitLabel(q)}`.trim();
}

export function candidateHeaders(
  page: Page,
  ids: readonly string[],
  trial?: Page,
) {
  if (!ids.length || new Set(ids).size !== ids.length)
    throw Error("Choose distinct design scenarios for comparison.");
  const contexts = new Map(page.contexts.map((c) => [c.id, c]));
  const columns: {
    id: string;
    label: string;
    active: boolean;
    trial?: boolean;
  }[] = ids.map((id) => {
    const context = contexts.get(id);
    if (!context) throw Error("Unknown design scenario.");
    return { id, label: context.label, active: page.active === id };
  });
  if (trial) {
    columns.unshift({
      id: "trial",
      label: "Trial",
      active: false,
      trial: true,
    });
  }
  return columns;
}

export function candidateColumns(
  page: Page,
  ids: readonly string[],
  trial?: Page,
) {
  const columns = candidateHeaders(page, ids, trial);
  const values = ids.map((id) => column(page, id));
  if (trial) values.unshift(readings(trial));
  return { columns, values };
}

export function candidateComparison(
  page: Page,
  ids: readonly string[],
  trial?: Page,
) {
  const { columns, values } = candidateColumns(page, ids, trial);
  const rows = page.regions.flatMap(({ id }) => {
    const entries = values.map((map) => map.get(id)!);
    const source =
      entries.find((e) => e.kind === "constraint") ??
      entries.find((e) => e.kind === "quantity" || e.kind === "equation");
    if (!source) return [];
    const { kind, label } = source;
    const first = entries[0];
    if (
      kind !== "constraint" &&
      entries.every(
        (e) =>
          !e.cell.error &&
          e.cell.value === first.cell.value &&
          e.cell.assignment === first.cell.assignment &&
          e.quantity?.value === first.quantity?.value,
      )
    )
      return [];
    // A six-digit display can give two different results identical text.
    // Expand only the colliding readings, in their chosen display units.
    const seen = new Map<string, number>();
    const expand = new Set<string>();
    for (const { quantity, cell } of entries) {
      if (!quantity) continue;
      if (seen.has(cell.value) && seen.get(cell.value) !== quantity.value)
        expand.add(cell.value);
      seen.set(cell.value, quantity.value);
    }
    const cells = entries.map(({ cell, quantity }) =>
      quantity && expand.has(cell.value)
        ? { ...cell, value: precise(quantity, cell.value) }
        : cell,
    );
    return [{ id, kind, label, cells }];
  });
  return { columns, rows };
}
