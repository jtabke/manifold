import { launchBrowser } from "../../../scripts/browser.mjs";
import { captureEvidence, evidenceEnabled } from "./browser-evidence.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await launchBrowser(chromium);
const errors = [];
try {
  for (const width of [1440, 838]) {
    const context = await browser.newContext({
      viewport: { width, height: 960 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(error.message));
    const menu = page.getByRole("menu", {
      name: /^(Canvas|Context) actions$/,
    });
    const pie = page.getByRole("menu", { name: "Canvas actions", exact: true });
    const contextual = page.getByRole("menu", {
      name: "Context actions",
      exact: true,
    });
    const item = (name) => menu.getByRole("menuitem", { name, exact: true });
    const editor = page.getByLabel("Write an engineering region", {
      exact: true,
    });
    const saved = () => readWorkspace(page);
    const openBlank = async (x = width / 2, y = 460) => {
      await page.locator(".er-canvas").waitFor({ state: "visible" });
      await page.mouse.click(x, y, { button: "right" });
      await expect(menu).toBeVisible();
      await expect(contextual).toBeVisible();
    };
    await page.goto(base);

    // Opening and cancelling the menu is presentation only, even at an edge.
    const canvasEdge = await page.locator(".er-canvas").boundingBox();
    await openBlank(
      canvasEdge.x + canvasEdge.width - 4,
      canvasEdge.y + canvasEdge.height - 10,
    );
    const bounds = await menu.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(960);
    await expect(item("Undo")).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("5");
    await expect(menu.getByRole("status")).toContainText("No changes to undo");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(page.locator(".er-region")).toHaveCount(0);
    await openBlank();
    await page.mouse.click(20, 100);
    await expect(menu).toHaveCount(0);
    await expect(editor).toHaveCount(0);

    // Hold Shift+Space, move and release to create at the original world point.
    // Pause timers to prove that execution does not wait for the visual reveal.
    const now = new Date();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now);
    await page.mouse.move(250, 340);
    await page.keyboard.down("Shift");
    await page.keyboard.down("Space");
    await expect(pie).toHaveAttribute("data-revealed", "false");
    await page.mouse.move(250, 270, { steps: 6 });
    await expect(pie).toHaveAttribute("data-revealed", "false");
    await page.keyboard.up("Space");
    await page.keyboard.up("Shift");
    await page.clock.resume();
    await expect(editor).toBeFocused();
    await expect(menu).toHaveCount(0);
    await expect(page.locator(".er-region")).toHaveCount(1);
    const at = await editor.locator("..").boundingBox();
    expect(at.x).toBeCloseTo(250, 0);
    expect(at.y).toBeCloseTo(340, 0);
    for (const text of ["P = F*v", "F = 20 N", "v = 3 m/s"]) {
      await editor.fill(text);
      await editor.press("Enter");
    }
    await editor.press("Escape");
    await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
    const original = (await saved()).page;
    const power = page.locator('.er-region[data-kind="equation"]').first();

    // The menu targets the object under the pointer, without editing or moving it.
    await power.click({ button: "right", position: { x: 400, y: 25 } });
    await expect(item("Plot response")).toHaveAttribute(
      "aria-disabled",
      "false",
    );
    expect((await saved()).page).toEqual(original);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+Space");
    await expect(pie).toHaveAttribute("data-revealed", "true");
    await expect(pie.getByRole("menuitem")).toHaveCount(4);
    await expect(item("Explore")).toHaveAttribute("title", "Plot response");
    await expect(page.locator(".er-object-actions:visible")).toHaveCount(0);
    await item("Explore").click();
    await page
      .getByRole("dialog", { name: "Choose a response to plot", exact: true })
      .getByRole("button", { name: "P against F", exact: true })
      .click();
    const live = page.locator("[data-plot-id]");
    await expect(live).toContainText("Live response");
    await live
      .getByRole("button", { name: "Run checked calculation", exact: true })
      .click();
    const plot = page.getByLabel("Python response artifact", { exact: true });
    await expect(plot).toHaveAttribute("data-status", "current");
    await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");

    if (evidenceEnabled && width === 1440) {
      await power.click({ button: "right", position: { x: 400, y: 25 } });
      await captureEvidence(page, {
        animations: "disabled",
        path: new URL("../screenshots/context-actions.png", import.meta.url)
          .pathname,
      });
      await page.keyboard.press("Escape");
    }
    await power.click({ position: { x: 400, y: 25 } });
    await page.keyboard.press("Shift+Space");
    await expect(pie).toBeVisible();
    const small = await pie.boundingBox();
    expect(small.width).toBeLessThanOrEqual(240);
    await expect(item("Try alternative")).toHaveCount(0);
    if (width === 1440)
      await captureEvidence(page, {
        animations: "disabled",
        path: new URL("../screenshots/canvas-actions.png", import.meta.url)
          .pathname,
      });
    await page.keyboard.press("Escape");
    await power.click({ button: "right", position: { x: 400, y: 25 } });
    await expect(item("Keyboard shortcuts")).toHaveCount(0);
    await item("More actions…").click();
    const numbers = await menu
      .getByRole("menuitem")
      .evaluateAll((nodes) =>
        nodes.map((n) => [
          n.getAttribute("aria-keyshortcuts"),
          n.querySelector("kbd")?.textContent || null,
        ]),
      );
    expect(numbers).toEqual(
      numbers.map((_, i) =>
        i < 9 ? [String(i + 1), String(i + 1)] : [null, null],
      ),
    );
    await expect(item("All actions")).toHaveAttribute("aria-keyshortcuts", "9");
    await page.keyboard.press("9");
    await expect(
      page.getByRole("textbox", { name: "Search commands", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await power.click({ button: "right", position: { x: 400, y: 25 } });
    await item("More actions…").click();
    await item("Try alternative").click();
    expect((await saved()).page.contexts).toHaveLength(2);
    await expect(
      page.getByLabel("Artifact comparison", { exact: true }),
    ).toContainText("Original");
    const originalButton = page.getByRole("button", {
      name: "Original",
      exact: true,
    });
    const scenarioBounds = await page
      .getByRole("group", { name: "Design scenarios", exact: true })
      .boundingBox();
    const drawingBounds = await page
      .locator(".drawing-toolbar-host")
      .boundingBox();
    if (width === 1440) {
      expect(scenarioBounds.x + scenarioBounds.width).toBeLessThanOrEqual(
        drawingBounds.x,
      );
      expect(scenarioBounds.y + scenarioBounds.height / 2).toBeCloseTo(
        drawingBounds.y + drawingBounds.height / 2,
        0,
      );
    } else {
      expect(scenarioBounds.y + scenarioBounds.height).toBeLessThanOrEqual(
        drawingBounds.y,
      );
    }
    await originalButton.click();

    await power.click({ button: "right", position: { x: 400, y: 25 } });
    await item("Trace").click();
    await expect(
      page.getByRole("dialog", { name: "Connections", exact: true }),
    ).toContainText("F");
    await page.keyboard.press("Escape");

    // Header and keyboard entry points use the same contextual menu.
    await page
      .getByRole("button", { name: "Open canvas actions", exact: true })
      .click();
    await expect(menu).toBeFocused();
    await expect(contextual).toBeVisible();
    const triggerBox = await page
      .getByRole("button", { name: "Open canvas actions", exact: true })
      .boundingBox();
    const menuBox = await contextual.boundingBox();
    expect(menuBox.x).toBeCloseTo(triggerBox.x, 0);
    expect(menuBox.y).toBeCloseTo(triggerBox.y + triggerBox.height + 5, 0);
    await item("Plot options…").focus();
    await page.keyboard.press("ArrowRight");
    await expect(item("Open checked response plot (P / F)")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(item("Plot options…")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(item("Edit equation")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(editor).toHaveValue("P = F*v");
    await editor.press("End");
    await editor.press("Shift+Space");
    await expect(editor).toHaveValue("P = F*v ");
    await expect(menu).toHaveCount(0);
    await editor.fill("P = F*v");
    await editor.click({ button: "right" });
    await expect(menu).toHaveCount(0);
    await expect(editor).toBeVisible();
    await editor.press("Escape");
    await page.keyboard.press("Shift+F10");
    await expect(contextual).toBeVisible();
    await page.keyboard.press("Escape");

    // Search remains an independent path to the optional experiment.
    await page
      .getByRole("button", { name: "Search objects and commands", exact: true })
      .click();
    const search = page.getByRole("textbox", {
      name: "Search commands",
      exact: true,
    });
    await search.fill("Marking");
    await search.press("Shift+Space");
    await expect(search).toHaveValue("Marking ");
    await expect(menu).toHaveCount(0);
    await page
      .getByRole("button")
      .filter({ hasText: "Marking menu (experimental)" })
      .click();
    await expect(pie.getByRole("menuitem")).toHaveCount(4);
    await page.keyboard.press("Control+k");
    await expect(menu).toHaveCount(0);
    await expect(search).toBeFocused();
    await search.press("Escape");

    // Multi-selection exposes spatial and model operations, preserving definitions.
    const quantities = page.locator('.er-region[data-kind="quantity"]');
    for (const quantity of await quantities.all())
      await quantity.click({ modifiers: ["Shift"] });
    const outlines = page.locator(".er-selection-outline");
    expect(await outlines.count()).toBeGreaterThan(0);
    for (const outline of await outlines.all()) {
      await expect(outline).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(outline).toHaveCSS("pointer-events", "none");
    }
    const selectionToolbar = page.getByRole("toolbar", {
      name: "Canvas selection",
      exact: true,
    });
    const selectionLayout = () =>
      page.locator(".er-canvas").evaluate((canvas) => {
        const viewport = canvas.parentElement.getBoundingClientRect();
        const tools = canvas.parentElement.querySelector(".er-selection-tools");
        const toolbar = tools.getBoundingClientRect();
        // A docked toolbar has its own row below the scrollport. A plot's
        // DOM box can extend behind it, but its painting is clipped.
        const docked = tools.hasAttribute("data-docked");
        const boxes = [...canvas.querySelectorAll(".er-selection-outline")].map(
          (node) => node.getBoundingClientRect(),
        );
        return {
          clear: docked
            ? toolbar.top >= canvas.getBoundingClientRect().bottom &&
              ["auto", "hidden", "scroll", "clip"].includes(
                getComputedStyle(canvas).overflowY,
              )
            : [
                ...boxes,
                ...[
                  ...canvas.querySelectorAll(
                    ".er-region,.er-artifact,.er-plot",
                  ),
                ].map((n) => n.getBoundingClientRect()),
              ].every(
                (b) =>
                  b.bottom <= toolbar.top ||
                  b.top >= toolbar.bottom ||
                  b.right <= toolbar.left ||
                  b.left >= toolbar.right,
              ),
          inside:
            toolbar.left >= viewport.left &&
            toolbar.right <= viewport.right &&
            toolbar.top >= viewport.top &&
            toolbar.bottom <= viewport.bottom,
        };
      });
    await expect(selectionToolbar).toBeVisible();
    await expect
      .poll(async () => {
        const layout = await selectionLayout();
        return layout.inside && layout.clear;
      })
      .toBe(true);
    // At the top edge, another row can also occupy the space below. Neither may be covered.
    const originalScroll = await page
      .locator(".er-canvas")
      .evaluate((canvas) => {
        const original = canvas.scrollTop;
        const top = Math.min(
          ...[...canvas.querySelectorAll(".er-selection-outline")].map(
            (node) => node.getBoundingClientRect().top,
          ),
        );
        canvas.scrollTop += top - canvas.getBoundingClientRect().top - 4;
        return original;
      });
    await expect
      .poll(async () => {
        const layout = await selectionLayout();
        return layout.inside && layout.clear;
      })
      .toBe(true);
    await page.locator(".er-canvas").evaluate((canvas, top) => {
      canvas.scrollTop = top;
    }, originalScroll);
    await quantities.first().click({ button: "right" });
    await expect(item("Group")).toBeVisible();
    await expect(item("Make model")).toBeVisible();
    const beforeGroup = (await saved()).page;
    await item("Group").click();
    await expect(page.locator(".cs-group")).toHaveCount(1);
    await expect(page.locator(".cs-group")).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    await expect(page.locator(".cs-group-head")).toHaveCSS(
      "background-color",
      "rgb(53, 60, 72)",
    );
    expect((await saved()).page.regions).toEqual(beforeGroup.regions);
    await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");

    // The new shortcut leaves ordinary Space-drag navigation intact.
    const camera = () =>
      page.locator(".er-canvas").evaluate((node) => ({
        x: node.scrollLeft - Number(node.dataset.canvasOriginX || 0),
        y: node.scrollTop - Number(node.dataset.canvasOriginY || 0),
      }));
    const beforePan = await camera();
    await page.mouse.move(width - 70, 850);
    await page.keyboard.down("Space");
    await page.mouse.down();
    await page.mouse.move(width - 170, 750, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    const afterPan = await camera();
    expect(afterPan.x - beforePan.x).toBeCloseTo(100, 0);
    expect(afterPan.y - beforePan.y).toBeCloseTo(100, 0);
    await expect(menu).toHaveCount(0);
    await context.close();
  }
  expect(errors).toEqual([]);
  console.log(
    "Canvas actions: right-click lists, Shift+Space pie gestures, source targeting, live plots, alternatives, tracing, keyboard access, native text editing, grouping and edge placement pass at two viewport sizes.",
  );
} finally {
  await browser.close();
}
