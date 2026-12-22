import type { Page } from "./document.ts";
import { missionSpecReferences } from "./missionProfile.ts";
import { blueprintSpecReferences } from "./parametricBlueprint.ts";
import { synthesizerSpecReferences } from "./catalogSynthesizer.ts";
import { queryReferences } from "./liveTable.ts";
import { project } from "./worksheetProjection.ts";

// Follow actual row bindings. Views consume their sources, but a chart or a
// model boundary must never turn two independent inputs into dependencies.
export function canvasRelations(page: Page) {
  const p = project(page);
  const inputs = new Map<string, Set<string>>();
  const uses = new Map<string, Set<string>>();
  const objects = new Map<string, "row" | "plot" | "view" | "model">();
  const views = new Map<string, Set<string>>();
  function add(map: Map<string, Set<string>>, key: string, source: string) {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Set()));
    set.add(source);
  }
  function bind(id: string, source: string) {
    add(inputs, id, source);
    add(uses, source, id);
  }
  function observe(id: string, source: string) {
    add(views, source, id);
    bind(id, source);
  }
  const problems = new Map(
    page.problems?.map((problem) => [problem.id, problem.space]),
  );
  for (const r of page.regions) {
    objects.set(r.id, r.liveView ? "view" : "row");
    for (const source of Object.values(p.bindings[r.id] ?? {}))
      bind(r.id, source);
    if (r.source) bind(r.id, r.source.dataset);
    if (r.indexedBinding) bind(r.id, r.indexedBinding.dataset);
    for (const panel of r.liveView?.panels ?? []) {
      if ("query" in panel) {
        for (const key of queryReferences(panel.query)) observe(r.id, key);
      } else if (panel.kind === "search") {
        const space = problems.get(panel.source);
        if (!space) continue;
        for (const goal of [space.objective, ...(space.objectives ?? [])])
          observe(r.id, goal.id);
        for (const key of space.requirements) bind(r.id, key);
        for (const variable of space.variables) bind(r.id, variable.id);
        for (const key of space.constants ?? []) bind(r.id, key);
      } else if (panel.kind === "crossover") {
        observe(r.id, panel.crossover.metricId);
        bind(r.id, panel.crossover.sweepId);
      } else if (panel.kind === "matrix") {
        const space = problems.get(panel.matrix.problemId);
        if (space) observe(r.id, space.objective.id);
      } else if (panel.kind === "mission") {
        for (const id of missionSpecReferences(panel.mission)) bind(r.id, id);
      } else if (panel.kind === "blueprint") {
        for (const id of blueprintSpecReferences(panel.blueprint))
          bind(r.id, id);
      } else if (panel.kind === "synthesizer") {
        for (const id of synthesizerSpecReferences(panel.synthesizer))
          bind(r.id, id);
      } else if (panel.kind === "external") {
        for (const id of Object.values(panel.external.inputBindings))
          bind(r.id, id);
        for (const id of Object.values(panel.external.outputBindings))
          bind(id, r.id);
      } else observe(r.id, panel.source);
    }
  }
  for (const plot of page.plots) {
    objects.set(plot.id, "plot");
    for (const output of [plot.output, ...(plot.extraOutputs ?? [])])
      observe(plot.id, output);
    bind(plot.id, plot.input);
    if (plot.view?.measurements) bind(plot.id, plot.view.measurements.dataset);
  }
  const models = new Map(page.models?.map((m) => [m.id, m]));
  for (const m of models.values()) {
    objects.set(m.id, "model");
    for (const key of [...m.inputs, ...m.outputs]) add(inputs, m.id, key);
    for (const key of m.outputs) add(uses, m.id, key);
  }
  function walk(root: string, map: Map<string, Set<string>>) {
    const seen = new Set([root]);
    for (const key of seen)
      for (const entry of map.get(key) ?? []) seen.add(entry);
    seen.delete(root);
    return seen;
  }
  return (id: string) => {
    if (!objects.has(id)) return;
    const upstream = walk(id, inputs),
      downstream = walk(id, uses);
    const peers = new Set<string>();
    for (const key of inputs.get(id) ?? []) {
      if (views.get(key)?.has(id))
        for (const peer of views.get(key)!) peers.add(peer);
    }
    const related = new Set([...upstream, ...downstream, ...peers]);
    const owners = new Set<string>();
    for (const m of models.values())
      if (m.members.some((key) => key === id || related.has(key)))
        owners.add(m.id);
    return [...new Set([...related, ...owners])].flatMap((key) => {
      const kind = objects.get(key);
      if (!kind || key === id) return [];
      const role = peers.has(key)
        ? "peer"
        : owners.has(key)
          ? "model"
          : upstream.has(key)
            ? "source"
            : "dependent";
      const check = p.kinds[key] === "constraint";
      return [
        {
          id: key,
          kind,
          role,
          ...(check && { pass: p.solved.constraints.get(key)?.pass ?? null }),
        },
      ];
    });
  };
}
