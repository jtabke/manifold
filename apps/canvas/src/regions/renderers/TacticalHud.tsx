import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  Activity,
  Compass,
  Flame,
  LayoutGrid,
  Map as MapIcon,
} from "lucide-react";
import type { Page } from "../document";
import { project } from "../worksheetProjection";
import { canvasScroll, canvasZoom } from "../interaction/canvasViewport";
import type { CanvasLink } from "./LinkedProbe";
import "../styles/tacticalHud.css";

export type CanvasLens = "design" | "heat" | "flow" | "concepts";

const LENSES: {
  id: CanvasLens;
  key: string;
  label: string;
  hint: string;
  icon: typeof Compass;
}[] = [
  {
    id: "design",
    key: "1",
    label: "Design",
    hint: "Standard engineering canvas (1)",
    icon: Compass,
  },
  {
    id: "heat",
    key: "2",
    label: "Heat",
    hint: "Bottleneck heat lens: highlight constraint walls and limits (2)",
    icon: Flame,
  },
  {
    id: "flow",
    key: "3",
    label: "Flow",
    hint: "Dependency flow lens: animated causal streams across canvas (3)",
    icon: Activity,
  },
  {
    id: "concepts",
    key: "4",
    label: "Concepts",
    hint: "Concept scorecards: feasible coverage bars and leader crown (4)",
    icon: LayoutGrid,
  },
];

type Props = {
  page: Page;
  canvas: RefObject<HTMLDivElement | null>;
  zoom: number;
  lens: CanvasLens;
  setLens: (lens: CanvasLens) => void;
  minimap: boolean;
  toggleMinimap: () => void;
  selectedId?: string;
  probes: Map<string, CanvasLink>;
  visible: (id: string) => boolean;
  docked?: boolean;
};

export function LensToolbar({
  lens,
  setLens,
  minimap,
  toggleMinimap,
  inline = false,
}: {
  lens: CanvasLens;
  setLens: (lens: CanvasLens) => void;
  minimap: boolean;
  toggleMinimap: () => void;
  inline?: boolean;
}) {
  return (
    <div
      className={inline ? "cs-lens-dock cs-lens-inline" : "cs-lens-dock"}
      role="toolbar"
      aria-label="Canvas lenses"
      data-canvas-controls=""
      onPointerDown={(e) => e.stopPropagation()}
    >
      {LENSES.map((item) => {
        const Icon = item.icon;
        const active = lens === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            title={item.hint}
            data-lens-id={item.id}
            onClick={() => setLens(item.id)}
          >
            <Icon size={13} />
            <span>{item.label}</span>
            <kbd>{item.key}</kbd>
          </button>
        );
      })}
      <span className="cs-lens-sep" aria-hidden="true" />
      <button
        type="button"
        aria-label="Toggle tactical minimap"
        aria-pressed={minimap}
        title="Toggle tactical minimap (M)"
        onClick={toggleMinimap}
      >
        <MapIcon size={13} />
        <span>Map</span>
        <kbd>M</kbd>
      </button>
    </div>
  );
}

type Blip = {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: "search" | "model" | "plot" | "check-fail" | "row";
  status?: "pass" | "miss" | "fail";
  selected: boolean;
};

/** Factorio / RTS-inspired Canvas Lens switcher (1-4) + Tactical Minimap (M). */
export function TacticalHud({
  page,
  canvas,
  zoom,
  lens,
  setLens,
  minimap,
  toggleMinimap,
  selectedId,
  probes,
  visible,
  docked = false,
}: Props) {
  const [viewport, setViewport] = useState({
    x: 0,
    y: 0,
    w: 1200,
    h: 800,
  });
  const dragging = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!minimap) return;
    const el = canvas.current;
    if (!el) return;
    const sync = () => {
      const s = canvasZoom(el, zoom);
      const pos = canvasScroll(el);
      setViewport({
        x: pos.x / s,
        y: pos.y / s,
        w: el.clientWidth / s,
        h: el.clientHeight / s,
      });
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    el.addEventListener("canvaszoom", sync);
    window.addEventListener("resize", sync);
    return () => {
      el.removeEventListener("scroll", sync);
      el.removeEventListener("canvaszoom", sync);
      window.removeEventListener("resize", sync);
    };
  }, [minimap, canvas, zoom]);

  const mapData = useMemo(() => {
    if (!minimap) return undefined;
    const p = project(page);
    const blips: Blip[] = [];
    for (const r of page.regions) {
      if (!visible(r.id)) continue;
      const at = page.layout[r.id];
      if (!at) continue;
      if (r.liveView) {
        const isSearch = r.liveView.panels.some((pn) => pn.kind === "search");
        const probe = probes.get(r.id);
        const status =
          probe?.match === true
            ? "pass"
            : probe?.match === false
              ? "miss"
              : undefined;
        blips.push({
          id: r.id,
          x: at.x,
          y: at.y,
          w: r.liveView.width,
          h: r.liveView.height,
          kind: isSearch ? "search" : "plot",
          status,
          selected: selectedId === r.id,
        });
      } else {
        const checkFailed =
          p.kinds[r.id] === "constraint" &&
          p.solved.constraints.get(r.id)?.pass === false;
        blips.push({
          id: r.id,
          x: at.x,
          y: at.y,
          w: 180,
          h: 34,
          kind: checkFailed ? "check-fail" : "row",
          selected: selectedId === r.id,
        });
      }
    }
    for (const plot of page.plots) {
      if (!visible(plot.id)) continue;
      const at = page.layout[plot.id];
      if (!at) continue;
      blips.push({
        id: plot.id,
        x: at.x,
        y: at.y,
        w: plot.width,
        h: plot.height,
        kind: "plot",
        selected: selectedId === plot.id,
      });
    }
    for (const m of page.models ?? []) {
      if (!visible(m.id)) continue;
      const at = page.layout[m.id] ?? m.presentation?.at;
      if (!at) continue;
      blips.push({
        id: m.id,
        x: at.x,
        y: at.y,
        w: 280,
        h: 180,
        kind: "model",
        selected: selectedId === m.id,
      });
    }
    let minX = viewport.x;
    let minY = viewport.y;
    let maxX = viewport.x + viewport.w;
    let maxY = viewport.y + viewport.h;
    for (const b of blips) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    const pad = 80;
    minX -= pad;
    minY -= pad;
    maxX += pad;
    maxY += pad;
    const worldW = Math.max(400, maxX - minX);
    const worldH = Math.max(260, maxY - minY);
    return { blips, minX, minY, worldW, worldH };
  }, [minimap, page, visible, probes, selectedId, viewport]);

  function panToMinimapPoint(clientX: number, clientY: number) {
    const el = canvas.current;
    const svg = svgRef.current;
    if (!el || !mapData || !svg) return;
    const bounds = svg.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const scale = canvasZoom(el, zoom);
    // Invert SVG preserveAspectRatio="xMidYMid meet" letterboxing inside <svg>.
    const svgScale = Math.min(
      bounds.width / mapData.worldW,
      bounds.height / mapData.worldH,
    );
    const renderedW = mapData.worldW * svgScale;
    const renderedH = mapData.worldH * svgScale;
    const offsetX = (bounds.width - renderedW) / 2;
    const offsetY = (bounds.height - renderedH) / 2;
    const u = Math.max(
      0,
      Math.min(1, (clientX - bounds.left - offsetX) / renderedW),
    );
    const v = Math.max(
      0,
      Math.min(1, (clientY - bounds.top - offsetY) / renderedH),
    );
    const wx = mapData.minX + u * mapData.worldW;
    const wy = mapData.minY + v * mapData.worldH;
    el.scrollTo({
      left: Math.max(0, (wx - viewport.w / 2) * scale),
      top: Math.max(0, (wy - viewport.h / 2) * scale),
    });
  }

  function stopDragging(e: PointerEvent<HTMLDivElement>) {
    dragging.current = false;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  }

  return (
    <>
      {!docked && (
        <LensToolbar
          lens={lens}
          setLens={setLens}
          minimap={minimap}
          toggleMinimap={toggleMinimap}
        />
      )}
      {minimap && mapData && (
        <div
          className="cs-minimap"
          role="region"
          aria-label="Tactical minimap"
          data-canvas-controls=""
          data-tactical-minimap=""
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            panToMinimapPoint(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!dragging.current) return;
            e.stopPropagation();
            panToMinimapPoint(e.clientX, e.clientY);
          }}
          onPointerUp={stopDragging}
          onPointerCancel={stopDragging}
          onLostPointerCapture={stopDragging}
        >
          <svg
            ref={svgRef}
            viewBox={`${mapData.minX} ${mapData.minY} ${mapData.worldW} ${mapData.worldH}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {mapData.blips.map((b) => (
              <rect
                key={b.id}
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                rx={b.kind === "search" ? 18 : 8}
                className="cs-minimap-blip"
                data-kind={b.kind}
                data-status={b.status}
                data-selected={b.selected || undefined}
              />
            ))}
            <rect
              className="cs-minimap-viewport"
              x={viewport.x}
              y={viewport.y}
              width={viewport.w}
              height={viewport.h}
              rx={14}
            />
          </svg>
        </div>
      )}
    </>
  );
}
