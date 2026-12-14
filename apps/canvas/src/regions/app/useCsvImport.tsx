import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Point, RegionSession } from "../document";
import type { IndexedCsv } from "../indexedCsv";
import { extractIndexedCsv } from "../indexedCsvExtract";
import {
  autoImportCsv,
  importIndexedCsv,
  readIndexedRows,
  removeIndexedCsv,
} from "../indexedCsvStore";
import {
  readCsvFileLink,
  saveCsvFileLink,
  workspaceFilePicker,
  type WorkspaceFileHandle,
} from "./workspaceFileLink";
import "../styles/csvImport.css";

type Target = { id: string; source: IndexedCsv };
type Progress = { file: File; bytes: number; controller: AbortController };

export function useCsvImport({
  session,
  workspace,
  scope,
  prepare,
  position,
  reveal,
  message,
}: {
  session: RegionSession;
  workspace: string;
  scope?: string;
  prepare: () => boolean;
  position: (at?: Point) => Point;
  reveal: (id: string) => void;
  message: (text: string) => void;
}) {
  const [jobs, setJobs] = useState<Progress[]>([]);
  const active = useRef(new Set<AbortController>());
  const fallback = useRef<HTMLInputElement>(null);
  const pending = useRef<
    { target?: Target; version: RegionSession["document"] } | undefined
  >(undefined);
  useEffect(() => {
    const running = active.current;
    return () => running.forEach((c) => c.abort());
  }, []);
  function report(error: unknown) {
    if ((error as Error)?.name !== "AbortError")
      message((error as Error)?.message || "Could not read this CSV.");
  }
  async function load(
    file: File,
    point?: Point,
    link?: { target?: Target; handle?: WorkspaceFileHandle },
  ) {
    if (!prepare()) return;
    const controller = new AbortController();
    const documentId = session.document.document;
    const target = link?.target;
    let unused: IndexedCsv | undefined;
    try {
      if (!/\.csv$/i.test(file.name)) throw Error("Choose a CSV file.");
      const at = target ? undefined : position(point);
      active.current.add(controller);
      setJobs((current) => [...current, { file, bytes: 0, controller }]);
      const progress = (bytes: number) =>
        setJobs((current) =>
          current.map((job) =>
            job.controller === controller ? { ...job, bytes } : job,
          ),
        );
      const result = await (link ? importIndexedCsv : autoImportCsv)(
        file,
        controller.signal,
        progress,
      );
      if ("key" in result) unused = result;
      controller.signal.throwIfAborted();
      if (session.document.document !== documentId)
        throw Error(
          "The canvas changed while importing. Choose the CSV again.",
        );
      if ("csv" in result) {
        reveal(session.importData(result.name, result.csv, at!, scope));
        return;
      }
      let id: string;
      if (target) {
        id = target.id;
        if (
          result.digest === target.source.digest &&
          result.name === target.source.name &&
          (await readIndexedRows(target.source, 1, 1, [0]).then(
            () => true,
            () => false,
          ))
        ) {
          // Keep the active revision and discard the redundant import. A missing
          // local snapshot must still be replaced even if the digest matches.
          controller.signal.throwIfAborted();
          if (
            session.state.regions.find((r) => r.id === id)?.indexedCsv?.key !==
            target.source.key
          )
            throw Error("This CSV source changed. Refresh it again.");
          message("CSV is up to date.");
          return;
        }
        session.refreshIndexedCsv(id, target.source.key, result);
      } else id = session.importIndexedCsv(result, at!, scope);
      unused = undefined;
      if (link?.handle)
        void saveCsvFileLink(workspace, result.key, link.handle).catch(() =>
          message("CSV saved locally. Choose the file again when refreshing."),
        );
      if (!target) reveal(id);
      else
        message(
          result.digest === target.source.digest
            ? "Source reconnected. The CSV contents match."
            : "CSV refreshed. Existing worksheet extracts keep their original values.",
        );
    } catch (error) {
      if (!controller.signal.aborted) report(error);
    } finally {
      if (unused) void removeIndexedCsv(unused).catch(() => {});
      active.current.delete(controller);
      setJobs((current) =>
        current.filter((job) => job.controller !== controller),
      );
    }
  }

  async function choose(target?: Target) {
    const version = session.document;
    const pickFallback = () => {
      pending.current = { target, version };
      fallback.current?.click();
    };
    try {
      let handle: WorkspaceFileHandle | undefined;
      if (target) {
        handle = await readCsvFileLink(workspace, target.source.key).catch(
          () => undefined,
        );
        if (!handle) return pickFallback();
        if (
          handle.requestPermission &&
          (await handle.requestPermission({ mode: "read" })) !== "granted"
        )
          return pickFallback();
      } else {
        const pick = workspaceFilePicker();
        if (!pick) return pickFallback();
        [handle] = await pick({
          types: [
            {
              description: "CSV measurements",
              accept: { "text/csv": [".csv"] },
            },
          ],
        });
      }
      if (!handle) return;
      const file = await handle.getFile();
      if (session.document !== version)
        throw Error("The canvas changed. Choose the CSV again.");
      await load(file, undefined, { target, handle });
    } catch (error) {
      if (
        [
          "NotFoundError",
          "NotAllowedError",
          "SecurityError",
          "NotSupportedError",
        ].includes((error as Error).name)
      )
        pickFallback();
      else report(error);
    }
  }
  async function extract(
    id: string,
    start: number,
    count: number,
    columns: number[],
  ) {
    if (!prepare()) return;
    const version = session.document;
    try {
      const source = session.state.regions.find((r) => r.id === id)?.indexedCsv;
      if (!source) throw Error("Choose an indexed CSV source.");
      const data = await extractIndexedCsv(source, start, count, columns);
      if (session.document !== version)
        throw Error("The canvas changed. Choose the range again.");
      reveal(
        session.importData(data.name, data.csv, position(), scope, data.origin),
      );
    } catch (error) {
      report(error);
    }
  }
  const controls = (
    <>
      <input
        hidden
        type="file"
        accept=".csv,text/csv"
        aria-label="Link CSV file"
        ref={fallback}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0],
            choice = pending.current;
          e.currentTarget.value = "";
          pending.current = undefined;
          if (!file || !choice) return;
          if (session.document !== choice.version)
            return message("The canvas changed. Choose the CSV again.");
          void load(file, undefined, { target: choice.target });
        }}
      />
      {!!jobs.length && (
        <div className="csv-imports" aria-label="CSV imports">
          {jobs.map(({ file, bytes, controller }, i) => (
            <div key={i} role="status">
              <span title={file.name}>Reading {file.name}</span>
              <progress
                aria-label={"Importing " + file.name}
                max={Math.max(file.size, 1)}
                value={bytes}
              />
              <span>{Math.round((100 * bytes) / Math.max(file.size, 1))}%</span>
              <button
                aria-label={"Cancel import " + file.name}
                onClick={() => controller.abort()}
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
  return { controls, load, choose, extract };
}
