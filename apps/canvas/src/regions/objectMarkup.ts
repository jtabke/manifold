/** Universal local-space attached markup (canvas-markup@1) for any canvas object. */
import * as f from "@manifold/foundation";
import type { RegionSession } from "./document.ts";
import {
  MAX_ATTACHED_STROKES,
  validateAttachedStroke,
  type AttachedStroke,
} from "./referenceImages.ts";

export const CANVAS_MARKUP = "canvas-markup@1";
export const MAX_MARKUP_TARGETS = 128;

export type ObjectMarkupBody = {
  document: string;
  targetId: string;
  strokes: AttachedStroke[];
};

export type ObjectMarkupEntry = Readonly<{
  id: string;
  revisionId: string;
  targetId: string;
  strokes: readonly AttachedStroke[];
}>;

const checked = new WeakSet<object>();
const projections = new WeakMap<
  f.Document,
  ReadonlyMap<string, ObjectMarkupEntry>
>();

export const markupItemId = (targetId: string) => `markup:${targetId}`;

export function validateObjectMarkup(
  raw: f.Json,
): asserts raw is f.Json & ObjectMarkupBody {
  f.assert(f.object(raw), "Invalid canvas markup");
  if (checked.has(raw)) return;
  f.fields(raw, ["document", "targetId", "strokes"]);
  f.identity(raw.document);
  f.assert(
    typeof raw.targetId === "string" &&
      raw.targetId.length >= 1 &&
      raw.targetId.length <= 160,
    "Invalid markup targetId",
  );
  f.assert(
    Array.isArray(raw.strokes) && raw.strokes.length <= MAX_ATTACHED_STROKES,
    `Up to ${MAX_ATTACHED_STROKES} attached strokes per object`,
  );
  for (const stroke of raw.strokes) validateAttachedStroke(stroke);
  if (f.deeplyFrozen(raw)) checked.add(raw);
}

export const objectMarkupSchema: f.Schema = {
  id: CANVAS_MARKUP,
  validate: validateObjectMarkup,
  references: () => [],
  assets: () => [],
  project(body) {
    validateObjectMarkup(body);
    return { type: CANVAS_MARKUP, value: body };
  },
};

export function objectMarkups(
  document: f.Document,
): ReadonlyMap<string, ObjectMarkupEntry> {
  const known = projections.get(document);
  if (known) return known;
  const map = new Map<string, ObjectMarkupEntry>();
  for (const [id, item] of document.items.entries()) {
    if (item.revision === null) continue;
    const rev = f.current(document, id);
    if (!rev || rev.schema !== CANVAS_MARKUP) continue;
    validateObjectMarkup(rev.body);
    map.set(
      rev.body.targetId,
      Object.freeze({
        id,
        revisionId: rev.id,
        targetId: rev.body.targetId,
        strokes: rev.body.strokes,
      }),
    );
  }
  projections.set(document, map);
  return map;
}

export function validateObjectMarkupDocument(document: f.Document) {
  const map = objectMarkups(document);
  f.assert(
    map.size <= MAX_MARKUP_TARGETS,
    `The canvas supports attached markup on up to ${MAX_MARKUP_TARGETS} objects`,
  );
  for (const entry of map.values()) {
    f.assert(
      entry.id === markupItemId(entry.targetId),
      "Invalid canvas markup item ID",
    );
  }
}

const uid = () => `mrev-${crypto.randomUUID()}`;

export function addObjectStroke(
  session: RegionSession,
  targetId: string,
  stroke: AttachedStroke,
  expected = session.document,
) {
  validateAttachedStroke(stroke as unknown as f.Json);
  const existing = objectMarkups(expected).get(targetId);
  const item = markupItemId(targetId);
  const nextStrokes = [...(existing?.strokes ?? []), stroke];
  const body: ObjectMarkupBody = {
    document: expected.document,
    targetId,
    strokes: nextStrokes,
  };
  validateObjectMarkup(body as unknown as f.Json);
  const revision: f.Revision = {
    item,
    id: uid(),
    schema: CANVAS_MARKUP,
    required: true,
    body: body as unknown as f.Json,
  };
  const cmd: f.Command = existing
    ? { kind: "revise", item, revision }
    : { kind: "create", item, label: `Markup on ${targetId}`, revision };
  session.applyCommands([cmd], expected);
}

export function clearObjectStrokes(
  session: RegionSession,
  targetId: string,
  expected = session.document,
) {
  const existing = objectMarkups(expected).get(targetId);
  if (!existing) return;
  session.applyCommands([{ kind: "delete", item: existing.id }], expected);
}
