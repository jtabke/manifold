/// <reference path="./studyBundle.d.ts" />
import { type LiveView, liveViewReferences } from "./liveView.ts";
import type { Page, Plot } from "./document.ts";
import { plotOutputs } from "./responsePlot.ts";
import { ancestors, project } from "./worksheetProjection.ts";
import {
  type Study,
  studyReferences,
  sourceOf,
  studyTitle,
  validateStudy,
} from "./investigations.ts";

// The only executable text in an exported report is the prebuilt application
// reader. All worksheet content is inert JSON, including names and CSV cells.
export async function downloadInvestigation(
  page: Page,
  id: string,
  study: Study,
) {
  const source = sourceOf(page, id);
  validateStudy(page, source, study);
  const title = studyTitle(page, source);
  // Named candidate investigations can contain private notes and reference
  // scenarios outside the active view. Only share the visible plot setup.
  if (!("views" in study)) {
    study = { ...study };
    delete study.investigations;
  }

  const plots = page.plots
    .filter((p) => p.id === id || p.view?.measurements?.dataset === id)
    .map(({ study: _, ...p }) => p);
  // Export only selected source rows' parent table and the active definitions
  // needed by the visible plots, controls and related checks. Keep original IDs.
  const ids = new Set([
    id,
    ...plots.flatMap((p) => [p.input, ...plotOutputs(p)]),
  ]);
  if (!("views" in study))
    for (const ref of studyReferences(study)) ids.add(ref);
  return downloadReport(title, {
    page: reportPage(page, ids, plots, false),
    id,
    study,
  });
}

/** Materialize only visible sources, their active definitions and related checks.
 * A design comparison needs the corresponding values in every displayed design. */
function reportPage(
  page: Page,
  ids: Set<string>,
  plots: Plot[],
  compare: boolean,
): Page {
  const contexts = page.contexts.filter((c) => compare || c.id === page.active);
  const active = project(page);
  for (const context of contexts) {
    const projection = project(page, context.id);
    for (const ref of [...ids])
      for (const dep of ancestors(projection, ref)) ids.add(dep);
    for (const [ref, s] of projection.statements) {
      if (
        projection.kinds[ref] === "constraint" &&
        ids.has(projection.bindings[ref]?.[s.name])
      ) {
        ids.add(ref);
        for (const dep of ancestors(projection, ref)) ids.add(dep);
      }
    }
  }
  const visible = page.regions.filter((r) => ids.has(r.id));
  return {
    title: page.title,
    active: page.active,
    contexts: contexts.map(({ id, label }) => {
      const p = project(page, id);
      const overrides = Object.fromEntries(
        visible
          .filter((r) => p.texts[r.id] !== active.texts[r.id])
          .map((r) => [r.id, p.texts[r.id]]),
      );
      return { id, label, base: {}, overrides };
    }),
    regions: visible.map(({ id, mathVersion, displayUnit, data, source }) => ({
      id,
      text: active.texts[id],
      mathVersion,
      displayUnit,
      data,
      source,
    })),
    plots,
    links: Object.fromEntries(
      Object.entries(page.links ?? {}).filter(([k]) => ids.has(k)),
    ),
    origin: { x: 0, y: 0 },
    layout: {},
  };
}
export function liveReport(page: Page, view: LiveView) {
  const ids = new Set(liveViewReferences(view));
  const plots = page.plots
    .filter((p) => ids.has(p.id))
    .map(({ study, ...p }) => {
      const kinds = new Set(
        view.panels
          .filter((panel) => "source" in panel && panel.source === p.id)
          .map((panel) => panel.kind),
      );
      ids.add(p.input);
      for (const output of plotOutputs(p)) ids.add(output);
      if (kinds.has("plot") && p.view?.measurements)
        ids.add(p.view.measurements.dataset);
      if (
        study &&
        (kinds.has("map") || kinds.has("instruments") || kinds.has("space"))
      ) {
        const included = { ...study };
        delete included.investigations;
        if (!kinds.has("space")) delete included.space;
        if (!kinds.has("map") && !kinds.has("instruments")) {
          delete included.surface;
          delete included.instruments;
        }
        for (const ref of studyReferences(included)) ids.add(ref);
        return { ...p, study: included };
      }
      return p;
    });
  const compare = plots.some(
    (p) =>
      p.view?.designs &&
      view.panels.some(
        (panel) => panel.kind === "plot" && panel.source === p.id,
      ),
  );
  return { page: reportPage(page, ids, plots, compare), view };
}
export function downloadLiveReport(report: ReturnType<typeof liveReport>) {
  if (report.view.panels.some((p) => p.kind === "search"))
    throw Error(
      "Save the full .manifold workspace to share search panels. They need the study and worksheet.",
    );
  return downloadReport(report.view.title, report);
}
async function downloadReport(
  title: string,
  payload:
    | { page: Page; id: string; study: Study }
    | { page: Page; view: LiveView },
) {
  const { js, css } = await import("virtual:study-viewer");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(js),
  );
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  const json = JSON.stringify(payload).replaceAll("<", "\\u003c");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><title>Manifold investigation</title><style>${css}</style></head><body><main id="root" class="er-app"></main><script id="study-data" type="application/json">${json}</script><script>${js}</script></body></html>`;
  const url = URL.createObjectURL(
    new Blob([html], { type: "text/html;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download =
    (title.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 80) || "Investigation") +
    ".html";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
