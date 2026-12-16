import { chromium, expect } from "@playwright/test";
import { launchBrowser } from "../../../scripts/browser.mjs";
import { readWorkspace, startWriting } from "./browser-workspace.mjs";

import { holdPointer, pointerBurst } from "./browser-pointer-frames.mjs";

const browser = await launchBrowser(chromium);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await startWriting(page);
  for (const text of [
    "length = 20 mm",
    "span = 2*length",
    "reach = 3*length",
    "near_reach = 3.01*length",
    "area = length^2",
  ]) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const region = (text) =>
    page.locator(
      `[data-region-id="${saved.regions.find((r) => r.text === text).id}"]`,
    );
  const saved = (await readWorkspace(page)).page;
  const result = region("span = 2*length");
  const displayed = result.locator('[data-result-for="span"]');
  await expect(displayed).toHaveText("= 40 mm");
  const display = result.getByRole("button", {
    name: "Display options for span",
  });
  await display.click();
  const units = page.getByRole("dialog", { name: "Equation display" });
  await expect(units).toBeVisible();
  expect(
    await units.evaluate((node) => ({
      width: node.getBoundingClientRect().width,
      parent: node.parentElement.classList.contains("er-app"),
    })),
  ).toEqual({ width: 380, parent: true });
  await expect(units).toContainText("span");
  await units.getByRole("textbox", { name: "Display unit" }).fill("s");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(units.getByRole("alert")).toContainText("compatible");
  await units.getByRole("button", { name: "mm", exact: true }).click();
  const format = units.getByRole("combobox", { name: "Number format" });
  await format.selectOption("fixed");
  await units.getByRole("combobox", { name: "Decimals" }).selectOption("2");
  await expect(units.locator("output")).toHaveText("40.00 mm");
  await units.getByRole("button", { name: "Set as worksheet default" }).click();
  await expect(format).toHaveValue("");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(displayed).toHaveText("= 40.00 mm");
  await expect
    .poll(async () => (await readWorkspace(page)).page.numberFormat)
    .toEqual({ mode: "fixed", digits: 2 });
  await result.getByRole("button", { name: "Change units for span" }).click();
  await format.selectOption("fixed");
  await units.getByRole("combobox", { name: "Decimals" }).selectOption("1");
  await units.getByRole("button", { name: "Reset default" }).click();
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(displayed).toHaveText("= 40.0 mm");
  await display.click();
  await expect(format).toHaveValue("fixed");
  await format.selectOption("");
  await expect(units.locator("output")).toHaveText("40 mm");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(displayed).toHaveText("= 40 mm");

  await displayed
    .getByRole("button", { name: "Change units for span" })
    .click();
  const show = units.getByRole("combobox", { name: "Show" });
  await show.selectOption("expanded");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(result.locator(".er-substitution")).toContainText("20 mm");
  await expect(displayed).toHaveText(/span\s*= 40 mm/);
  await expect
    .poll(async () => {
      const top = await result.boundingBox();
      const next = await region("reach = 3*length").boundingBox();
      return next.y >= top.y + top.height;
    })
    .toBe(true);
  await display.click();
  await show.selectOption("formula");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(result.locator("math")).toContainText("length");
  await expect(displayed).toHaveCount(0);
  await display.click();
  await show.selectOption("full");
  await units.getByRole("button", { name: "Apply" }).click();
  const selectResult = () => result.click({ position: { x: 2, y: 2 } });
  const onOneLine = () =>
    result.evaluate((node) => {
      const math = node.querySelector("math").getBoundingClientRect();
      const reading = node.querySelector(".er-result").getBoundingClientRect();
      return reading.left >= math.right;
    });
  await expect.poll(onOneLine).toBe(true);
  await display.click();
  await units
    .getByRole("spinbutton", { name: "Width (canvas px)" })
    .fill("160");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect.poll(onOneLine).toBe(false);
  await selectResult();
  const handle = result.locator(".er-equation-resize");
  const box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + box.height / 2, { steps: 4 });
  await expect.poll(onOneLine).toBe(true);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(result).toHaveAttribute("data-equation-width", "160");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(onOneLine).toBe(true);
  await expect(result).not.toHaveAttribute("data-equation-width", "160");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(result).toHaveAttribute("data-equation-width", "160");

  await display.click();
  await units
    .getByRole("combobox", { name: "Show" })
    .selectOption("name-value");
  await units.getByRole("button", { name: "Reset to auto" }).click();
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(result).not.toHaveAttribute("data-equation-width", /./);
  await expect(displayed).toHaveText(/span\s*= 40 mm/);
  const resultId = await result.getAttribute("data-region-id");
  await expect
    .poll(async () => {
      const saved = (await readWorkspace(page)).page.regions.find(
        (region) => region.id === resultId,
      );
      return [saved?.equationDisplay, saved?.equationWidth, saved?.displayUnit];
    })
    .toEqual(["name-value", undefined, "mm"]);
  await page.reload();
  await expect(result).toHaveAttribute("data-equation-display", "name-value");
  await expect(displayed).toHaveText(/span\s*= 40 mm/);
  await display.click();
  await units.getByRole("combobox", { name: "Show" }).selectOption("value");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(displayed).toHaveText("40 mm");
  await selectResult();
  const compactHandle = await handle.boundingBox();
  const centerX = compactHandle.x + compactHandle.width / 2;
  const centerY = compactHandle.y + compactHandle.height / 2;
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX, centerY + 35, { steps: 4 });
  await page.mouse.up();
  await expect(result).not.toHaveAttribute("data-equation-width", /./);
  await display.click();
  await units.getByRole("combobox", { name: "Show" }).selectOption("full");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(displayed).toHaveText("= 40 mm");
  await selectResult();
  await page.keyboard.press("Control+k");
  await page
    .getByRole("textbox", { name: "Search commands", exact: true })
    .fill("Plot response");
  await page
    .getByRole("button", {
      name: "Plot response",
      exact: true,
    })
    .click();
  const plot = page.locator("[data-plot-id]");
  await expect(
    page.getByRole("dialog", { name: "Choose a response to plot" }),
  ).toHaveCount(0);
  await expect(plot).toContainText("Live response");
  await plot.getByRole("button", { name: "Edit lines" }).click();
  const lines = page.getByRole("dialog", { name: "Response lines" });
  await expect(
    lines.getByRole("checkbox", { name: "area", exact: true }),
  ).toHaveCount(0);
  await lines.getByRole("checkbox", { name: "reach", exact: true }).check();
  await lines
    .getByRole("checkbox", { name: "near_reach", exact: true })
    .check();
  await lines.getByRole("button", { name: "Apply" }).click();
  await expect(plot.locator(".er-response-line")).toHaveCount(3);
  await expect(plot).toContainText("Output (mm)");
  const chart = plot.getByRole("img", { name: "Live response curve" });
  const colors = await chart
    .locator(".er-response-line")
    .evaluateAll((lines) => lines.map((line) => getComputedStyle(line).stroke));
  expect(new Set(colors).size).toBe(3);
  expect(
    await plot
      .locator(".er-response-key line")
      .evaluateAll((swatches) =>
        swatches.map((swatch) => getComputedStyle(swatch).stroke),
      ),
  ).toEqual(colors);
  const dashPatterns = (locator) =>
    locator.evaluateAll((lines) =>
      lines.map((line) => getComputedStyle(line).strokeDasharray),
    );
  const patterns = await dashPatterns(chart.locator(".er-response-line"));
  expect(new Set(patterns).size).toBe(3);
  expect(await dashPatterns(plot.locator(".er-response-key line"))).toEqual(
    patterns,
  );
  expect(
    await chart
      .locator(".er-design-point")
      .evaluateAll((dots) => dots.map((dot) => getComputedStyle(dot).fill)),
  ).toEqual(colors);
  const reachKey = plot.getByRole("button", {
    name: "Highlight reach",
    exact: true,
  });
  const domainBeforeHighlight = await chart
    .locator(".er-response-line")
    .evaluateAll((lines) => lines.map((line) => line.getAttribute("d")));
  await reachKey.press("Space");
  await expect(reachKey).toHaveAttribute("aria-pressed", "true");
  await expect(
    chart.locator(".er-response-muted .er-response-line"),
  ).toHaveCount(2);
  expect(
    await chart
      .locator(".er-response-line")
      .evaluateAll((lines) => lines.map((line) => line.getAttribute("d"))),
  ).toEqual(domainBeforeHighlight);
  await reachKey.click();
  await expect(reachKey).toHaveAttribute("aria-pressed", "false");
  await expect(chart.locator(".er-response-muted")).toHaveCount(0);
  const target = await chart.evaluate((svg) => {
    const grid = svg.querySelector(".er-gridline");
    const x =
      (Number(grid.getAttribute("x1")) + Number(grid.getAttribute("x2"))) / 2;
    const y = svg.viewBox.baseVal.height / 2;
    const screen = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    return { x: screen.x, y: screen.y };
  });
  await page.mouse.move(target.x, target.y);
  const readout = plot.locator(".er-plot-probe-values");
  await expect(readout).toContainText("length 20 mm");
  await expect(readout).toContainText("span 40 mm");
  await expect(readout).toContainText("reach 60 mm");
  await expect(chart.locator(".er-plot-probe-guide circle")).toHaveCount(3);
  expect(
    await chart
      .locator(".er-plot-probe-guide circle")
      .evaluateAll((dots) => dots.map((dot) => getComputedStyle(dot).stroke)),
  ).toEqual(colors);
  await expect(chart.locator(".er-probe-axis-x text")).toHaveText("20");
  await expect(chart.locator(".er-probe-axis-y text")).toHaveText([
    "60.2",
    "60",
    "40",
  ]);
  expect(
    await chart
      .locator(".er-probe-axis-y rect")
      .evaluateAll((rects) =>
        rects
          .slice(1)
          .every(
            (rect, index) =>
              Number(rect.getAttribute("y")) >=
              Number(rects[index].getAttribute("y")) +
                Number(rects[index].getAttribute("height")),
          ),
      ),
  ).toBe(true);
  const probe = plot.getByRole("button", {
    name: "Read plot samples with the arrow keys",
  });
  await probe.press("End");
  await expect(readout).toContainText("length 33 mm");
  await expect(readout).toContainText("reach 99 mm");
  await expect(chart.locator(".er-probe-axis-x text")).toHaveText("33");
  await expect(chart.locator(".er-probe-axis-y text")).toHaveText([
    "99.33",
    "99",
    "66",
  ]);
  const baseline = (await readWorkspace(page)).page;
  const startCurve = async () => {
    const at = await chart.evaluate((svg) => {
      const rect = svg.getBoundingClientRect();
      const pixelsPerUnit = rect.width / svg.viewBox.baseVal.width;
      const grid = svg.querySelector(".er-gridline");
      const left = Number(grid.getAttribute("x1"));
      const right = Number(grid.getAttribute("x2"));
      return {
        x: rect.left + ((left + right) / 2) * pixelsPerUnit,
        y: rect.top + rect.height / 2,
        quarter: ((right - left) / 4) * pixelsPerUnit,
      };
    });
    return { ...at, ...(await holdPointer(page, chart, at)) };
  };
  const explore = plot.getByRole("button", {
    name: "Explore length on plot",
    exact: true,
  });
  const controls = page.getByLabel("Explore length", { exact: true });
  await expect(plot).toContainText("Release applies");
  await explore.press("Enter");
  await expect(controls).toBeVisible();
  await expect(controls.getByRole("slider")).toBeFocused();
  await expect(plot).toContainText("Drag to preview");
  const preview = await startCurve();
  await pointerBurst(chart, preview, [], {
    type: "pointerup",
    dx: preview.quarter,
  });
  await page.mouse.up();
  await expect(displayed).toHaveText("Preview= 53 mm");
  await expect(controls.getByLabel("Exploration value length")).toHaveValue(
    "26.5",
  );
  expect((await readWorkspace(page)).page).toEqual(baseline);
  await controls.getByRole("button", { name: "Cancel" }).click();
  await expect(displayed).toHaveText("= 40 mm");
  await expect(plot).toContainText("Release applies");
  await explore.click();
  await controls.getByLabel("Exploration value length").fill("25");
  await controls.getByRole("button", { name: "Keep as alternative" }).click();
  await expect(displayed).toHaveText("= 50 mm");
  expect((await readWorkspace(page)).page.contexts).toHaveLength(2);
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(displayed).toHaveText("= 40 mm");
  expect((await readWorkspace(page)).page).toEqual(baseline);

  // Picking an arbitrary screen pixel should keep readable digits in authored units.
  const fractional = await startCurve();
  await pointerBurst(chart, fractional, [], {
    type: "pointerup",
    dx: fractional.quarter / 3,
  });
  await page.mouse.up();
  await expect(displayed).toHaveText("= 44.33 mm");
  expect((await readWorkspace(page)).page.regions[0].text).toBe(
    "length := 22.1667 mm",
  );
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(displayed).toHaveText("= 40 mm");
  const scrub = await startCurve();
  const offsets = Array.from({ length: 36 }, (_, i) => ({
    dx: (-scrub.quarter * (i + 1)) / 36,
  }));
  expect(await pointerBurst(chart, scrub, offsets)).toEqual({
    requested: 1,
    ran: 1,
  });
  await expect(displayed).toHaveText("Preview= 27 mm");
  expect((await readWorkspace(page)).page).toEqual(baseline);
  expect(
    await pointerBurst(chart, scrub, offsets, {
      type: "pointerup",
      dx: scrub.quarter,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await page.mouse.up();
  await expect(displayed).toHaveText("= 53 mm");
  expect((await readWorkspace(page)).page).not.toEqual(baseline);
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(displayed).toHaveText("= 40 mm");
  expect((await readWorkspace(page)).page).toEqual(baseline);
  const pending = await startCurve();
  expect(
    await pointerBurst(chart, pending, offsets, {
      type: "pointercancel",
      dx: pending.quarter,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await page.mouse.up();
  await expect(displayed).toHaveText("= 40 mm");
  expect((await readWorkspace(page)).page).toEqual(baseline);

  const firstPath = await plot
    .locator(".er-response-line")
    .first()
    .getAttribute("d");
  await region("length = 20 mm").locator(".er-math-line").dblclick();
  await editor.fill("length = 200 mm");
  await editor.press("Escape");
  await expect(displayed).toHaveText("= 400 mm");
  await expect(plot.locator(".er-response-line").first()).not.toHaveAttribute(
    "d",
    firstPath,
  );
  await expect(plot.locator(".er-design-point")).toHaveCount(3);
  const inside = await chart.evaluate((svg) => {
    const { width, height } = svg.viewBox.baseVal;
    return [...svg.querySelectorAll(".er-design-point")].every(
      (dot) =>
        Number(dot.getAttribute("cx")) >= 62 &&
        Number(dot.getAttribute("cx")) <= width - 30 &&
        Number(dot.getAttribute("cy")) >= 126 &&
        Number(dot.getAttribute("cy")) <= height - 62,
    );
  });
  expect(inside).toBe(true);
  await plot.getByRole("button", { name: "Edit lines" }).click();
  const color = lines.getByLabel("Color for reach", { exact: true });
  const reset = lines.getByRole("button", {
    name: "Reset color for reach",
    exact: true,
  });
  await expect(reset).toBeDisabled();
  await color.fill("#e7759a");
  await expect(reset).toBeEnabled();
  await lines.getByRole("button", { name: "Cancel" }).click();
  const reachPath = chart.locator(".er-response-line").nth(1);
  await expect(reachPath).toHaveCSS("stroke", colors[1]);
  await plot.getByRole("button", { name: "Edit lines" }).click();
  await color.fill("#e7759a");
  await lines.getByRole("button", { name: "Apply" }).click();
  await expect(reachPath).toHaveCSS("stroke", "rgb(231, 117, 154)");
  await expect(plot.locator(".er-response-key line").nth(1)).toHaveCSS(
    "stroke",
    "rgb(231, 117, 154)",
  );
  await expect(chart.locator(".er-design-point").nth(1)).toHaveCSS(
    "fill",
    "rgb(231, 117, 154)",
  );
  await readWorkspace(page);
  await page.reload();
  await expect(displayed).toHaveText("= 400 mm");
  await expect(plot.locator(".er-response-line")).toHaveCount(3);
  await expect(reachPath).toHaveCSS("stroke", "rgb(231, 117, 154)");
  await plot.getByRole("button", { name: "Edit lines" }).click();
  await expect(color).toHaveValue("#e7759a");
  await reset.click();
  await expect(reset).toBeDisabled();
  await lines.getByRole("button", { name: "Apply" }).click();
  await expect(reachPath).toHaveCSS("stroke", colors[1]);

  await plot.click({ position: { x: 100, y: 18 } });
  const selection = page.getByRole("toolbar", { name: "Canvas selection" });
  await expect(
    selection.getByRole("button", { name: "Delete", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Delete");
  await expect(plot).toHaveCount(0);
  await expect(result).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(plot).toHaveCount(1);
  await expect(plot.locator(".er-response-line")).toHaveCount(3);

  await selectResult();
  await page.keyboard.press("Backspace");
  const blockers = page.getByRole("region", { name: "Deletion references" });
  await expect(blockers).toContainText("span, reach, near_reach vs length");
  await expect(blockers).toContainText("Live response plot · Uses span");
  await expect(result).toHaveCount(1);
  const beforeShow = (await readWorkspace(page)).page;
  await blockers.getByRole("button", { name: /^Show span,/ }).click();
  await expect
    .poll(() => plot.evaluate((node) => node.getAnimations().length))
    .toBeGreaterThan(0);
  expect((await readWorkspace(page)).page).toEqual(beforeShow);
  await blockers
    .getByRole("button", { name: /^Add span,.*to selection$/ })
    .click();
  await expect(blockers).toContainText("Press Delete again");
  await expect(plot).toHaveCount(1);
  await expect(result).toHaveCount(1);
  await expect(selection).toContainText("2 selected");
  const deleteButton = selection.getByRole("button", {
    name: "Delete",
    exact: true,
  });
  await deleteButton.focus();
  await page.keyboard.press("Backspace");
  await expect(result).toHaveCount(0);
  await expect(plot).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(result).toHaveCount(1);
  await expect(plot).toHaveCount(1);

  await result.locator(".er-math-line").dblclick();
  await editor.fill("span = 2*lengthX");
  await editor.press("End");
  await editor.press("Backspace");
  await expect(editor).toHaveValue("span = 2*length");
  await editor.fill("span = (2*length)/(1 mm)");
  await editor.press("Escape");
  await expect(displayed).toHaveText("= 400");
  await display.click();
  await expect(units).toContainText("This result is unitless");
  await units.getByRole("button", { name: "Reset unit" }).click();
  await units.getByRole("button", { name: "Apply" }).click();
  await display.click();
  await units.getByRole("textbox", { name: "Display unit" }).fill("mm");
  await units.getByRole("button", { name: "Apply" }).click();
  await expect(units.getByRole("alert")).toContainText(
    "This result is unitless",
  );
  await units.getByRole("button", { name: "Cancel" }).click();
  const unitPage = await browser.newPage();
  try {
    unitPage.on("pageerror", (error) => errors.push(error.message));
    await unitPage.goto(
      process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310",
    );
    await startWriting(unitPage);
    const writer = unitPage.getByLabel("Write an engineering region", {
      exact: true,
    });
    for (const line of [
      "payload = 99.7903214 kg",
      "payload >= 220 lb",
      "payload < 220 lb",
      "factor = 0.45359237 kg",
      "payload >= 220*factor",
      "leg = 8 nmi",
      "route = leg + 2 nmi",
    ]) {
      await writer.fill(line);
      await writer.press("Enter");
    }
    await writer.press("Escape");
    const checks = unitPage.locator(".er-condition");
    await expect(checks.nth(0)).toHaveText(/Satisfied\s*· 0 kg margin/);
    await expect(checks.nth(1)).toContainText("Equal to limit");
    await expect(checks.nth(2)).toContainText("Rounds to limit");
    await expect(checks.nth(2)).toHaveAttribute("title", /99.79032140000001/);
    await unitPage
      .getByRole("button", { name: "Display options for route" })
      .click();
    const dialog = unitPage.getByRole("dialog", { name: "Equation display" });
    await dialog.getByRole("textbox", { name: "Display unit" }).fill("nmi");
    await dialog.getByRole("button", { name: "Apply" }).click();
    await expect(unitPage.locator('[data-result-for="route"]')).toHaveText(
      "= 10 nmi",
    );
    await readWorkspace(unitPage);
    await unitPage.reload();
    await expect(checks.nth(0)).toHaveText(/Satisfied\s*· 0 kg margin/);
    await expect(unitPage.locator('[data-result-for="route"]')).toHaveText(
      "= 10 nmi",
    );
  } finally {
    await unitPage.close();
  }
  expect(errors).toEqual([]);
  console.log(
    "Canvas equation resize, display modes, result units, plot colors, highlighting, automatic axes and reload pass.",
  );
} finally {
  await browser.close();
}
