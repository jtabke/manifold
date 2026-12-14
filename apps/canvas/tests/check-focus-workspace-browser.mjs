import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, , current, power] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
  ].map((text, i) => {
    const id = session.create({ x: 55, y: 50 + i * 78 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const plot = session.addPlot(power, supply);
  session.move(plot, { x: 500, y: 60 });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 900 },
  });
  const trial = page.locator(".focus-trial");
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const action = (name) => button(name, trial).click();
  const start = async () => {
    await button("Explore").click();
    await button("Explore supply").click();
    await expect(trial).toBeVisible();
  };
  const value = trial.getByLabel("Exploration value supply");
  const set = async (n) => {
    await value.fill(String(n));
    await value.press("Enter");
  };
  const state = async () => (await readWorkspace(page)).page;
  const original = await state();
  const focus = button("Focus workspace");
  await expect(focus).toHaveAttribute("aria-pressed", "false");
  await focus.click();
  await page.reload();
  await expect(focus).toHaveAttribute("aria-pressed", "true");
  await start();
  await set(16);
  await expect(page.getByLabel("Display options for supply")).toHaveCSS(
    "opacity",
    "0",
  );
  const output = trial.getByLabel("Trial output");
  await expect(output).toHaveValue(power);
  await expect(trial).toContainText("32 W");
  await expect(trial).toContainText("1 failed");
  await action("Ask about trial");
  const summary = page.locator(".assistant-focus-summary");
  await expect(summary).toContainText("Saved 12 V → Trial 16 V");
  await expect(summary).toContainText("Saved 18 W → Trial 32 W");
  await expect(trial.locator(".ft-actions")).toBeHidden();
  await button("Hide chat").click();
  await action("Expand trial");
  await action("Set reference");
  await action("Table");
  const table = trial.getByRole("table", { name: "Trial samples" });
  await table.getByRole("button").first().click();
  await expect(value).not.toHaveValue("16");
  await action("Recall 16 V");
  await action("Math");
  await expect(trial.getByLabel("Trial math")).toContainText("current");
  await output.selectOption(current);
  await expect(trial.locator(".tv-readings")).toContainText("2 A");
  await button("New canvas tab").click();
  await expect(
    page.locator(".canvas-tabs").getByRole("tab", { selected: true }),
  ).not.toHaveText("Overview");
  await expect(trial.getByLabel("Trial math")).toBeVisible();
  await expect(value).toHaveValue("16");
  await expect(output).toHaveValue(current);
  await action("Plot");
  await trial.getByLabel("Trial plot for supply").press("ArrowLeft");
  await expect(value).not.toHaveValue("16");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button("Accept value", trial)).toBeInViewport({ ratio: 1 });
  await action("Recall 16 V");
  await action("Clear");
  await action("Cancel");
  await expect(trial).toHaveCount(0);
  expect(await state()).toEqual(original);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  const scrub = page
    .locator('[data-region-id="' + supply + '"] .er-scrubbable')
    .first();
  const box = await scrub.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(trial).toBeVisible();
  await expect(value).not.toHaveValue("12");
  expect(await state()).toEqual(original);
  await set(16);
  await action("Accept value");
  const result = page.locator('[data-result-for="power"]').first();
  await expect(result).toContainText("32 W");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(result).toContainText("18 W");
  await start();
  await set(16);
  await action("Keep as alternative");
  await expect.poll(async () => (await state()).contexts.length).toBe(2);
  expect((await state()).regions).toEqual(original.regions);
  await page.getByLabel("Undo", { exact: true }).click();
  await expect.poll(state).toEqual(original);
  expect(errors).toEqual([]);
});
console.log(
  "Focus workspace, trial views, reference, tabs, scrub, Accept, Keep and Undo passed.",
);
