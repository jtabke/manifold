import { chromium, expect } from "@playwright/test";
import { launchBrowser } from "../../../scripts/browser.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

const browser = await launchBrowser(chromium);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.pngCopies = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async ([item]) => {
          const blob = await item.getType("image/png");
          window.pngCopies.push(
            Array.from(new Uint8Array(await blob.arrayBuffer())),
          );
          if (window.rejectPngCopy) throw new Error("Permission denied");
        },
      },
    });
  });
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  await page
    .locator(".er-canvas")
    .click({ position: { x: 250, y: 240 }, button: "right" });
  await page.getByRole("menuitem", { name: "Write here", exact: true }).click();
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  for (const text of [
    "P = F*v",
    "F = 20 N",
    "v = 3 m/s",
    "Q = 2*F*v",
    "rooted = sqrt(123456789)",
  ]) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const power = page.locator('.er-region[data-kind="equation"]').first();
  const open = async (node = power) => {
    await node.click({ button: "right", position: { x: 150, y: 20 } });
  };
  const exportsMenu = () =>
    page.getByRole("menuitem", { name: "More actions…", exact: true }).click();
  const options = page.getByRole("dialog", { name: "Copy as PNG" });
  const choose = (background) =>
    options
      .getByRole("button", {
        name: `${background === "dark" ? "Dark" : "White"} background`,
      })
      .click();
  const openCopy = async () => {
    await exportsMenu();
    await page
      .getByRole("menuitem", { name: "Copy as PNG", exact: true })
      .click();
    await expect(options).toBeVisible();
  };
  const copy = async (background = "white", seriesColors = []) => {
    const before = await page.evaluate(() => window.pngCopies.length);
    await openCopy();
    await choose(background);
    await expect(options).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => window.pngCopies.length))
      .toBe(before + 1);
    await expect(page.locator(".er-message")).toHaveText(
      `Copied PNG with ${background} background.`,
    );
    return page.evaluate(async (colors) => {
      const bytes = window.pngCopies.at(-1);
      const image = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const corner = Array.from(data.slice(0, 4));
      let painted = 0,
        black = 0,
        darkCanvasInk = 0,
        transparent = 0,
        selectionTint = 0;
      const linePixels = colors.map(() => 0);
      for (let i = 0; i < data.length; i += 4) {
        if (
          data[i] !== corner[0] ||
          data[i + 1] !== corner[1] ||
          data[i + 2] !== corner[2]
        )
          painted++;
        if (!data[i + 3]) transparent++;
        // The selected equation's outline uses the white export accent tint.
        if (data[i] === 239 && data[i + 1] === 229 && data[i + 2] === 250)
          selectionTint++;
        if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0) black++;
        if (
          (data[i] === 239 && data[i + 1] === 243 && data[i + 2] === 250) ||
          (data[i] === 238 && data[i + 1] === 235 && data[i + 2] === 243)
        )
          darkCanvasInk++;
        // Count colored pixels below the legend, so swatches cannot pass this check.
        if (i / 4 / image.width > 160)
          colors.forEach((color, j) => {
            if (
              color.every(
                (value, channel) => Math.abs(value - data[i + channel]) <= 4,
              )
            )
              linePixels[j]++;
          });
      }
      return {
        width: image.width,
        height: image.height,
        corner,
        painted,
        black,
        darkCanvasInk,
        transparent,
        selectionTint,
        linePixels,
      };
    }, seriesColors);
  };
  const before = (await readWorkspace(page)).page;
  await power.click({ position: { x: 400, y: 25 } });
  await expect(power).toHaveClass(/\bis-selected\b/);
  await open();
  const single = await copy();
  expect(single.selectionTint).toBe(0);
  await expect(power).toHaveClass(/\bis-selected\b/);
  expect(single.corner).toEqual([255, 255, 255, 255]);
  expect(single.painted).toBeGreaterThan(200);
  expect(single.transparent).toBe(0);
  await open();
  const dark = await copy("dark");
  expect(dark.corner).toEqual([24, 23, 28, 255]);
  expect(dark.painted).toBeGreaterThan(200);
  expect(dark.transparent).toBe(0);
  await open();
  await openCopy();
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  expect(await page.evaluate(() => window.pngCopies.length)).toBe(2);
  expect(single.width).toBeLessThan(970); // trims the 485px interaction box at 2x
  expect((await readWorkspace(page)).page).toEqual(before);

  // Search uses the same selection and command, without changing normal Copy.
  await page
    .getByRole("button", { name: "Search objects and commands", exact: true })
    .click();
  const search = page.getByRole("textbox", {
    name: "Search commands",
    exact: true,
  });
  await search.fill("copy png");
  await page.getByRole("button").filter({ hasText: "Copy as PNG" }).click();
  await choose("white");
  await expect.poll(() => page.evaluate(() => window.pngCopies.length)).toBe(3);

  // Export a natively skipped object without revealing or modifying its live
  // subtree. The raster clone must disable viewport culling, not capture a box.
  await open();
  await power.evaluate((node) => {
    node.style.setProperty("--canvas-object-width", `${node.clientWidth}px`);
    node.style.setProperty("--canvas-object-height", `${node.clientHeight}px`);
    node.dataset.canvasCull = "";
    node.dataset.canvasOffscreen = "";
    node.style.contentVisibility = "auto";
    node.closest(".er-canvas").scrollLeft += 20000;
  });
  await expect
    .poll(() =>
      power
        .locator(".er-math-line")
        .evaluate((node) =>
          node.checkVisibility({ contentVisibilityAuto: true }),
        ),
    )
    .toBe(false);
  const culled = await copy();
  expect(culled.painted).toBeGreaterThan(200);
  expect(Math.abs(culled.width - single.width)).toBeLessThanOrEqual(2);
  expect(await power.evaluate((node) => node.style.contentVisibility)).toBe(
    "auto",
  );
  expect((await readWorkspace(page)).page).toEqual(before);
  await power.evaluate((node) => {
    node.style.removeProperty("content-visibility");
    delete node.dataset.canvasCull;
    delete node.dataset.canvasOffscreen;
  });
  await power.scrollIntoViewIfNeeded();

  // A refused clipboard write downloads the same PNG, not a second render.
  await page.evaluate(() => {
    window.rejectPngCopy = true;
  });
  await open();
  await openCopy();
  const fallback = page.waitForEvent("download");
  await choose("dark");
  expect((await fallback).suggestedFilename()).toBe("manifold-selection.png");
  await expect(page.locator(".er-message")).toHaveText(
    "Clipboard unavailable. Saved PNG with dark background instead.",
  );
  await page.evaluate(() => {
    window.rejectPngCopy = false;
  });
  await open();
  await exportsMenu();
  const download = page.waitForEvent("download");
  await page
    .getByRole("menuitem", { name: "Save as PNG…", exact: true })
    .click();
  expect((await download).suggestedFilename()).toBe("manifold-selection.png");

  // Raster resolution is independent of navigation zoom.
  await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  await open();
  const zoomed = await copy();
  expect(Math.abs(zoomed.width - single.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(zoomed.height - single.height)).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();

  // Multiple objects retain spatial arrangement and exclude unrelated objects.
  const quantities = page.locator('.er-region[data-kind="quantity"]');
  await quantities
    .first()
    .click({ modifiers: ["Shift"], position: { x: 400, y: 20 } });
  await quantities
    .last()
    .click({ modifiers: ["Shift"], position: { x: 400, y: 20 } });
  await open(quantities.first());
  await expect(page.locator(".cam-subject")).toHaveText("2 selected");
  const multiple = await copy();
  expect(multiple.height).toBeGreaterThan(single.height);
  expect(multiple.corner).toEqual(single.corner);

  // A live plot uses CSS for SVG paint. Verify both series are rendered as
  // colored lines (not SVG's default black filled shapes).
  await power.click({ position: { x: 400, y: 25 } });
  await page.keyboard.press("Control+k");
  await search.fill("Plot response");
  await page
    .getByRole("button", { name: "Plot response", exact: true })
    .click();
  await page.getByRole("button", { name: "P against F", exact: true }).click();
  const live = page.locator("[data-plot-id]");
  await live.getByRole("button", { name: "Edit lines" }).click();
  const lines = page.getByRole("dialog", { name: "Response lines" });
  await lines.getByRole("checkbox", { name: "Q", exact: true }).check();
  await lines.getByRole("button", { name: "Apply" }).click();
  await expect(live.locator(".er-response-line")).toHaveCount(2);
  await open(live);
  const liveChart = await copy("white", [
    [117, 80, 161],
    [19, 120, 109],
  ]);
  expect(liveChart.black).toBe(0);
  for (const count of liveChart.linePixels) expect(count).toBeGreaterThan(100);

  // Checked plots are exported by view identity rather than source equation.
  await live
    .getByRole("button", { name: "Run checked calculation", exact: true })
    .click();
  const plot = page.getByLabel("Python response artifact", { exact: true });
  await expect(plot).toHaveAttribute("data-status", "current");
  await open(plot);
  const chart = await copy("dark");
  expect(chart.width).toBeGreaterThan(single.width);
  expect(chart.height).toBeGreaterThan(single.height);
  expect(chart.corner).toEqual(dark.corner);

  // A painted radical in the dark canvas must not keep its embedded
  // light ink when copied to a white background.
  const radical = page.locator(".er-region").filter({
    has: page.locator("msqrt[data-radical-painted]"),
  });
  // Changing the palette must also repaint the embedded radical image.
  const painted = radical.locator("msqrt[data-radical-painted]").first();
  const paintedInks = new Map();
  for (const theme of ["Classic", "Graphite"]) {
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("button", { name: theme, exact: true }).click();
    await expect
      .poll(() =>
        painted.evaluate((el) => ({
          ink: el.style.getPropertyValue("--er-radical-ink"),
          expected: getComputedStyle(el.parentElement).color,
        })),
      )
      .toEqual({
        ink: expect.stringMatching(/^rgb\(/),
        expected: expect.stringMatching(/^rgb\(/),
      });
    await expect
      .poll(() =>
        painted.evaluate(
          (el) =>
            el.style.getPropertyValue("--er-radical-ink") ===
            getComputedStyle(el.parentElement).color,
        ),
      )
      .toBe(true);
    paintedInks.set(
      theme,
      await painted.evaluate((el) =>
        el.style.getPropertyValue("--er-radical-ink"),
      ),
    );
  }
  expect(paintedInks.get("Classic")).not.toBe(paintedInks.get("Graphite"));
  await open(radical);
  expect((await copy("dark")).darkCanvasInk).toBeGreaterThan(100);
  await open(radical);
  const whiteRadical = await copy("white");
  expect(whiteRadical.darkCanvasInk).toBe(0);
  expect(whiteRadical.painted).toBeGreaterThan(200);

  // Wrap the result under a narrow row without cutting off its formula.
  await radical
    .getByRole("button", { name: "Display options for rooted" })
    .click();
  const equationDisplay = page.getByRole("dialog", {
    name: "Equation display",
  });
  await equationDisplay
    .getByRole("spinbutton", { name: "Width (canvas px)" })
    .fill("120");
  await equationDisplay.getByRole("button", { name: "Apply" }).click();
  await expect(radical).toHaveAttribute("data-equation-width", "120");
  await radical.click({ button: "right", position: { x: 5, y: 16 } });
  expect((await copy("white")).width).toBeGreaterThan(120 * 2 + 32);

  // Exercise the browser's real image clipboard as well as the permission mock.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => {
    delete navigator.clipboard;
  });
  await open();
  await openCopy();
  await choose("dark");
  await expect(page.locator(".er-message")).toHaveText(
    "Copied PNG with dark background.",
  );
  expect(
    await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      return (await items[0].getType("image/png")).size;
    }),
  ).toBeGreaterThan(100);
  const confirmation = page.locator(".er-message");
  await expect(confirmation).toHaveCSS("pointer-events", "none");
  await expect(confirmation.getByRole("button")).toHaveCount(0);
  await expect(confirmation).toHaveCount(0, { timeout: 6000 });
  expect(errors).toEqual([]);
  console.log(
    "PNG export: white and dark backgrounds, cropped 2x selection, live plot paint, search, file save, clipboard fallback and unchanged document pass.",
  );
} finally {
  await browser.close();
}
