/** Budget the rectangular work of a table independently of the encoded CSV
 * size. Count one slot per value, four for the row index/array and provenance,
 * and reserve a visible page per column. This is a projection cost estimate,
 * not a measurement of browser heap size. */
export const CSV_PAGE_ROWS = 40;
export const CSV_WORK_SLOTS = 250_000;
export function fitsCsvTable(rows: number, columns: number) {
  return rows * (columns + 4) + columns * CSV_PAGE_ROWS <= CSV_WORK_SLOTS;
}

/** Validate coordinates even when only a pinned reference is present.
 * The owner separately checks the actual source row, column and raw value. */
export function possibleCsvCell(row: unknown, column: unknown) {
  return (
    typeof row === "number" &&
    typeof column === "number" &&
    Number.isSafeInteger(row) &&
    Number.isSafeInteger(column) &&
    row >= 0 &&
    column >= 0 &&
    fitsCsvTable(row + 1, column + 1)
  );
}
