import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import {
  ArrowLeft,
  ChevronRight,
  ScanLine,
  Pin,
  PinOff,
  X,
} from "lucide-react";
import { canvasXray, type XrayRow, type CanvasXray } from "../canvasXray";
import type { Page, Projection } from "../document";
import "../styles/canvasXray.css";

const selector =
  "[data-region-id],[data-plot-id],[data-model-id],[data-xray-source]";
function objectId(node: Element) {
  return (
    node.getAttribute("data-xray-source") ??
    node.getAttribute("data-region-id") ??
    node.getAttribute("data-plot-id") ??
    node.getAttribute("data-model-id")
  );
}

export function xrayTarget(target: Element) {
  const node = target.closest(selector);
  return node ? (objectId(node) ?? undefined) : undefined;
}

const groups = [
  ["check", "Checks"],
  ["output", "Outputs"],
  ["input", "Inputs"],
  ["equation", "Equations"],
  ["consumer", "Used by"],
  ["plot", "Plots"],
] as const;

// Highlight the existing rendered copies, including live readouts. Outlines
// follow zoom/scroll without measuring or moving any worksheet geometry.
function useHighlights(
  canvas: RefObject<HTMLDivElement | null>,
  focus?: CanvasXray,
) {
  useLayoutEffect(() => {
    const paper = canvas.current?.querySelector(".er-paper");
    if (!paper || !focus) return;
    const links = new Map(focus.rows.map((r) => [r.id, r]));

    const mark = (node: HTMLElement) => {
      const id = objectId(node);
      if (!id) return;
      const row = links.get(id);
      if (id !== focus.id && !row) return;
      node.dataset.xray = !row
        ? "root"
        : row.error || row.pass === null
          ? "unknown"
          : row.pass === false
            ? "failed"
            : row.role;
    };
    paper.querySelectorAll<HTMLElement>(selector).forEach(mark);
    const changes = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.matches(selector)) mark(node);
          node.querySelectorAll<HTMLElement>(selector).forEach(mark);
        }
      }
    });
    changes.observe(paper, { childList: true, subtree: true });
    return () => {
      changes.disconnect();
      for (const node of paper.querySelectorAll<HTMLElement>("[data-xray]"))
        delete node.dataset.xray;
    };
  }, [canvas, focus]);
}

function RelatedGroup({
  role,
  title,
  rows,
  follow,
}: {
  role: XrayRow["role"];
  title: string;
  rows: XrayRow[];
  follow: (id: string) => void;
}) {
  const [expanded, expand] = useState(false);
  if (!rows.length) return null;
  const direct = rows.filter((r) => r.direct);
  const preview = role === "equation" && direct.length ? direct : rows;
  const visible = expanded ? rows : preview.slice(0, 5);
  return (
    <div className="xr-group" data-role={role}>
      <h4>
        {title} <span>{rows.length}</span>
      </h4>
      {visible.map((row) => (
        <button
          key={row.id}
          data-xray-related={row.id}
          onClick={() => follow(row.id)}
          title={
            (row.direct ? "Direct" : "Indirect") +
            " · " +
            row.label +
            " · " +
            (row.error ?? row.value)
          }
        >
          <span>{row.label}</span>
          <b data-pass={row.pass ?? undefined}>
            {row.error ? "Unavailable" : row.value}
          </b>
          <ChevronRight size={12} />
        </button>
      ))}
      {(expanded || visible.length < rows.length) && (
        <button className="xr-more" onClick={() => expand(!expanded)}>
          {expanded
            ? "Show fewer"
            : "Show all " + rows.length + " " + title.toLowerCase()}
        </button>
      )}
    </div>
  );
}
export function CanvasXrayView({
  canvas,
  page,
  projection,
  initial,
  temporary,
  close,
}: {
  canvas: RefObject<HTMLDivElement | null>;
  page: Page;
  projection: Projection;
  initial?: string;
  temporary: boolean;
  close: () => void;
}) {
  const [path, setPath] = useState<string[]>(() => (initial ? [initial] : []));
  const [locked, lock] = useState(false);
  const [left, alignLeft] = useState(false);
  const id = path.at(-1);
  const focus = useMemo(
    () => (id ? canvasXray(page, projection, id) : undefined),
    [page, projection, id],
  );
  useHighlights(canvas, focus);
  useLayoutEffect(() => {
    const root = canvas.current;
    if (!root || (focus && (locked || path.length > 1))) return;
    const visit = (target: EventTarget | null) => {
      const node = target instanceof Element ? target.closest(selector) : null;
      if (!node || !root.contains(node)) return;
      const next = objectId(node);
      if (
        !next ||
        next === id ||
        (node.hasAttribute("data-region-id") &&
          (!projection.kinds[next] || projection.kinds[next] === "note"))
      )
        return;
      lock(false);
      setPath([next]);
      const rect = node.getBoundingClientRect(),
        viewport = root.getBoundingClientRect();
      alignLeft(
        rect.left + rect.width / 2 > viewport.left + viewport.width / 2,
      );
    };
    // Let the pointer cross other objects on the way to the card.
    let timer: number | undefined;
    let pending: string | undefined;
    const cancel = () => {
      window.clearTimeout(timer);
      pending = undefined;
    };
    const hover = (e: PointerEvent) => {
      const target = e.target;
      const next =
        !e.buttons && e.isPrimary && target instanceof Element
          ? xrayTarget(target)
          : undefined;
      if (pending === next) return;
      cancel();
      if (!next || next === id) return;
      if (!focus) return visit(target);
      pending = next;
      timer = window.setTimeout(() => {
        pending = undefined;
        visit(target);
      }, 120);
    };
    const select = (e: FocusEvent) => {
      cancel();
      visit(e.target);
    };
    const touch = (e: PointerEvent) => {
      if (e.pointerType === "touch") visit(e.target);
    };
    root.addEventListener("pointermove", hover, true);
    root.addEventListener("pointerleave", cancel);
    root.addEventListener("pointerdown", touch, true);
    root.addEventListener("focusin", select);
    return () => {
      cancel();
      root.removeEventListener("pointerleave", cancel);
      root.removeEventListener("pointermove", hover, true);
      root.removeEventListener("pointerdown", touch, true);
      root.removeEventListener("focusin", select);
    };
  }, [canvas, projection, locked, path.length, id, focus]);
  useLayoutEffect(() => {
    if (!id || id !== initial || !canvas.current) return;
    const root = canvas.current;
    const node = [...root.querySelectorAll(selector)].find(
      (n) => objectId(n) === id && n.getClientRects().length,
    );
    if (!node || path.length > 1) return;
    const rect = node.getBoundingClientRect(),
      viewport = root.getBoundingClientRect();
    alignLeft(rect.left + rect.width / 2 > viewport.left + viewport.width / 2);
  }, [canvas, id, initial, path.length]);
  const context = page.contexts.find((c) => c.id === page.active)?.label;
  const source = id && projection.texts[id];
  const checks = focus?.rows.filter((r) => r.role === "check") ?? [];
  const issues = checks.filter((r) => r.pass === false).length;
  const missing = checks.filter((r) => r.pass == null).length;
  const groupsByRole = useMemo(
    () =>
      groups
        .map(([role, title]) => ({
          role,
          title,
          rows:
            focus?.rows
              .filter((r) => r.role === role)
              .sort(
                (a, b) =>
                  Number(a.pass === true) - Number(b.pass === true) ||
                  Number(b.direct) - Number(a.direct),
              ) ?? [],
        }))
        .sort((a, b) => {
          // A definition's direct terms belong above remote assumptions.
          const priority = (g: typeof a) =>
            g.role === "check" || g.role === "output"
              ? 0
              : g.rows.some((r) => r.direct)
                ? 1
                : 2;
          return priority(a) - priority(b);
        }),
    [focus],
  );
  return (
    <div className="xr-host" data-left={left}>
      <section
        className="xr-card"
        aria-label="Canvas X-ray"
        data-xray-id={focus?.id}
        data-canvas-controls=""
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      >
        <header>
          {path.length > 1 ? (
            <button
              aria-label="Back in X-ray"
              onClick={() => setPath(path.slice(0, -1))}
            >
              <ArrowLeft size={16} />
            </button>
          ) : (
            <ScanLine size={16} />
          )}
          <strong>X-ray</strong>
          <span>Worksheet · {context}</span>
          {focus && !temporary && (
            <button
              aria-label={
                locked || path.length > 1 ? "Follow pointer" : "Hold X-ray"
              }
              title={
                locked || path.length > 1
                  ? "Follow pointer"
                  : "Hold this object while you move"
              }
              aria-pressed={locked || path.length > 1}
              onClick={() => {
                if (path.length > 1) {
                  setPath([focus.id]);
                  lock(false);
                } else lock(!locked);
              }}
            >
              {locked || path.length > 1 ? (
                <PinOff size={14} />
              ) : (
                <Pin size={14} />
              )}
            </button>
          )}
          <button aria-label="Close X-ray" onClick={close}>
            <X size={15} />
          </button>
        </header>
        {!focus ? (
          <p>
            Point at an input, equation, check, plot or model to see how it
            connects.
          </p>
        ) : (
          <>
            <div className="xr-summary">
              <h3>
                <span>{focus.label}</span>
                <b data-pass={focus.pass ?? undefined}>{focus.value}</b>
              </h3>
              {source && source !== focus.label && (
                <div className="xr-formula">{source}</div>
              )}
              {focus.error && <p role="status">{focus.error}</p>}
              {!!checks.length && (
                <div className="xr-status">
                  <span>
                    {checks.length} {checks.length === 1 ? "check" : "checks"}
                  </span>
                  <span data-pass={true}>
                    {checks.length - issues - missing} met
                  </span>
                  {issues > 0 && <span data-pass={false}>{issues} failed</span>}
                  {missing > 0 && <span>{missing} unresolved</span>}
                </div>
              )}
            </div>
            <div className="xr-scroll" key={focus.id}>
              {groupsByRole.map((group) => (
                <RelatedGroup
                  key={group.role}
                  {...group}
                  follow={(next) => setPath([...path, next])}
                />
              ))}
              {!focus.rows.length && <p>No related worksheet objects</p>}
            </div>
            <footer>
              {temporary
                ? "Release F8 to return"
                : locked
                  ? "Held · Unpin to follow the pointer"
                  : path.length > 1
                    ? "Following a dependency · Back to retrace"
                    : "Hover to inspect · Select a row to follow"}
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
