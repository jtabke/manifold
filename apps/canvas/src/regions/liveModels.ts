/** Approved Python functions as live functions of the worksheet.
 *
 * The equation engine is synchronous, so a host answers synchronously: a blocking
 * request in a browser, a helper thread in Node. Answers are remembered, and
 * `batched` gathers the many points of a sweep into one request. Without a host, or
 * for a slow model, a block keeps using its stored results. */
import { same, type Quantity } from "../notebook/math.ts";
import type { ModelCallResult, RegimeCheck } from "./declaredModel.ts";
import type { ExternalComputeNodeSpec } from "./externalComputeNode.ts";
import {
  fromModel,
  pythonModelNode,
  toModel,
  unitDimension,
  type PythonModelNode,
} from "./pythonModelUnits.ts";

export type LiveModelCall = Readonly<{
  inputs: Readonly<Record<string, number>>;
  dataInputs?: Readonly<Record<string, string>>;
  dataOutputs?: readonly string[];
}>;

export type LiveModel = Readonly<{
  /** Changes whenever the code does. */
  version: string;
  /** Exact approved code digest, when backed by a Python file on disk. */
  sha256?: string;
  run: (calls: readonly LiveModelCall[]) => readonly ModelCallResult[];
  /** Results are estimates that a real run must confirm. */
  approximate?: boolean;
}>;
export type LiveModelHost = (node: PythonModelNode) => LiveModel | undefined;

let host: LiveModelHost | undefined;
let diskDigests: ReadonlyMap<string, string> = new Map();
const changed = new Set<() => void>();
const MAX_ANSWERS = 50_000;
const answers = new Map<string, ModelCallResult>();

/** Replace the host. Everything computed with the previous one is forgotten. */
export function setLiveModelHost(next: LiveModelHost | undefined): void {
  host = next;
  answers.clear();
  changed.forEach((listener) => listener());
}
/** Record the latest on-disk code digest for each known Python model so stale
 * receipts from older code never appear as passing checks. */
export function setModelDiskDigests(
  next: Readonly<Record<string, string>>,
): boolean {
  const map = new Map(Object.entries(next));
  if (
    map.size === diskDigests.size &&
    [...map].every(([k, v]) => diskDigests.get(k) === v)
  )
    return false;
  diskDigests = map;
  changed.forEach((listener) => listener());
  return true;
}
export function modelDiskDigest(model: string): string | undefined {
  return diskDigests.get(model);
}
export function onLiveModelChange(listener: () => void): void {
  changed.add(listener);
}

type Wanted = { model: LiveModel; call: LiveModelCall };
let gathering: Map<string, Wanted> | undefined;

function remember(key: string, result: ModelCallResult) {
  if (answers.size >= MAX_ANSWERS) answers.delete(answers.keys().next().value!);
  answers.set(key, result);
}
function answer(
  key: string,
  model: LiveModel,
  call: LiveModelCall,
): ModelCallResult {
  const known = answers.get(key);
  if (known) return known;
  if (gathering) {
    gathering.set(key, { model, call });
    return { error: "Waiting for the model." };
  }
  const [result] = model.run([call]);
  remember(key, result);
  return result;
}

/** Compute something that visits many points. Points that do not depend on each
 * other's results reach the model together. `compute` must be free to run again. */
export function batched<T>(compute: () => T): T {
  if (!host || gathering) return compute();
  for (let round = 0; round < 8; round++) {
    const wanted = (gathering = new Map<string, Wanted>());
    let result: { value: T } | undefined;
    try {
      result = { value: compute() };
    } catch {
      // The points gathered so far still help the next round.
    } finally {
      gathering = undefined;
    }
    if (!wanted.size) {
      if (result) return result.value;
      break;
    }
    if (wanted.size === 1) break;
    const groups = new Map<LiveModel, [string, Wanted][]>();
    for (const entry of wanted) {
      const group = groups.get(entry[1].model);
      if (group) group.push(entry);
      else groups.set(entry[1].model, [entry]);
    }
    for (const [model, entries] of groups)
      model
        .run(entries.map(([, w]) => w.call))
        .forEach((r, i) => remember(entries[i][0], r));
  }
  return compute();
}
/** Run without gathering, for work whose result is kept. */
export function unbatched<T>(compute: () => T): T {
  const outer = gathering;
  gathering = undefined;
  try {
    return compute();
  } finally {
    gathering = outer;
  }
}

export type LiveFunction = Readonly<{
  approximate: boolean;
  /** Exact approved code digest, when backed by a Python file on disk. */
  sha256?: string;
  /** Port names in a fixed order; `call` takes values in this order. */
  ports: readonly string[];
  /** Declared non-scalar data output port names, if any. */
  dataOutputs?: readonly string[];
  /** SI value of one result. Throws the reason when there is none. */
  call: (
    port: string,
    inputs: readonly number[],
    dataInputs?: Readonly<Record<string, string>>,
  ) => number;
  /** Content-addressed handle for a declared data output port. */
  callData?: (
    port: string,
    inputs: readonly number[],
    dataInputs?: Readonly<Record<string, string>>,
  ) => string;
  /** Physical validity regime checks reported by the model at these inputs. */
  callRegimes?: (
    inputs: readonly number[],
    dataInputs?: Readonly<Record<string, string>>,
  ) => readonly RegimeCheck[];
  /** Throws when the worksheet value cannot be this input. */
  check: (index: number, name: string, value: Quantity) => void;
}>;

function callKey(
  prefix: string,
  si: readonly number[],
  dataInputs?: Readonly<Record<string, string>>,
): string {
  if (!dataInputs) return prefix + si.join(",");
  const dataPart = Object.keys(dataInputs)
    .sort()
    .map((k) => `${k}=${dataInputs[k]}`)
    .join("&");
  return `${prefix}${si.join(",")}|${dataPart}`;
}

/** The block's function, when a person approved it and it is fast enough. */
export function liveFunction(
  spec: ExternalComputeNodeSpec,
): LiveFunction | undefined {
  const node = host && pythonModelNode(spec);
  const model = node && host!(node);
  if (!model) return undefined;
  const ports = Object.keys(spec.inputBindings).sort();
  const units = ports.map((p) => node.units[p] ?? "");
  const wanted = units.map(unitDimension);
  const dataOutputs = node.dataOutputs?.length ? node.dataOutputs : undefined;
  const prefix = JSON.stringify([
    node.model,
    model.version,
    ports,
    units,
    dataOutputs ?? null,
  ]);
  const invoke = (
    si: readonly number[],
    dataInputs?: Readonly<Record<string, string>>,
  ) =>
    answer(callKey(prefix, si, dataInputs), model, {
      inputs: Object.fromEntries(
        ports.map((p, i) => [p, toModel(si[i], units[i])]),
      ),
      ...(dataInputs && Object.keys(dataInputs).length ? { dataInputs } : {}),
      ...(dataOutputs ? { dataOutputs } : {}),
    });
  return {
    approximate: !!model.approximate,
    ...(model.sha256 ? { sha256: model.sha256 } : {}),
    ports,
    ...(dataOutputs ? { dataOutputs } : {}),
    check(index, name, q) {
      const w = wanted[index];
      if (w && (!same(w.dimension, q.dimension) || w.absolute !== !!q.absolute))
        throw Error(
          `${name} has other units than ${node.model} expects (${units[index] || "a plain number"}).`,
        );
    },
    call(port, si, dataInputs) {
      const result = invoke(si, dataInputs);
      if ("error" in result) throw Error(`${node.model}: ${result.error}`);
      const value = result.outputs[port];
      if (value === undefined || !Number.isFinite(value))
        throw Error(`${node.model} did not return a finite "${port}".`);
      return fromModel(value, node.units[port] ?? "");
    },
    callRegimes(si, dataInputs) {
      const result = invoke(si, dataInputs);
      if ("error" in result) return [];
      return result.regimes ?? [];
    },
    ...(dataOutputs
      ? {
          callData(
            port: string,
            si: readonly number[],
            dataInputs?: Readonly<Record<string, string>>,
          ) {
            const result = invoke(si, dataInputs);
            if ("error" in result)
              throw Error(`${node.model}: ${result.error}`);
            const handle = result.dataOutputs?.[port];
            if (!handle)
              throw Error(
                `${node.model} did not return data output "${port}".`,
              );
            return handle;
          },
        }
      : {}),
  };
}

/** Directional derivative of a result, by central difference. */
export function liveSlope(
  fn: LiveFunction,
  port: string,
  at: readonly number[],
  along: readonly number[],
): number {
  let size = 0;
  for (let i = 0; i < at.length; i++)
    if (along[i] !== 0)
      size = Math.max(
        size,
        Math.abs(along[i]) / Math.max(Math.abs(at[i]), 1e-9),
      );
  if (size === 0) return 0;
  const h = 1e-4 / size;
  const step = (sign: number) =>
    fn.call(
      port,
      at.map((v, i) => v + sign * h * along[i]),
    );
  return (step(1) - step(-1)) / (2 * h);
}
