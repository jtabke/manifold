import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace, startWriting } from "./browser-workspace.mjs";
await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1500, height: 1000 },
    timeout: 15000,
  });
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const editor = page.getByRole("dialog", { name: "Analyze CSV" });
  const binding = page.getByRole("dialog", { name: "Worksheet quantity" });
  const card = page.locator('[aria-label="Data source tension.csv"]');
  const saved = async () =>
    (await readWorkspace(page)).page.regions.filter((r) => r.indexedBinding);
  const plot = card.locator('svg[role="group"]');
  await page.evaluate(() => {
    window.showOpenFilePicker = async () => [
      {
        getFile: async () =>
          new File(
            [
              "strain,stress [MPa]\n0,2\n0.001,202\n0.002,402\n0.003,502\n0.004,602",
            ],
            "tension.csv",
            { type: "text/csv" },
          ),
      },
    ];
  });
  await button(page, "File").click();
  await button(page, "Link CSV source").click();
  await button(card, "Analyze").click();
  await editor.getByLabel("Add transform").selectOption("rollingMean");
  const rolling = editor.getByLabel("Formula 1 expression");
  await expect(rolling).toHaveValue("rollingMean(c1, 5)");
  await rolling.fill("rollingMean(c1, 0)");
  await expect(button(editor, "Save analysis")).toBeDisabled();
  await rolling.fill("rollingMean(c1, 2)");
  await editor.getByLabel("Add transform").selectOption("derivative");
  await expect(editor.getByLabel("Formula 2 expression")).toHaveValue(
    "derivative(c2, c0)",
  );
  const preview = editor.getByRole("table", { name: "Analysis results" });
  await expect(
    preview.locator("tbody tr").nth(2).locator("td").nth(2),
  ).toHaveText("302");
  await button(editor, "Add chart").click();
  await button(editor, "Save analysis").click();
  await button(card, "Bind quantity").click();
  await binding.getByLabel("Quantity name").fill("modulus");
  await binding.getByLabel("Operation").selectOption("slope");
  await binding.getByLabel("Value column").selectOption("1");
  await binding.getByLabel("X column").selectOption("0");
  await expect(binding.locator(".ia-metric-preview")).toContainText(
    "150000000000 Pa",
  );
  await button(binding, "Save quantity").click();
  const readout = button(card, "Edit modulus");
  await expect(readout).toContainText("150000000000 Pa");
  await expect(page.locator(".ia-live-quantity")).toContainText("modulus");
  await button(card, "Source").click();
  await button(card, "Collapse dataset").click();
  await button(page, "Show source for modulus").click();
  await expect(readout).toBeVisible();
  await startWriting(page);
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await writer.fill("ratio = modulus / (1 GPa)");
  await writer.press("Enter");
  await writer.press("Escape");
  const ratio = page.locator('[data-result-for="ratio"]');
  await expect(ratio).toHaveText("= 150");
  // Brush just the linear segment of the test: the first three points.
  await plot.scrollIntoViewIfNeeded();
  const points = await plot
    .locator("[data-point] circle")
    .evaluateAll((marks) =>
      marks.map((m) => m.getBoundingClientRect().toJSON()),
    );
  await page.mouse.move(points[0].x - 2, points[0].bottom + 2);
  await page.mouse.down();
  await page.mouse.move(points[2].right + 2, points[2].y - 2, { steps: 5 });
  await page.mouse.up();
  await expect(readout).toContainText("200000000000 Pa");
  await expect(ratio).toHaveText("= 200");
  await button(card, "Bind quantity").click();
  await binding.getByLabel("Quantity name").fill("modulus");
  await binding.getByLabel("Operation").selectOption("r2");
  await button(binding, "Save quantity").click();
  await expect(binding.getByRole("alert")).toContainText("already exists");
  await binding.getByLabel("Quantity name").fill("fitQuality");
  await button(binding, "Save quantity").click();
  await expect(button(card, "Edit fitQuality")).toHaveText("fitQuality = 1");
  await expect.poll(async () => (await saved()).length).toBe(2);
  const before = await saved();
  expect(before[0].text).toBe("modulus :=");
  await page.reload();
  await expect(ratio).toHaveText("= 200");
  await plot.press("Home");
  await plot.press("Enter");
  await expect(readout).toContainText("Unavailable");
  await expect(ratio).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(ratio).toHaveText("= 200");
  await button(card, "Clear selection").click();
  await expect(ratio).toHaveText("= 150");
  await readout.click();
  await button(binding, "Remove binding").click();
  await expect(binding.getByRole("alert")).toContainText("depend");
  await button(binding, "Cancel").click();
  await button(card, "Edit fitQuality").click();
  await binding.getByLabel("Operation").selectOption("count");
  await button(binding, "Save quantity").click();
  await expect(button(card, "Edit fitQuality")).toHaveText("fitQuality = 5");
  await button(card, "Edit fitQuality").click();
  await button(binding, "Remove binding").click();
  await expect(button(card, "Edit fitQuality")).toHaveCount(0);
  await expect(ratio).toHaveText("= 150");
  expect(errors).toEqual([]);
});
console.log(
  "Live quantity editor, stress-strain regression, linked equation, multiple outputs, unavailable results, reload, Undo and deletion protection pass.",
);
