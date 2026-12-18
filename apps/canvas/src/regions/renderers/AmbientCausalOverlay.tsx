import { useMemo } from "react";
import { references } from "../../notebook/math";
import type { Page, Point } from "../document";
import type { project } from "../worksheetProjection";

type Props = {
  page: Page;
  projection: ReturnType<typeof project>;
  places: Record<string, Point>;
  focusId?: string;
  dragIds?: readonly string[];
  visible: (id: string) => boolean;
};

type Box = { x: number; y: number; w: number; h: number };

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
    return { x: pt.x, y: pt.y, w: 190, h: 44 };
  }
  if (kind === "constraint") {
    return { x: pt.x, y: pt.y, w: 290, h: 52 };
  }
  return { x: pt.x, y: pt.y, w: 320, h: 54 };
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
  focusId,
  dragIds,
  visible,
}: Props) {
  const boxes = useMemo(() => {
    const map = new Map<string, Box>();
    for (const r of page.regions) {
      if (!visible(r.id)) continue;
      const box = regionBox(r, places[r.id], projection.kinds[r.id]);
      if (box) map.set(r.id, box);
    }
    return map;
  }, [page.regions, places, projection.kinds, visible]);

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
      raw.push({
        id: g.id,
        label: g.label,
        tone: g.tone,
        x: minX - 14,
        y: minY - 22,
        w: maxX - minX + 28,
        h: maxY - minY + 32,
      });
    }
    // Only render zones that don't collide with another zone
    return raw.filter(
      (z, i) => !raw.some((other, j) => i !== j && boxesOverlap(z, other)),
    );
  }, [page.regions, boxes, projection.kinds]);

  // Compute ambient hover-triggered causal flow edges around focusId
  const wires = useMemo(() => {
    if (!focusId || !boxes.has(focusId)) return [];
    const targetBox = boxes.get(focusId)!;
    const focusRegion = page.regions.find((r) => r.id === focusId);
    if (!focusRegion) return [];

    const edges: {
      key: string;
      from: Box;
      to: Box;
      dir: "up" | "down";
    }[] = [];

    const nameToId = new Map<string, string>();
    for (const [rid, stmt] of projection.statements) {
      if (stmt.name) nameToId.set(stmt.name, rid);
    }

    // 1. Upstream edges feeding into focusId
    const focusStmt = projection.statements.get(focusId);
    const upstreamIds = new Set<string>();
    if (focusStmt?.expression) {
      for (const refName of references(focusStmt.expression)) {
        const srcId = nameToId.get(refName);
        if (srcId && srcId !== focusId) upstreamIds.add(srcId);
      }
    }
    if (focusRegion.liveView) {
      for (const dep of liveViewDeps(focusRegion)) {
        if (dep !== focusId) upstreamIds.add(dep);
      }
    }
    for (const srcId of upstreamIds) {
      const from = boxes.get(srcId);
      if (from) {
        edges.push({
          key: `up:${srcId}->${focusId}`,
          from,
          to: targetBox,
          dir: "up",
        });
      }
    }

    // 2. Downstream edges driven by focusId
    const focusName = focusStmt?.name;
    for (const r of page.regions) {
      if (r.id === focusId) continue;
      const to = boxes.get(r.id);
      if (!to) continue;
      let driven = false;
      if (focusName) {
        const st = projection.statements.get(r.id);
        if (st?.expression && references(st.expression).includes(focusName)) {
          driven = true;
        }
      }
      if (!driven && r.liveView && liveViewDeps(r).has(focusId)) {
        driven = true;
      }
      if (driven) {
        edges.push({
          key: `dn:${focusId}->${r.id}`,
          from: targetBox,
          to,
          dir: "down",
        });
      }
    }

    return edges;
  }, [focusId, boxes, page.regions, projection.statements]);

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

  if (!zones.length && !wires.length && !snapGuides) return null;

  return (
    <div className="cs-ambient-layer" aria-hidden="true">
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
            const leftToRight = e.from.x + e.from.w / 2 <= e.to.x + e.to.w / 2;
            const x1 = leftToRight ? e.from.x + e.from.w : e.from.x;
            const y1 = e.from.y + e.from.h / 2;
            const x2 = leftToRight ? e.to.x : e.to.x + e.to.w;
            const y2 = e.to.y + e.to.h / 2;
            const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
            const c1x = leftToRight ? x1 + dx : x1 - dx;
            const c2x = leftToRight ? x2 - dx : x2 + dx;
            const d = `M${x1.toFixed(1)},${y1.toFixed(1)} C${c1x.toFixed(1)},${y1.toFixed(1)} ${c2x.toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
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
