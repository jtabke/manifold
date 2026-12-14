import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1300, height: 840 },
    timeout: 30000,
  });
  const wait = { timeout: 30000 };
  let scans = 0;
  page.on("worker", (worker) => {
    if (worker.url().includes("indexedAnalysis.worker")) scans++;
  });
  const csv =
    "batch,power [W]\n" +
    "A,4\nB,8\nA,6\nB,10\n".repeat(249999) +
    "A,4\nB,8\nA,6\nB,500";
  await page.getByLabel("Import CSV file", { exact: true }).setInputFiles({
    name: "bench.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  const card = page.locator('[aria-label="Data source bench.csv"]');
  const editor = page.getByRole("dialog", { name: "Analyze CSV" });
  const button = (name, root = editor) =>
    root.getByRole("button", { name, exact: true });
  const summary = editor.getByRole("combobox", {
    name: "Summary",
    exact: true,
  });
  const saved = async () =>
    (await readWorkspace(page)).page.regions.find((r) => r.indexedCsv);
  const run = button("Save analysis");
  const plot = card.locator('svg[role="group"]');
  const results = card.getByRole("table", { name: "Analysis results" });
  const members = card.getByRole("table", { name: "Group members" });
  await button("Analyze", card).click();
  await button("Add formula").click();
  await editor.getByLabel("Formula 1 name").fill("scaled");
  const expression = editor.getByLabel("Formula 1 expression");
  await expression.fill("c8 * 2");
  await expect(run).toBeDisabled();
  await expect(editor.getByRole("alert")).toBeVisible();
  await expression.fill("c1 * 2");
  await button("Add filter").click();
  await editor.getByLabel("Filter 1 column").selectOption("2");
  await editor.getByLabel("Filter 1 value").fill("8");
  await button("Add filter").click();
  await editor.getByLabel("Filter 2 comparison").selectOption("<=");
  await editor.getByLabel("Filter 2 value").fill("1000");
  await summary.selectOption("max");
  await editor.getByLabel("Summarize column").selectOption("2");
  await editor
    .getByRole("combobox", { name: "Group by", exact: true })
    .selectOption("0");
  await button("Add chart").click();
  await button("Add layer").click();
  await editor.getByLabel("Layer 2 mark").selectOption("point");
  await expect(run).toBeEnabled(wait);
  await expect(editor).toContainText(/750,?000 matching rows/);
  await expect(
    editor.getByRole("table", { name: "Analysis results" }),
  ).toContainText("1000");
  await run.click();
  await expect(plot).toBeVisible(wait);
  const original = await saved();
  expect(original.indexedAnalysis.group).toEqual({
    by: [0],
    column: 2,
    op: "max",
  });
  expect(original.indexedAnalysis.visual.layers.map((l) => l.mark)).toEqual([
    "bar",
    "point",
  ]);
  expect(original.indexedAnalysis.filters.length).toBe(2);
  expect(JSON.stringify(original).length).toBeLessThan(2000);
  await page.reload();
  await expect(plot).toBeVisible(wait);
  await button("Results", card).click();
  await expect(results.locator("tbody tr")).toHaveCount(2);
  await expect(results.locator("td")).toHaveText(["B", "1000", "A", "12"]);
  await button("Chart", card).click();
  await plot.press("Home");
  await plot.press("Enter");
  await expect(members).toBeVisible(wait);
  await expect(button("Show source row 2", members)).toBeVisible();
  const beforeNext = scans;
  await button("Next results", card).click();
  await expect(button("Show source row 18", members)).toBeVisible(wait);
  expect(scans).toBe(beforeNext);
  const pager = card.getByLabel("Results page");
  await pager.fill("62500");
  await pager.press("Enter");
  const last = button("Show source row 1000000", members);
  await expect(last).toBeVisible(wait);
  await last.click();
  await expect(card.locator('[data-source-cell="999999-1"]')).toHaveText("500");
  await button("Analysis", card).click();
  await button("Edit analysis", card).click();
  await button("Remove analysis").click();
  await expect(button("Analyze", card)).toBeVisible();
  await button("Undo", page).click();
  await expect(plot).toBeVisible(wait);
  expect((await saved()).indexedAnalysis).toEqual(original.indexedAnalysis);
  await button("Edit analysis", card).click();
  await page.setViewportSize({ width: 390, height: 764 });
  await expect(run).toBeEnabled(wait);
  await expect(run).toBeInViewport();
  expect(
    await editor.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button("Cancel").click();
  expect((await saved()).indexedAnalysis).toEqual(original.indexedAnalysis);
  expect(errors).toEqual([]);
});
console.log(
  "Indexed CSV analysis: million-row calculation, filters, aggregate, two-layer visual, reload, contributor paging, last source record, validation and Undo pass.",
);
