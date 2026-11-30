import { chromium, expect } from "@playwright/test";
import { browserOptions } from "../../../scripts/browser.mjs";

const browser = await chromium.launch({ ...browserOptions(), headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  await expect(page.locator(".er-canvas")).toBeVisible();
  const press = (key) => page.keyboard.press(key);
  const type = (text) => page.keyboard.insertText(text);
  const tabTo = async (target) => {
    await expect(target).toHaveCount(1);
    for (let i = 0; i < 100; i++) {
      if (await target.evaluate((node) => node === document.activeElement)) {
        expect(
          await target.evaluate((node) => node.matches(":focus-visible")),
        ).toBe(true);
        return;
      }
      await press("Tab");
    }
    await expect(target).toBeFocused();
  };
  const textbox = (name) => page.getByRole("textbox", { name, exact: true });
  const search = async (query) => {
    await press("ControlOrMeta+k");
    await expect(textbox("Search commands")).toBeFocused();
    await type(query);
  };

  await search("Write");
  await tabTo(page.locator('[data-command-id="canvas.write"]'));
  await press("Enter");
  const editor = textbox("Write an engineering region");
  await expect(editor).toBeFocused();
  await type("length = 20 mm");
  await press("Enter");
  await expect(editor).toBeFocused();
  await type("reach = 2*length");
  await press("Escape");

  await search("reach = 2*length");
  await press("Enter");
  await expect(page.locator(".er-region.is-selected")).toContainText("reach");
  await search("Plot response");
  await tabTo(
    page.getByRole("button", {
      name: "Plot response",
      exact: true,
    }),
  );
  await press("Enter");
  const plot = page.locator("[data-plot-id]");
  await expect(plot).toHaveCount(1);
  const zoom = page.getByRole("button", { name: /^Zoom: / });
  const zoomCommands = page.getByRole("group", { name: "Zoom commands" });
  await tabTo(zoom);
  await press("Enter");
  await tabTo(zoomCommands.getByRole("button", { name: "Fit selection" }));
  await press("Enter");
  await expect(zoom).toBeFocused();
  await expect(zoomCommands).toHaveCount(0);
  await expect(plot).toBeInViewport({ ratio: 0.95 });
  await press("Enter");
  await tabTo(zoomCommands.getByRole("button", { name: "100%", exact: true }));
  await press("Enter");
  await expect(zoom).toHaveAccessibleName("Zoom: 100%");
  const readSamples = plot.getByRole("button", {
    name: "Read plot samples with the arrow keys",
  });
  await tabTo(readSamples);
  await press("End");
  await expect(plot.locator(".er-plot-probe-values")).toContainText("reach");
  await expect(plot.locator(".er-probe-axis-x")).toHaveCount(1);

  const unitsButton = page.getByRole("button", {
    name: "Display units for reach",
  });
  await tabTo(unitsButton);
  for (let i = 0; i < 16; i++) await press("=");
  await expect
    .poll(() =>
      page
        .locator(".er-canvas")
        .evaluate((node) =>
          Number(node.style.getPropertyValue("--canvas-zoom")),
        ),
    )
    .toBe(2);
  await press("Enter");
  const units = page.getByRole("dialog", { name: "Result units" });
  await expect(units).toBeVisible();
  const bounds = await units.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await expect(textbox("Display unit")).toBeFocused();
  await type("mm");
  await expect(units.locator("output")).toHaveText("40 mm");
  await tabTo(units.getByRole("button", { name: "Apply" }));
  await press("Enter");
  await expect(units).toHaveCount(0);
  await expect(unitsButton).toBeFocused();
  const result = page.locator('[data-result-for="reach"]');
  await expect(result).toHaveText("= 40 mm");
  await press("ControlOrMeta+z");
  await expect(result).toHaveText("= 0.04 m");
  await expect(plot).toHaveCount(1);
  expect(errors).toEqual([]);
  console.log(
    "Keyboard-only authoring, plotting, framing, probing, display units, focus return and Undo pass at phone width and 200% canvas zoom.",
  );
} finally {
  await browser.close();
}
