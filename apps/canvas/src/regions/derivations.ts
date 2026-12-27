/** First-class stale-aware derivation lineage (sources@pinned -> intent -> targets) on @manifold/foundation. */
import * as f from "@manifold/foundation";
import type { RegionSession } from "./document.ts";

export const CANVAS_DERIVATION = "canvas-derivation@1";
export const MAX_DERIVATIONS = 256;
export const MAX_DERIVATION_SOURCES = 32;
export const MAX_DERIVATION_TARGETS = 64;
export const MAX_DERIVATION_INTENT = 2000;
export const MAX_DERIVATION_SUMMARY = 500;

export type DerivationSource = {
  sourceId: string;
  itemId: string;
  pinnedRevision: string;
};

export type DerivationBody = {
  document: string;
  intent: string;
  summary?: string;
  sources: DerivationSource[];
  targets: string[];
};

export type DerivationEntry = Readonly<{
  id: string;
  revisionId: string;
  derivation: Readonly<DerivationBody>;
}>;

export type StaleSourceInfo = Readonly<{
  sourceId: string;
  itemId: string;
  pinnedRevision: string;
  currentRevision: string | null;
  reason: "revised" | "deleted";
}>;

const checked = new WeakSet<object>();
const projections = new WeakMap<f.Document, readonly DerivationEntry[]>();

export function validateDerivation(
  raw: f.Json,
): asserts raw is f.Json & DerivationBody {
  f.assert(f.object(raw), "Invalid canvas derivation");
  if (checked.has(raw)) return;
  f.fields(raw, ["document", "intent", "summary", "sources", "targets"]);
  f.identity(raw.document);
  f.assert(
    typeof raw.intent === "string" &&
      raw.intent.trim().length >= 1 &&
      raw.intent.length <= MAX_DERIVATION_INTENT,
    "Derivation intent must be 1–2000 characters",
  );
  if (raw.summary !== undefined)
    f.assert(
      typeof raw.summary === "string" &&
        raw.summary.length <= MAX_DERIVATION_SUMMARY,
      "Derivation summary must be <= 500 characters",
    );
  f.assert(
    Array.isArray(raw.sources) &&
      raw.sources.length >= 1 &&
      raw.sources.length <= MAX_DERIVATION_SOURCES,
    `Derivation requires 1–${MAX_DERIVATION_SOURCES} sources`,
  );
  for (const src of raw.sources) {
    f.assert(f.object(src), "Invalid derivation source");
    f.fields(src, ["sourceId", "itemId", "pinnedRevision"]);
    f.assert(
      typeof src.sourceId === "string" &&
        src.sourceId.length >= 1 &&
        src.sourceId.length <= 160,
      "Invalid derivation sourceId",
    );
    f.identity(src.itemId);
    f.identity(src.pinnedRevision);
  }
  f.assert(
    Array.isArray(raw.targets) &&
      raw.targets.length >= 1 &&
      raw.targets.length <= MAX_DERIVATION_TARGETS &&
      raw.targets.every(
        (id) => typeof id === "string" && id.length >= 1 && id.length <= 160,
      ),
    `Derivation requires 1–${MAX_DERIVATION_TARGETS} targets`,
  );
  if (f.deeplyFrozen(raw)) checked.add(raw);
}

export const derivationSchema: f.Schema = {
  id: CANVAS_DERIVATION,
  validate: validateDerivation,
  references(body) {
    validateDerivation(body);
    return body.sources.map((src) => ({
      document: body.document,
      item: src.itemId,
      selection: { kind: "pin" as const, revision: src.pinnedRevision },
      selector: f.wholeSelector,
    }));
  },
  assets: () => [],
  project(body) {
    validateDerivation(body);
    return { type: CANVAS_DERIVATION, value: body };
  },
};

export function derivations(document: f.Document): readonly DerivationEntry[] {
  const known = projections.get(document);
  if (known) return known;
  const result: DerivationEntry[] = [];
  for (const [id, item] of document.items.entries()) {
    if (item.revision === null) continue;
    const rev = f.current(document, id);
    if (!rev || rev.schema !== CANVAS_DERIVATION) continue;
    validateDerivation(rev.body);
    result.push(
      Object.freeze({
        id,
        revisionId: rev.id,
        derivation: rev.body,
      }),
    );
  }
  f.freeze(result);
  projections.set(document, result);
  return result;
}

export function validateDerivationDocument(document: f.Document) {
  const entries = derivations(document);
  f.assert(
    entries.length <= MAX_DERIVATIONS,
    `The canvas supports up to ${MAX_DERIVATIONS} derivations`,
  );
  for (const entry of entries) {
    f.assert(
      entry.derivation.document === document.document,
      "Derivation belongs to another document",
    );
  }
}

/** Resolve any canvas object ID (reference image, drawing, region, model, plot) to its foundation item key. */
export function resolveFoundationItemId(
  document: f.Document,
  id: string,
): string | undefined {
  const candidates = [
    id,
    `region:${id}`,
    `model:${id}`,
    `plot:${id}`,
    `artifact:${id}`,
    `relation:${id}`,
  ];
  for (const key of candidates) {
    const item = document.items.get(key);
    if (item && item.revision !== null && f.current(document, key)) return key;
  }
  return undefined;
}

export function staleSourcesForDerivation(
  document: f.Document,
  entry: DerivationEntry,
): readonly StaleSourceInfo[] {
  const stale: StaleSourceInfo[] = [];
  for (const src of entry.derivation.sources) {
    const item = document.items.get(src.itemId);
    const currentRev =
      !item || item.revision === null ? null : f.current(document, src.itemId);
    if (!currentRev) {
      stale.push({
        sourceId: src.sourceId,
        itemId: src.itemId,
        pinnedRevision: src.pinnedRevision,
        currentRevision: null,
        reason: "deleted",
      });
    } else if (currentRev.id !== src.pinnedRevision) {
      stale.push({
        sourceId: src.sourceId,
        itemId: src.itemId,
        pinnedRevision: src.pinnedRevision,
        currentRevision: currentRev.id,
        reason: "revised",
      });
    }
  }
  return Object.freeze(stale);
}

const uid = (prefix = "derivation") => `${prefix}-${crypto.randomUUID()}`;

function pinSources(
  document: f.Document,
  sourceIds: readonly string[],
): DerivationSource[] {
  const unique = [...new Set(sourceIds)];
  f.assert(
    unique.length >= 1 && unique.length <= MAX_DERIVATION_SOURCES,
    `Derivation requires 1–${MAX_DERIVATION_SOURCES} sources`,
  );
  return unique.map((sourceId) => {
    const itemId = resolveFoundationItemId(document, sourceId);
    f.assert(itemId, `Unknown derivation source "${sourceId}"`);
    const rev = f.current(document, itemId);
    f.assert(rev, `Missing revision for derivation source "${sourceId}"`);
    return { sourceId, itemId, pinnedRevision: rev.id };
  });
}

export function createDerivation(
  session: RegionSession,
  input: {
    sourceIds: readonly string[];
    targetIds: readonly string[];
    intent: string;
    summary?: string;
  },
  expected = session.document,
): string {
  const sources = pinSources(expected, input.sourceIds);
  const targets = [...new Set(input.targetIds)];
  const body: DerivationBody = {
    document: expected.document,
    intent: input.intent,
    ...(input.summary ? { summary: input.summary } : {}),
    sources,
    targets,
  };
  validateDerivation(body as unknown as f.Json);
  const id = uid("derivation");
  session.applyCommands(
    [
      {
        kind: "create",
        item: id,
        label: input.intent.slice(0, 80),
        revision: {
          item: id,
          id: uid("drev"),
          schema: CANVAS_DERIVATION,
          required: true,
          body: body as unknown as f.Json,
        },
      },
    ],
    expected,
  );
  return id;
}

export function refreshDerivation(
  session: RegionSession,
  entry: DerivationEntry,
  patch: {
    sourceIds?: readonly string[];
    targetIds?: readonly string[];
    intent?: string;
    summary?: string;
  } = {},
  expected = session.document,
): void {
  f.assert(
    f.current(expected, entry.id)?.id === entry.revisionId,
    "Derivation changed; retry the refresh",
  );
  const nextSourceIds =
    patch.sourceIds ?? entry.derivation.sources.map((s) => s.sourceId);
  const sources = pinSources(expected, nextSourceIds);
  const targets = [...new Set(patch.targetIds ?? entry.derivation.targets)];
  const nextSummary =
    patch.summary !== undefined ? patch.summary : entry.derivation.summary;
  const body: DerivationBody = {
    document: expected.document,
    intent: patch.intent ?? entry.derivation.intent,
    ...(nextSummary ? { summary: nextSummary } : {}),
    sources,
    targets,
  };
  validateDerivation(body as unknown as f.Json);
  session.applyCommands(
    [
      {
        kind: "revise",
        item: entry.id,
        revision: {
          item: entry.id,
          id: uid("drev"),
          schema: CANVAS_DERIVATION,
          required: true,
          body: body as unknown as f.Json,
        },
      },
    ],
    expected,
  );
}

export function deleteDerivations(
  session: RegionSession,
  ids: readonly string[],
  expected = session.document,
): void {
  const remove = new Set(ids);
  const targets = derivations(expected).filter((e) => remove.has(e.id));
  if (!targets.length) return;
  session.applyCommands(
    targets.map((entry): f.Command => ({ kind: "delete", item: entry.id })),
    expected,
  );
}
