import { launchBrowser } from "../../../scripts/browser.mjs";
import { startWriting } from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";

const browser = await launchBrowser(chromium);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1050 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  await startWriting(page);
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  const rows = page.locator(".er-region[data-region-id]");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const selection = () =>
    editor.evaluate((node) =>
      node.value.slice(node.selectionStart, node.selectionEnd),
    );
  const source = ["a = 12", "b = 7", "total = a*b"];
  for (const text of source) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  for (let i = 0; i < 3; i++)
    await rows
      .nth(i)
      .click({ position: { x: 400, y: 25 }, modifiers: i ? ["Shift"] : [] });
  await page
    .getByRole("toolbar", { name: "Canvas selection" })
    .getByRole("button", { name: "Arrange calculation" })
    .click();
  await rows.first().locator(".er-math-line").dblclick();
  await editor.press("End");
  await editor.press("Tab");
  await expect(editor).toHaveValue(source[1]);
  expect(await selection()).toBe("7");
  await page.keyboard.insertText("10");
  await editor.press("Shift+Tab");
  await expect(editor).toHaveValue(source[0]);
  expect(await selection()).toBe("12");
  await expect(rows.nth(2).locator("[data-result-for]")).toContainText("120");
  await editor.press("Enter");
  await expect(editor).toHaveValue("");
  const y = async (locator) => (await locator.boundingBox()).y;
  await expect
    .poll(
      async () =>
        (await y(editor)) > (await y(rows.first())) &&
        (await y(editor)) < (await y(rows.nth(1))),
    )
    .toBe(true);
  await editor.fill(`scale = 4${" ".repeat(5000)}`);
  await editor.press("Enter");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(/scale = 4/);
  await editor.fill("scale = 4");
  await editor.press("Enter");
  await expect(editor).toHaveValue("");
  await editor.press("Escape");
  await expect(rows).toHaveCount(4);
  await button("Collapse section Inputs").click();
  await expect(rows.filter({ hasText: "scale" })).toBeHidden();
  await button("Undo").click();
  await expect(rows.filter({ hasText: "scale" })).toBeVisible();
  await button("Undo").click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2).locator("[data-result-for]")).toContainText("120");
  await button("Undo").click();
  await expect(rows.nth(2).locator("[data-result-for]")).toContainText("84");
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}
