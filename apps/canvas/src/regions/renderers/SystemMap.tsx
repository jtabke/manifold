import { useId, useMemo } from "react";
import { Box, ArrowRight } from "lucide-react";
import type { SystemGraph, SystemSpec } from "../systemGraph";

const width = 222,
  height = 86,
  gap = 92,
  margin = 32;
type Component = SystemGraph["models"][number];
type Location = { x: number; y: number };
type Link = { from: string; to: string; active: boolean; rule?: string };

export const verbs = {
  requires: "requires",
  excludes: "excludes",
  alternative: "can be replaced by",
};

// Stable columns follow the worksheet flow. Rules are overlays and do not
// move components while someone edits a relationship. At model granularity
// multiple independent quantity paths can form a loop.
function arrange(models: Component[], edges: SystemGraph["edges"]) {
  const incoming = new Map(models.map((m) => [m.id, new Set<string>()]));
  const children = new Map(models.map((m) => [m.id, new Set<string>()]));
  const links = new Map<string, Link>();
  for (const { from, to, active } of edges) {
    if (!incoming.has(from) || !incoming.has(to) || from === to) continue;
    const key = JSON.stringify([from, to]);
    links.set(key, { from, to, active: active || !!links.get(key)?.active });
    incoming.get(to)!.add(from);
    children.get(from)!.add(to);
  }
  const remaining = new Map(models.map((m) => [m.id, m]));
  const columns: Component[][] = [];
  while (remaining.size) {
    let roots = [...remaining.values()].filter(
      (m) => !incoming.get(m.id)!.size,
    );
    if (!roots.length) roots = [remaining.values().next().value!];
    for (const { id } of roots) {
      remaining.delete(id);
      for (const child of children.get(id)!) incoming.get(child)!.delete(id);
    }
    columns.push(roots.sort((a, b) => Number(b.active) - Number(a.active)));
  }
  const positions = new Map<string, Location>();
  const step = height + 34;
  const h = columns.reduce((n, c) => Math.max(n, c.length), 1) * step;
  columns.forEach((col, i) =>
    col.forEach((m, j) =>
      positions.set(m.id, {
        x: margin + i * (width + gap),
        y: h / 2 + (j - (col.length - 1) / 2) * step - height / 2 + margin,
      }),
    ),
  );
  return {
    positions,
    w: Math.max(1, columns.length) * (width + gap) - gap + 2 * margin,
    h: h + 2 * margin,
    links: [...links.values()],
  };
}
function path(a: Location, b: Location, rule: boolean) {
  const direction = a.x <= b.x ? 1 : -1;
  const x = a.x + (direction > 0 ? width : 0),
    tx = b.x + (direction > 0 ? 0 : width);
  const y = a.y + height / 2 + (rule ? 13 : -8),
    ty = b.y + height / 2 + (rule ? 13 : -8);
  if (a.x === b.x)
    return `M${x} ${y} C${x + 36} ${y} ${x + 36} ${ty} ${x} ${ty}`;
  const mid = (x + tx) / 2;
  return `M${x} ${y} C${mid} ${y} ${mid} ${ty} ${tx} ${ty}`;
}

export function SystemMap({
  graph,
  spec,
  focus,
  select,
}: {
  graph: SystemGraph;
  spec: SystemSpec;
  focus: string;
  select: (id: string) => void;
}) {
  const marker = useId();
  const { positions, w, h, links } = useMemo(
    () => arrange(graph.models, graph.edges),
    [graph],
  );
  const connections: Link[] = [
    ...links,
    ...spec.relations.map((r) => ({
      from: r.model,
      to: r.other,
      active: true,
      rule: verbs[r.kind],
    })),
  ];
  return (
    <div className="sg-track" role="group" aria-label="Worksheet models">
      <div className="sg-map" style={{ width: w, height: h }}>
        <svg aria-hidden="true" width={w} height={h}>
          <defs>
            <marker
              id={marker}
              viewBox="0 0 8 8"
              refX="8"
              refY="4"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path fill="context-stroke" d="M0 0L8 4L0 8Z" />
            </marker>
          </defs>
          {connections.map((l, i) => {
            const a = positions.get(l.from),
              b = positions.get(l.to);
            if (!a || !b) return null;
            const related = focus === l.from || focus === l.to;
            return (
              <path
                key={i}
                d={path(a, b, !!l.rule)}
                stroke={
                  l.rule
                    ? "var(--canvas-warning)"
                    : l.active
                      ? "var(--canvas-accent)"
                      : "var(--canvas-muted)"
                }
                strokeWidth={related ? 2.5 : 1.6}
                opacity={related ? 1 : 0.55}
                strokeDasharray={l.rule ? "5 5" : undefined}
                fill="none"
                markerEnd={"url(#" + marker + ")"}
              />
            );
          })}
        </svg>
        {graph.models.map((m) => {
          const { x, y } = positions.get(m.id)!;
          const inputs = m.ports.filter((p) => p.role === "input").length;
          const n = spec.variables.filter((v) => v.model === m.id).length;
          return (
            <button
              key={m.id}
              className="sg-node"
              style={{ left: x, top: y, width, height }}
              onClick={() => select(m.id)}
              aria-pressed={focus === m.id}
              aria-label={"Inspect " + m.name}
              title={m.name}
            >
              <span>
                <Box size={14} />
                <strong>{m.name}</strong>
              </span>
              <small>
                {inputs} in <ArrowRight size={12} /> {m.ports.length - inputs}{" "}
                out {n > 0 && " · " + n + " variable" + (n > 1 ? "s" : "")}
              </small>
              <small className={m.active ? "sg-active" : undefined}>
                {m.active ? "Driving study" : "Available"}
              </small>
            </button>
          );
        })}
      </div>
    </div>
  );
}
