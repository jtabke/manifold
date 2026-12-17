import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, height, area, check] = [
    "width = 30 cm",
    "height = 4 m",
    "area = width*height",
    "area <= 1.5 m^2",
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
  await region(check).click({ position: { x: 3, y: 3 } });
  await click("Seek margin");
  await expect(field("Seek sample by")).toHaveValue(check);
  await click("Close goals and checks");
  await click("Goals and checks");
  await expect(field("Seek sample by")).toHaveValue(check);
  const margin = field("Seek by sampled margin");
  await margin.press("Home");
  await expect(first.locator(".cs-measured")).toContainText("failed");
  await margin.press("End");
  await expect(first.locator(".cs-measured")).toContainText("margin");
  await field("Seek sample by").selectOption(area);
  await field("Seek by sampled score").press("End");
  await expect(score).toHaveAttribute("data-match", "false");
  await click("Set limit");
  await expect(field("Score limit")).not.toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(field("Seek sample by")).toHaveCount(0);
  await click("Reset search");
  await expect(score).toHaveText(base);
  await expect.poll(read).toEqual(snapshot);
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
  await click("Link canvas");
  const trial = region(area).locator(".cs-trial");
  await waitFor(trial);
  const initialTrial = await trial.innerText();
  const input = region(width).locator(".er-scrubbable").first();
  await input.hover();
  const box = await input.boundingBox();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 36, box.y + box.height / 2, {
    steps: 5,
  });
  await expect(trial).not.toHaveText(initialTrial);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(trial).toHaveText(initialTrial);
  await expect(first).toHaveAttribute("data-linked", "source");
  await trial.getByLabel("Unlink canvas").click();
  await expect(trial).toHaveCount(0);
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
  const other = plots.last();
  await other.getByLabel("Horizontal variable").selectOption(height);
  const titles = page.locator(".lv-head strong[role=button]");
  const secondView = region(fork.regions.filter((r) => r.liveView).at(-1).id);
  await field("Document title").focus();
  await page.mouse.move(4, 4);
  await expect(first.locator(".cs-branch")).toHaveCSS("opacity", "0");
  await titles.first().hover();
  await expect(first.locator(".cs-branch")).toHaveCSS("opacity", "1");
  await expect(secondView).toHaveAttribute("data-study-role", "peer");
  await expect(region(width)).toHaveAttribute("data-study-role", "source");
  await titles.first().click();
  await titles.last().click({ modifiers: ["Shift"] });
  await click("Compare probes");
  await expect(first).toHaveAttribute("data-linked", "source");
  await first.getByLabel("Design field").press("ArrowLeft");
  const reading = other.locator(".cs-linked-reading strong");
  await expect(reading).toContainText("Miss");
  await expect(other.locator(".csf-linked")).toBeVisible();
  await expect(other.locator(".cs-linked-reading")).toContainText("Δ 0");
  const remote = await score.innerText();
  await expect(reading).toContainText(remote.trim());
  await expect(other.locator(".cs-score")).not.toHaveText(remote);
  await other.getByLabel("Use linked coordinates").click();
  await expect(other.locator(".cs-score")).toHaveText(remote);
  for (const plot of [first, other]) {
    await plot.getByLabel("Drivers", { exact: true }).click();
    await plot.getByLabel("Auto-size height").click();
    await plot.getByLabel("Close drivers").click();
    await waitFor(plot.getByLabel("Probe curve"));
  }
  await waitFor(other.locator(".cs-curve-linked"));
  await page.keyboard.press("Escape");
  await expect(reading).toHaveCount(0);
  await titles.first().dblclick();
  await waitFor(field("View title"));
  await field("View title").press("Escape");
  await expect(field("View title")).toHaveCount(0);
  await waitFor(first.getByLabel("Probe curve"));
  await expect.poll(read).toEqual(fork);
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
