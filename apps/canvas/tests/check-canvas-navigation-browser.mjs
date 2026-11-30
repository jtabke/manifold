import { browserOptions } from "../../../scripts/browser.mjs";
import { chromium, expect } from "@playwright/test";
import { archive } from "../src/regions/artifacts.ts";
import { createDrawing } from "../src/regions/drawing.ts";
import { readWorkspace, readWorkspaceBytes } from "./browser-workspace.mjs";
import { sceneFixture } from "./scene-fixture.mjs";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await chromium.launch({ ...browserOptions(), headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  await page.goto(base);
  const canvas = page.locator(".er-canvas");
  await expect(canvas).toBeVisible();
  const camera = () =>
    canvas.evaluate((node) => ({
      x: node.scrollLeft - Number(node.dataset.canvasOriginX || 0),
      y: node.scrollTop - Number(node.dataset.canvasOriginY || 0),
      zoom: Number(node.style.getPropertyValue("--canvas-zoom")),
    }));
  const bounds = await canvas.boundingBox();
  const anchor = { x: bounds.width * 0.4, y: bounds.height * 0.4 };
  const view = page.getByRole("button", { name: "View", exact: true });
  const pointAtAnchor = () =>
    page.mouse.move(bounds.x + anchor.x, bounds.y + anchor.y);
  await pointAtAnchor();
  const initial = await camera();
  await page.mouse.wheel(0, -100);
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(initial.zoom * 1.12, 8);
  const zoomed = await camera();
  expect((zoomed.x + anchor.x) / zoomed.zoom).toBeCloseTo(
    (initial.x + anchor.x) / initial.zoom,
    0,
  );
  expect((zoomed.y + anchor.y) / zoomed.zoom).toBeCloseTo(
    (initial.y + anchor.y) / initial.zoom,
    0,
  );
  await page.mouse.wheel(0, 100);
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(initial.zoom, 8);
  // Horizontal input and Shift+wheel still pan in the default Zoom mode.
  const afterZoom = await camera();
  await canvas.dispatchEvent("wheel", {
    deltaY: 48,
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  await expect
    .poll(async () => (await camera()).x)
    .toBeCloseTo(afterZoom.x + 48, 0);
  expect((await camera()).zoom).toBeCloseTo(initial.zoom, 8);

  // Plain wheel events on an inner scrollable container belong to that container.
  const localScroll = await canvas.evaluate((root) => {
    const child = document.createElement("div");
    child.style.cssText =
      "position:absolute; width: 60px; height:30px; overflow:auto";
    const content = document.createElement("div");
    content.style.height = "150px";
    child.append(content);
    root.append(child);
    const allowed = child.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }),
    );
    child.remove();
    return allowed;
  });
  expect(localScroll).toBe(true);

  const before = await camera();
  // A pixel-mode trackpad gesture can be purely vertical, with no wheel ticks.
  await canvas.dispatchEvent("wheel", {
    deltaY: 41.5,
    bubbles: true,
    cancelable: true,
  });
  await expect
    .poll(async () => (await camera()).y)
    .toBeCloseTo(before.y + 42, 0);
  expect((await camera()).zoom).toBe(before.zoom);
  const beforeDiagonal = await camera();
  await page.mouse.wheel(73, 119);
  await expect
    .poll(async () => (await camera()).y)
    .toBeCloseTo(beforeDiagonal.y + 119, 0);
  let after = await camera();
  expect(after.x).toBeCloseTo(beforeDiagonal.x + 73, 0);
  expect(after.zoom).toBe(before.zoom);
  await page.mouse.wheel(-31, -57);
  await expect
    .poll(async () => (await camera()).y)
    .toBeCloseTo(after.y - 57, 0);
  expect((await camera()).zoom).toBe(before.zoom);

  // Chromium exposes trackpad pinch as Ctrl+wheel. Verify both directions,
  // pointer anchoring, and cancellation of the browser's page zoom.
  const pinch = (deltaY, deltaMode = 0) =>
    canvas.evaluate(
      (node, { deltaY, deltaMode, anchor }) => {
        const rect = node.getBoundingClientRect();
        return node.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaY,
            deltaMode,
            clientX: rect.left + anchor.x,
            clientY: rect.top + anchor.y,
          }),
        );
      },
      { deltaY, deltaMode, anchor },
    );
  const start = await camera();
  expect(await pinch(-40)).toBe(false);
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(start.zoom * 1.12 ** 0.4, 8);
  const enlarged = await camera();
  expect(enlarged.zoom).toBeCloseTo(start.zoom * 1.12 ** 0.4, 8);
  expect(await pinch(80)).toBe(false);
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(start.zoom * 1.12 ** -0.4, 8);
  const reduced = await camera();
  expect(reduced.zoom).toBeCloseTo(start.zoom * 1.12 ** -0.4, 8);
  // Browser scrolling rounds to whole pixels; world coordinates stay anchored.
  for (const state of [enlarged, reduced]) {
    expect(
      Math.abs(
        (state.x + anchor.x) / state.zoom - (start.x + anchor.x) / start.zoom,
      ),
    ).toBeLessThan(6);
    expect(
      Math.abs(
        (state.y + anchor.y) / state.zoom - (start.y + anchor.y) / start.zoom,
      ),
    ).toBeLessThan(6);
  }
  // Safari supplies a scale relative to the start of the gesture.
  const gesture = (type, scale) =>
    canvas.evaluate(
      (node, { type, scale, anchor }) => {
        const rect = node.getBoundingClientRect();
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + anchor.x,
          clientY: rect.top + anchor.y,
        });
        Object.defineProperty(event, "scale", { value: scale });
        return node.dispatchEvent(event);
      },
      { type, scale, anchor },
    );
  expect(await gesture("gesturestart", 1)).toBe(false);
  expect(await gesture("gesturechange", 1.25)).toBe(false);
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(reduced.zoom * 1.25, 8);
  expect(await gesture("gesturechange", 0.8)).toBe(false);
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(reduced.zoom * 0.8, 8);
  await gesture("gestureend", 0.8);

  after = await camera();
  await page.mouse.wheel(21, 35);
  await expect
    .poll(async () => (await camera()).y)
    .toBeCloseTo(after.y + 35, 0);
  expect((await camera()).zoom).toBe(after.zoom);

  // Real two-contact input must accumulate both scale and center movement
  // correctly while several pointer events share one queued display frame.
  await page.keyboard.press("ControlOrMeta+0");
  await expect.poll(async () => (await camera()).zoom).toBe(1);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  const touchBefore = await camera();
  const cdp = await page.context().newCDPSession(page);
  const center = {
    x: Math.round(bounds.x + anchor.x),
    y: Math.round(bounds.y + anchor.y),
  };
  const contacts = (distance, dy) =>
    [-1, 1].map((side, i) => ({
      x: center.x + (side * distance) / 2,
      y: center.y + dy,
      id: i + 1,
    }));
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: contacts(200, 0),
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: contacts(220, 10),
  });
  await expect
    .poll(async () => {
      await page.clock.runFor(17);
      return (await camera()).zoom;
    })
    .toBeCloseTo(1.1, 2);
  const beforeRotation = await camera();
  // Rotate one contact through a 3-4-5 triangle: distance stays exactly 220,
  // but the center moves. A retained zoom preview must display that pan too.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: center.x - 66, y: center.y + 142, id: 1 },
      { x: center.x + 110, y: center.y + 10, id: 2 },
    ],
  });
  await expect
    .poll(async () => {
      await page.clock.runFor(17);
      return (await camera()).x;
    })
    .toBeCloseTo(beforeRotation.x - 22, 0);
  const rotated = await camera();
  expect(rotated.zoom).toBe(beforeRotation.zoom);
  expect(rotated.x).toBeCloseTo(beforeRotation.x - 22, 0);
  expect(rotated.y).toBeCloseTo(beforeRotation.y - 66, 0);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.clock.runFor(34);
  await expect.poll(async () => (await camera()).zoom).toBeCloseTo(1.1, 2);
  const touchAfter = await camera();
  expect((touchAfter.x + anchor.x + 22) / touchAfter.zoom).toBeCloseTo(
    touchBefore.x + anchor.x,
    0,
  );
  expect((touchAfter.y + anchor.y + 76) / touchAfter.zoom).toBeCloseTo(
    touchBefore.y + anchor.y,
    0,
  );
  await cdp.detach();
  // Middle-button panning can overlap a wheel zoom without restoring the old
  // camera or dropping a movement that follows the preview frame.
  await page.mouse.move(center.x, center.y);
  await page.mouse.down({ button: "middle" });
  await pinch(-1);
  await page.clock.runFor(17);
  const chordBefore = await camera();
  await page.mouse.move(center.x + 30, center.y + 20);
  await expect
    .poll(async () => {
      await page.clock.runFor(17);
      return (await camera()).x;
    })
    .toBeCloseTo(chordBefore.x - 30, 0);
  const chordAfter = await camera();
  expect(chordAfter.zoom).toBe(chordBefore.zoom);
  expect(chordAfter.x).toBeCloseTo(chordBefore.x - 30, 0);
  expect(chordAfter.y).toBeCloseTo(chordBefore.y - 20, 0);
  await page.mouse.up({ button: "middle" });
  await page.clock.runFor(400);

  // Native scroll (including scrollIntoView on a link handle) can move the
  // displayed camera between a zoom frame and the next object's pointer-down.
  await pinch(-1);
  await page.clock.runFor(17);
  await canvas.evaluate((node) =>
    node.scrollBy({ left: 83, top: 57, behavior: "instant" }),
  );
  const scrolled = await camera();
  await page.mouse.down({ button: "middle" });
  expect(await camera()).toEqual(scrolled);
  await page.mouse.up({ button: "middle" });
  await page.clock.resume();

  const speed = page.getByLabel("Zoom speed", { exact: true });
  const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
  const zoomOut = page.getByRole("button", { name: "Zoom out", exact: true });
  const currentZoom = async () => (await camera()).zoom;
  const reset = async () => {
    await canvas.focus();
    await page.keyboard.press("ControlOrMeta+0");
    await expect.poll(currentZoom).toBe(1);
  };
  await reset();
  await zoomIn.click();
  await expect.poll(currentZoom).toBeCloseTo(1.05, 8);
  await zoomOut.click();
  await expect.poll(currentZoom).toBeCloseTo(1, 8);
  await view.click();
  await expect(speed).toHaveValue("standard");
  await speed.selectOption("fine");
  await speed.press("Escape");
  await expect.poll(currentZoom).toBeCloseTo(1, 8);
  await canvas.focus();
  await page.keyboard.press("=");
  await expect.poll(currentZoom).toBeCloseTo(1.025, 8);
  await page.keyboard.press("-");
  await expect.poll(currentZoom).toBeCloseTo(1, 8);
  expect(await pinch(-100)).toBe(false);
  await expect.poll(currentZoom).toBeCloseTo(1.06, 8);

  await page.reload();
  await view.click();
  await expect(speed).toHaveValue("fine");
  await speed.selectOption("fast");
  await speed.press("Escape");
  await reset();
  expect(await pinch(-3, 1)).toBe(false);
  await expect.poll(currentZoom).toBeCloseTo(1.25 ** 0.48, 8);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const zoomButton = page.getByRole("button", { name: /^Zoom: / });
  const zoomMenu = page.getByRole("group", { name: "Zoom commands" });
  const fitSelection = zoomMenu.getByRole("button", { name: "Fit selection" });
  const chooseZoom = async (name, focus = zoomButton) => {
    await zoomButton.click();
    await zoomMenu.getByRole("button", { name, exact: true }).click();
    await expect(focus).toBeFocused();
  };
  await zoomButton.focus();
  await page.keyboard.press("Enter");
  await expect(zoomButton).toHaveAttribute("aria-expanded", "true");
  await expect(fitSelection).toBeDisabled();
  await page.keyboard.press("Tab");
  await expect(button("100%")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(zoomButton).toBeFocused();
  await expect(zoomMenu).toHaveCount(0);
  await chooseZoom("100%");
  await expect.poll(currentZoom).toBe(1);

  const { session, input, output, artifact, dataset } = await sceneFixture(0);
  const gain = session.state.regions.find((region) => region.source)?.id;
  session.arrange({
    [input]: { x: 140, y: 220 },
    [output]: { x: 140, y: 425 },
    [gain]: { x: 140, y: 710 },
    [dataset]: { x: 140, y: 1000 },
  });
  const live = session.addPlot(output, input);
  session.move(live, { x: 780, y: 620 });
  const drawing = createDrawing(
    session,
    {
      kind: "rectangle",
      color: "#c5d3e8",
      width: 3,
      points: [
        { x: 0, y: 0, pressure: 0.5 },
        { x: 100, y: 80, pressure: 0.5 },
      ],
      text: "",
      start: null,
      end: null,
    },
    { x: 550, y: 200 },
  );
  session.setArtifacts((items) =>
    items.map((item) => ({
      ...item,
      at: { x: 1700, y: 220 },
      views: [
        {
          id: "computed-table",
          renderer: "table",
          at: { x: 2300, y: 250 },
          width: 520,
          height: 320,
        },
      ],
    })),
  );
  const scoped = session.create({ x: -780, y: -800 });
  session.write(scoped, "scoped := 3 mm");
  session.makeModel(
    {
      id: "zoom-model",
      name: "Zoom scope",
      members: [scoped],
      inputs: [scoped],
      outputs: [],
    },
    { x: 700, y: 140 },
  );
  const source = archive(session.native());
  session.dispose();
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "navigation.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(source),
  });
  await page.waitForURL(/\?canvas=/);
  const key = `manifold.artifact-experiment.v1.canvas-${new URL(page.url()).searchParams.get("canvas")}`;
  await readWorkspace(page, key);
  const original = await readWorkspaceBytes(page, key);
  await expect(button("Undo")).toBeDisabled();
  const region = (id) => page.locator(`[data-region-id="${id}"] .er-math-line`);
  const plotted = page.locator(`[data-plot-id="${live}"]`);
  const computed = page.locator('[data-view-id="computed-table"]');
  const mainArtifact = page.locator(`[data-view-id="${artifact.id}"]`);
  const mark = page.locator(`[data-drawing-id="${drawing}"]`);
  const visible = async (locator) => {
    await expect(locator).toBeInViewport({ ratio: 0.95 });
    const box = await locator.boundingBox();
    const viewport = await canvas.boundingBox();
    expect(box.x).toBeGreaterThan(viewport.x);
    expect(box.y).toBeGreaterThan(viewport.y);
    expect(box.x + box.width).toBeLessThan(viewport.x + viewport.width);
    expect(box.y + box.height).toBeLessThan(viewport.y + viewport.height);
  };
  await chooseZoom("Fit all");
  await expect.poll(currentZoom).toBeLessThan(0.7);
  const all = await camera();
  await region(input).click();
  await region(output).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Canvas selection" });
  await expect(bar).toContainText("2 selected");
  const selectionMore = bar.locator("summary");
  await selectionMore.click();
  await bar.getByRole("button", { name: "Fit selection" }).click();
  await expect(selectionMore).toBeFocused();
  await expect.poll(currentZoom).toBeGreaterThan(all.zoom);
  await visible(region(input));
  await visible(region(output));
  await expect(bar).toContainText("2 selected");

  const search = page.getByRole("textbox", { name: "Search commands" });
  const fitFromSearch = async (origin = canvas) => {
    await origin.focus();
    await page.keyboard.press("ControlOrMeta+k");
    await search.fill("fit selection");
    await search.press("ArrowDown");
    await expect(
      button("Fit selection").filter({ hasText: "Frame the selected objects" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(search).toHaveCount(0);
    await expect(origin).toBeFocused();
  };
  await canvas.focus();
  await page.keyboard.press("Shift+Digit1");
  await expect.poll(camera).toEqual(all);
  await fitFromSearch();
  await visible(region(input));
  await visible(region(output));
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(canvas).toBeFocused();
  await expect(bar).toContainText("2 selected");

  await chooseZoom("Fit all");
  await plotted.getByRole("img", { name: "Live response curve" }).click();
  await chooseZoom("Fit selection");
  await visible(plotted);
  await chooseZoom("Fit all");
  await canvas.focus();
  await computed
    .locator("header")
    .first()
    .click({ position: { x: 28, y: 3 }, button: "right" });
  await page
    .getByRole("menuitem", { name: "Fit selection", exact: true })
    .click();
  await expect(canvas).toBeFocused();
  await visible(computed);
  const computedBox = await computed.boundingBox();
  const artifactBox = await mainArtifact.boundingBox();
  const viewBox = await canvas.boundingBox();
  expect(
    Math.abs(
      computedBox.x + computedBox.width / 2 - viewBox.x - viewBox.width / 2,
    ),
  ).toBeLessThan(3);
  expect(
    Math.abs(
      artifactBox.x + artifactBox.width / 2 - viewBox.x - viewBox.width / 2,
    ),
  ).toBeGreaterThan(100);

  await chooseZoom("Fit all");
  await mark.focus();
  await mark.press("Shift+F10");
  await page
    .getByRole("menuitem", { name: "Fit selection", exact: true })
    .click();
  await expect(mark).toBeFocused();
  await visible(mark);
  await expect.poll(currentZoom).toBe(2);
  await fitFromSearch(mark);

  await chooseZoom("Fit all");
  await button("Enter model Zoom scope").click();
  await expect(page.getByLabel("Model hierarchy")).toContainText("Zoom scope");
  await region(scoped).click();
  await chooseZoom("Fit selection");
  await visible(region(scoped));
  await expect(region(input)).toBeHidden();
  await expect(page.getByLabel("Model hierarchy")).toContainText("Zoom scope");
  await expect(button("Undo")).toBeDisabled();
  expect(await readWorkspaceBytes(page, key)).toBe(original);

  await region(scoped).dblclick();
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await editor.fill("scoped := 7 mm");
  await chooseZoom("100%", editor);
  await zoomButton.click();
  await page.keyboard.press("Escape");
  await expect(zoomMenu).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("scoped := 7 mm");
  await fitFromSearch(editor);
  await expect(editor).toHaveValue("scoped := 7 mm");
  await editor.press("ControlOrMeta+k");
  await search.fill("Edit value");
  await search.press("Enter");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("scoped := 7 mm");
  expect(await readWorkspaceBytes(page, key)).toBe(original);
  await expect(button("Undo")).toBeDisabled();
  expect(errors).toEqual([]);
  console.log(
    "Default wheel zoom, automatic two-finger pan, local scroll, direct touch pinch, persistent preferences, and keyboard and contextual framing passed.",
  );
} finally {
  await browser.close();
}
