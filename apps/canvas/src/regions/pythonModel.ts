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
import {
  PYTHON_MODEL_ADAPTER,
  fromModel,
  modelUnit,
  pythonModelNode,
  toModel,
  written,
} from "./pythonModelUnits.ts";
import { responseQuantity } from "./responsePlot.ts";
import { project } from "./worksheetProjection.ts";

export {
  PYTHON_MODEL_ADAPTER,
  pythonModelNode,
  type PythonModelNode,
} from "./pythonModelUnits.ts";

const VERSION = "1";
/** Folder-relative name of the declaration, without `.model.json`. */
const MODEL_ID = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9 _./:-]{0,199}$/;

export type AddPythonModelResult = {
  /** The block. */
  view: string;
  inputs: Record<string, string>;
  outputs: Record<string, string>;
  checks: string[];
  corners: string[];
};

/** A unit such as K/W is drawn as a fraction and needs a taller row. */
const rowHeight = (text: string) => (text.includes("/") ? 82 : 58);
const COLUMN = { card: 300, results: 760 };
export const PYTHON_MODEL_WIDTH = 1010;

/** Add a block with its input rows, result rows, limits and corners. An input whose
 * name already exists on the canvas is connected to that row. Never runs code. */
export function addPythonModel(
  session: RegionSession,
  request: {
    model: string;
    declaration: ModelDeclaration;
    at?: Point;
    scope?: string;
  },
): AddPythonModelResult {
  const { declaration, scope } = request;
  if (!MODEL_ID.test(request.model))
    throw Error("Name a model from the models folder, such as inverter.");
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
    for (const input of declaration.inputs) {
      const shared = existing.get(input.name);
      if (shared) {
        const q = responseQuantity(before, shared);
        const wanted = wantedQuantity(input.unit);
        if (
          !q ||
          !same(q.dimension, wanted.dimension) ||
          !!q.absolute !== !!wanted.absolute
        )
          throw Error(
            `This canvas already has "${input.name}" with other units. Rename one of them.`,
          );
        inputs[input.name] = shared;
        continue;
      }
      const id = row(
        `${input.name} = ${written(input.value, input.unit)}`,
        "inputs",
      );
      inputs[input.name] = id;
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
        if (existing.has(gate.output))
          throw Error(
            `This canvas already has "${gate.output}". Rename it, or use a new canvas.`,
          );
        // The block sets this row; the zero only states its units.
        outputs[gate.output] = row(
          `${gate.output} = ${written(0, gate.unit)}`,
          "results",
        );
        units[gate.output] = gate.unit;
      } else if (units[gate.output] !== gate.unit)
        throw Error(`Give both limits of "${gate.output}" the same unit.`);
    }
    for (const gate of declaration.gates)
      checks.push(
        row(
          `${gate.output} ${gate.kind === "max" ? "<=" : ">="} ${written(gate.limit, gate.unit)}`,
          "results",
        ),
      );

    const corners = declaration.corners.map((corner) => {
      const taken = new Set(
        staged.state.contexts.map((c) => c.label.trim().toLowerCase()),
      );
      const label = taken.has(corner.label.toLowerCase())
        ? `${corner.label} (${declaration.name})`.slice(0, 80)
        : corner.label;
      staged.saveScenario(
        label,
        Object.entries(corner.inputs).map(([name, value]) => ({
          region: inputs[name],
          text: `${name} = ${written(value, units[name])}`,
        })),
        { inherit: true },
      );
      return label;
    });

    const view = staged.createLiveView(
      {
        title: declaration.name,
        width: 420,
        height: Math.min(
          640,
          400 +
            22 *
              (Math.ceil(declaration.inputs.length / 2) +
                Object.keys(outputs).length),
        ),
        columns: 1,
        panels: [
          {
            id: "python-1",
            title: declaration.name,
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
              },
            },
          },
        ],
      },
      { x: at.x + COLUMN.card, y: at.y },
      scope,
    );
    return { view, inputs, outputs, checks, corners };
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
  request: Pick<ExternalComputeRequest, "adapterId" | "options" | "inputs">,
  sha256: string,
  host: ModelHost,
  outputs: readonly string[],
): Promise<ExternalNodeResult> {
  const { units } = pythonModelNode(request)!;
  const started = Date.now();
  const inputs: Record<string, number> = {};
  for (const [name, q] of Object.entries(request.inputs))
    inputs[name] = toModel((q as Quantity).value, units[name] ?? "");
  const [result] = await host([{ inputs, factors: {} }]);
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
  return {
    ...base,
    status: "ok",
    outputs: Object.fromEntries(
      outputs.map((name) => [
        name,
        fromModel(result.outputs[name], units[name] ?? ""),
      ]),
    ),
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
