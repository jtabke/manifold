import { launchBrowser } from "../../../scripts/browser.mjs";
import { readWorkspace, startWriting } from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";

const browser = await launchBrowser(chromium);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1050 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  await startWriting(page);
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  const source = [
    "F = 12500 N",
    "b = 20.0 mm",
    "t = 9.90 mm",
    "A = b*t",
    "stress = F/A",
    "factor = (150 MPa)/stress",
  ];
  const descriptions = [
    "Applied force",
    "Width",
    "Thickness",
    "Section area",
    "Axial stress",
    "Safety factor",
  ];
  for (const text of source) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const rows = page.locator(".er-region[data-region-id]");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(rows).toHaveCount(6);
  await button("Display options for A").click();
  await page.getByRole("textbox", { name: "Display unit" }).fill("mm^2");
  await button("Apply").click();
  for (let i = 0; i < 6; i++)
    await rows
      .nth(i)
      .click({ position: { x: 400, y: 25 }, modifiers: i ? ["Shift"] : [] });
  await page
    .getByRole("toolbar", { name: "Canvas selection" })
    .getByRole("button", { name: "Arrange calculation" })
    .click();
  const setup = button("Edit calculation sections");
  await setup.click();
  const dialog = page.getByRole("dialog", { name: "Calculation setup" });
  await dialog.getByLabel("Calculation name").fill("Axial stress");
  await dialog.getByLabel("Section 1 name").fill("Loading and dimensions");
  await dialog.getByLabel("Section 2 name").fill("Geometry");
  await button("Add section before stress = F/A").click();
  await dialog.getByLabel("Section 3 name").fill("Stress check");
  for (const [i, text] of source.entries())
    await dialog
      .getByLabel(`Description for ${text}`, { exact: true })
      .fill(descriptions[i]);
  await button("Apply").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".er-calculation-description")).toHaveText(
    descriptions,
  );
  await expect(rows.nth(4).locator("[data-result-for]")).toContainText(
    "63.13 MPa",
  );
  await expect(rows.nth(5).locator("[data-result-for]")).toContainText("2.376");
  const spread = (selector, edge) =>
    rows.locator(selector).evaluateAll((nodes, key) => {
      const coords = nodes.map((node) => node.getBoundingClientRect()[key]);
      return coords.length > 1
        ? Math.max(...coords) - Math.min(...coords)
        : Infinity;
    }, edge);
  await expect
    .poll(() => spread(".er-math-line > math > mrow > mo", "left"))
    .toBeLessThan(1);
  await expect
    .poll(() => spread(".er-quantity-number > span", "right"))
    .toBeLessThan(1);
  await expect.poll(() => spread(".er-inline-unit", "left")).toBeLessThan(1);
  await expect
    .poll(() => spread("[data-literal-pad] + mrow mn", "right"))
    .toBeLessThan(1);
  const top = async () => (await rows.nth(4).boundingBox()).y;
  const before = await top();
  await button("Collapse section Geometry").click();
  await expect(rows.nth(3)).toBeHidden();
  await expect.poll(top).toBeLessThan(before - 40);
  await expect(rows.nth(4).locator("[data-result-for]")).toContainText(
    "63.13 MPa",
  );
  await button("Undo").click();
  await expect(rows.nth(3)).toBeVisible();
  await button("Collapse section Geometry").click();
  await button("Collapse section Loading and dimensions").click();
  await button("Collapse section Stress check").click();
  await expect(page.locator(".er-region[data-region-id]:visible")).toHaveCount(
    0,
  );
  await readWorkspace(page);
  await page.reload();
  await expect(page.locator(".cs-group-head > b")).toHaveText("Axial stress");
  await button("Expand section Stress check").click();
  await expect(rows.nth(4)).toContainText("Axial stress");
  await expect(rows.nth(3)).toBeHidden();
  await button("Expand section Geometry").click();
  await button("Expand section Loading and dimensions").click();
  await setup.click();
  await button("Merge up: Stress check into Geometry").click();
  await button("Cancel").click();
  await expect(button("Collapse section Stress check")).toBeVisible();
  await setup.click();
  await button("Merge up: Stress check into Geometry").click();
  await button("Apply").click();
  await expect(button("Collapse section Stress check")).toHaveCount(0);
  await expect(page.locator(".er-calculation-description")).toHaveText(
    descriptions,
  );
  // Following a pinned result temporarily reveals its folded section without
  // making a document edit or replacing the user's saved fold state.
  await rows.nth(3).click({ position: { x: 8, y: 20 } });
  await page.keyboard.press("Control+k");
  await page
    .getByRole("textbox", { name: "Search commands" })
    .fill("Pin in Results");
  await button("Pin in Results").click();
  await button("Collapse section Geometry").click();
  await expect(rows.nth(3)).toBeHidden();
  const revision = (await readWorkspace(page)).document.sequence;
  await page.locator(".er-pinned-reading").first().click();
  await expect(rows.nth(3)).toBeVisible();
  await button("Return to canvas").click();
  await expect(rows.nth(3)).toBeHidden();
  expect((await readWorkspace(page)).document.sequence).toBe(revision);
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}
