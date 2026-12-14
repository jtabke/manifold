import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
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
  await button("Undo", page).click();
  await expect(live.locator(".lv-reading")).toHaveCount(0);
  await expect
    .poll(async () => (await read()).regions.filter((r) => r.liveView).length)
    .toBe(2);
  await button("Undo", page).click();
  await expect(page.locator(".lv-card")).toHaveCount(1);
  await expect.poll(async () => (await read()).plots[0].study).toBeUndefined();
  expect(errors).toEqual([]);
});
console.log(
  "Canvas composition, unit-aware prediction, linked chart selection, persistence and pinned investigation Undo pass.",
);
