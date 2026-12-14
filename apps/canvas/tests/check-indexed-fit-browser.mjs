import { expect } from "@playwright/test";
import { project, RegionSession } from "../src/regions/document.ts";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [input, , , output] = [
    "supply = 1 V",
    "gain = 1 A",
    "offset = 0 W",
    "power = gain * supply + offset",
  ].map((text, i) => {
    const id = session.create({ x: 25, y: 65 + i * 74 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1510, height: 1050 },
    timeout: 15000,
  });
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const editor = page.getByRole("dialog", { name: "Analyze CSV" });
  const dialog = page.getByRole("dialog", { name: "Fit model" });
  const card = page.getByLabel("Data source observed.csv", { exact: true });
  const preview = button(dialog, "Preview fit");
  const apply = button(dialog, "Apply to worksheet");
  const open = button(card, "Fit model");
  const review = dialog.getByRole("region", { name: "Parameter changes" });
  const values = async () => {
    const worksheet = project((await readWorkspace(page)).page);
    return ["supply", "gain", "offset", "power"].map(
      (name) => worksheet.solved.values.get(name)?.value,
    );
  };
  await page.evaluate(() => {
    window.showOpenFilePicker = async () => [
      {
        getFile: async () =>
          new File(
            ["supply [V],measured [W]\n0,2.1\n1,4.9\n2,7.9\n3,11.1\n4,25\n5,"],
            "observed.csv",
            { type: "text/csv" },
          ),
      },
    ];
  });
  await button(page, "File").click();
  await button(page, "Link CSV source").click();
  await button(page, "Dismiss message").click();
  await button(card, "Analyze").click();
  await button(editor, "Apply model").click();
  await expect(editor.getByLabel("Worksheet input")).toHaveValue(input);
  await expect(editor.getByLabel("Prediction")).toHaveValue(output);
  await button(editor, "Add chart").click();
  await button(editor, "Save analysis").click();
  await open.click();
  const observed = dialog.getByLabel("Observed column");
  await expect(observed).toHaveValue("1");
  const gain = dialog.getByRole("checkbox", { name: "gain" });
  const offset = dialog.getByRole("checkbox", { name: "offset" });
  await gain.uncheck();
  await offset.uncheck();
  await expect(preview).toBeDisabled();
  await gain.check();
  await observed.selectOption("0");
  await preview.click();
  await expect(dialog.getByRole("alert")).toContainText("units");
  await observed.selectOption("1");
  await preview.click();
  await expect(review).toContainText("gain");
  await expect(review).not.toContainText("offset");
  await expect(dialog).toContainText("Skipped 1");
  await button(dialog, "Back").click();
  await expect(offset).not.toBeChecked();
  await button(dialog, "Cancel").click();
  expect(await values()).toEqual([1, 1, 0, 1]);

  // A single observation cannot identify slope and intercept.
  const chart = card.locator('svg[role="group"]');
  await chart.press("Home");
  await chart.press("Enter");
  await open.click();
  await expect(dialog).toContainText("Current selection");
  await preview.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(apply).toHaveCount(0);
  await button(dialog, "Cancel").click();
  await button(card, "Clear selection").click();

  // Exclude the fifth, outlying reading and the blank row. Orthogonal
  // residuals [0.1, -0.1, -0.1, 0.1] imply y=3x+2 and RMSE=0.1 W.
  await chart.scrollIntoViewIfNeeded();
  const points = await chart
    .locator("[data-point] circle")
    .evaluateAll((nodes) =>
      nodes.map((n) => n.getBoundingClientRect().toJSON()),
    );
  await page.mouse.move(points[0].x - 2, points[0].bottom + 2);
  await page.mouse.down();
  await page.mouse.move(points[3].right + 2, points[3].y - 2, { steps: 5 });
  await page.mouse.up();
  await open.click();
  await preview.click();
  await expect(review).toContainText("Standard error");
  await expect(dialog).toContainText("Observations 4");
  await expect(dialog).toContainText("RMSE 0.1 W");
  await expect(dialog).toContainText("Residuals W");
  expect(
    await dialog.locator("polyline").evaluate((el) => el.points.numberOfItems),
  ).toBeGreaterThan(100);
  await expect(dialog.locator("polygon")).toHaveCount(1);
  const figure = dialog.getByRole("group", { name: /Fitted curve/ });
  await figure.press("End");
  await expect(dialog.getByRole("status")).toContainText("Row 4");
  await expect(dialog.getByRole("status")).toContainText("Fitted 11 W");
  await expect(dialog.getByRole("status")).toContainText("Residual 0.1 W");
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(apply).toBeInViewport();
  await expect(review).toBeInViewport();
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1510, height: 1050 });
  expect(await values()).toEqual([1, 1, 0, 1]);
  await apply.click();
  await expect(dialog).toHaveCount(0);
  const fit = await values();
  for (const [i, v] of [1, 3, 2, 5].entries()) expect(fit[i]).toBeCloseTo(v, 5);
  await button(page, "Undo").click();
  expect(await values()).toEqual([1, 1, 0, 1]);
  await button(page, "Redo").click();
  await expect.poll(values).toEqual(fit);
  await page.reload();
  await expect(open).toBeVisible();
  expect(await values()).toEqual(fit);
  expect(errors).toEqual([]);
});
console.log(
  "Worksheet fitting checks selected data, parameter choice, unit and sample errors, confidence band, residuals, review, commit, Undo and reload.",
);
