/// <reference path="./studyBundle.d.ts" />
import type { Page } from "./document.ts";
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
  const { js, css } = await import("virtual:study-viewer");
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
  const projection = project(page);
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
  const snapshot: Page = {
    title: page.title,
    active: page.active,
    contexts: page.contexts
      .filter((c) => c.id === page.active)
      .map(({ id, label }) => ({ id, label, base: {}, overrides: {} })),
    regions: page.regions
      .filter((r) => ids.has(r.id))
      .map(({ id, mathVersion, displayUnit, data, source }) => ({
        id,
        text: projection.texts[id],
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
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(js),
  );
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  const json = JSON.stringify({ page: snapshot, id, study }).replaceAll(
    "<",
    "\\u003c",
  );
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
