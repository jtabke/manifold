/** Hierarchy is containment and an explicit interface over existing identities.
 * Evaluation continues to use the worksheet's existing bindings and contexts. */
import { project, scenarioConnections } from "./worksheetProjection.ts";
import { MAX_PAGE_REGIONS } from "./resultSnapshot.ts";
import type { Page } from "./document.ts";
import type { CanvasTool } from "./canvasScene.ts";
import type { Artifact } from "./artifacts.ts";
export const MODEL_ICONS = [
  "box",
  "clock",
  "layers",
  "fan",
  "battery",
  "scale",
  "workflow",
] as const;
export const MODEL_SHAPES = [
  "plain",
  "pill",
  "stack",
  "frame",
  "slant",
  "double",
  "band",
] as const;
export const MODEL_EXTERIORS = [
  "interface",
  "parameters",
  "results",
  "diagram",
  "equation",
  "response",
  "artifact",
] as const;
export type ModelExterior = {
  kind: (typeof MODEL_EXTERIORS)[number];
  /** A view reference, never ownership or a computational dependency. */
  source?: string;
};
export type ModelAppearancePatch = Pick<
  NonNullable<NestedModel["presentation"]>,
  "icon" | "shape" | "exterior"
> & { primaryOutput?: string | null; exploreInput?: string | null };
export type SubsystemVariant = {
  id: string;
  name: string;
  description?: string;
  /** Map of member region ID -> complete equation text for this physics implementation. */
  equations: Record<string, string>;
};
export type NestedModel = {
  id: string;
  name: string;
  members: string[];
  inputs: string[];
  outputs: string[];
  /** Polymorphic physics implementations sharing this subsystem's port contract. */
  variants?: SubsystemVariant[];
  activeVariant?: string;
  /** Historical IDs at placement. Later worksheet edits never follow or mutate the source. */
  componentOrigin?: {
    instance: string;
    revision: string;
    definition: string;
    definitionRevision: string;
    rows: Record<string, string>;
  };
  /** Optional visual annotations. They never classify physics or establish bindings. */
  presentation?: {
    /** A persistent compact exterior. Entering the model still opens its worksheet. */
    folded?: true;
    icon?: (typeof MODEL_ICONS)[number];
    shape?: (typeof MODEL_SHAPES)[number];
    description?: string;
    at?: { x: number; y: number };
    primaryOutput?: string;
    exploreInput?: string;
    exterior?: ModelExterior;
  };
};
export type ModelRepresentation = {
  id: string;
  input?: string;
  output?: string;
  extraOutputs?: string[];
};
/** Additional views and attached tools travel with their source across scopes. */
export function worksheetMemberId(
  id: string,
  artifacts: readonly Artifact[],
  tools: readonly CanvasTool[],
) {
  const tool = tools.find((t) => t.id === id);
  return (
    artifacts.find((a) => a.views?.some((v) => v.id === id))?.id ??
    tool?.artifact ??
    tool?.object ??
    id
  );
}

export const modelParent = (page: Page, id: string) =>
  page.models?.find((m) => m.members.includes(id))?.id;
export function modelPath(page: Page, id?: string): NestedModel[] {
  const result: NestedModel[] = [],
    seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const m = page.models?.find((m) => m.id === id);
    if (!m) break;
    result.unshift(m);
    id = modelParent(page, id);
  }
  return result;
}
export function modelContents(page: Page, members: string[]): Set<string> {
  const found = new Set<string>();
  const visit = (id: string) => {
    if (found.has(id)) return;
    found.add(id);
    page.models?.find((m) => m.id === id)?.members.forEach(visit);
  };
  members.forEach(visit);
  return found;
}
export function modelBoundary(
  page: Page,
  members: string[],
  representations: ModelRepresentation[] = [],
) {
  const inside = modelContents(page, members),
    p = project(page);
  const incoming = new Set<string>(),
    outgoing = new Set<string>();
  const edges: {
    source: string;
    target: string;
    kind: "computation" | "evidence" | "representation";
  }[] = [];
  for (const [target, bindings] of Object.entries(p.bindings))
    for (const source of Object.values(bindings))
      edges.push({ source, target, kind: "computation" });
  for (const region of page.regions)
    if (region.source)
      edges.push({
        source: region.source.dataset,
        target: region.id,
        kind: "evidence",
      });
  for (const r of page.dataRelations || [])
    edges.push(
      { source: r.dataset, target: r.id, kind: "evidence" },
      { source: r.output, target: r.id, kind: "computation" },
    );
  const views = [...page.plots, ...representations];
  for (const r of views)
    for (const source of [r.input, r.output, ...(r.extraOutputs ?? [])])
      if (source) edges.push({ source, target: r.id, kind: "representation" });
  const crossing = edges.filter(
    (e) => inside.has(e.source) !== inside.has(e.target),
  );
  const routes = scenarioConnections(page);
  const redirected = new Map(
    routes.map(({ target, source }) => [target, source]),
  );
  for (const e of crossing) {
    // A substitution feeds the replacement from the old inputs and returns
    // its results through the old outputs. Those public roles are unchanged.
    if (e.kind === "computation" && redirected.get(e.target) === e.source) {
      const port = inside.has(e.source) ? e.source : e.target;
      const owner = page.models?.find((m) => m.members.includes(port));
      if (owner?.outputs.includes(port)) {
        outgoing.add(port);
        continue;
      }
      if (owner?.inputs.includes(port)) {
        incoming.add(port);
        continue;
      }
    }
    // An external plot sweeping an assigned input uses its existing input
    // port. It does not turn the driver into another model output.
    if (
      inside.has(e.source) &&
      e.kind === "representation" &&
      p.kinds[e.source] === "quantity" &&
      views.some((v) => v.id === e.target && v.input === e.source)
    )
      incoming.add(e.source);
    else if (inside.has(e.source)) outgoing.add(e.source);
    else {
      const s = p.statements.get(e.target);
      // An assigned input replaced by a reviewed alias keeps its own port.
      incoming.add(
        s?.relation === "=" && s.expression.kind === "name"
          ? e.target
          : e.source,
      );
    }
  }
  const assigned = [...inside].filter(
    (id) =>
      p.kinds[id] === "quantity" ||
      !!page.regions.find((r) => r.id === id)?.data,
  );
  const results = [...inside].filter(
    (id) =>
      p.kinds[id] === "equation" ||
      page.dataRelations?.some((r) => r.id === id),
  );
  return {
    inside,
    crossing,
    routes: routes.filter((r) => inside.has(r.target)),
    requiredInputs: [...incoming],
    requiredOutputs: [...outgoing],
    inputs: [...new Set([...incoming, ...assigned])],
    outputs: [...new Set([...outgoing, ...results, ...assigned])],
  };
}
/** Prefer computed endpoints over intermediate steps or assigned values.
 * Required crossing ports are retained even if another equation uses them. */
export function defaultFoldedOutputs(
  page: Page,
  members: string[],
  representations: ModelRepresentation[] = [],
) {
  const boundary = modelBoundary(page, members, representations);
  const p = project(page);
  const consumed = new Set<string>();
  for (const id of boundary.inside) {
    if (p.kinds[id] !== "equation") continue;
    for (const source of Object.values(p.bindings[id] ?? {}))
      consumed.add(source);
  }
  const results = boundary.outputs.filter(
    (id) =>
      (p.kinds[id] === "equation" && !consumed.has(id)) ||
      page.dataRelations?.some((r) => r.id === id),
  );
  // Preserve the folding proposal for pre-existing plots, including their
  // swept quantities. A driver already exposed as an input need not be
  // duplicated as an output when a new external plot is attached later.
  const visibleSources = boundary.crossing
    .filter((e) => boundary.inside.has(e.source))
    .map((e) => e.source);
  return [...new Set([...results, ...visibleSources])];
}

/** A failed or unresolved requirement must survive the change of representation. */
export function modelChecks(page: Page, model: NestedModel) {
  const p = project(page);
  const inside = modelContents(page, model.members);
  return page.regions.flatMap(({ id }) =>
    p.kinds[id] === "constraint" &&
    (inside.has(id) ||
      Object.values(p.bindings[id] ?? {}).some((source) =>
        model.outputs.includes(source),
      ))
      ? [{ id, pass: p.solved.constraints.get(id)?.pass ?? null }]
      : [],
  );
}

/** Validate at creation. Later edits can leave a visible interface review pending. */
export function validateWorksheetInterface(
  page: Page,
  model: NestedModel,
  representations: ModelRepresentation[] = [],
) {
  const boundary = modelBoundary(page, model.members, representations);
  for (const kind of ["inputs", "outputs"] as const) {
    const required =
      kind === "inputs" ? boundary.requiredInputs : boundary.requiredOutputs;
    if (required.some((id) => !model[kind].includes(id)))
      throw Error(`Keep all crossing ${kind} exposed on the worksheet model.`);
    if (model[kind].some((id) => !boundary[kind].includes(id)))
      throw Error(
        `Choose worksheet model ${kind} from the proposed interface.`,
      );
  }
}
export function validateModels(page: Page, representationIds: string[] = []) {
  const models = page.models;
  if (models === undefined) return;
  if (!Array.isArray(models) || models.length > 32)
    throw Error("Invalid model hierarchy.");
  const safe = (id: unknown): id is string =>
    typeof id === "string" &&
    /^[a-z][a-z0-9-]{0,99}$/.test(id) &&
    !["constructor", "prototype"].includes(id);
  const known = new Set([
    ...page.regions.map((r) => r.id),
    ...page.plots.map((r) => r.id),
    ...(page.dataRelations || []).map((r) => r.id),
    ...representationIds,
  ]);
  for (const m of models) {
    if (
      !m ||
      !safe(m.id) ||
      known.has(m.id) ||
      typeof m.name !== "string" ||
      !m.name.trim() ||
      m.name.length > 80
    )
      throw Error("Invalid model identity.");
    known.add(m.id);
  }
  const owned = new Set<string>();
  for (const m of models) {
    for (const list of [m.members, m.inputs, m.outputs])
      if (
        !Array.isArray(list) ||
        list.length > MAX_PAGE_REGIONS ||
        new Set(list).size !== list.length ||
        !list.every((id) => safe(id) && known.has(id))
      )
        throw Error("Invalid model references.");
    for (const id of m.members) {
      if (owned.has(id) || id === m.id)
        throw Error("Content can belong to only one model.");
      owned.add(id);
    }
    const visit = (id: string, path: Set<string>) => {
      if (path.has(id))
        throw Error("Model containment cannot contain a cycle.");
      const child = models.find((m) => m.id === id);
      if (child)
        for (const member of child.members)
          visit(member, new Set([...path, id]));
    };
    visit(m.id, new Set());
    const inside = modelContents(page, m.members);
    if (m.outputs.some((id) => !inside.has(id)))
      throw Error("Model outputs must belong to its contents.");
    const origin = m.componentOrigin;
    if (
      origin !== undefined &&
      (!origin ||
        typeof origin !== "object" ||
        ![
          origin.instance,
          origin.revision,
          origin.definition,
          origin.definitionRevision,
        ].every(
          (id) => typeof id === "string" && id.length > 0 && id.length <= 256,
        ) ||
        !origin.rows ||
        typeof origin.rows !== "object" ||
        Array.isArray(origin.rows) ||
        Object.keys(origin.rows).length > 32 ||
        !Object.entries(origin.rows).every(
          ([row, id]) => /^[A-Za-z][A-Za-z0-9_-]{0,60}$/.test(row) && safe(id),
        ))
    )
      throw Error("Invalid worksheet component origin.");
    validateModelPresentation(m);
    if (m.variants !== undefined) {
      if (!Array.isArray(m.variants) || m.variants.length > 12)
        throw Error("A subsystem supports up to 12 physics variants.");
      const seenVar = new Set<string>();
      for (const v of m.variants) {
        if (
          !v ||
          typeof v !== "object" ||
          Array.isArray(v) ||
          !safe(v.id) ||
          seenVar.has(v.id) ||
          typeof v.name !== "string" ||
          !v.name.trim() ||
          v.name.length > 80 ||
          (v.description !== undefined &&
            (typeof v.description !== "string" ||
              v.description.length > 200)) ||
          !v.equations ||
          typeof v.equations !== "object" ||
          Array.isArray(v.equations) ||
          !Object.keys(v.equations).length ||
          Object.keys(v.equations).length > 64
        )
          throw Error("Invalid subsystem variant definition.");
        seenVar.add(v.id);
        for (const [rid, text] of Object.entries(v.equations)) {
          if (
            !inside.has(rid) ||
            typeof text !== "string" ||
            !text.trim() ||
            text.length > 5000
          )
            throw Error(
              "Subsystem variant equations must target regions inside the subsystem.",
            );
        }
      }
      if (m.activeVariant !== undefined && !seenVar.has(m.activeVariant))
        throw Error("Active subsystem variant must match a defined variant.");
    } else if (m.activeVariant !== undefined) {
      throw Error("Active subsystem variant requires defined variants.");
    }
    for (const id of [...m.inputs, ...m.outputs])
      if (
        models.some((m) => m.id === id) ||
        page.plots.some((p) => p.id === id) ||
        representationIds.includes(id)
      )
        throw Error("Expose engineering objects, not display views.");
  }
}

/** Validate display annotations independently of external artifact membership. */
export function validateModelPresentation(m: NestedModel) {
  const visual = m.presentation;
  if (
    visual !== undefined &&
    (!visual ||
      typeof visual !== "object" ||
      Array.isArray(visual) ||
      (visual.folded !== undefined && visual.folded !== true) ||
      (visual.icon !== undefined && !MODEL_ICONS.includes(visual.icon)) ||
      (visual.shape !== undefined && !MODEL_SHAPES.includes(visual.shape)) ||
      (visual.exterior !== undefined &&
        (!visual.exterior ||
          typeof visual.exterior !== "object" ||
          Array.isArray(visual.exterior) ||
          !MODEL_EXTERIORS.includes(visual.exterior.kind) ||
          (["parameters", "results", "diagram"].includes(
            visual.exterior.kind,
          ) &&
            visual.exterior.source !== undefined) ||
          (visual.exterior.source !== undefined &&
            (typeof visual.exterior.source !== "string" ||
              !/^[a-z][a-z0-9-]{0,99}$/.test(visual.exterior.source) ||
              ["constructor", "prototype"].includes(
                visual.exterior.source,
              ))))) ||
      (visual.description !== undefined &&
        (typeof visual.description !== "string" ||
          visual.description.length > 160)) ||
      (visual.at !== undefined &&
        (!visual.at ||
          !Number.isFinite(visual.at.x) ||
          !Number.isFinite(visual.at.y) ||
          Math.abs(visual.at.x) + Math.abs(visual.at.y) > 1e6)) ||
      (visual.primaryOutput !== undefined &&
        !m.outputs.includes(visual.primaryOutput)) ||
      (visual.exploreInput !== undefined &&
        !m.inputs.includes(visual.exploreInput)))
  )
    throw Error("Invalid model presentation.");
}
