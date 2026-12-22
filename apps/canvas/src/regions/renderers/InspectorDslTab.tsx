import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Play,
  RefreshCw,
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

/** Bidirectional Live System DSL (Code <-> Canvas) Studio Tab.
 * Exports live workspace state via `exportPageToDsl`, validates edits live via
 * `parseSystemDsl` with line-numbered diagnostics, and applies targeted semantic
 * patches back to the canvas via `onApplyDsl`. */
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

  const gutterRef = useRef<HTMLDivElement>(null);

  // Keep synced with live canvas edits when the user has no unsaved text edits
  useEffect(() => {
    if (!dirty) {
      setSource(canvasExport);
    }
  }, [canvasExport, dirty]);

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
