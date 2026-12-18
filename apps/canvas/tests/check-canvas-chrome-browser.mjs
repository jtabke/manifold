import { readDownload } from "./browser-harness.mjs";
import { launchBrowser } from "../../../scripts/browser.mjs";
import { chromium, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { RegionSession } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { readWorkspace, readWorkspaceBytes } from "./browser-workspace.mjs";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await launchBrowser(chromium);
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.showSaveFilePicker = undefined;
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base);
  const title = page.getByLabel("Document title", { exact: true });
  const button = (name) =>
    page.getByRole("button", {
      name: name === "Zoom" ? /^Zoom: / : name,
      exact: true,
    });
  const current = () => {
    const id = new URL(page.url()).searchParams.get("canvas");
    return readWorkspace(
      page,
      `manifold.artifact-experiment.v1${id ? `.canvas-${id}` : ""}`,
    );
  };
  const expectTheme = async (name) => {
    const graphite = name === "graphite";
    const logo = graphite
      ? "/manifold-aurora-small.svg"
      : "/manifold-logo-icon.png";
    const app = page.locator(".er-app");
    await expect(app).toHaveAttribute("data-theme", name);
    await expect(app).toHaveCSS(
      "background-color",
      graphite ? "rgb(11, 14, 19)" : "rgb(24, 23, 28)",
    );
    const mark = page.locator(".er-brand img");
    await expect(mark).toHaveAttribute("src", logo);
    await mark.evaluate((img) => img.decode());
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
      "href",
      logo,
    );
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      "content",
      graphite ? "#12161f" : "#222027",
    );
  };
  const switchTheme = async (from, to) => {
    await button("View").click();
    const options = page.getByRole("group", { name: "Theme", exact: true });
    const choice = (name) => options.getByRole("button", { name, exact: true });
    await expect(choice(from)).toHaveAttribute("aria-pressed", "true");
    await expect(choice(to)).toHaveAttribute("aria-pressed", "false");
    await choice(to).click();
    await expect(button("View")).toBeFocused();
    await expect(options).toHaveCount(0);
    await expectTheme(to.toLowerCase());
  };
  await expectTheme("graphite");
  await expect(button("Write equation or note")).toHaveCount(0);
  await expect(button("Select / Edit")).toHaveAttribute("aria-pressed", "true");
  await page.locator(".er-canvas").click({ position: { x: 24, y: 24 } });
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await writer.fill("mass = 2 kg");
  await writer.press("Escape");
  await page.locator(".er-canvas").focus();
  await page.keyboard.press("Enter");
  await expect(writer).toHaveValue("mass = 2 kg");
  await writer.press("Escape");
  await expect(title).toHaveValue("Untitled document");
  await title.fill("Thermal balance");
  // Composing Enter/Escape must keep the unaccepted name and text focus intact.
  for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const key of ["Enter", "Escape"]) {
      const untouched = await title.evaluate(
        (node, options) =>
          node.dispatchEvent(
            new KeyboardEvent("keydown", {
              bubbles: true,
              cancelable: true,
              ...options,
            }),
          ),
        { key, ...composition },
      );
      expect(untouched).toBe(true);
      await expect(title).toBeFocused();
      await expect(title).toHaveValue("Thermal balance");
      expect((await current()).page.title).toBeUndefined();
    }
  }
  await title.press("Enter");
  await expect
    .poll(async () => (await current()).page.title)
    .toBe("Thermal balance");
  await expect(page).toHaveTitle("Thermal balance — Manifold");
  await title.fill("Discard this name");
  await title.press("Escape");
  await expect(title).toHaveValue("Thermal balance");
  // A personal theme change preserves the saved workspace and the next Undo.
  const beforeTheme = await readWorkspaceBytes(page);
  await switchTheme("Graphite", "Classic");
  expect(await readWorkspaceBytes(page)).toEqual(beforeTheme);
  await button("Undo").click();
  await expect(title).toHaveValue("Untitled document");
  await button("Redo").click();
  await expect(title).toHaveValue("Thermal balance");

  // Download finishes even an unblurred name, and the name is authored file data.
  await title.fill("Pump sizing");
  const downloading = page.waitForEvent("download");
  await title.press("ControlOrMeta+s");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Pump sizing.manifold");
  const bytes = await readDownload(download);
  expect((await decodeWorkspace(bytes.toString())).page.title).toBe(
    "Pump sizing",
  );
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "different-transport-name.manifold",
    mimeType: "application/json",
    buffer: bytes,
  });
  await page.waitForURL(/\?canvas=/);
  await expect(title).toHaveValue("Pump sizing");
  await page.reload();
  await expect(title).toHaveValue("Pump sizing");
  await expectTheme("classic");
  const other = await context.newPage();
  await other.goto(base);
  await expect(other.locator(".er-canvas")).toBeVisible();
  await expect(other.locator(".er-app")).toHaveAttribute(
    "data-theme",
    "classic",
  );
  await switchTheme("Classic", "Graphite");
  await expect(other.locator(".er-app")).toHaveAttribute(
    "data-theme",
    "graphite",
  );
  await other.close();
  await page.evaluate(() =>
    localStorage.setItem("manifold.canvasTheme", "unknown"),
  );
  await page.reload();
  await expectTheme("graphite");
  await expect(title).toHaveValue("Pump sizing");

  // Older documents use the actual incoming filename, without changing their mathematics.
  const legacy = new RegionSession();
  legacy.write(legacy.create(), "mass = 2 kg");
  const previousURL = page.url();
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "Original machine.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(archive(legacy.native())),
  });
  await page.waitForURL((url) => url.href !== previousURL);
  await expect(title).toHaveValue("Original machine");
  expect((await current()).page.regions).toEqual(legacy.state.regions);

  // Disclosures stay within the viewport and preserve normal keyboard focus.
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(title).toBeVisible();
    const layout = await page.locator(".er-app").evaluate((app) => ({
      width: app.clientWidth,
      scroll: app.scrollWidth,
      canvas: app.querySelector(".er-canvas").getBoundingClientRect().height,
    }));
    expect(layout.scroll).toBeLessThanOrEqual(layout.width);
    expect(layout.canvas).toBeGreaterThan(600);
    for (const name of [
      "File",
      "View",
      "Insert",
      "Shapes",
      "More drawing tools",
      "Zoom",
    ]) {
      await button(name).click();
      await expect(button(name)).toHaveAttribute("aria-expanded", "true");
      const panel = page.getByRole("group", {
        name: `${name} commands`,
        exact: true,
      });
      const bounds = await panel.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(7);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 7);
      await page.keyboard.press("Escape");
      await expect(button(name)).toBeFocused();
      await expect(panel).toHaveCount(0);
    }
    // The primary actions and navigation never drift off either edge.
    for (const name of [
      "File",
      "Search objects and commands",
      "Ask assistant",
      "Download file",
      "Insert",
      "Select / Edit",
      "Pan canvas",
      "Zoom",
      "Keyboard shortcuts",
    ]) {
      const bounds = await button(name).boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
  }
  await button("File").click();
  await page.keyboard.press("Tab");
  await expect(button("New canvas")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button("File")).toBeFocused();
  await button("View").click();
  await title.click();
  await expect(button("View")).toHaveAttribute("aria-expanded", "false");

  // Insert hands off to the standard worksheet writer, even from Pan or Pen.
  await button("Pen").click();
  await button("Pan canvas").click();
  await button("Insert").click();
  await page.keyboard.press("Tab");
  await expect(button("Equation or note")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(writer).toBeFocused();
  await expect(button("Pan canvas")).toHaveAttribute("aria-pressed", "false");
  await expect(button("Select / Edit")).toHaveAttribute("aria-pressed", "true");
  await writer.fill("total = 2*mass");
  await writer.press("Escape");
  await expect(page.locator('[data-result-for="total"]')).toContainText("4 kg");
  await button("Undo").click();
  await expect(page.locator('[data-result-for="total"]')).toHaveCount(0);

  await button("Insert").click();
  const chooser = page.waitForEvent("filechooser");
  await button("Import CSV…").click();
  await (
    await chooser
  ).setFiles({
    name: "sample.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("mass [kg]\n2"),
  });
  await expect(page.getByLabel("Data source sample.csv")).toBeVisible();
  await button("Undo").click();
  await expect(page.getByLabel("Data source sample.csv")).toHaveCount(0);
  await button("Insert").click();
  await button("External reference…").click();
  await expect(page.getByLabel("Reference name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Reference name")).toHaveCount(0);

  // Keep document, scenarios, tools and navigation on one desktop row.
  // A narrow viewport can reflow them without moving commands off screen.
  await page.setViewportSize({ width: 1440, height: 900 });
  const study = new RegionSession();
  const mass = study.create();
  study.write(mass, "mass = 2 kg");
  for (let i = 1; i <= 3; i++)
    study.saveScenario("Wide tolerance prototype " + i, [
      { region: mass, text: "mass = " + (i + 2) + " kg" },
    ]);
  const prior = page.url();
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "Wing loading study.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(archive(study.native())),
  });
  await page.waitForURL((url) => url.href !== prior);
  const header = page.locator('header[aria-label="Document"]');
  const scenario = header.getByLabel("Design scenario", { exact: true });
  await expect(scenario).toHaveValue(study.state.active);
  for (const width of [1440, 1280, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const box = await header.boundingBox();
    if (width >= 1280) expect(box.height).toBeLessThanOrEqual(60);
    for (const control of [
      title,
      scenario,
      button("Compare designs"),
      button("Insert"),
      button("Download file"),
      button("Ask assistant"),
    ]) {
      await expect(control).toBeInViewport({ ratio: 0.99 });
    }
  }
  await scenario.selectOption(study.state.contexts[1].id);
  await expect
    .poll(async () => (await current()).page.active)
    .toBe(study.state.contexts[1].id);
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Overlay original").click();
  await expect(button("Overlay original")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Overlay original").click();
  study.dispose();

  // A legacy browser-only title is migrated into the portable document once.
  const migrated = await browser.newContext();
  const older = await migrated.newPage();
  older.on("pageerror", (error) => errors.push(error.message));
  await older.addInitScript(() =>
    localStorage.setItem("manifold.canvas-title.v1", "Legacy study"),
  );
  await older.goto(base);
  await expect(older.getByLabel("Document title", { exact: true })).toHaveValue(
    "Legacy study",
  );
  await expect
    .poll(async () => (await readWorkspace(older)).page.title)
    .toBe("Legacy study");
  expect(errors).toEqual([]);
  console.log(
    "Canvas chrome: personal themes, portable naming, filename fallback, draft/Undo semantics, grouped actions, keyboard disclosures and five responsive widths pass.",
  );
} finally {
  await browser.close();
}
