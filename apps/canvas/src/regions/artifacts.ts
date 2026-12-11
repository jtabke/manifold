/** Workspace archive decode/restore boundary plus re-exports of sampling and validation helpers. */
export { archive } from "./app/workspaceCodec.ts";
import { checkWorkspaceFileSize } from "./app/workspaceCodec.ts";
import {
  CanvasStorageBudget,
  CANVAS_NATIVE_LIMITS,
} from "./app/canvasStorageBudget.ts";
import {
  SharedMap,
  object,
  fields,
  decodeEnvelope,
  webHash,
  byteLength,
  type Document as FoundationDocument,
} from "@manifold/foundation";
import { validateOptimizationResponses } from "./modelOptimizationCommands.ts";
import {
  validArtifactReceipt,
  type ArtifactResult,
} from "./artifactRecords.ts";
import { canvasSchemas } from "./canvasSchemas.ts";
import {
  legacyCanvasLoaded,
  canvasSerial,
  canvasPage,
  canvasArtifacts,
  canvasObservedArtifacts,
  readCanvasDocument,
  canvasMethods,
  type CanvasRecovery,
  validateCanvasDocument,
} from "./app/canvasDocument.ts";
import { migrateSamplingResults } from "./samplingMigration.ts";
import { prepareSceneLoaded } from "./sceneRecords.ts";
import { validateSourceEvidence } from "./resultSnapshot.ts";
import type { Page } from "./document.ts";
import { validateWorkspaceData } from "./workspaceValidation.ts";
export { validateWorkspaceData } from "./workspaceValidation.ts";
import type { Artifact } from "./artifactSampling.ts";
export {
  STORAGE,
  names,
  artifactRangeLabel,
  makeArtifact,
  prepare,
  samplingKey,
  receiptMatchesJob,
  acceptData,
  acceptCapturedData,
  type Job,
  type Data,
  type ArtifactPresentation,
  type ArtifactFocus,
  type Artifact,
} from "./artifactSampling.ts";

function artifactResults(
  document: FoundationDocument,
  value: unknown,
): Artifact[] {
  if (
    !Array.isArray(value) ||
    value.length > 16 ||
    value.some(
      (r: unknown) =>
        !object(r) ||
        Object.keys(r).some((k) => !["artifact", "receipt"].includes(k)),
    )
  )
    throw Error("Unsupported artifact results");
  const records = canvasArtifacts(document),
    known = new Set(records.map((a) => a.id)),
    results = new Map<string, NonNullable<Artifact["receipt"]>>();
  for (const r of value) {
    if (!known.has(r.artifact) || results.has(r.artifact) || !r.receipt)
      throw Error("Invalid artifact result target");
    if (validArtifactReceipt(r.receipt) && r.receipt.snapshot === 2)
      validateSourceEvidence(document, r.receipt.sources!);
    results.set(r.artifact, r.receipt);
  }
  return records.map((a) => ({
    ...a,
    ...(results.has(a.id) ? { receipt: results.get(a.id) } : {}),
  }));
}

/** The file trust boundary verifies resources and migrates old results before creating a live owner. */
async function readWorkspace(
  text: string,
  admit: boolean,
  legacyScene?: string,
): Promise<{
  page: Page;
  artifacts: Artifact[];
  document: FoundationDocument;
  recovery: CanvasRecovery;
  sceneError?: string;
}> {
  checkWorkspaceFileSize(byteLength(text));
  const value: unknown = JSON.parse(text);
  let foundation: import("@manifold/foundation").Loaded,
    results: ArtifactResult[] = [];
  if (
    object(value) &&
    (value.version === 6 ||
      value.version === 7 ||
      value.version === 8 ||
      value.version === 9)
  ) {
    fields(
      value,
      value.version !== 6
        ? ["format", "version", "foundation"]
        : ["format", "version", "foundation", "results"],
    );
    if (value.format !== "manifold-region-artifacts")
      throw Error("Unsupported workspace archive.");
    foundation = await decodeEnvelope(
      value.foundation,
      canvasSchemas,
      canvasMethods,
      webHash,
      CANVAS_NATIVE_LIMITS,
    );
    validateCanvasDocument(foundation.document, value.version === 6);
    if (value.version === 6) {
      const validated = validateWorkspaceData(
        canvasPage(foundation.document),
        artifactResults(foundation.document, value.results),
      );
      results = validated.artifacts.flatMap((artifact) =>
        artifact.receipt
          ? [{ artifact: artifact.id, receipt: artifact.receipt }]
          : [],
      );
    }
  } else {
    const legacy = restore(text);
    results = legacy.artifacts.flatMap((artifact) =>
      artifact.receipt
        ? [{ artifact: artifact.id, receipt: artifact.receipt }]
        : [],
    );
    foundation = legacyCanvasLoaded(
      legacy.page,
      legacy.document,
      legacy.artifacts.map(({ receipt: _, ...artifact }) => artifact),
    );
  }
  foundation = await migrateSamplingResults(foundation, results);
  const preparedScene = prepareSceneLoaded(
    foundation,
    canvasSchemas,
    legacyScene,
  );
  foundation = preparedScene.loaded;
  validateCanvasDocument(foundation.document);
  validateOptimizationResponses(
    foundation.document,
    new Map(foundation.receipts.map((receipt) => [receipt.id, receipt])),
  );
  canvasSerial(foundation.document);
  if (admit)
    new CanvasStorageBudget().check(
      {
        ...foundation,
        receipts: SharedMap.from(
          foundation.receipts.map((receipt) => [receipt.id, receipt]),
        ),
      },
      canvasSchemas,
    );
  return {
    page: canvasPage(foundation.document),
    artifacts: canvasObservedArtifacts(foundation),
    document: foundation.document,
    recovery: { foundation },
    ...(preparedScene.sceneError
      ? { sceneError: preparedScene.sceneError }
      : {}),
  };
}

export const decodeWorkspace = (text: string, legacyScene?: string) =>
  readWorkspace(text, true, legacyScene);
/** Full data verification without creating a live application or bypassing its admission policy. */
export const inspectWorkspace = (text: string, legacyScene?: string) =>
  readWorkspace(text, false, legacyScene);

// Local recovery is data-only. Unknown schema versions are never executed.
export function restore(text: string): {
  page: Page;
  artifacts: Artifact[];
  document?: FoundationDocument;
} {
  checkWorkspaceFileSize(byteLength(text));
  let value = JSON.parse(text);
  let document: FoundationDocument | undefined;
  if (
    value?.format === "manifold-region-artifacts" &&
    (value.version === 2 ||
      value.version === 3 ||
      value.version === 4 ||
      value.version === 5)
  ) {
    if (
      !value.foundation ||
      Object.keys(value).some(
        (key) =>
          !(
            value.version === 2
              ? ["format", "version", "foundation", "artifacts"]
              : ["format", "version", "foundation", "results"]
          ).includes(key),
      )
    )
      throw Error("Unsupported workspace archive.");
    document = readCanvasDocument(value.foundation);
    if (value.version === 3 || value.version === 4 || value.version === 5) {
      value.artifacts = artifactResults(document, value.results);
    }
    value = {
      format: value.format,
      version: 1,
      page: canvasPage(document),
      artifacts: value.artifacts,
    };
  }
  if (value?.format !== "manifold-region-artifacts" || value.version !== 1)
    throw Error("Unsupported workspace archive.");
  return {
    ...validateWorkspaceData(value.page, value.artifacts),
    ...(document ? { document } : {}),
  };
}
