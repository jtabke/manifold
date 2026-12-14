import type { Page } from "./document.ts";
import type { IndexedAnalysis } from "./indexedAnalysisSchema.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import type { IndexedModel } from "./indexedModel.ts";
import { compileIndexedModel } from "./indexedModelCompiler.ts";
import type { IndexedFilter } from "./indexedSelection.ts";

/** Worker-only dependencies, resolved from the same accepted worksheet as the
 * query. Agent requests and saved analyses can only supply region IDs. */
export type IndexedInputs = { lookup?: IndexedCsv; model?: IndexedModel };

export function indexedReferences(analysis: IndexedAnalysis) {
  return [
    ...(analysis.join ? [analysis.join.source] : []),
    ...(analysis.model ? [analysis.model.input, analysis.model.output] : []),
  ];
}

export function lookupSource(page: Page, analysis: IndexedAnalysis) {
  if (!analysis.join) return;
  const lookup = page.regions.find(
    (r) => r.id === analysis.join!.source,
  )?.indexedCsv;
  if (!lookup) throw Error("Choose an indexed lookup CSV on this canvas.");
  return lookup;
}

export function resolveIndexedInputs(
  page: Page,
  analysis: IndexedAnalysis,
): IndexedInputs {
  const lookup = lookupSource(page, analysis);
  return {
    ...(lookup && { lookup }),
    ...(analysis.model && { model: compileIndexedModel(page, analysis.model) }),
  };
}

export function scanInputs(
  page: Page,
  analysis: IndexedAnalysis,
  linked?: IndexedFilter,
) {
  const driver = linked?.analysis;
  return {
    ...((analysis.join || analysis.model) && {
      inputs: resolveIndexedInputs(page, analysis),
    }),
    ...((driver?.join || driver?.model) && {
      linkedInputs: resolveIndexedInputs(page, driver),
    }),
  };
}

/** Keep column identities visible even while an equation is incomplete. */
export function indexedColumnLabels(
  page: Page,
  source: IndexedCsv,
  analysis: IndexedAnalysis,
) {
  const lookup = lookupSource(page, analysis);
  return [
    ...analysis.columns.map((c) => source.headers[c]),
    ...(analysis.join?.columns.map((c) => lookup!.headers[c]) ?? []),
    ...(analysis.model
      ? [
          "Model · " +
            (page.regions
              .find((r) => r.id === analysis.model!.output)
              ?.text.split("=")[0]
              .trim() || "Prediction"),
        ]
      : []),
    ...(analysis.derive?.map((d) => d.name) ?? []),
  ];
}
