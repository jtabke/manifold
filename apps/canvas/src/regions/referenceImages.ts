/** Portable markable reference images backed by content-addressed canvas-asset@1 + attached local-space ink. */
import * as f from "@manifold/foundation";
import { rendererViews } from "./rendererViews.ts";
import type { RegionSession, Point } from "./document.ts";
import { drawings } from "./drawing.ts";
import { drawingGeometry } from "./drawingGeometry.ts";
import { sameJson } from "./immutableJson.ts";

export const CANVAS_ASSET = "canvas-asset@1";
export const REFERENCE_IMAGE = "canvas-reference-image@1";
export const REFERENCE_IMAGE_RENDERER = "canvas-reference-image-view@1";
export const SKETCH_TRANSLATE_PROMPT =
  "Translate this sketch and markup into live Manifold equations, 2D geometry, or a model with units. Keep the original reference image and sketch intact, tag inferred inputs with provenance (datasheet, estimate, or bench-calibrated), and record the lineage with recordDerivation.";
export const MAX_REFERENCE_IMAGES = 32;
export const MAX_REFERENCE_IMAGE_DATA_CHARS = 2_500_000;
export const MAX_REFERENCE_IMAGE_NAME = 160;
export const MAX_REFERENCE_IMAGE_NOTE = 500;
export const MIN_REFERENCE_IMAGE_DIM = 80;
export const MAX_REFERENCE_IMAGE_DIM = 2400;
export const MAX_NATURAL_IMAGE_DIM = 8192;
export const MAX_ATTACHED_STROKES = 512;
export const MAX_ATTACHED_STROKE_POINTS = 2048;

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;
export type ReferenceImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

/** Immutable content-addressed binary asset stored once per unique payload (R02 deduplication). */
export type CanvasAsset = {
  mimeType: ReferenceImageMimeType;
  data: string;
  naturalWidth: number;
  naturalHeight: number;
};

/** Local-space stroke normalized to [0..1] of the reference image frame so markup moves & scales with the image. */
export type AttachedStroke = {
  id: string;
  color: string;
  width: number;
  points: { u: number; v: number }[];
  label?: string;
};

export const REFERENCE_IMAGE_LENSES = ["source", "overlay", "derived"] as const;
export type ReferenceImageLens = (typeof REFERENCE_IMAGE_LENSES)[number];

/** Mutable reference image presentation + attached local-space markup (references canvas-asset@1 by assetId). */
export type ReferenceImage = {
  document: string;
  assetId: string;
  name: string;
  mimeType: ReferenceImageMimeType;
  naturalWidth: number;
  naturalHeight: number;
  width: number;
  height: number;
  opacity?: number;
  locked?: boolean;
  note?: string;
  strokes?: AttachedStroke[];
  lens?: ReferenceImageLens;
};

export type CreateReferenceImageInput = {
  name: string;
  mimeType: ReferenceImageMimeType;
  data: string;
  naturalWidth: number;
  naturalHeight: number;
  width: number;
  height: number;
  opacity?: number;
  locked?: boolean;
  note?: string;
  strokes?: AttachedStroke[];
};

export type ReferenceImageEntry = {
  id: string;
  view: f.View;
  image: ReferenceImage;
};

const checkedAsset = new WeakSet<object>();
const checkedImage = new WeakSet<object>();
const projections = new WeakMap<f.Document, readonly ReferenceImageEntry[]>();
const entriesByView = new WeakMap<f.View, ReferenceImageEntry>();

const finite = (n: unknown, min: number, max: number) =>
  typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Deterministic 64-bit content hash for deduplicating binary assets across revisions. */
export function contentHashHex(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (
    (h2 >>> 0).toString(16).padStart(8, "0") +
    (h1 >>> 0).toString(16).padStart(8, "0")
  );
}

export function canvasAssetIdFor(asset: CanvasAsset): string {
  return `asset:${contentHashHex(`${asset.mimeType}:${asset.naturalWidth}x${asset.naturalHeight}:${asset.data}`)}`;
}

export function validateCanvasAsset(
  raw: f.Json,
): asserts raw is f.Json & CanvasAsset {
  f.assert(f.object(raw), "Invalid canvas asset");
  if (checkedAsset.has(raw)) return;
  f.fields(raw, ["mimeType", "data", "naturalWidth", "naturalHeight"]);
  f.assert(
    typeof raw.mimeType === "string" &&
      (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(raw.mimeType),
    "Reference image must be PNG, JPEG or WebP",
  );
  f.assert(
    typeof raw.data === "string" &&
      raw.data.length >= 4 &&
      raw.data.length <= MAX_REFERENCE_IMAGE_DATA_CHARS &&
      raw.data.length % 4 === 0 &&
      BASE64_PATTERN.test(raw.data),
    "Reference image data must be bounded base64",
  );
  f.assert(
    typeof raw.naturalWidth === "number" &&
      Number.isInteger(raw.naturalWidth) &&
      raw.naturalWidth >= 1 &&
      raw.naturalWidth <= MAX_NATURAL_IMAGE_DIM &&
      typeof raw.naturalHeight === "number" &&
      Number.isInteger(raw.naturalHeight) &&
      raw.naturalHeight >= 1 &&
      raw.naturalHeight <= MAX_NATURAL_IMAGE_DIM,
    "Invalid reference image natural dimensions",
  );
  if (f.deeplyFrozen(raw)) checkedAsset.add(raw);
}

export function validateAttachedStroke(
  raw: f.Json,
): asserts raw is f.Json & AttachedStroke {
  f.assert(f.object(raw), "Invalid attached stroke");
  f.fields(raw, ["id", "color", "width", "points", "label"]);
  f.assert(
    typeof raw.id === "string" && raw.id.length >= 1 && raw.id.length <= 120,
    "Invalid attached stroke ID",
  );
  f.assert(
    typeof raw.color === "string" && HEX_COLOR.test(raw.color),
    "Invalid attached stroke color",
  );
  f.assert(finite(raw.width, 0.5, 40), "Invalid attached stroke width");
  f.assert(
    Array.isArray(raw.points) &&
      raw.points.length >= 1 &&
      raw.points.length <= MAX_ATTACHED_STROKE_POINTS,
    "Invalid attached stroke points",
  );
  for (const pt of raw.points) {
    f.assert(f.object(pt), "Invalid attached stroke point");
    f.fields(pt, ["u", "v"]);
    f.assert(
      finite(pt.u, -0.5, 1.5) && finite(pt.v, -0.5, 1.5),
      "Attached stroke coordinates must be local normalized [u, v] in [-0.5, 1.5]",
    );
  }
  if (raw.label !== undefined)
    f.assert(
      typeof raw.label === "string" && raw.label.length <= 240,
      "Attached stroke label must be <= 240 characters",
    );
}

export function validateReferenceImage(
  raw: f.Json,
): asserts raw is f.Json & ReferenceImage {
  f.assert(f.object(raw), "Invalid reference image");
  if (checkedImage.has(raw)) return;
  f.fields(raw, [
    "document",
    "assetId",
    "name",
    "mimeType",
    "naturalWidth",
    "naturalHeight",
    "width",
    "height",
    "opacity",
    "locked",
    "note",
    "strokes",
    "lens",
  ]);
  f.identity(raw.document);
  f.assert(
    typeof raw.assetId === "string" &&
      raw.assetId.startsWith("asset:") &&
      raw.assetId.length <= 160,
    "Invalid reference image assetId",
  );
  f.assert(
    typeof raw.name === "string" &&
      raw.name.trim().length >= 1 &&
      raw.name.length <= MAX_REFERENCE_IMAGE_NAME,
    "Reference image name must be 1–160 characters",
  );
  f.assert(
    typeof raw.mimeType === "string" &&
      (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(raw.mimeType),
    "Reference image must be PNG, JPEG or WebP",
  );
  f.assert(
    typeof raw.naturalWidth === "number" &&
      Number.isInteger(raw.naturalWidth) &&
      raw.naturalWidth >= 1 &&
      raw.naturalWidth <= MAX_NATURAL_IMAGE_DIM &&
      typeof raw.naturalHeight === "number" &&
      Number.isInteger(raw.naturalHeight) &&
      raw.naturalHeight >= 1 &&
      raw.naturalHeight <= MAX_NATURAL_IMAGE_DIM,
    "Invalid reference image natural dimensions",
  );
  f.assert(
    finite(raw.width, MIN_REFERENCE_IMAGE_DIM, MAX_REFERENCE_IMAGE_DIM) &&
      finite(raw.height, MIN_REFERENCE_IMAGE_DIM, MAX_REFERENCE_IMAGE_DIM),
    "Reference image display size must be 80–2400 px",
  );
  if (raw.opacity !== undefined)
    f.assert(
      finite(raw.opacity, 0.1, 1),
      "Reference image opacity must be between 0.1 and 1",
    );
  if (raw.locked !== undefined)
    f.assert(
      typeof raw.locked === "boolean",
      "Reference image locked must be a boolean",
    );
  if (raw.note !== undefined)
    f.assert(
      typeof raw.note === "string" &&
        raw.note.length <= MAX_REFERENCE_IMAGE_NOTE,
      "Reference image note must be 500 characters or fewer",
    );
  if (raw.strokes !== undefined) {
    f.assert(
      Array.isArray(raw.strokes) && raw.strokes.length <= MAX_ATTACHED_STROKES,
      `Up to ${MAX_ATTACHED_STROKES} attached strokes per reference image`,
    );
    for (const stroke of raw.strokes) validateAttachedStroke(stroke);
  }
  if (raw.lens !== undefined)
    f.assert(
      typeof raw.lens === "string" &&
        (REFERENCE_IMAGE_LENSES as readonly string[]).includes(raw.lens),
      "Reference image lens must be source, overlay or derived",
    );
  if (f.deeplyFrozen(raw)) checkedImage.add(raw);
}

export const canvasAssetSchema: f.Schema = {
  id: CANVAS_ASSET,
  validate: validateCanvasAsset,
  references: () => [],
  assets: () => [],
  project(body) {
    validateCanvasAsset(body);
    return { type: CANVAS_ASSET, value: body };
  },
};

export const referenceImageSchema: f.Schema = {
  id: REFERENCE_IMAGE,
  validate: validateReferenceImage,
  references(body) {
    validateReferenceImage(body);
    return [f.reference(body.document, body.assetId)];
  },
  assets: () => [],
  project(body) {
    validateReferenceImage(body);
    return { type: REFERENCE_IMAGE, value: body };
  },
};

export function readCanvasAsset(
  document: f.Document,
  assetId: string,
): CanvasAsset | undefined {
  const rev = f.current(document, assetId);
  if (!rev || rev.schema !== CANVAS_ASSET) return undefined;
  validateCanvasAsset(rev.body);
  return rev.body;
}

export function canvasAssetCount(document: f.Document): number {
  let count = 0;
  for (const [id, item] of document.items.entries()) {
    if (item.revision === null) continue;
    if (f.current(document, id)?.schema === CANVAS_ASSET) count++;
  }
  return count;
}

export function referenceImages(
  document: f.Document,
): readonly ReferenceImageEntry[] {
  const known = projections.get(document);
  if (known) return known;
  const result: ReferenceImageEntry[] = [];
  for (const view of rendererViews(document, REFERENCE_IMAGE_RENDERER)) {
    const revision = f.current(document, view.reference.item);
    f.assert(
      revision?.schema === REFERENCE_IMAGE,
      "Missing reference image revision",
    );
    validateReferenceImage(revision.body);
    let entry = entriesByView.get(view);
    if (entry?.image !== revision.body) {
      entry = { id: view.reference.item, view, image: revision.body };
      entriesByView.set(view, entry);
    }
    result.push(entry);
  }
  f.freeze(result);
  projections.set(document, result);
  return result;
}

export function validateReferenceImageDocument(document: f.Document) {
  const entries = referenceImages(document);
  const ids = new Set(entries.map((entry) => entry.id));
  f.assert(
    entries.length <= MAX_REFERENCE_IMAGES && ids.size === entries.length,
    `The canvas supports up to ${MAX_REFERENCE_IMAGES} unique reference images`,
  );
  for (const entry of entries) {
    f.assert(
      !entry.view.alternative &&
        entry.view.reference.document === document.document &&
        entry.view.reference.selection.kind === "follow" &&
        sameJson(entry.view.reference.selector, f.wholeSelector) &&
        Number.isFinite(entry.view.x) &&
        Number.isFinite(entry.view.y),
      "Invalid reference image view",
    );
    f.assert(
      entry.image.document === document.document &&
        !!readCanvasAsset(document, entry.image.assetId),
      "Reference image points to a missing canvas asset",
    );
  }
}

const uid = (prefix = "image") => `${prefix}-${crypto.randomUUID()}`;

function imageRevision(item: string, image: ReferenceImage): f.Revision {
  return {
    item,
    id: uid("irev"),
    schema: REFERENCE_IMAGE,
    required: true,
    body: image as unknown as f.Json,
  };
}

export function createReferenceImage(
  session: RegionSession,
  input: CreateReferenceImageInput,
  at: Point = { x: 80, y: 80 },
  expected = session.document,
) {
  const asset: CanvasAsset = {
    mimeType: input.mimeType,
    data: input.data,
    naturalWidth: input.naturalWidth,
    naturalHeight: input.naturalHeight,
  };
  validateCanvasAsset(asset as unknown as f.Json);
  const assetId = canvasAssetIdFor(asset);

  const image: ReferenceImage = {
    document: expected.document,
    assetId,
    name: input.name,
    mimeType: input.mimeType,
    naturalWidth: input.naturalWidth,
    naturalHeight: input.naturalHeight,
    width: input.width,
    height: input.height,
    ...(input.opacity !== undefined ? { opacity: input.opacity } : {}),
    ...(input.locked !== undefined ? { locked: input.locked } : {}),
    ...(input.note !== undefined && input.note !== ""
      ? { note: input.note }
      : {}),
    ...(input.strokes !== undefined ? { strokes: input.strokes } : {}),
  };
  validateReferenceImage(image as unknown as f.Json);

  const commands: f.Command[] = [];
  if (!readCanvasAsset(expected, assetId)) {
    commands.push({
      kind: "create",
      item: assetId,
      label: assetId,
      revision: {
        item: assetId,
        id: uid("arev"),
        schema: CANVAS_ASSET,
        required: true,
        body: asset as unknown as f.Json,
      },
    });
  }
  const item = uid("image");
  commands.push(
    {
      kind: "create",
      item,
      label: image.name.slice(0, 80),
      revision: imageRevision(item, image),
    },
    {
      kind: "view",
      view: {
        id: item + ":view",
        reference: f.reference(expected.document, item),
        renderer: REFERENCE_IMAGE_RENDERER,
        x: at.x,
        y: at.y,
        alternative: null,
      },
    },
  );
  session.applyCommands(commands, expected);
  return item;
}

export function editReferenceImage(
  session: RegionSession,
  entry: ReferenceImageEntry,
  patch: {
    image?: Partial<Omit<ReferenceImage, "document" | "assetId">>;
    at?: Point;
  },
  expected = session.document,
) {
  f.assert(
    expected.views.get(entry.view.id) === entry.view &&
      f.current(expected, entry.id)?.body === entry.image,
    "Reference image changed; retry the edit",
  );
  const commands: f.Command[] = [];
  if (patch.image) {
    const next: ReferenceImage = { ...entry.image, ...patch.image };
    if (next.note === "") delete next.note;
    validateReferenceImage(next as unknown as f.Json);
    commands.push({
      kind: "revise",
      item: entry.id,
      revision: imageRevision(entry.id, next),
    });
  }
  if (patch.at) {
    f.assert(
      Number.isFinite(patch.at.x) && Number.isFinite(patch.at.y),
      "Invalid reference image position",
    );
    commands.push({
      kind: "view",
      view: { ...entry.view, x: patch.at.x, y: patch.at.y },
    });
  }
  if (commands.length) session.applyCommands(commands, expected);
}

export function addReferenceImageStroke(
  session: RegionSession,
  entry: ReferenceImageEntry,
  stroke: AttachedStroke,
  expected = session.document,
) {
  validateAttachedStroke(stroke as unknown as f.Json);
  const existing = entry.image.strokes ?? [];
  editReferenceImage(
    session,
    entry,
    { image: { strokes: [...existing, stroke] } },
    expected,
  );
}

export function clearReferenceImageStrokes(
  session: RegionSession,
  entry: ReferenceImageEntry,
  expected = session.document,
) {
  if (!entry.image.strokes?.length) return;
  editReferenceImage(session, entry, { image: { strokes: [] } }, expected);
}

export function deleteReferenceImages(
  session: RegionSession,
  ids: readonly string[],
  expected = session.document,
) {
  const remove = new Set(ids);
  const targets = referenceImages(expected).filter((entry) =>
    remove.has(entry.id),
  );
  if (!targets.length) return;
  session.applyCommands(
    targets.flatMap((entry): f.Command[] => [
      { kind: "removeView", id: entry.view.id },
      { kind: "delete", item: entry.id },
    ]),
    expected,
  );
}

export function referenceImageRect(entry: ReferenceImageEntry) {
  return {
    x: entry.view.x,
    y: entry.view.y,
    width: entry.image.width,
    height: entry.image.height,
  };
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  pad = 12,
) {
  return (
    a.x - pad <= b.x + b.width &&
    a.x + a.width + pad >= b.x &&
    a.y - pad <= b.y + b.height &&
    a.y + a.height + pad >= b.y
  );
}

/** Drawings whose world bounds intersect a reference image (e.g. human markup over a datasheet). */
export function overlappingDrawingIds(
  document: f.Document,
  entry: ReferenceImageEntry,
): string[] {
  const rect = referenceImageRect(entry);
  const geometry = drawingGeometry(drawings(document));
  const ids: string[] = [];
  for (const drawing of drawings(document)) {
    const bounds = geometry.bounds(drawing);
    if (rectsOverlap(rect, bounds)) ids.push(drawing.id);
  }
  return ids;
}

/** Reference images whose world bounds intersect a given world rectangle (e.g. a lassoed sketch). */
export function overlappingReferenceImageIds(
  document: f.Document,
  rect: { x: number; y: number; width: number; height: number },
): string[] {
  const ids: string[] = [];
  for (const entry of referenceImages(document)) {
    if (rectsOverlap(referenceImageRect(entry), rect)) ids.push(entry.id);
  }
  return ids;
}

export function referenceImageDataUrl(
  document: f.Document,
  image: ReferenceImage,
) {
  const asset = readCanvasAsset(document, image.assetId);
  if (!asset) return "";
  return `data:${asset.mimeType};base64,${asset.data}`;
}

export function isSupportedReferenceImageFile(file: File) {
  return (
    (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(file.type) ||
    /\.(png|jpe?g|webp)$/i.test(file.name)
  );
}

/** Browser helper: decode & bound a dropped/selected PNG, JPEG or WebP for portable canvas storage. */
export async function prepareReferenceImageFile(
  file: File,
): Promise<CreateReferenceImageInput> {
  if (!isSupportedReferenceImageFile(file))
    throw Error("Drop a PNG, JPEG or WebP image.");
  const bitmap = await createImageBitmap(file);
  try {
    const maxNatural = 1600;
    const scale = Math.min(
      1,
      maxNatural / bitmap.width,
      maxNatural / bitmap.height,
    );
    const naturalWidth = Math.max(1, Math.round(bitmap.width * scale));
    const naturalHeight = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = naturalWidth;
    canvas.height = naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Image import is unavailable in this browser.");
    ctx.drawImage(bitmap, 0, 0, naturalWidth, naturalHeight);

    const preferredMime: ReferenceImageMimeType =
      file.type === "image/png"
        ? "image/png"
        : file.type === "image/webp"
          ? "image/webp"
          : "image/jpeg";
    let mimeType: ReferenceImageMimeType = preferredMime;
    let dataUrl =
      mimeType === "image/png"
        ? canvas.toDataURL("image/png")
        : canvas.toDataURL(mimeType, 0.86);
    let data = dataUrl.split(",")[1] ?? "";

    if (data.length > MAX_REFERENCE_IMAGE_DATA_CHARS) {
      mimeType = "image/jpeg";
      dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      data = dataUrl.split(",")[1] ?? "";
    }
    if (!data || data.length > MAX_REFERENCE_IMAGE_DATA_CHARS)
      throw Error("Image is too large for the canvas; use a smaller image.");

    const initialWidth = Math.min(
      560,
      Math.max(240, Math.min(naturalWidth, 560)),
    );
    const initialHeight = Math.max(
      MIN_REFERENCE_IMAGE_DIM,
      Math.min(
        MAX_REFERENCE_IMAGE_DIM,
        Math.round((initialWidth * naturalHeight) / naturalWidth),
      ),
    );
    const cleanName =
      file.name
        .replace(/\.[^.]+$/, "")
        .trim()
        .slice(0, MAX_REFERENCE_IMAGE_NAME) || "Reference image";
    const prepared: CreateReferenceImageInput = {
      name: cleanName,
      mimeType,
      data,
      naturalWidth,
      naturalHeight,
      width: initialWidth,
      height: initialHeight,
      opacity: 1,
      locked: false,
      strokes: [],
    };
    validateCanvasAsset({
      mimeType,
      data,
      naturalWidth,
      naturalHeight,
    } as unknown as f.Json);
    return prepared;
  } finally {
    bitmap.close();
  }
}
