import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";
import { heater } from "./visualization-fixture.mjs";
await withCanvasBrowser(async (browser) => {
  const { session, dataset, power, id } = heater();
  session.write(
    session.create({ x: 400, y: 980 }),
    "Notes for my own use only",
  );
  session.importData("excluded.csv", "a,b\n42,17", { x: 900, y: 980 });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1450, height: 960 },
    timeout: 4800,
  });
  const card = page.locator(".lv-card").first();
  const button = (name, root = card) =>
    root.getByRole("button", { name, exact: true });
  const read = async () => (await readWorkspace(page)).page;
  const stored = async () =>
    (await read()).regions.find((r) => r.liveView)?.liveView;
  const select = (label, value) => card.getByLabel(label).selectOption(value);
  await button("Insert", page).click();
  await button("Live view", page).click();
  await expect(card).toBeVisible();
  await button("Edit layout").click();
  await card.getByLabel("View title").fill("Prediction and measured error");
  await card.getByLabel("Width").fill("920");
  await card.getByLabel("Height").fill("520");
  await card.getByLabel("Columns").fill("2");
  await button("Save layout").click();
  await button("Add panel").click();
  await select("Source", dataset);
  await card.getByLabel("Panel title").fill("Trials");
  await card.getByLabel("Evaluate equation").check();
  await select("Prediction", power);
  await button("Add column").click();
  await card.getByLabel("Column name").fill("Error");
  await card.getByLabel("Formula").fill("c1 - c7");
  await button("Save panel").click();
  await expect(card.getByRole("alert")).toBeVisible();
  await expect.poll(async () => (await stored()).panels.length).toBe(0);
  await card.getByLabel("Formula").fill("c1 - c2");
  await button("Save panel").click();
  const rows = card.locator(".lv-table tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(rows.last()).toContainText("-0.2");
  await button("Arrange panel Trials").click();
  await button("Duplicate panel Trials").click();
  await button("Edit panel Trials").last().click();
  await card.getByLabel("Panel title").fill("Measured minus predicted");
  await select("Display", "scatter");
  await select("Y axis", "3");
  await button("Save panel").click();
  const points = card.locator("[data-point]");
  await expect(points).toHaveCount(3);
  await points.last().locator("circle").click();
  await expect(rows.last()).toHaveAttribute("data-chosen", "true");
  await expect
    .poll(async () => (await stored()).selection)
    .toEqual([{ id: dataset, row: 4 }]);
  await button("Undo", page).click();
  await expect(card.locator(".lv-selection")).toHaveCount(0);
  await button("Redo", page).click();
  await expect(rows.last()).toHaveAttribute("data-chosen", "true");
  await expect
    .poll(async () => (await stored()).selection)
    .toEqual([{ id: dataset, row: 4 }]);
  await page.reload();
  await expect(rows.last()).toHaveAttribute("data-chosen", "true");
  await rows
    .first()
    .getByRole("button")
    .click({ modifiers: ["Shift"] });
  await expect(card.locator(".lv-selection")).toContainText(
    "2 source rows selected",
  );
  await rows
    .first()
    .getByRole("button")
    .click({ modifiers: ["Shift"] });
  await button("Share").click();
  const share = page.getByRole("dialog", { name: "Share live view" });
  await expect(share).toContainText("heater.csv");
  await expect(share).not.toContainText("excluded.csv");
  const directory = await mkdtemp(join(tmpdir(), "live-view-"));
  const path = join(directory, "view.html");
  const reader = await browser.newPage({
    viewport: { width: 1000, height: 820 },
  });
  reader.on("pageerror", (e) => errors.push(e.message));
  reader.on("request", (req) => {
    if (req.url().startsWith("http")) errors.push(req.url());
  });
  try {
    const download = page.waitForEvent("download", { timeout: 15000 });
    await button("Download HTML", share).click();
    await (await download).saveAs(path);
    const html = await readFile(path, "utf8");
    expect(html).not.toContain("Notes for my own use only");
    expect(html).not.toContain("excluded.csv");
    await reader.goto(pathToFileURL(path).href);
    const records = reader.locator(".lv-table tbody tr");
    await expect(records.last()).toContainText("-0.2");
    await expect(records.last()).toHaveAttribute("data-chosen", "true");
    await reader.locator("[data-point]").first().locator("circle").click();
    await expect(records.first()).toHaveAttribute("data-chosen", "true");
    await expect(rows.last()).toHaveAttribute("data-chosen", "true");
    await button("Reset view", reader).click();
    await expect(records.last()).toHaveAttribute("data-chosen", "true");
    await expect(button("Add panel", reader)).toHaveCount(0);
    await reader.setViewportSize({ width: 390, height: 840 });
    await expect
      .poll(() => reader.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
  } finally {
    await reader.close();
    await rm(directory, { recursive: true, force: true });
  }
  await button("Clear selection").click();
  await button("Trace Trials").click();
  await expect(
    page.locator('[data-region-id="' + dataset + '"]'),
  ).toBeInViewport();
  const plot = page.locator('[data-plot-id="' + id + '"]');
  await plot.hover();
  await button("Investigate", plot).click();
  const dialog = page.getByRole("dialog", { name: "Investigation" });
  await button("Pin to canvas", dialog).click();
  const live = page.locator(".lv-card").last();
  await expect(live.locator(".surf-result")).toContainText("18 W");
  await button("Add panel", live).click();
  await live.getByLabel("Source").selectOption(power);
  await button("Save panel", live).click();
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  await live.getByLabel("Probe supply", { exact: true }).press("End");
  await expect(live.locator(".surf-result")).toContainText("50 W");
  await expect(live.locator(".lv-reading strong")).toHaveText("50 W");
  await button("Reset preview", live).click();
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  const saved = await read();
  await button("Focus workspace", page).click();
  await button("Candidates", page).click();
  await button("Trade space", page).click();
  const boost = saved.contexts.find((c) => c.label === "Boost").id;
  const mapPoint = live.locator(
    '.surf-chart [data-candidate-mark="' + boost + '"]',
  );
  const responsePoint = plot
    .locator('[data-candidate-mark="' + boost + '"]')
    .first();
  await expect(mapPoint).toHaveAttribute("data-status", "failed");
  await mapPoint.hover();
  await expect(responsePoint).toHaveAttribute("aria-pressed", "true");
  await mapPoint.click();
  await expect(page.getByLabel("Selected candidate")).toHaveValue(boost);
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  await button("Close candidate shelf", page).click();
  await expect(mapPoint).toHaveCount(0);
  // Leave a separate local probe on the saved page throughout the trial.
  await live.getByLabel("Probe supply", { exact: true }).press("End");
  await expect(live.locator(".lv-reading strong")).toHaveText("50 W");
  await button("Explore", page).click();
  await button("Explore supply", page).click();
  const trial = page.locator(".focus-trial");
  const value = trial.getByLabel("Exploration value supply");
  await value.fill("16");
  await value.press("Enter");
  await expect(live.locator(".surf-result")).toContainText("32 W");
  await expect(live.locator(".lv-reading strong")).toHaveText("32 W");
  await live.getByLabel("Probe supply", { exact: true }).press("End");
  await expect(live.locator(".lv-trial")).toHaveText("View probe");
  await expect(live.locator(".lv-reading strong")).toHaveText("50 W");
  await expect(value).toHaveValue("16");
  await button("Reset preview", live).click();
  await expect(live.locator(".lv-trial")).toHaveText("Trial");
  await expect(live.locator(".lv-reading strong")).toHaveText("32 W");
  await button("Add input", trial).click();
  await button("Add resistance", trial).click();
  const resistance = trial.getByLabel("Exploration value resistance");
  await resistance.fill("10");
  await resistance.press("Enter");
  await button("Vary supply in trial", trial).click();
  await expect(live.locator(".surf-result")).toContainText("25.6 W");
  await expect(live.locator(".lv-reading strong")).toHaveText("25.6 W");
  await button("Set reference", trial).click();
  await live.getByLabel("Probe supply", { exact: true }).press("End");
  await button("Use map point", live).click();
  await expect(value).toHaveValue("20");
  await expect(trial.locator(".tv-readings")).toContainText("40 W");
  await expect(live.locator(".lv-reading strong")).toHaveText("40 W");
  // A temporary peek shows the accepted scenario, even with an independent
  // reference and several trial inputs. Release restores the exact trial.
  const peek = button("Hold to compare with baseline", trial);
  await peek.focus();
  await page.keyboard.down("Space");
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  await expect(live.locator(".surf-result")).toContainText("18 W");
  await expect(value).toHaveValue("20");
  await page.keyboard.up("Space");
  await expect(live.locator(".lv-reading strong")).toHaveText("40 W");
  await expect(live.locator(".surf-result")).toContainText("40 W");
  expect(await read()).toEqual(saved);
  await button("Recall design", trial).click();
  await expect(live.locator(".lv-reading strong")).toHaveText("25.6 W");
  await button("Cancel", trial).click();
  await expect(live.locator(".lv-reading strong")).toHaveText("50 W");
  await button("Use map point", live).click();
  await expect(value).toHaveValue("20");
  await expect(trial.locator(".tv-readings")).toContainText("50 W");
  await button("Cancel", trial).click();
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  expect(await read()).toEqual(saved);
  await button("Focus workspace", page).click();
  // Standard worksheet previews and Focus both drive pinned live readings.
  await plot.hover();
  await button("Explore supply on plot", plot).click();
  const standard = page.locator(".er-exploration-controls");
  const field = standard.getByLabel("Exploration value supply");
  await field.fill("16");
  await field.press("Enter");
  await expect(live.locator(".lv-reading strong")).toHaveText("32 W");
  await button("Hold to compare with baseline", standard).focus();
  await page.keyboard.down("Enter");
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  await page.keyboard.up("Enter");
  await expect(live.locator(".lv-reading strong")).toHaveText("32 W");
  await button("Cancel", standard).click();
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  // A manual source edit must update the pinned view and the independent
  // measurement query together. Undo restores both without losing the pin.
  await button("Trace power", live).click();
  const sourceEquation = page.locator('[data-region-id="' + power + '"]');
  await expect(sourceEquation).toBeInViewport();
  await sourceEquation.click({ button: "right", position: { x: 390, y: 22 } });
  await page
    .getByRole("menuitem", { name: "Edit equation", exact: true })
    .click();
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await editor.fill("power = supply * current * 0.5");
  await editor.press("Enter");
  await editor.press("Escape");
  await expect(live.locator(".lv-reading strong")).toHaveText("9 W");
  await expect(rows.last()).toContainText("15.8");
  await button("Undo", page).click();
  await expect(live.locator(".lv-reading strong")).toHaveText("18 W");
  await expect(rows.last()).toContainText("-0.2");
  await button("Undo", page).click();
  await expect(live.locator(".lv-reading")).toHaveCount(0);
  await expect
    .poll(async () => (await read()).regions.filter((r) => r.liveView).length)
    .toBe(2);
  await button("Undo", page).click();
  await expect(page.locator(".lv-card")).toHaveCount(1);
  await expect.poll(async () => (await read()).plots[0].study).toBeUndefined();
  expect(errors).toEqual([]);
  await page.close();

  const pair = new RegionSession();
  pair.write(pair.create({ x: 45, y: 80 }), "length = 2 m");
  pair.write(pair.create({ x: 45, y: 170 }), "width = 3 m");
  const selected = await openCanvasPage(browser, {
    storage: legacyWorkspace(pair.state, []),
    viewport: { width: 838, height: 960 },
  });
  pair.dispose();
  const inputs = selected.page.locator('.er-region[data-kind="quantity"]');
  await inputs.first().click();
  await inputs.last().click({ modifiers: ["Shift"] });
  await button("Create live view", selected.page).click();
  await expect(selected.page.locator(".lv-reading strong")).toHaveText([
    "2 m",
    "3 m",
  ]);
  await button("Undo", selected.page).click();
  await expect(selected.page.locator(".lv-card")).toHaveCount(0);
  await expect(inputs).toHaveCount(2);
  expect(selected.errors).toEqual([]);
  await selected.page.close();

  const large = new RegionSession();
  const source = large.importData(
    "run.csv",
    [
      "time [s],power [W]",
      ...Array.from({ length: 16000 }, (_, i) => i + "," + (i % 70)),
    ].join("\n"),
    { x: 1340, y: 110 },
  );
  large.createLiveView(
    {
      title: "Sweep",
      width: 870,
      height: 600,
      columns: 2,
      panels: [
        { kind: "scatter", id: "points", query: { source } },
        { kind: "table", id: "records", query: { source } },
        { kind: "line", id: "path", query: { source } },
        { kind: "bar", id: "bars", query: { source } },
      ],
    },
    { x: 100, y: 85 },
  );
  const dense = await openCanvasPage(browser, {
    storage: legacyWorkspace(large.state, []),
  });
  large.dispose();
  const panel = dense.page.locator('[data-panel="points"]');
  await expect(dense.page.locator('[data-dense-count="16000"]')).toHaveCount(3);
  const chart = panel.locator(".lv-chart svg");
  expect(await chart.locator("*").count()).toBeLessThan(60);
  await chart.press("End");
  await chart.press("Enter");
  await expect(panel.locator(".lv-point")).toContainText("Row 16000");
  const last = dense.page.locator(
    '[data-calculated-row="15999"][data-chosen="true"]',
  );
  await button("Show selection", dense.page).click();
  await expect(last).toHaveCount(1);
  await chart.press("Home");
  await expect(panel.locator(".lv-point")).toContainText("Row 1 ");
  // Use the focused point's actual coordinates to exercise pointer hit testing.
  const dot = await chart.locator(".lv-probe").boundingBox();
  await dense.page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await button("Show selection", dense.page).click();
  await expect(
    dense.page.locator('tr[data-calculated-row="0"]'),
  ).toHaveAttribute("data-chosen", "true");
  expect(dense.errors).toEqual([]);
});
console.log(
  "Canvas composition, unit-aware prediction, linked chart selection, persistence and pinned investigation Undo pass.",
);
