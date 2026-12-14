import type {
  IndexedAnalysis,
  planIndexedAnalysis,
} from "./indexedAnalysis.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import type { CsvBlock } from "./indexedCsvEngine.ts";
import type { IndexedInputs } from "./indexedInputs.ts";
import { prepareIndexedModel } from "./indexedModel.ts";
import {
  canonical,
  cell,
  prepareDerivedValues,
  type Value,
} from "./liveValues.ts";
import { createLookup, type LookupUnits } from "./lookup.ts";

export type PreparedRows = {
  append: (values: Value[]) => number[] | undefined;
  finish: () => void;
};
export type ReadLookup = (
  source: IndexedCsv,
  columns: number[],
) => AsyncIterable<CsvBlock>;
type Join = NonNullable<IndexedAnalysis["join"]>;

async function loadLookup(
  source: IndexedCsv,
  join: Join,
  keys: LookupUnits,
  read: ReadLookup,
) {
  const lookup = createLookup(join.method, keys, join.columns.length);
  // The key need not be visible and a visible key should only be read once.
  const scan = [...new Set([join.right, ...join.columns])];
  const positions = new Map(scan.map((c, i) => [c, i]));
  const projection = join.columns.map((c) => positions.get(c)!);
  const values: Value[] = [];
  let seen = 0;
  for await (const block of read(source, scan)) {
    const n = block.columns[0]?.length;
    if (
      !n ||
      block.first !== seen + 1 ||
      block.columns.length !== scan.length ||
      block.columns.some((column) => column.length !== n) ||
      seen + n > source.rows
    )
      throw Error(
        "The lookup CSV has an incomplete block. Refresh the source.",
      );
    for (let i = 0; i < n; i++) {
      const key = cell(block.columns[0][i]);
      seen++;
      if (key === null) continue;
      for (let j = 0; j < projection.length; j++)
        values[j] = cell(block.columns[projection[j]][i]);
      lookup.add(key, seen, values);
    }
  }
  if (seen !== source.rows)
    throw Error("The lookup CSV is incomplete. Refresh the source.");
  return lookup.finish();
}

/** Scope the index to a single scan. A linked driver with the same join
 * can reuse the immutable lookup, but has independent sequence state. */
export function indexedRows(read?: ReadLookup) {
  const lookups = new Map<string, Awaited<ReturnType<typeof loadLookup>>>();
  return async function prepare(
    analysis: IndexedAnalysis,
    { units, expressions, keys }: ReturnType<typeof planIndexedAnalysis>,
    inputs?: IndexedInputs,
  ): Promise<PreparedRows> {
    const { join, model } = analysis;
    const compiled = model && inputs?.model;
    if (model && !compiled) throw Error("The worksheet model is unavailable.");
    const predict =
      model && compiled && prepareIndexedModel(compiled, units[model.column]);
    let append: Awaited<ReturnType<typeof loadLookup>> | undefined;
    if (join) {
      const source = inputs?.lookup;
      if (!source || !read || !keys)
        throw Error("The lookup CSV is unavailable.");
      const key = JSON.stringify([
        source,
        join.right,
        join.method,
        join.columns,
        keys,
      ]);
      append = lookups.get(key);
      if (!append) {
        append = await loadLookup(source, join, keys, read);
        lookups.set(key, append);
      }
    }
    const first = units.length - expressions.length;
    const derive = prepareDerivedValues(
      units,
      first,
      expressions,
      compiled && new Map([[first - 1, canonical(compiled.result)]]),
    );
    return {
      append(values: Value[]) {
        const contributors = join && append?.(values, join.left);
        if (model && predict) values.push(predict(values[model.column]));
        derive.append(values);
        return contributors;
      },
      finish: () => derive.finish(analysis.group),
    };
  };
}
