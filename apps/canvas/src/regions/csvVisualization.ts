import { numericCell, readCsv, type CsvData } from "./dataSources.ts";
import { CSV_KINDS, type CsvVisualization } from "./visualization.ts";

type Item = { x: number | string; y: number; row?: number; end?: number };
type Chart = {
  kind: CsvVisualization["kind"];
  xLabel: string;
  yLabel: string;
  totalRows: number;
  skipped: number;
  items: Item[];
};

function histogram(rows: string[][], column: number, count?: number) {
  const numbers = rows.flatMap((cells, index) =>
    numericCell(cells[column])
      ? [{ value: Number(cells[column]), row: index + 1 }]
      : [],
  );
  if (!numbers.length)
    throw Error("Choose a column with numeric measurements.");
  const values = numbers.map((p) => p.value);
  const min = Math.min(...values),
    max = Math.max(...values);
  let bins = count ?? (min === max ? 1 : Math.ceil(Math.sqrt(numbers.length)));
  // Give a constant series a single centered interval by default.
  const pad = min === max ? Math.abs(min) * 0.05 || 0.5 : 0;
  const low = min - pad,
    high = max + pad;
  const boundaries = () =>
    Array.from({ length: bins + 1 }, (_, i) =>
      i === bins ? high : low + ((high - low) * i) / bins,
    );
  let edges = boundaries();
  while (edges.some((edge, i) => i > 0 && edge <= edges[i - 1])) {
    if (count !== undefined)
      throw Error("Choose fewer bins for the available precision.");
    bins = Math.max(1, Math.floor(bins / 2));
    edges = boundaries();
  }
  const members = Array.from({ length: bins }, () => [] as number[]);
  for (const { value, row } of numbers) {
    // Search the actual published boundaries so observations exactly on a
    // rounded edge always belong to the same interval shown to the reader.
    let a = 0,
      b = bins;
    while (a + 1 < b) {
      const mid = (a + b) >> 1;
      if (value < edges[mid]) b = mid;
      else a = mid;
    }
    members[a].push(row);
  }
  return {
    skipped: rows.length - numbers.length,
    members,
    items: members.map((bin, i) => ({
      x: edges[i],
      end: edges[i + 1],
      y: bin.length,
    })),
  };
}

/** Values stay in their source column units. Never sort, synthesize or
 * interpolate a missing measurement. Row numbers match the source table. */
export function csvChartWithBins(
  data: CsvData,
  view: CsvVisualization,
): { chart: Chart; members?: number[][] } {
  const { rows, headers } = readCsv(data);
  if (
    !view ||
    typeof view !== "object" ||
    Array.isArray(view) ||
    Object.keys(view).some(
      (k) => !["kind", "xColumn", "yColumn", "bins"].includes(k),
    )
  )
    throw Error("Choose a CSV chart and its source columns.");
  const { kind, xColumn, yColumn, bins } = view;
  const validColumn = (v: unknown): v is number =>
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= 0 &&
    v < headers.length;
  if (!validColumn(xColumn))
    throw Error("Choose an existing horizontal column.");
  const base = { kind, xLabel: headers[xColumn], totalRows: rows.length };
  if (kind === "histogram") {
    if (yColumn !== undefined) throw Error("Histograms use one source column.");
    if (
      bins !== undefined &&
      (!Number.isInteger(bins) || bins < 1 || bins > 10000)
    )
      throw Error(
        "Use a whole bin count from 1 to 10,000 or leave it automatic.",
      );
    const { items, skipped, members } = histogram(rows, xColumn, bins);
    return { chart: { ...base, yLabel: "Count", skipped, items }, members };
  }
  if (!CSV_KINDS.includes(kind) || bins !== undefined)
    throw Error("Choose a chart type. Only histograms take a bin count.");
  if (!validColumn(yColumn)) throw Error("Choose an existing vertical column.");
  const items: Item[] = [];
  rows.forEach((cells, i) => {
    const x = cells[xColumn],
      y = cells[yColumn];
    if (!numericCell(y) || !(kind === "bar" ? x.trim() : numericCell(x)))
      return;
    items.push({ x: kind === "bar" ? x : Number(x), y: Number(y), row: i + 1 });
  });
  if (!items.length)
    throw Error(
      kind === "bar"
        ? "Choose labels paired with numeric values."
        : "Choose two columns with paired numeric values.",
    );
  return {
    chart: {
      ...base,
      yLabel: headers[yColumn],
      skipped: rows.length - items.length,
      items,
    },
  };
}

export function csvChart(data: CsvData, view: CsvVisualization): Chart {
  return csvChartWithBins(data, view).chart;
}

export function csvBinRows(
  data: CsvData,
  view: CsvVisualization,
  binIndex: number,
) {
  const { members } = csvChartWithBins(data, view);
  if (
    !members ||
    !Number.isInteger(binIndex) ||
    binIndex < 0 ||
    binIndex >= members.length
  )
    throw Error("Choose a histogram bin by its zero-based index.");
  return members[binIndex];
}
