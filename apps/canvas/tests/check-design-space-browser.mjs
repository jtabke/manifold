import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { heater } from "./visualization-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const { session: s, id } = heater();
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
  await expect(editor.locator(".ds-rank").first()).toContainText("8 W");
  await field("Map case").selectOption("0");
  await expect(editor).toContainText("6 pass in view");
  const grid = editor.locator(".ds-grid");
  await grid.press("End");
  await expect(button("Keep as design")).toHaveCount(0);
  await expect(editor.getByLabel("Selected design")).toContainText("Failed");
  await editor.locator(".ds-rank").first().click();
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
  await expect(editor).toContainText("3 / 25 meet all selected checks");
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
  await live.locator(".ds-grid").press("End");
  await expect(live.locator(".lv-selection")).toContainText("20 V");
  await button("Reset preview", live).click();
  await expect(live.locator(".lv-selection")).toHaveCount(0);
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
  expect(errors).toEqual([]);
});
console.log(
  "Design space search, stress case, ranking, Keep, Undo, pin and mobile layout passed.",
);
