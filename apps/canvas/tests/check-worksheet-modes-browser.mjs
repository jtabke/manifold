import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace, startWriting } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1360, height: 940 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const view = () => button("View").click();
  await startWriting(page);
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  for (const text of [
    "load = 180 N",
    "pair = 2*load",
    "total = 3*pair",
    "total <= 1200 N",
  ]) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const region = page.locator(".er-region[data-region-id]");
  await expect(region).toHaveCount(4);
  await expect(region.nth(1)).toHaveAttribute("data-worksheet-role", "working");
  await expect(region.nth(2)).toHaveAttribute("data-worksheet-role", "result");
  await expect(region.nth(3)).toContainText("120 N margin");
  const saved = async () => (await readWorkspace(page)).page;
  const before = await saved();
  const font = () =>
    region
      .nth(0)
      .locator(".er-math-line")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await font();
  await view();
  const mode = page.getByRole("group", { name: "Workspace mode" });
  const density = page.getByLabel("Worksheet density");
  await density.selectOption("compact");
  await expect.poll(font).toBeLessThan(normal);
  await density.selectOption("presentation");
  await expect.poll(font).toBeGreaterThan(normal);
  await mode.getByRole("button", { name: "Explore", exact: true }).click();
  await expect(page.locator("main.er-app")).toHaveAttribute(
    "data-workspace",
    "focus",
  );
  await view();
  await mode.getByRole("button", { name: "Worksheet" }).click();
  await expect(page.locator("main.er-app")).toHaveAttribute(
    "data-workspace",
    "standard",
  );
  await page.reload();
  await expect.poll(font).toBeGreaterThan(normal);
  await view();
  await mode.getByRole("button", { name: "Present" }).click();
  const report = page.getByRole("dialog", { name: "Worksheet presentation" });
  await expect(report).toBeVisible();
  await expect(report).toContainText("1.08 kN");
  await expect(report).toContainText("120 N margin");
  await expect(report.getByRole("textbox")).toHaveCount(0);
  await button("Show all work").click();
  await expect(button("Use saved views")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(report.locator("header")).toBeHidden();
  await expect(page.locator(".er-paper")).toBeHidden();
  await expect(report.locator("article")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await page.keyboard.press("Escape");
  await expect(report).toHaveCount(0);
  expect(await saved()).toEqual(before);
  expect(errors).toEqual([]);
});
