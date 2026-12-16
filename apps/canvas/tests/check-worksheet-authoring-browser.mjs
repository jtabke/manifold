import { launchBrowser } from "../../../scripts/browser.mjs";
import { startWriting } from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";

const browser = await launchBrowser(chromium);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.setDefaultTimeout(6000);
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  await startWriting(page);
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  const preview = page.locator("#er-authoring-preview");
  const options = page.locator("#er-completions");
  await writer.fill("length_a = 3 m");
  await writer.press("Enter");
  await writer.fill("length_b = leng");
  await expect(options).toContainText("length_a");
  await expect(options).toContainText("3 m");
  await expect(preview).toContainText("Column 12");
  await writer.press("Tab");
  await expect(writer).toHaveValue("length_b = length_a");
  await expect(writer).toBeFocused();
  await writer.pressSequentially(" + 5 ");
  await expect(preview).toContainText("compatible with m");
  await expect(options).toContainText("millimetre");
  await expect(options).not.toContainText("kilogram");
  await writer.press("ArrowDown");
  await writer.press("Tab");
  await expect(writer).toHaveValue("length_b = length_a + 5 mm");
  await expect(preview).toContainText("3.005 m");
  await expect(preview.locator("math")).toBeVisible();
  await expect(page.locator('[data-result-for="length_b"]')).toHaveCount(0);
  await writer.fill("length_b = length_a / (1 + 1)");
  await expect(preview.locator("mfrac")).toBeVisible();
  await expect(preview).toContainText("1.5 m");
  await writer.fill("length_b = length_a / (");
  await expect(preview).not.toContainText("1.5 m");
  await writer.fill("length_b = length_a / 2");
  await writer.press("Enter");
  await expect(page.locator('[data-result-for="length_b"]')).toContainText(
    "1.5 m",
  );
  await writer.fill("length_b < 1 m");
  await expect(preview).toContainText("Fail");
  await writer.fill("A short note");
  await expect(preview).toHaveCount(0);
  await expect(options).toHaveCount(0);
  await writer.press("Escape");
} finally {
  await browser.close();
}
