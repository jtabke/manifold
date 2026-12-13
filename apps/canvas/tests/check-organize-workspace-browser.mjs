import { expect } from "@playwright/test";
import { withCanvasBrowser, openCanvasPage } from "./browser-harness.mjs";
import { startWriting, readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1440, height: 900 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const open = async () => {
    await button("View").click();
    await button("Organize workspace").click();
  };
  await startWriting(page);
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  for (const line of [
    "x = 3 m",
    "a = 2*x",
    "b = a + x",
    "b <= 12 m",
    "Keep this note",
  ]) {
    await writer.fill(line);
    await writer.press("Enter");
  }
  await writer.press("Escape");
  await button("Edit b").first().click();
  await page
    .locator('[data-command-id="response.plot"]:visible')
    .first()
    .click();
  const plot = page.locator("[data-plot-id]");
  const result = page.locator('[data-result-for="b"]');
  await expect(plot).toBeVisible();
  const before = (await readWorkspace(page)).page;
  const dialog = page.getByRole("dialog", { name: "Organize workspace" });
  await open();
  await expect(
    dialog.getByRole("img", { name: "Proposed layout" }),
  ).toBeVisible();
  await button("Current").click();
  await expect(
    dialog.getByRole("img", { name: "Current layout" }),
  ).toBeVisible();
  await button("Proposed").click();
  await dialog.getByText("Review moves").click();
  await expect(dialog.getByRole("listitem").first()).toBeVisible();
  await button("Cancel").click();
  expect((await readWorkspace(page)).page).toEqual(before);
  await button("Search objects and commands").click();
  await page
    .getByLabel("Search commands", { exact: true })
    .fill("Organize workspace");
  await page.locator('[data-command-id="workspace.organize"]').click();
  await button("Apply layout").click();
  await expect(dialog).toBeHidden();
  const after = (await readWorkspace(page)).page;
  expect(after.regions).toEqual(before.regions);
  expect(after.autoLayout).toContain(after.plots[0].id);
  await expect(result).toContainText("9 m");
  const box = await plot.boundingBox();
  expect((await button("Adjust x").boundingBox()).x).toBeLessThan(box.x);
  expect((await result.boundingBox()).x).toBeGreaterThan(box.x + box.width);
  expect((await page.locator(".er-condition").boundingBox()).y).toBeGreaterThan(
    (await result.boundingBox()).y,
  );
  await button("Undo").click();
  expect((await readWorkspace(page)).page).toEqual(before);
  await button("Redo").click();
  expect((await readWorkspace(page)).page).toEqual(after);
  await page.reload();
  await expect(result).toContainText("9 m");
  await open();
  await expect(button("Apply layout")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 740, height: 800 });
  await open();
  await button("Apply layout").click();
  await expect(result).toContainText("9 m");
  expect((await readWorkspace(page)).page.layout).not.toEqual(after.layout);
  await button("Fold math").click();
  await expect(result).toBeHidden();
  await open();
  await expect(dialog.getByText(/folded equation/)).toBeVisible();
  await button("Apply layout").click();
  await expect(result).toBeHidden();
  await button("Show math").click();
  await expect(result).toContainText("9 m");
  // Show math scrolls to the source. Compare both rectangles in the same frame.
  const note = await page
    .getByText("Keep this note", { exact: true })
    .elementHandle();
  const gap = await result.evaluate(
    (node, above) =>
      node.getBoundingClientRect().top - above.getBoundingClientRect().bottom,
    note,
  );
  expect(gap).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
