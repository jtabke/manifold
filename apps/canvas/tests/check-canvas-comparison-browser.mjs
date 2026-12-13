import { expect } from "@playwright/test";
import {
  withCanvasBrowser,
  openCanvasPage,
  paint,
} from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [x, a, b, check] = ["x = 3 m", "a = 2*x", "b = a + x", "b <= 12 m"].map(
    (text, i) => {
      const id = session.create({ x: 72, y: 70 + i * 68 });
      expect(session.write(id, text).ok).toBe(true);
      return id;
    },
  );
  const plot = session.addPlot(b, x, [a]);
  session.move(plot, { x: 72, y: 370 });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1460, height: 940 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const compare = (id) => page.locator(`[data-comparison-object="${id}"]`);
  const primary = page.locator(".canvas-primary");
  const viewport = page.getByRole("region", { name: "Comparison canvas" });
  const settled = () =>
    expect(page.locator("main.er-app")).toHaveAttribute("aria-busy", "false");
  const state = async () => (await readWorkspace(page)).page;
  const before = await state();
  await button("New canvas tab").click();
  await settled();
  await expect(tab("View 2")).toHaveAttribute("aria-selected", "true");
  await button("Compare tabs").click();
  await expect(viewport).toBeVisible();
  await expect(compare(b)).toContainText("9 m");
  await expect(compare(plot)).toContainText("a = 6 m");
  await expect(compare(plot).locator("circle")).toHaveCount(2);
  await expect(compare(check)).toContainText("met");
  expect((await viewport.boundingBox()).x).toBeGreaterThan(
    (await primary.boundingBox()).x,
  );
  const result = primary.locator('[data-result-for="b"]');
  const initial = await result.boundingBox();
  const start = await compare(b).boundingBox();
  await viewport.press("ArrowRight");
  await expect
    .poll(async () => (await compare(b).boundingBox()).x)
    .toBeCloseTo(start.x - 60, 0);
  await button("Zoom in comparison").click();
  await expect(button("Fit comparison")).toContainText("105%");
  expect(await result.boundingBox()).toEqual(initial);
  await button("Fit comparison").click();
  await paint(page);
  expect(await state()).toEqual(before);
  await primary.locator(`[data-region-id="${x}"] .er-math-line`).dblclick();
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await expect(writer).toHaveValue("x = 3 m");
  await writer.fill("x = 5 m");
  await writer.press("Escape");
  await expect(result).toContainText("15 m");
  await expect(compare(b)).toContainText("15 m");
  await expect(compare(plot)).toContainText("a = 10 m");
  await expect(compare(check)).toContainText("not met");
  await button("Swap panes").click();
  await settled();
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  await compare(b).click();
  await settled();
  await expect(tab("View 2")).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 720, height: 900 });
  await paint(page);
  expect((await viewport.boundingBox()).y).toBeGreaterThan(
    (await primary.boundingBox()).y,
  );
  await button("Close comparison").click();
  await expect(viewport).toBeHidden();
  await expect(tab("Overview")).toBeVisible();
  await button("Undo").click();
  await expect(result).toContainText("9 m");
  expect(await state()).toEqual(before);
  expect(errors).toEqual([]);
  console.log(
    "Canvas comparison: shared live equations, checks and plots, separate camera, swap, open, narrow stacking, read-only navigation and Undo passed.",
  );
});

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const ids = ["x = 3 m", "a = 2*x", "b = a + x", "b <= 12 m"].map(
    (text, i) => {
      const id = session.create({ x: 72, y: 60 + i * 68 });
      expect(session.write(id, text).ok).toBe(true);
      return id;
    },
  );
  const [x, a, b] = ids;
  const plot = session.addPlot(b, x);
  session.move(plot, { x: 72, y: 380 });
  session.setPlotMathFolded(plot, true);
  const model = "model-" + crypto.randomUUID();
  session.createWorksheetModel(
    {
      id: model,
      name: "Length model",
      members: [...ids, plot],
      inputs: [x],
      outputs: [b],
      presentation: { folded: true },
    },
    { x: 72, y: 60 },
  );
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1440, height: 940 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const compare = (id) => page.locator(`[data-comparison-object="${id}"]`);
  const settled = () =>
    expect(page.locator("main.er-app")).toHaveAttribute("aria-busy", "false");
  await button("Open Length model in new tab").click();
  await settled();
  await button("Compare tabs").click();
  await expect(compare(model)).toContainText("9 m");
  await expect(compare(x)).toHaveCount(0);
  await page.locator(`[data-region-id="${x}"] .er-math-line`).dblclick();
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await writer.fill("x = 5 m");
  await writer.press("Escape");
  await expect(compare(model)).toContainText("15 m");
  await expect(compare(model)).toContainText("Failed");
  await button("Swap panes").click();
  await settled();
  await button("Fit comparison").click();
  await expect(compare(plot)).toContainText("15 m");
  await expect(compare(a)).toHaveCount(0);
  await expect(compare(b)).toHaveCount(0);
  await expect(compare(model)).toHaveCount(0);
  await expect(compare(x)).toBeVisible();
  expect(errors).toEqual([]);
});
