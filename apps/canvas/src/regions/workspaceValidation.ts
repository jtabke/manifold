import { answerReferences, validateAnswer } from "./answerPage.ts";
import { isNumberFormat } from "../notebook/numberFormat.ts";
import { lookupSource } from "./indexedInputs.ts";
import { validateIndexedBindings } from "./indexedBindings.ts";
import { validateIndexedLinks } from "./indexedLinks.ts";
import { planIndexedAnalysis } from "./indexedAnalysis.ts";
import {
  validateIndexedCsv,
  validateIndexedCsvView,
  validateCsvOrigin,
} from "./indexedCsv.ts";
import { possibleCsvCell } from "./csvCapacity.ts";
import { validateLiveView } from "./liveView.ts";
import { validateEngineeringProblems } from "./engineeringProblems.ts";
import {
  validateSavedInvestigations,
  validateInvestigationIds,
} from "./savedInvestigations.ts";
import { validatePlotStudy } from "./investigations.ts";
import { validateCsvStudy } from "./csvStudy.ts";
/** Full application validation for Page + Artifact payloads during import/recovery. */
import { deeplyFrozen } from "@manifold/foundation";
import { validPlotView } from "./plotView.ts";
import { validPlotColors } from "./responsePlot.ts";
import { validArtifactReceipt } from "./artifactRecords.ts";
import { validateKeptCalculation } from "./worksheetHistory.ts";
import { isEquationDisplayMode, isEquationWidth } from "./equationDisplay.ts";
import { csvChart } from "./csvVisualization.ts";
import { readCsv } from "./dataSources.ts";
import { validateModels } from "./models.ts";
import { validateSizingClosures } from "./sizingClosure.ts";
import { validateConservationNetworks } from "./conservationPorts.ts";
import { validateExternalReference } from "./externalReference.ts";
import { isValidQuantitySpec } from "./quantityRoles.ts";
import { MAX_PAGE_REGIONS } from "./resultSnapshot.ts";
import type { Page, Plot, Point } from "./document.ts";
import type { Artifact, ArtifactPresentation } from "./artifactSampling.ts";

const validatedSources = new WeakMap<
  object,
  { headers: { length: number }; rows: { length: number } }
>();
const validatedStudies = new WeakSet<object>();
const validatedAnalyses = new WeakSet<object>();
const validatedCsvCharts = new WeakSet<object>();
const validatedCells = new WeakMap<object, object>();
const validatedCalculations = new WeakSet<object>();
const idSequencePattern = /^(?:region|plot|alternative|data-relation)-(\d+)$/;

function validateStoredCsv(data: Parameters<typeof readCsv>[0]) {
  const cached = Object.isFrozen(data) ? validatedSources.get(data) : undefined;
  if (cached) return cached;
  const parsed = readCsv(data),
    shape = {
      headers: { length: parsed.headers.length },
      rows: { length: parsed.rows.length },
    };
  if (data.origin !== undefined)
    validateCsvOrigin(data.origin, shape.headers.length);
  if (Object.isFrozen(data)) validatedSources.set(data, shape);
  return shape;
}

/** Full application validation during import/recovery, independent of file byte limits. */
export function validateWorkspaceData(
  page: unknown,
  artifacts: unknown,
  copy = true,
): { page: Page; artifacts: Artifact[] } {
  const incoming = {
    format: "manifold-region-artifacts",
    version: 1,
    page,
    artifacts,
  };
  const value = (copy ? structuredClone(incoming) : incoming) as {
    format: string;
    version: number;
    page: Page;
    artifacts: Artifact[];
  };
  const object = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === "object" && !Array.isArray(v);
  const point = (v: unknown): v is Point =>
    object(v) &&
    typeof v.x === "number" &&
    typeof v.y === "number" &&
    Number.isFinite(v.x + v.y) &&
    Math.abs(v.x) + Math.abs(v.y) < 1e12;
  const id = (v: unknown): v is string => {
    if (
      typeof v !== "string" ||
      !/^[a-z][a-z0-9-]{0,99}$/.test(v) ||
      v === "constructor"
    )
      return false;
    const match = idSequencePattern.exec(v);
    return !match || Number(match[1]) < 100_000_000;
  };
  const strings = (v: unknown): v is Record<string, string> =>
    object(v) &&
    Object.entries(v).every(
      ([k, t]) => id(k) && typeof t === "string" && t.length <= 5000,
    );
  const fail = (): never => {
    throw Error("Unsupported workspace archive.");
  };
  if (
    value?.format !== "manifold-region-artifacts" ||
    value.version !== 1 ||
    !object(value.page) ||
    !Array.isArray(value.artifacts) ||
    value.artifacts.length > 16
  )
    fail();
  const p = value.page;
  if (p.numberFormat !== undefined && !isNumberFormat(p.numberFormat)) fail();
  if (
    p.title !== undefined &&
    (typeof p.title !== "string" ||
      !p.title.trim() ||
      p.title.length > 160 ||
      /[\u0000-\u001f\u007f]/.test(p.title))
  )
    fail();
  if (
    p.calculations !== undefined &&
    !validatedCalculations.has(p.calculations)
  ) {
    if (!Array.isArray(p.calculations)) fail();
    p.calculations.forEach(validateKeptCalculation);
    if (new Set(p.calculations.map((c) => c.id)).size !== p.calculations.length)
      fail();
    if (deeplyFrozen(p.calculations)) validatedCalculations.add(p.calculations);
  }
  if (
    !Array.isArray(p.regions) ||
    p.regions.length > MAX_PAGE_REGIONS ||
    !p.regions.every(
      (r: unknown) =>
        object(r) &&
        id(r.id) &&
        typeof r.text === "string" &&
        r.text.length <= 5000 &&
        (r.mathVersion === undefined ||
          [2, 3].includes(r.mathVersion as number)) &&
        (r.label === undefined ||
          (typeof r.label === "string" && r.label.length <= 160)) &&
        (r.provisional === undefined || typeof r.provisional === "boolean") &&
        (r.requirement === undefined || typeof r.requirement === "boolean") &&
        (r.interfaceHidden === undefined ||
          typeof r.interfaceHidden === "boolean") &&
        (r.quantity === undefined || isValidQuantitySpec(r.quantity)) &&
        (r.equationDisplay === undefined ||
          isEquationDisplayMode(r.equationDisplay)) &&
        (r.numberFormat === undefined || isNumberFormat(r.numberFormat)) &&
        (r.equationWidth === undefined || isEquationWidth(r.equationWidth)) &&
        (r.displayUnit === undefined ||
          (typeof r.displayUnit === "string" && r.displayUnit.length <= 60)),
    ) ||
    new Set(p.regions.map((r: { id: string }) => r.id)).size !==
      p.regions.length ||
    !point(p.origin) ||
    !object(p.layout) ||
    !Object.entries(p.layout).every(([k, v]) => id(k) && point(v))
  )
    fail();
  if (
    !Array.isArray(p.contexts) ||
    !p.contexts.length ||
    !p.contexts.every(
      (c: unknown) =>
        object(c) &&
        id(c.id) &&
        typeof c.label === "string" &&
        c.label.length < 100 &&
        strings(c.base) &&
        strings(c.overrides),
    ) ||
    new Set(p.contexts.map((c: { id: string }) => c.id)).size !==
      p.contexts.length ||
    !p.contexts.some((c: { id: string }) => c.id === p.active) ||
    p.contexts[0].id !== "original"
  )
    fail();
  const ids = new Set(p.regions.map((r: { id: string }) => r.id));
  for (const r of p.regions) {
    if (
      (r.indexedView !== undefined || r.indexedAnalysis !== undefined) &&
      !r.indexedCsv
    )
      fail();
    if (r.indexedCsv !== undefined) {
      validateIndexedCsv(r.indexedCsv);
      if (
        r.data !== undefined ||
        r.liveView !== undefined ||
        r.external !== undefined ||
        r.source !== undefined ||
        r.mathVersion !== undefined ||
        r.text !== "Data · " + r.indexedCsv.name
      )
        fail();
      if (r.indexedView !== undefined)
        validateIndexedCsvView(r.indexedCsv, r.indexedView);
      if (
        r.indexedAnalysis !== undefined &&
        (!validatedAnalyses.has(r) ||
          r.indexedAnalysis.join ||
          r.indexedAnalysis.model)
      ) {
        const a = r.indexedAnalysis;
        if (!object(a)) fail();
        const lookup = lookupSource(p, a);
        planIndexedAnalysis(r.indexedCsv, a, { lookup }, true);
        if (a.model && (!ids.has(a.model.input) || !ids.has(a.model.output)))
          fail();
        if (deeplyFrozen(r)) validatedAnalyses.add(r);
      }
    }
    if (r.external !== undefined) validateExternalReference(r.external);
    if ((r.csvView !== undefined || r.csvStudy !== undefined) && !r.data)
      fail();
    if (r.data !== undefined) {
      try {
        validateStoredCsv(r.data);
        if (r.csvStudy !== undefined && !validatedStudies.has(r)) {
          validateCsvStudy(r.data, r.csvStudy);
          if (deeplyFrozen(r)) validatedStudies.add(r);
        }
        if (r.csvView !== undefined && !validatedCsvCharts.has(r)) {
          csvChart(r.data, r.csvView);
          if (
            Object.isFrozen(r) &&
            Object.isFrozen(r.data) &&
            Object.isFrozen(r.csvView)
          )
            validatedCsvCharts.add(r);
        }
      } catch {
        fail();
      }
    }
    if (r.source !== undefined) {
      const v = r.source;
      if (
        !object(v) ||
        !id(v.dataset) ||
        !possibleCsvCell(v.row, v.column) ||
        typeof v.raw !== "string" ||
        v.raw.length > 200 ||
        typeof v.unit !== "string" ||
        v.unit.length > 80
      )
        fail();
    }
  }
  validateIndexedBindings(p);
  validateIndexedLinks(p.regions);
  for (const r of p.regions) {
    if (r.source) {
      const source = r.source,
        data = p.regions.find((v) => v.id === source.dataset)?.data;
      if (data && (!Object.isFrozen(r) || validatedCells.get(r) !== data)) {
        if (readCsv(data).rows[source.row]?.[source.column] !== source.raw)
          fail();
        if (Object.isFrozen(r) && Object.isFrozen(data))
          validatedCells.set(r, data);
      }
    }
  }
  if (p.dataRelations !== undefined) {
    if (!Array.isArray(p.dataRelations) || p.dataRelations.length > 16) fail();
    const relationIds = new Set<string>();
    for (const r of p.dataRelations) {
      if (
        !object(r) ||
        !id(r.id) ||
        ids.has(r.id) ||
        relationIds.has(r.id) ||
        !ids.has(r.dataset) ||
        !ids.has(r.output) ||
        r.paired !== true ||
        !Array.isArray(r.bindings) ||
        !r.bindings.length ||
        !object(r.scope)
      )
        fail();
      relationIds.add(r.id);
      const source = p.regions.find(
        (v: { id: string }) => v.id === r.dataset,
      )?.data;
      if (!source) fail();
      const table = validateStoredCsv(source!);
      if (
        r.bindings.length > table.headers.length ||
        !r.bindings.every(
          (b: unknown) =>
            object(b) &&
            typeof b.symbol === "string" &&
            /^[A-Za-z_][A-Za-z_0-9]*$/.test(b.symbol) &&
            !["constructor", "prototype", "__proto__"].includes(b.symbol) &&
            Number.isInteger(b.column) &&
            Number(b.column) >= 0 &&
            Number(b.column) < table.headers.length &&
            typeof b.unit === "string" &&
            b.unit.length <= 80 &&
            !/[\n:=<>]/.test(b.unit) &&
            (b.quantity === undefined ||
              (typeof b.quantity === "string" && ids.has(b.quantity))),
        )
      )
        fail();
      if (
        r.scope.kind !== "all" &&
        (r.scope.kind !== "records" ||
          !Array.isArray(r.scope.rows) ||
          !r.scope.rows.length ||
          r.scope.rows.length > table.rows.length ||
          !r.scope.rows.every(
            (i: unknown) =>
              Number.isInteger(i) &&
              Number(i) >= 0 &&
              Number(i) < table.rows.length,
          ) ||
          new Set(r.scope.rows).size !== r.scope.rows.length)
      )
        fail();
    }
  }
  if (
    p.links !== undefined &&
    (!object(p.links) ||
      Object.entries(p.links).length > MAX_PAGE_REGIONS ||
      !Object.entries(p.links).every(
        ([consumer, bindings]) =>
          ids.has(consumer) &&
          object(bindings) &&
          Object.entries(bindings).length <= MAX_PAGE_REGIONS &&
          Object.entries(bindings).every(
            ([symbol, source]) =>
              /^[A-Za-z_][A-Za-z_0-9]*$/.test(symbol) &&
              !["__proto__", "constructor", "prototype"].includes(symbol) &&
              id(source) &&
              ids.has(source),
          ),
      ))
  )
    fail();
  if (
    !Array.isArray(p.plots) ||
    p.plots.length > 16 ||
    !p.plots.every(
      (q: Plot) =>
        object(q) &&
        id(q.id) &&
        ids.has(q.input) &&
        ids.has(q.output) &&
        (q.extraOutputs === undefined ||
          (Array.isArray(q.extraOutputs) &&
            new Set(q.extraOutputs).size === q.extraOutputs.length &&
            q.extraOutputs.every(
              (output) => id(output) && output !== q.output && ids.has(output),
            ))) &&
        (q.view === undefined ||
          (validPlotView(q.view, [q.output, ...(q.extraOutputs ?? [])]) &&
            (!q.view.measurements ||
              p.regions.some((r) => {
                const m = q.view!.measurements!;
                return (
                  r.id === m.dataset &&
                  r.data &&
                  Math.max(m.xColumn, m.yColumn) <
                    validateStoredCsv(r.data).headers.length
                );
              })))) &&
        (q.mathFolded === undefined || q.mathFolded === true) &&
        (q.lineColors === undefined || validPlotColors(q, q.lineColors)) &&
        typeof q.low === "number" &&
        typeof q.high === "number" &&
        Number.isFinite(q.low + q.high) &&
        q.low < q.high &&
        typeof q.width === "number" &&
        q.width >= 320 &&
        q.width <= 1100 &&
        typeof q.height === "number" &&
        q.height >= 240 &&
        q.height <= 750 &&
        (!q.at || point(q.at)),
    )
  )
    fail();
  for (const r of p.regions)
    if (r.liveView !== undefined) {
      if (
        r.data ||
        r.source ||
        r.external ||
        r.mathVersion ||
        r.text !== "View · " + r.liveView?.title
      )
        fail();
      validateLiveView(p, r.liveView, true);
    }
  for (const plot of p.plots)
    if (plot.study !== undefined) validatePlotStudy(p, plot, plot.study, true);
  validateEngineeringProblems(p, id);
  if (p.closures !== undefined) validateSizingClosures(p, p.closures, id);
  if (p.networks !== undefined) validateConservationNetworks(p, p.networks);
  if (p.answer !== undefined) {
    validateAnswer(p, p.answer, true);
    const rows = new Set(p.regions.map((r) => r.id));
    if (answerReferences(p.answer).some((ref) => !rows.has(ref))) fail();
  }
  for (const problem of p.problems ?? [])
    if (problem.investigations !== undefined)
      validateSavedInvestigations(problem.id, problem.investigations);
  validateInvestigationIds(p, id);
  for (const a of value.artifacts) {
    if (
      !object(a) ||
      !id(a.id) ||
      !ids.has(a.input) ||
      !ids.has(a.output) ||
      a.source !== "model-derived-python" ||
      !["plot", "table"].includes(a.renderer as string) ||
      typeof a.request !== "string" ||
      a.request.length > 4000 ||
      typeof a.low !== "number" ||
      typeof a.high !== "number" ||
      !Number.isFinite(a.low + a.high) ||
      a.low >= a.high ||
      !point(a.at) ||
      typeof a.width !== "number" ||
      a.width < 320 ||
      a.width > 1100 ||
      typeof a.height !== "number" ||
      a.height < 240 ||
      a.height > 750 ||
      (a.code !== undefined &&
        (typeof a.code !== "string" || a.code.length > 4000))
    )
      fail();
    if (
      a.compareContext !== undefined &&
      (!id(a.compareContext) ||
        !p.contexts.some((c: { id: string }) => c.id === a.compareContext))
    )
      fail();
    if (a.comparing !== undefined && typeof a.comparing !== "boolean") fail();
    if (
      a.requirement !== undefined &&
      (!id(a.requirement) || !ids.has(a.requirement))
    )
      fail();
    if (
      a.views !== undefined &&
      (!Array.isArray(a.views) ||
        a.views.length > 4 ||
        !a.views.every(
          (v: unknown) =>
            object(v) &&
            Object.keys(v).every((k) =>
              ["id", "renderer", "at", "width", "height"].includes(k),
            ) &&
            id(v.id) &&
            ["plot", "table"].includes(v.renderer as string) &&
            point(v.at) &&
            typeof v.width === "number" &&
            v.width >= 320 &&
            v.width <= 1100 &&
            typeof v.height === "number" &&
            v.height >= 240 &&
            v.height <= 750,
        ) ||
        new Set(a.views.map((v: ArtifactPresentation) => v.id)).size !==
          a.views.length)
    )
      fail();
    if (a.receipt !== undefined && !validArtifactReceipt(a.receipt)) {
      if (!copy) fail();
      delete a.receipt;
    }
  }
  if (
    new Set(value.artifacts.map((a: Artifact) => a.id)).size !==
    value.artifacts.length
  )
    fail();
  const viewIds = value.artifacts.flatMap((a: Artifact) => [
    a.id,
    ...(a.views || []).map((v) => v.id),
  ]);
  if (new Set(viewIds).size !== viewIds.length) fail();
  validateModels(p as Page, viewIds);
  if (p.autoLayout !== undefined) {
    const eligible = new Set(
      [...p.regions, ...p.plots, ...(p.models ?? [])].map((r) => r.id),
    );
    if (
      !Array.isArray(p.autoLayout) ||
      p.autoLayout.length > eligible.size ||
      new Set(p.autoLayout).size !== p.autoLayout.length ||
      !p.autoLayout.every((key) => id(key) && eligible.has(key))
    )
      fail();
  }
  return { page: p as Page, artifacts: value.artifacts as Artifact[] };
}
