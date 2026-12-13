import type { Page } from "../document";
import { project } from "../worksheetProjection";
import { useState } from "react";

type Props = {
  page: Page;
  inputs: string[];
  outputs: string[];
  label: (id: string) => string;
  value: (id: string) => string;
  inspect: (id: string) => void;
};

/** Trace actual upstream worksheet bindings, including dataset sources.
 * An exposed input may be an alias, so the walk ends at that input. */
function diagramEdges(page: Page, inputs: string[], outputs: string[]) {
  const p = project(page);
  const sources = new Map<string, string[]>();
  for (const r of page.regions)
    if (r.source) sources.set(r.id, [r.source.dataset]);
  for (const r of page.dataRelations || [])
    sources.set(r.id, [r.dataset, r.output]);
  const index = new Map(inputs.map((id, i) => [id, i]));
  return outputs.flatMap((output, j) => {
    const seen = new Set<string>(),
      stack = [output],
      edges: { from: number; to: number }[] = [];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const i = index.get(id);
      if (i !== undefined) {
        edges.push({ from: i, to: j });
        continue;
      }
      stack.push(
        ...Object.values(p.bindings[id] || {}),
        ...(sources.get(id) || []),
      );
    }
    return edges;
  });
}

export function ModelDependencyDiagram({
  page,
  inputs,
  outputs,
  label,
  value,
  inspect,
}: Props) {
  const [focus, setFocus] = useState<string>();
  // Keep the diagram legible for wide interfaces. The full boundary is available inside the model.
  const left = inputs.slice(0, 6),
    right = outputs.slice(0, 6);
  const edges = diagramEdges(page, left, right);
  const height = Math.max(left.length, right.length, 1) * 49;
  const y = (i: number, count: number) => (height * (i + 0.5)) / count;
  const shown = (from: number, to: number) =>
    !focus || focus === left[from] || focus === right[to];
  const column = (ids: string[], output: boolean) => (
    <div className="mx-diagram-ports">
      {ids.map((id, i) => {
        const links = edges.filter((e) => (output ? e.to === i : e.from === i));
        const related = links.map((e) =>
          label(output ? left[e.from] : right[e.to]),
        );
        const relation = related.length
          ? ` · ${output ? "Depends on" : "Feeds"} ${related.join(", ")}`
          : "";
        const title = `${label(id)} · ${value(id)}${relation}`;
        return (
          <button
            key={id}
            type="button"
            data-quantity-id={id}
            data-muted={
              (focus !== undefined &&
                id !== focus &&
                !links.some((e) => shown(e.from, e.to))) ||
              undefined
            }
            title={title}
            aria-label={`Inspect model ${output ? "output" : "input"} ${label(id)}${relation}`}
            onMouseEnter={() => setFocus(id)}
            onMouseLeave={() => setFocus(undefined)}
            onFocus={() => setFocus(id)}
            onBlur={() => setFocus(undefined)}
            onClick={() => inspect(id)}
          >
            <span>{label(id)}</span>
            <b>{value(id)}</b>
          </button>
        );
      })}
    </div>
  );
  if (!left.length || !right.length)
    return (
      <p className="mx-unavailable">
        Expose inputs and outputs in Edit ports to see their connections.
      </p>
    );
  return (
    <div
      className="mx-diagram"
      role="group"
      aria-label="Model dependency diagram"
    >
      <div className="mx-flow" style={{ height }}>
        {column(left, false)}
        <svg
          viewBox={`0 0 60 ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {edges.map(({ from, to }) => {
            const a = y(from, left.length),
              b = y(to, right.length);
            return (
              <path
                key={from + "-" + to}
                data-muted={!shown(from, to) || undefined}
                d={`M0 ${a} C29 ${a} 29 ${b} 58 ${b} m-5 -3 l5 3 -5 3`}
              />
            );
          })}
        </svg>
        {column(right, true)}
      </div>
      {edges.length === 0 && (
        <small>No resolved links between the ports shown.</small>
      )}
      {(left.length < inputs.length || right.length < outputs.length) && (
        <small>
          Showing {left.length} of {inputs.length} inputs and {right.length} of{" "}
          {outputs.length} outputs.
        </small>
      )}
    </div>
  );
}
