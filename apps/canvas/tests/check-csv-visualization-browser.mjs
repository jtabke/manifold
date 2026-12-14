import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1100, height: 810 },
  });
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const read = async () => (await readWorkspace(page)).page;
  const input = page.getByLabel("Import CSV file");
  const csv =
    "Trial,Voltage [V],Power [W]\nA,8,8.1\nB,10,12.3\nB,12,18.2\nD,14,\nE,16,31.5\nF,18,41\nG,20,50.2";
  await input.setInputFiles({
    name: "bench.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  const source = page.locator(".er-data").first();
  const editor = page.getByRole("dialog", { name: "CSV chart" });
  await button("Select column Voltage [V]", source).click();
  await button("Select column Power [W]", source).click();
  const before = await read();
  const readView = async () =>
    (await read()).regions.find((r) => r.data)?.csvView;
  await button("Chart", source).click();
  await expect(button("Scatter", editor)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(editor).toContainText("6 shown · 1 skipped");
  await button("Step", editor).click();
  const path = await editor
    .locator('[data-csv-kind="step"] path[stroke="currentColor"]')
    .getAttribute("d");
  expect(path.match(/M/g)).toHaveLength(2);
  expect(path.match(/H/g)).toHaveLength(4);
  await button("Area", editor).click();
  await expect(editor.locator('[data-csv-kind="area"]')).toBeVisible();
  await button("Line", editor).click();
  await expect(editor.locator('[data-csv-kind="line"]')).toBeVisible();
  await button("Bar", editor).click();
  await editor.getByRole("combobox", { name: "Labels" }).selectOption("0");
  await button("Scatter", editor).click();
  await expect(editor.getByRole("alert")).toContainText("numeric");
  await expect(button("Apply chart", editor)).toBeDisabled();
  await button("Bar", editor).click();
  expect(await read()).toEqual(before);
  await button("Apply chart", editor).click();
  await expect(source.locator('[data-csv-kind="bar"]')).toBeVisible();
  await expect.poll(readView).toEqual({ kind: "bar", xColumn: 0, yColumn: 2 });
  const slider = source.getByRole("slider");
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", "Row 7 · G → 50.2");
  await slider.press("Enter");
  await expect(button("Select measurement row 7", source)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Back to chart", source).click();
  await button("Undo").click();
  await expect(source.getByRole("table")).toBeVisible();
  await expect.poll(read).toEqual(before);
  await button("Redo").click();
  await expect(source.locator('[data-csv-kind="bar"]')).toBeVisible();
  await button("Edit chart", source).click();
  await button("Histogram", editor).click();
  const bins = editor.getByLabel("Bins", { exact: true });
  await bins.fill("0");
  await expect(button("Apply chart", editor)).toBeDisabled();
  await bins.fill("3");
  await expect(editor.getByRole("slider")).toHaveAttribute(
    "aria-valuemax",
    "3",
  );
  await button("Apply chart", editor).click();
  await expect
    .poll(readView)
    .toEqual({ kind: "histogram", xColumn: 2, bins: 3 });
  await page.reload();
  await expect(source.locator('[data-csv-kind="histogram"]')).toBeVisible();
  await button("Inspect bin", source).click();
  await expect(source).toContainText("1 of 3");
  await button("Next", source).click();
  await button("Show row 2", source).click();
  await expect(button("Select measurement row 2", source)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Edit chart", source).click();
  await button("Restore table", editor).click();
  await expect(source.getByRole("table")).toBeVisible();
  await expect.poll(read).toEqual(before);
  await button("Chart", source).click();
  await page.setViewportSize({ width: 390, height: 750 });
  await expect(button("Apply chart", editor)).toBeInViewport();
  expect(
    await editor.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button("Cancel", editor).click();
  await expect.poll(read).toEqual(before);
  await page.setViewportSize({ width: 1300, height: 820 });
  const lots = [
    "time,reading,a,b,c,d,e,f",
    ...Array.from({ length: 16000 }, (_, i) =>
      [
        i,
        i % 70,
        ...Array.from({ length: 6 }, (_, j) => Math.sin(i + j).toFixed(14)),
      ].join(","),
    ),
  ].join("\n");
  expect(lots.length).toBeGreaterThan(1_000_000);
  await input.setInputFiles({
    name: "range.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(lots),
  });
  const dense = page.locator('[aria-label="Data source range.csv"]');
  await button("Chart", dense).click();
  await button("Apply chart", editor).click();
  await expect
    .poll(async () => {
      const saved = (await read()).regions.find(
        (r) => r.data?.name === "range.csv",
      );
      return !!saved?.csvView && saved.data.csv === lots;
    })
    .toBe(true);
  await page.reload();
  const chart = dense.getByRole("slider");
  await chart.press("End");
  await expect(chart).toHaveAttribute("aria-valuetext", /Row 16000/);
  await chart.press("Enter");
  const last = button("Select measurement row 16000", dense);
  await expect(last).toHaveAttribute("aria-pressed", "true");
  await expect(last).toBeInViewport();
  await button("Back to chart", dense).click();
  await chart.click();
  await expect(dense.getByRole("table")).toBeVisible();
  expect(errors).toEqual([]);
});
console.log(
  "CSV chart picker, live preview, validation, gaps, source navigation, histogram membership, Undo, reload and mobile layout pass.",
);
