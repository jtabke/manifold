import { launchBrowser } from "../../../scripts/browser.mjs";
import { startWriting } from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";
const browser = await launchBrowser(chromium);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1050 },
  });
  page.setDefaultTimeout(6000);
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  await startWriting(page);
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  for (const text of ["length = 3 m", "span = 2*length", "Measured on site"]) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const rows = page.locator(".er-region[data-region-id]");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(rows).toHaveCount(3);
  const note = await rows.nth(2).getAttribute("data-region-id");
  for (let i = 0; i < 2; i++)
    await rows
      .nth(i)
      .click({ position: { x: 400, y: 25 }, modifiers: i ? ["Shift"] : [] });
  await page
    .getByRole("toolbar", { name: "Canvas selection" })
    .getByRole("button", { name: "Arrange calculation" })
    .click();
  await button("Edit calculation sections").click();
  await button("Add narrative").click();
  const dialog = page.getByRole("dialog", { name: "Calculation setup" });
  await dialog
    .getByRole("combobox", { name: "Kind" })
    .selectOption("conclusion");
  const text = dialog.getByLabel("Narrative text 1");
  await text.fill("The span is ");
  await text.press("End");
  await dialog.getByLabel("Insert value").selectOption({ label: "span" });
  await dialog.getByLabel("Link source").selectOption(note);
  await expect(dialog.locator(".er-narrative-value")).toContainText("6 m");
  await button("Apply").click();
  const block = rows.nth(1).locator('[data-narrative="conclusion"]');
  await expect(block).toContainText("The span is 6 m");
  await expect(block.getByRole("button")).toContainText("Measured on site");
  await button("Undo").click();
  await expect(block).toHaveCount(0);
  await button("Redo").click();
  await expect(block).toBeVisible();
  await rows.first().locator(".er-math-line").dblclick();
  await editor.fill("length = 4 m");
  await editor.press("Tab");
  await editor.press("Escape");
  await expect(block).toContainText("The span is 8 m");
} finally {
  await browser.close();
}
