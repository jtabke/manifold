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
  await action("Target");
  const goal = trial.getByLabel("Output target", { exact: true });
  const chart = trial.getByRole("slider", {
    name: "Output target on supply curve",
  });
  await expect(goal).toHaveValue("18");
  await chart.press("ArrowUp");
  expect(Number(await goal.inputValue())).toBeGreaterThan(18);
  await goal.fill("32.123456789");
  const targetBox = await chart.boundingBox();
  await page.mouse.move(targetBox.x + 50, targetBox.y + 70);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + 50, targetBox.y + 95);
  await expect(goal).not.toHaveValue("32.123456789");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(goal).toHaveValue("32.123456789");
  await goal.fill("32");
  await expect(trial.locator(".tt-try")).toHaveCount(1);
  await action("Compare all 2 inputs");
  await expect(trial.locator(".tt-try")).toHaveCount(2);
  await action("Focus on trial inputs");
  await expect(button("Try supply at 16 V", trial)).toBeVisible();
  await expect(trial.locator(".tt-checks").first()).toContainText("8 W over");
  await goal.fill("");
  await expect(button("Ask about output target", trial)).toBeDisabled();
  await expect(trial.locator(".tt-try")).toHaveCount(0);
  await goal.fill("100");
  await expect(trial).toContainText("No match found for supply");
  await action("Edit target input range");
  const maximum = trial.getByLabel("Target input maximum");
  await maximum.fill("-1");
  await expect(button("Search", trial)).toBeDisabled();
  await maximum.fill("40");
  await action("Search");
  await expect(trial.locator(".tt-try").first()).toBeVisible();
  await goal.fill("32");
  await trial
    .getByLabel("Target input", { exact: true })
    .selectOption(resistance);
  await trial.getByRole("button", { name: /Try resistance at 4.5/ }).click();
  await expect(trial.locator(".tv-readings")).toContainText("32 W");
  await expect(trial.locator(".tv-held")).toContainText("supply = 12");
  expect(await state()).toEqual(original);
  await action("Back to trial");
  await expect(goal).toHaveValue("32");
  await expect(trial.getByLabel("Target input", { exact: true })).toHaveValue(
    resistance,
  );
  await action("Return to trial");
  await expect(value).toHaveValue("12");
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
  // Pulling the result changes only the live trial. Escape during a drag
  // restores the exact pre-gesture input without closing the trial.
  const pull = trial.getByRole("slider", {
    name: "Pull current by varying supply",
  });
  const grip = await pull.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 4, { steps: 3 });
  await expect
    .poll(async () => Number(await value.inputValue()))
    .toBeGreaterThan(16);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(value).toHaveValue("16");
  await pull.press("ArrowDown");
  await expect
    .poll(async () => Number(await value.inputValue()))
    .toBeLessThan(16);
  await expect(trial.locator(".tv-linked").getByRole("status")).toContainText(
    "Reached",
  );
  await pull.press("End");
  await expect(trial.locator(".tv-linked").getByRole("status")).toContainText(
    "Closest sample",
  );
  await expect(value).toHaveValue("19.8");
  await expect(trial.locator(".tv-readings")).toContainText("2.475 A");
  await action("Recall 16 V");
  await trial.getByLabel("Trial plot for supply").press("ArrowLeft");
  await expect(value).not.toHaveValue("16");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button("Accept value", trial)).toBeInViewport({ ratio: 1 });
  await action("Target");
  await expect(button("Return to trial", trial)).toBeInViewport({ ratio: 1 });
  await expect(chart).toBeInViewport();
  expect(
    await trial
      .locator(".ft-content")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await chart.press("Escape");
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
  await action("Target");
  await goal.fill("32");
  await action("Try supply at 16 V");
  await action("Accept value");
  const result = page.locator('[data-result-for="power"]').first();
  await expect(result).toContainText("32 W");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(result).toContainText("18 W");
  await start();
  await action("Target");
  await goal.fill("32");
  await action("Try supply at 16 V");
  await action("Keep as alternative");
  await expect.poll(async () => (await state()).contexts.length).toBe(2);
  expect((await state()).regions).toEqual(original.regions);
  await page.getByLabel("Undo", { exact: true }).click();
  await expect.poll(state).toEqual(original);
  // Two assignments, one coherent reference, one Undo entry.
  const ohms = trial.getByLabel("Exploration value resistance");
  const setOhms = async (v) => {
    await ohms.fill(String(v));
    await ohms.press("Enter");
  };
  const addResistance = async () => {
    await action("Add input");
    await action("Add resistance");
  };
  await start();
  await set(16);
  await action("Set reference");
  await action("Table");
  await addResistance();
  await expect(table).toBeVisible();
  await expect(ohms).toHaveValue("8");
  await setOhms(10);
  await expect(result).toContainText("25.6 W");
  await action("Vary supply in trial");
  await expect(value).toHaveValue("16");
  await expect(
    table.locator('tr[data-reference="true"] td:last-child'),
  ).toHaveText("32");
  await expect(
    table.locator('tr[aria-current="true"] td:last-child'),
  ).toHaveText("25.6");
  await set(15);
  await action("Math");
  await expect(
    trial.locator('[data-source="' + resistance + '"]'),
  ).toContainText("Held");
  await expect(trial.locator('[data-source="' + supply + '"]')).toContainText(
    "Axis",
  );
  await expect(trial).toContainText("all met");
  await action("Plot");
  await expect(trial.locator(".tv-held")).toContainText("resistance = 10");
  await expect(result).toContainText("22.5 W");
  const powerPull = trial.getByRole("slider", {
    name: "Pull power by varying supply",
  });
  await powerPull.press("ArrowUp");
  const requested = Number(await powerPull.getAttribute("aria-valuenow"));
  const voltage = Number(await value.inputValue());
  expect(requested).toBeGreaterThan(22.5);
  expect(voltage ** 2 / 10).toBeCloseTo(requested, 4);
  await expect(trial.locator(".tv-held")).toContainText("resistance = 10");
  expect(await state()).toEqual(original);
  await action("Recall design");
  await expect(value).toHaveValue("16");
  await expect(result).toContainText("32 W");
  await action("Vary resistance in trial");
  await expect(ohms).toHaveValue("8");
  await setOhms(10);
  await action("Set reference");
  await setOhms(11);
  await action("Vary supply in trial");
  await set(15);
  await action("Recall design");
  await expect(result).toContainText("25.6 W");
  await focus.click();
  await expect(button("Accept design", trial)).toBeVisible();
  await focus.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button("Accept design", trial)).toBeInViewport({ ratio: 1 });
  await action("Remove supply from trial");
  await expect(ohms).toHaveValue("10");
  await expect(trial.locator(".tv-readings")).toContainText("14.4 W");
  await action("Cancel");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(result).toContainText("18 W");
  expect(await state()).toEqual(original);

  // Solve P and I simultaneously, then replay the exact assignments as a
  // single reversible trial. A stale result must disappear on every edit.
  await start();
  await action("Set reference");
  await action("Target");
  await goal.fill("22.5");
  await action("Together");
  const joint = trial.getByRole("region", { name: "Joint options" });
  const field = (name) => trial.getByLabel(name, { exact: true });
  const jointPower = field("Target power");
  await expect(jointPower).toHaveValue("22.5");
  await field("Add outcome").selectOption(current);
  const jointCurrent = field("Target current");
  await expect(jointCurrent).toHaveValue("1.5");
  await expect(joint).toContainText("No option met every target");
  await field("Unlock another input").selectOption(resistance);
  const match = joint.locator(".jr-option").first();
  await expect(match).toContainText("2/2 targets met");
  await expect(match.locator(".jr-input td:last-child")).toHaveText([
    "15 V",
    /10 (ohm|Ω)/,
  ]);
  await action("Remove outcome current");
  await expect(button("Compare joint option 2", trial)).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await action("Compare joint option 2");
  await expect(
    joint
      .locator(".jr-option")
      .nth(1)
      .getByRole("table", { name: "Input changes" }),
  ).toBeVisible();
  await field("Add outcome").selectOption(current);
  await expect(match).toContainText("2/2 targets met");
  await action("Lock resistance");
  await expect(joint).toContainText("No option met every target");
  await action("Lock supply");
  await expect(trial).toContainText("Unlock an input");
  await expect(joint).toHaveCount(0);
  await expect(button("Ask about output target", trial)).toBeDisabled();
  await action("Unlock supply");
  await action("Unlock resistance");
  await action("Edit range for supply");
  const high = field("supply maximum");
  await high.fill("0");
  await expect(trial).toContainText("increasing range");
  await high.fill("14");
  await expect(joint).toContainText("No option met every target");
  await high.fill("17");
  await action("Edit range for supply");
  await action("± Tolerance");
  const tol = field("Tolerance for power");
  await tol.fill("0");
  await expect(trial).toContainText("positive tolerance");
  await tol.fill("0.001");
  await jointPower.fill("26");
  await jointPower.fill("22.5");
  await expect(match).toContainText("2/2 targets met");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await trial
      .locator(".ft-content")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await action("Try joint option 1");
  await expect(value).toHaveValue("15");
  await expect(trial.locator(".tv-held")).toContainText("resistance = 10");
  await expect(trial.locator(".tv-readings")).toContainText("Reference");
  await expect(result).toContainText("22.5 W");
  expect(await state()).toEqual(original);
  await action("Back to trial");
  await expect(jointCurrent).toHaveValue("1.5");
  await expect(tol).toHaveValue("0.001");
  await action("Edit range for supply");
  await expect(high).toHaveValue("17");
  await page.setViewportSize({ width: 1280, height: 900 });
  await action("Try joint option 1");
  await action("Accept design");
  await expect(result).toContainText("22.5 W");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect.poll(state).toEqual(original);
  for (const keep of [false, true]) {
    await start();
    await set(15);
    await addResistance();
    await setOhms(10);
    await expect(result).toContainText("22.5 W");
    expect(await state()).toEqual(original);
    await action(keep ? "Keep as alternative" : "Accept design");
    await expect(trial).toHaveCount(0);
    await expect(result).toContainText("22.5 W");
    await expect
      .poll(async () => (await state()).contexts.length)
      .toBe(keep ? 2 : 1);
    if (keep) expect((await state()).regions).toEqual(original.regions);
    await page.getByLabel("Undo", { exact: true }).click();
    await expect(result).toContainText("18 W");
    await expect.poll(state).toEqual(original);
  }
  expect(errors).toEqual([]);
});
console.log(
  "Focus workspace, targeting, trial views, reference, tabs, scrub, Accept, Keep and Undo passed.",
);
