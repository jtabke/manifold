import { MAX_CANVAS_LOCAL_BYTES } from "./app/canvasStorageBudget.ts";
import { fitsCsvTable } from "./csvCapacity.ts";
import { readCsv, type CsvData } from "./dataSources.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import { readIndexedRows } from "./indexedCsvStore.ts";

const encode = (row: string[]) =>
  row
    .map((raw) =>
      /[",\r\n]/.test(raw) ? '"' + raw.replaceAll('"', '""') + '"' : raw,
    )
    .join(",");

/** Copy a rectangular slice into the ordinary portable CSV workflow. */
export async function extractIndexedCsv(
  source: IndexedCsv,
  start: number,
  count: number,
  columns: number[],
  read = readIndexedRows,
): Promise<CsvData> {
  if (
    !Number.isSafeInteger(start) ||
    start < 1 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > source.rows - start + 1 ||
    !Array.isArray(columns) ||
    !columns.length ||
    new Set(columns).size !== columns.length ||
    columns.some(
      (c) => !Number.isSafeInteger(c) || c < 0 || c >= source.headers.length,
    )
  )
    throw Error("Select a range of source rows and distinct columns.");
  if (!fitsCsvTable(count, columns.length))
    throw Error(
      "Select a smaller range of rows or columns for this worksheet table.",
    );
  // UTF-8 and CSV quoting can only add bytes. Stop before accumulating a
  // slice that cannot fit even an empty workspace. The session checks the exact edit.
  const rows = await read(
    source,
    start,
    count,
    columns,
    MAX_CANVAS_LOCAL_BYTES,
  );
  if (rows.length !== count || rows.some((r) => r.length !== columns.length))
    throw Error(
      "The selected source rows are unavailable. Refresh the CSV and retry.",
    );
  const suffix = " · rows " + start + "–" + (start + count - 1);
  const data = {
    name: source.name.slice(0, 160 - suffix.length) + suffix,
    csv: [
      encode(columns.map((i) => source.headers[i])),
      ...rows.map(encode),
    ].join("\n"),
    origin: {
      name: source.name,
      digest: source.digest,
      start,
      columns: [...columns],
    },
  };
  if (readCsv(data).rows.length !== count)
    throw Error(
      "The selection ends in an empty record. Include a nonempty column or adjust the range.",
    );
  return data;
}
