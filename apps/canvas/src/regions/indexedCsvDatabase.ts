/** A file's manifest is committed last. Its random key is never reused, so a
 * page or a plot cannot mix blocks across a refresh or a concurrent import. */
import type { IndexedCsv } from "./indexedCsv.ts";
import type { CsvBlock } from "./indexedCsvEngine.ts";

const databaseName = "manifold.indexed-csv.v1";
const manifests = "manifests",
  columns = "columns";
const unavailable = () =>
  Error("This CSV is unavailable in this browser. Relink its source file.");

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") throw unavailable();
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(manifests);
      request.result.createObjectStore(columns);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function commit(db: IDBDatabase, write: (transaction: IDBTransaction) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([manifests, columns], "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error("Could not save CSV data."));
    try {
      write(tx);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}
function get<T>(store: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
  return new Promise<T>((resolve, reject) => {
    const request = store.get(key);
    request.onerror = () => reject(request.error);
    request.onsuccess = () =>
      request.result === undefined
        ? reject(unavailable())
        : resolve(request.result);
  });
}

export async function deleteCsvBlocks(key: string) {
  const db = await open();
  try {
    await commit(db, (tx) => {
      tx.objectStore(manifests).delete(key);
      tx.objectStore(columns).delete(IDBKeyRange.bound([key], [key, []]));
    });
  } finally {
    db.close();
  }
}

export async function csvWriter(key: string) {
  const db = await open();
  return {
    // Index by last row so a range lookup lands on the block containing the
    // requested row, even when large text fields shorten individual blocks.
    append: ({ first, columns: values }: CsvBlock) =>
      commit(db, (tx) => {
        const store = tx.objectStore(columns);
        values.forEach((cells, i) =>
          store.add({ first, cells }, [key, i, first + cells.length - 1]),
        );
      }),
    publish: (source: IndexedCsv) =>
      commit(db, (tx) => tx.objectStore(manifests).add(source, key)),
    close: () => db.close(),
  };
}

export async function* scanCsv(
  source: IndexedCsv,
  start: number,
  end: number,
  selected: number[],
): AsyncGenerator<CsvBlock> {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 1 ||
    start > end ||
    end > source.rows ||
    !selected.length ||
    selected.some(
      (c) => !Number.isSafeInteger(c) || c < 0 || c >= source.headers.length,
    )
  )
    throw Error("Choose existing CSV columns and a valid row range.");
  const db = await open();
  try {
    const manifest = await get<IndexedCsv>(
      db.transaction(manifests).objectStore(manifests),
      source.key,
    );
    if (
      manifest.key !== source.key ||
      manifest.name !== source.name ||
      manifest.digest !== source.digest ||
      manifest.rows !== source.rows ||
      manifest.bytes !== source.bytes ||
      manifest.headers.length !== source.headers.length ||
      manifest.headers.some((h, i) => h !== source.headers[i])
    )
      throw unavailable();

    for (let row = start; row <= end; ) {
      const store = db.transaction(columns).objectStore(columns);
      const parts = await Promise.all(
        selected.map((c) =>
          get<{ first: number; cells: string[] }>(
            store,
            IDBKeyRange.bound([source.key, c, row], [source.key, c, Infinity]),
          ),
        ),
      );
      const { first, cells } = parts[0];
      if (
        !Number.isSafeInteger(first) ||
        first < 1 ||
        first > row ||
        first + cells.length <= row ||
        parts.some((p) => p.first !== first || p.cells.length !== cells.length)
      )
        throw unavailable();
      yield { first, columns: parts.map((p) => p.cells) };
      row = first + cells.length;
    }
  } finally {
    db.close();
  }
}
