import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, height, area] = [
    "width = 30 cm",
    "height = 4 m",
    "area = width*height",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 60 + 86 * i });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const open = () =>
    openCanvasPage(browser, {
      storage: legacyWorkspace(session.state, []),
      viewport: { width: 1480, height: 980 },
    });
  const { page, errors } = await open();
  const read = async () => (await readWorkspace(page)).page;
  const original = await read();
  const region = (id) => page.locator(`[data-region-id="${id}"]`).first();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const pane = page.getByRole("region", { name: "Live design", exact: true });
  await region(area).click({ position: { x: 3, y: 3 } });
  await click("Plot search");
  const plots = page.locator(".cs-search");
  const first = plots.first();
  const score = first.locator(".cs-readout strong");
  const waitFor = async (locator) => {
    await expect(locator).toBeVisible({ timeout: 10000 });
  };
  await waitFor(score);
  await expect(pane).toHaveCount(0);
  await expect(score).not.toHaveText("—");
  await waitFor(field("Drag goal"));
  const snapshot = await read();
  const base = await score.innerText();
  await click("Pin design");
  await field("Horizontal variable").selectOption(height);
  await expect(field("Vertical variable")).toHaveValue(width);
  await field("Horizontal variable").selectOption(width);
  await field("Design field").press("ArrowRight");
  await expect(score).not.toHaveText(base);
  await field("Score limit").fill("500000");
  await expect(score).toHaveAttribute("data-match", "false");
  await click("Drivers");
  await field("Value of width").fill("32");
  await field("Value of width").press("Enter");
  await click("Auto-size height");
  await waitFor(field("Probe curve"));
  await click("Auto-size height");
  await click("Edit range for width");
  await field("Max width").fill("1");
  await click("Create branch");
  await expect(first.getByRole("alert")).toContainText("increasing bounds");
  await field("Max width").fill("40");
  await field("Min width").fill("31");
  await click("Create branch");
  await expect(first.getByRole("alert")).toContainText("pinned value");
  await click("Close drivers");
  await waitFor(field("Design field"));
  await expect.poll(read).toEqual(snapshot);
  await click("Save search");
  await expect
    .poll(async () => (await read()).problems[0].discoveries.length)
    .toBe(2);
  const saved = await read();
  const firstPlot = saved.regions.find((r) => r.liveView);
  const entry = saved.problems[0].discoveries[1];
  expect(firstPlot.liveView.panels[0].entry).toBe(entry.id);
  expect(entry.live.inputs[width]).toBeCloseTo(0.32);
  expect(entry.live.limits[area]).toBe(500000);
  await click("Branch");
  await expect(plots).toHaveCount(2);
  await expect(pane).toHaveCount(0);
  const fork = await read();
  const child = fork.problems.at(-1).discoveries[0];
  expect(child.view.parent).toEqual({
    problem: saved.problems[0].id,
    entry: entry.id,
    live: entry.live,
  });
  expect(fork.regions.filter((r) => !r.liveView)).toEqual(original.regions);
  await waitFor(plots.last().getByLabel("Overlay reference matches"));
  await expect(first).toBeInViewport({ ratio: 0.98 });
  await expect(plots.last()).toBeInViewport({ ratio: 0.98 });
  await click("Undo");
  await expect.poll(read).toEqual(saved);
  await click("Undo");
  await expect.poll(read).toEqual(snapshot);
  await click("Undo");
  await expect.poll(read).toEqual(original);
  await region(area).click({ position: { x: 3, y: 3 } });
  await click("Live design for selection");
  await pane.getByLabel("Goal limit", { exact: true }).fill("2");
  await click("Place on canvas");
  await expect(pane).toHaveCount(0);
  await expect(field("Score limit")).toHaveValue("2");
  expect(errors).toEqual([]);
  session.dispose();
});
