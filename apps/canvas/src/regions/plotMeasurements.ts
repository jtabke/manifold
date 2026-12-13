import type { Quantity } from "../notebook/math.ts";
import { measurementUnit, numericCell, readCsv } from "./dataSources.ts";
import type { Page, Plot } from "./document.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { project } from "./worksheetProjection.ts";

/** Column indices address the imported table. Points use the one-based data
 * row displayed in the CSV viewer and accepted by inspect_canvas.measurement. */
export type PlotMeasurements = {
  dataset: string;
  xColumn: number;
  yColumn: number;
};

type Observation = { x: number; y: number; row: number };
type MeasurementSeries = {
  label: string;
  points: Observation[];
  error?: string;
  skipped?: number;
  invalid?: number;
  thinned?: number;
};

type Table = ReturnType<typeof readCsv>;
type Column = { index: number; label: string; unit: Quantity };
const columnCache = new WeakMap<Table, Column[]>();

// Only explicit units can establish compatibility. No inference from a name,
// column position, worksheet scale or a number that happens to match.
function columns(table: Table) {
  const cached = columnCache.get(table);
  if (cached) return cached;
  const result: Column[] = [];
  table.headers.forEach((label, index) => {
    const suffix = /^[^\[\]]*\[([^\[\]]+)\]\s*$/.exec(label)?.[1].trim();
    if (!suffix) return;
    let unit: Quantity;
    try {
      unit = measurementUnit(suffix);
    } catch {
      return;
    }
    if (table.rows.some((r) => numericCell(r[index])))
      result.push({ index, label, unit });
  });
  columnCache.set(table, result);
  return result;
}

export function measurementOptions(page: Page, plot: Plot) {
  const p = project(page);
  const input = responseQuantity(p, plot.input);
  const output = responseQuantity(p, plot.output);
  if (!input || !output) return [];
  return page.regions.flatMap(({ id, data }) => {
    if (!data) return [];
    let table: Table;
    try {
      table = readCsv(data);
    } catch {
      return [];
    }
    const compatible = (axis: Quantity) =>
      columns(table)
        .filter(({ unit }) => sameResponseUnits(unit, axis))
        .map(({ index, label }) => ({ index, label }));
    const x = compatible(input),
      y = compatible(output);
    // Independently numeric columns can still have no overlapping observations.
    if (
      !x.length ||
      !y.length ||
      !table.rows.some((row) =>
        x.some(
          (a) =>
            numericCell(row[a.index]) &&
            y.some((b) => a.index !== b.index && numericCell(row[b.index])),
        ),
      )
    )
      return [];
    return [{ dataset: id, label: data.name, x, y }];
  });
}

const MAX_POINTS = 512;

// Keep real rows in source order including both endpoints and axis extrema.
// Evenly sample only the remaining rows, without interpolating observations.
function thin(points: Observation[]) {
  if (points.length <= MAX_POINTS) return points;
  const keep = new Set([points[0], points.at(-1)!]);
  for (const axis of ["x", "y"] as const) {
    let low = points[0],
      high = points[0];
    for (const point of points) {
      if (point[axis] < low[axis]) low = point;
      if (point[axis] > high[axis]) high = point;
    }
    keep.add(low);
    keep.add(high);
  }
  const available = points.length - keep.size;
  const slots = MAX_POINTS - keep.size;
  let offset = available / 2;
  return points.filter((point) => {
    if (keep.has(point)) return true;
    offset += slots;
    if (offset < available) return false;
    offset -= available;
    return true;
  });
}

// The CSV reader returns a frozen table. Cache the last pair per source so
// moving a model slider does not rescan up to 10,000 observations per frame.
const pairCache = new WeakMap<
  Table,
  { x: Column; y: Column; result: Omit<MeasurementSeries, "label"> }
>();

function observations(table: Table, x: Column, y: Column) {
  const cached = pairCache.get(table);
  if (cached?.x === x && cached.y === y) return cached.result;
  const rows: Observation[] = [];
  table.rows.forEach((cells, i) => {
    const a = cells[x.index],
      b = cells[y.index];
    if (!numericCell(a) || !numericCell(b)) return;
    // Sweeps use the input's base value and display absolute outputs in °C.
    const input = x.unit.absolute
      ? Number(a) + (x.unit.value - 1)
      : Number(a) * x.unit.value;
    const output = y.unit.absolute ? Number(b) : Number(b) * y.unit.value;
    if (Number.isFinite(input) && Number.isFinite(output))
      rows.push({ x: input, y: output, row: i + 1 });
  });
  const points = thin(rows);
  const invalid = table.rows.length - rows.length;
  const thinned = rows.length - points.length;
  const result = {
    points,
    ...(invalid || thinned
      ? { skipped: invalid + thinned, invalid, thinned }
      : {}),
    ...(!points.length
      ? {
          error:
            "No rows contain a finite numeric pair in the selected columns.",
        }
      : {}),
  };
  points.forEach(Object.freeze);
  Object.freeze(points);
  pairCache.set(table, { x, y, result });
  return result;
}

export function measurementSeries(
  page: Page,
  plot: Plot,
): MeasurementSeries | undefined {
  const source = plot.view?.measurements;
  if (source === undefined) return;
  const data = page.regions.find((r) => r.id === source?.dataset)?.data;
  const invalid = (error: string) => ({
    label: data?.name || "Measurements",
    points: [],
    error,
  });
  if (!data) return invalid("Choose an imported CSV source.");
  let table: Table;
  try {
    table = readCsv(data);
  } catch (e) {
    return invalid((e as Error).message);
  }
  const available = columns(table);
  const x = available.find((c) => c.index === source.xColumn);
  const y = available.find((c) => c.index === source.yColumn);
  if (!x || !y || x === y)
    return invalid(
      "Choose two distinct numeric columns with units in brackets, such as supply [V] and power [W].",
    );
  const p = project(page);
  if (
    !sameResponseUnits(x.unit, responseQuantity(p, plot.input)) ||
    !sameResponseUnits(y.unit, responseQuantity(p, plot.output))
  )
    return invalid(
      "Choose units compatible with the plot input and primary output.",
    );
  return {
    label: data.name + " · " + x.label + " / " + y.label,
    ...observations(table, x, y),
  };
}
