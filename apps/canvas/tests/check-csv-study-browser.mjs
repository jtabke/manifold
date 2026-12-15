import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1240, height: 850 },
  });
  const csv =
    "Trial,Time [s],Measured [K],Expected [K],Power [W]\nA,0,270,272,1\nB,1,280,283,2\nB,2,,290,3\nD,3,290,299,\nE,4,300,299,4";
  await page.getByLabel("Import CSV file").setInputFiles({
    name: "temperatures.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  const source = page.locator(".er-data").first();
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const open = () => button("Investigate", source).click();
  const editor = page.getByRole("dialog", { name: "Investigation" });
  const read = async () =>
    (await readWorkspace(page)).page.regions.find((r) => r.data);
  // The file chooser returns before the asynchronous import has published.
  // Anchor the no-write check to the imported dataset, not the empty canvas.
  await expect
    .poll(async () => (await read())?.data)
    .toEqual({ name: "temperatures.csv", csv });
  const before = await read();
  await open();
  const views = editor.locator("[data-csv-study-view]");
  await expect(views).toHaveCount(2);
  const points = views.first().getByRole("slider");
  const histogram = views.nth(1).getByRole("slider");
  const table = editor.getByRole("table", { name: "Linked source rows" });
  await histogram.press("Home");
  await histogram.press("Enter");
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(views.first().locator(".cs-plot")).toHaveAttribute(
    "data-highlighted-marks",
    "2",
  );
  await points.press("End");
  await points.press("Enter");
  await editor.getByLabel("Row 5 note").fill("Repeat high temperature");
  await expect(editor.locator("path[data-annotation]")).toHaveCount(2);
  await histogram.press("Home");
  await histogram.press("Shift+Enter");
  await expect(views.nth(1).locator(".cs-plot")).toHaveAttribute(
    "data-highlighted-marks",
    "3",
  );
  await editor.getByLabel("Selected only").uncheck();
  await button("Toggle row 3", table).click();
  await expect(editor).toContainText("4 of 5 selected");
  await button("Clear selection", editor).click();
  const box = await points.boundingBox();
  await page.mouse.move(box.x + box.width * 0.11, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, {
    steps: 6,
  });
  await page.mouse.up();
  await expect(editor).toContainText("2 of 5 selected");
  await button("Edit view 1", editor).click();
  const first = views.first();
  await first.getByLabel("Chart title").fill("Experimental readings");
  await first.getByLabel("Size by").selectOption("1");
  await first
    .locator(".cs-columns")
    .getByText("Power [W]", { exact: true })
    .dragTo(first.getByLabel("Color by"));
  await expect(first.getByLabel("Color by")).toHaveValue("4");
  await first.getByText("More layers").click();
  await first.getByRole("checkbox", { name: "Expected [K]" }).check();
  await expect(points).toHaveAttribute("aria-valuemax", "9");
  await button("Edit view 1", editor).click();
  await button("Duplicate view 1", editor).click();
  await expect(views).toHaveCount(3);
  await button("Step", views.last()).click();
  await expect(views.last().locator("[data-csv-study-kind]")).toHaveAttribute(
    "data-csv-study-kind",
    "step",
  );
  await expect(first.locator("[data-csv-study-kind]")).toHaveAttribute(
    "data-csv-study-kind",
    "scatter",
  );
  await button("Add view", editor).click();
  await expect(views).toHaveCount(4);
  await button("Remove view 4", editor).click();
  await expect(views).toHaveCount(3);
  expect(await read()).toEqual(before);
  await button("Save investigation", editor).click();
  await expect
    .poll(async () => (await read()).csvStudy?.selectedRows)
    .toEqual([1, 2]);
  const saved = await read();
  expect(saved.csvStudy.annotations).toEqual([
    { row: 5, text: "Repeat high temperature" },
  ]);
  expect(saved.csvStudy.views[0]).toMatchObject({
    title: "Experimental readings",
    sizeColumn: 1,
    colorColumn: 4,
    layers: [3],
  });
  expect(saved.csvStudy.views[2].id).not.toEqual(saved.csvStudy.views[0].id);
  expect(saved.data).toEqual(before.data);
  await button("Undo").click();
  await expect.poll(read).toEqual(before);
  await button("Redo").click();
  await expect.poll(read).toEqual(saved);
  await page.reload();
  await open();
  await expect(views).toHaveCount(3);
  await expect(table.getByRole("row")).toHaveCount(3);
  await button("Row 5 · Repeat high temperature", editor).click();
  await expect(editor.getByLabel("Row 5 note")).toHaveValue(
    "Repeat high temperature",
  );
  await editor.getByLabel("Row 5 note").fill("");
  await expect(editor.locator("path[data-annotation]")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 750 });
  await button("Edit view 1", editor).click();
  await expect(button("Save investigation", editor)).toBeInViewport();
  expect(
    await editor
      .locator(".iv-scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button("Cancel", editor).click();
  expect(await read()).toEqual(saved);
  expect(errors).toEqual([]);
});
console.log(
  "CSV investigation drag selection, keyboard and table links, layers, visual mappings, mobile layout, Undo and persistence pass.",
);
