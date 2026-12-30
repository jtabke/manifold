import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  BookmarkPlus,
  GripVertical,
  Link2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type * as f from "@manifold/foundation";
import type { Page, Point, RegionSession } from "../document";
import { useLayoutGesture } from "../interaction/useLayoutGesture";
import {
  addBlockVariant,
  applySystemDesign,
  createSystemWire,
  deleteSystemBlocks,
  deleteSystemWires,
  editSystemBlock,
  evaluateBlockSystem,
  evaluateDesignMatrix,
  removeBlockPort,
  saveSystemDesign,
  systemBlocks,
  systemDesigns,
  type BlockPort,
  type EvaluatedBlock,
  type SystemBlockEntry,
} from "../systemBlocks";
import "../styles/systemBlocks.css";

function SystemBlockCard({
  entry,
  evaluated,
  selected,
  wiringFrom,
  zoom,
  cancelVersion,
  onSelect,
  onMoveResize,
  onSelectVariant,
  onRenameVariant,
  onDeleteVariant,
  onUpdateLines,
  onAddVariant,
  onAddPort,
  onRemovePort,
  onPortClick,
  onTransform,
  onDelete,
}: {
  entry: SystemBlockEntry;
  evaluated: EvaluatedBlock | undefined;
  selected: boolean;
  wiringFrom: { blockId: string; portId: string } | null;
  zoom: number;
  cancelVersion: unknown;
  onSelect: () => void;
  onMoveResize: (next: { at: Point; width: number; height: number }) => void;
  onSelectVariant: (variantId: string) => void;
  onRenameVariant: (variantId: string, name: string) => void;
  onDeleteVariant: (variantId: string) => void;
  onUpdateLines: (lines: string[]) => void;
  onAddVariant: () => void;
  onAddPort: (port: BlockPort) => void;
  onRemovePort: (portId: string) => void;
  onPortClick: (portId: string, direction: "in" | "out") => void;
  onTransform: () => void;
  onDelete: () => void;
}) {
  const { block, view } = entry;
  const activeVariant =
    block.variants.find((v) => v.id === block.activeVariant) ??
    block.variants[0];
  const [expanded, setExpanded] = useState(false);
  const [renamingVariantId, setRenamingVariantId] = useState<string | null>(
    null,
  );
  const [renameText, setRenameText] = useState("");
  const [portName, setPortName] = useState("");
  const [portDir, setPortDir] = useState<"in" | "out">("out");
  const [portUnit, setPortUnit] = useState("");

  const layout = useLayoutGesture({
    geometry: {
      at: { x: view.x, y: view.y },
      width: block.width,
      height: block.height,
    },
    zoom,
    cancelVersion,
    minWidth: 200,
    maxWidth: 1200,
    minHeight: 110,
    maxHeight: 1200,
    cancel: () => {},
    complete: (next) => {
      if (
        next.at.x !== view.x ||
        next.at.y !== view.y ||
        next.width !== block.width ||
        next.height !== block.height
      ) {
        onMoveResize(next);
      }
    },
  });

  const inPorts = (evaluated?.ports ?? []).filter(
    (p) => p.port.direction === "in",
  );
  const outPorts = (evaluated?.ports ?? []).filter(
    (p) => p.port.direction === "out",
  );
  const hasFail =
    (evaluated?.gates.some((g) => !g.pass) ?? false) ||
    (evaluated?.errors.length ?? 0) > 0;

  return (
    <section
      className={`sb-block${selected ? " is-selected" : ""}${hasFail ? " has-fail" : ""}`}
      data-block-id={entry.id}
      aria-label={`System block: ${block.name}`}
      style={{
        left: layout.value.at.x,
        top: layout.value.at.y,
        width: layout.value.width,
        minHeight: layout.value.height,
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onPointerMove={layout.move}
      onPointerUp={layout.finish}
      onPointerCancel={layout.cancel}
      onLostPointerCapture={layout.cancel}
    >
      <header className="sb-block-head">
        <button
          type="button"
          className="sb-block-grip"
          aria-label="Move system block"
          onPointerDown={(e) => {
            onSelect();
            layout.start(e, false);
          }}
        >
          <GripVertical size={14} />
        </button>
        <span
          className="sb-block-title"
          onDoubleClick={() => setExpanded((v) => !v)}
          title="Double-click to edit block equations"
        >
          {block.name}
        </span>
        <span className="sb-block-fidelity">
          {activeVariant.fidelity === "linked"
            ? "Linked"
            : activeVariant.fidelity === "budget"
              ? "Budget"
              : "Modeled"}
        </span>
        <button
          type="button"
          className="sb-block-head-btn"
          aria-label="Edit block model"
          title="Toggle equations / budget editor"
          onClick={() => setExpanded((v) => !v)}
        >
          <Plus size={13} />
        </button>
        <button
          type="button"
          className="sb-block-head-btn"
          aria-label="Transform block with agent"
          title="Ask the agent to model or add variants to this block"
          onClick={onTransform}
        >
          <Sparkles size={13} />
        </button>
        <button
          type="button"
          className="sb-block-head-btn"
          aria-label="Delete system block"
          title="Delete block and incident wires"
          onClick={onDelete}
        >
          <Trash2 size={13} />
        </button>
      </header>

      <div className="sb-variants" role="tablist" aria-label="Block variants">
        {block.variants.map((variant) => {
          const isActive = variant.id === block.activeVariant;
          if (renamingVariantId === variant.id) {
            const commitRename = () => {
              const trimmed = renameText.trim();
              if (trimmed && trimmed !== variant.name) {
                onRenameVariant(variant.id, trimmed);
              }
              setRenamingVariantId(null);
            };
            return (
              <input
                key={variant.id}
                type="text"
                className="sb-variant-input"
                aria-label="Rename block variant"
                value={renameText}
                autoFocus
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => setRenameText(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") setRenamingVariantId(null);
                }}
              />
            );
          }
          return (
            <span
              key={variant.id}
              className={`sb-variant-chip${isActive ? " is-active" : ""}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className="sb-variant-tab-btn"
                title={
                  isActive
                    ? "Double-click to rename variant"
                    : `Switch to ${variant.name}`
                }
                onClick={() => onSelectVariant(variant.id)}
                onDoubleClick={() => {
                  setRenamingVariantId(variant.id);
                  setRenameText(variant.name);
                }}
              >
                {variant.name}
              </button>
              {isActive && block.variants.length > 1 && (
                <button
                  type="button"
                  className="sb-variant-del"
                  aria-label={`Delete variant ${variant.name}`}
                  title="Delete variant"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteVariant(variant.id);
                  }}
                >
                  <X size={9} />
                </button>
              )}
            </span>
          );
        })}
        <button
          type="button"
          className="sb-variant-chip"
          aria-label="Add block variant"
          title="Add a polymorphic variant sharing this block's ports"
          onClick={onAddVariant}
        >
          + Variant
        </button>
      </div>

      {evaluated &&
        (evaluated.boundSymbols.length > 0 || evaluated.linkedRegionId) && (
          <div className="sb-bound-bar">
            {evaluated.boundSymbols.length > 0 && (
              <span
                className="sb-bound-badge"
                title={`Bound from worksheet / operating corner: ${evaluated.boundSymbols.join(", ")}`}
              >
                ↪ {evaluated.boundSymbols.slice(0, 3).join(", ")}
                {evaluated.boundSymbols.length > 3 ? "…" : ""}
              </span>
            )}
            {evaluated.linkedRegionId && (
              <span
                className="sb-bound-badge"
                title={`Linked Level-2 model/region: ${evaluated.linkedRegionId}`}
              >
                <Link2 size={10} /> Linked model
              </span>
            )}
          </div>
        )}

      <div className="sb-ports-grid">
        <div className="sb-port-col">
          {inPorts.map(({ port, formatted }) => {
            const canDrop = !!wiringFrom && wiringFrom.blockId !== entry.id;
            return (
              <div key={port.id} className="sb-port-row">
                <button
                  type="button"
                  className={`sb-port-btn${canDrop ? " is-wiring" : ""}`}
                  data-port-id={port.id}
                  title={
                    canDrop
                      ? `Connect wire to ${port.name} (${port.unit})`
                      : `Input port ${port.name} (${port.unit})`
                  }
                  onClick={() => onPortClick(port.id, "in")}
                >
                  <span>→ {port.name}</span>
                  <span className="sb-port-val">{formatted}</span>
                </button>
                {expanded && (
                  <button
                    type="button"
                    className="sb-port-del"
                    aria-label={`Remove port ${port.name}`}
                    title={`Remove port ${port.name}`}
                    onClick={() => onRemovePort(port.id)}
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="sb-port-col">
          {outPorts.map(({ port, formatted }) => {
            const isSource =
              wiringFrom?.blockId === entry.id && wiringFrom.portId === port.id;
            return (
              <div key={port.id} className="sb-port-row">
                <button
                  type="button"
                  className={`sb-port-btn${isSource ? " is-wiring" : ""}`}
                  data-port-id={port.id}
                  title={`Click to wire output ${port.name} (${port.unit})`}
                  onClick={() => onPortClick(port.id, "out")}
                >
                  <span>{port.name} →</span>
                  <span className="sb-port-val">{formatted}</span>
                </button>
                {expanded && (
                  <button
                    type="button"
                    className="sb-port-del"
                    aria-label={`Remove port ${port.name}`}
                    title={`Remove port ${port.name}`}
                    onClick={() => onRemovePort(port.id)}
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {expanded && (
        <div
          className="sb-block-lines"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <textarea
            aria-label={`Equations for ${block.name} (${activeVariant.name})`}
            value={activeVariant.lines.join("\n")}
            onChange={(e) =>
              onUpdateLines(
                e.target.value
                  .split("\n")
                  .map((l) => l.trim())
                  .filter(Boolean),
              )
            }
            placeholder="e.g. P_out = 500 W&#10;T_j = 58 °C + Q_heat * 1.2 K/W&#10;T_j <= 125 °C"
          />
          <form
            className="sb-add-port-form"
            onSubmit={(e) => {
              e.preventDefault();
              const cleanName = portName.trim();
              if (!cleanName) return;
              onAddPort({
                id: `${portDir}-${cleanName}-${crypto.randomUUID().slice(0, 4)}`,
                name: cleanName,
                direction: portDir,
                unit: portUnit.trim() || "1",
              });
              setPortName("");
              setPortUnit("");
            }}
          >
            <input
              type="text"
              aria-label="New port name"
              placeholder="Port name (e.g. mass)"
              value={portName}
              onChange={(e) => setPortName(e.target.value)}
            />
            <select
              aria-label="New port direction"
              value={portDir}
              onChange={(e) => setPortDir(e.target.value as "in" | "out")}
            >
              <option value="in">in</option>
              <option value="out">out</option>
            </select>
            <input
              type="text"
              aria-label="New port unit"
              placeholder="Unit (kg)"
              value={portUnit}
              onChange={(e) => setPortUnit(e.target.value)}
            />
            <button type="submit" aria-label="Add port">
              + Port
            </button>
          </form>
        </div>
      )}

      {evaluated && evaluated.gates.length > 0 && (
        <div className="sb-block-gates">
          {evaluated.gates.map((g, i) => (
            <span
              key={i}
              className={`sb-gate-chip ${g.pass ? "is-pass" : "is-fail"}`}
            >
              {g.pass ? "PASS" : "FAIL"} · {g.raw}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

/** Interactive layer for Progressive System Blocks, Live Typed Wires, and the Design Matrix. */
export function CanvasBlockLayer({
  document,
  page,
  session,
  selected,
  zoom,
  setSelected,
  setCanvasSelection,
  setMessage,
  openAssistant,
}: {
  document: f.Document;
  page: Page;
  session: RegionSession;
  selected: string | undefined;
  zoom: number;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  setMessage: (text: string) => void;
  openAssistant: (
    at: Point,
    focus?: string[],
    question?: string,
    submit?: boolean,
  ) => boolean;
}) {
  const blocks = systemBlocks(document);
  const designs = systemDesigns(document);
  const [wiringFrom, setWiringFrom] = useState<{
    blockId: string;
    portId: string;
  } | null>(null);

  useEffect(() => {
    if (!wiringFrom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWiringFrom(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wiringFrom]);

  const evaluation = useMemo(
    () =>
      blocks.length ? evaluateBlockSystem(document, undefined, { page }) : null,
    [document, page, blocks.length],
  );
  const matrix = useMemo(
    () => (blocks.length ? evaluateDesignMatrix(document, page) : null),
    [document, page, blocks.length],
  );

  if (!blocks.length) return null;

  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const portAnchor = (blockId: string, portId: string, side: "in" | "out") => {
    const entry = blockById.get(blockId);
    if (!entry) return null;
    const list = entry.block.ports.filter((p) => p.direction === side);
    const idx = Math.max(
      0,
      list.findIndex((p) => p.id === portId),
    );
    return {
      x: side === "out" ? entry.view.x + entry.block.width : entry.view.x,
      y: entry.view.y + 84 + idx * 28,
    };
  };

  const matrixOrigin = {
    x: Math.min(...blocks.map((b) => b.view.x)),
    y: Math.max(...blocks.map((b) => b.view.y + b.block.height)) + 48,
  };

  const showMatrix =
    designs.length >= 1 || blocks.some((b) => b.block.variants.length > 1);

  const wiringSourceEntry = wiringFrom
    ? blockById.get(wiringFrom.blockId)
    : undefined;
  const wiringSourcePort = wiringSourceEntry?.block.ports.find(
    (p) => p.id === wiringFrom?.portId,
  );

  return (
    <>
      {wiringSourceEntry && wiringSourcePort && (
        <div
          className="sb-wiring-banner"
          role="status"
          style={{
            left: wiringSourceEntry.view.x,
            top: Math.max(8, wiringSourceEntry.view.y - 34),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span>
            Wiring <strong>{wiringSourceEntry.block.name}</strong>.
            {wiringSourcePort.name} → click an input port
          </span>
          <button
            type="button"
            aria-label="Cancel wiring"
            onClick={() => setWiringFrom(null)}
          >
            <X size={11} />
          </button>
        </div>
      )}
      <svg className="sb-wires-svg" aria-hidden="true">
        {(evaluation?.wires ?? []).map((w) => {
          const p1 = portAnchor(w.wire.fromBlock, w.wire.fromPort, "out");
          const p2 = portAnchor(w.wire.toBlock, w.wire.toPort, "in");
          if (!p1 || !p2) return null;
          const cx = (p1.x + p2.x) / 2;
          return (
            <path
              key={w.id}
              className={`sb-wire-path${w.status === "unit-mismatch" ? " is-mismatch" : w.status === "unresolved" ? " is-unresolved" : ""}`}
              d={`M ${p1.x} ${p1.y} C ${cx} ${p1.y}, ${cx} ${p2.y}, ${p2.x} ${p2.y}`}
            />
          );
        })}
      </svg>

      {(evaluation?.wires ?? []).map((w) => {
        const p1 = portAnchor(w.wire.fromBlock, w.wire.fromPort, "out");
        const p2 = portAnchor(w.wire.toBlock, w.wire.toPort, "in");
        if (!p1 || !p2) return null;
        return (
          <div
            key={`pill:${w.id}`}
            className={`sb-wire-pill${w.status === "unit-mismatch" ? " is-mismatch" : ""}`}
            data-wire-id={w.id}
            style={{ left: (p1.x + p2.x) / 2, top: (p1.y + p2.y) / 2 }}
            title={w.detail ?? `Live flow: ${w.formatted}`}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span>{w.formatted}</span>
            <button
              type="button"
              aria-label="Delete wire"
              onClick={() => deleteSystemWires(session, [w.id])}
            >
              <X size={10} />
            </button>
          </div>
        );
      })}

      {blocks.map((entry) => (
        <SystemBlockCard
          key={entry.id}
          entry={entry}
          evaluated={evaluation?.blocks.get(entry.id)}
          selected={selected === entry.id}
          wiringFrom={wiringFrom}
          zoom={zoom}
          cancelVersion={document}
          onSelect={() => {
            setSelected(entry.id);
            setCanvasSelection([entry.id]);
          }}
          onMoveResize={(next) => {
            try {
              editSystemBlock(session, entry, {
                at: next.at,
                block: { width: next.width, height: next.height },
              });
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onSelectVariant={(variantId) => {
            try {
              editSystemBlock(session, entry, {
                block: { activeVariant: variantId },
              });
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onRenameVariant={(variantId, name) => {
            try {
              const variants = entry.block.variants.map((v) =>
                v.id === variantId ? { ...v, name } : v,
              );
              editSystemBlock(session, entry, { block: { variants } });
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onDeleteVariant={(variantId) => {
            try {
              if (entry.block.variants.length <= 1) return;
              const variants = entry.block.variants.filter(
                (v) => v.id !== variantId,
              );
              const nextActive =
                entry.block.activeVariant === variantId
                  ? variants[0].id
                  : entry.block.activeVariant;
              editSystemBlock(session, entry, {
                block: { variants, activeVariant: nextActive },
              });
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onUpdateLines={(lines) => {
            try {
              const variants = entry.block.variants.map((v) =>
                v.id === entry.block.activeVariant
                  ? {
                      ...v,
                      fidelity:
                        v.fidelity === "linked"
                          ? ("linked" as const)
                          : ("equations" as const),
                      lines,
                    }
                  : v,
              );
              editSystemBlock(session, entry, { block: { variants } });
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onAddVariant={() => {
            try {
              const idx = entry.block.variants.length + 1;
              const active =
                entry.block.variants.find(
                  (v) => v.id === entry.block.activeVariant,
                ) ?? entry.block.variants[0];
              addBlockVariant(session, entry, {
                id: `v${idx}-${crypto.randomUUID().slice(0, 4)}`,
                name: `Variant ${idx}`,
                fidelity: active.fidelity,
                lines: [...active.lines],
                ...(active.linkedRegionId
                  ? { linkedRegionId: active.linkedRegionId }
                  : {}),
              });
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onAddPort={(port) => {
            try {
              editSystemBlock(session, entry, {
                block: { ports: [...entry.block.ports, port] },
              });
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onRemovePort={(portId) => {
            try {
              removeBlockPort(session, entry, portId);
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
          onPortClick={(portId, direction) => {
            if (direction === "out") {
              setWiringFrom((prev) =>
                prev?.blockId === entry.id && prev.portId === portId
                  ? null
                  : { blockId: entry.id, portId },
              );
              return;
            }
            if (wiringFrom && wiringFrom.blockId !== entry.id) {
              try {
                createSystemWire(session, {
                  fromBlock: wiringFrom.blockId,
                  fromPort: wiringFrom.portId,
                  toBlock: entry.id,
                  toPort: portId,
                });
                setWiringFrom(null);
              } catch (error) {
                setMessage((error as Error).message);
              }
            }
          }}
          onTransform={() => {
            openAssistant(
              { x: entry.view.x + entry.block.width + 20, y: entry.view.y },
              [entry.id],
              `Model or add a polymorphic variant for system block "${entry.block.name}" using canvasSystem (action: addVariant or updateBlock) with unit-checked equations and pass/fail gates.`,
              false,
            );
          }}
          onDelete={() => {
            deleteSystemBlocks(session, [entry.id]);
            if (selected === entry.id) setSelected(undefined);
          }}
        />
      ))}

      {showMatrix && matrix && (
        <section
          className="sb-matrix-card"
          data-design-matrix=""
          aria-label="Design comparison matrix"
          style={{ left: matrixOrigin.x, top: matrixOrigin.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <header className="sb-matrix-head">
            <span>Design Matrix ({matrix.columns.length})</span>
            <button
              type="button"
              className="sb-matrix-load"
              onClick={() => {
                const name = `Design ${designs.length + 1}`;
                saveSystemDesign(session, { name });
                setMessage(`Pinned "${name}" to the Design Matrix.`);
              }}
            >
              <BookmarkPlus size={11} style={{ marginRight: 4 }} />
              Pin Current Design
            </button>
          </header>
          <table className="sb-matrix-table">
            <thead>
              <tr>
                <th>KPI / Gate</th>
                {matrix.columns.map((col) => {
                  const saved = designs.find((d) => d.id === col.id);
                  return (
                    <th key={col.id}>
                      <div>
                        {col.name}{" "}
                        <small>
                          ({col.passingGates}/{col.totalGates})
                        </small>
                      </div>
                      {col.corners && col.corners.length > 1 && (
                        <div className="sb-corner-badges">
                          {col.corners.map((c) => (
                            <span
                              key={c.id}
                              className={`sb-corner-pill${c.passingGates < c.totalGates ? " is-fail" : ""}`}
                              title={`${c.name}: ${c.passingGates}/${c.totalGates} gates passing`}
                            >
                              {c.name}: {c.passingGates}/{c.totalGates}
                            </span>
                          ))}
                        </div>
                      )}
                      {saved && (
                        <button
                          type="button"
                          className="sb-matrix-load"
                          onClick={() => applySystemDesign(session, saved)}
                        >
                          Load
                        </button>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map((row) => (
                <tr
                  key={row.key}
                  className={
                    row.kind === "rollup" ? "sb-rollup-row" : undefined
                  }
                >
                  <td>
                    {row.kind === "rollup" ? `Σ ${row.label}` : row.label}
                  </td>
                  {row.cells.map((cell, idx) => (
                    <td key={idx}>
                      {row.kind === "gate" && cell.pass !== undefined ? (
                        <span
                          className={`sb-gate-chip ${cell.pass ? "is-pass" : "is-fail"}`}
                        >
                          {cell.formatted}
                        </span>
                      ) : (
                        <>
                          <span>{cell.formatted}</span>
                          {cell.deltaPct !== undefined && (
                            <span className="sb-delta">
                              {cell.deltaPct > 0 ? "+" : ""}
                              {cell.deltaPct}%
                            </span>
                          )}
                        </>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
