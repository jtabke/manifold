import { expect } from "@playwright/test";
import { withCanvasBrowser, openCanvasPage } from "./browser-harness.mjs";
import { startWriting, readWorkspace } from "./browser-workspace.mjs";
await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1280, height: 800 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await startWriting(page);
  for (const line of [
    "x = 3 m",
    "a = 2*x",
    "b = a + x",
    "b <= 12 m",
    "other = x^2",
    "Keep this note",
  ]) {
    await writer.fill(line);
    await writer.press("Enter");
  }
  await writer.press("Escape");
  const result = (name) => page.locator('[data-result-for="' + name + '"]');
  await expect(result("b")).toContainText("9 m");
  await button("Edit b").first().click();
  await page
    .locator('[data-command-id="response.plot"]:visible')
    .first()
    .click();
  const plot = page.locator("[data-plot-id]");
  await expect(plot).toBeVisible();
  const position = await plot.boundingBox();
  await button("Fold math").click();
  await expect(result("a")).toBeHidden();
  await expect(result("b")).toBeHidden();
  await expect(button("Adjust x")).toBeVisible();
  await expect(result("other")).toBeVisible();
  await expect(page.locator(".er-condition")).toBeVisible();
  await expect(page.getByText("Keep this note", { exact: true })).toBeVisible();
  expect(await plot.boundingBox()).toEqual(position);
  await button("Undo").click();
  await expect(result("b")).toBeVisible();
  await button("Redo").click();
  await expect(button("Show math")).toBeVisible();
  await expect
    .poll(async () => (await readWorkspace(page)).page.plots[0].mathFolded)
    .toBe(true);
  await page.reload();
  await expect(button("Show math")).toBeVisible();
  await expect(result("a")).toBeHidden();
  await button("Explore x on plot").click();
  const field = page.getByLabel("Exploration value x", { exact: true });
  await field.fill("4.5");
  await field.press("Enter");
  await expect(page.locator(".er-condition")).toContainText("Not satisfied");
  await expect(button("Trace b from plot")).toContainText("13.5 m");
  await expect(button("Show math")).toBeDisabled();
  await expect(result("a")).toBeHidden();
  await button("Cancel").click();
  await button("Show math").focus();
  await button("Search objects and commands").click();
  await page
    .getByLabel("Search commands", { exact: true })
    .fill("Show plot math");
  await page.locator('[data-command-id="response.toggle-math"]').click();
  await expect(result("a")).toBeVisible();
  await button("Edit a").first().dblclick();
  await expect(writer).toHaveValue("a = 2*x");
  await writer.fill("a = 3*x");
  await writer.press("Escape");
  await expect(result("b")).toContainText("12 m");
  await button("Fold math").click();
  const value = button("Trace b from plot");
  await expect(value).toContainText("12 m");
  await value.click();
  await expect(result("b")).toBeVisible();
  await button("Close value trace").click();
  await expect(result("b")).toBeHidden();
  await expect(value).toBeFocused();
  await button("Edit source").click();
  await expect(writer).toHaveValue("b = a + x");
  await writer.press("Escape");
  await button("Show math").click();
  await expect(result("b")).toContainText("12 m");
  await button("Edit lines").click();
  const lines = page.getByRole("dialog", { name: "Response lines" });
  await lines.getByRole("checkbox", { name: "a", exact: true }).check();
  await lines.getByRole("button", { name: "Apply" }).click();
  await button("Fold math").click();
  await expect(button("Highlight b")).toContainText("b = 12 m");
  await expect(button("Highlight a")).toContainText("a = 9 m");
  await expect(result("a")).toBeHidden();
  await expect(result("b")).toBeHidden();
  expect(errors).toEqual([]);
  console.log(
    "Plot math: disclosure, manual editing, preview, search, persistence and Undo pass.",
  );
});
