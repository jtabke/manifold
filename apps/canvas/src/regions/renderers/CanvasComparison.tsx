import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Box, Maximize, Minus, Plus, X } from "lucide-react";
import type { Artifact } from "../artifacts";
import type { Camera, CanvasScene } from "../canvasScene";
import type { drawingGeometry } from "../drawingGeometry";
import { project, type Page } from "../document";
import { modelChecks, modelParent, worksheetMemberId } from "../models";
import { plotMath } from "../plotMath";
import { frameBounds, touches, type CanvasFrame } from "../selection";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { worksheetReadout } from "../worksheetReadout";
import { responseQuantity } from "../responsePlot";
import { useFrameTask } from "../interaction/frameTask";
import {
  CANVAS_ZOOM_SPEEDS,
  type CanvasZoomSpeed,
} from "../interaction/canvasZoomSpeed";
import { MathLine, MathName } from "./MathLine";
import { EquationSubstitution } from "./EquationSubstitution";
import { MarkView } from "./DrawingMarks";
import { ReferencedNote } from "./ReferencedNote";
import { ComparisonPlot } from "./ComparisonPlot";
import "../styles/canvasComparison.css";

type Props = {
  name: string;
  scope?: string;
  camera: Camera;
  page: Page;
  scene: CanvasScene;
  frames: readonly CanvasFrame[];
  artifacts: readonly Artifact[];
  drawing: ReturnType<typeof drawingGeometry>;
  selected?: string;
  preview?: boolean;
  zoomSpeed?: CanvasZoomSpeed;
  onEdit: (id: string) => void;
  onCamera: (camera: Camera) => void;
  onSwap: () => void;
  onClose: () => void;
};

const clamp = (n: number) => Math.max(0.1, Math.min(2, n));
const noop = () => {};

/** A second viewport on the same accepted or preview projection. It owns no
 * writable session, active editor, document history or computation runtime. */
export function CanvasComparison({
  name,
  scope,
  camera,
  page,
  scene,
  frames,
  artifacts,
  drawing,
  selected,
  preview,
  zoomSpeed = "standard",
  onEdit,
  onCamera,
  onSwap,
  onClose,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const drag = useRef<
    { pointer: number; x: number; y: number; camera: Camera } | undefined
  >(undefined);
  const pending = useRef(camera);
  const change = useFrameTask<Camera>(onCamera);
  useLayoutEffect(() => {
    pending.current = camera;
  }, [camera.x, camera.y, camera.zoom]);
  const { step, wheel } = CANVAS_ZOOM_SPEEDS[zoomSpeed];
  const zoomAt = (scale: number, x = size.width / 2, y = size.height / 2) => {
    const before = pending.current,
      zoom = clamp(before.zoom * scale);
    const ratio = zoom / before.zoom;
    change.schedule(
      (pending.current = {
        x: (before.x + x) * ratio - x,
        y: (before.y + y) * ratio - y,
        zoom,
      }),
    );
  };
  const pan = (dx: number, dy: number, from = pending.current) =>
    change.schedule(
      (pending.current = { ...from, x: from.x + dx, y: from.y + dy }),
    );

  useLayoutEffect(() => {
    const node = viewport.current!;
    const resize = () =>
      setSize({ width: node.clientWidth, height: node.clientHeight });
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(node);
    const scroll = (e: WheelEvent) => {
      e.preventDefault();
      const ticks = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
      const notched = e.deltaMode !== 0 || (!!ticks && ticks % 120 === 0);
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? node.clientHeight : 1;
      if (e.ctrlKey || e.metaKey || (notched && !e.shiftKey && !e.deltaX)) {
        const r = node.getBoundingClientRect();
        const delta = Math.max(-240, Math.min(240, e.deltaY * unit));
        zoomAt(wheel ** (-delta / 100), e.clientX - r.left, e.clientY - r.top);
      } else if (e.shiftKey && !e.deltaX) pan(e.deltaY * unit, 0);
      else pan(e.deltaX * unit, e.deltaY * unit);
    };
    node.addEventListener("wheel", scroll, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", scroll);
    };
  }, [wheel]);

  const p = project(page);
  const index = useMemo(() => {
    const regions = new Map(page.regions.map((r) => [r.id, r]));
    const models = new Map(page.models?.map((m) => [m.id, m]));
    const plots = new Map(page.plots.map((plot) => [plot.id, plot]));
    const hidden = plotMath(page, scene).folded;
    if (selected) hidden.delete(selected);
    const labels = new Map<string, string>();
    for (const a of artifacts)
      for (const view of [a, ...(a.views ?? [])]) {
        const output = p.statements.get(a.output)?.name;
        labels.set(
          view.id,
          ["Checked", view.renderer, output].filter(Boolean).join(" · "),
        );
      }
    for (const r of page.dataRelations ?? [])
      labels.set(r.id, "Calculated data");
    for (const tool of scene.tools) labels.set(tool.id, tool.editor);
    for (const id of scene.closed ?? []) hidden.add(id);
    return { regions, models, plots, hidden, labels };
  }, [page, p, scene, artifacts, selected]);
  let local = frames.filter(
    (f) =>
      !index.hidden.has(f.id) &&
      modelParent(page, worksheetMemberId(f.id, artifacts, scene.tools)) ===
        scope &&
      (!index.regions.has(f.id) ||
        !!(
          index.regions.get(f.id)?.text.trim() ||
          index.regions.get(f.id)?.data ||
          index.regions.get(f.id)?.external
        )),
  );
  // A collapsed group must not expose its members in the other pane.
  const compact = new Map<string, string>();
  if (scene.groups.length) {
    const byId = new Map(local.map((frame) => [frame.id, frame]));
    for (const group of scene.groups) {
      if (!group.collapsed && camera.zoom >= 0.65) continue;
      const members = group.members.flatMap((id) => byId.get(id) ?? []);
      const bounds = frameBounds(members);
      if (!bounds) continue;
      for (const f of members) byId.delete(f.id);
      byId.set(group.id, {
        id: group.id,
        kind: "region",
        x: bounds.x - 12,
        y: Math.max(4, bounds.y - 40),
        width: 270,
        height: 74,
      });
      compact.set(group.id, `${group.name} · ${members.length} objects`);
    }
    local = [...byId.values()];
  }
  const fit = () => {
    const bounds = frameBounds(local);
    if (!bounds) return;
    const zoom = clamp(
      Math.min(
        1,
        (size.width - 48) / bounds.width,
        (size.height - 48) / bounds.height,
      ),
    );
    change.schedule(
      (pending.current = {
        zoom,
        x: (bounds.x + bounds.width / 2) * zoom - size.width / 2,
        y: (bounds.y + bounds.height / 2) * zoom - size.height / 2,
      }),
    );
  };
  const { zoom, x, y } = camera;
  const visible = local.filter((f) =>
    touches(f, {
      x: x / zoom,
      y: y / zoom,
      width: size.width / zoom,
      height: size.height / zoom,
    }),
  );
  const label = (id: string) =>
    p.statements.get(id)?.name || index.regions.get(id)?.label || "Unavailable";
  function content(id: string) {
    const region = index.regions.get(id);
    if (region) {
      const text = p.texts[id] ?? region.text,
        s = p.statements.get(id);
      if (region.data || region.external)
        return <strong>{region.data?.name || region.label || text}</strong>;
      if (!s)
        return (
          <span className="cc-note">
            <ReferencedNote
              page={page}
              text={text}
              links={page.links?.[id] ?? {}}
              projection={p}
              labelFor={label}
              open={noop}
            />
          </span>
        );
      const read = worksheetReadout(p, id);
      const show = region.equationDisplay ?? "full";
      const result =
        read?.kind === "value" && read.available && responseQuantity(p, id);
      return (
        <span className="cc-equation" data-equation-display={show}>
          {show !== "name-value" && show !== "value" ? (
            <MathLine statement={s} text={text} choose={noop} edit={noop} />
          ) : (
            show === "name-value" && <MathName name={s.name} />
          )}
          {show === "expanded" && result && (
            <EquationSubstitution
              page={page}
              projection={p}
              id={id}
              choose={noop}
              edit={noop}
            />
          )}
          {read?.kind === "status" ? (
            <small data-pass={read.pass}>{read.text}</small>
          ) : !result ? (
            <small>Unavailable</small>
          ) : (
            show !== "formula" &&
            (show !== "full" ||
              p.kinds[id] !== "quantity" ||
              region.displayUnit) && (
              <span>
                {show !== "value" && "= "}
                {displayWorksheetValue(
                  result,
                  region.displayUnit,
                  region.numberFormat ?? page.numberFormat,
                )}
              </span>
            )
          )}
        </span>
      );
    }
    const plot = index.plots.get(id);
    if (plot) return <ComparisonPlot page={page} plot={plot} />;
    const model = index.models.get(id);
    if (model) {
      const checks = modelChecks(page, model);
      const status = checks.some((c) => c.pass === false)
        ? "Failed"
        : checks.some((c) => c.pass === null)
          ? "Unresolved"
          : "Passed";
      return (
        <div className="cc-model">
          <strong>
            <Box size={17} />
            {model.name}
          </strong>
          {[
            ...new Set([
              ...model.inputs.slice(0, 2),
              ...model.outputs.slice(0, model.presentation?.folded ? 1 : 3),
            ]),
          ].map((port) => {
            const read = worksheetReadout(p, port, page);
            return (
              <span key={port}>
                {read?.label ?? label(port)}{" "}
                <b>{read?.text ?? "Unavailable"}</b>
              </span>
            );
          })}
          {!!checks.length && (
            <small data-pass={status === "Passed"}>
              {checks.length} {checks.length === 1 ? "check" : "checks"} ·{" "}
              {status}
            </small>
          )}
        </div>
      );
    }
    return <strong>{index.labels.get(id) ?? "Model view"}</strong>;
  }

  return (
    <aside
      className="canvas-comparison"
      aria-label={`Compare ${name}`}
      data-canvas-controls=""
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <strong title={name}>{name}</strong>
        <span>{preview ? "Preview" : "Read only"}</span>
        <button
          aria-label="Zoom out comparison"
          onClick={() => zoomAt(1 / step)}
          disabled={zoom <= 0.1}
        >
          <Minus size={14} />
        </button>
        <button
          aria-label="Fit comparison"
          title="Fit comparison"
          onClick={fit}
          disabled={!local.length}
        >
          <Maximize size={13} />
          {Math.round(zoom * 100)}%
        </button>
        <button
          aria-label="Zoom in comparison"
          onClick={() => zoomAt(step)}
          disabled={zoom >= 2}
        >
          <Plus size={14} />
        </button>
        <button title="Swap panes" aria-label="Swap panes" onClick={onSwap}>
          <ArrowLeftRight size={15} />
        </button>
        <button
          title="Close comparison"
          aria-label="Close comparison"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>
      <div
        className="cc-viewport"
        role="region"
        tabIndex={0}
        aria-label="Comparison canvas"
        ref={viewport}
        onKeyDown={(e) => {
          if (e.key === "+" || e.key === "=") zoomAt(step);
          else if (e.key === "-") zoomAt(1 / step);
          else if (e.key === "ArrowLeft") pan(-60, 0);
          else if (e.key === "ArrowRight") pan(60, 0);
          else if (e.key === "ArrowUp") pan(0, -60);
          else if (e.key === "ArrowDown") pan(0, 60);
          else if (e.key === "Home") fit();
          else return;
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (
            (e.button !== 0 && e.button !== 1) ||
            drag.current ||
            (e.button === 0 &&
              (e.target as Element).closest("button,[role=button]"))
          )
            return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            pointer: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            camera: pending.current,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d?.pointer === e.pointerId)
            pan(d.x - e.clientX, d.y - e.clientY, d.camera);
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.pointer === e.pointerId) drag.current = undefined;
        }}
      >
        <div
          className="cc-world"
          style={{ transform: `translate(${-x}px, ${-y}px) scale(${zoom})` }}
        >
          {visible.map((f) => {
            const { id } = f;
            const mark = drawing.byId.get(id);
            if (mark)
              return (
                <svg key={id} aria-hidden="true" width="1" height="1">
                  <MarkView
                    mark={mark.mark}
                    geometry={drawing.geometry(mark)}
                  />
                </svg>
              );
            if (compact.has(id))
              return (
                <div
                  key={id}
                  className="cc-group"
                  style={{ left: f.x, top: f.y }}
                >
                  {compact.get(id)}
                </div>
              );
            const plot = index.plots.get(id);
            const description =
              index.models.get(id)?.name ||
              index.labels.get(id) ||
              (plot
                ? `${label(plot.output)} vs ${label(plot.input)}`
                : p.statements.get(id)?.name ||
                  index.regions.get(id)?.text ||
                  "Model view");
            return (
              <div
                key={id}
                className="cc-item"
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onEdit(id);
                  }
                }}
                data-comparison-object={id}
                data-selected={id === selected}
                aria-label={`Open ${description} in editing pane`}
                aria-describedby={`comparison-${id}`}
                title="Open in editing pane"
                style={{
                  left: f.x,
                  top: f.y,
                  width: f.width,
                  height: f.height,
                }}
                onClick={() => onEdit(id)}
              >
                <div id={`comparison-${id}`} inert>
                  {content(id)}
                </div>
              </div>
            );
          })}
        </div>
        {!visible.length && (
          <div className="cc-empty">
            {local.length ? (
              <button onClick={fit}>Bring work into view</button>
            ) : (
              "No visible work in this tab"
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
