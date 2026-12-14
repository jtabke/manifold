/** A local immutable source. The portable document never carries a file handle. */
export type IndexedCsv = {
  key: string;
  name: string;
  bytes: number;
  rows: number;
  headers: string[];
  digest: string;
};
/** One-based inclusive record range and zero-based columns. */
export type IndexedCsvView = {
  x: number;
  y: number;
  start: number;
  end: number;
};
export type CsvOrigin = Pick<IndexedCsv, "name" | "digest"> & {
  start: number;
  columns: number[];
};

function exact(value: object, keys: string[]) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}
function identity(source: Pick<IndexedCsv, "name" | "digest">) {
  return (
    typeof source.name === "string" &&
    source.name.trim() &&
    source.name.length <= 160 &&
    typeof source.digest === "string" &&
    /^[a-f0-9]{64}$/.test(source.digest)
  );
}
function index(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}
export function validateIndexedCsv(source: IndexedCsv) {
  if (
    !exact(source, ["key", "name", "bytes", "rows", "headers", "digest"]) ||
    !identity(source) ||
    typeof source.key !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      source.key,
    ) ||
    !index(source.rows) ||
    !source.rows ||
    !index(source.bytes) ||
    source.bytes < source.rows ||
    !Array.isArray(source.headers) ||
    !source.headers.length ||
    source.headers.some(
      (h) => typeof h !== "string" || !h.trim() || h.length > 100,
    ) ||
    new Set(source.headers).size !== source.headers.length
  )
    throw Error("Invalid indexed CSV source.");
}
export function validateIndexedCsvView(
  source: IndexedCsv,
  view: IndexedCsvView,
) {
  if (
    !exact(view, ["x", "y", "start", "end"]) ||
    ![view.x, view.y].every((c) => index(c) && c < source.headers.length) ||
    !index(view.start) ||
    view.start < 1 ||
    !index(view.end) ||
    view.end < view.start ||
    view.end > source.rows
  )
    throw Error(
      "Choose existing columns and an inclusive row range within this CSV.",
    );
}
export function validateCsvOrigin(origin: CsvOrigin, width: number) {
  if (
    !exact(origin, ["name", "digest", "start", "columns"]) ||
    !identity(origin) ||
    !index(origin.start) ||
    !origin.start ||
    !Array.isArray(origin.columns) ||
    origin.columns.length !== width ||
    new Set(origin.columns).size !== width ||
    !origin.columns.every(index)
  )
    throw Error("Invalid CSV extraction source.");
}
