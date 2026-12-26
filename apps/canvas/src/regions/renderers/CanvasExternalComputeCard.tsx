import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  Cpu,
  Loader2,
  Play,
  XCircle,
} from "lucide-react";
import type { Page } from "../document";
import {
  evaluateExternalNodeStatus,
  type ExternalComputeNodeSpec,
  type ExternalNodeState,
} from "../externalCompute";
import { scenarioPage } from "../designScenarios";
import { withExternalReceipt } from "../externalComputeNode";
import { executeExternalCompute } from "../externalComputeClient";
import { readingUnit } from "../../notebook/math";
import { readingText, typesetUnit } from "../../notebook/numberFormat";
import { formatCompactNumber } from "../solverMath";
import {
  displayWorksheetValue,
  preferredWorksheetUnit,
  worksheetReading,
} from "../worksheetDisplayUnit";
import { externalReceiptFor, project } from "../worksheetProjection";

type Props = {
  page: Page;
  spec: ExternalComputeNodeSpec;
  onChangeSpec?: (next: ExternalComputeNodeSpec) => void;
  onTrace?: (regionId: string) => void;
};

const STATE_META: Record<
  ExternalNodeState,
  {
    label: string;
    color: string;
    bg: string;
    border: string;
    Icon: typeof CheckCircle2;
  }
> = {
  current: {
    label: "Current",
    color: "var(--canvas-success)",
    bg: "var(--canvas-success-tint)",
    border: "color-mix(in srgb, var(--canvas-success) 38%, transparent)",
    Icon: CheckCircle2,
  },
  stale: {
    label: "Stale",
    color: "var(--canvas-warning)",
    bg: "var(--canvas-warning-tint)",
    border: "color-mix(in srgb, var(--canvas-warning) 38%, transparent)",
    Icon: AlertTriangle,
  },
  uncomputed: {
    label: "Uncomputed",
    color: "var(--canvas-muted)",
    bg: "var(--canvas-surface-soft)",
    border: "var(--canvas-border)",
    Icon: CircleDashed,
  },
  unresolved: {
    label: "Unresolved",
    color: "var(--canvas-danger)",
    bg: "var(--canvas-danger-tint)",
    border: "color-mix(in srgb, var(--canvas-danger) 38%, transparent)",
    Icon: XCircle,
  },
};

export function CanvasExternalComputeCard({
  page,
  spec,
  onChangeSpec,
  onTrace,
}: Props) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string>("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const projection = useMemo(() => project(page), [page]);
  const status = useMemo(
    () => evaluateExternalNodeStatus(page, spec, projection),
    [page, spec, projection],
  );

  const receipt =
    externalReceiptFor(spec, status.currentKey) ?? spec.cachedReceipt;

  const inputEntries = useMemo(
    () =>
      Object.entries(spec.inputBindings ?? {}).sort(([a], [b]) =>
        a.localeCompare(b),
      ),
    [spec.inputBindings],
  );

  const outputEntries = useMemo(
    () =>
      Object.entries(spec.outputBindings ?? {}).sort(([a], [b]) =>
        a.localeCompare(b),
      ),
    [spec.outputBindings],
  );

  const optionEntries = useMemo(
    () =>
      Object.entries(spec.options ?? {})
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    [spec.options],
  );

  const unboundOutputs = useMemo(() => {
    const bound = new Set(Object.keys(spec.outputBindings ?? {}));
    return Object.entries(receipt?.outputs ?? {})
      .filter(([port]) => !bound.has(port))
      .sort(([a], [b]) => a.localeCompare(b));
  }, [receipt, spec.outputBindings]);

  const missingSet = useMemo(
    () => new Set(status.missingInputs),
    [status.missingInputs],
  );

  const regionById = useMemo(
    () => new Map(page.regions.map((r) => [r.id, r])),
    [page.regions],
  );

  const symbolName = (regionId: string) =>
    projection.statements.get(regionId)?.name ??
    regionById.get(regionId)?.label ??
    regionId;

  const badge = STATE_META[status.state];
  const BadgeIcon = badge.Icon;

  const handleRunAdapter = async () => {
    if (running || !onChangeSpec || status.state === "unresolved") return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError("");
    try {
      // Every operating corner needs its own result. The shown corner runs last
      // so that its result stays the latest one.
      let next = spec;
      const corners = [
        ...page.contexts.filter((c) => c.id !== page.active),
        ...page.contexts.filter((c) => c.id === page.active),
      ];
      const done = new Set<string>();
      for (const corner of corners) {
        const cornerPage = scenarioPage(page, corner.id);
        const at = evaluateExternalNodeStatus(cornerPage, spec);
        if (at.state === "unresolved" || done.has(at.currentKey)) continue;
        const response = await executeExternalCompute(
          {
            adapterId: spec.adapterId,
            adapterVersion: spec.adapterVersion,
            inputs: { ...at.resolvedInputs },
            ...(spec.options ? { options: spec.options } : {}),
            allowExecution: true,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (response.status !== "ok" || !response.outputs) {
          const message =
            response.diagnostics?.join(" ") ||
            `Adapter execution returned status "${response.status}".`;
          setError(
            page.contexts.length > 1 ? `${corner.label}: ${message}` : message,
          );
          return;
        }
        const scalarOutputs: Record<string, number> = {};
        for (const [portName, rawVal] of Object.entries(response.outputs)) {
          if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
            scalarOutputs[portName] = Object.is(rawVal, -0) ? 0 : rawVal;
          }
        }
        done.add(at.currentKey);
        next = withExternalReceipt(next, {
          requestKey: at.currentKey,
          adapterDigest: response.adapterDigest || "local-adapter",
          outputs: scalarOutputs,
          executedAt: new Date().toISOString(),
          elapsedMs: response.elapsedMs,
          ...(response.backend ? { backend: response.backend } : {}),
          ...(response.substituted
            ? { substituted: response.substituted }
            : {}),
        });
      }
      onChangeSpec(next);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setRunning(false);
      }
    }
  };

  const canRun = !!onChangeSpec && !running && status.state !== "unresolved";

  return (
    <div
      role="region"
      aria-label={`External compute adapter ${spec.adapterId}`}
      data-external-compute-card=""
      data-external-state={status.state}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        fontSize: 12,
        color: "var(--canvas-text)",
      }}
    >
      {/* Header: Adapter identity + status badge + explicit Run Adapter CTA */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
          paddingBottom: 8,
          borderBottom: "1px solid var(--canvas-border)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            minWidth: 0,
            flexWrap: "wrap",
          }}
        >
          <Cpu
            size={14}
            style={{ color: "var(--canvas-accent)", flexShrink: 0 }}
          />
          <code
            style={{
              fontWeight: 600,
              fontSize: 12.5,
              color: "var(--canvas-text)",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {spec.adapterId}
          </code>
          <span
            style={{
              fontSize: 11,
              color: "var(--canvas-muted)",
              padding: "1px 6px",
              borderRadius: 999,
              background: "var(--canvas-surface-soft)",
              border: "1px solid var(--canvas-border)",
            }}
          >
            v{spec.adapterVersion}
          </span>
          <span
            data-external-status={status.state}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11,
              fontWeight: 600,
              padding: "2px 8px",
              borderRadius: 999,
              color: badge.color,
              background: badge.bg,
              border: `1px solid ${badge.border}`,
            }}
          >
            <BadgeIcon size={12} />
            <span>{badge.label}</span>
          </span>
        </div>

        <button
          type="button"
          data-external-run=""
          disabled={!canRun}
          onClick={handleRunAdapter}
          title={
            !onChangeSpec
              ? "Read-only preview"
              : status.state === "unresolved"
                ? "Resolve missing upstream inputs before running"
                : "Explicitly execute external adapter with current SI inputs"
          }
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: "5px 10px",
            borderRadius: 7,
            fontSize: 12,
            fontWeight: 600,
            border: "1px solid var(--canvas-accent)",
            background: canRun
              ? "var(--canvas-accent-tint)"
              : "var(--canvas-surface-soft)",
            color: canRun ? "var(--canvas-accent)" : "var(--canvas-muted)",
            opacity: canRun ? 1 : 0.55,
            cursor: canRun ? "pointer" : "not-allowed",
          }}
        >
          {running ? <Loader2 size={13} /> : <Play size={12} />}
          <span>{running ? "Running…" : "Run Adapter"}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: "6px 8px",
            borderRadius: 6,
            fontSize: 11.5,
            color: "var(--canvas-danger)",
            background: "var(--canvas-danger-tint)",
            border:
              "1px solid color-mix(in srgb, var(--canvas-danger) 35%, transparent)",
          }}
        >
          {error}
        </div>
      )}

      {/* Adapter options strip */}
      {optionEntries.length > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
            alignItems: "center",
          }}
        >
          <span
            style={{
              fontSize: 10.5,
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              color: "var(--canvas-muted)",
              fontWeight: 600,
            }}
          >
            Options
          </span>
          {optionEntries.map(([key, value]) => (
            <span
              key={key}
              style={{
                fontSize: 11,
                padding: "1px 7px",
                borderRadius: 6,
                background: "var(--canvas-surface-soft)",
                border: "1px solid var(--canvas-border)",
                color: "var(--canvas-text)",
              }}
            >
              <span style={{ color: "var(--canvas-muted)" }}>{key} = </span>
              <code>{JSON.stringify(value)}</code>
            </span>
          ))}
        </div>
      )}

      {/* Bound Inputs list */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div
          style={{
            fontSize: 10.5,
            textTransform: "uppercase",
            letterSpacing: "0.05em",
            color: "var(--canvas-muted)",
            fontWeight: 600,
          }}
        >
          Bound Inputs ({inputEntries.length})
        </div>
        {inputEntries.length === 0 ? (
          <div style={{ color: "var(--canvas-muted)", fontSize: 11.5 }}>
            No input ports bound.
          </div>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 3,
              padding: "6px 8px",
              borderRadius: 8,
              background: "var(--canvas-surface)",
              border: "1px solid var(--canvas-border)",
            }}
          >
            {inputEntries.map(([portName, regionId]) => {
              const sym = symbolName(regionId);
              const missing = missingSet.has(portName);
              const siVal = status.resolvedInputs[portName];
              const st = projection.statements.get(regionId);
              const q = st ? projection.solved.values.get(st.name) : undefined;
              const region = regionById.get(regionId);
              const format = region?.numberFormat ?? page.numberFormat;
              const reading =
                !missing && q
                  ? worksheetReading(q, region?.displayUnit, format)
                  : undefined;
              const formattedDisplay = reading
                ? readingText(reading)
                : undefined;
              const preferredUnit =
                !missing && q
                  ? preferredWorksheetUnit(q, region?.displayUnit)
                  : undefined;
              const displayDiffersFromSi =
                !!q &&
                siVal !== undefined &&
                !!reading &&
                (preferredUnit
                  ? Math.abs(preferredUnit.fromBase(q.value) - siVal) >
                    1e-12 *
                      Math.max(
                        Math.abs(preferredUnit.fromBase(q.value)),
                        Math.abs(siVal),
                      )
                  : q.absolute || reading.unit !== typesetUnit(readingUnit(q)));

              return (
                <div
                  key={portName}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "2px 0",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      minWidth: 0,
                    }}
                  >
                    <code style={{ fontWeight: 600 }}>{portName}</code>
                    <ArrowRight
                      size={11}
                      style={{ color: "var(--canvas-muted)", flexShrink: 0 }}
                    />
                    {onTrace ? (
                      <button
                        type="button"
                        onClick={() => onTrace(regionId)}
                        style={{
                          padding: "1px 5px",
                          fontSize: 11.5,
                          color: "var(--canvas-accent)",
                          background: "transparent",
                          border: "none",
                        }}
                      >
                        @{sym}
                      </button>
                    ) : (
                      <span style={{ color: "var(--canvas-muted)" }}>
                        @{sym}
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontVariantNumeric: "tabular-nums",
                      textAlign: "right",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {missing ? (
                      <span
                        style={{
                          color: "var(--canvas-danger)",
                          fontWeight: 600,
                          fontSize: 11,
                        }}
                      >
                        Unresolved
                      </span>
                    ) : (
                      <span>
                        <strong>
                          {formattedDisplay ?? formatCompactNumber(siVal)}
                        </strong>
                        {formattedDisplay &&
                          siVal !== undefined &&
                          displayDiffersFromSi && (
                            <span
                              style={{
                                marginLeft: 5,
                                fontSize: 10.5,
                                color: "var(--canvas-muted)",
                              }}
                            >
                              (SI {formatCompactNumber(siVal)})
                            </span>
                          )}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bound Outputs table */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span
            style={{
              fontSize: 10.5,
              textTransform: "uppercase",
              letterSpacing: "0.05em",
              color: "var(--canvas-muted)",
              fontWeight: 600,
            }}
          >
            Bound Outputs ({outputEntries.length})
          </span>
          {status.state === "stale" && (
            <span style={{ fontSize: 10.5, color: "var(--canvas-warning)" }}>
              Cached receipt stale — click Run Adapter to refresh
            </span>
          )}
        </div>
        {outputEntries.length === 0 ? (
          <div style={{ color: "var(--canvas-muted)", fontSize: 11.5 }}>
            No output ports bound.
          </div>
        ) : (
          <div
            style={{
              borderRadius: 8,
              overflow: "hidden",
              background: "var(--canvas-surface)",
              border: "1px solid var(--canvas-border)",
            }}
          >
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 12,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid var(--canvas-border)",
                    color: "var(--canvas-muted)",
                    fontSize: 10.5,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                  }}
                >
                  <th style={{ textAlign: "left", padding: "5px 8px" }}>
                    Port
                  </th>
                  <th style={{ textAlign: "right", padding: "5px 8px" }}>
                    Cached Value
                  </th>
                  <th style={{ textAlign: "right", padding: "5px 8px" }}>
                    Target Symbol
                  </th>
                </tr>
              </thead>
              <tbody>
                {outputEntries.map(([portName, regionId]) => {
                  const sym = symbolName(regionId);
                  const cachedVal = receipt?.outputs[portName];
                  const region = regionById.get(regionId);
                  const st = projection.statements.get(regionId);
                  const baseQ = st
                    ? projection.solved.values.get(st.name)
                    : undefined;
                  const formattedOut =
                    cachedVal !== undefined
                      ? baseQ
                        ? displayWorksheetValue(
                            { ...baseQ, value: cachedVal },
                            region?.displayUnit,
                            region?.numberFormat ?? page.numberFormat,
                          )
                        : formatCompactNumber(cachedVal)
                      : "—";

                  return (
                    <tr
                      key={portName}
                      style={{
                        borderTop:
                          "1px solid color-mix(in srgb, var(--canvas-border) 55%, transparent)",
                      }}
                    >
                      <td style={{ padding: "5px 8px" }}>
                        <code style={{ fontWeight: 600 }}>{portName}</code>
                      </td>
                      <td
                        style={{
                          padding: "5px 8px",
                          textAlign: "right",
                          color:
                            cachedVal === undefined
                              ? "var(--canvas-muted)"
                              : status.state === "stale"
                                ? "var(--canvas-warning)"
                                : "var(--canvas-text)",
                          fontWeight: cachedVal !== undefined ? 600 : 400,
                        }}
                      >
                        {formattedOut}
                      </td>
                      <td style={{ padding: "5px 8px", textAlign: "right" }}>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            justifyContent: "flex-end",
                          }}
                        >
                          <ArrowRight
                            size={11}
                            style={{ color: "var(--canvas-muted)" }}
                          />
                          {onTrace ? (
                            <button
                              type="button"
                              onClick={() => onTrace(regionId)}
                              style={{
                                padding: "1px 4px",
                                fontSize: 11.5,
                                color: "var(--canvas-accent)",
                                background: "transparent",
                                border: "none",
                              }}
                            >
                              @{sym}
                            </button>
                          ) : (
                            <span style={{ color: "var(--canvas-muted)" }}>
                              @{sym}
                            </span>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Additional unbound outputs from cached receipt */}
      {unboundOutputs.length > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
            fontSize: 11,
            color: "var(--canvas-muted)",
          }}
        >
          {unboundOutputs.map(([portName, val]) => (
            <span
              key={portName}
              style={{
                padding: "1px 6px",
                borderRadius: 6,
                background: "var(--canvas-surface-soft)",
                border: "1px solid var(--canvas-border)",
              }}
            >
              <code>{portName}</code> = {formatCompactNumber(val)}
            </span>
          ))}
        </div>
      )}

      {/* Receipt provenance footer */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
          fontSize: 10.5,
          color: "var(--canvas-muted)",
          paddingTop: 4,
          borderTop:
            "1px solid color-mix(in srgb, var(--canvas-border) 55%, transparent)",
        }}
      >
        {receipt?.substituted && (
          <span
            role="note"
            data-external-substituted=""
            style={{ flexBasis: "100%", color: "var(--canvas-warning)" }}
          >
            Substitute used: {receipt.substituted}
          </span>
        )}
        <span>
          {receipt?.backend ? `${receipt.backend} · ` : ""}
          {receipt
            ? `Receipt ${receipt.requestKey.slice(0, 14)} · ${
                receipt.elapsedMs !== undefined
                  ? `${receipt.elapsedMs.toFixed(1)} ms`
                  : "cached"
              }`
            : "Manual approval required · Never auto-executes"}
        </span>
        <span>physicalValidity: not-assessed</span>
      </div>
    </div>
  );
}
