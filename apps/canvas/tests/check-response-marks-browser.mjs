import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

import { createResponsePanels } from "../src/regions/comparisonResponse.ts";
import { worksheetProjection } from "../src/regions/worksheetProjection.ts";

await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const [input, primary, secondary, third] = [
    "speed = 1",
    "inverse = 1 / speed",
    "doubled = 2 * speed",
    "square = speed ^ 2",
    "shifted = speed + 4",
    "decay = -speed",
  ].map((text, i) => {
    const id = s.create({ x: 15, y: 50 + i * 60 });
    expect(s.write(id, text).ok).toBe(true);
    return id;
  });
  const id = s.addPlot(primary, input);
  s.move(id, { x: 430, y: 50 });
  s.setPlotMathFolded(id, true);
  const storage = legacyWorkspace(s.state, []);
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1240, height: 840 },
  });
  const plot = page.locator('[data-plot-id="' + id + '"]');
  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("dialog", { name: "Plot settings" });
  const field = (name) => editor.getByLabel(name, { exact: true });
  const pick = (name) =>
    editor
      .getByRole("group", { name: "Visualization" })
      .getByRole("button", { name, exact: true })
      .click();
  const read = async () => (await readWorkspace(page)).page.plots[0];
  await plot.hover();
  await button("Expand plot").click();
  const before = await read();
  await field("X minimum").fill("-4");
  await field("X maximum").fill("4");
  await pick("Area");
  // A discontinuity closes both lobes independently, with a shared zero baseline.
  const fill = editor.locator("[data-linked-fill]");
  await expect(fill).toHaveCount(1);
  const lobes = [
    ...(await fill.getAttribute("d")).matchAll(/V([\d.]+)H[\d.]+Z/g),
  ];
  expect(lobes).toHaveLength(2);
  expect(lobes[0][1]).toEqual(lobes[1][1]);
  for (const name of ["doubled", "square", "shifted", "decay"])
    await field("Show " + name).check();
  await field("Style for doubled").selectOption("step");
  await field("Style for square").selectOption("scatter");
  await expect(editor.locator('[data-response-mark="step"]')).toHaveAttribute(
    "d",
    /H[^V]+V/,
  );
  await expect(
    editor.locator('[data-response-mark="scatter"]'),
  ).toHaveAttribute("d", /h0M/);
  await field("Show doubled").uncheck();
  await field("Show doubled").check();
  await expect(field("Style for doubled")).toHaveValue("");
  await field("Style for doubled").selectOption("step");
  await pick("Designs");
  await expect(editor.locator("[data-design-output]")).toHaveCount(5);
  await expect(field("X maximum")).toHaveCount(0);
  await pick("Area");
  await expect(field("X maximum")).toHaveValue("4");
  await expect(field("Style for doubled")).toHaveValue("step");
  await button("Stacked").click();
  await expect(editor.locator("[data-linked-panel]")).toHaveCount(5);
  await page.setViewportSize({ width: 390, height: 750 });
  await expect(button("Apply to plot")).toBeInViewport();
  expect(
    await editor.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1240, height: 840 });
  await button("Apply to plot").click();
  await expect
    .poll(async () => (await read()).view)
    .toEqual({
      mark: "area",
      layout: "stacked",
      marks: { [secondary]: "step", [third]: "scatter" },
    });
  await expect(plot.locator("[data-linked-panel]")).toHaveCount(5);
  await button("Undo").click();
  await expect.poll(read).toEqual(before);
  await button("Redo").click();
  await expect(plot.locator('[data-response-mark="area"]')).toHaveCount(3);
  await expect.poll(async () => (await read()).view?.mark).toEqual("area");
  await page.reload();
  await expect(plot.locator('[data-response-mark="step"]')).toHaveCount(1);
  await plot.hover();
  await button("Expand plot").click();
  await button("Restore automatic plot").click();
  await button("Apply to plot").click();
  await expect.poll(async () => (await read()).view).toBeUndefined();
  expect((await read()).extraOutputs).toHaveLength(4);
  const curves = plot.locator("[data-linked-curve]");
  await expect(curves).toHaveCount(5);
  expect(await curves.last().getAttribute("stroke-dasharray")).not.toEqual(
    await curves.first().getAttribute("stroke-dasharray"),
  );
  await plot
    .getByRole("button", { name: "Read plot samples with the arrow keys" })
    .focus();
  await page.keyboard.press("End");
  await expect(plot.locator(".lp-info")).toContainText("doubled");
  await expect(plot.locator("[data-linked-probe]")).toHaveCount(1);
  expect(errors).toEqual([]);
  await page.close();
  // Stacked views sample the entire worksheet just once at each position.
  s.configurePlot(id, {
    low: -4,
    high: 4,
    extraOutputs: [secondary, third],
    view: {
      layout: "stacked",
      mark: "area",
      marks: { [secondary]: "step", [third]: "scatter" },
    },
  });
  const configured = s.state;
  const spec = configured.plots[0];
  const readPanels = createResponsePanels();
  const start = worksheetProjection.diagnostics().curveSamples;
  const panels = readPanels(configured, spec, [configured.active]);
  expect(panels).toHaveLength(3);
  expect(worksheetProjection.diagnostics().curveSamples - start).toEqual(81);
  s.write(secondary, "doubled = 3 * speed");
  const projected = readPanels(configured, spec, [configured.active], s.state);
  expect(projected.map((p) => p.overlays.map((o) => o.id))).toEqual([
    [],
    [secondary],
    [],
  ]);
  expect(worksheetProjection.diagnostics().curveSamples - start).toEqual(162);
  s.createModelFromPlot(id, { name: "Response styles", at: { x: 430, y: 60 } });
  const folded = await openCanvasPage(browser, {
    storage: legacyWorkspace(s.state, []),
    viewport: { width: 1240, height: 840 },
  });
  const preview = folded.page.locator(".linked-plot[data-compact]:visible");
  const checkPreview = async () => {
    await expect(preview.locator("[data-linked-panel]")).toHaveCount(3);
    await expect(preview.locator('[data-response-mark="scatter"]')).toHaveCount(
      1,
    );
    await expect(preview.locator('[data-response-mark="step"]')).toHaveCount(1);
    await expect(preview.locator("[data-linked-fill]")).toHaveCount(1);
  };
  await checkPreview();
  await folded.page
    .getByRole("button", { name: "New dashboard", exact: true })
    .click();
  await expect(
    folded.page.getByRole("region", { name: "Model dashboard" }),
  ).toBeVisible();
  await checkPreview();
  expect(folded.errors).toEqual([]);
  s.dispose();
});
console.log(
  "Response styles, gaps, overrides, many outputs, Undo and automatic fit pass.",
);
