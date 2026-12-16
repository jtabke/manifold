import { expect } from "@playwright/test";
import {
  openCanvasPage,
  paint,
  withCanvasBrowser,
} from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [x, y, check, narrow] = [
    "x = 125 mm",
    "y = 2*x",
    "y <= 20 cm",
    "z = 3*x",
  ].map((text, i) => {
    const id = session.create({ x: 275, y: 185 + i * 80 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  session.setEquationDisplay(y, { unit: "cm" });
  session.setEquationDisplay(narrow, { width: 140 });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1360, height: 900 },
  });
  const region = (id) => page.locator(`[data-region-id="${id}"]`).first();
  const line = (id) => region(id).locator(".er-math-line");
  const detail = (id) => region(id).locator(".er-zoom-detail");
  const state = async () => (await readWorkspace(page)).page;
  const before = await state();
  const zoom = async (direction, times) => {
    for (let i = 0; i < times; i++)
      await page
        .getByRole("button", { name: "Zoom " + direction, exact: true })
        .click();
  };
  await line(y).hover();
  await expect(detail(y)).toHaveCount(0);
  await expect(region(check)).toContainText("Not satisfied");
  await zoom("out", 10);
  await expect(region(x)).toHaveAttribute("data-zoom-input", "true");
  await expect(
    region(x).getByRole("button", { name: "Adjust x" }),
  ).toBeVisible();
  await expect(region(y)).toHaveAttribute("data-zoom-summary", "true");
  await expect(region(y)).toContainText("25 cm");
  await expect(region(check).getByRole("status")).toHaveText("Unmet");
  await expect(region(narrow)).toHaveAttribute("data-equation-display", "full");
  await page.getByRole("button", { name: /^Zoom: / }).click();
  await page
    .getByRole("group", { name: "Zoom commands" })
    .getByRole("button", { name: "100%" })
    .click();
  await expect(region(check)).toContainText("Not satisfied");
  await zoom("in", 5);
  // The zoom control can update one frame ahead of the worksheet transform.
  await expect
    .poll(() =>
      page
        .locator(".er-paper")
        .evaluate(
          (paper) => new DOMMatrixReadOnly(getComputedStyle(paper).transform).a,
        ),
    )
    .toBeCloseTo(1.05 ** 5, 4);
  await page.evaluate(() => document.fonts.ready);
  await paint(page);
  const originalBox = await line(y).boundingBox();
  await line(y).hover();
  await expect(detail(y)).toBeVisible();
  await expect(detail(y)).toContainText("125 mm");
  expect(await line(y).boundingBox()).toEqual(originalBox);
  const metrics = await detail(y).boundingBox();
  const row = await region(y).boundingBox();
  expect(metrics.x).toBeGreaterThan(originalBox.x + originalBox.width);
  expect(metrics.x + metrics.width).toBeLessThan(row.x + row.width);
  await line(x).hover();
  await expect(detail(x)).toContainText("Drives");
  await expect(detail(x)).toContainText("25 cm");
  await expect(detail(y)).toHaveCount(0);
  await line(narrow).hover();
  await expect(detail(narrow)).not.toBeVisible();
  await region(y).click({ position: { x: 2, y: 2 } });
  await page.mouse.move(0, 0);
  await expect(detail(y)).toBeVisible();
  await region(y)
    .getByRole("button", { name: "Edit y", exact: true })
    .press("Enter");
  await expect(
    page.getByLabel("Write an engineering region", { exact: true }),
  ).toHaveValue("y = 2*x");
  await expect(page.locator(".er-zoom-detail")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await state()).toEqual(before);
  expect(errors).toEqual([]);
});
console.log(
  "Worksheet zoom preserves source, editing, geometry and close-up reading units.",
);
