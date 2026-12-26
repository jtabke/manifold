import {
  type DesignSpace,
  designSpaceOptions,
  validateDesignSpace,
} from "./designSpace.ts";
import type { DesignStress } from "./designStress.ts";
import { suggestDesignSpace, inspectDesignSpace } from "./designSpaceStudy.ts";
import type { Page, Plot } from "./document.ts";
import {
  type CsvStudy,
  defaultCsvStudy,
  inspectCsvStudy,
  validateCsvStudy,
} from "./csvStudy.ts";
import {
  type SurfaceStudy,
  defaultSurfaceStudy,
  inspectSurfaceStudy,
  surfaceStudyOptions,
  validateSurfaceStudy,
} from "./surfaceStudy.ts";
import {
  type Instruments,
  defaultInstruments,
  instrumentReferences,
  instrumentsPreview,
  inspectInstruments,
  validateInstruments,
} from "./instruments.ts";
import { proposeValue } from "./exploration.ts";
import { project } from "./worksheetProjection.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  validateSavedInvestigations,
  type SavedInvestigation,
} from "./savedInvestigations.ts";

export type PlotStudy = {
  investigations?: SavedInvestigation[];
  space?: DesignSpace;
  surface?: SurfaceStudy;
  instruments?: Instruments;
};
export type Study = CsvStudy | PlotStudy;
export function studyReferences(
  study?: PlotStudy & {
    stress?: DesignStress;
    system?: import("./systemGraph.ts").SystemSpec;
  },
) {
  return [
    ...new Set([
      ...(study?.system?.portTypes.map((r) => r.port) ?? []),
      ...(study?.system?.variables.map((r) => r.input) ?? []),
      ...(study?.stress?.ranges.map((r) => r.input) ?? []),
      ...(study?.investigations ?? []).flatMap(({ request: r }) => [
        ...(r.output ? [r.output] : []),
        ...("pair" in r
          ? [
              r.input,
              ...(r.second ? [r.second.input] : []),
              ...(r.held ?? []).map((h) => h.input),
            ]
          : r.ranges.map((v) => v.input)),
        ...("from" in r ? r.inputs.map((v) => v.input) : []),
      ]),
      ...(study?.space
        ? [
            study.space.objective.id,
            ...(study.space.objectives ?? []).map((o) => o.id),
            ...(study.space.uncertainty?.ranges ?? []).map((r) => r.id),
            ...(study.space.constants ?? []),
            ...study.space.variables.map((v) => v.id),
            ...study.space.requirements,
            ...study.space.cases.flatMap((c) => Object.keys(c.inputs)),
          ]
        : []),
      ...(study?.surface
        ? [study.surface.input, ...(study.surface.requirements ?? [])]
        : []),
      ...(study?.instruments ? instrumentReferences(study.instruments) : []),
    ]),
  ];
}

export function validatePlotStudy(
  page: Page,
  plot: Plot,
  study: PlotStudy,
  structuralOnly = false,
) {
  if (
    !study ||
    typeof study !== "object" ||
    Array.isArray(study) ||
    Object.keys(study).some(
      (k) =>
        k !== "space" &&
        k !== "surface" &&
        k !== "instruments" &&
        k !== "investigations",
    ) ||
    (!study.space &&
      !study.surface &&
      !study.instruments &&
      !study.investigations)
  )
    throw Error("Choose a design map or a component for this plot.");
  if (study.investigations !== undefined)
    validateSavedInvestigations(plot.id, study.investigations);
  if (study.space !== undefined)
    validateDesignSpace(page, study.space, structuralOnly);
  if (study.surface !== undefined)
    validateSurfaceStudy(page, plot, study.surface, structuralOnly);
  if (study.instruments !== undefined)
    validateInstruments(page, plot, study.instruments, structuralOnly);
  if (
    study.surface &&
    study.instruments?.inputs &&
    [plot.input, study.surface.input].some((id) =>
      Object.hasOwn(study.instruments!.inputs!, id),
    )
  )
    throw Error(
      "Use the design map point for both axis values. Reserve component inputs for other quantities.",
    );
}
export function sourceOf(page: Page, id: string) {
  const plot = page.plots.find((p) => p.id === id);
  if (plot) {
    // A removed setup can still own a saved investigation. The plot editor
    // should offer its normal first-use defaults so the study can be restored.
    const study = plot.study;
    return {
      kind: "plot" as const,
      plot,
      id,
      study:
        study?.space || study?.surface || study?.instruments
          ? study
          : undefined,
    };
  }
  const r = page.regions.find((r) => r.id === id);
  if (!r?.data)
    throw Error(
      "Choose a live plot or an imported CSV for this investigation.",
    );
  return { kind: "csv" as const, id, data: r.data, study: r.csvStudy };
}
export type StudySource = ReturnType<typeof sourceOf>;
export function suggestedStudy(page: Page, source: StudySource): Study {
  if (source.kind === "csv") {
    const defaults = defaultCsvStudy(source.data);
    const original = page.regions.find((r) => r.id === source.id)?.csvView;
    if (!original) return defaults;
    return {
      views: [
        { ...original, id: "original" },
        ...defaults.views.filter((v) => v.kind !== original.kind),
      ],
    };
  }
  const surface = defaultSurfaceStudy(page, source.plot);
  return surface
    ? { surface }
    : { instruments: defaultInstruments(page, source.plot) };
}
export function validateStudy(page: Page, source: StudySource, study: Study) {
  if (source.kind === "csv") validateCsvStudy(source.data, study as CsvStudy);
  else validatePlotStudy(page, source.plot, study as PlotStudy);
}
export function studyTitle(page: Page, source: StudySource) {
  if (source.kind === "csv") return source.data.name;
  const p = project(page);
  const name = (id: string) =>
    p.statements.get(id)?.name || p.texts[id] || "Unresolved";
  return name(source.plot.output) + " vs " + name(source.plot.input);
}

// A probe has one owner even when the same input appears on several controls.
export function linkedInstruments(page: Page, plot: Plot, study: PlotStudy) {
  const { surface: s, instruments: i } = study;
  if (!i || !s) return i;
  const p = project(page);
  const a = responseQuantity(p, plot.input)?.value;
  const b = responseQuantity(p, s.input)?.value;
  if (a === undefined || b === undefined) return i;
  const x = s.point?.[0] ?? Math.max(s.xRange[0], Math.min(s.xRange[1], a));
  const y = s.point?.[1] ?? Math.max(s.yRange[0], Math.min(s.yRange[1], b));
  if (!s.point && x === a && y === b) return i;
  return { ...i, inputs: { ...i.inputs, [plot.input]: x, [s.input]: y } };
}
export function changeInstruments(
  page: Page,
  plot: Plot,
  study: PlotStudy,
  instruments: Instruments,
): PlotStudy {
  const s = study.surface;
  if (!s) return { ...study, instruments };
  const inputs = { ...instruments.inputs };
  const x = inputs[plot.input],
    y = inputs[s.input];
  delete inputs[plot.input];
  delete inputs[s.input];
  const next: Instruments = { ...instruments, inputs };
  if (!Object.keys(inputs).length) delete next.inputs;
  const surface = { ...s };
  if (x === undefined && y === undefined) delete surface.point;
  else {
    const p = project(page);
    const a = x ?? responseQuantity(p, plot.input)?.value;
    const b = y ?? responseQuantity(p, s.input)?.value;
    if (a === undefined || b === undefined)
      throw Error("Resolve both map inputs before moving these controls.");
    surface.point = [a, b];
    // If a slider extends outside the map, preserve its value and extend the map.
    surface.xRange = [Math.min(a, s.xRange[0]), Math.max(a, s.xRange[1])];
    surface.yRange = [Math.min(b, s.yRange[0]), Math.max(b, s.yRange[1])];
  }
  return { ...study, surface, instruments: next };
}
export function changeSurface(
  plot: Plot,
  study: PlotStudy,
  surface: SurfaceStudy,
): PlotStudy {
  const next = { ...study, surface };
  if (study.instruments?.inputs) {
    const inputs = { ...study.instruments.inputs };
    delete inputs[plot.input];
    delete inputs[surface.input];
    next.instruments = { ...study.instruments, inputs };
    if (!Object.keys(inputs).length) delete next.instruments.inputs;
  }
  return next;
}
export function studyAssignments(page: Page, plot: Plot, study: PlotStudy) {
  const inputs = { ...study.instruments?.inputs };
  const s = study.surface;
  if (s) {
    const p = project(page);
    for (const [j, id] of [plot.input, s.input].entries()) {
      const assigned = responseQuantity(p, id)?.value;
      const range = j ? s.yRange : s.xRange;
      const value =
        s.point?.[j] ??
        (assigned === undefined
          ? undefined
          : Math.max(range[0], Math.min(range[1], assigned)));
      if (value !== undefined && (s.point || assigned !== value))
        inputs[id] = value;
    }
  }
  return Object.entries(inputs).map(([region, value]) => ({
    region,
    text: proposeValue(page, region, value).text,
  }));
}
export function inspectInvestigation(
  page: Page,
  id: string,
  offset: number,
  limit: number,
) {
  const source = sourceOf(page, id);
  const base = {
    source: id,
    title: studyTitle(page, source),
    kind: source.kind,
    study: source.study ?? null,
  };
  if (source.kind === "csv")
    return {
      ...base,
      suggested: suggestedStudy(page, source),
      csv: source.study
        ? inspectCsvStudy(source.data, source.study, offset, limit)
        : null,
      plots: page.plots
        .filter((p) => p.view?.measurements?.dataset === id)
        .map((p) => p.id),
    };
  const { plot, study } = source;
  const options = surfaceStudyOptions(page, plot);
  const designOptions = designSpaceOptions(page);
  try {
    const suggested = {
      space: suggestDesignSpace(page, plot),
      surface: defaultSurfaceStudy(page, plot),
      instruments: defaultInstruments(page, plot),
    };
    if (!study) return { ...base, options, designOptions, suggested };
    validatePlotStudy(page, plot, study);
    const i = linkedInstruments(page, plot, study);
    const surfacePage = study.instruments?.inputs
      ? instrumentsPreview(page, study.instruments)
      : page;
    const keep = studyAssignments(page, plot, study);
    const readOnlyInputs = keep
      .filter((a) => page.regions.find((r) => r.id === a.region)?.source)
      .map((a) => a.region);
    return {
      ...base,
      options,
      designOptions,
      suggested,
      space: study.space
        ? inspectDesignSpace(page, study.space, offset, limit)
        : null,
      ...(readOnlyInputs.length ? { readOnlyInputs } : { keepInputs: keep }),
      surface: study.surface
        ? inspectSurfaceStudy(surfacePage, plot, study.surface, offset, limit)
        : null,
      instruments: i ? inspectInstruments(page, plot, i, offset, limit) : null,
    };
  } catch (error) {
    return {
      ...base,
      options,
      designOptions,
      unavailable: (error as Error).message,
    };
  }
}
