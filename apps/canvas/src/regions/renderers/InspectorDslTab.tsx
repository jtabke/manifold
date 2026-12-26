import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileCode2,
  Play,
  RefreshCw,
  Upload,
} from "lucide-react";
import type { Page } from "../document";
import {
  exportPageToDsl,
  parseSystemDsl,
  SystemDslError,
  type DslDiagnostic,
  type ParsedSystemDsl,
} from "../systemDsl";

type Props = {
  page: Page;
  onApplyDsl?: (source: string) => {
    updated: string[];
    added: string[];
    unchanged: number;
  };
};

type ParseValidation =
  | { ok: true; parsed: ParsedSystemDsl; diagnostics: readonly DslDiagnostic[] }
  | { ok: false; parsed: null; diagnostics: readonly DslDiagnostic[] };

type FileSyncState = {
  enabled: boolean;
  filename: string | null;
  exists: boolean;
  mtimeMs: number | null;
  sha256: string | null;
};

type SyncFeedback = {
  kind: "ok" | "conflict" | "error";
  title: string;
  text: string;
};

const DSL_SYNC_STATUS_ENDPOINT = "/api/dsl-sync/status";
const DSL_SYNC_PULL_ENDPOINT = "/api/dsl-sync/pull";
const DSL_SYNC_PUSH_ENDPOINT = "/api/dsl-sync/push";
const AUTO_PULL_INTERVAL_MS = 2000;

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Bidirectional Live System DSL (Code <-> Canvas) Studio Tab.
 * Exports live workspace state via `exportPageToDsl`, validates edits live via
 * `parseSystemDsl` with line-numbered diagnostics, applies targeted semantic
 * patches back to the canvas via `onApplyDsl`, and optionally syncs with a
 * watched `.msys` file on disk via `/api/dsl-sync/*`. */
export function InspectorDslTab({ page, onApplyDsl }: Props) {
  const canvasExport = useMemo(() => {
    try {
      return exportPageToDsl(page);
    } catch (e) {
      return `# Export error: ${(e as Error).message}\n`;
    }
  }, [page]);

  const [source, setSource] = useState(canvasExport);
  const [dirty, setDirty] = useState(false);
  const [copied, setCopied] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // Live .msys file-watch sync state
  const [fileSync, setFileSync] = useState<FileSyncState>({
    enabled: false,
    filename: null,
    exists: false,
    mtimeMs: null,
    sha256: null,
  });
  const [lastSyncedSha256, setLastSyncedSha256] = useState<string | null>(null);
  const [autoApplyOnPull, setAutoApplyOnPull] = useState(true);
  const [autoPull, setAutoPull] = useState(false);
  const [syncBusy, setSyncBusy] = useState<"pull" | "push" | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<SyncFeedback | null>(null);

  const gutterRef = useRef<HTMLDivElement>(null);
  const lastSyncedShaRef = useRef<string | null>(null);
  const onApplyDslRef = useRef(onApplyDsl);
  onApplyDslRef.current = onApplyDsl;
  const canvasExportRef = useRef(canvasExport);
  canvasExportRef.current = canvasExport;
  const syncBusyRef = useRef<"pull" | "push" | null>(null);

  const setLastSyncedSha = useCallback((sha: string | null) => {
    lastSyncedShaRef.current = sha;
    setLastSyncedSha256(sha);
  }, []);

  const setSyncBusyState = useCallback((next: "pull" | "push" | null) => {
    syncBusyRef.current = next;
    setSyncBusy(next);
  }, []);

  // Keep synced with live canvas edits when the user has no unsaved text edits
  useEffect(() => {
    if (!dirty) {
      setSource(canvasExport);
    }
  }, [canvasExport, dirty]);

  // Discover opt-in file-watch sync on mount (silently ignore 404/network errors)
  useEffect(() => {
    const controller = new AbortController();
    const checkStatus = async () => {
      try {
        const resp = await fetch(DSL_SYNC_STATUS_ENDPOINT, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        if (!resp.ok || controller.signal.aborted) return;
        const json: unknown = await resp.json();
        if (
          controller.signal.aborted ||
          !isRecord(json) ||
          json.enabled !== true
        )
          return;
        const filename =
          typeof json.filename === "string" ? json.filename : null;
        const exists = json.exists === true;
        const mtimeMs = typeof json.mtimeMs === "number" ? json.mtimeMs : null;
        const sha256 = typeof json.sha256 === "string" ? json.sha256 : null;
        setFileSync({ enabled: true, filename, exists, mtimeMs, sha256 });
      } catch {
        // Static preview or endpoint unavailable: stay silent
      }
    };
    void checkStatus();
    return () => controller.abort();
  }, []);

  const performPull = useCallback(
    async (opts: { shouldApply: boolean; trigger: "manual" | "auto" }) => {
      if (syncBusyRef.current) return;
      setSyncBusyState("pull");
      try {
        const resp = await fetch(DSL_SYNC_PULL_ENDPOINT, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        let json: unknown = null;
        try {
          json = await resp.json();
        } catch {
          json = null;
        }
        if (!resp.ok || !isRecord(json) || typeof json.dsl !== "string") {
          const errMsg =
            isRecord(json) && typeof json.error === "string"
              ? json.error
              : `Pull failed (HTTP ${resp.status}).`;
          setSyncFeedback({
            kind: "error",
            title: "Pull Failed",
            text: errMsg,
          });
          return;
        }
        const pulledText = json.dsl;
        const pulledSha = typeof json.sha256 === "string" ? json.sha256 : null;
        const pulledMtime =
          typeof json.mtimeMs === "number" ? json.mtimeMs : null;
        const pulledName =
          typeof json.filename === "string" ? json.filename : null;

        setSource(pulledText);
        setLastSyncedSha(pulledSha);
        setFileSync((prev) => ({
          enabled: true,
          filename: pulledName ?? prev.filename,
          exists: true,
          mtimeMs: pulledMtime,
          sha256: pulledSha,
        }));

        if (opts.shouldApply && onApplyDslRef.current) {
          try {
            parseSystemDsl(pulledText);
            const res = onApplyDslRef.current(pulledText);
            setDirty(false);
            setApplyFeedback(null);
            setSyncFeedback({
              kind: "ok",
              title:
                opts.trigger === "auto"
                  ? "Auto-Pulled & Applied"
                  : "Pulled & Applied",
              text: `${res.added.length} added, ${res.updated.length} updated, ${res.unchanged} unchanged.`,
            });
          } catch (err) {
            setDirty(true);
            setSyncFeedback({
              kind: "error",
              title: "Pulled with Diagnostics",
              text:
                err instanceof Error
                  ? `Loaded disk file, but apply failed: ${err.message}`
                  : "Loaded disk file, but apply failed.",
            });
          }
        } else {
          setDirty(pulledText !== canvasExportRef.current);
          setApplyFeedback(null);
          setSyncFeedback({
            kind: "ok",
            title: "Pulled from Disk",
            text: `Loaded ${pulledName ?? "file"} into editor${pulledSha ? ` (#${pulledSha.slice(0, 8)})` : ""}.`,
          });
        }
      } catch (err) {
        setSyncFeedback({
          kind: "error",
          title: "Pull Failed",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setSyncBusyState(null);
      }
    },
    [setLastSyncedSha, setSyncBusyState],
  );

  // Poll /api/dsl-sync/status every 2s when Auto-Pull is enabled
  useEffect(() => {
    if (!fileSync.enabled || !autoPull) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || syncBusyRef.current) return;
      try {
        const resp = await fetch(DSL_SYNC_STATUS_ENDPOINT, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!resp.ok || cancelled) return;
        const json: unknown = await resp.json();
        if (
          !isRecord(json) ||
          json.enabled !== true ||
          cancelled ||
          syncBusyRef.current
        )
          return;
        const diskSha = typeof json.sha256 === "string" ? json.sha256 : null;
        const diskMtime =
          typeof json.mtimeMs === "number" ? json.mtimeMs : null;
        const diskExists = json.exists === true;
        setFileSync((prev) => ({
          ...prev,
          exists: diskExists,
          mtimeMs: diskMtime,
          sha256: diskSha,
        }));
        if (diskSha && diskSha !== lastSyncedShaRef.current) {
          await performPull({ shouldApply: true, trigger: "auto" });
        }
      } catch {
        // Ignore transient polling errors
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, AUTO_PULL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [fileSync.enabled, autoPull, performPull]);

  const handlePush = async () => {
    if (syncBusyRef.current) return;
    setSyncBusyState("push");
    try {
      const payload: { dsl: string; expectedSha256?: string } = {
        dsl: source,
      };
      if (lastSyncedShaRef.current !== null) {
        payload.expectedSha256 = lastSyncedShaRef.current;
      } else {
        // Without a prior pull/push, guard against overwriting an existing disk file.
        let diskExists = fileSync.exists;
        try {
          const statusResp = await fetch(DSL_SYNC_STATUS_ENDPOINT, {
            method: "GET",
            headers: { Accept: "application/json" },
            cache: "no-store",
          });
          if (statusResp.ok) {
            const statusJson: unknown = await statusResp.json();
            if (isRecord(statusJson) && statusJson.enabled === true) {
              diskExists = statusJson.exists === true;
            }
          }
        } catch {
          // Fall back to last observed fileSync.exists
        }
        if (diskExists) {
          payload.expectedSha256 = "";
        }
      }
      const resp = await fetch(DSL_SYNC_PUSH_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        cache: "no-store",
        body: JSON.stringify(payload),
      });
      let json: unknown = null;
      try {
        json = await resp.json();
      } catch {
        json = null;
      }
      if (resp.status === 409) {
        const currentSha =
          isRecord(json) && typeof json.currentSha256 === "string"
            ? json.currentSha256
            : null;
        if (currentSha) {
          setFileSync((prev) => ({
            ...prev,
            exists: true,
            sha256: currentSha,
          }));
        }
        setSyncFeedback({
          kind: "conflict",
          title: "409 Conflict: file changed on disk — Pull first",
          text: "Disk file was modified since your last sync. Pull the latest disk version before pushing so changes are not overwritten.",
        });
        return;
      }
      if (!resp.ok || !isRecord(json)) {
        const errMsg =
          isRecord(json) && typeof json.error === "string"
            ? json.error
            : `Push failed (HTTP ${resp.status}).`;
        setSyncFeedback({
          kind: "error",
          title: "Push Failed",
          text: errMsg,
        });
        return;
      }
      const newSha = typeof json.sha256 === "string" ? json.sha256 : null;
      const newMtime = typeof json.mtimeMs === "number" ? json.mtimeMs : null;
      const newName = typeof json.filename === "string" ? json.filename : null;
      setLastSyncedSha(newSha);
      setFileSync((prev) => ({
        enabled: true,
        filename: newName ?? prev.filename,
        exists: true,
        mtimeMs: newMtime,
        sha256: newSha,
      }));
      setSyncFeedback({
        kind: "ok",
        title: "Pushed to Disk",
        text: `Saved ${newName ?? fileSync.filename ?? "DSL file"}${newSha ? ` (#${newSha.slice(0, 8)})` : ""}.`,
      });
    } catch (err) {
      setSyncFeedback({
        kind: "error",
        title: "Push Failed",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncBusyState(null);
    }
  };

  const validation = useMemo<ParseValidation>(() => {
    try {
      const parsed = parseSystemDsl(source);
      return { ok: true, parsed, diagnostics: [] };
    } catch (err) {
      if (err instanceof SystemDslError) {
        return {
          ok: false,
          parsed: null,
          diagnostics:
            err.diagnostics.length > 0
              ? err.diagnostics
              : [
                  {
                    line: err.line,
                    column: err.column,
                    message: err.message,
                    sourceLine: err.sourceLine,
                  },
                ],
        };
      }
      return {
        ok: false,
        parsed: null,
        diagnostics: [
          {
            line: 0,
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  }, [source]);

  const errorLines = useMemo(() => {
    const s = new Set<number>();
    for (const d of validation.diagnostics) {
      if (d.line > 0) s.add(d.line);
    }
    return s;
  }, [validation.diagnostics]);

  const lineCount = useMemo(
    () => Math.max(1, source.split("\n").length),
    [source],
  );

  const handleRefresh = () => {
    setSource(canvasExport);
    setDirty(false);
    setApplyFeedback(null);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(source);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setApplyFeedback({
        kind: "error",
        text: "Clipboard access unavailable in this browser context.",
      });
    }
  };

  const handleApply = () => {
    if (!onApplyDsl || !validation.ok) return;
    try {
      const res = onApplyDsl(source);
      setDirty(false);
      setApplyFeedback({
        kind: "ok",
        text: `Applied patch: ${res.added.length} added, ${res.updated.length} updated, ${res.unchanged} unchanged.`,
      });
    } catch (err) {
      setApplyFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  return (
    <div className="ei-scroll" data-inspector-dsl="">
      <div className="ei-obj-banner">
        <Code2 size={14} />
        <div>
          <strong>System DSL (Code ↔ Canvas)</strong>
          <span>
            {validation.ok ? (
              <>
                <em data-pass="true">Valid</em> ·{" "}
                {validation.parsed.statements.length} eq ·{" "}
                {validation.parsed.subsystems.length} sub ·{" "}
                {validation.parsed.corners.length} corner
                {validation.parsed.corners.length === 1 ? "" : "s"}
              </>
            ) : (
              <em data-pass="false">
                {validation.diagnostics.length} diagnostic
                {validation.diagnostics.length === 1 ? "" : "s"}
              </em>
            )}
          </span>
        </div>
      </div>

      <div className="js-body" style={{ gap: 10 }}>
        {/* Live .msys File-Watch Sync Bar (shown only when server watch mode is enabled) */}
        {fileSync.enabled && (
          <section
            className="js-section"
            data-dsl-sync-bar=""
            style={{
              padding: "8px 10px",
              borderRadius: 10,
              border: "1px solid var(--canvas-border)",
              background: "var(--canvas-surface-soft)",
              gap: 6,
            }}
          >
            <div className="js-sec-head" style={{ gap: 6 }}>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  minWidth: 0,
                }}
              >
                <FileCode2 size={12} />
                <strong
                  style={{
                    fontSize: 11.5,
                    color: "var(--canvas-text)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={fileSync.filename ?? undefined}
                >
                  File Sync ({fileSync.filename ?? ".msys"})
                </strong>
              </span>
              {lastSyncedSha256 && (
                <small
                  className="ei-hint-muted"
                  style={{
                    fontFamily:
                      "ui-monospace, SFMono-Regular, Menlo, monospace",
                  }}
                  title={`Last synced SHA-256: ${lastSyncedSha256}`}
                >
                  #{lastSyncedSha256.slice(0, 8)}
                </small>
              )}
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                className="cl-try-btn"
                data-dsl-sync-pull=""
                disabled={syncBusy !== null}
                onClick={() =>
                  void performPull({
                    shouldApply: autoApplyOnPull,
                    trigger: "manual",
                  })
                }
                title="Load watched .msys file from disk into editor"
              >
                <Download size={11} />{" "}
                {syncBusy === "pull" ? "Pulling…" : "Pull"}
              </button>
              <button
                type="button"
                className="cl-try-btn"
                data-dsl-sync-push=""
                disabled={syncBusy !== null}
                onClick={() => void handlePush()}
                title="Write editor DSL to disk with optimistic SHA-256 lock"
              >
                <Upload size={11} /> {syncBusy === "push" ? "Pushing…" : "Push"}
              </button>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 10.5,
                  color: "var(--canvas-muted)",
                  cursor: "pointer",
                  marginLeft: "auto",
                }}
                title="Automatically apply pulled DSL to canvas on manual Pull"
              >
                <input
                  type="checkbox"
                  data-dsl-sync-auto-apply=""
                  checked={autoApplyOnPull}
                  onChange={(e) => setAutoApplyOnPull(e.target.checked)}
                />
                Auto-Apply
              </label>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 10.5,
                  color: "var(--canvas-muted)",
                  cursor: "pointer",
                }}
                title="Poll watched file every 2s and auto-pull & apply on disk changes"
              >
                <input
                  type="checkbox"
                  data-dsl-sync-auto-pull=""
                  checked={autoPull}
                  onChange={(e) => setAutoPull(e.target.checked)}
                />
                Auto-Pull
              </label>
            </div>

            {syncFeedback && (
              <div
                className="js-banner"
                data-status={
                  syncFeedback.kind === "ok" ? "already-feasible" : "infeasible"
                }
                data-dsl-sync-status={syncFeedback.kind}
              >
                {syncFeedback.kind === "ok" ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <AlertTriangle size={14} />
                )}
                <div>
                  <strong>{syncFeedback.title}</strong>
                  <small>{syncFeedback.text}</small>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Action Bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            className="cl-try-btn"
            data-dsl-refresh=""
            onClick={handleRefresh}
            title="Re-export current canvas workspace into DSL"
          >
            <RefreshCw size={11} /> Refresh
          </button>
          <button
            type="button"
            className="cl-try-btn"
            data-dsl-copy=""
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <>
                <Check size={11} /> Copied
              </>
            ) : (
              <>
                <Copy size={11} /> Copy
              </>
            )}
          </button>
          <button
            type="button"
            className="cl-solve-btn"
            data-dsl-apply=""
            disabled={!onApplyDsl || !validation.ok}
            onClick={handleApply}
            title={
              !onApplyDsl
                ? "Canvas patch handler unavailable"
                : !validation.ok
                  ? "Fix DSL syntax diagnostics before applying"
                  : "Apply semantic DSL patch to live canvas"
            }
          >
            <Play size={11} /> Apply Patch
          </button>
        </div>

        {/* Apply Status Banner */}
        {applyFeedback && (
          <div
            className="js-banner"
            data-status={
              applyFeedback.kind === "ok" ? "already-feasible" : "infeasible"
            }
            data-dsl-status={applyFeedback.kind}
          >
            {applyFeedback.kind === "ok" ? (
              <CheckCircle2 size={14} />
            ) : (
              <AlertTriangle size={14} />
            )}
            <div>
              <strong>
                {applyFeedback.kind === "ok" ? "Canvas Synced" : "Apply Failed"}
              </strong>
              <small>{applyFeedback.text}</small>
            </div>
          </div>
        )}

        {/* Line-Numbered Monospace Editor */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "34px 1fr",
            borderRadius: 10,
            overflow: "hidden",
            border: `1px solid ${
              validation.ok
                ? "rgba(148, 163, 184, 0.16)"
                : "color-mix(in srgb, var(--canvas-danger) 48%, transparent)"
            }`,
            background: "rgba(8, 11, 16, 0.9)",
            minHeight: 280,
            maxHeight: 420,
          }}
        >
          <div
            ref={gutterRef}
            aria-hidden="true"
            style={{
              overflow: "hidden",
              padding: "8px 6px 8px 4px",
              textAlign: "right",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 11,
              lineHeight: "17px",
              color: "var(--canvas-muted)",
              background: "rgba(15, 20, 29, 0.85)",
              borderRight: "1px solid rgba(148, 163, 184, 0.1)",
              userSelect: "none",
            }}
          >
            {Array.from({ length: lineCount }, (_, idx) => {
              const ln = idx + 1;
              const hasErr = errorLines.has(ln);
              return (
                <div
                  key={ln}
                  style={{
                    color: hasErr ? "var(--canvas-danger, #fb7185)" : undefined,
                    fontWeight: hasErr ? 700 : undefined,
                  }}
                >
                  {ln}
                </div>
              );
            })}
          </div>
          <textarea
            aria-label="System DSL source editor"
            data-dsl-editor=""
            spellCheck={false}
            value={source}
            onScroll={(e) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
            onChange={(e) => {
              setSource(e.target.value);
              setDirty(true);
              setApplyFeedback(null);
            }}
            style={{
              width: "100%",
              minHeight: 280,
              maxHeight: 420,
              resize: "vertical",
              padding: "8px 10px",
              margin: 0,
              border: "none",
              outline: "none",
              background: "transparent",
              color: "var(--canvas-text)",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 11,
              lineHeight: "17px",
              whiteSpace: "pre",
              overflow: "auto",
            }}
          />
        </div>

        {/* Live Line-Numbered Diagnostics */}
        {!validation.ok && (
          <section className="js-section" data-dsl-diagnostics="">
            <div className="js-sec-head">
              <span>Live Diagnostics</span>
            </div>
            {validation.diagnostics.map((d, idx) => (
              <div key={idx} className="js-iis-card">
                <div className="js-iis-pair">
                  <span className="js-dom-tag" data-dom="transient">
                    {d.line > 0 ? `L${d.line}` : "DSL"}
                    {d.column ? `:${d.column}` : ""}
                  </span>
                  <b>{d.message}</b>
                </div>
                {d.sourceLine && (
                  <small
                    style={{
                      fontFamily:
                        "ui-monospace, SFMono-Regular, Menlo, monospace",
                    }}
                  >
                    {d.sourceLine}
                  </small>
                )}
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
