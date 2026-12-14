import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { heater } from "./visualization-fixture.mjs";
import { RegionSession, project } from "../src/regions/document.ts";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const select = (root, label, value) =>
  root.getByRole("combobox", { name: label, exact: true }).selectOption(value);
await withCanvasBrowser(async (browser) => {
  const { session: s, id, dataset, power } = heater();
  const supply = s.state.plots[0].input;
  const query = {
    source: dataset,
    model: { column: 0, input: supply, output: power },
    derive: [
      { name: "Lower", formula: "0.9*c2" },
      { name: "Upper", formula: "1.1*c2" },
    ],
  };
  for (const r of s.state.regions) {
    const { x, y } = s.state.layout[r.id];
    s.move(r.id, { x: x + 1090, y });
  }
  s.move(id, { x: 1150, y: 790 });
  s.createLiveView(
    {
      title: "Heater study",
      width: 1020,
      height: 850,
      columns: 2,
      panels: [
        { id: "reading", kind: "value", source: power, title: "Power" },
        { id: "input", kind: "value", source: supply, title: "Supply" },
        { id: "target", kind: "plot", source: id, title: "Design point" },
        { id: "measure", kind: "table", query, title: "Measurements" },
      ],
    },
    { x: 45, y: 55 },
  );
  const storage = legacyWorkspace(s.state, []);
  s.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1440, height: 1100 },
    timeout: 6500,
  });
  const card = page.locator(".lv-card");
  const target = card.getByLabel("Target power", { exact: true });
  const powerValue = card.locator('[data-panel="reading"] .lv-reading strong');
  const inputValue = card.locator('[data-panel="input"] .lv-reading strong');
  const actual = async () =>
    project((await readWorkspace(page)).page).solved.values.get("power").value;
  await button(card, "Edit panel Design point").click();
  await select(card, "Display", "goal");
  await button(card, "Save panel").click();
  await expect(target).toHaveValue("18");
  await target.fill("1000");
  await expect(card.getByRole("alert")).toContainText("No solution");
  await expect(button(card, "Apply supply")).toBeDisabled();
  await target.fill("32");
  await expect(inputValue).toHaveText("16 V");
  await expect(powerValue).toHaveText("32 W");
  await expect(card.locator(".gs-checks [data-pass=false]")).toContainText(
    "not met",
  );
  expect(await actual()).toBe(18);
  await button(card, "Reset target").click();
  await expect(powerValue).toHaveText("18 W");
  const slider = card.getByRole("slider", { name: "Drag target for power" });
  const b = await slider.boundingBox();
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.65, b.y + b.height * 0.4, {
    steps: 4,
  });
  await page.mouse.up();
  const dragged = Number(await target.inputValue());
  expect(dragged).toBeGreaterThan(30);
  await slider.press("ArrowUp");
  expect(Number(await target.inputValue())).toBeGreaterThan(dragged);
  expect(await actual()).toBe(18);
  await target.fill("32");
  await button(card, "Apply supply").click();
  await expect.poll(actual).toBe(32);
  await button(page, "Undo").click();
  await expect.poll(actual).toBe(18);
  await expect(powerValue).toHaveText("18 W");
  await button(card, "Arrange panel Measurements").click();
  await button(card, "Duplicate panel Measurements").click();
  await button(card, "Edit panel Measurements").last().click();
  await card.getByLabel("Panel title").fill("Model and trials");
  await select(card, "Display", "custom");
  await card.getByLabel("Layer 1 name").fill("Measured");
  await button(card, "Add layer").click();
  await select(card, "Layer 2 Y", "2");
  await card.getByLabel("Layer 2 name").fill("Predicted");
  await expect(card.locator(".lv-preview .cv-legend")).toContainText(
    "Predicted",
  );
  await button(card, "Move layer 2 up").click();
  await expect(card.getByLabel("Layer 1 mark")).toHaveValue("line");
  // A changing range must join both endpoints. At the high end of the
  // final segment the midpoint of the two bounds is the model prediction.
  await select(card, "Layer 1 mark", "area");
  await select(card, "Layer 1 Y", "3");
  await select(card, "Layer 1 Y end", "4");
  const band = card.locator(
    '.lv-preview [data-layer="0"] [data-point="3"] path',
  );
  const inside = await band.evaluate((path) => {
    const point = path
      .closest("svg")
      .querySelector('[data-layer="1"] [data-point="3"] circle');
    return path.isPointInFill(
      new DOMPoint(point.cx.baseVal.value - 1, point.cy.baseVal.value),
    );
  });
  expect(inside).toBe(true);
  await select(card, "Layer 1 Y", "2");
  await select(card, "Layer 1 mark", "rule");
  await select(card, "Layer 1 X end", "");
  await select(card, "Layer 1 Y end", "");
  await button(card, "Save panel").click();
  await expect(card.getByRole("alert")).toContainText("end column");
  await select(card, "Layer 1 mark", "line");
  await button(card, "Save panel").click();
  const chart = card.locator(".cv-visual svg[tabindex]");
  await expect(card.locator('[data-layer="1"] [data-point]')).toHaveCount(3);
  await expect(card.locator('[data-layer="0"] [data-point]')).toHaveCount(4);
  // Rendering precedes the asynchronous save. Verify the committed panel
  // before reloading so the test restores this edit even on a busy host.
  await expect
    .poll(async () =>
      (await readWorkspace(page)).page.regions
        .find((r) => r.liveView)
        ?.liveView.panels.find((p) => p.title === "Model and trials")
        ?.visual?.layers.map((layer) => layer.mark),
    )
    .toEqual(["line", "point"]);
  await page.reload();
  await expect(target).toHaveValue("18");
  await target.fill("32");
  await chart.press("End");
  await chart.press("Enter");
  const rows = card.locator(".lv-table tbody tr");
  await expect(rows.last()).toHaveAttribute("data-chosen", "true");
  await expect(powerValue).toHaveText("32 W");
  await button(card, "Reset target").click();
  await expect(powerValue).toHaveText("18 W");
  await chart.press("ArrowDown");
  await chart.press("Home");
  await chart.press("Shift+Enter");
  await expect(rows.first()).toHaveAttribute("data-chosen", "true");
  await expect(rows.last()).toHaveAttribute("data-chosen", "true");
  const dir = await mkdtemp(join(tmpdir(), "visual-goal-"));
  const reader = await browser.newPage({
    viewport: { width: 390, height: 820 },
  });
  reader.on("pageerror", (e) => errors.push(e.message));
  reader.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  try {
    await button(card, "Share").click();
    const download = page.waitForEvent("download");
    await button(page, "Download HTML").click();
    const path = join(dir, "view.html");
    await (await download).saveAs(path);
    await reader.goto(pathToFileURL(path).href);
    await expect(reader.locator(".cv-legend")).toContainText("Predicted");
    await reader.getByLabel("Target power", { exact: true }).fill("32");
    await expect(reader.locator(".lv-reading strong").first()).toHaveText(
      "32 W",
    );
    await expect(button(reader, "Apply supply")).toHaveCount(0);
    await button(reader, "Reset view").click();
    await expect(reader.locator(".lv-reading strong").first()).toHaveText(
      "18 W",
    );
    expect(
      await reader.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  } finally {
    await reader.close();
    await rm(dir, { recursive: true, force: true });
  }
  expect(errors).toEqual([]);
  await page.close();

  const parabola = new RegionSession();
  const a = parabola.create({ x: 20, y: 44 });
  parabola.write(a, "x = 1");
  const y = parabola.create({ x: 20, y: 138 });
  parabola.write(y, "y = x^2");
  const plot = parabola.addPlot(y, a);
  parabola.configurePlot(plot, {
    low: -5,
    high: 5,
    view: {},
    extraOutputs: [],
  });
  const second = await openCanvasPage(browser, {
    storage: legacyWorkspace(parabola.state, []),
  });
  parabola.dispose();
  const other = second.page;
  await other.locator("[data-plot-id]").first().hover();
  await button(other, "Goal seek").click();
  const dialog = other.getByRole("dialog", { name: "Goal seek" });
  await dialog.getByLabel("Target y", { exact: true }).fill("9");
  await expect(dialog.locator(".gs-roots button")).toHaveCount(2);
  await dialog.locator(".gs-roots button").first().click();
  await expect(dialog.locator(".gs-controls strong")).toContainText("-3");
  await button(dialog, "Apply x").click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(
      async () =>
        project((await readWorkspace(other)).page).solved.values.get("x").value,
    )
    .toBe(-3);
  await button(other, "Undo").click();
  await expect
    .poll(
      async () =>
        project((await readWorkspace(other)).page).solved.values.get("x").value,
    )
    .toBe(1);
  expect(second.errors).toEqual([]);
});
console.log(
  "Goal seeking, branch choice, drag, checks, manual layered chart composition, linked rows, Undo and offline exploration pass.",
);
