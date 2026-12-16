import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, resistance, current, power] = [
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
  session.move(plot, { x: 425, y: 60 });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 900 },
  });
  const trial = page.locator(".er-exploration-controls");
  const click = (name) =>
    trial.getByRole("button", { name, exact: true }).click();
  const field = (name) => trial.getByLabel(name, { exact: true });
  const state = async () => (await readWorkspace(page)).page;
  const original = await state();
  const grip = page.getByRole("slider", {
    name: "Pull power by varying supply",
  });
  // Pull beyond the curve. Keep the requested target, not the closest point.
  await grip.press("End");
  const requested = Number(await grip.getAttribute("aria-valuenow"));
  await expect(page.locator(".og-reading")).toContainText("Closest sample");
  await field("Add outcome").selectOption(current);
  await expect(field("Target power")).toHaveValue(String(requested));
  await expect(trial.locator(".jt-rail")).toHaveCount(2);
  await field("Goal for power").selectOption("atLeast");
  await field("Goal for current").selectOption("atMost");
  await field("Target power").fill("22.5");
  await field("Target current").fill("1.5");
  const rail = field("Adjust target for power");
  await rail.press("Shift+ArrowRight");
  expect(Number(await field("Target power").inputValue())).toBeGreaterThan(
    22.5,
  );
  await field("Target power").fill("22.5");
  const tradeoffs = trial.locator(".jt-tradeoffs");
  await expect(tradeoffs).toBeVisible();
  const box = await trial.locator(".jt-rail-thumb").last().boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 23, y, { steps: 3 });
  await expect
    .poll(async () => Number(await field("Target current").inputValue()))
    .toBeGreaterThan(1.5);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(field("Target current")).toHaveValue("1.5");
  await click("Find compromises");
  const rows = tradeoffs.locator("article");
  await expect(rows).toHaveCount(2, { timeout: 15000 });
  await expect(rows.first()).toContainText("≥22.5 W");
  await expect(rows.last()).toContainText("≤1.5 A");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await trial
      .locator(".ft-content")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true);
  const shown = await rows
    .last()
    .locator(".jt-proposal")
    .first()
    .locator("span")
    .last()
    .innerText();
  const proposal = parseFloat(shown);
  expect(proposal).toBeGreaterThanOrEqual(22.5);
  await click("Try relaxing current");
  expect(
    parseFloat(await trial.locator(".tv-readings b").last().innerText()),
  ).toBeCloseTo(proposal, 3);
  expect(await state()).toEqual(original);
  await click("Back to trial");
  await expect(field("Target current")).toHaveValue("1.5");
  await click("Find compromises");
  await expect(rows).toHaveCount(2, { timeout: 15000 });
  await field("Unlock another input").selectOption(resistance);
  await expect(rows).toHaveCount(0);
  await expect(trial.locator(".jr-option").first()).toContainText(
    "2/2 targets met",
  );
  await click("Try joint option 1");
  await click("Accept design");
  await expect.poll(state).not.toEqual(original);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByLabel("Undo", { exact: true }).click();
  await expect.poll(state).toEqual(original);
  expect(errors).toEqual([]);
});
console.log(
  "Plot handoff, multi-goal drag, cancellation, replayed compromises, unlock, narrow layout and Undo pass.",
);
