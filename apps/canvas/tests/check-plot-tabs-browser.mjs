import { expect } from "@playwright/test";
import { withCanvasBrowser, openCanvasPage } from "./browser-harness.mjs";
import { startWriting, readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1320, height: 840 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await startWriting(page);
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  for (const text of [
    "x = 3 m",
    "a = 2*x",
    "b = a + x",
    "b <= 12 m",
    "a <= 8 m",
  ]) {
    await writer.fill(text);
    await writer.press("Enter");
  }
  await writer.press("Escape");
  await button("Edit b").first().click();
  await page
    .locator('[data-command-id="response.plot"]:visible')
    .first()
    .click();
  const plot = page.locator("[data-plot-id]");
  const tab = (name) => plot.getByRole("tab", { name, exact: true });
  const panel = (name) => plot.getByRole("tabpanel", { name, exact: true });
  await button("Fold math").click();
  const before = (await readWorkspace(page)).page;
  const rect = await plot.boundingBox();
  const curve = plot.getByRole("img", { name: "Live response curve" });
  await expect(tab("Response")).toHaveAttribute("aria-selected", "true");
  await expect(curve).toBeVisible();
  await tab("Equations").click();
  await expect(curve).toBeHidden();
  await expect(panel("Equations")).toContainText("9 m");
  await expect(panel("Equations").getByRole("listitem")).toHaveCount(3);
  await expect(page.locator('[data-result-for="a"]')).toBeHidden();
  await tab("Equations").press("ArrowRight");
  await expect(tab("Data")).toBeFocused();
  const table = panel("Data").getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(82);
  await expect(table.getByRole("columnheader")).toHaveText(["x (m)", "b (m)"]);
  const middle = table.getByRole("row").nth(41);
  await expect(middle.getByRole("rowheader")).toHaveText("3");
  await expect(middle.getByRole("cell")).toHaveText("9");
  await tab("Data").press("End");
  await expect(tab("Checks")).toBeFocused();
  await expect(panel("Checks")).toContainText("9 m");
  await expect(panel("Checks")).toContainText("Satisfied");
  await expect(panel("Checks").getByRole("listitem")).toHaveCount(1);
  await tab("Checks").press("Home");
  await expect(tab("Response")).toBeFocused();
  await expect(curve).toBeVisible();
  expect(await plot.boundingBox()).toEqual(rect);
  expect((await readWorkspace(page)).page).toEqual(before);
  await tab("Equations").click();
  await button("Edit source a").click();
  await expect(writer).toHaveValue("a = 2*x");
  await writer.fill("a = 4*x");
  await writer.press("Escape");
  await expect(panel("Equations")).toContainText("15 m");
  await tab("Checks").click();
  await expect(panel("Checks")).toContainText("Not satisfied");
  await button("Edit check b <= 12 m").click();
  await expect(writer).toHaveValue("b <= 12 m");
  await writer.fill("b <= 18 m");
  await writer.press("Escape");
  await expect(panel("Checks")).toContainText("Satisfied");
  await button("Undo").click();
  await expect(panel("Checks")).toContainText("Not satisfied");
  await button("Undo").click();
  await expect(panel("Checks")).toContainText("Satisfied");
  await tab("Response").click();
  await expect(button("Show math")).toBeVisible();
  await expect(button("Trace b from plot")).toContainText("9 m");
  await button("Explore x on plot").click();
  const field = page.getByLabel("Exploration value x", { exact: true });
  await field.fill("4.5");
  await field.press("Enter");
  await tab("Checks").click();
  await expect(panel("Checks")).toContainText("13.5 m");
  await expect(panel("Checks")).toContainText("Not satisfied");
  await expect(button("Edit check b <= 12 m")).toBeDisabled();
  await button("Cancel").click();
  await expect(panel("Checks")).toContainText("9 m");
  await expect(button("Edit check b <= 12 m")).toBeEnabled();
  await tab("Response").click();
  await button("Edit lines").click();
  const lines = page.getByRole("dialog", { name: "Response lines" });
  await lines.getByRole("checkbox", { name: "a", exact: true }).check();
  await lines.getByRole("button", { name: "Apply" }).click();
  await tab("Checks").click();
  await expect(panel("Checks").getByRole("listitem")).toHaveCount(2);
  await tab("Data").click();
  await expect(table.getByRole("columnheader")).toHaveText([
    "x (m)",
    "b (m)",
    "a (m)",
  ]);
  await expect(middle.getByRole("cell")).toHaveText(["9", "6"]);
  expect(errors).toEqual([]);
  console.log(
    "Plot tabs preserve folding and geometry, show samples and checks, and edit the original sources with Undo.",
  );
});
