import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { heater } from "./visualization-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const { session: s, id, current, resistance } = heater();
  const extra = s.create({ x: 12, y: 770 });
  s.write(extra, "current <= 1.2 A");
  const max = s.create({ x: 12, y: 840 });
  s.write(max, "ceiling = 24 W");
  s.write(
    s.state.regions.find((r) => r.text === "power <= 24 W").id,
    "power <= ceiling",
  );
  const storage = legacyWorkspace(s.state, []);
  s.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1440, height: 950 },
  });
  const editor = page.getByRole("dialog", { name: "Investigation" });
  const plot = page.locator('[data-plot-id="' + id + '"]');
  const button = (name, root = editor) =>
    root.getByRole("button", { name, exact: true });
  const field = (name) => editor.getByLabel(name, { exact: true });
  const open = async () => {
    await plot.hover();
    await button("Investigate", plot).click();
  };
  const read = async () => (await readWorkspace(page)).page;
  await open();
  await editor.locator(".surf-coverage summary").click();
  await button("Check all").click();
  await expect(editor.locator(".surf-result")).toHaveText("18 WFail");
  await button("Design space").click();
  await expect(button("Save investigation")).toBeDisabled();
  await field("supply samples").fill("5");
  await field("resistance samples").fill("5");
  await field("supply maximum").fill("7");
  await button("Search designs").click();
  await expect(editor.getByRole("alert")).toContainText("increasing");
  await field("supply maximum").fill("20");
  await button("Add variable").click();
  await field("ceiling samples").fill("3");
  await field("Objective direction").selectOption("target");
  await field("Objective target").fill("8");
  await button("Search designs").click();
  await expect(editor).toContainText(" / 75 meet all selected checks");
  await field("Slice ceiling").press("End");
  await expect(editor.getByLabel("Selected design")).toContainText("36 W");
  await button("Edit search").click();
  await button("Fix ceiling").click();
  await field("Objective direction").selectOption("max");
  await editor.locator(".ds-setup summary").first().click();
  await field("Constant ceiling").check();
  await expect(button("Add case")).toBeDisabled();
  await field("Constant ceiling").uncheck();
  await button("Add case").click();
  await field("Case 1 name").fill("Derated");
  await field("Case 1 ceiling").fill("10");
  await button("Search designs").click();
  await expect(editor).toContainText("3 / 25 meet all selected checks");
  await expect(editor).toContainText("Derated");
  await button("Ranked").click();
  await expect(editor.locator(".ds-rank").first()).toContainText("8 W");
  await field("Map case").selectOption("0");
  await expect(editor).toContainText("6 pass in view");
  await expect(editor.locator(".ds-all-total")).toContainText(
    "3 pass all 2 cases",
  );
  const grid = editor.locator(".ds-grid");
  await button("Point").click();
  await grid.press("End");
  await expect(button("Keep as design")).toHaveCount(0);
  await expect(editor.getByLabel("Selected design")).toContainText("Failed");
  await button("Why").click();
  await expect(editor.getByLabel("Design diagnosis")).toContainText(
    "Nearest passing alternative",
  );
  await button("Inspect nearest pass").click();
  await expect(button("Keep as design")).toBeVisible();
  await button("Ranked").click();
  await editor.locator(".ds-rank").first().click();
  await button("Point").click();
  await button("What if").click();
  await expect(button("Save investigation")).toBeDisabled();
  await field("Trial value").fill("1");
  await expect(editor).toContainText("0 / 25 meet all selected checks");
  await button("Why").click();
  await expect(editor.getByLabel("Design diagnosis")).toContainText(
    "Grid conflict",
  );
  await field("Trial value").fill("24");
  await expect(editor).toContainText("6 / 25 meet all selected checks");
  await button("Discard trial").click();
  await expect(field("Map case").locator("option")).toHaveCount(3);
  await button("Point").click();
  await button("Keep as design").click();
  await field("New design name").fill("Under both limits");
  await button("Save investigation").click();
  await expect
    .poll(async () => (await read()).contexts.at(-1).label)
    .toBe("Under both limits");
  await button("Undo", page).click();
  await expect.poll(async () => (await read()).plots[0].study).toBeUndefined();
  await button("Redo", page).click();
  await expect
    .poll(async () => (await read()).plots[0].study.space.cases[0].name)
    .toBe("Derated");
  await page.reload();
  await open();
  await expect(field("Map case")).toHaveValue("0");
  await expect(editor).toContainText("6 / 25 meet all selected checks");
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(button("Save investigation")).toBeInViewport();
  expect(
    await editor
      .locator(".iv-scroll")
      .evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 950 });
  await button("Pin to canvas").click();
  const live = page.locator(".lv-card").last();
  await expect(live.locator(".ds-grid")).toBeVisible();
  await live.locator(".ds-grid").hover({ position: { x: 4, y: 4 } });
  await expect(live.getByLabel("Design readout")).toContainText("Preview #");
  await expect(live.locator(".lv-selection")).toHaveCount(0);
  await live.locator(".ds-grid").press("End");
  await expect(live.locator(".lv-selection")).toContainText("20 V");
  const beforeTrial = await read();
  await button("Focus workspace", page).click();
  const shelf = page.locator(".candidate-shelf");
  await button("Test candidates", live).click();
  await expect(shelf.getByLabel("Test conditions")).toHaveValue(id);
  await expect(shelf.locator(".ts-cases").getByText("Nominal")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Close candidate shelf", shelf).click();
  await live.getByLabel("Map case").selectOption("1");
  await button("Try point", live).click();
  await expect(shelf.locator(".ts-cases").getByText("Derated")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(shelf.getByLabel("Selected candidate")).toHaveValue("trial");
  await expect(page.getByLabel("Exploration value supply")).toHaveValue("20");
  await expect(page.locator(".ft-study")).toContainText("0/2 cases pass");
  await button("Cancel", page.locator(".focus-trial")).click();
  await button("Close candidate shelf", shelf).click();
  await button("Focus workspace", page).click();
  expect(await read()).toEqual(beforeTrial);
  await button("Reset preview", live).click();
  await expect(live.locator(".lv-selection")).toHaveCount(0);
  await button("Ranked", live).click();
  await live.locator(".ds-rank").last().click();
  await button("Keep as design", live).click();
  await live.getByLabel("New design name").fill("Kept from panel");
  await button("Save design", live).click();
  await expect
    .poll(async () => (await read()).contexts.at(-1).label)
    .toBe("Kept from panel");
  await button("Undo", page).click();
  await expect
    .poll(async () => (await read()).contexts.at(-1).label)
    .toBe("Under both limits");
  await open();
  await button("Edit search").click();
  await button("Add objective").click();
  await field("Objective 2 output").selectOption(current);
  await field("Objective 2 direction").selectOption("min");
  await button("Add objective").click();
  await field("Objective 3 output").selectOption(resistance);
  await field("Objective 3 direction").selectOption("target");
  await field("Objective 3 target").fill("10");
  await button("Add uncertain input").click();
  await field("ceiling uncertainty minimum").fill("4");
  await field("ceiling uncertainty maximum").fill("12");
  await field("Uncertainty samples").fill("32");
  await field("Uncertainty seed").fill("41");
  await button("Search designs").click();
  const scatter = editor.locator(".ds-trade-plot");
  const uncertainty = editor.getByLabel("Uncertainty at selected point");
  await button("Uncertainty").click();
  await expect(uncertainty).toContainText("16 of 32 passed");
  await button("Point").click();
  await expect(scatter).toBeVisible();
  // Both charts track an unsaved point. The held sample, Keep and
  // uncertainty continue to describe the original until a point is picked.
  const lens = editor.getByLabel("Design readout");
  await expect(button("Linked")).toHaveAttribute("aria-pressed", "true");
  await expect(grid).toBeVisible();
  const original = await lens.innerText();
  const heldPoint = await editor.getByLabel("Selected design").innerText();
  await editor.getByLabel("Show failed").check();
  const corner = { position: { x: 4, y: 4 } };
  await grid.hover(corner);
  await expect(lens).toContainText("Preview #20");
  await expect(lens).toContainText("Δ");
  await expect(editor.locator(".ds-preview-marker")).toHaveCount(2);
  expect(await editor.getByLabel("Selected design").innerText()).toBe(
    heldPoint,
  );
  await page.keyboard.press("Escape");
  await expect(editor.locator(".ds-preview-marker")).toHaveCount(0);
  expect(await lens.innerText()).toBe(original);
  await grid.click(corner);
  await expect(lens).toContainText("Held #20");
  await scatter.hover();
  await expect(lens).toContainText("Preview #");
  await expect(grid.locator(".ds-preview-marker")).toHaveCount(1);
  await editor.locator(".iv-heading").hover();
  await expect(lens).toContainText("Held #20");
  await grid.press("Escape");
  expect(await lens.innerText()).toBe(original);
  await grid.press("End");
  await button("Restore").click();
  expect(await lens.innerText()).toBe(original);
  await editor.getByLabel("Show failed").uncheck();
  await field("Map color").selectOption({ index: 1 });
  await expect(editor.locator(".ds-margin-scale")).toContainText(
    "Worst margin",
  );
  await lens.getByRole("button", { name: /Show Nominal/ }).click();
  await expect(field("Map case")).toHaveValue("0");
  await expect(editor.locator(".ds-margin-scale")).toContainText(
    "Signed margin",
  );
  await expect(editor).toContainText("6 / 25 meet all selected checks");
  await field("Map color").selectOption("");
  await field("Vertical objective").selectOption("2");
  await field("Map case").selectOption("0");
  await expect(editor).toContainText("Pareto frontier · Nominal");
  await expect(field("Vertical objective")).toHaveValue("2");
  await scatter.press("End");
  await expect(button("Keep as design")).toHaveCount(0);
  await expect(editor.getByLabel("Selected design")).toContainText(
    "Fails checks",
  );
  await field("Map case").selectOption("-1");
  await scatter.press("Home");
  await button("Set reference").click();
  await scatter.press("End");
  await expect(editor.getByLabel("Point comparison")).toContainText("B − A");
  await expect(scatter.locator(".ds-reference")).toHaveCount(1);
  await button("Swap A and B").click();
  await scatter.press("Space");
  await expect(editor.getByLabel("Selection summary")).toBeVisible();
  await button("Clear selection").click();
  const drag = async (loc, from, to) => {
    await loc.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await loc.boundingBox();
    await page.mouse.move(x + width * from, y + height * from);
    await page.mouse.down();
    await page.mouse.move(x + width * to, y + height * to, { steps: 6 });
    await page.mouse.up();
  };
  await page.keyboard.down("Shift");
  await drag(scatter, 0.01, 0.99);
  await page.keyboard.up("Shift");
  await expect(button("Clear selection")).toHaveText("Clear 3 selected");
  await button("Input map").click();
  await expect(grid.locator(".ds-brushed")).toHaveCount(1);
  await button("Brush").click();
  await drag(grid, 0.01, 0.99);
  await expect(button("Clear selection")).toHaveText("Clear 25 selected");
  await field("Map case").selectOption("0");
  const summary = editor.getByLabel("Selection summary");
  await expect(summary).toContainText("6 / 25 pass");
  await expect(summary).toContainText("3 / 25 pass");
  await field("Map case").selectOption("-1");
  await drag(grid, 0.1, 0.99);
  await expect(field("Probe supply")).toHaveValue("4");
  await button("Trade-offs").click();
  await scatter.press("Home");
  await button("Point").click();
  const selected = editor.getByLabel("Selected design").locator(".ds-tags");
  const inputs = await selected.innerText();
  await field("Map case").selectOption("0");
  await button("Refine search").click();
  await expect(field("Map case")).toHaveValue("0");
  expect(await selected.innerText()).toBe(inputs);
  await button("Refine near point").click();
  expect(await selected.innerText()).toBe(inputs);
  await expect(button("Clear selection")).toHaveText("Clear 25 selected");
  await button("Uncertainty").click();
  await expect(uncertainty).toContainText("32 passed");
  await button("Linked").click();
  await field("Map color").selectOption({ index: 1 });
  const check = await field("Map color").inputValue();
  await page.setViewportSize({ width: 390, height: 780 });
  expect(
    await editor
      .locator(".iv-scroll")
      .evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button("Save investigation").click();
  await expect
    .poll(async () => (await read()).plots[0].study.space.uncertainty?.seed)
    .toBe(41);
  const saved = (await read()).plots[0].study.space;
  expect(saved.variables.every((v) => v.samples?.length > 5)).toBeTruthy();
  expect(saved.objectives).toHaveLength(2);
  expect(saved.focus).toEqual({ view: "linked", caseIndex: 0, check });
  expect(saved.selection).toHaveLength(25);
  expect(saved.reference).toBeDefined();
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.reload();
  await open();
  await expect(scatter).toBeVisible();
  await expect(editor.getByLabel("Point comparison")).toBeVisible();
  await expect(grid).toBeVisible();
  await expect(field("Map color")).toHaveValue(check);
  await button("Point").click();
  expect(await selected.innerText()).toBe(inputs);
  await grid.press("End");
  await button("Refine near point").click();
  await button("Restore").click();
  expect(await selected.innerText()).toBe(inputs);
  await button("What if").click();
  await field("Trial value").fill("12");
  await button("Add as case").click();
  await expect(field("Map case").locator("option")).toHaveCount(4);
  await button("Edit search").click();
  await button("Use even spacing").click();
  await button("Remove objective 3").click();
  await button("Remove uncertainty for ceiling").click();
  await button("Search designs").click();
  await expect(button("Uncertainty")).toHaveCount(0);
  await expect(field("Vertical objective")).toHaveCount(0);
  expect(errors).toEqual([]);
});
console.log(
  "Design space search, stress case, ranking, Keep, Undo, pin and mobile layout passed.",
);
