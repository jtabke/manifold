import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, , power] = [
    "supply = 2 V",
    "current = 3 A",
    "power = supply * current",
  ].map((text, i) => {
    const id = session.create({ x: 30, y: 70 + i * 80 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1550, height: 1100 },
    timeout: 15000,
  });
  const editor = page.getByRole("dialog", { name: "Analyze CSV" });
  const button = (name, root = editor) =>
    root.getByRole("button", { name, exact: true });
  const select = (name) => editor.getByRole("combobox", { name, exact: true });
  const saved = async () => (await readWorkspace(page)).page.regions;
  const link = async (name, csv) => {
    await page.evaluate(
      ({ name, csv }) => {
        window.showOpenFilePicker = async () => [
          {
            getFile: async () => new File([csv], name, { type: "text/csv" }),
          },
        ];
      },
      { name, csv },
    );
    await button("File", page).click();
    await button("Link CSV source", page).click();
    const card = page.locator('[aria-label="Data source ' + name + '"]');
    await expect(card).toBeVisible();
    return card;
  };
  const sourceCard = await link(
    "supply.csv",
    "time [s],supply [V],reading\n0,2,2\n2,4,4",
  );
  const card = await link(
    "experiment.csv",
    "time [s],observed [W]\n0,7\n1,10\n2,13\n3,18",
  );
  const lookup = (await saved()).find(
    (r) => r.indexedCsv?.name === "supply.csv",
  );
  const table = (root) => root.getByRole("table", { name: "Analysis results" });
  const row = (root, i) => table(root).locator("tbody tr").nth(i).locator("td");
  const save = button("Save analysis");
  await button("Analyze", card).click();
  await button("Join CSV").click();
  await expect(select("Lookup CSV")).toHaveValue(lookup.id);
  await expect(row(editor, 1)).toHaveText(["1", "10", "—"]);
  await select("Match").selectOption("linear");
  await expect(row(editor, 1)).toHaveText(["1", "10", "3"]);
  await expect(row(editor, 3)).toHaveText(["3", "18", "—"]);
  await editor.getByLabel("Include lookup reading").check();
  await button("Apply model").click();
  await expect(select("Input column")).toHaveValue("2");
  await expect(select("Worksheet input")).toHaveValue(supply);
  await expect(select("Prediction")).toHaveValue(power);
  await select("Input column").selectOption("0");
  await expect(save).toBeDisabled();
  await expect(editor.getByRole("alert")).toContainText("units");
  await select("Input column").selectOption("3");
  await editor.getByLabel("Input unit").fill("V");
  await expect(row(editor, 1)).toHaveText(["1", "10", "3", "3", "9"]);
  await select("Input column").selectOption("2");
  await editor.getByLabel("Include lookup reading").uncheck();
  await button("Add formula").click();
  await editor.getByLabel("Formula 1 name").fill("Residual");
  await editor.getByLabel("Formula 1 expression").fill("c1 - c3");
  await expect(row(editor, 1)).toHaveText(["1", "10", "3", "9", "1"]);
  await save.click();
  await expect(row(card, 1)).toHaveText(["1", "10", "3", "9", "1"]);
  const analysis = async () =>
    (await saved()).find((r) => r.indexedAnalysis)?.indexedAnalysis;
  const original = await analysis();
  expect(original.join).toEqual({
    source: lookup.id,
    left: 0,
    right: 0,
    method: "linear",
    columns: [1],
  });
  expect(original.model).toEqual({ input: supply, output: power, column: 2 });
  await page.reload();
  await expect(row(card, 1)).toHaveText(["1", "10", "3", "9", "1"]);
  await button("Edit analysis", card).click();
  await expect(select("Match")).toHaveValue("linear");
  await expect(select("Prediction")).toHaveValue(power);
  await page.setViewportSize({ width: 390, height: 760 });
  await expect(save).toBeInViewport();
  expect(
    await editor.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1550, height: 1100 });
  await button("Remove formula 1").click();
  await button("Remove model").click();
  await button("Remove join").click();
  await save.click();
  await expect(row(card, 1)).toHaveText(["1", "10"]);
  await button("Undo", page).click();
  await expect(row(card, 1)).toHaveText(["1", "10", "3", "9", "1"]);
  expect(await analysis()).toEqual(original);
  await button("Bind quantity", card).click();
  const binding = page.getByRole("dialog", { name: "Worksheet quantity" });
  await binding.getByLabel("Quantity name").fill("meanError");
  await binding.getByLabel("Value column").selectOption("4");
  await button("Save quantity", binding).click();
  const reading = button("Edit meanError", card);
  await expect(reading).toContainText("1 W");
  // Changes outside the CSV card invalidate the joined model and its measurements.
  await page.locator('[data-region-id="' + power + '"]').click({
    button: "right",
    position: { x: 390, y: 22 },
  });
  await page
    .getByRole("menuitem", { name: "Edit equation", exact: true })
    .click();
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await writer.fill("power = supply * current * 2");
  await writer.press("Enter");
  await writer.press("Escape");
  await expect(row(card, 1)).toHaveText(["1", "10", "3", "18", "-8"]);
  await expect(reading).toContainText("-8 W");
  await button("Undo", page).click();
  await expect(reading).toContainText("1 W");
  // Use another analysis as a live calibration coefficient.
  await button("Analyze", sourceCard).click();
  await save.click();
  await button("Bind quantity", sourceCard).click();
  await binding.getByLabel("Quantity name").fill("referenceVoltage");
  await binding.getByLabel("Value column").selectOption("1");
  await button("Save quantity", binding).click();
  await expect(button("Edit referenceVoltage", sourceCard)).toContainText(
    "3 V",
  );
  await page
    .locator('[data-region-id="' + power + '"]')
    .click({ button: "right", position: { x: 390, y: 22 } });
  await page
    .getByRole("menuitem", { name: "Edit equation", exact: true })
    .click();
  await writer.fill("power = (supply - referenceVoltage) * current");
  await writer.press("Enter");
  await writer.press("Escape");
  await expect(reading).toContainText("10 W");
  await button("Select source row 1", sourceCard).click();
  await expect(reading).toContainText("7 W");
  await page.reload();
  await expect(reading).toContainText("7 W");
  await button("Clear selection", sourceCard).click();
  await expect(reading).toContainText("10 W");
  expect(errors).toEqual([]);
});
console.log(
  "CSV lookup, interpolation, worksheet prediction, unit validation, reload, edits, recalculation and Undo pass.",
);
