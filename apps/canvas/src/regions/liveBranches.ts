import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import type { DiscoveryView, SavedDiscovery } from "./savedDiscovery.ts";
import type { LiveRequest } from "./liveDesign.ts";
import { ancestors, project } from "./worksheetProjection.ts";

export type BranchLocation = { problem: string; entry?: string };
export type BranchState = { live: LiveRequest; view: DiscoveryView };

// Walk both ways. A sibling can have its own bounds and cases. Only IDs, never
// a name or similar score, establish the relationship.
export function branchFamily(page: Page, problem: EngineeringProblem) {
  const studies = new Map(page.problems?.map((p) => [p.id, p]));
  const ids = new Set([problem.id]);
  const links = new Map<string, Set<string>>();
  function add(id: string, next: string) {
    if (!links.has(id)) links.set(id, new Set());
    links.get(id)!.add(next);
  }
  for (const p of studies.values())
    for (const d of p.discoveries ?? []) {
      const source = d.view?.parent?.problem;
      if (source && studies.has(source)) {
        add(source, p.id);
        add(p.id, source);
      }
    }
  for (const id of ids) for (const next of links.get(id) ?? []) ids.add(next);
  const family: { study: EngineeringProblem; entry: SavedDiscovery }[] = [];
  for (const study of studies.values())
    if (ids.has(study.id))
      for (const entry of study.discoveries ?? [])
        family.push({ study, entry });
  return family;
}

export function branchContext(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  solved?: LiveRequest["inputs"],
  worstCase?: number | null,
) {
  const p = project(page);
  const upstream = new Set([
    request.objective,
    ...ancestors(p, request.objective),
  ]);
  const bounds = problem.space.variables.flatMap(({ id, low, high }) => {
    const auto = request.free.includes(id);
    const value = auto ? solved?.[id] : request.inputs[id];
    if (value === undefined || !upstream.has(id)) return [];
    const edge = value <= low ? "low" : value >= high ? "high" : undefined;
    return edge ? [{ id, edge, auto, value }] : [];
  });
  const cases = problem.space.cases.flatMap((c, index) => {
    const inputs = Object.keys(c.inputs).filter((id) => upstream.has(id));
    return inputs.length
      ? [
          {
            index: index + 1,
            name: c.name,
            inputs,
            limiting: worstCase === index + 1,
          },
        ]
      : [];
  });
  return { bounds, cases };
}

export function inheritView(
  view: DiscoveryView,
  space: EngineeringProblem["space"],
  request: LiveRequest,
  parent?: DiscoveryView["parent"],
): DiscoveryView {
  const ids = space.variables.map((v) => v.id);
  const order = [
    ...view.order.filter((id) => ids.includes(id)),
    ...ids.filter((id) => !view.order.includes(id)),
  ];
  const focus = Object.fromEntries(
    space.variables.flatMap(({ id, low, high }) => {
      const f = view.focus[id];
      return f &&
        f.low >= low &&
        f.high <= high &&
        request.inputs[id] >= f.low &&
        request.inputs[id] <= f.high
        ? [[id, f]]
        : [];
    }),
  );
  // A newly exposed driver was held at its worksheet seed in the source.
  const pin = view.pin && { ...request.inputs, ...view.pin };
  const fits =
    pin &&
    space.variables.every(
      ({ id, low, high }) => pin[id] >= low && pin[id] <= high,
    ) &&
    Object.keys(pin).length === ids.length;
  return {
    order,
    focus,
    ...(fits && { pin }),
    ...(view.paused && { paused: true }),
    ...(parent && { parent }),
  };
}
