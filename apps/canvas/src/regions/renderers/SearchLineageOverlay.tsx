import { useMemo } from "react";
import { branchDeltaPills, branchDeltas } from "../branchDeltas";
import { canvasRelations } from "../canvasRelations";
import { positions, project, type Page } from "../document";
import { resolveSearchPanel } from "../searchPanel";
import type { CanvasLens } from "./TacticalHud";

type Props = {
  page: Page;
  activeId?: string;
  linkedId?: string;
  lens?: CanvasLens;
  visible?: (id: string) => boolean;
};

type Edge = {
  id: string;
  parentRegion: string;
  childRegion: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  path: string;
  labelX: number;
  labelY: number;
  label?: string;
  active: boolean;
};

/** Draw subtle causal lineage connectors between parent and branched search
 * cards directly on the canvas paper without blocking pointer interaction. */
export function SearchLineageOverlay({
  page,
  activeId,
  linkedId,
  lens = "design",
  visible,
}: Props) {
  const edges = useMemo<Edge[]>(() => {
    const cards: {
      regionId: string;
      x: number;
      y: number;
      width: number;
      height: number;
      problemId: string;
      entryId?: string;
      parentProblem?: string;
      parentEntry?: string;
    }[] = [];

    for (const region of page.regions) {
      if (visible && !visible(region.id)) continue;
      const view = region.liveView;
      if (!view) continue;
      const panel = view.panels.find((p) => p.kind === "search");
      if (!panel || panel.kind !== "search") continue;
      const at = page.layout[region.id];
      if (!at) continue;
      const resolved = resolveSearchPanel(page, panel);
      if (!resolved.problem) continue;
      const parent = resolved.entry?.view?.parent;
      cards.push({
        regionId: region.id,
        x: at.x,
        y: at.y,
        width: view.width,
        height: view.height,
        problemId: resolved.problem.id,
        entryId: resolved.entry?.id,
        parentProblem: parent?.problem,
        parentEntry: parent?.entry,
      });
    }
    if (cards.length < 2) return [];

    const problems = new Map(page.problems?.map((p) => [p.id, p]));
    const result: Edge[] = [];
    for (const child of cards) {
      if (!child.parentProblem) continue;
      const parent =
        cards.find(
          (c) =>
            c.regionId !== child.regionId &&
            c.problemId === child.parentProblem &&
            (!child.parentEntry || c.entryId === child.parentEntry),
        ) ??
        cards.find(
          (c) =>
            c.regionId !== child.regionId &&
            c.problemId === child.parentProblem,
        );
      if (!parent) continue;

      const pcx = parent.x + parent.width / 2;
      const pcy = parent.y + parent.height / 2;
      const ccx = child.x + child.width / 2;
      const ccy = child.y + child.height / 2;
      const dx = ccx - pcx;
      const dy = ccy - pcy;

      let x1: number, y1: number, x2: number, y2: number;
      let cx1: number, cy1: number, cx2: number, cy2: number;
      if (Math.abs(dx) >= Math.abs(dy)) {
        const right = dx >= 0;
        x1 = right ? parent.x + parent.width : parent.x;
        y1 = pcy;
        x2 = right ? child.x : child.x + child.width;
        y2 = ccy;
        const bend = Math.max(28, Math.abs(x2 - x1) * 0.45);
        cx1 = x1 + (right ? bend : -bend);
        cy1 = y1;
        cx2 = x2 + (right ? -bend : bend);
        cy2 = y2;
      } else {
        const down = dy >= 0;
        x1 = pcx;
        y1 = down ? parent.y + parent.height : parent.y;
        x2 = ccx;
        y2 = down ? child.y : child.y + child.height;
        const bend = Math.max(28, Math.abs(y2 - y1) * 0.45);
        cx1 = x1;
        cy1 = y1 + (down ? bend : -bend);
        cx2 = x2;
        cy2 = y2 + (down ? -bend : bend);
      }

      const original = problems.get(parent.problemId);
      const branched = problems.get(child.problemId);
      const pills =
        original && branched && original.id !== branched.id
          ? branchDeltaPills(branchDeltas(page, original, branched))
          : [];
      const gap = Math.hypot(x2 - x1, y2 - y1);
      const label = gap >= 120 ? pills[0]?.label : undefined;
      const active =
        activeId === parent.regionId ||
        activeId === child.regionId ||
        linkedId === parent.regionId ||
        linkedId === child.regionId;

      result.push({
        id: `${parent.regionId}->${child.regionId}`,
        parentRegion: parent.regionId,
        childRegion: child.regionId,
        x1,
        y1,
        x2,
        y2,
        path: `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`,
        labelX: (x1 + 3 * cx1 + 3 * cx2 + x2) / 8,
        labelY: (y1 + 3 * cy1 + 3 * cy2 + y2) / 8,
        label,
        active,
      });
    }
    return result;
  }, [page, activeId, linkedId, visible]);

  const flowStreams = useMemo(() => {
    if (lens !== "flow") return [];
    const pos = positions(page);
    const proj = project(page);
    const trace = canvasRelations(page);
    const streams: { id: string; path: string; role: "source" | "limit" }[] =
      [];
    const seen = new Set<string>();

    // Route internal equations belonging to a visible Subsystem Block through
    // the subsystem's outer anchor so Flow lens shows clean subsystem buses.
    const memberOwner = new Map<string, string>();
    for (const model of page.models ?? []) {
      if (visible && !visible(model.id)) continue;
      if (!pos[model.id]) continue;
      for (const mId of model.members) memberOwner.set(mId, model.id);
    }
    const anchorOf = (id: string) => {
      const owner = memberOwner.get(id);
      if (owner && pos[owner])
        return { id: owner, pos: pos[owner], width: 290 };
      if (visible && !visible(id)) return undefined;
      return pos[id] ? { id, pos: pos[id], width: 240 } : undefined;
    };

    // 1. Focused (or primary) search / crossover card incoming signal buses
    const liveCardRegions = page.regions.filter(
      (r) =>
        (!visible || visible(r.id)) &&
        r.liveView?.panels.some(
          (p) => p.kind === "search" || p.kind === "crossover",
        ),
    );
    const targetCard =
      liveCardRegions.find((r) => r.id === activeId || r.id === linkedId) ??
      liveCardRegions[0];
    if (targetCard?.liveView) {
      const view = targetCard.liveView;
      const toPos = pos[targetCard.id];
      if (toPos) {
        const related = trace(targetCard.id) ?? [];
        for (const rel of related) {
          if (rel.role !== "source" || rel.kind !== "row") continue;
          const from = anchorOf(rel.id);
          if (!from) continue;
          const key = `${from.id}->${targetCard.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const x1 = from.pos.x + from.width;
          const y1 = from.pos.y + 32;
          const x2 = toPos.x;
          const y2 = toPos.y + view.height * 0.35;
          const bend = Math.max(40, Math.abs(x2 - x1) * 0.45);
          streams.push({
            id: key,
            path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`,
            role: rel.pass === false ? "limit" : "source",
          });
        }
      }
    }

    // 2. Clean inter-subsystem & visible equation-to-equation dataflow wires
    for (const region of page.regions) {
      if (streams.length >= 48) break;
      if (region.liveView || region.data) continue;
      const to = anchorOf(region.id);
      if (!to) continue;
      const bindings = proj.bindings[region.id];
      if (!bindings) continue;
      const isFailingCheck =
        proj.solved.constraints.get(region.id)?.pass === false;
      for (const sourceId of new Set(Object.values(bindings))) {
        if (streams.length >= 48) break;
        if (!sourceId || sourceId === region.id) continue;
        const from = anchorOf(sourceId);
        if (!from || from.id === to.id) continue;
        const key = `${from.id}->${to.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const sameCol = Math.abs(from.pos.x - to.pos.x) < 120;
        const x1 = sameCol ? from.pos.x + 12 : from.pos.x + from.width;
        const y1 = from.pos.y + 30;
        const x2 = sameCol ? to.pos.x + 12 : to.pos.x;
        const y2 = to.pos.y + 30;
        const path = sameCol
          ? `M ${x1} ${y1} Q ${Math.min(x1, x2) - 34} ${(y1 + y2) / 2}, ${x2} ${y2}`
          : `M ${x1} ${y1} C ${x1 + Math.max(36, Math.abs(x2 - x1) * 0.45)} ${y1}, ${x2 - Math.max(36, Math.abs(x2 - x1) * 0.45)} ${y2}, ${x2} ${y2}`;
        streams.push({
          id: key,
          path,
          role: isFailingCheck ? "limit" : "source",
        });
      }
    }
    return streams;
  }, [lens, page, visible, activeId, linkedId]);

  if (!edges.length && !flowStreams.length) return null;
  return (
    <svg
      className="cs-lineage-overlay"
      aria-hidden="true"
      data-canvas-lineage=""
    >
      <defs>
        <marker
          id="cs-lineage-arrow"
          viewBox="0 0 8 8"
          refX="6"
          refY="4"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M 1 1 L 7 4 L 1 7 z" fill="currentColor" />
        </marker>
      </defs>
      {flowStreams.map((stream) => (
        <path
          key={stream.id}
          d={stream.path}
          className="cs-flow-stream"
          data-role={stream.role}
        />
      ))}
      {edges.map((edge) => (
        <g
          key={edge.id}
          className="cs-lineage-edge"
          data-active={edge.active || undefined}
        >
          <circle cx={edge.x1} cy={edge.y1} r={3} fill="currentColor" />
          <path
            d={edge.path}
            fill="none"
            stroke="currentColor"
            strokeWidth={edge.active ? 2 : 1.35}
            strokeDasharray={edge.active ? undefined : "5 4"}
            markerEnd="url(#cs-lineage-arrow)"
          />
          <circle cx={edge.x2} cy={edge.y2} r={2.5} fill="currentColor" />
          {edge.label && (
            <g
              className="cs-lineage-tag"
              transform={`translate(${edge.labelX}, ${edge.labelY})`}
            >
              <rect
                x={-Math.min(92, edge.label.length * 3.6 + 10)}
                y={-10}
                width={Math.min(184, edge.label.length * 7.2 + 20)}
                height={20}
                rx={10}
              />
              <text textAnchor="middle" dy="3.5">
                {edge.label.length > 24
                  ? edge.label.slice(0, 23) + "…"
                  : edge.label}
              </text>
            </g>
          )}
        </g>
      ))}
    </svg>
  );
}
