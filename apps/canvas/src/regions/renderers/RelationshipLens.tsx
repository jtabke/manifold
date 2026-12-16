import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowLeftRight,
  CornerUpLeft,
  GitFork,
  Network,
  X,
} from "lucide-react";
import type { CanvasGroup } from "../canvasScene";
import type { Page, Projection } from "../document";
import {
  lensDirections,
  relationshipLens,
  type LensDirection,
} from "../relationshipLens";
import { MathName } from "./MathLine";
import "../styles/relationshipLens.css";

const width = 196,
  height = 98,
  step = 266,
  pitch = 138,
  pad = 38;
const filters = {
  upstream: [ArrowLeft, "Upstream"],
  both: [ArrowLeftRight, "Both"],
  downstream: [ArrowRight, "Downstream"],
} as const;
type Graph = NonNullable<ReturnType<typeof relationshipLens>>;

function arrange(graph: Graph) {
  const rows = [graph, ...graph.rows];
  const columns = new Map<number, number>();
  let first = 0,
    last = 0,
    count = 1;
  const indexed = rows.map((row) => {
    const index = columns.get(row.level) ?? 0;
    columns.set(row.level, index + 1);
    first = Math.min(first, row.level);
    last = Math.max(last, row.level);
    count = Math.max(count, index + 1);
    return { row, index };
  });
  const nodes = indexed.map(({ row, index }) => ({
    ...row,
    x: pad + (row.level - first) * step,
    y: pad + (index + (count - columns.get(row.level)!) / 2) * pitch,
  }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = nodes.flatMap((to) =>
    to.sources.map((source) => {
      const from = byId.get(source)!;
      const x = from.x + width,
        y = from.y + height / 2;
      const end = to.x - 4,
        bottom = to.y + height / 2;
      // Bypass intervening cards above the columns for long links and cycles.
      const d =
        to.level - from.level === 1
          ? `M${x} ${y} C${x + 38} ${y} ${end - 38} ${bottom} ${end} ${bottom}`
          : `M${x} ${y} h18 V16 H${end - 16} V${bottom} H${end}`;
      return { from: source, to: to.id, d };
    }),
  );
  return {
    nodes,
    edges,
    width: pad * 2 + (last - first) * step + width,
    height: pad * 2 + (count - 1) * pitch + height,
  };
}

/** The worksheet stays mounted and inert. Even following a folded source in
 * another group changes only the dialog's history and scroll position. */
export function RelationshipLens({
  page,
  projection,
  groups,
  id,
  close,
  onViewChange,
}: {
  page: Page;
  projection: Projection;
  groups: readonly CanvasGroup[];
  id: string;
  close: () => void;
  onViewChange?: (view: { id: string; direction: LensDirection }) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    viewport = useRef<HTMLDivElement>(null);
  const marker = useId();
  const [history, setHistory] = useState<
    { id: string; direction: LensDirection }[]
  >([]);
  const [direction, setDirection] = useState<LensDirection>("both");
  const [current, select] = useState(id);
  const [active, highlight] = useState<string>();
  const graph = useMemo(() => {
    const result = relationshipLens(
      page,
      projection,
      groups,
      current,
      direction,
    );
    return result && arrange(result);
  }, [page, projection, groups, current, direction]);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    onViewChange?.({ id: current, direction });
  }, [current, direction, onViewChange]);
  useLayoutEffect(() => {
    // Going Back can disable the focused button. Keep Escape and other
    // shortcuts in the dialog instead of letting focus fall back to body.
    const modal = dialog.current!;
    if (
      !modal.contains(document.activeElement) ||
      document.activeElement?.matches(":disabled")
    ) {
      modal
        .querySelector<HTMLButtonElement>('[aria-pressed="true"]')
        ?.focus({ preventScroll: true });
    }
    const view = viewport.current;
    if (!view || !graph) return;
    const root = graph.nodes[0];
    view.scrollTo({
      left: root.x + (width - view.clientWidth) / 2,
      top: root.y + (height - view.clientHeight) / 2,
    });
  }, [graph]);
  const root = graph?.nodes[0];
  const back = history.at(-1);
  function navigate(next: string, filter: LensDirection, undo = false) {
    setHistory(
      undo ? history.slice(0, -1) : [...history, { id: current, direction }],
    );
    highlight(undefined);
    select(next);
    setDirection(filter);
  }
  return (
    <dialog
      ref={dialog}
      className="er-lens"
      aria-label="Relationship lens"
      data-canvas-controls=""
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <Network size={18} />
        <strong>Relationship lens</strong>
        <button
          disabled={!back}
          onClick={() => back && navigate(back.id, back.direction, true)}
        >
          <CornerUpLeft size={15} />
          Back
        </button>
        <div role="group" aria-label="Relationship direction">
          {lensDirections.map((key) => {
            const [Icon, label] = filters[key];
            return (
              <button
                key={key}
                aria-pressed={key === direction}
                onClick={() => {
                  highlight(undefined);
                  setDirection(key);
                }}
              >
                <Icon size={14} />
                {label}
              </button>
            );
          })}
        </div>
        <button aria-label="Close relationship lens" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="er-lens-viewport" ref={viewport}>
        {graph && (
          <div
            className="er-lens-map"
            style={{ width: graph.width, height: graph.height }}
          >
            <svg width={graph.width} height={graph.height} aria-hidden="true">
              <defs>
                <marker
                  id={marker}
                  markerWidth="6"
                  markerHeight="6"
                  refX="5"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0 0 L6 3 L0 6Z" fill="currentColor" />
                </marker>
              </defs>
              {graph.edges.map(({ from, to, d }) => (
                <path
                  key={JSON.stringify([from, to])}
                  d={d}
                  opacity={
                    active && active !== from && active !== to ? 0.16 : 1
                  }
                  stroke="currentColor"
                  strokeWidth="1.6"
                  fill="none"
                  markerEnd={`url(#${marker})`}
                />
              ))}
            </svg>
            {graph.nodes.map((node) => {
              const role = "role" in node ? node.role : "focus";
              const follow = role !== "focus" && role !== "plot";
              return (
                <button
                  key={node.id}
                  data-lens-id={node.id}
                  data-level={node.level}
                  aria-current={!node.level}
                  aria-disabled={!follow}
                  data-alert={!!node.error || node.pass === false}
                  title={[
                    node.group?.name,
                    projection.texts[node.id] || node.label,
                    node.error || node.value,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                  style={{
                    width,
                    height,
                    transform: `translate(${node.x}px, ${node.y}px)`,
                  }}
                  onMouseEnter={() => highlight(node.id)}
                  onMouseLeave={() => highlight(undefined)}
                  onFocus={() => highlight(node.id)}
                  onBlur={() => highlight(undefined)}
                  onClick={() => follow && navigate(node.id, "both")}
                >
                  <small>
                    <span>{node.group?.name ?? "Worksheet"}</span>
                    {node.shared && (
                      <b>
                        <GitFork size={12} /> Shared
                      </b>
                    )}
                  </small>
                  <strong>
                    {projection.statements.has(node.id) &&
                    node.pass === undefined ? (
                      <MathName name={node.label} />
                    ) : (
                      node.label
                    )}
                  </strong>
                  <span>{node.value || "Unavailable"}</span>
                  <i>{role}</i>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <footer>
        <strong aria-live="polite">
          {graph && root
            ? `${root.label} · ${graph.nodes.length - 1} related`
            : "Row unavailable"}
        </strong>
        <span>Arrows point to uses. Select a worksheet row to refocus.</span>
      </footer>
    </dialog>
  );
}
