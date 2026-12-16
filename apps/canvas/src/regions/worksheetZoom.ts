import { inspectSelection } from "./canvasInspector.ts";
import type { Page, Point, Projection } from "./document.ts";
import { REGION_STEP } from "./pageLayout.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";

/** The same first hop as the inspector, looking upstream from an equation
 * and downstream from a literal. Never substitute a similarly named row. */
export function worksheetZoomLinks(page: Page, p: Projection, id: string) {
  const row = inspectSelection(page, p, id);
  if (!row?.source || row.source.error) return;
  const inputs = row.kind === "equation";
  const links = row.related.filter(
    (link) => (link.relation === "input") === inputs,
  );
  if (!links.length) return;
  const regions = new Map(page.regions.map((r) => [r.id, r]));
  return {
    direction: inputs ? "Inputs" : "Drives",
    links: links.map(({ id, label, value, pass, error }) => {
      const region = regions.get(id);
      const statement = p.statements.get(id);
      const q = statement && p.solved.values.get(statement.name);
      if (
        !error &&
        statement &&
        q &&
        p.kinds[id] === "quantity" &&
        p.sources[statement.name]?.length === 1 &&
        p.sources[statement.name][0] === id &&
        !region?.displayUnit
      ) {
        value = displayWorksheetValue(
          q,
          worksheetInputUnit(statement, q).label,
          region?.numberFormat ?? page.numberFormat,
        );
      }
      return { id, label, value: error ? "Unavailable" : value, pass };
    }),
  };
}

/** Rightmost usable coordinate in the row, in unscaled worksheet pixels.
 * Reserve the neighbour's grip and use the same footprints as worksheetObstacles. */
export function worksheetZoomLimit(
  page: Page,
  places: Readonly<Record<string, Point>>,
  visible: (id: string) => boolean,
  id: string,
) {
  const at = places[id];
  let limit = Infinity;
  const reserve = (key: string, point: Point | undefined, height: number) => {
    if (!point || key === id) return;
    const dx = point.x - at.x;
    if (
      dx > 0 &&
      dx - 36 < limit &&
      point.y < at.y + REGION_STEP &&
      point.y + height > at.y &&
      visible(key)
    )
      limit = dx - 36;
  };
  for (const [key, point] of Object.entries(places))
    reserve(key, point, REGION_STEP);
  for (const plot of page.plots) reserve(plot.id, places[plot.id], plot.height);
  for (const model of page.models ?? [])
    reserve(
      model.id,
      places[model.id] ?? page.layout[model.id] ?? model.presentation?.at,
      320,
    );
  return limit;
}
