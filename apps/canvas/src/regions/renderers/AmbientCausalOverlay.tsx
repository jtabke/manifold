import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { references } from "../../notebook/math";
import type { Page, Point } from "../document";
import type { project } from "../worksheetProjection";

type Props = {
  page: Page;
  projection: ReturnType<typeof project>;
  places: Record<string, Point>;
  zoom: number;
  lens?: string;
  focusId?: string;
  dragIds?: readonly string[];
  visible: (id: string) => boolean;
};

type Box = { x: number; y: number; w: number; h: number };

type WireRoute = {
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

function boxesNearlyEqual(
  a: Record<string, Box>,
  b: Record<string, Box>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    const ba = a[k];
    const bb = b[k];
    if (
      !bb ||
      Math.abs(ba.x - bb.x) > 0.5 ||
      Math.abs(ba.y - bb.y) > 0.5 ||
      Math.abs(ba.w - bb.w) > 0.5 ||
      Math.abs(ba.h - bb.h) > 0.5
    ) {
      return false;
    }
  }
  return true;
}

function regionBox(
  r: Page["regions"][number],
  pt: Point | undefined,
  kind: string | undefined,
): Box | null {
  if (!pt) return null;
  if (r.liveView) {
    return {
      x: pt.x,
      y: pt.y,
      w: r.liveView.width || 560,
      h: r.liveView.height || 360,
    };
  }
  if (r.data) {
    return { x: pt.x, y: pt.y, w: 480, h: 235 };
  }
  if (kind === "quantity") {
    return { x: pt.x, y: pt.y, w: 165, h: 42 };
  }
  if (kind === "constraint") {
    return { x: pt.x, y: pt.y, w: 210, h: 44 };
  }
  return { x: pt.x, y: pt.y, w: 210, h: 44 };
}

function routeWire(
  from: Box,
  to: Box,
  allBoxes: Map<string, Box>,
  fromId: string,
  toId: string,
  bypassRank: number,
): WireRoute {
  const fromCx = from.x + from.w / 2;
  const fromCy = from.y + from.h / 2;
  const toCx = to.x + to.w / 2;
  const toCy = to.y + to.h / 2;

  const horizOverlap =
    Math.min(from.x + from.w, to.x + to.w) - Math.max(from.x, to.x);
  const sameColumn = horizOverlap > -24;

  if (sameColumn) {
    const goingDown = toCy >= fromCy;
    const minY = Math.min(from.y + from.h, to.y + to.h);
    const maxY = Math.max(from.y, to.y);
    const colMinX = Math.min(from.x, to.x);
    const colMaxX = Math.max(from.x + from.w, to.x + to.w);

    let maxObstacleRight = colMaxX;
    let hasObstacle = false;
    if (maxY > minY + 4) {
      for (const [id, b] of allBoxes) {
        if (id === fromId || id === toId) continue;
        const overlapsY = b.y + b.h > minY + 2 && b.y < maxY - 2;
        const overlapsX = b.x + b.w > colMinX - 8 && b.x < colMaxX + 8;
        if (overlapsY && overlapsX) {
          hasObstacle = true;
          maxObstacleRight = Math.max(maxObstacleRight, b.x + b.w);
        }
      }
    }

    if (!hasObstacle && maxY >= minY - 4) {
      const sharedLeft = Math.max(from.x, to.x);
      const sharedRight = Math.min(from.x + from.w, to.x + to.w);
      const x1 =
        sharedRight > sharedLeft + 16 ? (sharedLeft + sharedRight) / 2 : fromCx;
      const x2 = sharedRight > sharedLeft + 16 ? x1 : toCx;
      const y1 = goingDown ? from.y + from.h : from.y;
      const y2 = goingDown ? to.y : to.y + to.h;
      const midY = (y1 + y2) / 2;
      const d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${x1.toFixed(1)},${midY.toFixed(1)} ${x2.toFixed(1)},${midY.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
      return { d, x1, y1, x2, y2 };
    }

    const x1 = from.x + from.w;
    const y1 = fromCy;
    const x2 = to.x + to.w;
    const y2 = toCy;
    const channelX = maxObstacleRight + 24 + bypassRank * 10;
    const dy = y2 - y1;
    const signY = dy >= 0 ? 1 : -1;
    const r = Math.min(
      12,
      Math.abs(dy) / 2,
      Math.max(4, channelX - Math.max(x1, x2)),
    );
    const d = [
      `M${x1.toFixed(1)},${y1.toFixed(1)}`,
      `H${(channelX - r).toFixed(1)}`,
      `Q${channelX.toFixed(1)},${y1.toFixed(1)} ${channelX.toFixed(1)},${(y1 + signY * r).toFixed(1)}`,
      `V${(y2 - signY * r).toFixed(1)}`,
      `Q${channelX.toFixed(1)},${y2.toFixed(1)} ${(channelX - r).toFixed(1)},${y2.toFixed(1)}`,
      `H${x2.toFixed(1)}`,
    ].join(" ");
    return { d, x1, y1, x2, y2 };
  }

  const leftToRight = fromCx <= toCx;
  const x1 = leftToRight ? from.x + from.w : from.x;
  const x2 = leftToRight ? to.x : to.x + to.w;

  const clampY = (box: Box, targetY: number) =>
    box.h > 110
      ? Math.max(box.y + 34, Math.min(box.y + box.h - 34, targetY))
      : box.y + box.h / 2;

  const y1 = clampY(from, toCy);
  const y2 = clampY(to, y1);
  const gap = Math.abs(x2 - x1);
  const dx = Math.min(150, Math.max(36, gap * 0.44));
  const c1x = leftToRight ? x1 + dx : x1 - dx;
  const c2x = leftToRight ? x2 - dx : x2 + dx;
  const d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${c1x.toFixed(1)},${y1.toFixed(1)} ${c2x.toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
  return { d, x1, y1, x2, y2 };
}

function liveViewDeps(r: Page["regions"][number]): Set<string> {
  const deps = new Set<string>();
  const panels = r.liveView?.panels ?? [];
  for (const panel of panels) {
    if (panel.kind === "blueprint" && panel.blueprint) {
      for (const sh of panel.blueprint.shapes ?? []) {
        if (sh.xId) deps.add(sh.xId);
        if (sh.yId) deps.add(sh.yId);
        if (sh.widthId) deps.add(sh.widthId);
        if (sh.heightId) deps.add(sh.heightId);
        if (sh.radiusId) deps.add(sh.radiusId);
        if (sh.dragVarId) deps.add(sh.dragVarId);
      }
      if (panel.blueprint.diskAreaId) deps.add(panel.blueprint.diskAreaId);
      if (panel.blueprint.wingspanId) deps.add(panel.blueprint.wingspanId);
    }
    if (panel.kind === "mission" && panel.mission) {
      for (const id of [
        panel.mission.massId,
        panel.mission.payloadId,
        panel.mission.capacityWhId,
        panel.mission.fuelMassId,
        panel.mission.hoverPowerId,
        panel.mission.cruisePowerId,
        panel.mission.cruiseSpeedId,
      ]) {
        if (id) deps.add(id);
      }
      for (const st of panel.mission.states ?? []) {
        if (st.initialId) deps.add(st.initialId);
      }
      for (const ph of panel.mission.phases ?? []) {
        for (const rate of Object.values(ph.rates ?? {})) {
          if (rate.rateId) deps.add(rate.rateId);
          if (rate.eqId) deps.add(rate.eqId);
        }
      }
    }
    if (panel.kind === "synthesizer" && panel.synthesizer) {
      if (panel.synthesizer.objectiveId)
        deps.add(panel.synthesizer.objectiveId);
      if (panel.synthesizer.secondaryId)
        deps.add(panel.synthesizer.secondaryId);
      for (const cat of panel.synthesizer.catalogs ?? []) {
        deps.add(cat.datasetId);
        for (const tid of Object.values(cat.columnBindings ?? {})) {
          deps.add(tid);
        }
      }
      for (const cid of panel.synthesizer.continuousInputIds ?? []) {
        deps.add(cid);
      }
    }
  }
  return deps;
}

type Zone = {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: "input" | "model" | "data" | "verify";
};

function boxesOverlap(a: Zone, b: Zone): boolean {
  return (
    a.x < b.x + b.w - 12 &&
    a.x + a.w > b.x + 12 &&
    a.y < b.y + b.h - 12 &&
    a.y + a.h > b.y + 12
  );
}

/** Lightweight spatial subsystem zone frames, hover-triggered causal flow wires,
 * and magnetic drag alignment guides rendered cleanly on the canvas paper. */
export function AmbientCausalOverlay({
  page,
  projection,
  places,
  zoom,
  lens,
  focusId,
  dragIds,
  visible,
}: Props) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<Record<string, Box>>({});
  const [hoveredId, setHoveredId] = useState<string>();
  const activeFocusId = hoveredId ?? focusId;

  // Track region hover locally on the paper element so hovering or panning
  // across regions never re-renders the parent Regions scene shell.
  useEffect(() => {
    const paper = layerRef.current?.closest<HTMLElement>(".er-paper");
    if (!paper) return;
    const onOver = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        "[data-region-id]",
      );
      const id = el?.dataset.regionId;
      setHoveredId((prev) => (prev === id ? prev : id));
    };
    const onOut = (e: PointerEvent) => {
      const next = (
        e.relatedTarget as HTMLElement | null
      )?.closest<HTMLElement>("[data-region-id]");
      const id = next?.dataset.regionId;
      setHoveredId((prev) => (prev === id ? prev : id));
    };
    const onLeave = () => setHoveredId(undefined);
    paper.addEventListener("pointerover", onOver, { passive: true });
    paper.addEventListener("pointerout", onOut, { passive: true });
    paper.addEventListener("pointerleave", onLeave, { passive: true });
    return () => {
      paper.removeEventListener("pointerover", onOver);
      paper.removeEventListener("pointerout", onOut);
      paper.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  // Measure the exact rendered DOM bounding box of every visible pill/card in
  // canvas coordinates so spatial zone frames and causal wire anchors sit flush
  // on the real rendered rims at every semantic zoom level.
  useLayoutEffect(() => {
    const paper = layerRef.current?.closest<HTMLElement>(".er-paper");
    if (!paper) return;

    const measure = () => {
      const paperRect = paper.getBoundingClientRect();
      const scale =
        paper.offsetWidth > 0 && paperRect.width > 0
          ? paperRect.width / paper.offsetWidth
          : zoom > 0
            ? zoom
            : 1;
      const next: Record<string, Box> = {};
      paper
        .querySelectorAll<HTMLElement>("[data-region-id]")
        .forEach((regionEl) => {
          const id = regionEl.dataset.regionId;
          if (!id) return;
          const target =
            regionEl.querySelector<HTMLElement>(":scope > .er-math-line") ??
            regionEl.querySelector<HTMLElement>(":scope > .lv-card") ??
            regionEl.querySelector<HTMLElement>(":scope > .er-data") ??
            regionEl;
          const rect = target.getBoundingClientRect();
          if (rect.width < 4 || rect.height < 4) return;
          next[id] = {
            x: (rect.left - paperRect.left) / scale,
            y: (rect.top - paperRect.top) / scale,
            w: rect.width / scale,
            h: rect.height / scale,
          };
        });
      setMeasured((prev) => (boxesNearlyEqual(prev, next) ? prev : next));
    };

    measure();
    const raf = window.requestAnimationFrame(measure);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      window.cancelAnimationFrame(raf);
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [page.regions, places, zoom, projection.texts]);

  const boxes = useMemo(() => {
    const map = new Map<string, Box>();
    for (const r of page.regions) {
      if (!visible(r.id)) continue;
      const box =
        measured[r.id] ?? regionBox(r, places[r.id], projection.kinds[r.id]);
      if (box) map.set(r.id, box);
    }
    return map;
  }, [page.regions, measured, places, projection.kinds, visible]);

  // Compute quiet Figma-style Subsystem Spatial Zones when the canvas is organized cleanly
  const zones = useMemo<Zone[]>(() => {
    const groups: {
      id: string;
      label: string;
      tone: Zone["tone"];
      items: Box[];
    }[] = [
      { id: "inputs", label: "Inputs & Parameters", tone: "input", items: [] },
      { id: "model", label: "Physics & Gates", tone: "model", items: [] },
      { id: "data", label: "Catalogs & Bench Data", tone: "data", items: [] },
      {
        id: "verify",
        label: "2D · Transient · Synthesis",
        tone: "verify",
        items: [],
      },
    ];
    for (const r of page.regions) {
      const b = boxes.get(r.id);
      if (!b) continue;
      const k = projection.kinds[r.id];
      if (r.liveView) groups[3].items.push(b);
      else if (r.data) groups[2].items.push(b);
      else if (k === "quantity") groups[0].items.push(b);
      else if (k === "equation" || k === "constraint") groups[1].items.push(b);
    }
    const raw: Zone[] = [];
    for (const g of groups) {
      if (g.items.length < 2) continue;
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const b of g.items) {
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w);
        maxY = Math.max(maxY, b.y + b.h);
      }
      // Avoid giant enclosing frames when regions are scattered randomly far apart
      if (maxX - minX > 1500 || maxY - minY > 1200) continue;
      const minLabelW = g.label.length * 7 + 36;
      raw.push({
        id: g.id,
        label: g.label,
        tone: g.tone,
        x: minX - 14,
        y: minY - 22,
        w: Math.max(maxX - minX + 28, minLabelW),
        h: maxY - minY + 32,
      });
    }
    // Only render zones that don't collide with another zone
    return raw.filter(
      (z, i) => !raw.some((other, j) => i !== j && boxesOverlap(z, other)),
    );
  }, [page.regions, boxes, projection.kinds]);

  // Compute ambient hover-triggered causal flow edges around activeFocusId
  const wires = useMemo(() => {
    if (lens === "flow" || !activeFocusId || !boxes.has(activeFocusId))
      return [];
    const targetBox = boxes.get(activeFocusId)!;
    const focusRegion = page.regions.find((r) => r.id === activeFocusId);
    if (!focusRegion) return [];

    const edges: {
      key: string;
      fromId: string;
      toId: string;
      from: Box;
      to: Box;
      dir: "up" | "down";
    }[] = [];

    const nameToId = new Map<string, string>();
    for (const [rid, stmt] of projection.statements) {
      if (stmt.name) nameToId.set(stmt.name, rid);
    }

    // 1. Upstream edges feeding into activeFocusId
    const focusStmt = projection.statements.get(activeFocusId);
    const upstreamIds = new Set<string>();
    if (focusStmt?.expression) {
      for (const refName of references(focusStmt.expression)) {
        const srcId = nameToId.get(refName);
        if (srcId && srcId !== activeFocusId) upstreamIds.add(srcId);
      }
    }
    if (focusRegion.liveView) {
      for (const dep of liveViewDeps(focusRegion)) {
        if (dep !== activeFocusId) upstreamIds.add(dep);
      }
    }
    for (const srcId of upstreamIds) {
      const from = boxes.get(srcId);
      if (from) {
        edges.push({
          key: `up:${srcId}->${activeFocusId}`,
          fromId: srcId,
          toId: activeFocusId,
          from,
          to: targetBox,
          dir: "up",
        });
      }
    }

    // 2. Downstream edges driven by activeFocusId
    const focusName = focusStmt?.name;
    for (const r of page.regions) {
      if (r.id === activeFocusId) continue;
      const to = boxes.get(r.id);
      if (!to) continue;
      let driven = false;
      if (focusName) {
        const st = projection.statements.get(r.id);
        if (st?.expression && references(st.expression).includes(focusName)) {
          driven = true;
        }
      }
      if (!driven && r.liveView && liveViewDeps(r).has(activeFocusId)) {
        driven = true;
      }
      if (driven) {
        edges.push({
          key: `dn:${activeFocusId}->${r.id}`,
          fromId: activeFocusId,
          toId: r.id,
          from: targetBox,
          to,
          dir: "down",
        });
      }
    }

    let bypassCount = 0;
    return edges.map((e) => {
      const horizOverlap =
        Math.min(e.from.x + e.from.w, e.to.x + e.to.w) -
        Math.max(e.from.x, e.to.x);
      const rank = horizOverlap > -24 ? bypassCount++ : 0;
      const route = routeWire(e.from, e.to, boxes, e.fromId, e.toId, rank);
      return { ...e, route };
    });
  }, [lens, activeFocusId, boxes, page.regions, projection.statements]);

  // Magnetic alignment hairlines while dragging any object near sibling baselines
  const snapGuides = useMemo(() => {
    if (!dragIds?.length) return undefined;
    const moving = new Set(dragIds);
    let snapX: number | undefined;
    let snapY: number | undefined;
    let bestDx = 7;
    let bestDy = 7;
    for (const id of dragIds) {
      const a = boxes.get(id);
      if (!a) continue;
      for (const [otherId, b] of boxes) {
        if (moving.has(otherId)) continue;
        const dx = Math.abs(a.x - b.x);
        if (dx < bestDx) {
          bestDx = dx;
          snapX = b.x;
        }
        const dy = Math.abs(a.y - b.y);
        if (dy < bestDy) {
          bestDy = dy;
          snapY = b.y;
        }
      }
    }
    return snapX !== undefined || snapY !== undefined
      ? { x: snapX, y: snapY }
      : undefined;
  }, [dragIds, boxes]);

  return (
    <div className="cs-ambient-layer" ref={layerRef} aria-hidden="true">
      {zones.map((z) => (
        <div
          key={z.id}
          className="cs-zone-frame"
          data-zone-tone={z.tone}
          style={{
            left: z.x,
            top: z.y,
            width: z.w,
            height: z.h,
          }}
        >
          <span className="cs-zone-label">{z.label}</span>
        </div>
      ))}
      {(wires.length > 0 || snapGuides) && (
        <svg className="cs-ambient-svg">
          {wires.map((e) => {
            const { d, x1, y1, x2, y2 } = e.route;
            return (
              <g key={e.key} className="cs-causal-wire" data-dir={e.dir}>
                <path d={d} className="cs-causal-wire-glow" />
                <path d={d} className="cs-causal-wire-line" />
                <circle cx={x1} cy={y1} r="3" />
                <circle cx={x2} cy={y2} r="3.5" />
              </g>
            );
          })}
          {snapGuides?.x !== undefined && (
            <line
              x1={snapGuides.x}
              y1={-4000}
              x2={snapGuides.x}
              y2={6000}
              className="cs-snap-guide"
            />
          )}
          {snapGuides?.y !== undefined && (
            <line
              x1={-4000}
              y1={snapGuides.y}
              x2={6000}
              y2={snapGuides.y}
              className="cs-snap-guide"
            />
          )}
        </svg>
      )}
    </div>
  );
}
