import { launchBrowser } from "../../../scripts/browser.mjs";
import { startWriting } from "./browser-workspace.mjs";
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
  const source = ["a = 3", "b = 2", "c = a*b", "d = c*2", "d >= 12", "c < 5"];
  for (const text of source) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const rows = page.locator(".er-region[data-region-id]");
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (let i = 0; i < source.length; i++)
    await rows
      .nth(i)
      .click({ position: { x: 400, y: 25 }, modifiers: i ? ["Shift"] : [] });
  await page
    .getByRole("toolbar", { name: "Canvas selection" })
    .getByRole("button", { name: "Arrange calculation" })
    .click();
  await button("Collapse canvas group").click();
  const summary = page.getByRole("region", { name: "Calculation summary" });
  await expect(summary.locator("[data-summary-row]")).toHaveText([
    "a3",
    "b2",
    "d12",
  ]);
  await expect(summary).toContainText("1 passed · 1 failed");
  await button("Show work").click();
  await button("Edit calculation sections").click();
  await button("Important row: b = 2").click();
  await button("Important row: c = a*b").click();
  await page
    .getByLabel("Description for c = a*b", { exact: true })
    .fill("Subtotal");
  await button("Apply").click();
  await button("Collapse canvas group").click();
  await expect(summary.locator("[data-summary-row]")).toHaveText([
    "b2",
    "Subtotal6",
  ]);
  await button("Show work").click();
  await expect(rows.first()).toBeVisible();
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}
