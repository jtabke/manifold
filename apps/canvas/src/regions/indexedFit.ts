import { freeze } from "@manifold/foundation";
import { quantityLiteral } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import {
  planIndexedAnalysis,
  type IndexedAnalysis,
} from "./indexedAnalysis.ts";
import { queryIndexedCsv } from "./indexedCsvStore.ts";
import { indexedColumnLabels, scanInputs } from "./indexedInputs.ts";
import { detailAnalysis, indexedLinks } from "./indexedLinks.ts";
import { fields, checkColumn, text } from "./queryColumns.ts";
import { ancestors, project } from "./worksheetProjection.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  indexedFitSchema,
  type FitParameter,
  type IndexedFitResult,
  type IndexedFitSpec,
} from "./indexedFitSchema.ts";
import { sameResponseUnits } from "./responsePlot.ts";
import { measurementUnit } from "./dataSources.ts";
export {
  indexedFitSchema,
  type FitParameter,
  type IndexedFitResult,
  type IndexedFitSpec,
  type FitPoint,
  type FitEstimate,
} from "./indexedFitSchema.ts";

export type IndexedFitPreview = {
  key: string;
  dataset: string;
  fit: IndexedFitSpec;
  result: IndexedFitResult;
};
const issued = new WeakSet<IndexedFitPreview>();

function modelRegion(page: Page, dataset: string) {
  const region = page.regions.find((r) => r.id === dataset);
  if (!region?.indexedCsv || !region.indexedAnalysis?.model)
    throw Error("Choose Apply model and save the CSV analysis before fitting.");
  return { source: region.indexedCsv, analysis: region.indexedAnalysis };
}

export function fitColumns(page: Page, dataset: string) {
  const { source, analysis } = modelRegion(page, dataset);
  return indexedColumnLabels(page, source, analysis).slice(
    0,
    analysis.columns.length + (analysis.join?.columns.length ?? 0),
  );
}

/** Vary only explicit assumptions. A measurement, binding or formula may
 * participate as a fixed input, but fitting must never replace its source. */
export function fitParameters(
  page: Page,
  analysis: IndexedAnalysis,
): FitParameter[] {
  const model = analysis.model;
  if (!model) return [];
  const p = project(page);
  const required = new Set(ancestors(p, model.output));
  return page.regions.flatMap(({ id, source, indexedBinding, external }) => {
    if (
      !required.has(id) ||
      id === model.input ||
      source ||
      indexedBinding ||
      external ||
      p.kinds[id] !== "quantity" ||
      p.errors.has(id) ||
      page.dataRelations?.some((r) => r.output === id)
    )
      return [];
    const s = p.statements.get(id);
    const q = s && p.solved.values.get(s.name);
    if (
      !s ||
      !q ||
      !quantityLiteral(s.expression) ||
      p.sources[s.name]?.length !== 1
    )
      return [];
    const unit = worksheetInputUnit(s, q);
    return [
      { id, name: s.name, value: unit.fromBase(q.value), unit: unit.label },
    ];
  });
}

function fitContext(page: Page, dataset: string) {
  const { source, analysis } = modelRegion(page, dataset);
  const { active, driver } = indexedLinks(page.regions, dataset);
  const inputs = scanInputs(page, analysis, active);
  const parameters = fitParameters(page, analysis);
  const key = JSON.stringify([
    dataset,
    page.active,
    source,
    analysis,
    driver,
    active,
    inputs,
    parameters,
  ]);
  return { source, analysis, active, inputs, parameters, key };
}

/** Content identity includes the selection driver's model and snapshot,
 * active assumptions and lookup, but excludes layout and camera movement. */
export function fitKey(page: Page, dataset: string) {
  return fitContext(page, dataset).key;
}
export async function previewIndexedFit(
  page: Page,
  dataset: string,
  fit: IndexedFitSpec,
  signal?: AbortSignal,
  query: typeof queryIndexedCsv = queryIndexedCsv,
): Promise<IndexedFitPreview> {
  signal?.throwIfAborted();
  fields(fit, indexedFitSchema.properties);
  const spec = structuredClone(fit);
  const { source, analysis, active, inputs, parameters, key } = fitContext(
    page,
    dataset,
  );
  const details = detailAnalysis(analysis);
  const plan = planIndexedAnalysis(source, details, inputs.inputs);
  checkColumn(
    spec.observed,
    analysis.columns.length + (analysis.join?.columns.length ?? 0),
  );
  const label = plan.units[spec.observed];
  if (spec.unit !== undefined && (label || !text(spec.unit)))
    throw Error("Supply an observed unit only for an unlabeled column.");
  if (
    !sameResponseUnits(
      measurementUnit(label || spec.unit?.trim() || ""),
      inputs.inputs?.model?.result,
    )
  )
    throw Error(
      "The observed column units must match the model output. Supply a unit for unlabeled observations.",
    );
  if (
    !Array.isArray(spec.parameters) ||
    !spec.parameters.length ||
    new Set(spec.parameters).size !== spec.parameters.length
  )
    throw Error("Choose one or more distinct worksheet parameters to fit.");
  const p = project(page);
  const selected = spec.parameters.map((id) => {
    const item = parameters.find((v) => v.id === id);
    if (!item)
      throw Error(
        "Choose assigned parameters of this model, excluding the swept input and live measurements.",
      );
    const quantity = p.solved.values.get(item.name)!;
    const { scale } = worksheetInputUnit(p.statements.get(id), quantity);
    return { ...item, quantity, scale };
  });
  const result = await query(
    source,
    details,
    {
      ...inputs,
      ...(active && { linked: active }),
      offset: 0,
      limit: 1,
      fit: { ...spec, parameters: selected },
    },
    signal,
  );
  signal?.throwIfAborted();
  if (
    !result.fit ||
    result.fit.parameters.length !== selected.length ||
    result.fit.parameters.some(
      (r, i) => r.id !== selected[i].id || !Number.isFinite(r.value),
    )
  )
    throw Error("The worker could not produce a complete fit.");
  const preview = freeze({ key, dataset, fit: spec, result: result.fit });
  issued.add(preview);
  return preview;
}

export function checkFitPreview(
  page: Page,
  dataset: string,
  preview?: IndexedFitPreview,
): asserts preview is IndexedFitPreview {
  if (
    !preview ||
    !issued.has(preview) ||
    preview.dataset !== dataset ||
    fitKey(page, dataset) !== preview.key
  )
    throw Error(
      "This fit is unavailable or stale. Preview the current model and selection again.",
    );
}
