import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1500, height: 900 },
    timeout: 15000,
  });
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const editor = page.getByRole("dialog", { name: "Analyze CSV" });
  const cards = page.locator('[aria-label="Data source sweep.csv"]');
  const driver = cards.nth(0),
    peer = cards.nth(1);
  const chart = (card) => card.locator('svg[role="group"]');
  const results = (card) =>
    card.getByRole("table", { name: "Analysis results" });
  const saved = async () =>
    (await readWorkspace(page)).page.regions.filter((r) => r.indexedCsv);
  // Time, power and alternating batches have a known joint distribution.
  const count = 50000;
  await page.evaluate((count) => {
    const rows = Array.from({ length: count }, (_, i) =>
      [i + 1, (i + 1) * 2, i % 2 ? "B" : "A"].join(","),
    );
    window.showOpenFilePicker = async () => [
      {
        getFile: async () =>
          new File([["time,power,batch", ...rows].join("\n")], "sweep.csv", {
            type: "text/csv",
          }),
      },
    ];
  }, count);
  await button(page, "File").click();
  await button(page, "Link CSV source").click();
  await button(driver, "Analyze").click();
  await button(editor, "Add chart").click();
  await button(editor, "Save analysis").click();
  await expect(chart(driver)).toBeVisible();
  await button(driver, "Add linked view").click();
  await expect(results(peer)).toBeVisible();
  await expect(peer).toContainText(/50,?000 matched/);
  await button(peer, "Next results").click();
  await expect(button(peer, "Select source row 9")).toBeVisible();
  // Selecting a sampled point should reach its exact source row and reset the peer's page.
  const plot = chart(driver);
  await plot.press("End");
  await plot.press("Enter");
  await expect(button(peer, "Select source row 50000")).toBeVisible();
  await expect(peer).toContainText("1 matched");
  await expect(driver).toContainText(/50,?000 matched/);
  await plot.press("Shift+Enter");
  await expect(driver).toContainText("Unfiltered source");
  await expect(driver.locator('[data-source-cell="49999-0"]')).toHaveText(
    "50000",
  );
  await button(driver, "Analysis").click();
  await button(peer, "Clear selection").click();
  await expect(button(peer, "Select source row 1")).toBeVisible();
  // Brush the interior of the plot. Calculate expected totals independently
  // from the saved data-space bounds, including records between sampled marks.
  await plot.scrollIntoViewIfNeeded();
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.77);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.77, box.y + box.height * 0.21, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(plot.locator(".cv-brush")).toHaveCount(1);
  await expect
    .poll(async () => (await saved())[0]?.indexedSelection?.xRange)
    .toBeTruthy();
  const [first, second] = await saved();
  expect(first.indexedLink).toBe(second.indexedLink);
  const { xRange, yRange } = first.indexedSelection;
  const range = Array.from({ length: count }, (_, i) => i + 1).filter(
    (t) =>
      t >= xRange[0] &&
      t <= xRange[1] &&
      2 * t >= yRange[0] &&
      2 * t <= yRange[1],
  );
  expect(range.length).toBeGreaterThan(10000);
  expect(range.length).toBeLessThan(40000);
  const matching = range.length.toLocaleString("en-US");
  await expect(peer).toContainText(matching + " matched");
  const a = await driver.boundingBox(),
    b = await peer.boundingBox();
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(Math.abs(b.y - a.y)).toBeLessThan(10);
  await expect(peer).toBeInViewport({ ratio: 0.95 });
  await expect(button(peer, "Select source row " + range[0])).toBeVisible();
  // Give the linked card its own summary chart. Its preview must see the same brush.
  await button(peer, "Edit analysis").click();
  await editor
    .getByRole("combobox", { name: "Summary", exact: true })
    .selectOption("sum");
  await editor.getByLabel("Summarize column").selectOption("1");
  await editor
    .getByRole("combobox", { name: "Group by", exact: true })
    .selectOption("2");
  await button(editor, "Add chart").click();
  await expect(editor).toContainText(matching + " matching rows");
  await button(editor, "Save analysis").click();
  await expect(chart(peer)).toBeVisible();
  await expect
    .poll(async () => (await saved())[1]?.indexedAnalysis.group?.op)
    .toBe("sum");
  await page.reload();
  await expect(chart(peer)).toBeVisible();
  await expect(plot.locator(".cv-brush")).toHaveCount(1);
  await button(peer, "Results").click();
  const sums = new Map();
  for (const t of range) {
    const key = t % 2 ? "A" : "B";
    sums.set(key, (sums.get(key) ?? 0) + 2 * t);
  }
  await expect(results(peer).locator("td")).toHaveText(
    [...sums].flat().map(String),
  );
  await button(peer, "Chart").click();
  await chart(peer).locator('[data-point="0"] path').first().click();
  await expect(driver).toContainText(/25,?000 matched/);
  await expect(peer).toContainText(/50,?000 matched/);
  await expect(plot.locator(".cv-brush")).toHaveCount(0);
  await button(driver, "Results").click();
  await expect(results(driver).locator("tbody tr td:last-child")).toHaveText(
    Array(8).fill([...sums.keys()][0]),
  );
  await button(driver, "Select source row " + (range[0] % 2 ? 1 : 2)).click();
  await expect(peer).toContainText("1 matched");
  await expect(results(driver)).toBeVisible();
  await button(page, "Undo").click();
  await expect(driver).toContainText(/25,?000 matched/);
  await button(peer, "Unlink view").click();
  await expect(driver).toContainText(/50,?000 matched/);
  await expect(button(driver, "Unlink view")).toHaveCount(0);
  await expect(chart(peer)).toBeVisible();
  await expect
    .poll(async () =>
      (await saved()).every((r) => !r.indexedLink && !r.indexedSelection),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});
console.log(
  "Linked analysis charts, exact records, drag brush, filtered previews and sums, driver switching, recovery, unlink and Undo pass.",
);
