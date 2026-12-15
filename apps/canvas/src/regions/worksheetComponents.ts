/** Instantiate a model network in the worksheet's own language. The resulting
 * equations, links and folded interfaces have one owner and one evaluator. */
import * as f from "@manifold/foundation";
import {
  evaluate,
  parse,
  references,
  type MathSource,
} from "../notebook/math.ts";
import {
  componentSource,
  prefixComponentRows,
  type ComponentSource,
} from "./componentSource.ts";
import type { Page, Point, RegionSession } from "./document.ts";
import { inspectModel, modelViews } from "./modelCommands.ts";
import {
  modelParent,
  validateModels,
  validateWorksheetInterface,
  type NestedModel,
} from "./models.ts";
import { PageEdit } from "./pageEdits.ts";
import { freeRegionPosition, positions, REGION_STEP } from "./pageLayout.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { project } from "./worksheetProjection.ts";

export type WorksheetComponentRequest = {
  instance: string;
  revision: string;
  prefix: string;
  bindings?: Record<string, string>;
  at?: Point;
};

const statement = (row: MathSource) =>
  parse(row.text, undefined, row.mathVersion);
function inputQuantity(row: MathSource) {
  return evaluate(
    statement(row).expression,
    () => {
      throw Error("A model input must have a literal value.");
    },
    row.mathVersion,
  );
}

// Never capture a currently unresolved expression or shadow a different scenario.
function reservedNames(page: Page) {
  const used = new Set<string>();
  for (const context of page.contexts) {
    const p = project(page, context.id);
    for (const name of Object.keys(p.sources)) used.add(name);
    for (const s of p.statements.values()) {
      used.add(s.name);
      for (const name of references(s.expression)) used.add(name);
    }
  }
  for (const region of page.regions)
    if (region.indexedBinding) used.add(region.indexedBinding.name);
  return used;
}

function suggestPrefix(source: ComponentSource, used: Set<string>) {
  const base =
    source.name
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^[^A-Za-z]+|_+$/g, "")
      .slice(0, 24)
      .toLowerCase() || "part";
  const names = source.rows.map((row) => statement(row).name);
  let prefix = base,
    suffix = 2;
  while (names.some((name) => used.has(prefix + "_" + name)))
    prefix = base + suffix++;
  return prefix;
}

function instanceViews(session: RegionSession) {
  return modelViews(session.document).filter(
    (v) => v.alternative === null && v.reference.selection.kind === "follow",
  );
}

function inputLinks(session: RegionSession, instance: string) {
  const { body } = inspectModel(session, instance);
  const links = new Map<
    string,
    { instance: string; port: string; name: string } | "observation"
  >();
  for (const [port, binding] of Object.entries(body.inputs)) {
    if (binding.kind !== "reference") continue;
    const { reference } = binding,
      { selector, item } = reference;
    const selected = f.resolve(session.document, reference);
    if (selected.status !== "resolved")
      throw Error(
        "Resolve the model connection before using it in the worksheet.",
      );
    if (selected.revision.schema === "csv-observation@1") {
      links.set(port, "observation");
    } else if (
      selected.revision.schema === "scalar-model-instance@1" &&
      f.object(selector) &&
      selector.kind === "model-port" &&
      typeof selector.port === "string" &&
      selected.revision.id === f.current(session.document, item)?.id
    ) {
      links.set(port, {
        instance: item,
        port: selector.port,
        name: session.document.items.get(item)!.label,
      });
    } else
      throw Error(
        "This connection cannot be reproduced from the current model output.",
      );
  }
  return links;
}

export function worksheetComponent(
  session: RegionSession,
  instance: string,
  used = reservedNames(session.state),
) {
  const source = componentSource(session, instance);
  const { rows, inputs, outputs, ...info } = source;
  const prefix = suggestPrefix(source, used);
  const page = session.state,
    p = project(page),
    links = inputLinks(session, instance);
  const symbols = new Map(
    prefixComponentRows(source, prefix).map((row) => [
      row.id,
      statement(row).name,
    ]),
  );
  return {
    ...info,
    prefix,
    inputs: inputs.map((input) => {
      const link = links.get(input.id);
      const q = inputQuantity(rows.find((row) => row.id === input.id)!);
      const choices = page.regions.flatMap(({ id, displayUnit }) => {
        const s = p.statements.get(id),
          value = responseQuantity(p, id);
        if (
          !s ||
          s.anonymous ||
          s.relation !== "=" ||
          p.sources[s.name]?.length !== 1 ||
          !value ||
          !sameResponseUnits(q, value)
        )
          return [];
        return [
          {
            id,
            name: s.name,
            value: displayWorksheetValue(value, displayUnit),
          },
        ];
      });
      const extra: { linkedModel?: string; observation?: true } =
        link === "observation"
          ? { observation: true }
          : link
            ? { linkedModel: link.name }
            : {};
      return {
        ...input,
        choices,
        ...extra,
      };
    }),
    outputs: outputs.map((out) => ({ ...out, symbol: symbols.get(out.id)! })),
  };
}

export function discoverWorksheetComponents(session: RegionSession) {
  const used = reservedNames(session.state);
  const items: ReturnType<typeof worksheetComponent>[] = [],
    unavailable: { instance: string; reason: string }[] = [];
  for (const instance of new Set(
    instanceViews(session).map((v) => v.reference.item),
  )) {
    try {
      items.push(worksheetComponent(session, instance, used));
    } catch (error) {
      unavailable.push({ instance, reason: (error as Error).message });
    }
  }
  return { items, unavailable };
}

type Placement = {
  instance: string;
  id: string;
  inputs: Record<string, string>;
  outputs: Record<string, string>;
};

function placement(session: RegionSession, instance: string) {
  const page = session.state,
    current = positions(page);
  const view = instanceViews(session).find(
    (v) => v.reference.item === instance,
  );
  if (!view) throw Error("Choose a current scalar model on this canvas.");
  const occupied = [
    ...[...session.document.views.entries()].map(([, { x, y }]) => ({
      x,
      y,
      width: 400,
      height: 320,
    })),
    ...Object.entries({ ...current, ...page.layout })
      .filter(([id]) => !modelParent(page, id))
      .map(([id, at]) => {
        const plot = page.plots.find((p) => p.id === id);
        return {
          ...at,
          width: plot?.width ?? 500,
          height:
            plot?.height ??
            (page.models?.some((m) => m.id === id) ? 320 : REGION_STEP),
        };
      }),
  ];
  return { start: { x: view.x + 420, y: view.y }, occupied };
}

/** Plan the whole network before publication. Consume each shared upstream
 * instance once, even in a diamond. Bindings on the root replace source edges. */
export function planWorksheetComponent(
  session: RegionSession,
  request: WorksheetComponentRequest,
) {
  if (
    !request ||
    typeof request.prefix !== "string" ||
    !/^[A-Za-z][A-Za-z0-9_]*$/.test(request.prefix)
  )
    throw Error(
      "Start the component prefix with a letter and use letters, numbers or underscores.",
    );
  const { instance, revision, prefix, at, bindings = {} } = request;
  if (!bindings || typeof bindings !== "object" || Array.isArray(bindings))
    throw Error("Choose input bindings by model port and worksheet ID.");
  const { start, occupied } = placement(session, instance);
  const old = session.state,
    before = project(old),
    edit = new PageEdit(old),
    page = edit.page;
  const used = reservedNames(old);
  const added = new Map<string, Placement>(),
    active = new Set<string>(),
    symbols = new Map<string, string>();
  const models: NestedModel[] = [];
  const checks = new Map<string, ReturnType<typeof inputQuantity>>();
  function add(item: string): Placement {
    const prior = added.get(item);
    if (prior) return prior;
    if (active.has(item))
      throw Error("Cyclic model connections need a solver boundary.");
    active.add(item);
    const source = componentSource(session, item),
      root = item === instance;
    if (root && source.revision !== revision)
      throw Error("The model changed. Review its inputs and revision again.");
    const local = root ? prefix : suggestPrefix(source, used);
    const rows = prefixComponentRows(source, local);
    const ids = new Map(
      rows.map((row) => [row.id, "region-" + crypto.randomUUID()]),
    );
    const localNames = new Map<string, string>();
    for (const row of rows) {
      const name = statement(row).name,
        id = ids.get(row.id)!;
      if (used.has(name))
        throw Error(
          name + " is already in use. Choose another component prefix.",
        );
      used.add(name);
      symbols.set(id, name);
      localNames.set(name, id);
    }
    const ports = (list: { id: string }[]) =>
      Object.fromEntries(list.map(({ id }) => [id, ids.get(id)!])) as Record<
        string,
        string
      >;
    const result: Placement = {
      instance: item,
      id: "model-" + crypto.randomUUID(),
      inputs: ports(source.inputs),
      outputs: ports(source.outputs),
    };
    const connections = new Map<string, string>();
    if (root)
      for (const [port, id] of Object.entries(bindings)) {
        if (!Object.hasOwn(result.inputs, port))
          throw Error("Unknown component input port: " + port);
        const s = before.statements.get(id);
        if (
          !s ||
          s.anonymous ||
          s.relation !== "=" ||
          before.sources[s.name]?.length !== 1 ||
          !responseQuantity(before, id)
        )
          throw Error(
            "Choose a resolved, unambiguous worksheet quantity or result.",
          );
        connections.set(port, id);
        symbols.set(id, s.name);
      }
    for (const [port, link] of inputLinks(session, item)) {
      if (connections.has(port) || link === "observation") continue;
      const upstream = add(link.instance);
      if (!Object.hasOwn(upstream.outputs, link.port))
        throw Error("The upstream output is unavailable.");
      connections.set(port, upstream.outputs[link.port]);
    }
    const point =
      root && at !== undefined ? at : freeRegionPosition(start, 320, occupied);
    if (
      !point ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      Math.abs(point.x) > 1e6 ||
      Math.abs(point.y) > 1e6
    )
      throw Error("Choose finite component coordinates within ±1,000,000.");
    occupied.push({ ...point, width: 400, height: 320 });
    edit.layout[result.id] = { x: point.x, y: point.y };
    page.regions = [
      ...page.regions,
      ...rows.map((row, index) => {
        const id = ids.get(row.id)!,
          linked = connections.get(row.id);
        edit.layout[id] = { x: 110, y: 130 + index * REGION_STEP };
        if (linked) {
          const alias = symbols.get(linked)!;
          checks.set(id, inputQuantity(row));
          edit.links(id)[alias] = linked;
          return {
            id,
            text: symbols.get(id) + " = " + alias,
            mathVersion: 3 as const,
          };
        }
        for (const name of references(statement(row).expression)) {
          const target = localNames.get(name);
          if (!target) throw Error("Missing private model symbol: " + name);
          edit.links(id)[name] = target;
        }
        return { ...row, id };
      }),
    ];
    const inputs = source.inputs.map((p) => result.inputs[p.id]),
      outputs = source.outputs.map((p) => result.outputs[p.id]);
    models.push({
      id: result.id,
      name: (local + " · " + source.name).slice(0, 80),
      members: [...ids.values()],
      inputs,
      outputs,
      presentation: { folded: true, primaryOutput: outputs[0] },
      componentOrigin: {
        instance: item,
        revision: source.revision,
        definition: source.definition,
        definitionRevision: source.definitionRevision,
        rows: Object.fromEntries(ids),
      },
    });
    added.set(item, result);
    active.delete(item);
    return result;
  }
  const result = add(instance);
  page.models = [...(old.models ?? []), ...models];
  if (page.regions.length > 256)
    throw Error("This component network would exceed 256 worksheet regions.");
  validateModels(
    page,
    session.artifacts.flatMap((a) => [
      a.id,
      ...(a.views ?? []).map((v) => v.id),
    ]),
  );
  for (const context of page.contexts) {
    const after = project(page, context.id);
    for (const [id, q] of checks) {
      const s = after.statements.get(id);
      if (
        !s ||
        s.expression.kind !== "name" ||
        !sameResponseUnits(q, responseQuantity(after, id))
      )
        throw Error(
          "Choose a resolved source with compatible units for " +
            s?.name +
            " in " +
            context.label +
            ".",
        );
    }
    for (const model of models)
      for (const id of model.members) {
        if (after.errors.has(id) || !responseQuantity(after, id))
          throw Error(
            model.name +
              " in " +
              context.label +
              ": " +
              (after.errors.get(id) ?? "Unresolved component result."),
          );
      }
  }
  for (const model of models)
    validateWorksheetInterface(page, model, session.artifacts);
  const upstream = [...added.values()].filter((m) => m !== result);
  return { page, result: { ...result, upstream } };
}

export function insertWorksheetComponent(
  session: RegionSession,
  request: WorksheetComponentRequest,
) {
  return session.insertWorksheetComponent(request);
}
