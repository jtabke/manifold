import { bindingOrder, feedbackError } from "./indexedBindingOrder.ts";
import { bindingReading, readings, type Reading } from "./indexedReadings.ts";
export { bindingReading } from "./indexedReadings.ts";
import { scanInputs } from "./indexedInputs.ts";
import { projectionWidth } from "./indexedAnalysis.ts";
import { freeze } from "@manifold/foundation";
import { parse } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import type { IndexedAnalysis } from "./indexedAnalysis.ts";
import type { queryIndexedCsv } from "./indexedCsvStore.ts";
import type { PageEdit } from "./pageEdits.ts";
import { detailAnalysis } from "./indexedLinks.ts";
import { fields } from "./queryColumns.ts";
import {
  indexedMetricText,
  validateIndexedMetric,
  type IndexedMetric,
  type IndexedMetricResult,
} from "./indexedMetrics.ts";

export type IndexedBinding = {
  dataset: string;
  name: string;
  metric: IndexedMetric;
};
export type IndexedBindingView = Omit<IndexedBinding, "dataset"> & {
  id: string;
  result?: IndexedMetricResult;
  error?: string;
};
export function indexedBindingViews(
  page: Page,
  dataset: string,
): IndexedBindingView[] {
  return page.regions.flatMap(({ id, indexedBinding: b }) => {
    if (!b || b.dataset !== dataset) return [];
    const reading = bindingReading(page, id);
    return [
      {
        id,
        name: b.name,
        metric: b.metric,
        ...(reading?.result && { result: reading.result }),
        ...(reading?.error && { error: reading.error }),
      },
    ];
  });
}

export function validateIndexedBinding(page: Page, binding: IndexedBinding) {
  fields(binding, { dataset: true, name: true, metric: true });
  const { dataset, name, metric } = binding;
  const analysis = page.regions.find(
    (r) => r.id === dataset && r.indexedCsv,
  )?.indexedAnalysis;
  if (!analysis)
    throw Error(
      "Keep the saved CSV analysis used by this quantity or remove the binding first.",
    );
  if (
    typeof name !== "string" ||
    !/^[A-Za-z_][A-Za-z_0-9]*$/.test(name) ||
    ["__proto__", "constructor", "prototype"].includes(name) ||
    name.length + 3 > 5000 ||
    parse(name + " := 1", undefined, 3).name !== name
  )
    throw Error("Enter a valid worksheet quantity name.");
  validateIndexedMetric(
    metric,
    projectionWidth(analysis) + (analysis.derive?.length ?? 0),
  );
}

export function validateIndexedBindings(page: Page) {
  for (const region of page.regions) {
    const b = region.indexedBinding;
    if (b === undefined) continue;
    validateIndexedBinding(page, b);
    if (
      region.text !== b.name + " :=" ||
      region.mathVersion !== 3 ||
      region.data ||
      region.source ||
      region.external ||
      region.liveView ||
      region.indexedCsv ||
      page.links?.[region.id] ||
      page.contexts.some(
        (c) =>
          c.base[region.id] !== undefined ||
          c.overrides[region.id] !== undefined,
      )
    )
      throw Error("Use the CSV binding controls to change a live quantity.");
  }
}

/** Reordering a projection must not silently change a calculation. Source
 * columns retain their CSV indices and formulas are identified by name. */
export function remapIndexedBindings(
  edit: PageEdit,
  dataset: string,
  previous: IndexedAnalysis,
  next: IndexedAnalysis | null,
) {
  const remap = (index: number) => {
    const missing = () =>
      Error(
        "A live quantity needs this column. Change or remove its binding first.",
      );
    if (!next) throw missing();
    if (index < previous.columns.length) {
      const pos = next.columns.indexOf(previous.columns[index]);
      if (pos < 0) throw missing();
      return pos;
    }
    const relative = index - previous.columns.length;
    if (previous.join && relative < previous.join.columns.length) {
      const column = previous.join.columns[relative];
      const pos = next.join?.columns.indexOf(column) ?? -1;
      if (previous.join.source !== next.join?.source || pos < 0)
        throw missing();
      return next.columns.length + pos;
    }
    if (index < projectionWidth(previous)) {
      if (!next.model) throw missing();
      return projectionWidth(next) - 1;
    }
    const offset = index - projectionWidth(previous);
    const prevDerive = previous.derive![offset];
    const matches =
      next.derive?.flatMap((d, i) =>
        d.name === prevDerive.name ? [projectionWidth(next) + i] : [],
      ) ?? [];
    if (matches.length === 1) return matches[0];
    const nextIndex = projectionWidth(next) + offset;
    if (
      matches.includes(nextIndex) &&
      prevDerive.formula === next.derive?.[offset].formula
    )
      return nextIndex;
    throw missing();
  };
  for (const r of edit.page.regions) {
    const b = r.indexedBinding;
    if (!b || b.dataset !== dataset) continue;
    const m = b.metric;
    const metric =
      "x" in m
        ? { ...m, column: remap(m.column), x: remap(m.x) }
        : { ...m, column: remap(m.column) };
    edit.region(r.id)!.indexedBinding = { ...b, metric };
  }
}

function withReadings(page: Page, resolved: Map<string, Reading>): Page {
  if (!resolved.size) return page;
  const next = Object.freeze({ ...page, regions: page.regions.slice() });
  Object.freeze(next.regions);
  readings.set(next.regions, resolved);
  return next;
}

function plans(page: Page, scans: ReadonlyMap<string, Scan>) {
  const resolved = new Map<string, Reading>();
  return bindingOrder(page).map(({ dataset, active, required, cycle }) => {
    const region = page.regions.find((r) => r.id === dataset)!;
    const source = region.indexedCsv!;
    const analysis = detailAnalysis(region.indexedAnalysis!);
    const bindings = indexedBindingViews(page, dataset);
    // The originating chart keeps its visual context. Its quantities, like
    // peer quantities, always describe the active selection.
    let dependencies: ReturnType<typeof scanInputs> = {},
      error: string | undefined = cycle ? feedbackError : undefined;
    const inputs = new Map<string, Reading>();
    for (const id of required) {
      const reading = resolved.get(id);
      if (reading?.error) error ??= reading.error;
      if (reading) inputs.set(id, reading);
    }
    const waiting = !error && inputs.size < required.length;
    if (!error && !waiting) {
      try {
        dependencies = scanInputs(withReadings(page, inputs), analysis, active);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    const request = {
      ...dependencies,
      offset: 0,
      limit: 1,
      metrics: bindings.map((b) => b.metric),
      ...(active && { linked: active }),
    };
    const key = JSON.stringify([
      source,
      analysis,
      request,
      waiting,
      error,
      bindings.map((b) => [b.id, b.name]),
    ]);
    // Only expose readings whose complete plan still matches. A pending
    // upstream scan immediately invalidates every downstream prediction.
    const current = scans.get(dataset);
    if (error) for (const { id } of bindings) resolved.set(id, { error });
    else if (current?.key === key && current.results)
      for (const [id, reading] of current.results) resolved.set(id, reading);
    return {
      dataset,
      source,
      analysis,
      bindings,
      request,
      key,
      error,
      waiting,
    };
  });
}
type Plan = ReturnType<typeof plans>[number];
type Scan = {
  key: string;
  controller: AbortController;
  results?: Map<string, Reading>;
};

/** Session-owned adapter. Only accepted pages schedule scans. Synchronous
 * draft readers can reuse results only for the exact same dependencies. */
export function indexedBindingRuntime(
  query: typeof queryIndexedCsv,
  notify: () => void,
) {
  const scans = new Map<string, Scan>();
  let views = new WeakMap<Page, Page>();
  let jobs = new WeakMap<Page, Plan[]>();
  function tasks(page: Page) {
    let values = jobs.get(page);
    if (!values) jobs.set(page, (values = plans(page, scans)));
    return values;
  }
  async function run(plan: Plan, scan: Scan) {
    const { dataset, source, analysis, request, bindings } = plan;
    const result = new Map<string, Reading>();
    try {
      const { metrics } = await query(
        source,
        analysis,
        request,
        scan.controller.signal,
      );
      if (!metrics || metrics.length !== bindings.length)
        throw Error(
          "The CSV calculation did not return all requested quantities.",
        );
      bindings.forEach(({ id, name }, i) => {
        const value = metrics[i];
        try {
          if (value.value === null || value.error)
            throw Error(value.error || "No matching numeric observations.");
          result.set(
            id,
            freeze({ result: value, text: indexedMetricText(name, value) }),
          );
        } catch (error) {
          result.set(
            id,
            freeze({ result: value, error: (error as Error).message }),
          );
        }
      });
    } catch (error) {
      for (const { id } of bindings)
        result.set(
          id,
          freeze({
            error:
              error instanceof Error
                ? error.message
                : "Could not read this CSV.",
          }),
        );
    }
    if (scans.get(dataset) !== scan || scan.controller.signal.aborted) return;
    scan.results = result;
    jobs = new WeakMap();
    views = new WeakMap();
    notify();
  }
  return {
    sync(page: Page) {
      const pending = tasks(page);
      for (const [id, scan] of scans)
        if (!pending.some((p) => p.dataset === id && p.key === scan.key)) {
          scans.delete(id);
          scan.controller.abort();
          jobs = new WeakMap();
          views = new WeakMap();
        }
      for (const plan of pending) {
        if (plan.waiting || plan.error || scans.has(plan.dataset)) continue;
        const scan: Scan = { key: plan.key, controller: new AbortController() };
        scans.set(plan.dataset, scan);
        void run(plan, scan);
      }
    },
    view(page: Page): Page {
      const previous = views.get(page);
      if (previous) return previous;
      const resolved = new Map<string, Reading>();
      for (const plan of tasks(page)) {
        if (plan.error) {
          for (const { id } of plan.bindings)
            resolved.set(id, freeze({ error: plan.error }));
          continue;
        }
        const scan = scans.get(plan.dataset);
        if (scan?.key === plan.key && scan.results)
          for (const [id, result] of scan.results) resolved.set(id, result);
      }
      const next = withReadings(page, resolved);
      views.set(page, next);
      return next;
    },
    dispose() {
      for (const s of scans.values()) s.controller.abort();
      scans.clear();
      jobs = new WeakMap();
      views = new WeakMap();
    },
  };
}
