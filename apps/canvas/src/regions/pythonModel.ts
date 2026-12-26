/** Python models as canvas blocks.
 *
 * A block is an ordinary external compute node, so connections, operating corners
 * and stale results follow the rules those nodes already have. The function reads
 * and returns numbers in its declared units; the worksheet holds SI values. */
import { same, type Quantity } from "../notebook/math.ts";
import { scientificQuantity } from "../notebook/scientific.ts";
import type { ModelDeclaration, ModelHost } from "./declaredModel.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page, Point, RegionSession } from "./document.ts";
import type { ExternalComputeRequest } from "./externalCompute.ts";
import {
  evaluateExternalNodeStatus,
  type ExternalComputeNodeSpec,
} from "./externalComputeNode.ts";
import type { ExternalNodeResult } from "./externalNodeRun.ts";
import type { LivePanel } from "./liveView.ts";
import {
  PYTHON_MODEL_ADAPTER,
  fromModel,
  modelUnit,
  pythonModelNode,
  toModel,
  written,
  type PythonDataBinding,
} from "./pythonModelUnits.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  ancestors,
  inspectExternalNodeProjection,
  project,
} from "./worksheetProjection.ts";

export {
  PYTHON_MODEL_ADAPTER,
  pythonModelNode,
  type PythonDataBinding,
  type PythonModelNode,
} from "./pythonModelUnits.ts";

const VERSION = "1";
/** Folder-relative name of the declaration, without `.model.json`. */
const MODEL_ID = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9 _./:-]{0,199}$/;
const PREFIX = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

export type AddPythonModelResult = {
  /** The block. */
  view: string;
  inputs: Record<string, string>;
  outputs: Record<string, string>;
  dataBindings?: Record<string, PythonDataBinding>;
  checks: string[];
  corners: string[];
};

/** A unit such as K/W is drawn as a fraction and needs a taller row. */
const rowHeight = (text: string) => (text.includes("/") ? 82 : 58);
const COLUMN = { card: 300, results: 760 };
export const PYTHON_MODEL_WIDTH = 1010;

/** All Python blocks currently on the page, with their panel IDs and declared data outputs. */
function pythonBlocksOnPage(page: Page) {
  return page.regions.flatMap((r) =>
    (r.liveView?.panels ?? []).flatMap((panel) => {
      if (panel.kind !== "external") return [];
      const node = pythonModelNode(panel.external);
      return node
        ? [{ region: r.id, panel: panel.id, spec: panel.external, node }]
        : [];
    }),
  );
}

/** Pick an automatic instance prefix when inserting a duplicate model from the UI. */
export function nextPythonPrefix(
  page: Page,
  declaration: ModelDeclaration,
): string | undefined {
  const p = project(page);
  const existing = new Set<string>();
  for (const s of p.statements.values())
    if (s.relation === "=" && !s.anonymous) existing.add(s.name);
  const outputNames = new Set([
    ...(declaration.outputs ?? []).map((o) => o.name),
    ...declaration.gates.map((g) => g.output),
  ]);
  if (![...outputNames].some((name) => existing.has(name))) return undefined;
  const stem =
    declaration.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^[0-9]/, "m$&")
      .slice(0, 14) || "m";
  for (let n = 2; n < 100; n++) {
    const candidate = `${stem}_${n}`;
    if (
      ![...outputNames].some((name) => existing.has(`${candidate}_${name}`)) &&
      !declaration.inputs.some((i) => existing.has(`${candidate}_${i.name}`))
    )
      return candidate;
  }
  return undefined;
}

/** Dimension of a row, even if it belongs to an uncomputed Python block output. */
function rowQuantity(
  page: Page,
  projection: ReturnType<typeof project>,
  id: string,
): Quantity | undefined {
  const q = responseQuantity(projection, id);
  if (q) return q;
  for (const block of pythonBlocksOnPage(page)) {
    for (const [port, outId] of Object.entries(block.spec.outputBindings)) {
      if (outId === id) return wantedQuantity(block.node.units[port] ?? "");
    }
  }
  return undefined;
}

function resolveBindingTarget(
  page: Page,
  projection: ReturnType<typeof project>,
  ref: string,
  portName: string,
  unit: string,
): { id: string; name: string } {
  const byId = projection.statements.get(ref);
  let id: string | undefined;
  let name: string | undefined;
  if (byId && byId.relation === "=" && !byId.anonymous) {
    id = ref;
    name = byId.name;
  } else {
    const matches = projection.sources[ref] ?? [];
    if (matches.length === 1) {
      id = matches[0];
      name = ref;
    } else if (matches.length > 1) {
      throw Error(
        `Multiple rows define "${ref}". Bind "${portName}" by row ID instead.`,
      );
    }
  }
  if (!id || !name)
    throw Error(`Unknown target "${ref}" for input "${portName}".`);
  const region = page.regions.find((r) => r.id === id);
  if (!region || region.data || region.liveView)
    throw Error(`Input "${portName}" must bind to an equation or value row.`);
  const q = rowQuantity(page, projection, id);
  const wanted = wantedQuantity(unit);
  if (
    q &&
    (!same(q.dimension, wanted.dimension) || !!q.absolute !== !!wanted.absolute)
  )
    throw Error(
      `Cannot bind "${portName}" (${unit || "plain number"}) to "${name}" because their units do not match.`,
    );
  return { id, name };
}

function resolveDataBindingTarget(
  page: Page,
  target: { region: string; panel?: string; port: string },
  inputPort: string,
): PythonDataBinding {
  const blocks = pythonBlocksOnPage(page).filter(
    (b) =>
      b.region === target.region && (!target.panel || b.panel === target.panel),
  );
  if (!blocks.length)
    throw Error(
      `Unknown upstream Python block "${target.region}" for data input "${inputPort}".`,
    );
  if (blocks.length > 1)
    throw Error(
      `Specify a panel ID for upstream block "${target.region}" on data input "${inputPort}".`,
    );
  const block = blocks[0];
  if (!block.node.dataOutputs?.includes(target.port))
    throw Error(
      `Upstream block "${block.node.model}" does not declare data output "${target.port}".`,
    );
  return { region: block.region, panel: block.panel, port: target.port };
}

/** Add a block with its input rows, result rows, limits and corners. An input whose
 * name already exists on the canvas (or is explicitly wired in `bindings`) is connected
 * to that row. Pass `prefix` to create a namespaced instance alongside an existing one.
 * Never runs code. */
export function addPythonModel(
  session: RegionSession,
  request: {
    model: string;
    declaration: ModelDeclaration;
    prefix?: string;
    title?: string;
    /** Explicit scalar input wiring: portName -> worksheet region ID or symbol name. */
    bindings?: Readonly<Record<string, string>>;
    /** Explicit non-scalar data input wiring: portName -> upstream Python block port. */
    dataBindings?: Readonly<
      Record<string, { region: string; panel?: string; port: string }>
    >;
    at?: Point;
    scope?: string;
  },
): AddPythonModelResult {
  const { declaration, scope, bindings, dataBindings } = request;
  if (!MODEL_ID.test(request.model))
    throw Error("Name a model from the models folder, such as inverter.");
  const prefix = request.prefix?.trim() || undefined;
  if (prefix !== undefined && !PREFIX.test(prefix))
    throw Error(
      'Prefix must be an identifier such as "left" or "stage2" (letters, digits, underscore).',
    );
  const declaredInputs = new Set(declaration.inputs.map((i) => i.name));
  for (const port of Object.keys(bindings ?? {}))
    if (!declaredInputs.has(port))
      throw Error(`Unknown input port "${port}" for model "${request.model}".`);
  const declaredDataInputs = new Set(declaration.dataInputs ?? []);
  for (const port of Object.keys(dataBindings ?? {}))
    if (!declaredDataInputs.has(port))
      throw Error(
        `Unknown data input port "${port}" for model "${request.model}".`,
      );
  const scoped = (name: string) => (prefix ? `${prefix}_${name}` : name);

  return session.atomic((staged) => {
    const page = staged.state;
    const at = request.at ?? {
      x: page.origin.x,
      y: Math.max(
        page.origin.y,
        ...Object.values(page.layout).map((p) => p.y + 420),
      ),
    };
    const before = project(page);
    const existing = new Map<string, string>();
    for (const [id, s] of before.statements)
      if (s.relation === "=" && !s.anonymous) existing.set(s.name, id);
    const next = { inputs: at.y, results: at.y };
    const row = (text: string, column: keyof typeof next) => {
      const x = at.x + (column === "results" ? COLUMN.results : 0);
      const id = staged.create({ x, y: next[column] }, scope);
      next[column] += rowHeight(text);
      const result = staged.write(id, text);
      if (!result.ok) throw Error(`${text}: ${result.error}`);
      return id;
    };

    const inputs: Record<string, string> = {};
    const inputNames: Record<string, string> = {};
    const wiredComputed = new Set<string>();
    for (const input of declaration.inputs) {
      const explicit = bindings?.[input.name];
      if (explicit !== undefined) {
        const target = resolveBindingTarget(
          page,
          before,
          explicit,
          input.name,
          input.unit,
        );
        inputs[input.name] = target.id;
        inputNames[input.name] = target.name;
        if (before.kinds[target.id] !== "quantity")
          wiredComputed.add(input.name);
        continue;
      }
      const sym = scoped(input.name);
      const shared = existing.get(sym);
      if (shared) {
        const q = rowQuantity(page, before, shared);
        const wanted = wantedQuantity(input.unit);
        if (
          !q ||
          !same(q.dimension, wanted.dimension) ||
          !!q.absolute !== !!wanted.absolute
        )
          throw Error(
            `This canvas already has "${sym}" with other units. Rename one of them.`,
          );
        inputs[input.name] = shared;
        inputNames[input.name] = sym;
        if (before.kinds[shared] !== "quantity") wiredComputed.add(input.name);
        continue;
      }
      const id = row(`${sym} = ${written(input.value, input.unit)}`, "inputs");
      inputs[input.name] = id;
      inputNames[input.name] = sym;
      if (input.role || input.low !== undefined)
        staged.setQuantitySpec(id, {
          ...(input.role ? { role: input.role } : {}),
          ...(input.low !== undefined
            ? {
                low: fromModel(input.low, input.unit),
                high: fromModel(input.high!, input.unit),
              }
            : {}),
        });
    }

    const resolvedDataBindings: Record<string, PythonDataBinding> = {};
    const existingBlocks = pythonBlocksOnPage(page);
    for (const port of declaration.dataInputs ?? []) {
      const explicit = dataBindings?.[port];
      if (explicit) {
        resolvedDataBindings[port] = resolveDataBindingTarget(
          page,
          explicit,
          port,
        );
      } else {
        const providers = existingBlocks.filter((b) =>
          b.node.dataOutputs?.includes(port),
        );
        if (providers.length === 1) {
          resolvedDataBindings[port] = {
            region: providers[0].region,
            panel: providers[0].panel,
            port,
          };
        }
      }
    }

    const outputs: Record<string, string> = {};
    const units: Record<string, string> = Object.fromEntries(
      declaration.inputs.map((i) => [i.name, i.unit]),
    );
    const checks: string[] = [];
    for (const gate of [
      ...(declaration.outputs ?? []).map((o) => ({
        output: o.name,
        unit: o.unit,
      })),
      ...declaration.gates,
    ]) {
      if (Object.hasOwn(inputs, gate.output))
        throw Error(`"${gate.output}" is both an input and a result.`);
      if (!outputs[gate.output]) {
        const sym = scoped(gate.output);
        if (existing.has(sym))
          throw Error(
            `This canvas already has "${sym}". Rename it, or use a new canvas.`,
          );
        // The block sets this row; the zero only states its units.
        outputs[gate.output] = row(
          `${sym} = ${written(0, gate.unit)}`,
          "results",
        );
        units[gate.output] = gate.unit;
      } else if (units[gate.output] !== gate.unit)
        throw Error(`Give both limits of "${gate.output}" the same unit.`);
    }
    for (const gate of declaration.gates)
      checks.push(
        row(
          `${scoped(gate.output)} ${gate.kind === "max" ? "<=" : ">="} ${written(gate.limit, gate.unit)}`,
          "results",
        ),
      );

    const title =
      request.title?.trim() ||
      (prefix ? `${declaration.name} (${prefix})` : declaration.name);
    const corners = declaration.corners.flatMap((corner) => {
      const overrides = Object.entries(corner.inputs)
        .filter(([name]) => !wiredComputed.has(name))
        .map(([name, value]) => ({
          region: inputs[name],
          text: `${inputNames[name]} = ${written(value, units[name])}`,
        }));
      if (!overrides.length) return [];
      const taken = new Set(
        staged.state.contexts.map((c) => c.label.trim().toLowerCase()),
      );
      const label = taken.has(corner.label.toLowerCase())
        ? `${corner.label} (${title})`.slice(0, 80)
        : corner.label;
      staged.saveScenario(label, overrides, { inherit: true });
      return [label];
    });

    const dataInputsList = declaration.dataInputs?.length
      ? [...declaration.dataInputs]
      : undefined;
    const dataOutputsList = declaration.dataOutputs?.length
      ? [...declaration.dataOutputs]
      : undefined;
    const view = staged.createLiveView(
      {
        title,
        width: 420,
        height: Math.min(
          640,
          400 +
            22 *
              (Math.ceil(
                (declaration.inputs.length + (dataInputsList?.length ?? 0)) / 2,
              ) +
                Object.keys(outputs).length +
                (dataOutputsList?.length ?? 0)),
        ),
        columns: 1,
        panels: [
          {
            id: "python-1",
            title,
            kind: "external",
            external: {
              adapterId: PYTHON_MODEL_ADAPTER,
              adapterVersion: VERSION,
              inputBindings: inputs,
              outputBindings: outputs,
              options: {
                model: request.model,
                file: declaration.file,
                function: declaration.function,
                units,
                ...(prefix ? { prefix } : {}),
                ...(dataInputsList ? { dataInputs: dataInputsList } : {}),
                ...(dataOutputsList ? { dataOutputs: dataOutputsList } : {}),
                ...(Object.keys(resolvedDataBindings).length
                  ? { dataBindings: resolvedDataBindings }
                  : {}),
              },
            },
          },
        ],
      },
      { x: at.x + COLUMN.card, y: at.y },
      scope,
    );
    return {
      view,
      inputs,
      outputs,
      ...(Object.keys(resolvedDataBindings).length
        ? { dataBindings: resolvedDataBindings }
        : {}),
      checks,
      corners,
    };
  });
}

/** Rewire scalar and/or data input ports of an existing Python block atomically,
 * checking units and rejecting feedback cycles. */
export function rebindPythonModel(
  session: RegionSession,
  request: {
    region: string;
    panel?: string;
    bindings?: Readonly<Record<string, string>>;
    dataBindings?: Readonly<
      Record<string, { region: string; panel?: string; port: string } | null>
    >;
  },
): {
  region: string;
  panel: string;
  inputBindings: Record<string, string>;
  dataBindings: Record<string, PythonDataBinding>;
} {
  return session.atomic((staged) => {
    const page = staged.state;
    const region = page.regions.find((r) => r.id === request.region);
    if (!region?.liveView)
      throw Error(`Unknown Python model block "${request.region}".`);
    const panels = region.liveView.panels.filter(
      (p): p is Extract<LivePanel, { kind: "external" }> =>
        p.kind === "external" &&
        p.external.adapterId === PYTHON_MODEL_ADAPTER &&
        (!request.panel || p.id === request.panel),
    );
    if (!panels.length)
      throw Error(`Region "${request.region}" has no matching Python block.`);
    if (panels.length > 1)
      throw Error(
        `Specify panel ID for region "${request.region}" with multiple Python blocks.`,
      );
    const panel = panels[0];
    const spec = panel.external;
    const node = pythonModelNode(spec)!;
    const p = project(page);

    const nextInputBindings = { ...spec.inputBindings };
    const ownOutputs = new Set(Object.values(spec.outputBindings));
    const allBlocks = pythonBlocksOnPage(page);
    const targetKey = `${region.id}:${panel.id}`;
    const upstreamBlocksOf = (id: string): string[] => {
      const upstreamIds = new Set([id, ...ancestors(p, id)]);
      return allBlocks.flatMap((other) =>
        Object.values(other.spec.outputBindings).some((outId) =>
          upstreamIds.has(outId),
        )
          ? [`${other.region}:${other.panel}`]
          : [],
      );
    };
    const reachesSelf = (startKey: string): boolean => {
      const seen = new Set<string>();
      const queue = [startKey];
      while (queue.length) {
        const cur = queue.shift()!;
        if (cur === targetKey) return true;
        if (seen.has(cur)) continue;
        seen.add(cur);
        const block = allBlocks.find((b) => `${b.region}:${b.panel}` === cur);
        if (!block) continue;
        for (const dep of Object.values(block.node.dataBindings ?? {}))
          queue.push(`${dep.region}:${dep.panel}`);
        for (const inId of Object.values(block.spec.inputBindings))
          queue.push(...upstreamBlocksOf(inId));
      }
      return false;
    };
    for (const [port, ref] of Object.entries(request.bindings ?? {})) {
      if (!Object.hasOwn(spec.inputBindings, port))
        throw Error(
          `Unknown input port "${port}" on Python block "${node.model}".`,
        );
      const target = resolveBindingTarget(
        page,
        p,
        ref,
        port,
        node.units[port] ?? "",
      );
      if (
        ownOutputs.has(target.id) ||
        ancestors(p, target.id).some((a) => ownOutputs.has(a)) ||
        upstreamBlocksOf(target.id).some(reachesSelf)
      )
        throw Error(
          `Binding "${port}" to "${target.name}" would create a cycle through "${node.model}".`,
        );
      nextInputBindings[port] = target.id;
    }

    const nextDataBindings: Record<string, PythonDataBinding> = {
      ...(node.dataBindings ?? {}),
    };
    const allowedDataInputs = new Set(node.dataInputs ?? []);
    for (const [port, target] of Object.entries(request.dataBindings ?? {})) {
      if (!allowedDataInputs.has(port))
        throw Error(
          `Unknown data input port "${port}" on Python block "${node.model}".`,
        );
      if (target === null) {
        delete nextDataBindings[port];
        continue;
      }
      const resolved = resolveDataBindingTarget(page, target, port);
      if (reachesSelf(`${resolved.region}:${resolved.panel}`))
        throw Error(
          `Binding data input "${port}" to "${resolved.region}.${resolved.port}" would create a cycle.`,
        );
      nextDataBindings[port] = resolved;
    }

    const nextOptions: Record<string, unknown> = { ...(spec.options ?? {}) };
    if (Object.keys(nextDataBindings).length)
      nextOptions.dataBindings = nextDataBindings;
    else delete nextOptions.dataBindings;

    const { cachedReceipt: _, otherReceipts: __, ...restSpec } = spec;
    const nextSpec: ExternalComputeNodeSpec = {
      ...restSpec,
      inputBindings: nextInputBindings,
      options: nextOptions,
    };
    staged.setLiveView(region.id, {
      ...region.liveView,
      panels: region.liveView.panels.map((item) =>
        item.id === panel.id && item.kind === "external"
          ? { ...item, external: nextSpec }
          : item,
      ),
    });
    return {
      region: region.id,
      panel: panel.id,
      inputBindings: nextInputBindings,
      dataBindings: nextDataBindings,
    };
  });
}

function wantedQuantity(unit: string): Quantity {
  const u = modelUnit(unit);
  if (u.offset) return { value: 0, dimension: [0, 0, 0, 1], absolute: true };
  return u.text
    ? scientificQuantity(1, u.text)
    : { value: 1, dimension: [0, 0, 0, 0] };
}

/** Run a block's function once, converting units both ways. */
export async function runPythonModelNode(
  request: Pick<
    ExternalComputeRequest,
    "adapterId" | "options" | "inputs" | "dataInputs"
  >,
  sha256: string,
  host: ModelHost,
  outputs: readonly string[],
): Promise<ExternalNodeResult> {
  const node = pythonModelNode(request)!;
  const { units, dataOutputs } = node;
  const started = Date.now();
  const inputs: Record<string, number> = {};
  for (const [name, q] of Object.entries(request.inputs))
    inputs[name] = toModel((q as Quantity).value, units[name] ?? "");
  const [result] = await host([
    {
      inputs,
      factors: {},
      ...(request.dataInputs && Object.keys(request.dataInputs).length
        ? { dataInputs: request.dataInputs }
        : {}),
      ...(dataOutputs?.length ? { dataOutputs } : {}),
    },
  ]);
  const base = {
    adapterDigest: sha256,
    executedAt: new Date().toISOString(),
    elapsedMs: Date.now() - started,
    backend: "Python",
  };
  if ("error" in result)
    return { ...base, status: "error", diagnostics: [result.error] };
  const missing = outputs.filter(
    (name) => !Number.isFinite(result.outputs[name]),
  );
  if (missing.length)
    return {
      ...base,
      status: "error",
      diagnostics: [
        `The function did not return a finite ${missing.map((m) => `"${m}"`).join(", ")}.`,
      ],
    };
  const missingData = (dataOutputs ?? []).filter(
    (name) => !result.dataOutputs?.[name],
  );
  if (missingData.length)
    return {
      ...base,
      status: "error",
      diagnostics: [
        `The function did not return data output ${missingData.map((m) => `"${m}"`).join(", ")}.`,
      ],
    };
  return {
    ...base,
    status: "ok",
    outputs: Object.fromEntries(
      outputs.map((name) => [
        name,
        fromModel(result.outputs[name], units[name] ?? ""),
      ]),
    ),
    ...(result.dataOutputs && Object.keys(result.dataOutputs).length
      ? { dataOutputs: result.dataOutputs }
      : {}),
    ...(result.regimes?.length ? { regimes: result.regimes } : {}),
  };
}

export type PythonModelLimit = {
  region: string;
  output: string;
  kind: "max" | "min";
  /** Absent until the model has run or while the bound has an error. */
  limit?: number;
};

/** Canvas limits placed directly on this block's results, with or without a result. */
export function pythonModelLimits(
  page: Page,
  spec: ExternalComputeNodeSpec,
): PythonModelLimit[] {
  const p = project(page);
  const { units } = pythonModelNode(spec)!;
  const portOf = new Map(
    Object.entries(spec.outputBindings).flatMap(([port, id]) => {
      const name = p.statements.get(id)?.name;
      return name ? [[name, port] as const] : [];
    }),
  );
  return page.regions.flatMap((r) => {
    const s = p.statements.get(r.id);
    const output = s && s.relation !== "=" ? portOf.get(s.name) : undefined;
    const bound = p.solved.constraints.get(r.id)?.bound;
    return output
      ? [
          {
            region: r.id,
            output,
            kind: s!.relation.startsWith("<")
              ? ("max" as const)
              : ("min" as const),
            ...(bound
              ? { limit: toModel(bound.value, units[output] ?? "") }
              : {}),
          },
        ]
      : [];
  });
}

/** The model as the canvas now states it: present inputs, roles, limits and corners,
 * for checks that must run the function many times. */
export function modelFromCanvas(
  page: Page,
  spec: ExternalComputeNodeSpec,
  title: string,
): ModelDeclaration {
  const node = pythonModelNode(spec)!;
  const valuesAt = (id: string) => {
    const at = evaluateExternalNodeStatus(scenarioPage(page, id), spec);
    if (at.missingInputs.length)
      throw Error(`Resolve ${at.missingInputs.join(", ")} first.`);
    return Object.fromEntries(
      Object.entries(at.resolvedInputs).map(([name, si]) => [
        name,
        toModel(si, node.units[name] ?? ""),
      ]),
    );
  };
  const nominal = valuesAt("original");
  const gates = pythonModelLimits(page, spec).map((g) => {
    if (g.limit === undefined) throw Error("Run the model first.");
    const unit = node.units[g.output] ?? "";
    return {
      id: `${g.region}:${g.kind}`,
      output: g.output,
      kind: g.kind,
      limit: g.limit,
      unit,
      label: `${g.output} ${g.kind === "max" ? "<=" : ">="} ${g.limit}${unit ? ` ${unit}` : ""}`,
    };
  });
  if (!gates.length)
    throw Error("Add a limit on one of the results, such as t_max <= 95 degC.");
  return {
    name: title,
    file: node.file,
    function: node.function,
    inputs: Object.entries(nominal).map(([name, value]) => {
      const quantity = page.regions.find(
        (r) => r.id === spec.inputBindings[name],
      )?.quantity;
      const unit = node.units[name] ?? "";
      return {
        name,
        value,
        unit,
        ...(quantity?.role ? { role: quantity.role } : {}),
        ...(quantity?.low !== undefined && quantity.high !== undefined
          ? {
              low: toModel(quantity.low, unit),
              high: toModel(quantity.high, unit),
            }
          : {}),
      };
    }),
    gates,
    corners: page.contexts
      .filter((c) => c.id !== "original")
      .flatMap((c) => {
        const own = Object.entries(valuesAt(c.id)).filter(
          ([name, value]) => value !== nominal[name],
        );
        return own.length
          ? [{ id: c.id, label: c.label, inputs: Object.fromEntries(own) }]
          : [];
      }),
  };
}

/** The block's inputs in the function's own units, unless one has no value. */
export function modelInputs(
  page: Page,
  spec: ExternalComputeNodeSpec,
): Record<string, number> | undefined {
  const at = evaluateExternalNodeStatus(page, spec);
  if (at.missingInputs.length) return undefined;
  const { units } = pythonModelNode(spec)!;
  return Object.fromEntries(
    Object.entries(at.resolvedInputs).map(([name, si]) => [
      name,
      toModel(si, units[name] ?? ""),
    ]),
  );
}

/** Resolved upstream data handles for a block's wired data inputs, if all are ready. */
export function modelDataInputs(
  page: Page,
  spec: ExternalComputeNodeSpec,
): Record<string, string> | undefined {
  const p = project(page);
  const inspected = inspectExternalNodeProjection(p, spec);
  if (inspected.missingInputs.length) return undefined;
  return Object.keys(inspected.resolvedDataInputs).length
    ? inspected.resolvedDataInputs
    : undefined;
}

/** Inspect all Python model blocks on the page, including ports, data bindings and state. */
export function inspectPythonModels(page: Page) {
  const p = project(page);
  return pythonBlocksOnPage(page).map(({ region, panel, spec, node }) => {
    const view = page.regions.find((r) => r.id === region)?.liveView;
    const panelObj = view?.panels.find((item) => item.id === panel);
    const status = evaluateExternalNodeStatus(page, spec, p);
    const regimes = p.externalRegimes?.get(`${region}:${panel}`);
    return {
      region,
      panel,
      title: panelObj?.title ?? view?.title ?? node.model,
      model: node.model,
      file: node.file,
      function: node.function,
      ...(node.prefix ? { prefix: node.prefix } : {}),
      state: status.state,
      missingInputs: [...status.missingInputs],
      ...(regimes?.length ? { regimes: regimes.map((r) => ({ ...r })) } : {}),
      inputBindings: Object.fromEntries(
        Object.entries(spec.inputBindings).map(([port, id]) => {
          const qSpec = page.regions.find((r) => r.id === id)?.quantity;
          return [
            port,
            {
              region: id,
              name: p.statements.get(id)?.name ?? port,
              unit: node.units[port] ?? "",
              ...(qSpec?.provenance ? { provenance: qSpec.provenance } : {}),
              ...(qSpec?.sourceNote ? { sourceNote: qSpec.sourceNote } : {}),
            },
          ];
        }),
      ),
      outputBindings: Object.fromEntries(
        Object.entries(spec.outputBindings).map(([port, id]) => [
          port,
          {
            region: id,
            name: p.statements.get(id)?.name ?? port,
            unit: node.units[port] ?? "",
          },
        ]),
      ),
      ...(node.dataInputs?.length ? { dataInputs: [...node.dataInputs] } : {}),
      ...(node.dataOutputs?.length
        ? { dataOutputs: [...node.dataOutputs] }
        : {}),
      ...(node.dataBindings ? { dataBindings: { ...node.dataBindings } } : {}),
    };
  });
}

/** Where an approximation should hold: every stated range, and every value that an
 * operating corner or the present design uses. */
export function fitDomain(
  page: Page,
  spec: ExternalComputeNodeSpec,
  units: Readonly<Record<string, string>>,
): {
  ranges: { name: string; low: number; high: number }[];
  fixed: Record<string, number>;
} {
  const seen = page.contexts.map((c) => {
    const inputs = modelInputs(scenarioPage(page, c.id), spec);
    if (!inputs) throw Error("Give every input a value first.");
    return inputs;
  });
  const ranges = [];
  const fixed: Record<string, number> = {};
  for (const [name, id] of Object.entries(spec.inputBindings)) {
    const quantity = page.regions.find((r) => r.id === id)?.quantity;
    const unit = units[name] ?? "";
    const values = [
      ...seen.map((s) => s[name]),
      ...[quantity?.low, quantity?.high].flatMap((v) =>
        v === undefined ? [] : [toModel(v, unit)],
      ),
    ];
    const low = Math.min(...values);
    const high = Math.max(...values);
    if (high > low) ranges.push({ name, low, high });
    else fixed[name] = low;
  }
  if (!ranges.length)
    throw Error(
      "Give at least one input a range, so there is something to explore.",
    );
  return { ranges, fixed };
}
