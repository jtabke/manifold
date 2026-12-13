import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const [input, , current, power] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = current * supply",
    "power <= 24 W",
  ].map((text, i) => {
    const id = s.create({ x: 15, y: 50 + i * 65 });
    expect(s.write(id, text).ok).toBe(true);
    return id;
  });
  const dataset = s.importData(
    "heater.csv",
    "supply [V],power [W]\n8.5,9.5\n10.5,15\n12,17\n15,26\n16.5,31\n18,42",
    { x: 15, y: 410 },
  );
  const id = s.addPlot(power, input);
  s.move(id, { x: 430, y: 50 });
  s.setPlotMathFolded(id, true);
  const storage = legacyWorkspace(s.state, []);
  s.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1240, height: 840 },
  });
  const plot = page.locator('[data-plot-id="' + id + '"]');
  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("dialog", { name: "Plot settings" });
  const field = (name) => editor.getByLabel(name, { exact: true });
  const tab = (name) => plot.getByRole("tab", { name, exact: true });
  const read = async () => (await readWorkspace(page)).page.plots[0];
  await plot.hover();
  await button("Expand plot").click();
  const before = await read();
  await editor.getByRole("button", { name: "Zoom in", exact: true }).click();
  await button("Cancel").click();
  expect(await read()).toEqual(before);
  await button("Expand plot").click();
  await editor.locator(".pe-units summary").click();
  await field("Automatic limits").uncheck();
  await field("Y maximum").fill("60");
  await field("Display unit for power").fill("s");
  await expect(button("Apply to plot")).toBeDisabled();
  await field("Display unit for power").fill("kW");
  await expect(field("Y maximum")).toHaveValue("0.06");
  await button("Apply to plot").click();
  await expect.poll(async () => (await read()).view?.yRange).toEqual([0, 0.06]);
  await expect(plot.locator(".lp-info")).toContainText("0.018 kW");
  await button("Undo").click();
  await expect.poll(read).toEqual(before);
  await button("Expand plot").click();
  await field("Show current").check();
  await expect(button("Stacked")).toHaveAttribute("aria-pressed", "true");
  await button("Shared axis").click();
  await expect(editor.getByRole("alert")).toContainText("compatible");
  await expect(button("Apply to plot")).toBeDisabled();
  await button("Stacked").click();
  await field("Measurement source").selectOption(dataset);
  await field("X minimum").fill("8");
  await field("X maximum").fill("20");
  await field("Logarithmic X").check();
  await field("X minimum").fill("0");
  await expect(button("Apply to plot")).toBeDisabled();
  await field("X minimum").fill("8");
  await field("Logarithmic X").uncheck();
  await expect(editor.locator("[data-linked-panel]")).toHaveCount(2);
  await expect(editor.locator("[data-measurement-row]")).toHaveCount(6);
  await expect(editor.locator("[data-failure-band]").first()).toBeAttached();
  await button("Zoom to range").click();
  const graph = editor.locator(".lp-chart svg").first();
  const rect = await graph.boundingBox();
  await page.mouse.move(rect.x + 100, rect.y + 50);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width - 100, rect.y + 70, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await field("X minimum").inputValue()))
    .toBeGreaterThan(8);
  await field("X minimum").fill("8");
  await field("X maximum").fill("20");
  await button("Measure").click();
  await expect(editor.locator("[data-plot-pin]")).toHaveCount(4);
  const differences = editor.getByRole("table", { name: "Sample differences" });
  await expect(differences).toContainText("3.5 W/V");
  await expect(differences).toContainText("0.125 A/V");
  await field("Sample A").press("Home");
  await field("Sample B").press("End");
  await expect(
    differences.getByRole("row").nth(1).getByRole("cell"),
  ).toHaveText(["8", "50", "42", "3.5 W/V"]);
  await field("Sample B").press("Home");
  await expect(editor.getByRole("alert")).toContainText("distinct");
  await graph.click({ position: { x: rect.width * 0.7, y: 45 } });
  await expect(differences).toBeVisible();
  await field("Sample A").fill("20");
  await field("Sample B").fill("60");
  await page.evaluate(() => document.fonts.ready);
  expect(await read()).toEqual(before);
  await button("Apply to plot").click();
  await expect(editor).toHaveCount(0);
  await expect(plot.locator("[data-linked-panel]")).toHaveCount(2);
  const saved = await read();
  expect(saved.view).toEqual({
    layout: "stacked",
    measurements: { dataset, xColumn: 0, yColumn: 1 },
  });
  expect(saved.extraOutputs).toEqual([current]);
  await plot
    .getByRole("button", { name: "Read plot samples with the arrow keys" })
    .focus();
  await page.keyboard.press("End");
  await expect(plot.locator(".lp-x")).toContainText("20 V");
  await expect(plot.locator("[data-linked-probe]")).toHaveCount(2);
  await tab("Data").click();
  const samples = plot.getByRole("table", { name: "Response samples" });
  await expect(samples.getByRole("columnheader")).toHaveText([
    "supply (V)",
    "power (W)",
    "current (A)",
  ]);
  await expect(samples.getByRole("row").last()).toHaveText("20502.5");
  await plot.locator("summary").click();
  await expect(
    plot.getByRole("table", { name: "Measured points" }).getByRole("row"),
  ).toHaveCount(7);
  await tab("Response").click();
  await button("Undo").click();
  await expect.poll(read).toEqual(before);
  await button("Redo").click();
  await expect.poll(read).toEqual(saved);
  await page.reload();
  await expect(plot.locator("[data-linked-panel]")).toHaveCount(2);
  await plot.locator(".lp-chart svg").first().click();
  await expect(
    page.getByLabel("Exploration value supply", { exact: true }),
  ).toBeVisible();
  await button("Cancel").click();
  expect(await read()).toEqual(saved);
  await button("Expand plot").click();
  await page.setViewportSize({ width: 390, height: 750 });
  await expect(button("Apply to plot")).toBeInViewport();
  expect(
    await editor.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button("Restore automatic plot").click();
  await button("Apply to plot").click();
  await expect(plot.locator(".linked-plot")).toHaveCount(0);
  await expect(
    plot.getByRole("img", { name: "Live response curve" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
console.log(
  "Expanded plot, synchronized readings, CSV overlays, zoom, axes, live preview, Undo, reload and mobile recovery pass.",
);
