import { expect } from "@playwright/test";
import {
  openCanvasPage,
  withCanvasBrowser,
  readDownload,
} from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    timeout: 30000,
    viewport: { width: 1280, height: 860 },
  });
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const input = page.getByLabel("Import CSV file", { exact: true });
  const saved = async () => (await readWorkspace(page)).page.regions;
  const source = page.locator('[aria-label="Data source logs.csv"]');
  const count = 1_000_000;
  const lines = ["time,value"];
  for (let i = 1; i <= count; i++)
    lines.push(i + "," + (i === 999997 ? 88888 : i % 10));
  const file = {
    name: "logs.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(lines.join("\n")),
  };
  // Cancel a streaming import before it can publish an incomplete source.
  await input.setInputFiles(file);
  await button("Cancel import logs.csv").click();
  await expect(page.getByLabel("Importing logs.csv")).toHaveCount(0);
  await expect(source).toHaveCount(0);
  await input.setInputFiles(file);
  await expect(source.locator('[data-source-cell="0-0"]')).toHaveText("1", {
    timeout: 30000,
  });
  await expect(source.getByRole("table")).toHaveAttribute(
    "aria-rowcount",
    "1000001",
  );
  expect(await source.getByRole("row").count()).toBeLessThan(20);
  const go = source.getByLabel("Go to row");
  await go.fill("999997");
  await go.press("Enter");
  await expect(source.locator('[data-source-cell="999996-1"]')).toHaveText(
    "88888",
  );
  await expect(
    source.locator('[data-source-cell="999996-1"]'),
  ).toBeInViewport();
  await button("Chart", source).click();
  const chart = source.getByRole("slider");
  await expect(chart).toBeVisible({ timeout: 30000 });
  expect(Number(await chart.getAttribute("aria-valuemax"))).toBeLessThan(10000);
  await chart.press("End");
  await expect(chart).toHaveAttribute(
    "aria-valuetext",
    "Row 1000000 · 1000000 → 0",
  );
  await chart.press("ArrowLeft");
  await expect(chart).toHaveAttribute("aria-valuetext", /Row 999997 .*88888/);
  await source.getByLabel("First row").fill("999995");
  await button("Zoom", source).click();
  await expect(chart).toHaveAttribute("aria-valuemax", "6");
  await expect
    .poll(
      async () => (await saved()).find((r) => r.indexedCsv)?.indexedView?.start,
    )
    .toBe(999995);
  const initial = (await saved()).find((r) => r.indexedCsv);
  expect(initial.indexedCsv.rows).toBe(count);
  expect(initial.indexedCsv.bytes).toBe(file.buffer.length);
  expect(JSON.stringify(initial).length).toBeLessThan(1000);
  await page.reload();
  await expect(chart).toHaveAttribute("aria-valuemax", "6");
  await chart.press("End");
  await chart.press("ArrowLeft");
  await chart.press("ArrowLeft");
  await chart.press("ArrowLeft");
  await chart.press("Enter");
  await expect(source.locator('[data-source-cell="999996-1"]')).toHaveText(
    "88888",
  );
  await button("Extract", source).click();
  await source.getByLabel("First row").fill("999997");
  await source.getByLabel("Last row").fill("999998");
  await button("Add to canvas", source).click();
  const extract = async () => (await saved()).find((r) => r.data?.origin)?.data;
  await expect
    .poll(async () => (await extract())?.csv)
    .toBe("time,value\n999997,88888\n999998,8");
  expect((await extract()).origin).toEqual({
    name: "logs.csv",
    digest: initial.indexedCsv.digest,
    start: 999997,
    columns: [0, 1],
  });
  const refresh = async (csv) => {
    const picking = page.waitForEvent("filechooser");
    await button("Refresh", source).click();
    await (
      await picking
    ).setFiles({
      name: "logs.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
  };
  await refresh("time,value\n1,2,3");
  await expect(page.getByText(/matching column counts/).first()).toBeVisible();
  expect((await saved()).find((r) => r.indexedCsv)).toEqual(initial);
  await refresh("value,time\n3,100\n7,200");
  await expect(source.locator('[data-source-cell="1-0"]')).toHaveText("7");
  const refreshed = (await saved()).find((r) => r.indexedCsv);
  expect(refreshed.id).toBe(initial.id);
  expect(refreshed.indexedCsv.digest).not.toBe(initial.indexedCsv.digest);
  expect((await extract()).origin.digest).toBe(initial.indexedCsv.digest);
  await button("Undo").click();
  await expect(chart).toHaveAttribute("aria-valuemax", "6");
  expect((await saved()).find((r) => r.indexedCsv)).toEqual(initial);
  // Explicit Link CSV works for small files and retains a human-selected handle
  // across reloads. The browser test substitutes an origin-private file for the OS dialog.
  const write = async (value) =>
    page.evaluate(async (value) => {
      const root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle("linked.csv", { create: true });
      const writer = await file.createWritable();
      await writer.write("t,p\n1," + value);
      await writer.close();
    }, value);
  await write(4);
  await page.evaluate(() => {
    window.showOpenFilePicker = async () => [
      await (
        await navigator.storage.getDirectory()
      ).getFileHandle("linked.csv"),
    ];
  });
  await button("File").click();
  await expect(page.getByText(/Keep the original CSV files/)).toBeVisible();
  await button("Link CSV source").click();
  const linked = page.locator('[aria-label="Data source linked.csv"]');
  const linkedRow = linked.locator('[data-source-cell="0-1"]');
  await expect(linkedRow).toHaveText("4");
  const getLink = async () =>
    (await saved()).find((r) => r.indexedCsv?.name === "linked.csv");
  const original = await getLink();
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined;
  });
  await write(8);
  await page.reload();
  await expect(linkedRow).toHaveText("4");
  await button("Refresh", linked).click();
  await expect(linkedRow).toHaveText("8");
  const changed = await getLink();
  expect(changed.id).toBe(original.id);
  await button("Refresh", linked).click();
  await expect(
    page.getByText("CSV is up to date.", { exact: true }),
  ).toBeVisible();
  expect(await getLink()).toEqual(changed);
  await button("Undo").click();
  await expect(linkedRow).toHaveText("4");
  // A second browser has no stored columns or handles. The portable copy must
  // still open, show extracted data, and allow an explicit same-content reconnect.
  const downloading = page.waitForEvent("download");
  await button("Download file").click();
  const buffer = await readDownload(downloading);
  expect(buffer.length).toBeLessThan(250000);
  const { page: other, errors: otherErrors } = await openCanvasPage(browser);
  await other.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "study.manifold",
    mimeType: "application/json",
    buffer,
  });
  await other.waitForURL(/\?canvas=/);
  const unresolved = other.locator('[aria-label="Data source linked.csv"]');
  await expect(unresolved.getByRole("alert")).toContainText(
    /unavailable|relink/i,
  );
  await expect(
    other.locator('[aria-label^="Data source logs.csv · rows"]'),
  ).toContainText("88888");
  const reconnect = other.waitForEvent("filechooser");
  await button("Refresh", unresolved).click();
  await (
    await reconnect
  ).setFiles({
    name: "linked.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("t,p\n1,4"),
  });
  await expect(unresolved.locator('[data-source-cell="0-1"]')).toHaveText("4");
  await expect(other.getByText(/Source reconnected/)).toBeVisible();
  expect(otherErrors).toEqual([]);
  expect(errors).toEqual([]);
});
console.log(
  "One million CSV rows: cancellation, bounded DOM, jump, extrema, zoom, reload, exact extract, failed and successful refresh and Undo pass.",
);
