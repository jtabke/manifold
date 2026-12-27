/** Pure foundation schema registry and record validators for canvas documents. */
import * as f from "@manifold/foundation";
import {
  drawingSchema,
  scaledDrawingSchema,
  curvedDrawingSchema,
} from "./drawing.ts";
import { canvasAssetSchema, referenceImageSchema } from "./referenceImages.ts";
import { derivationSchema } from "./derivations.ts";
import { objectMarkupSchema } from "./objectMarkup.ts";
import {
  systemBlockSchema,
  systemWireSchema,
  systemDesignSchema,
} from "./systemBlocks.ts";
import { sceneSchemas } from "./sceneRecords.ts";
import { samplingPlanSchema } from "./samplingPlanSchema.ts";
import { samplingHistorySchema } from "./samplingHistorySchema.ts";
import { canvasContentSchemas } from "./foundationModels.ts";
import {
  validateKeptCalculation,
  type KeptCalculation,
} from "./worksheetHistory.ts";
import { sameJson } from "./immutableJson.ts";

export const canvasResources: f.Resources = Object.freeze({
  read: () => ({
    status: "unavailable" as const,
    reason: "Canvas sources are retained inline by this compatibility adapter",
  }),
});

export const ownedSchemas = new Set([
  "canvas-page@1",
  "canvas-workspace@1",
  "canvas-workspace@2",
  "canvas-record@1",
  "canvas-record@2",
  "canvas-artifact@1",
  "canvas-artifact@2",
  "canvas-sampling-plan@1",
  "canvas-calculation@1",
]);
export const ownedRenderer = (renderer: string) =>
  ["canvas-region@1", "canvas-layout@1", "canvas-artifact-view@1"].includes(
    renderer,
  );
export const ownedItem = (doc: f.Document, item: string) => {
  const revision = f.current(doc, item);
  return !!revision && ownedSchemas.has(revision.schema);
};
export const META = "canvas";
export const groups = [
  "regions",
  "contexts",
  "plots",
  "models",
  "dataRelations",
  "calculations",
  "problems",
] as const;
export type Group = (typeof groups)[number];
export const kinds: Record<Group, string> = {
  regions: "region",
  contexts: "context",
  plots: "plot",
  models: "model",
  dataRelations: "relation",
  calculations: "calculation",
  problems: "problem",
};
export const itemId = (group: Group, id: string) => kinds[group] + ":" + id;
export const reference = (
  document: string,
  item: string,
  selector: f.Json = null,
): f.Reference => ({ document, item, selection: { kind: "follow" }, selector });

const checkedMetadata = new WeakSet<object>();
export function meta(body: f.Json): asserts body is Record<string, f.Json> {
  f.assert(f.object(body), "Invalid canvas metadata");
  if (checkedMetadata.has(body)) return;
  f.fields(body, [
    "document",
    "regions",
    "contexts",
    "plots",
    "models",
    "dataRelations",
    "active",
    "origin",
    "links",
    "extras",
    "artifacts",
    "calculations",
    "problems",
  ]);
  f.identity(body.document);
  f.assert(
    typeof body.active === "string" &&
      f.object(body.origin) &&
      Number.isFinite(body.origin.x) &&
      Number.isFinite(body.origin.y),
    "Invalid canvas metadata",
  );
  if (body.extras !== undefined) {
    f.assert(f.object(body.extras), "Invalid canvas extra fields");
    f.assert(
      Object.keys(body.extras).every(
        (key) =>
          ![...groups, "active", "origin", "layout", "links"].includes(
            key as Group,
          ),
      ),
      "Canvas extra fields shadow authored records",
    );
  }
  if (body.artifacts !== undefined)
    f.assert(
      Array.isArray(body.artifacts) &&
        body.artifacts.every((id) => typeof id === "string") &&
        new Set(body.artifacts).size === body.artifacts.length,
      "Invalid artifact collection",
    );
  for (const group of groups) {
    const ids = body[group];
    if (ids === undefined) {
      f.assert(
        group === "models" ||
          group === "dataRelations" ||
          group === "calculations" ||
          group === "problems",
        "Missing canvas collection",
      );
      continue;
    }
    f.assert(
      Array.isArray(ids) &&
        ids.every((id) => typeof id === "string") &&
        new Set(ids).size === ids.length,
      "Invalid canvas collection",
    );
  }
  if (f.deeplyFrozen(body)) checkedMetadata.add(body);
}
export function record(body: f.Json): asserts body is Record<string, f.Json> {
  f.assert(f.object(body), "Invalid canvas record");
  f.fields(body, ["document", "kind", "value"]);
  f.identity(body.document);
  f.assert(
    body.kind !== "calculation" &&
      Object.values(kinds).includes(body.kind as string) &&
      f.object(body.value) &&
      typeof body.value.id === "string",
    "Invalid canvas record",
  );
}
export function artifactRecord(
  body: f.Json,
): asserts body is Record<string, f.Json> {
  f.assert(f.object(body), "Invalid artifact record");
  f.fields(body, ["document", "value", "plans"]);
  f.identity(body.document);
  const value = body.value;
  f.assert(f.object(value), "Invalid artifact definition");
  f.assert(
    !["receipt", "at", "width", "height", "renderer", "views"].some((key) =>
      Object.hasOwn(value, key),
    ),
    "Artifact definitions cannot own output or presentation data",
  );
  f.assert(typeof value.id === "string", "Invalid artifact definition");
}
export function calculationRecord(
  body: f.Json,
): asserts body is Record<string, f.Json> {
  f.assert(f.object(body), "Invalid kept calculation record");
  f.fields(body, ["document", "kind", "value"]);
  f.identity(body.document);
  f.assert(body.kind === "calculation", "Invalid calculation record kind");
  validateKeptCalculation(body.value);
  f.assert(
    body.value.snapshot.origin.document === body.document,
    "Calculation belongs to another document",
  );
}
function workspaceReferences(body: f.Json): f.Reference[] {
  meta(body);
  return [
    ...groups.flatMap((group) =>
      ((body[group] ?? []) as string[]).map((id) =>
        reference(body.document as string, itemId(group, id)),
      ),
    ),
    ...(body.artifacts as string[]).map((id) =>
      reference(body.document as string, "artifact:" + id),
    ),
  ];
}
export const canvasSchemas = f.createSchemas([
  drawingSchema,
  scaledDrawingSchema,
  curvedDrawingSchema,
  canvasAssetSchema,
  referenceImageSchema,
  derivationSchema,
  objectMarkupSchema,
  systemBlockSchema,
  systemWireSchema,
  systemDesignSchema,
  ...sceneSchemas,
  samplingPlanSchema,
  samplingHistorySchema,
  ...canvasContentSchemas,
  {
    id: "canvas-workspace@1",
    validate(body) {
      meta(body);
      f.assert(
        Array.isArray(body.artifacts) && body.calculations === undefined,
        "Unsupported workspace collections",
      );
    },
    references: workspaceReferences,
    assets: () => [],
    project: (body) => ({ type: "canvas-workspace", value: body }),
  },
  {
    id: "canvas-workspace@2",
    validate(body) {
      meta(body);
      f.assert(
        Array.isArray(body.artifacts) && Array.isArray(body.calculations),
        "Missing workspace collections",
      );
    },
    references: workspaceReferences,
    assets: () => [],
    project: (body) => ({ type: "canvas-workspace", value: body }),
  },
  {
    id: "canvas-calculation@1",
    validate: calculationRecord,
    references(body) {
      calculationRecord(body);
      const v = body.value as unknown as KeptCalculation;
      return [
        reference(body.document as string, META),
        ...v.snapshot.sources.map((s) => s.reference),
      ];
    },
    assets: () => [],
    project: (body) => ({ type: "canvas-calculation", value: body }),
  },
  {
    id: "canvas-artifact@1",
    validate(body) {
      artifactRecord(body);
      f.assert(
        body.plans === undefined,
        "Legacy artifact cannot declare plans",
      );
    },
    references(body) {
      artifactRecord(body);
      return [reference(body.document as string, META)];
    },
    assets: () => [],
    project: (body) => ({ type: "canvas-artifact", value: body }),
  },
  {
    id: "canvas-artifact@2",
    validate(body) {
      artifactRecord(body);
      f.assert(f.object(body.plans), "Invalid sampling plan index");
      for (const [context, ref] of Object.entries(body.plans)) {
        f.identity(context);
        f.validateReference(ref);
        f.assert(
          ref.document === body.document &&
            ref.selection.kind === "follow" &&
            sameJson(ref.selector, f.wholeSelector),
          "Invalid sampling plan reference",
        );
      }
    },
    references(body) {
      f.assert(
        f.object(body) && f.object(body.plans),
        "Invalid sampling plan index",
      );
      return Object.values(body.plans) as f.Reference[];
    },
    assets: () => [],
    project: (body) => ({ type: "canvas-artifact", value: body }),
  },
  {
    id: "canvas-page@1",
    validate(body) {
      meta(body);
      f.assert(
        body.artifacts === undefined && body.calculations === undefined,
        "Legacy canvas metadata cannot declare artifact records",
      );
    },
    references(body) {
      meta(body);
      return groups.flatMap((group) =>
        ((body[group] ?? []) as string[]).map((id) =>
          reference(body.document as string, itemId(group, id)),
        ),
      );
    },
    assets: () => [],
    project(body) {
      return { type: "canvas-page", value: body };
    },
  },
  {
    id: "canvas-record@2",
    validate: record,
    references: () => [],
    assets: () => [],
    project(body) {
      record(body);
      return { type: "canvas-record", value: body.value! };
    },
  },
  {
    id: "canvas-record@1",
    validate: record,
    references: () => [],
    assets: () => [],
    project(body) {
      record(body);
      return { type: "canvas-record", value: body.value! };
    },
  },
]);
