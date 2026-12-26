import { bindingReading } from "./indexedReadings.ts";
import {
  batched,
  liveFunction,
  modelDiskDigest,
  onLiveModelChange,
  unbatched,
  type LiveFunction,
} from "./liveModels.ts";
/** Disposable worksheet derivation. Accepted state, history and persistence stay in the document. */
import {
  expressionBody,
  references,
  compileRowCalculation,
  prepareCalculation,
  solvePrepared,
  type NativeFunction,
  type PreparedCalculation,
  type CalculationState,
  type Statement,
  type Solved,
  type Quantity,
  type MathVersion,
  equalQuantity,
} from "../notebook/math.ts";
import { immutable, readMap } from "../notebook/immutable.ts";
import { deeplyFrozen } from "./immutableJson.ts";
import type { Page, Region, Plot } from "./document.ts";
export type ExternalRegimeItem = Readonly<{
  model: string;
  name: string;
  ok: boolean;
  detail?: string;
}>;

export type Projection = Readonly<{
  solved: Solved;
  statements: ReadonlyMap<string, Statement>;
  errors: ReadonlyMap<string, string>;
  kinds: Readonly<
    Record<string, "note" | "quantity" | "equation" | "constraint" | "draft">
  >;
  bindings: Readonly<Record<string, Readonly<Record<string, string>>>>;
  sources: Readonly<Record<string, readonly string[]>>;
  texts: Readonly<Record<string, string>>;
  /** Present only when external compute nodes set worksheet values. */
  external?: ExternalDependence;
  /** Content-addressed handles for non-scalar external data outputs, keyed by `region:panel`. */
  externalDataOutputs?: ReadonlyMap<string, Readonly<Record<string, string>>>;
  /** Physical validity regime checks reported by external blocks, keyed by `region:panel` and output row IDs. */
  externalRegimes?: ReadonlyMap<string, readonly ExternalRegimeItem[]>;
  /** Rows computed by an approved function, which follow any change of input. */
  live?: ReadonlyMap<string, LiveRow>;
}>;
export type LiveRow = Readonly<{
  fn: LiveFunction;
  port: string;
  /** Input rows, in the order of `fn.ports`. */
  inputs: readonly string[];
  native: NativeFunction;
  dependencies: readonly string[];
}>;
export type ExternalNodeDependence = Readonly<{
  /** Inputs of the node and everything they depend on. */
  upstream: ReadonlySet<string>;
  /** Worksheet rows the node sets. */
  outputs: readonly string[];
}>;
export type ExternalDependence = Readonly<{
  nodes: readonly ExternalNodeDependence[];
  /** Outputs with no result for the present inputs. */
  missing: ReadonlySet<string>;
}>;
/** Function name shown to anything that reads the expression of a tool-set row. */
const EXTERNAL_RESULT = "external_result";
export const EXTERNAL_RESULT_MISSING =
  "This value comes from an external tool that has no result for the present inputs. Run the tool to resolve it.";
/** External outputs invalidated when `moved` inputs leave their present values,
 * including outputs of nodes further downstream. */
export function invalidatedExternalOutputs(
  external: ExternalDependence | undefined,
  moved: Iterable<string>,
): Set<string> {
  const lost = new Set<string>();
  if (!external) return lost;
  const changed = new Set(moved);
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of external.nodes) {
      if (node.outputs.every((id) => lost.has(id))) continue;
      if (![...node.upstream].some((id) => changed.has(id))) continue;
      for (const id of node.outputs) {
        lost.add(id);
        changed.add(id);
      }
      grew = true;
    }
  }
  return lost;
}
/** Replace externally set rows: a constant where a result exists, an error where
 * it does not. The authored text of such a row is never used as its value. */
function externalRows(
  rows: readonly PreparedCalculation[],
  values: ReadonlyMap<string, Quantity>,
  missing: ReadonlySet<string>,
): { rows: PreparedCalculation[]; overrides: Record<string, Quantity> } {
  const overrides: Record<string, Quantity> = Object.create(null);
  return {
    overrides,
    rows: rows.map((row) => {
      if (missing.has(row.id))
        return { ...row, error: EXTERNAL_RESULT_MISSING, dependencies: [] };
      const value = values.get(row.id);
      if (!value || !row.statement) return row;
      const name = `__external_${row.id}`;
      overrides[name] = value;
      return {
        ...row,
        statement: {
          ...row.statement,
          expression: { kind: "name" as const, name },
        },
        dependencies: [name],
      };
    }),
  };
}
/** Make rows of approved functions compute themselves. */
function withLiveRows(
  rows: readonly PreparedCalculation[],
  live: ReadonlyMap<string, LiveRow> | undefined,
): readonly PreparedCalculation[] {
  if (!live) return rows;
  return rows.map((row) => {
    const l = live.get(row.id);
    return l && row.statement
      ? {
          ...row,
          statement: { ...row.statement, native: l.native },
          dependencies: l.dependencies,
        }
      : row;
  });
}
/** Rows set by any external tool, whose typed text is only a placeholder. */
export function externallySet(p: Projection, id: string): boolean {
  return (
    !!p.live?.has(id) ||
    !!p.external?.nodes.some((node) => node.outputs.includes(id))
  );
}
/** Reverse reachability over the same row-ID bindings as ancestors. */
export function ancestors(p: Projection, id: string): string[] {
  const result = new Set<string>(),
    visit = (current: string) => {
      for (const ref of Object.values(p.bindings[current] || {}))
        if (!result.has(ref)) {
          result.add(ref);
          visit(ref);
        }
    };
  visit(id);
  return [...result];
}
export function affectedRows(p: Projection, inputs: readonly string[]) {
  const affected = new Set(inputs);
  if (!affected.size) return affected;
  const uses = new Map<string, string[]>();
  for (const [id, bindings] of Object.entries(p.bindings))
    for (const source of Object.values(bindings)) {
      const targets = uses.get(source);
      if (targets) targets.push(id);
      else uses.set(source, [id]);
    }
  for (const id of affected)
    for (const target of uses.get(id) ?? []) affected.add(target);
  return affected;
}
export const mathematical = (text: string, mathVersion: MathVersion = 3) =>
  /^\s*[A-Za-z_][A-Za-z_0-9]*\s*(?::=|<=|>=|<|>|=|≤|≥)/.test(text) ||
  expressionBody(text, mathVersion) !== undefined;
const incompleteNumber = (text: string) =>
  /(?:^|[^A-Za-z_0-9.])(?:\d+\.(?!\d)|\d+(?:\.\d+)?[eE][+-]?(?![+-]?\d|[A-Za-z_]))(?=\s*(?:$|[)*/+^\-]|[A-Za-z]))/.test(
    text,
  );
function effectiveText(page: Page, r: Region, c: Page["contexts"][number]) {
  return r.indexedBinding
    ? (bindingReading(page, r.id)?.text ?? r.text)
    : (c.overrides[r.id] ?? c.base[r.id] ?? r.text);
}
export function effective(page: Page, context = page.active): Region[] {
  const c = page.contexts.find((c) => c.id === context)!;
  return page.regions.map((r) => ({
    ...r,
    text: effectiveText(page, r, c),
  }));
}
/** Scenario-owned worksheet connections, separate from shared equation links. */
export function scenarioConnections(page: Page, context = page.active) {
  const c = page.contexts.find((item) => item.id === context);
  if (!c) throw Error("Choose an existing worksheet scenario.");
  if (c.id === "original") return [];
  const p = project(page, context);
  return Object.keys(c.overrides).flatMap((target) => {
    const s = p.statements.get(target);
    if (s?.relation !== "=" || s.expression.kind !== "name") return [];
    const source = page.links?.[target]?.[s.expression.name];
    return source ? [{ target, source }] : [];
  });
}
export const WORKSHEET_CACHE_LIMITS = Object.freeze({
  snapshots: 8,
  snapshotWeight: 8 * 1024 * 1024,
  rows: 1024,
  rowWeight: 2 * 1024 * 1024,
  curves: 4,
});
type Row = Readonly<{
  id: string;
  text: string;
  excluded: boolean;
  mathVersion: MathVersion;
  kind: Projection["kinds"][string];
  semantic?: PreparedCalculation;
  calculation?: PreparedCalculation;
  statement?: Statement;
  error?: string;
  source?: string;
  incomplete: boolean;
}>;
type Snapshot = {
  key: string;
  weight: number;
  rows: readonly Row[];
  state: CalculationState;
  /** Results of external nodes that match the present inputs, by row ID. */
  externalValues: ReadonlyMap<string, Quantity>;
  projection: Projection;
  aliases: { page: WeakRef<Page>; context: string }[];
  semantic?: string;
  curves: Map<string, ReturnType<typeof sample>>;
};
type ResponsePoint = Readonly<{
  x: number;
  y?: number;
  limit?: number;
  pass?: boolean;
}>;
type SampledLine = Readonly<{
  points: readonly ResponsePoint[];
  unit?: Quantity;
}>;
type ViewLine = SampledLine & Readonly<{ context: string; index: number }>;
type Sweep = {
  logX?: boolean;
  input: string;
  outputs: readonly string[];
  low: number;
  high: number;
};
function sample(
  p: Projection,
  state: CalculationState,
  rows: readonly PreparedCalculation[],
  plot: Sweep,
  count: (n: number) => void,
  fixed: Readonly<Record<string, Quantity>> = {},
): readonly SampledLine[] {
  const input = p.statements.get(plot.input),
    quantity = input && p.solved.values.get(input.name);
  const series = plot.outputs.map((id) => {
    const output = !p.errors.has(id) ? p.statements.get(id) : undefined;
    const condition =
      output &&
      [...p.statements].find(
        ([, s]) => s.name === output.name && s.relation !== "=",
      );
    return {
      id,
      output,
      condition,
      points: [] as ResponsePoint[],
      unit: undefined as Quantity | undefined,
    };
  });
  if (
    input &&
    quantity &&
    !p.errors.has(plot.input) &&
    p.sources[input.name]?.length === 1 &&
    series.some((s) => s.output)
  ) {
    // Absolute temperatures are displayed in Celsius. Other unit conversions
    // are multiplicative and preserve a geometric progression.
    const offset = quantity.absolute ? 273.15 : 0;
    const logarithmic = plot.logX && plot.low > offset;
    for (let i = 0; i <= 80; i++) {
      const t = i / 80;
      const span = plot.high - plot.low;
      const x =
        logarithmic && i > 0 && i < 80
          ? offset +
            Math.exp(
              (1 - t) * Math.log(plot.low - offset) +
                t * Math.log(plot.high - offset),
            )
          : Number.isFinite(span * i)
            ? plot.low + (span * i) / 80
            : (1 - t) * plot.low + t * plot.high;
      state = solvePrepared(
        rows,
        { ...fixed, [input.name]: { ...quantity, value: x } },
        state,
      );
      count(1);
      const result = state.solved;
      for (const line of series) {
        if (!line.output) continue;
        const q = result.values.get(line.output.name);
        if (!q || result.errors.has(line.id)) {
          line.points.push({ x });
          continue;
        }
        line.unit = q;
        const c = line.condition && result.constraints.get(line.condition[0]);
        line.points.push({
          x,
          y: q.absolute ? q.value - 273.15 : q.value,
          ...(c
            ? {
                limit: c.bound.absolute
                  ? c.bound.value - 273.15
                  : c.bound.value,
                pass: c.pass,
              }
            : {}),
        });
      }
    }
  }
  return immutable(series.map(({ points, unit }) => ({ points, unit })));
}
type StateSpaceExportMission = Extract<
  NonNullable<Region["liveView"]>["panels"][number],
  { kind: "mission" }
>["mission"];

type ExternalComputeNodePanelSpec = Extract<
  NonNullable<Region["liveView"]>["panels"][number],
  { kind: "external" }
>["external"];

function normalizeExternalDim(dim: readonly number[]): number[] {
  const out = Array.from(dim, (d) => (Math.abs(d) < 1e-12 ? 0 : d));
  while (out.length > 4 && out[out.length - 1] === 0) out.pop();
  return out;
}

function canonicalizeExternalValue(value: unknown, depth = 0): unknown {
  if (depth > 32) return null;
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return String(value);
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeExternalValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) {
        sorted[k] = canonicalizeExternalValue(v, depth + 1);
      }
    }
    return sorted;
  }
  return String(value);
}

/** Fast synchronous 128-bit FNV-1a digest for sub-millisecond staleness checks. */
function fastSyncHash128(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x01000193);
    h3 = Math.imul(h3 ^ (c ^ (i << 1)), 0x85ebca6b);
    h4 = Math.imul(h4 ^ ((c << 3) ^ i), 0xc2b2ae35);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return `ext1-${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
}

type DataBindingRef = Readonly<{ region: string; panel: string; port: string }>;
type ExternalNodeEntry = Readonly<{
  region: string;
  panel: string;
  key: string;
  spec: ExternalComputeNodePanelSpec;
}>;

function nodeDataBindings(
  spec: ExternalComputeNodePanelSpec,
): Record<string, DataBindingRef> | undefined {
  const raw = spec.options?.dataBindings;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, DataBindingRef> = {};
  let any = false;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      typeof (v as Record<string, unknown>).region === "string" &&
      typeof (v as Record<string, unknown>).panel === "string" &&
      typeof (v as Record<string, unknown>).port === "string"
    ) {
      out[k] = {
        region: (v as Record<string, string>).region,
        panel: (v as Record<string, string>).panel,
        port: (v as Record<string, string>).port,
      };
      any = true;
    }
  }
  return any ? out : undefined;
}

function hasDataOutputs(spec: ExternalComputeNodePanelSpec): boolean {
  return (
    Array.isArray(spec.options?.dataOutputs) &&
    spec.options.dataOutputs.length > 0
  );
}

/** Pure, synchronous input signature resolver shared by projection and externalComputeNode.ts. */
export function inspectExternalNodeProjection(
  projection: Projection,
  spec: ExternalComputeNodePanelSpec,
): {
  missingInputs: string[];
  resolvedInputs: Record<string, number>;
  resolvedDataInputs: Record<string, string>;
  currentKey: string;
} {
  const missingInputs: string[] = [];
  const resolvedInputs: Record<string, number> = Object.create(null);
  const resolvedDataInputs: Record<string, string> = Object.create(null);
  const signatureInputs: [string, number, number[], number][] = [];
  const signatureData: [string, string][] = [];
  const portNames = Object.keys(spec.inputBindings ?? {}).sort();

  for (const portName of portNames) {
    const regionId = spec.inputBindings[portName];
    const st = regionId ? projection.statements.get(regionId) : undefined;
    const q =
      st && !projection.errors.has(regionId)
        ? projection.solved.values.get(st.name)
        : undefined;
    if (!st || !q || !Number.isFinite(q.value)) {
      missingInputs.push(portName);
      continue;
    }
    const cleanVal = Object.is(q.value, -0) ? 0 : q.value;
    resolvedInputs[portName] = cleanVal;
    signatureInputs.push([
      portName,
      cleanVal,
      normalizeExternalDim(q.dimension),
      q.absolute ? 1 : 0,
    ]);
  }

  const dataBindings = nodeDataBindings(spec);
  if (dataBindings) {
    for (const portName of Object.keys(dataBindings).sort()) {
      const ref = dataBindings[portName];
      const handle = projection.externalDataOutputs?.get(
        `${ref.region}:${ref.panel}`,
      )?.[ref.port];
      if (!handle) {
        missingInputs.push(portName);
        continue;
      }
      resolvedDataInputs[portName] = handle;
      signatureData.push([portName, handle]);
    }
  }

  const canonical = JSON.stringify({
    v: 1,
    adapterId: spec.adapterId,
    adapterVersion: spec.adapterVersion,
    inputs: signatureInputs,
    ...(signatureData.length ? { dataInputs: signatureData } : {}),
    missing: missingInputs,
    options: canonicalizeExternalValue(spec.options ?? {}),
  });

  return {
    missingInputs,
    resolvedInputs,
    resolvedDataInputs,
    currentKey: fastSyncHash128(canonical),
  };
}

/** The stored result for one exact set of inputs, if any. */
export function externalReceiptFor(
  spec: ExternalComputeNodePanelSpec,
  key: string,
): ExternalComputeNodePanelSpec["cachedReceipt"] {
  return [spec.cachedReceipt, ...(spec.otherReceipts ?? [])].find(
    (receipt) => receipt?.requestKey === key,
  );
}

/** The part of a live view that sets worksheet rows. A reduced copy of a page must
 * keep it: without it, a row's placeholder text would pass for its value. */
export function rowSettingView(region: Region): Region["liveView"] {
  const { liveView } = region;
  const panels = liveView?.panels.filter(
    (panel) =>
      (panel.kind === "external" &&
        (Object.keys(panel.external.outputBindings ?? {}).length > 0 ||
          hasDataOutputs(panel.external))) ||
      (panel.kind === "mission" && !!panel.mission.exportBindings?.length),
  );
  return panels?.length ? { ...liveView!, panels } : undefined;
}

function collectExternalComputeNodes(
  page: Page,
): ExternalNodeEntry[] | undefined {
  let result: ExternalNodeEntry[] | undefined;
  for (const r of page.regions) {
    const panels = r.liveView?.panels;
    if (!panels) continue;
    for (const panel of panels) {
      if (
        panel.kind === "external" &&
        (Object.keys(panel.external.outputBindings ?? {}).length > 0 ||
          hasDataOutputs(panel.external))
      ) {
        (result ??= []).push({
          region: r.id,
          panel: panel.id,
          key: `${r.id}:${panel.id}`,
          spec: panel.external,
        });
      }
    }
  }
  return result;
}

/** Cycle-safe reactive external compute cached-receipt output injector.
 * NEVER auto-executes adapters: only injects outputs when `cachedReceipt.requestKey`
 * matches the current synchronous upstream input signature, skipping any output
 * target that is an upstream input or ancestor of any bound input. */
export function evaluateExternalComputeOutputBindings(
  page: Page,
  baseProjection: Projection,
): Readonly<Record<string, Quantity>> {
  const nodes = collectExternalComputeNodes(page);
  if (!nodes) return Object.freeze({});
  return evaluateExternalNodesBindings(nodes, baseProjection).overrides;
}

function evaluateExternalNodesBindings(
  nodes: readonly ExternalNodeEntry[],
  baseProjection: Projection,
  protectedUpstreamIds: Set<string> = new Set(),
  appliedNodes?: Set<number>,
  resolvedOutputIds: ReadonlySet<string> = new Set(),
): {
  overrides: Record<string, Quantity>;
  dataOutputs: Map<string, Readonly<Record<string, string>>>;
  regimes: Map<string, readonly ExternalRegimeItem[]>;
  resolvedOutputIds: Set<string>;
} {
  const overrides: Record<string, Quantity> = Object.create(null);
  const dataOutputs = new Map<string, Readonly<Record<string, string>>>();
  const regimes = new Map<string, readonly ExternalRegimeItem[]>();
  const newlyResolvedOutputIds = new Set<string>();
  const { statements, solved, errors, sources } = baseProjection;
  const values = solved.values;

  // Precompute each node's transitive upstream inputs and non-cyclic output
  // targets so downstream nodes wait until upstream external outputs resolve
  // instead of matching receipts against authored placeholder values.
  const nodeUpstreams = nodes.map(({ spec }) => {
    const upstream = new Set<string>();
    for (const inputRegionId of Object.values(spec.inputBindings ?? {})) {
      upstream.add(inputRegionId);
      for (const anc of ancestors(baseProjection, inputRegionId)) {
        upstream.add(anc);
      }
    }
    return upstream;
  });
  const nodeOutputs = nodes.map(({ spec }, idx) =>
    Object.values(spec.outputBindings ?? {}).filter(
      (id) =>
        !nodeUpstreams[idx].has(id) && statements.get(id)?.relation === "=",
    ),
  );

  for (let idx = 0; idx < nodes.length; idx++) {
    if (appliedNodes?.has(idx)) continue;
    const entry = nodes[idx];
    const spec = entry.spec;
    const upstream = nodeUpstreams[idx];
    let hasUnresolvedExternalUpstream = false;
    for (let otherIdx = 0; otherIdx < nodes.length; otherIdx++) {
      if (otherIdx === idx) continue;
      if (
        nodeOutputs[otherIdx].some(
          (outId) => upstream.has(outId) && !resolvedOutputIds.has(outId),
        )
      ) {
        hasUnresolvedExternalUpstream = true;
        break;
      }
    }
    if (hasUnresolvedExternalUpstream) continue;
    if (!spec.cachedReceipt && !spec.otherReceipts?.length) continue;

    const { missingInputs, currentKey } = inspectExternalNodeProjection(
      baseProjection,
      spec,
    );
    // Honest staleness / unresolved guard: NEVER inject stale or unresolved receipts.
    const receipt = externalReceiptFor(spec, currentKey);
    const modelId =
      typeof spec.options?.model === "string" ? spec.options.model : undefined;
    const diskSha = modelId ? modelDiskDigest(modelId) : undefined;
    const codeStale =
      !!diskSha &&
      !!receipt?.adapterDigest &&
      receipt.adapterDigest !== diskSha;
    if (missingInputs.length > 0 || !receipt || codeStale) {
      continue;
    }

    // Cycle guard: never inject into any input binding or transitive ancestor.
    const nodeUpstreamIds = new Set<string>(protectedUpstreamIds);
    for (const id of upstream) {
      nodeUpstreamIds.add(id);
      protectedUpstreamIds.add(id);
    }

    let injectedAny = false;
    for (const [portName, targetRegionId] of Object.entries(
      spec.outputBindings ?? {},
    )) {
      if (nodeUpstreamIds.has(targetRegionId)) continue;
      const rawVal = receipt.outputs[portName];
      if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
      const st = statements.get(targetRegionId);
      if (!st || st.relation !== "=") continue;
      if (errors.has(targetRegionId)) continue;
      if (sources[st.name]?.length !== 1) continue;
      const baseQ = values.get(st.name);
      if (!baseQ) continue;

      overrides[st.name] = Object.freeze({
        ...baseQ,
        value: Object.is(rawVal, -0) ? 0 : rawVal,
        dimension: Object.isFrozen(baseQ.dimension)
          ? baseQ.dimension
          : Object.freeze([...baseQ.dimension] as Quantity["dimension"]),
      });
      newlyResolvedOutputIds.add(targetRegionId);
      injectedAny = true;
    }
    if (receipt.dataOutputs && Object.keys(receipt.dataOutputs).length > 0) {
      dataOutputs.set(entry.key, Object.freeze({ ...receipt.dataOutputs }));
      injectedAny = true;
    }
    if (receipt.regimes?.length) {
      const model =
        typeof spec.options?.model === "string"
          ? spec.options.model
          : spec.adapterId;
      const items = Object.freeze(
        receipt.regimes.map((r) => Object.freeze({ model, ...r })),
      );
      regimes.set(entry.key, items);
      for (const targetRegionId of Object.values(spec.outputBindings ?? {})) {
        if (!nodeUpstreamIds.has(targetRegionId))
          regimes.set(targetRegionId, items);
      }
    }

    if (injectedAny) {
      appliedNodes?.add(idx);
    }
  }

  return {
    overrides,
    dataOutputs,
    regimes,
    resolvedOutputIds: newlyResolvedOutputIds,
  };
}

function collectStateSpaceExportMissions(
  page: Page,
): StateSpaceExportMission[] | undefined {
  let result: StateSpaceExportMission[] | undefined;
  for (const r of page.regions) {
    const panels = r.liveView?.panels;
    if (!panels) continue;
    for (const panel of panels) {
      if (
        panel.kind === "mission" &&
        panel.mission.mode === "state-space" &&
        panel.mission.exportBindings?.length
      ) {
        (result ??= []).push(panel.mission);
      }
    }
  }
  return result;
}

function missionInputRegionIds(spec: StateSpaceExportMission): string[] {
  const ids: string[] = [];
  for (const st of spec.states ?? []) {
    if (st.initialId) ids.push(st.initialId);
    if (st.minId) ids.push(st.minId);
    if (st.maxId) ids.push(st.maxId);
  }
  for (const ph of spec.phases ?? []) {
    if (ph.durationId) ids.push(ph.durationId);
    for (const r of Object.values(ph.rates ?? {})) {
      if (r.rateId) ids.push(r.rateId);
      if (r.decayId) ids.push(r.decayId);
      if (r.eqId) ids.push(r.eqId);
      if (r.stepDeltaId) ids.push(r.stepDeltaId);
      for (const cp of r.couplings ?? []) {
        if (cp.coeffId) ids.push(cp.coeffId);
      }
    }
  }
  return ids;
}

/** Self-contained, zero-cycle state-space RK4 evaluator that computes requested
 * `exportBindings` (min | max | end | delta) from a base worksheet projection.
 * Skips any export target that is an upstream ancestor of mission inputs. */
export function evaluateStateSpaceExportBindings(
  page: Page,
  baseProjection: Projection,
): Readonly<Record<string, Quantity>> {
  const missions = collectStateSpaceExportMissions(page);
  if (!missions) return Object.freeze({});
  return evaluateMissionsExportBindings(missions, baseProjection);
}

function evaluateMissionsExportBindings(
  missions: readonly StateSpaceExportMission[],
  baseProjection: Projection,
): Record<string, Quantity> {
  const overrides: Record<string, Quantity> = Object.create(null);
  const protectedUpstreamIds = new Set<string>();
  const { statements, solved, errors, sources } = baseProjection;
  const values = solved.values;

  const readRaw = (id: string | undefined, fallback: number): number => {
    if (!id) return fallback;
    const st = statements.get(id);
    const q = st ? values.get(st.name) : undefined;
    return q && Number.isFinite(q.value) ? q.value : fallback;
  };

  for (const spec of missions) {
    const stateDefs = spec.states ?? [];
    const phaseDefs = spec.phases ?? [];
    const bindings = spec.exportBindings ?? [];
    if (!stateDefs.length || !phaseDefs.length || !bindings.length) continue;

    // Cycle guard: never export to any region that feeds (directly or transitively)
    // this mission's inputs or any previously evaluated mission's inputs.
    const missionUpstreamIds = new Set<string>(protectedUpstreamIds);
    for (const inputId of missionInputRegionIds(spec)) {
      missionUpstreamIds.add(inputId);
      protectedUpstreamIds.add(inputId);
      for (const anc of ancestors(baseProjection, inputId)) {
        missionUpstreamIds.add(anc);
        protectedUpstreamIds.add(anc);
      }
    }

    const activeBindings = bindings.filter(
      (ex) => !missionUpstreamIds.has(ex.regionId),
    );
    if (!activeBindings.length) continue;

    const nStates = stateDefs.length;
    const idxById = new Map<string, number>();
    const cur = new Float64Array(nStates);
    const init = new Float64Array(nStates);
    const mins = new Float64Array(nStates);
    const maxs = new Float64Array(nStates);

    for (let i = 0; i < nStates; i++) {
      const s = stateDefs[i];
      idxById.set(s.id, i);
      const v0 = readRaw(s.initialId, s.initial ?? 0);
      cur[i] = init[i] = mins[i] = maxs[i] = v0;
    }

    const dynRate = new Float64Array(nStates);
    const dynDecay = new Float64Array(nStates);
    const dynEq = new Float64Array(nStates);
    const dynClampMin = new Float64Array(nStates);
    const dynClampMax = new Float64Array(nStates);
    const k1 = new Float64Array(nStates);
    const k2 = new Float64Array(nStates);
    const k3 = new Float64Array(nStates);
    const k4 = new Float64Array(nStates);
    const yTmp = new Float64Array(nStates);
    const yFull = new Float64Array(nStates);
    const yMid = new Float64Array(nStates);
    const yHalf = new Float64Array(nStates);
    const yNext = new Float64Array(nStates);

    const clampState = (arr: Float64Array): boolean => {
      let hit = false;
      for (let i = 0; i < nStates; i++) {
        let v = arr[i];
        if (v < dynClampMin[i]) {
          v = dynClampMin[i];
          hit = true;
        } else if (v > dynClampMax[i]) {
          v = dynClampMax[i];
          hit = true;
        }
        arr[i] = v;
      }
      return hit;
    };

    const recordExtremes = (arr: Float64Array) => {
      for (let i = 0; i < nStates; i++) {
        const v = arr[i];
        if (v < mins[i]) mins[i] = v;
        if (v > maxs[i]) maxs[i] = v;
      }
    };

    for (const ph of phaseDefs) {
      const durationS = Math.max(0, readRaw(ph.durationId, ph.durationS ?? 60));
      const dynCouplings: { srcIdx: number; coeff: number; power: number }[][] =
        Array.from({ length: nStates }, () => []);

      for (let i = 0; i < nStates; i++) {
        const s = stateDefs[i];
        const r = ph.rates[s.id];
        const loC = r?.clampMin !== undefined ? r.clampMin : -Infinity;
        const hiC = r?.clampMax !== undefined ? r.clampMax : Infinity;
        dynClampMin[i] = loC;
        dynClampMax[i] = hiC;
        if (r) {
          const delta = readRaw(r.stepDeltaId, r.stepDelta ?? 0);
          if (delta !== 0) {
            cur[i] = Math.max(loC, Math.min(hiC, cur[i] + delta));
            if (cur[i] < mins[i]) mins[i] = cur[i];
            if (cur[i] > maxs[i]) maxs[i] = cur[i];
          }
          dynRate[i] = readRaw(r.rateId, r.rate ?? 0) * (r.rateScale ?? 1);
          dynDecay[i] = Math.max(0, readRaw(r.decayId, r.decay ?? 0));
          dynEq[i] = readRaw(r.eqId, r.eq ?? init[i]);
          for (const cp of r.couplings ?? []) {
            const srcIdx = idxById.get(cp.stateId);
            if (srcIdx === undefined) continue;
            const coeff = readRaw(cp.coeffId, cp.coeff ?? 1);
            const power = cp.power ?? 1;
            if (coeff !== 0) dynCouplings[i].push({ srcIdx, coeff, power });
          }
        } else {
          dynRate[i] = 0;
          dynDecay[i] = 0;
          dynEq[i] = init[i];
        }
        if (cur[i] < loC || cur[i] > hiC) {
          cur[i] = Math.max(loC, Math.min(hiC, cur[i]));
          if (cur[i] < mins[i]) mins[i] = cur[i];
          if (cur[i] > maxs[i]) maxs[i] = cur[i];
        }
      }

      if (durationS <= 0) continue;

      const evalDeriv = (state: Float64Array, out: Float64Array) => {
        for (let i = 0; i < nStates; i++) {
          let d = dynRate[i] - dynDecay[i] * (state[i] - dynEq[i]);
          const cList = dynCouplings[i];
          for (let c = 0; c < cList.length; c++) {
            const cp = cList[c];
            const xk = state[cp.srcIdx];
            let term: number;
            if (cp.power === 1) term = xk;
            else if (cp.power === 2) term = xk * xk;
            else if (cp.power === 0) term = 1;
            else if (xk === 0) term = 0;
            else if (Number.isInteger(cp.power)) term = Math.pow(xk, cp.power);
            else term = Math.sign(xk) * Math.pow(Math.abs(xk), cp.power);
            d += cp.coeff * term;
          }
          if (state[i] <= dynClampMin[i] && d < 0) d = 0;
          else if (state[i] >= dynClampMax[i] && d > 0) d = 0;
          out[i] = d;
        }
      };

      const rk4Step = (
        src: Float64Array,
        h: number,
        dst: Float64Array,
      ): boolean => {
        evalDeriv(src, k1);
        for (let i = 0; i < nStates; i++) yTmp[i] = src[i] + 0.5 * h * k1[i];
        let clamped = clampState(yTmp);
        evalDeriv(yTmp, k2);
        for (let i = 0; i < nStates; i++) yTmp[i] = src[i] + 0.5 * h * k2[i];
        clamped = clampState(yTmp) || clamped;
        evalDeriv(yTmp, k3);
        for (let i = 0; i < nStates; i++) yTmp[i] = src[i] + h * k3[i];
        clamped = clampState(yTmp) || clamped;
        evalDeriv(yTmp, k4);
        const h6 = h / 6;
        for (let i = 0; i < nStates; i++)
          dst[i] = src[i] + h6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
        return clampState(dst) || clamped;
      };

      let maxRateEst = 0;
      for (let i = 0; i < nStates; i++) {
        let rowSum = dynDecay[i];
        for (const cp of dynCouplings[i]) {
          const mag = Math.max(1, Math.abs(cur[cp.srcIdx]));
          const derivEst =
            cp.power === 1
              ? 1
              : Math.abs(cp.power) * Math.pow(mag, Math.max(0, cp.power - 1));
          rowSum += Math.abs(cp.coeff) * Math.min(1e6, derivEst);
        }
        if (rowSum > maxRateEst) maxRateEst = rowSum;
      }

      const minSubSteps = 12;
      const maxSubSteps = 400;
      const initSteps = Math.min(
        maxSubSteps,
        Math.max(minSubSteps, Math.ceil(durationS * maxRateEst * 4)),
      );
      const maxDt = durationS / minSubSteps;
      const minDt = durationS / maxSubSteps;
      let dt = durationS / initSteps;
      let elapsed = 0;
      let acceptedSteps = 0;

      while (elapsed < durationS - 1e-12 && acceptedSteps < maxSubSteps) {
        const rem = durationS - elapsed;
        const stepsLeft = maxSubSteps - acceptedSteps;
        const floorH = rem / stepsLeft;
        let h = stepsLeft <= 1 ? rem : Math.min(rem, Math.max(dt, floorH));

        let accepted = false;
        for (let attempt = 0; attempt < 8; attempt++) {
          const cFull = rk4Step(cur, h, yFull);
          const cHalf1 = rk4Step(cur, 0.5 * h, yMid);
          const cHalf2 = rk4Step(yMid, 0.5 * h, yHalf);
          const anyClamped = cFull || cHalf1 || cHalf2;

          let errNorm = 0;
          for (let i = 0; i < nStates; i++) {
            const scale =
              1e-7 + 1e-6 * Math.max(Math.abs(cur[i]), Math.abs(yHalf[i]));
            const e = Math.abs(yHalf[i] - yFull[i]) / scale;
            if (e > errNorm) errNorm = e;
          }

          if (
            !Number.isFinite(errNorm) ||
            (errNorm > 1.0 &&
              stepsLeft > 1 &&
              h > Math.max(minDt, floorH) * 1.01 &&
              attempt < 7)
          ) {
            const shrink = Number.isFinite(errNorm)
              ? Math.max(0.25, 0.9 * Math.pow(errNorm, -0.2))
              : 0.25;
            h = Math.max(minDt, floorH, h * shrink);
            continue;
          }

          for (let i = 0; i < nStates; i++) {
            const v = anyClamped
              ? yHalf[i]
              : yHalf[i] + (yHalf[i] - yFull[i]) / 15;
            yNext[i] = Number.isFinite(v)
              ? v
              : Number.isFinite(yHalf[i])
                ? yHalf[i]
                : cur[i];
          }
          clampState(yNext);
          recordExtremes(yMid);
          recordExtremes(yNext);
          cur.set(yNext);
          elapsed += h;
          acceptedSteps++;

          if (errNorm < 0.05) dt = Math.min(maxDt, h * 1.5);
          else if (errNorm > 0.5) dt = Math.max(minDt, h * 0.85);
          else dt = h;
          accepted = true;
          break;
        }

        if (!accepted) {
          rk4Step(cur, 0.5 * h, yMid);
          rk4Step(yMid, 0.5 * h, yHalf);
          recordExtremes(yMid);
          recordExtremes(yHalf);
          for (let i = 0; i < nStates; i++) {
            cur[i] = Number.isFinite(yHalf[i]) ? yHalf[i] : cur[i];
          }
          elapsed += h;
          acceptedSteps++;
        }
      }
    }

    for (const ex of activeBindings) {
      const idx = idxById.get(ex.stateId);
      if (idx === undefined) continue;
      const st = statements.get(ex.regionId);
      if (!st || st.relation !== "=") continue;
      if (errors.has(ex.regionId)) continue;
      if (sources[st.name]?.length !== 1) continue;
      const baseQ = values.get(st.name);
      if (!baseQ) continue;
      const metric = ex.metric ?? "max";
      let exported =
        metric === "min"
          ? mins[idx]
          : metric === "end"
            ? cur[idx]
            : metric === "delta"
              ? cur[idx] - init[idx]
              : maxs[idx];
      if (!Number.isFinite(exported)) continue;

      // If target region uses absolute Celsius (°C stored as K) and the state was
      // authored in literal Celsius (not via an absolute-temperature initialId),
      // offset by 273.15 K to match math.ts's internal absolute temperature convention.
      const stateDef = stateDefs[idx];
      const initStmt = stateDef.initialId
        ? statements.get(stateDef.initialId)
        : undefined;
      const initQ = initStmt ? values.get(initStmt.name) : undefined;
      if (
        baseQ.absolute &&
        metric !== "delta" &&
        !initQ?.absolute &&
        (stateDef.unit === "°C" || stateDef.unit === "degC")
      ) {
        exported += 273.15;
      }

      overrides[st.name] = Object.freeze({
        ...baseQ,
        value: exported,
        dimension: Object.isFrozen(baseQ.dimension)
          ? baseQ.dimension
          : Object.freeze([...baseQ.dimension] as Quantity["dimension"]),
      });
    }
  }

  return overrides;
}

export function createWorksheetProjection() {
  const snapshots = new Map<string, Snapshot>(),
    prepared = new Map<string, { row: Row; weight: number }>();
  let snapshotWeight = 0,
    rowWeight = 0,
    scannedRows = 0,
    hits = 0,
    curveSamples = 0,
    builds = 0;
  const classify = (
    id: string,
    text: string,
    excluded: boolean,
    prior?: Row,
    mathVersion: MathVersion = 1,
  ): Row => {
    if (
      prior?.text === text &&
      prior.excluded === excluded &&
      prior.mathVersion === mathVersion
    )
      return prior;
    const key = JSON.stringify([id, text, excluded, mathVersion]),
      old = prepared.get(key);
    if (old) {
      prepared.delete(key);
      prepared.set(key, old);
      return old.row;
    }
    const row: {
      id: string;
      text: string;
      excluded: boolean;
      mathVersion: MathVersion;
      kind: Row["kind"];
      semantic?: PreparedCalculation;
      calculation?: PreparedCalculation;
      statement?: Statement;
      error?: string;
      source?: string;
      incomplete: boolean;
    } = { id, text, excluded, mathVersion, kind: "note", incomplete: false };
    if (!excluded && mathematical(text, mathVersion)) {
      row.semantic = prepareCalculation(id, text.trim(), mathVersion);
      row.incomplete = incompleteNumber(text);
      const s = row.semantic.statement;
      if (row.incomplete || !s) {
        row.kind = "draft";
        row.error = row.incomplete
          ? "Use a complete number before calculating; the draft is retained."
          : row.semantic.error;
        row.source = text.match(
          /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=(?!=))/,
        )?.[1];
        if (row.source)
          row.calculation = prepareCalculation(
            id,
            text.replace(/(?::=|<=|>=|<|>|=|≤|≥).*/, "= __unfinished_value"),
            mathVersion,
          );
      } else {
        row.statement = s;
        row.calculation = row.semantic;
        row.kind =
          s.relation !== "="
            ? "constraint"
            : s.anonymous || references(s.expression).length
              ? "equation"
              : "quantity";
        if (s.relation === "=") row.source = s.name;
      }
    }
    immutable(row);
    const weight = 512 + key.length * 96;
    if (weight <= WORKSHEET_CACHE_LIMITS.rowWeight) {
      prepared.set(key, { row, weight });
      rowWeight += weight;
      while (
        prepared.size > WORKSHEET_CACHE_LIMITS.rows ||
        rowWeight > WORKSHEET_CACHE_LIMITS.rowWeight
      ) {
        const first = prepared.keys().next().value!;
        rowWeight -= prepared.get(first)!.weight;
        prepared.delete(first);
      }
    }
    return row;
  };
  // A snapshot is kept, so it must never hold a value that is still being gathered.
  const get = (page: Page, context = page.active): Snapshot =>
    unbatched(() => build(page, context));
  function build(page: Page, context: string): Snapshot {
    const frozen = deeplyFrozen(page);
    const touch = (s: Snapshot) => {
      snapshots.delete(s.key);
      snapshots.set(s.key, s);
    };
    if (frozen)
      for (const s of snapshots.values()) {
        const matched = s.aliases.some((a) => {
          const prior = a.page.deref();
          if (!prior) return false;
          if (prior === page && a.context === context) return true;
          const left = prior.contexts.find((c) => c.id === a.context),
            right = page.contexts.find((c) => c.id === context);
          return (
            prior.regions === page.regions &&
            prior.links === page.links &&
            !!left &&
            !!right &&
            left.base === right.base &&
            left.overrides === right.overrides
          );
        });
        if (matched) {
          hits++;
          s.aliases = [
            ...s.aliases.slice(-3),
            { page: new WeakRef(page), context },
          ];
          touch(s);
          return s;
        }
      }
    const c = page.contexts.find((c) => c.id === context)!;
    const selected = page.regions.map((r) => ({
      id: r.id,
      text: effectiveText(page, r, c),
      excluded: !!(r.data || r.indexedCsv || r.external || r.liveView),
      mathVersion: (r.mathVersion ?? 1) as MathVersion,
    }));
    const exportMissions = collectStateSpaceExportMissions(page);
    const allExternalNodes = collectExternalComputeNodes(page);
    scannedRows += selected.length;
    const key =
        exportMissions || allExternalNodes
          ? JSON.stringify([
              selected,
              page.links || {},
              exportMissions ?? null,
              allExternalNodes ?? null,
            ])
          : JSON.stringify([selected, page.links || {}]),
      old = snapshots.get(key);
    if (old) {
      hits++;
      if (frozen)
        old.aliases = [
          ...old.aliases.slice(-3),
          { page: new WeakRef(page), context },
        ];
      touch(old);
      return old;
    }
    builds++;
    const before = [...snapshots.values()].at(-1),
      byId = new Map(before?.rows.map((r) => [r.id, r]));
    const rows = selected.map((r) =>
        classify(r.id, r.text, r.excluded, byId.get(r.id), r.mathVersion),
      ),
      sources: Record<string, string[]> = Object.create(null),
      kinds: Record<string, Row["kind"]> = Object.create(null),
      texts: Record<string, string> = Object.create(null),
      statements = new Map<string, Statement>(),
      errors = new Map<string, string>(),
      bindings: Record<string, Record<string, string>> = Object.create(null);
    for (const row of rows) {
      kinds[row.id] = row.kind;
      texts[row.id] = row.text;
      if (row.source) (sources[row.source] ||= []).push(row.id);
      if (row.statement) statements.set(row.id, row.statement);
      if (row.error) errors.set(row.id, row.error);
    }
    const calculations: PreparedCalculation[] = [];
    for (const row of rows) {
      const s = row.statement;
      let linkError = false;
      if (s) {
        const used = [
          ...references(s.expression),
          ...(s.relation === "=" ? [] : [s.name]),
        ];
        const bound: Record<string, string> = Object.create(null);
        for (const name of used) {
          const target = page.links?.[row.id]?.[name];
          if (
            target &&
            (sources[name]?.length !== 1 ||
              sources[name][0] !== target ||
              statements.get(target)?.name !== name)
          ) {
            errors.set(
              row.id,
              `Linked ${name} is unavailable or ambiguous. Restore its definition or reconnect it.`,
            );
            linkError = true;
          }
          if (target || sources[name]?.length === 1)
            bound[name] = target || sources[name][0];
        }
        bindings[row.id] = Object.fromEntries(Object.entries(bound));
      }
      if (linkError)
        calculations.push(
          classify(
            row.id,
            row.text.replace(
              /(?::=|<=|>=|<|>|=|≤|≥).*/,
              `${s!.relation} (1/0)`,
            ),
            false,
            undefined,
            row.mathVersion,
          ).calculation!,
        );
      // An authored variable must never fill a pending input, including a
      // live CSV quantity waiting on its worker. __expr_ is reserved by parse.
      else if (row.kind === "draft" && row.source && sources.__unfinished_value)
        calculations.push(
          prepareCalculation(
            row.id,
            row.source + " = __expr_unfinished_value",
            row.mathVersion,
          ),
        );
      else if (row.calculation) calculations.push(row.calculation);
    }
    let state = solvePrepared(calculations, {}, before?.state);
    /** Split nodes into approved functions and stored results. */
    const bindLiveNodes = (
      entries: ExternalNodeEntry[] | undefined,
    ): {
      live?: ReadonlyMap<string, LiveRow>;
      liveNodes?: readonly {
        key: string;
        model: string;
        fn: LiveFunction;
        inputs: readonly string[];
        args: readonly string[];
        outputIds: readonly string[];
      }[];
      stored?: ExternalNodeEntry[];
    } => {
      if (!entries?.length) return {};
      const live = new Map<string, LiveRow>();
      type Candidate = {
        entry: ExternalNodeEntry;
        fn: LiveFunction;
        inputs: readonly string[];
        args: readonly string[];
        outputs: [string, string][];
        dataBindings?: Record<string, DataBindingRef>;
      };
      const candidates = new Map<string, Candidate>();
      const stored: ExternalNodeEntry[] = [];
      for (const entry of entries) {
        const { spec } = entry;
        const fn = liveFunction(spec);
        if (!fn) {
          stored.push(entry);
          continue;
        }
        const inputs = fn.ports.map((port) => spec.inputBindings[port]);
        const names = inputs.map((id) => statements.get(id)?.name);
        const outputs = Object.entries(spec.outputBindings);
        if (
          names.some((n) => !n || sources[n]?.length !== 1) ||
          outputs.some(([, id]) => {
            const s = statements.get(id);
            return (
              s?.relation !== "=" ||
              sources[s.name]?.length !== 1 ||
              !state.solved.values.has(s.name)
            );
          })
        ) {
          stored.push(entry);
          continue;
        }
        candidates.set(entry.key, {
          entry,
          fn,
          inputs,
          args: names as string[],
          outputs,
          dataBindings: nodeDataBindings(spec),
        });
      }

      type ResolvedPlan = {
        inputs: readonly string[];
        args: readonly string[];
        fn: LiveFunction;
      };
      const resolved = new Map<string, ResolvedPlan | null>();
      const resolvePlan = (
        nodeKey: string,
        visiting: Set<string>,
      ): ResolvedPlan | null => {
        if (resolved.has(nodeKey)) return resolved.get(nodeKey)!;
        if (visiting.has(nodeKey)) return null;
        const c = candidates.get(nodeKey);
        if (!c) return null;
        if (!c.dataBindings) {
          const plan: ResolvedPlan = {
            inputs: c.inputs,
            args: c.args,
            fn: c.fn,
          };
          resolved.set(nodeKey, plan);
          return plan;
        }
        visiting.add(nodeKey);
        const allInputs = [...c.inputs];
        const allArgs = [...c.args];
        const indexOf = new Map<string, number>(
          allInputs.map((id, idx) => [id, idx]),
        );
        const checksByIndex = new Map<
          number,
          ((name: string, q: Quantity) => void)[]
        >();
        c.inputs.forEach((_, idx) => {
          checksByIndex.set(idx, [(name, q) => c.fn.check(idx, name, q)]);
        });
        const upResolvers: {
          port: string;
          upPort: string;
          plan: ResolvedPlan;
          indices: number[];
        }[] = [];
        for (const [port, ref] of Object.entries(c.dataBindings)) {
          const upKey = `${ref.region}:${ref.panel}`;
          const upPlan = resolvePlan(upKey, visiting);
          if (!upPlan?.fn.callData) {
            visiting.delete(nodeKey);
            resolved.set(nodeKey, null);
            return null;
          }
          const indices = upPlan.inputs.map((id, upIdx) => {
            let idx = indexOf.get(id);
            if (idx === undefined) {
              idx = allInputs.length;
              indexOf.set(id, idx);
              allInputs.push(id);
              allArgs.push(upPlan.args[upIdx]);
            }
            const list = checksByIndex.get(idx) ?? [];
            list.push((name, q) => upPlan.fn.check(upIdx, name, q));
            checksByIndex.set(idx, list);
            return idx;
          });
          upResolvers.push({ port, upPort: ref.port, plan: upPlan, indices });
        }
        visiting.delete(nodeKey);
        const ownCount = c.inputs.length;
        const resolveData = (si: readonly number[]) => {
          const data: Record<string, string> = {};
          for (const up of upResolvers) {
            const upSi = up.indices.map((idx) => si[idx]);
            data[up.port] = up.plan.fn.callData!(up.upPort, upSi);
          }
          return data;
        };
        const wrapped: LiveFunction = {
          approximate:
            c.fn.approximate || upResolvers.some((u) => u.plan.fn.approximate),
          ...(c.fn.sha256 ? { sha256: c.fn.sha256 } : {}),
          ports: allArgs,
          ...(c.fn.dataOutputs ? { dataOutputs: c.fn.dataOutputs } : {}),
          check(index, name, q) {
            for (const fn of checksByIndex.get(index) ?? []) fn(name, q);
          },
          call(port, si) {
            return c.fn.call(port, si.slice(0, ownCount), resolveData(si));
          },
          ...(c.fn.callData
            ? {
                callData(port, si) {
                  return c.fn.callData!(
                    port,
                    si.slice(0, ownCount),
                    resolveData(si),
                  );
                },
              }
            : {}),
          callRegimes(si) {
            const own =
              c.fn.callRegimes?.(si.slice(0, ownCount), resolveData(si)) ?? [];
            const up = upResolvers.flatMap(
              (u) =>
                u.plan.fn.callRegimes?.(u.indices.map((idx) => si[idx])) ?? [],
            );
            return [...up, ...own];
          },
        };
        const plan: ResolvedPlan = {
          inputs: allInputs,
          args: allArgs,
          fn: wrapped,
        };
        resolved.set(nodeKey, plan);
        return plan;
      };

      const liveNodes: {
        key: string;
        model: string;
        spec: ExternalComputeNodePanelSpec;
        fn: LiveFunction;
        inputs: readonly string[];
        args: readonly string[];
        outputIds: readonly string[];
      }[] = [];
      const confirmedFor = (
        spec: ExternalComputeNodePanelSpec,
        fn: LiveFunction,
        values: readonly Quantity[],
      ): ExternalComputeNodePanelSpec["cachedReceipt"] => {
        if (!fn.approximate || nodeDataBindings(spec)) return undefined;
        if (!spec.cachedReceipt && !spec.otherReceipts?.length)
          return undefined;
        const ports = Object.keys(spec.inputBindings ?? {}).sort();
        if (ports.length !== values.length) return undefined;
        const signatureInputs: [string, number, number[], number][] = [];
        for (let i = 0; i < ports.length; i++) {
          const q = values[i];
          if (!q || !Number.isFinite(q.value)) return undefined;
          const cleanVal = Object.is(q.value, -0) ? 0 : q.value;
          signatureInputs.push([
            ports[i],
            cleanVal,
            normalizeExternalDim(q.dimension),
            q.absolute ? 1 : 0,
          ]);
        }
        const canonical = JSON.stringify({
          v: 1,
          adapterId: spec.adapterId,
          adapterVersion: spec.adapterVersion,
          inputs: signatureInputs,
          missing: [],
          options: canonicalizeExternalValue(spec.options ?? {}),
        });
        const receipt = externalReceiptFor(spec, fastSyncHash128(canonical));
        if (!receipt) return undefined;
        if (fn.sha256 && receipt.adapterDigest !== fn.sha256) return undefined;
        return receipt;
      };
      for (const c of candidates.values()) {
        const plan = resolvePlan(c.entry.key, new Set());
        if (!plan) {
          stored.push(c.entry);
          continue;
        }
        const model =
          typeof c.entry.spec.options?.model === "string"
            ? c.entry.spec.options.model
            : c.entry.spec.adapterId;
        liveNodes.push({
          key: c.entry.key,
          model,
          spec: c.entry.spec,
          fn: plan.fn,
          inputs: plan.inputs,
          args: plan.args,
          outputIds: c.outputs.map(([, id]) => id),
        });
        for (const [port, id] of c.outputs) {
          const template = state.solved.values.get(statements.get(id)!.name)!;
          live.set(id, {
            fn: plan.fn,
            port,
            inputs: plan.inputs,
            dependencies: plan.args,
            native: {
              args: plan.args,
              call(values) {
                values.forEach((q, i) => plan.fn.check(i, plan.args[i], q));
                const confirmed = confirmedFor(c.entry.spec, plan.fn, values);
                if (
                  confirmed &&
                  typeof confirmed.outputs[port] === "number" &&
                  Number.isFinite(confirmed.outputs[port])
                ) {
                  return {
                    ...template,
                    value: confirmed.outputs[port],
                  };
                }
                return {
                  ...template,
                  value: plan.fn.call(
                    port,
                    values.map((q) => q.value),
                  ),
                };
              },
            },
          });
        }
      }
      return {
        ...(live.size ? { live } : {}),
        ...(liveNodes.length ? { liveNodes } : {}),
        ...(stored.length ? { stored } : {}),
      };
    };
    const {
      live,
      liveNodes,
      stored: externalNodes,
    } = bindLiveNodes(allExternalNodes);
    // The typed text of these rows is a placeholder. No reader of the page may take
    // it for the equation, so each row says that its value comes from elsewhere.
    for (const { spec } of allExternalNodes ?? [])
      for (const id of Object.values(spec.outputBindings)) {
        const s = statements.get(id);
        if (s?.relation === "=")
          statements.set(id, {
            ...s,
            expression: {
              kind: "call",
              name: EXTERNAL_RESULT,
              args: (live?.get(id)?.dependencies ?? []).map((name) => ({
                kind: "name" as const,
                name,
              })),
            },
          });
      }
    const externalDataOutputs = new Map<
      string,
      Readonly<Record<string, string>>
    >();
    const externalRegimes = new Map<string, readonly ExternalRegimeItem[]>();
    if (live || liveNodes?.length) {
      if (live) {
        calculations.splice(
          0,
          calculations.length,
          ...withLiveRows(calculations, live),
        );
        for (const [id, l] of live) {
          kinds[id] = "equation";
          bindings[id] = Object.fromEntries(
            l.dependencies.map((name, i) => [name, l.inputs[i]]),
          );
        }
        state = solvePrepared(calculations);
      }
      for (const node of liveNodes ?? []) {
        const vals = node.args.map((name) => state.solved.values.get(name));
        if (vals.some((q) => !q || !Number.isFinite(q.value))) continue;
        try {
          vals.forEach((q, i) => node.fn.check(i, node.args[i], q!));
          const si = vals.map((q) => q!.value);
          if (node.fn.dataOutputs?.length && node.fn.callData) {
            const handles: Record<string, string> = {};
            for (const port of node.fn.dataOutputs)
              handles[port] = node.fn.callData(port, si);
            if (Object.keys(handles).length)
              externalDataOutputs.set(node.key, Object.freeze(handles));
          }
          const regimes = node.fn.callRegimes?.(si);
          if (regimes?.length) {
            const items = Object.freeze(
              regimes.map((r) => Object.freeze({ model: node.model, ...r })),
            );
            externalRegimes.set(node.key, items);
            for (const outId of node.outputIds)
              externalRegimes.set(outId, items);
          }
        } catch {
          // Reported through scalar rows or stays absent when upstream fails.
        }
      }
    }
    let external: ExternalDependence | undefined;
    const externalValues = new Map<string, Quantity>();
    const frozenKinds = immutable(Object.fromEntries(Object.entries(kinds)));
    const frozenSources = immutable(
      Object.fromEntries(Object.entries(sources)),
    );
    const frozenTexts = immutable(Object.fromEntries(Object.entries(texts)));
    const frozenBindings = immutable(
      Object.fromEntries(Object.entries(bindings)),
    );
    const frozenStatements = readMap(statements);
    let projection: Projection = Object.freeze({
      solved: state.solved,
      errors: readMap([...state.solved.errors, ...errors]),
      statements: frozenStatements,
      kinds: frozenKinds,
      sources: frozenSources,
      texts: frozenTexts,
      bindings: frozenBindings,
      ...(externalDataOutputs.size
        ? { externalDataOutputs: readMap(externalDataOutputs) }
        : {}),
      ...(externalRegimes.size
        ? { externalRegimes: readMap(externalRegimes) }
        : {}),
      ...(live && { live }),
    });
    const applyTransientOverrides = (
      baseState: CalculationState,
      transientOverrides: Record<string, Quantity>,
    ) => {
      const finalState = solvePrepared(
        calculations,
        transientOverrides,
        baseState,
      );
      const mergedValues = new Map(finalState.solved.values);
      for (const [name, q] of Object.entries(transientOverrides)) {
        mergedValues.set(name, q);
      }
      const mergedSolved: Solved = Object.freeze({
        statements: finalState.solved.statements,
        values: readMap(mergedValues),
        errors: finalState.solved.errors,
        constraints: finalState.solved.constraints,
      });
      projection = Object.freeze({
        solved: mergedSolved,
        errors: readMap([...mergedSolved.errors, ...errors]),
        statements: frozenStatements,
        kinds: frozenKinds,
        sources: frozenSources,
        texts: frozenTexts,
        bindings: frozenBindings,
        ...(external && { external }),
        ...(externalDataOutputs.size
          ? { externalDataOutputs: readMap(externalDataOutputs) }
          : {}),
        ...(externalRegimes.size
          ? { externalRegimes: readMap(externalRegimes) }
          : {}),
        ...(live && { live }),
      });
    };

    const cumulativeOverrides: Record<string, Quantity> = Object.create(null);
    if (externalNodes) {
      const protectedUpstreamIds = new Set<string>();
      const appliedNodes = new Set<number>();
      const resolvedOutputIds = new Set<string>();
      const maxPasses = externalNodes.length;
      for (let pass = 0; pass < maxPasses; pass++) {
        const next = evaluateExternalNodesBindings(
          externalNodes,
          projection,
          protectedUpstreamIds,
          appliedNodes,
          resolvedOutputIds,
        );
        const addedKeys = Object.keys(next.overrides);
        let addedData = false;
        for (const [k, v] of next.dataOutputs) {
          if (!externalDataOutputs.has(k)) addedData = true;
          externalDataOutputs.set(k, v);
        }
        for (const [k, v] of next.regimes) {
          externalRegimes.set(k, v);
        }
        for (const id of next.resolvedOutputIds) {
          resolvedOutputIds.add(id);
        }
        if (!addedKeys.length && !addedData) break;
        for (const k of addedKeys) {
          cumulativeOverrides[k] = next.overrides[k];
        }
        applyTransientOverrides(state, cumulativeOverrides);
        if (appliedNodes.size >= externalNodes.length) break;
      }

      // Decide which outputs have a usable result. A result computed from an
      // upstream node's placeholder is not usable either.
      const nodes = externalNodes.map(({ spec }) => {
        const upstream = new Set<string>();
        for (const id of Object.values(spec.inputBindings ?? {})) {
          upstream.add(id);
          for (const a of ancestors(projection, id)) upstream.add(a);
        }
        return {
          upstream,
          outputs: [...new Set(Object.values(spec.outputBindings))].filter(
            (id) => !upstream.has(id) && statements.get(id)?.relation === "=",
          ),
        };
      });
      const valueOf = (id: string) =>
        cumulativeOverrides[statements.get(id)!.name];
      const missing = new Set(
        nodes.flatMap((n) => n.outputs.filter((id) => !valueOf(id))),
      );
      for (const id of invalidatedExternalOutputs({ nodes, missing }, missing))
        missing.add(id);
      for (const n of nodes)
        for (const id of n.outputs) {
          const value = valueOf(id);
          if (value && !missing.has(id)) externalValues.set(id, value);
        }
      external = Object.freeze({ nodes, missing });
      const set = externalRows(calculations, externalValues, missing);
      calculations.splice(0, calculations.length, ...set.rows);
      for (const k of Object.keys(cumulativeOverrides))
        delete cumulativeOverrides[k];
      Object.assign(cumulativeOverrides, set.overrides);
      for (const id of missing) errors.set(id, EXTERNAL_RESULT_MISSING);
      state = solvePrepared(calculations, cumulativeOverrides);
      projection = Object.freeze({
        ...projection,
        solved: state.solved,
        errors: readMap([...state.solved.errors, ...errors]),
        ...(externalDataOutputs.size
          ? { externalDataOutputs: readMap(externalDataOutputs) }
          : {}),
        ...(externalRegimes.size
          ? { externalRegimes: readMap(externalRegimes) }
          : {}),
        external,
      });
    }
    if (exportMissions) {
      const missionOverrides = evaluateMissionsExportBindings(
        exportMissions,
        projection,
      );
      const missionKeys = Object.keys(missionOverrides);
      if (missionKeys.length > 0) {
        for (const k of missionKeys) {
          cumulativeOverrides[k] = missionOverrides[k];
        }
        applyTransientOverrides(state, cumulativeOverrides);
      }
    }
    const weight =
      1024 +
      key.length * 4 +
      rows.reduce((n, r) => n + 512 + r.text.length * 96, 0);
    const entry: Snapshot = {
      key,
      weight,
      rows,
      state,
      externalValues,
      projection,
      aliases: frozen ? [{ page: new WeakRef(page), context }] : [],
      curves: new Map(),
    };
    if (weight <= WORKSHEET_CACHE_LIMITS.snapshotWeight) {
      snapshots.set(key, entry);
      snapshotWeight += weight;
      while (
        snapshots.size > WORKSHEET_CACHE_LIMITS.snapshots ||
        snapshotWeight > WORKSHEET_CACHE_LIMITS.snapshotWeight
      ) {
        const first = snapshots.keys().next().value!;
        snapshotWeight -= snapshots.get(first)!.weight;
        snapshots.delete(first);
      }
    }
    return entry;
  }
  const sampleSnapshot = (entry: Snapshot, plot: Sweep) => {
    const rows = entry.rows
      .filter((r) => r.kind !== "note")
      .map((r) => r.semantic!);
    const { external, live } = entry.projection;
    const base = withLiveRows(rows, live);
    const set = external
      ? externalRows(
          base,
          entry.externalValues,
          new Set([
            ...external.missing,
            ...invalidatedExternalOutputs(external, [plot.input]),
          ]),
        )
      : { rows: base, overrides: {} };
    return batched(() =>
      sample(
        entry.projection,
        entry.state,
        set.rows,
        plot,
        (n) => (curveSamples += n),
        set.overrides,
      ),
    );
  };
  function sweepSnapshot(entry: Snapshot, plot: Sweep) {
    const key = JSON.stringify([
        plot.input,
        plot.outputs,
        !!plot.logX,
        Object.is(plot.low, -0) ? "-0" : plot.low,
        Object.is(plot.high, -0) ? "-0" : plot.high,
      ]),
      old = entry.curves.get(key);
    if (old) return old;
    const value = sampleSnapshot(entry, plot);
    if (entry.curves.size >= WORKSHEET_CACHE_LIMITS.curves)
      entry.curves.delete(entry.curves.keys().next().value!);
    entry.curves.set(key, value);
    return value;
  }
  function sweep(page: Page, plot: Sweep, context = page.active) {
    return sweepSnapshot(get(page, context), plot);
  }
  function createSweepView() {
    // One latest sweep per visible context (active, or original and alternative).
    // Compare derivation keys, not Page/Plot identities or global cache residency.
    let recent: {
      context: string;
      derivation: string;
      plot: Sweep;
      lines: ReturnType<typeof sample>;
    }[] = [];
    let series: readonly ViewLine[] = Object.freeze([]);
    return (page: Page, plot: Sweep, contexts: readonly [string, string?]) => {
      const next = contexts.flatMap((context) => {
        if (context === undefined) return [];
        const entry = get(page, context);
        const old = recent.find(
          (old) =>
            old.context === context &&
            old.derivation === entry.key &&
            old.plot.input === plot.input &&
            !!old.plot.logX === !!plot.logX &&
            Object.is(old.plot.low, plot.low) &&
            Object.is(old.plot.high, plot.high) &&
            old.plot.outputs.length === plot.outputs.length &&
            old.plot.outputs.every((id, i) => id === plot.outputs[i]),
        );
        return [
          old ?? {
            context,
            derivation: entry.key,
            plot: { ...plot, outputs: [...plot.outputs] },
            // The view-specific cache prevents thrash; the shared cache still
            // avoids duplicate work when views (or agent inspection) agree.
            lines: sweepSnapshot(entry, plot),
          },
        ];
      });
      if (
        next.length === recent.length &&
        next.every((result, i) => result === recent[i])
      )
        return series;
      recent = next;
      series = immutable(
        recent.flatMap(({ context, lines }) =>
          lines.map((line, index) => ({ context, index, ...line })),
        ),
      );
      return series;
    };
  }
  return Object.freeze({
    project: (page: Page, context = page.active) =>
      get(page, context).projection,
    // Use the same prepared bindings (including guarded broken links) for
    // every cell of a design map. Only upstream rows and output checks can
    // affect its values. The compiled plan retains no per-sample history.
    studySolver(page: Page, outputs: readonly string[]) {
      const { projection, state, externalValues } = get(page);
      const ids = new Set(
        outputs.flatMap((id) => [id, ...ancestors(projection, id)]),
      );
      const { external } = projection;
      const rows = state.rows.filter((row) => ids.has(row.id));
      if (!external) return compileRowCalculation(rows);
      // Moving an input of an external node makes its stored result wrong.
      const watched = new Map<string, { id: string; quantity?: Quantity }>();
      for (const node of external.nodes)
        for (const id of [...node.upstream, ...node.outputs]) {
          const name = projection.statements.get(id)?.name;
          if (name)
            watched.set(name, {
              id,
              quantity: projection.solved.values.get(name),
            });
        }
      const plans = new Map<
        string,
        {
          solve: ReturnType<typeof compileRowCalculation>;
          fixed: Record<string, Quantity>;
        }
      >();
      return (overrides: Readonly<Record<string, Quantity>> = {}) => {
        const moved = Object.keys(overrides).flatMap((name) => {
          const w = watched.get(name);
          return w && !equalQuantity(overrides[name], w.quantity) ? [w.id] : [];
        });
        const lost = invalidatedExternalOutputs(external, moved);
        const key = [...lost].sort().join(" ");
        let plan = plans.get(key);
        if (!plan) {
          const set = externalRows(
            rows,
            externalValues,
            new Set([...external.missing, ...lost]),
          );
          plan = {
            solve: compileRowCalculation(set.rows),
            fixed: set.overrides,
          };
          plans.set(key, plan);
        }
        return plan.solve({ ...plan.fixed, ...overrides });
      };
    },
    semanticKey(page: Page, context = page.active) {
      const entry = get(page, context);
      return (entry.semantic ||= JSON.stringify(
        entry.rows
          .filter((r) => r.kind !== "note")
          .map((r) => {
            const s = r.semantic?.statement;
            if (!s)
              return [
                r.id,
                r.text,
                ...(r.mathVersion > 1 ? [r.mathVersion] : []),
              ];
            return [
              r.id,
              s.name,
              s.relation,
              s.expression,
              r.incomplete,
              Object.entries(page.links?.[r.id] || {})
                .filter(([name]) =>
                  [
                    ...references(s.expression),
                    ...(s.relation !== "=" ? [s.name] : []),
                  ].includes(name),
                )
                .sort(([a], [b]) => a.localeCompare(b)),
              ...(s.mathVersion ? [s.mathVersion] : []),
            ];
          })
          .sort(([a], [b]) => String(a).localeCompare(String(b))),
      ));
    },
    curve(
      page: Page,
      plot: { input: string; output: string; low: number; high: number },
      context = page.active,
    ) {
      return sweep(page, { ...plot, outputs: [plot.output] }, context)[0];
    },
    sweep,
    createSweepView,
    diagnostics: () =>
      Object.freeze({
        snapshots: snapshots.size,
        snapshotWeight,
        preparedRows: prepared.size,
        rowWeight,
        scannedRows,
        hits,
        builds,
        curveSamples,
      }),
    clear() {
      snapshots.clear();
      prepared.clear();
      snapshotWeight =
        rowWeight =
        scannedRows =
        hits =
        curveSamples =
        builds =
          0;
    },
  });
}
export const worksheetProjection = createWorksheetProjection();
onLiveModelChange(worksheetProjection.clear);
export const project = worksheetProjection.project;
export const semanticKey = worksheetProjection.semanticKey;
export const sweep = worksheetProjection.sweep;
export const curve = (page: Page, plot: Plot, context = page.active) =>
  worksheetProjection.curve(page, plot, context);
