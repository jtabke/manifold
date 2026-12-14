import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { heater } from "./visualization-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const { session, id, resistance } = heater();
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1320, height: 910 },
  });
  const plot = page.locator('[data-plot-id="' + id + '"]');
  const editor = page.getByRole("dialog", { name: "Investigation" });
  const button = (name, root = editor) =>
    root.getByRole("button", { name, exact: true });
  const open = async () => {
    await plot.hover();
    await button("Investigate", plot).click();
    await expect(button("Design map")).toHaveAttribute("aria-pressed", "true");
  };
  const view = async () => (await readWorkspace(page)).page;
  const map = editor.getByRole("img", {
    name: "Design map of power against supply and resistance",
  });
  const result = editor.locator(".surf-result");
  const field = (name) => editor.getByLabel(name, { exact: true });
  const change = async (name, value) => {
    await field(name).fill(value);
    await field(name).press("Enter");
  };
  await open();
  const before = await view();
  await expect(map).toBeVisible();
  await expect(editor.locator("[data-isoline]")).toHaveCount(4);
  await expect(editor.locator("[data-study-failed]")).toHaveCount(1);
  await expect(result).toHaveText("18 WPass");
  await change("Samples per axis", "0");
  await expect(editor.getByRole("alert")).toContainText("2 to 100");
  await expect(button("Save investigation")).toBeDisabled();
  await change("Samples per axis", "13");
  await expect(editor).toContainText("169 samples");
  await field("Contours").uncheck();
  await expect(editor.locator("[data-isoline]")).toHaveCount(0);
  await field("Contours").check();
  await change("Contour levels", "10,10");
  await expect(button("Save investigation")).toBeDisabled();
  await change("Contour levels", "12, 24");
  await expect(editor.locator("[data-isoline]")).toHaveCount(2);
  await expect(editor.locator('[data-isoline="24"]')).toHaveAttribute(
    "d",
    /^M/,
  );
  const rect = await map.boundingBox();
  await page.mouse.click(
    rect.x + (rect.width * 2) / 3,
    rect.y + rect.height / 2,
  );
  await expect(result).toHaveText("32 WFail");
  const cut = editor.locator('[data-section="y"] path').nth(1);
  const first = await cut.getAttribute("d");
  await field("Probe resistance").press("End");
  await expect(result).toHaveText("21.33333 WPass");
  await field("Probe supply").press("Home");
  await expect(result).toHaveText("5.333333 WPass");
  await expect(editor.locator('[data-section="y"] span').first()).toHaveText(
    "16",
  );
  expect(first).toContain("M");
  await button("Reset probe").click();
  await expect(result).toHaveText("18 WPass");
  await change("Exact supply", "14.5");
  await expect(result).toHaveText("26.28125 WFail");
  await change("X minimum", "4");
  await change("Y maximum", "16");
  await field("Probe supply").press("End");
  await field("Probe resistance").press("Home");
  await expect(result).toHaveText("100 WFail");
  await page.setViewportSize({ width: 390, height: 750 });
  await expect(button("Save investigation")).toBeInViewport();
  expect(
    await editor
      .locator(".iv-scroll")
      .evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1320, height: 910 });
  expect(await view()).toEqual(before);
  await button("Save investigation").click();
  const surface = {
    input: resistance,
    xRange: [4, 20],
    yRange: [4, 16],
    resolution: 13,
    point: [20, 4],
    contours: true,
    levels: [12, 24],
  };
  await expect
    .poll(async () => (await view()).plots[0].study)
    .toEqual({ surface });
  const saved = await view();
  expect(saved.regions).toEqual(before.regions);
  expect(saved.contexts).toEqual(before.contexts);
  await button("Undo", page).click();
  await expect.poll(view).toEqual(before);
  await button("Redo", page).click();
  await expect.poll(view).toEqual(saved);
  await page.reload();
  await open();
  await expect(result).toHaveText("100 WFail");
  await expect(field("Contour levels")).toHaveValue("12, 24");
  await button("Remove investigation").click();
  await expect.poll(async () => (await view()).plots[0].study).toBeUndefined();
  expect(errors).toEqual([]);
});
console.log(
  "Design map, linked probe sections, resolution, contour layers, keyboard, Undo and reload pass.",
);
