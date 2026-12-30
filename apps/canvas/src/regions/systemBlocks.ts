/** Progressive Blocks, Live Typed Wires, Polymorphic Variants, and Design Matrix over @manifold/foundation. */
import * as f from "@manifold/foundation";
import { rendererViews } from "./rendererViews.ts";
import type { Page, Point, RegionSession } from "./document.ts";
import { project } from "./worksheetProjection.ts";
import { sameJson } from "./immutableJson.ts";
import {
  calculate,
  display,
  evaluate,
  mathSource,
  passes,
  same,
  type Quantity,
} from "../notebook/math.ts";

export const CANVAS_BLOCK = "canvas-block@1";
export const CANVAS_BLOCK_RENDERER = "canvas-block-view@1";
export const CANVAS_WIRE = "canvas-wire@1";
export const CANVAS_DESIGN = "canvas-design@1";

export const MAX_BLOCKS = 64;
export const MAX_WIRES = 128;
export const MAX_DESIGNS = 24;
export const MAX_BLOCK_PORTS = 16;
export const MAX_BLOCK_VARIANTS = 12;

export type BlockPort = {
  id: string;
  name: string;
  direction: "in" | "out";
  unit: string;
};

export type BlockVariant = {
  id: string;
  name: string;
  fidelity: "budget" | "equations" | "linked";
  lines: string[];
  linkedRegionId?: string;
  note?: string;
};

export type SystemBlock = {
  document: string;
  name: string;
  width: number;
  height: number;
  ports: BlockPort[];
  variants: BlockVariant[];
  activeVariant: string;
};

export type SystemBlockEntry = Readonly<{
  id: string;
  view: f.View;
  block: Readonly<SystemBlock>;
}>;

export type SystemWire = {
  document: string;
  fromBlock: string;
  fromPort: string;
  toBlock: string;
  toPort: string;
  label?: string;
};

export type SystemWireEntry = Readonly<{
  id: string;
  wire: Readonly<SystemWire>;
}>;

export type SystemDesign = {
  document: string;
  name: string;
  selections: Record<string, string>;
  note?: string;
};

export type SystemDesignEntry = Readonly<{
  id: string;
  design: Readonly<SystemDesign>;
}>;

export type EvaluatedPort = Readonly<{
  port: BlockPort;
  value?: Quantity;
  formatted: string;
  error?: string;
}>;

export type EvaluatedGate = Readonly<{
  blockId: string;
  blockName: string;
  raw: string;
  pass: boolean;
}>;

export type EvaluatedBlock = Readonly<{
  id: string;
  name: string;
  activeVariant: BlockVariant;
  ports: readonly EvaluatedPort[];
  gates: readonly EvaluatedGate[];
  errors: readonly string[];
  boundSymbols: readonly string[];
  linkedRegionId?: string;
}>;

export type EvaluatedWire = Readonly<{
  id: string;
  wire: SystemWire;
  status: "ok" | "unit-mismatch" | "unresolved";
  value?: Quantity;
  formatted: string;
  detail?: string;
}>;

export type BlockSystemEvaluation = Readonly<{
  blocks: ReadonlyMap<string, EvaluatedBlock>;
  wires: readonly EvaluatedWire[];
  gates: readonly EvaluatedGate[];
  passingGates: number;
  totalGates: number;
  contextId?: string;
  contextName?: string;
}>;

export type DesignMatrixCell = Readonly<{
  formatted: string;
  numeric?: number;
  deltaPct?: number;
  pass?: boolean;
}>;

export type DesignMatrixRow = Readonly<{
  key: string;
  label: string;
  kind: "rollup" | "kpi" | "gate";
  cells: readonly DesignMatrixCell[];
}>;

export type DesignMatrixCornerSummary = Readonly<{
  id: string;
  name: string;
  passingGates: number;
  totalGates: number;
}>;

export type DesignMatrix = Readonly<{
  columns: readonly Readonly<{
    id: string;
    name: string;
    isBaseline: boolean;
    passingGates: number;
    totalGates: number;
    selections: Readonly<Record<string, string>>;
    corners?: readonly DesignMatrixCornerSummary[];
  }>[];
  rows: readonly DesignMatrixRow[];
}>;

const checkedBlock = new WeakSet<object>();
const checkedWire = new WeakSet<object>();
const checkedDesign = new WeakSet<object>();
const blockCache = new WeakMap<f.Document, readonly SystemBlockEntry[]>();
const wireCache = new WeakMap<f.Document, readonly SystemWireEntry[]>();
const designCache = new WeakMap<f.Document, readonly SystemDesignEntry[]>();

const finite = (n: unknown, min: number, max: number) =>
  typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function validateBlock(
  raw: f.Json,
): asserts raw is f.Json & SystemBlock {
  f.assert(f.object(raw), "Invalid system block");
  if (checkedBlock.has(raw)) return;
  f.fields(raw, [
    "document",
    "name",
    "width",
    "height",
    "ports",
    "variants",
    "activeVariant",
  ]);
  f.identity(raw.document);
  f.assert(
    typeof raw.name === "string" &&
      raw.name.trim().length >= 1 &&
      raw.name.length <= 120,
    "Block name must be 1–120 characters",
  );
  f.assert(
    finite(raw.width, 180, 1200) && finite(raw.height, 100, 1200),
    "Block size must be 180–1200 × 100–1200 px",
  );
  f.assert(
    Array.isArray(raw.ports) && raw.ports.length <= MAX_BLOCK_PORTS,
    `Block supports up to ${MAX_BLOCK_PORTS} ports`,
  );
  const portIds = new Set<string>();
  for (const p of raw.ports) {
    f.assert(f.object(p), "Invalid block port");
    f.fields(p, ["id", "name", "direction", "unit"]);
    f.assert(
      typeof p.id === "string" &&
        p.id.length >= 1 &&
        p.id.length <= 80 &&
        !portIds.has(p.id),
      "Invalid or duplicate port id",
    );
    portIds.add(p.id);
    f.assert(
      typeof p.name === "string" && IDENT.test(p.name) && p.name.length <= 60,
      "Port name must be a valid identifier",
    );
    f.assert(
      p.direction === "in" || p.direction === "out",
      "Port direction must be in or out",
    );
    f.assert(
      typeof p.unit === "string" && p.unit.length <= 40,
      "Invalid port unit",
    );
  }
  f.assert(
    Array.isArray(raw.variants) &&
      raw.variants.length >= 1 &&
      raw.variants.length <= MAX_BLOCK_VARIANTS,
    `Block requires 1–${MAX_BLOCK_VARIANTS} variants`,
  );
  const variantIds = new Set<string>();
  for (const v of raw.variants) {
    f.assert(f.object(v), "Invalid block variant");
    f.fields(v, ["id", "name", "fidelity", "lines", "linkedRegionId", "note"]);
    f.assert(
      typeof v.id === "string" &&
        v.id.length >= 1 &&
        v.id.length <= 80 &&
        !variantIds.has(v.id),
      "Invalid or duplicate variant id",
    );
    variantIds.add(v.id);
    f.assert(
      typeof v.name === "string" &&
        v.name.trim().length >= 1 &&
        v.name.length <= 80,
      "Variant name must be 1–80 characters",
    );
    f.assert(
      v.fidelity === "budget" ||
        v.fidelity === "equations" ||
        v.fidelity === "linked",
      "Variant fidelity must be budget, equations, or linked",
    );
    f.assert(
      Array.isArray(v.lines) &&
        v.lines.length <= 64 &&
        v.lines.every((l) => typeof l === "string" && l.length <= 500),
      "Variant supports up to 64 lines",
    );
    if (v.linkedRegionId !== undefined)
      f.assert(
        typeof v.linkedRegionId === "string" &&
          v.linkedRegionId.length >= 1 &&
          v.linkedRegionId.length <= 160,
        "linkedRegionId must be 1–160 characters",
      );
    if (v.note !== undefined)
      f.assert(
        typeof v.note === "string" && v.note.length <= 300,
        "Variant note must be <= 300 characters",
      );
  }
  f.assert(
    typeof raw.activeVariant === "string" && variantIds.has(raw.activeVariant),
    "activeVariant must match one of the block's variants",
  );
  if (f.deeplyFrozen(raw)) checkedBlock.add(raw);
}

export function validateWire(raw: f.Json): asserts raw is f.Json & SystemWire {
  f.assert(f.object(raw), "Invalid system wire");
  if (checkedWire.has(raw)) return;
  f.fields(raw, [
    "document",
    "fromBlock",
    "fromPort",
    "toBlock",
    "toPort",
    "label",
  ]);
  f.identity(raw.document);
  f.identity(raw.fromBlock);
  f.identity(raw.toBlock);
  f.assert(
    raw.fromBlock !== raw.toBlock,
    "Wire cannot connect a block to itself",
  );
  f.assert(
    typeof raw.fromPort === "string" &&
      raw.fromPort.length >= 1 &&
      typeof raw.toPort === "string" &&
      raw.toPort.length >= 1,
    "Invalid wire port references",
  );
  if (raw.label !== undefined)
    f.assert(
      typeof raw.label === "string" && raw.label.length <= 80,
      "Wire label must be <= 80 characters",
    );
  if (f.deeplyFrozen(raw)) checkedWire.add(raw);
}

export function validateDesign(
  raw: f.Json,
): asserts raw is f.Json & SystemDesign {
  f.assert(f.object(raw), "Invalid system design");
  if (checkedDesign.has(raw)) return;
  f.fields(raw, ["document", "name", "selections", "note"]);
  f.identity(raw.document);
  f.assert(
    typeof raw.name === "string" &&
      raw.name.trim().length >= 1 &&
      raw.name.length <= 100,
    "Design name must be 1–100 characters",
  );
  f.assert(f.object(raw.selections), "Design selections must be an object");
  for (const [k, v] of Object.entries(raw.selections)) {
    f.identity(k);
    f.assert(
      typeof v === "string" && v.length >= 1 && v.length <= 80,
      "Invalid variant selection in design",
    );
  }
  if (raw.note !== undefined)
    f.assert(
      typeof raw.note === "string" && raw.note.length <= 300,
      "Design note must be <= 300 characters",
    );
  if (f.deeplyFrozen(raw)) checkedDesign.add(raw);
}

export const systemBlockSchema: f.Schema = {
  id: CANVAS_BLOCK,
  validate: validateBlock,
  references: () => [],
  assets: () => [],
  project(body) {
    validateBlock(body);
    return { type: CANVAS_BLOCK, value: body };
  },
};

export const systemWireSchema: f.Schema = {
  id: CANVAS_WIRE,
  validate: validateWire,
  references(body) {
    validateWire(body);
    return [
      f.reference(body.document, body.fromBlock),
      f.reference(body.document, body.toBlock),
    ];
  },
  assets: () => [],
  project(body) {
    validateWire(body);
    return { type: CANVAS_WIRE, value: body };
  },
};

export const systemDesignSchema: f.Schema = {
  id: CANVAS_DESIGN,
  validate: validateDesign,
  references(body) {
    validateDesign(body);
    return Object.keys(body.selections).map((blockId) =>
      f.reference(body.document, blockId),
    );
  },
  assets: () => [],
  project(body) {
    validateDesign(body);
    return { type: CANVAS_DESIGN, value: body };
  },
};

export function systemBlocks(
  document: f.Document,
): readonly SystemBlockEntry[] {
  const known = blockCache.get(document);
  if (known) return known;
  const result: SystemBlockEntry[] = [];
  for (const view of rendererViews(document, CANVAS_BLOCK_RENDERER)) {
    const rev = f.current(document, view.reference.item);
    f.assert(rev?.schema === CANVAS_BLOCK, "Missing system block revision");
    validateBlock(rev.body);
    result.push(
      Object.freeze({ id: view.reference.item, view, block: rev.body }),
    );
  }
  f.freeze(result);
  blockCache.set(document, result);
  return result;
}

export function systemWires(document: f.Document): readonly SystemWireEntry[] {
  const known = wireCache.get(document);
  if (known) return known;
  const result: SystemWireEntry[] = [];
  for (const [id, item] of document.items.entries()) {
    if (item.revision === null) continue;
    const rev = f.current(document, id);
    if (!rev || rev.schema !== CANVAS_WIRE) continue;
    validateWire(rev.body);
    result.push(Object.freeze({ id, wire: rev.body }));
  }
  f.freeze(result);
  wireCache.set(document, result);
  return result;
}

export function systemDesigns(
  document: f.Document,
): readonly SystemDesignEntry[] {
  const known = designCache.get(document);
  if (known) return known;
  const result: SystemDesignEntry[] = [];
  for (const [id, item] of document.items.entries()) {
    if (item.revision === null) continue;
    const rev = f.current(document, id);
    if (!rev || rev.schema !== CANVAS_DESIGN) continue;
    validateDesign(rev.body);
    result.push(Object.freeze({ id, design: rev.body }));
  }
  f.freeze(result);
  designCache.set(document, result);
  return result;
}

export function validateSystemBlockDocument(document: f.Document) {
  const blocks = systemBlocks(document);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  f.assert(
    blocks.length <= MAX_BLOCKS && blockMap.size === blocks.length,
    `The canvas supports up to ${MAX_BLOCKS} unique system blocks`,
  );
  for (const entry of blocks) {
    f.assert(
      !entry.view.alternative &&
        entry.view.reference.document === document.document &&
        entry.view.reference.selection.kind === "follow" &&
        sameJson(entry.view.reference.selector, f.wholeSelector) &&
        Number.isFinite(entry.view.x) &&
        Number.isFinite(entry.view.y),
      "Invalid system block view",
    );
  }
  const wires = systemWires(document);
  f.assert(
    wires.length <= MAX_WIRES,
    `The canvas supports up to ${MAX_WIRES} system wires`,
  );
  for (const { wire } of wires) {
    const from = blockMap.get(wire.fromBlock);
    const to = blockMap.get(wire.toBlock);
    f.assert(from && to, "Wire endpoints must reference live system blocks");
    f.assert(
      from.block.ports.some(
        (p) => p.id === wire.fromPort && p.direction === "out",
      ),
      "Wire source must be an output port",
    );
    f.assert(
      to.block.ports.some((p) => p.id === wire.toPort && p.direction === "in"),
      "Wire destination must be an input port",
    );
  }
  const designs = systemDesigns(document);
  f.assert(
    designs.length <= MAX_DESIGNS,
    `The canvas supports up to ${MAX_DESIGNS} saved designs`,
  );
}

const uid = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

export function createSystemBlock(
  session: RegionSession,
  input: Omit<SystemBlock, "document">,
  at: Point = { x: 120, y: 120 },
  expected = session.document,
): string {
  const body: SystemBlock = { document: expected.document, ...input };
  validateBlock(body as unknown as f.Json);
  const id = uid("block");
  session.applyCommands(
    [
      {
        kind: "create",
        item: id,
        label: body.name.slice(0, 80),
        revision: {
          item: id,
          id: uid("brev"),
          schema: CANVAS_BLOCK,
          required: true,
          body: body as unknown as f.Json,
        },
      },
      {
        kind: "view",
        view: {
          id: id + ":view",
          reference: f.reference(expected.document, id),
          renderer: CANVAS_BLOCK_RENDERER,
          x: at.x,
          y: at.y,
          alternative: null,
        },
      },
    ],
    expected,
  );
  return id;
}

export function editSystemBlock(
  session: RegionSession,
  entry: SystemBlockEntry,
  patch: { block?: Partial<Omit<SystemBlock, "document">>; at?: Point },
  expected = session.document,
) {
  f.assert(
    expected.views.get(entry.view.id) === entry.view &&
      f.current(expected, entry.id)?.body === entry.block,
    "System block changed; retry the edit",
  );
  const commands: f.Command[] = [];
  if (patch.block) {
    const next: SystemBlock = { ...entry.block, ...patch.block };
    validateBlock(next as unknown as f.Json);
    commands.push({
      kind: "revise",
      item: entry.id,
      revision: {
        item: entry.id,
        id: uid("brev"),
        schema: CANVAS_BLOCK,
        required: true,
        body: next as unknown as f.Json,
      },
    });
  }
  if (patch.at) {
    commands.push({
      kind: "view",
      view: { ...entry.view, x: patch.at.x, y: patch.at.y },
    });
  }
  if (commands.length) session.applyCommands(commands, expected);
}

export function addBlockVariant(
  session: RegionSession,
  entry: SystemBlockEntry,
  variant: BlockVariant,
  activate = true,
  expected = session.document,
) {
  const variants = [...entry.block.variants, variant];
  editSystemBlock(
    session,
    entry,
    {
      block: {
        variants,
        ...(activate ? { activeVariant: variant.id } : {}),
      },
    },
    expected,
  );
}

export function removeBlockPort(
  session: RegionSession,
  entry: SystemBlockEntry,
  portId: string,
  expected = session.document,
) {
  f.assert(
    expected.views.get(entry.view.id) === entry.view &&
      f.current(expected, entry.id)?.body === entry.block,
    "System block changed; retry the edit",
  );
  const nextPorts = entry.block.ports.filter((p) => p.id !== portId);
  if (nextPorts.length === entry.block.ports.length) return;
  const incidentWires = systemWires(expected).filter(
    ({ wire }) =>
      (wire.fromBlock === entry.id && wire.fromPort === portId) ||
      (wire.toBlock === entry.id && wire.toPort === portId),
  );
  const next: SystemBlock = { ...entry.block, ports: nextPorts };
  validateBlock(next as unknown as f.Json);
  session.applyCommands(
    [
      ...incidentWires.map((w): f.Command => ({ kind: "delete", item: w.id })),
      {
        kind: "revise",
        item: entry.id,
        revision: {
          item: entry.id,
          id: uid("brev"),
          schema: CANVAS_BLOCK,
          required: true,
          body: next as unknown as f.Json,
        },
      },
    ],
    expected,
  );
}

export function deleteSystemBlocks(
  session: RegionSession,
  ids: readonly string[],
  expected = session.document,
) {
  const remove = new Set(ids);
  const targets = systemBlocks(expected).filter((b) => remove.has(b.id));
  if (!targets.length) return;
  const incidentWires = systemWires(expected).filter(
    ({ wire }) => remove.has(wire.fromBlock) || remove.has(wire.toBlock),
  );
  session.applyCommands(
    [
      ...incidentWires.map((w): f.Command => ({ kind: "delete", item: w.id })),
      ...targets.flatMap((entry): f.Command[] => [
        { kind: "removeView", id: entry.view.id },
        { kind: "delete", item: entry.id },
      ]),
    ],
    expected,
  );
}

export function createSystemWire(
  session: RegionSession,
  input: Omit<SystemWire, "document">,
  expected = session.document,
): string {
  const body: SystemWire = { document: expected.document, ...input };
  validateWire(body as unknown as f.Json);
  const id = uid("wire");
  session.applyCommands(
    [
      {
        kind: "create",
        item: id,
        label: body.label ?? `${body.fromPort}->${body.toPort}`,
        revision: {
          item: id,
          id: uid("wrev"),
          schema: CANVAS_WIRE,
          required: true,
          body: body as unknown as f.Json,
        },
      },
    ],
    expected,
  );
  return id;
}

export function deleteSystemWires(
  session: RegionSession,
  ids: readonly string[],
  expected = session.document,
) {
  const remove = new Set(ids);
  const targets = systemWires(expected).filter((w) => remove.has(w.id));
  if (!targets.length) return;
  session.applyCommands(
    targets.map((w): f.Command => ({ kind: "delete", item: w.id })),
    expected,
  );
}

export function saveSystemDesign(
  session: RegionSession,
  input: {
    id?: string;
    name: string;
    selections?: Record<string, string>;
    note?: string;
  },
  expected = session.document,
): string {
  const selections: Record<string, string> =
    input.selections ??
    Object.fromEntries(
      systemBlocks(expected).map((b) => [b.id, b.block.activeVariant]),
    );
  const body: SystemDesign = {
    document: expected.document,
    name: input.name,
    selections,
    ...(input.note ? { note: input.note } : {}),
  };
  validateDesign(body as unknown as f.Json);
  const existing = input.id
    ? systemDesigns(expected).find((d) => d.id === input.id)
    : undefined;
  const id = existing ? existing.id : uid("design");
  const revision: f.Revision = {
    item: id,
    id: uid("dsrev"),
    schema: CANVAS_DESIGN,
    required: true,
    body: body as unknown as f.Json,
  };
  session.applyCommands(
    [
      existing
        ? { kind: "revise", item: id, revision }
        : { kind: "create", item: id, label: body.name.slice(0, 80), revision },
    ],
    expected,
  );
  return id;
}

export function applySystemDesign(
  session: RegionSession,
  design: SystemDesignEntry,
  expected = session.document,
) {
  const commands: f.Command[] = [];
  for (const entry of systemBlocks(expected)) {
    const wanted = design.design.selections[entry.id];
    if (
      wanted &&
      wanted !== entry.block.activeVariant &&
      entry.block.variants.some((v) => v.id === wanted)
    ) {
      const next: SystemBlock = { ...entry.block, activeVariant: wanted };
      commands.push({
        kind: "revise",
        item: entry.id,
        revision: {
          item: entry.id,
          id: uid("brev"),
          schema: CANVAS_BLOCK,
          required: true,
          body: next as unknown as f.Json,
        },
      });
    }
  }
  if (commands.length) session.applyCommands(commands, expected);
}

export function deleteSystemDesigns(
  session: RegionSession,
  ids: readonly string[],
  expected = session.document,
) {
  const remove = new Set(ids);
  const targets = systemDesigns(expected).filter((d) => remove.has(d.id));
  if (!targets.length) return;
  session.applyCommands(
    targets.map((d): f.Command => ({ kind: "delete", item: d.id })),
    expected,
  );
}

/** Parse a port's declared unit (e.g. "W", "kg", "°C") into a reference Quantity for dimensional checking. */
function unitQuantity(unit: string): Quantity | undefined {
  const trimmed = unit.trim();
  if (!trimmed || trimmed === "1") return undefined;
  try {
    const solved = calculate([
      {
        ...mathSource({ id: "u", text: `_u = 1 ${trimmed}`, mathVersion: 3 }),
        x: 0,
        y: 0,
      },
    ]);
    return solved.values.get("_u");
  } catch {
    return undefined;
  }
}

/** Topologically evaluate all blocks, wired port flows, worksheet/corner bindings, dimensional checks, and pass/fail gates. */
export function evaluateBlockSystem(
  document: f.Document,
  variantOverrides?: Readonly<Record<string, string>>,
  options?: { page?: Page; contextId?: string },
): BlockSystemEvaluation {
  const blocks = systemBlocks(document);
  const wires = systemWires(document);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));

  const page = options?.page;
  const contextId = page ? (options.contextId ?? page.active) : undefined;
  const contextName =
    page && contextId
      ? page.contexts.find((c) => c.id === contextId)?.label
      : undefined;
  const ambientValues = new Map<string, Quantity>();
  let worksheetProjection: ReturnType<typeof project> | undefined;
  if (page && (page.regions.length > 0 || (page.models?.length ?? 0) > 0)) {
    try {
      worksheetProjection = project(page, contextId);
      for (const [name, qty] of worksheetProjection.solved.values.entries()) {
        ambientValues.set(name, qty);
      }
    } catch {
      // Malformed worksheet state must not break block evaluation.
    }
  }

  // Topological order (Kahn's algorithm; cycles fall back to remaining blocks gracefully)
  const inDegree = new Map<string, number>(blocks.map((b) => [b.id, 0]));
  const outgoing = new Map<string, SystemWireEntry[]>();
  for (const w of wires) {
    inDegree.set(w.wire.toBlock, (inDegree.get(w.wire.toBlock) ?? 0) + 1);
    const list = outgoing.get(w.wire.fromBlock) ?? [];
    list.push(w);
    outgoing.set(w.wire.fromBlock, list);
  }
  const queue = blocks
    .filter((b) => (inDegree.get(b.id) ?? 0) === 0)
    .map((b) => b.id);
  const order: string[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
    for (const w of outgoing.get(id) ?? []) {
      const next = (inDegree.get(w.wire.toBlock) ?? 1) - 1;
      inDegree.set(w.wire.toBlock, next);
      if (next <= 0) queue.push(w.wire.toBlock);
    }
  }
  for (const b of blocks) if (!seen.has(b.id)) order.push(b.id);

  const incomingWires = new Map<string, SystemWireEntry[]>();
  for (const w of wires) {
    const list = incomingWires.get(w.wire.toBlock) ?? [];
    list.push(w);
    incomingWires.set(w.wire.toBlock, list);
  }

  const blockOutputs = new Map<string, Map<string, Quantity>>();
  const evaluatedBlocks = new Map<string, EvaluatedBlock>();
  const evaluatedWires = new Map<string, EvaluatedWire>();
  const allGates: EvaluatedGate[] = [];

  for (const id of order) {
    const entry = blockMap.get(id)!;
    const chosenVariantId = variantOverrides?.[id] ?? entry.block.activeVariant;
    const activeVariant =
      entry.block.variants.find((v) => v.id === chosenVariantId) ??
      entry.block.variants[0];

    const injectedLines: string[] = [];
    const blockErrors: string[] = [];
    const wiredNames = new Set<string>();

    for (const w of incomingWires.get(id) ?? []) {
      const srcPortVal = blockOutputs
        .get(w.wire.fromBlock)
        ?.get(w.wire.fromPort);
      const dstPort = entry.block.ports.find((p) => p.id === w.wire.toPort);
      if (!srcPortVal || !dstPort) {
        evaluatedWires.set(w.id, {
          id: w.id,
          wire: w.wire,
          status: "unresolved",
          formatted: "—",
          detail: "Source output unresolved",
        });
        continue;
      }
      const expectedUnit = unitQuantity(dstPort.unit);
      if (expectedUnit && !same(srcPortVal.dimension, expectedUnit.dimension)) {
        const msg = `Unit mismatch on ${dstPort.name}: got ${display(srcPortVal)}, expected ${dstPort.unit}`;
        blockErrors.push(msg);
        evaluatedWires.set(w.id, {
          id: w.id,
          wire: w.wire,
          status: "unit-mismatch",
          value: srcPortVal,
          formatted: display(srcPortVal),
          detail: msg,
        });
        continue;
      }
      evaluatedWires.set(w.id, {
        id: w.id,
        wire: w.wire,
        status: "ok",
        value: srcPortVal,
        formatted: display(srcPortVal),
      });
      wiredNames.add(dstPort.name);
      injectedLines.push(`${dstPort.name} = ${display(srcPortVal)}`);
    }

    // Bind ambient worksheet & operating-corner symbols not locally defined or wired.
    const localNames = new Set<string>();
    const referencedNames = new Set<string>(
      entry.block.ports.map((p) => p.name),
    );
    for (const line of activeVariant.lines) {
      const assign = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/);
      if (assign) localNames.add(assign[1]);
      for (const m of line.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
        referencedNames.add(m[1]);
      }
    }
    const ambientLines: string[] = [];
    const boundSymbols: string[] = [];
    if (ambientValues.size > 0) {
      for (const sym of referencedNames) {
        if (wiredNames.has(sym) || localNames.has(sym)) continue;
        const qty = ambientValues.get(sym);
        if (qty) {
          ambientLines.push(`${sym} = ${display(qty)}`);
          boundSymbols.push(sym);
        }
      }
    }
    // Level-2 linked region/model fidelity: if linkedRegionId points to a worksheet equation,
    // make sure its symbol is available when not overridden locally.
    if (activeVariant.linkedRegionId && worksheetProjection) {
      const linkedStmt = worksheetProjection.statements.get(
        activeVariant.linkedRegionId,
      );
      if (
        linkedStmt &&
        !wiredNames.has(linkedStmt.name) &&
        !localNames.has(linkedStmt.name) &&
        !boundSymbols.includes(linkedStmt.name)
      ) {
        const qty = worksheetProjection.solved.values.get(linkedStmt.name);
        if (qty) {
          ambientLines.push(`${linkedStmt.name} = ${display(qty)}`);
          boundSymbols.push(linkedStmt.name);
        }
      }
    }

    const lines = [...ambientLines, ...injectedLines, ...activeVariant.lines];
    const sources = lines.map((text, index) => ({
      ...mathSource({ id: `${id}#${index}`, text, mathVersion: 3 }),
      x: 0,
      y: index,
    }));
    const solved = sources.length ? calculate(sources) : undefined;

    const outValues = new Map<string, Quantity>();
    const evaluatedPorts: EvaluatedPort[] = entry.block.ports.map((port) => {
      const val = solved?.values.get(port.name);
      if (val && port.direction === "out") outValues.set(port.id, val);
      return {
        port,
        ...(val ? { value: val } : {}),
        formatted: val ? display(val) : "—",
      };
    });
    blockOutputs.set(id, outValues);

    const blockGates: EvaluatedGate[] = [];
    if (solved) {
      for (const [stmtId, err] of solved.errors.entries()) {
        if (!stmtId.startsWith(`${id}#`)) continue;
        blockErrors.push(err);
      }
      for (const [stmtId, stmt] of solved.statements.entries()) {
        if (stmt.relation === "=" || solved.errors.has(stmtId)) continue;
        const val = solved.values.get(stmt.name);
        if (!val) continue;
        try {
          const limit = evaluate(
            stmt.expression,
            (name) => {
              const found = solved.values.get(name);
              if (!found) throw Error(`Unknown symbol ${name}`);
              return found;
            },
            3,
          );
          if (same(val.dimension, limit.dimension)) {
            const gate: EvaluatedGate = {
              blockId: id,
              blockName: entry.block.name,
              raw: stmt.raw,
              pass: passes(stmt.relation, val.value, limit.value),
            };
            blockGates.push(gate);
            allGates.push(gate);
          }
        } catch {
          // Unresolved gate skipped
        }
      }
    }

    evaluatedBlocks.set(id, {
      id,
      name: entry.block.name,
      activeVariant,
      ports: evaluatedPorts,
      gates: blockGates,
      errors: blockErrors,
      boundSymbols,
      ...(activeVariant.linkedRegionId
        ? { linkedRegionId: activeVariant.linkedRegionId }
        : {}),
    });
  }

  // Ensure any wire whose destination wasn't reached still appears
  const wireList = wires.map(
    (w) =>
      evaluatedWires.get(w.id) ?? {
        id: w.id,
        wire: w.wire,
        status: "unresolved" as const,
        formatted: "—",
      },
  );

  return {
    blocks: evaluatedBlocks,
    wires: wireList,
    gates: allGates,
    passingGates: allGates.filter((g) => g.pass).length,
    totalGates: allGates.length,
    ...(contextId ? { contextId } : {}),
    ...(contextName ? { contextName } : {}),
  };
}

/** Evaluate all saved Designs side-by-side against the baseline Design with system rollups, operating-corner summaries, % deltas, and PASS/FAIL gates. */
export function evaluateDesignMatrix(
  document: f.Document,
  page?: Page,
): DesignMatrix {
  const blocks = systemBlocks(document);
  const saved = systemDesigns(document);
  const activeSelections = Object.fromEntries(
    blocks.map((b) => [b.id, b.block.activeVariant]),
  );
  const specs = saved.length
    ? saved.map((d) => ({
        id: d.id,
        name: d.design.name,
        selections: d.design.selections,
      }))
    : [{ id: "active", name: "Active", selections: activeSelections }];

  const evals = specs.map((spec) =>
    evaluateBlockSystem(document, spec.selections, page ? { page } : undefined),
  );
  const hasMultipleCorners = !!page && page.contexts.length > 1;
  const columns = specs.map((spec, index) => {
    const corners: DesignMatrixCornerSummary[] | undefined = hasMultipleCorners
      ? page!.contexts.map((ctx) => {
          const cornerEval =
            ctx.id === page!.active
              ? evals[index]
              : evaluateBlockSystem(document, spec.selections, {
                  page,
                  contextId: ctx.id,
                });
          return {
            id: ctx.id,
            name: ctx.label,
            passingGates: cornerEval.passingGates,
            totalGates: cornerEval.totalGates,
          };
        })
      : undefined;
    return {
      id: spec.id,
      name: spec.name,
      isBaseline: index === 0,
      passingGates: evals[index].passingGates,
      totalGates: evals[index].totalGates,
      selections: spec.selections,
      ...(corners ? { corners } : {}),
    };
  });

  // Automatic System Rollups: sum matching output ports across >= 2 blocks with compatible dimensions
  const outPortsByName = new Map<
    string,
    { blockId: string; portId: string }[]
  >();
  for (const b of blocks) {
    for (const p of b.block.ports) {
      if (p.direction === "out") {
        const list = outPortsByName.get(p.name) ?? [];
        list.push({ blockId: b.id, portId: p.id });
        outPortsByName.set(p.name, list);
      }
    }
  }

  const rollupRows: DesignMatrixRow[] = [];
  for (const [portName, members] of outPortsByName.entries()) {
    const distinctBlocks = new Set(members.map((m) => m.blockId));
    if (distinctBlocks.size < 2) continue;

    // Sum per design column if at least one column resolves >= 2 compatible quantities
    const colSums: (Quantity | undefined)[] = evals.map((ev) => {
      let sum = 0;
      let refQty: Quantity | undefined;
      let count = 0;
      for (const m of members) {
        const qty = ev.blocks
          .get(m.blockId)
          ?.ports.find((p) => p.port.id === m.portId)?.value;
        if (!qty) continue;
        if (!refQty) {
          refQty = qty;
          sum = qty.value;
          count = 1;
        } else if (same(refQty.dimension, qty.dimension)) {
          sum += qty.value;
          count++;
        } else {
          // Incompatible dimensions across blocks -> cannot sum
          return undefined;
        }
      }
      if (!refQty || count < 2) return undefined;
      return { value: sum, dimension: refQty.dimension };
    });
    if (!colSums.some(Boolean)) continue;

    const baselineVal = colSums[0]?.value;
    const cells: DesignMatrixCell[] = colSums.map((qty, index) => {
      const num = qty?.value;
      const deltaPct =
        index > 0 &&
        num !== undefined &&
        baselineVal !== undefined &&
        Math.abs(baselineVal) > 1e-12
          ? Math.round(((num - baselineVal) / Math.abs(baselineVal)) * 1000) /
            10
          : undefined;
      return {
        formatted: qty ? display(qty) : "—",
        ...(num !== undefined ? { numeric: num } : {}),
        ...(deltaPct !== undefined ? { deltaPct } : {}),
      };
    });
    rollupRows.push({
      key: `rollup:${portName}`,
      label: `Total ${portName}`,
      kind: "rollup",
      cells,
    });
  }

  // Collect all output ports across blocks as KPI rows
  const kpiKeys: { blockId: string; portId: string; label: string }[] = [];
  for (const b of blocks) {
    for (const p of b.block.ports) {
      if (p.direction === "out") {
        kpiKeys.push({
          blockId: b.id,
          portId: p.id,
          label: `${b.block.name} · ${p.name}`,
        });
      }
    }
  }

  const kpiRows: DesignMatrixRow[] = kpiKeys.map(
    ({ blockId, portId, label }) => {
      const baselineVal = evals[0]?.blocks
        .get(blockId)
        ?.ports.find((p) => p.port.id === portId)?.value?.value;
      const cells: DesignMatrixCell[] = evals.map((ev, index) => {
        const port = ev.blocks
          .get(blockId)
          ?.ports.find((p) => p.port.id === portId);
        const num = port?.value?.value;
        const deltaPct =
          index > 0 &&
          num !== undefined &&
          baselineVal !== undefined &&
          Math.abs(baselineVal) > 1e-12
            ? Math.round(((num - baselineVal) / Math.abs(baselineVal)) * 1000) /
              10
            : undefined;
        return {
          formatted: port?.formatted ?? "—",
          ...(num !== undefined ? { numeric: num } : {}),
          ...(deltaPct !== undefined ? { deltaPct } : {}),
        };
      });
      return { key: `${blockId}:${portId}`, label, kind: "kpi", cells };
    },
  );

  const rows: DesignMatrixRow[] = [...rollupRows, ...kpiRows];

  // Collect all unique gates across all evaluated designs
  const gateKeys = new Map<
    string,
    { blockId: string; raw: string; label: string }
  >();
  for (const ev of evals) {
    for (const g of ev.gates) {
      const key = `${g.blockId}:${g.raw}`;
      if (!gateKeys.has(key))
        gateKeys.set(key, {
          blockId: g.blockId,
          raw: g.raw,
          label: `${g.blockName} · ${g.raw}`,
        });
    }
  }
  for (const [key, meta] of gateKeys.entries()) {
    const cells: DesignMatrixCell[] = evals.map((ev) => {
      const found = ev.gates.find(
        (g) => g.blockId === meta.blockId && g.raw === meta.raw,
      );
      return found
        ? { formatted: found.pass ? "PASS" : "FAIL", pass: found.pass }
        : { formatted: "—" };
    });
    rows.push({ key, label: meta.label, kind: "gate", cells });
  }

  return { columns, rows };
}
