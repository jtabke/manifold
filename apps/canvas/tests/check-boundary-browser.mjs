import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [size, rate, base, load, , , , score, area] = [
    "size=7 kg",
    "rate=1800 W/kg",
    "base=15 kg",
    "load=15 kW",
    "capacity=25 kg",
    "margin=100*(capacity-base-size)/capacity",
    "left=size*rate-load",
    "score=min(margin,100*left/(size*rate))",
    "area=size*size/(1 kg*1 kg)",
  ].map((text, i) => {
    const id = session.create({ x: 55, y: 50 + i * 78 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const plot = session.addPlot(score, size);
  session.move(plot, { x: 500, y: 55 });
  setDesignSpace(session, plot, {
    variables: [{ id: size, low: 6, high: 12, steps: 3 }],
    objective: { id: score, mode: "max" },
    requirements: [],
    cases: [
      { name: "Heavy", inputs: { [base]: 16 } },
      { name: "Peak", inputs: { [load]: 18000 } },
    ],
  });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 900 },
  });
  const trial = page.locator(".focus-trial");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) => trial.getByLabel(name, { exact: true });
  const state = async () => (await readWorkspace(page)).page;
  const before = await state();
  await click("Focus workspace");
  await click("Explore");
  await click("Explore size");
  await field("Trial output").selectOption(score);
  await click("Target");
  await field("Output target").fill("3");
  await click("Together");
  await field("Goal for score").selectOption("atLeast");
  await field("Solve for").selectOption(plot);
  const why = trial.locator(".bl-why");
  await expect(why).toHaveAttribute("data-conflict", "true");
  await click("Compare assumptions");
  await trial.locator(".sp-setup summary").click();
  await click("Clear selection");
  await field("Compare rate").check();
  await field("rate comparison minimum").fill("1800");
  await field("rate comparison maximum").fill("2500");
  await trial.locator(".sp-setup summary").click();
  await trial.locator(".sr-row > summary").click();
  await click("Trace limits for rate");
  const chart = trial.getByRole("slider", { name: "Trace rate" });
  await expect(chart).toBeVisible();
  await expect(field("Boundary input")).toHaveValue(rate);
  await expect(why).toContainText("rate ≥ 2249");
  await why.locator(":scope > summary").click();
  await expect(why).toContainText("Heavy · size ≤ 8.25 kg");
  const peak = why.locator("li").filter({ hasText: "Peak · rate" });
  await peak.locator("summary").click();
  await expect(peak).toContainText("left=size*rate-load");
  await why.locator(":scope > summary").click();
  await expect(trial.locator(".jr-option")).toContainText("3/3 cases pass");
  await field("Boundary metric").selectOption(size);
  const sample = field("Boundary sample");
  await chart.press("Home");
  await expect(sample).toHaveValue("0");
  await expect(trial.locator(".jr-option")).toHaveAttribute(
    "data-matched",
    "false",
  );
  await chart.press("ArrowRight");
  await expect(sample).toHaveValue("1");
  await chart.press("End");
  await expect(chart).toHaveAttribute("aria-valuetext", /2500 W\/kg/);
  await expect(trial.locator(".jr-option")).toHaveAttribute(
    "data-matched",
    "true",
  );
  await field("Boundary samples").fill("1");
  await expect(chart).toHaveCount(0);
  await expect(
    trial.getByRole("button", { name: "Ask about output target" }),
  ).toBeDisabled();
  await field("Boundary samples").fill("7");
  await expect(chart).toBeVisible();
  await click("Edit range for rate");
  await field("rate maximum").fill("2000");
  await expect(why).toHaveAttribute("data-conflict", "true");
  await expect(chart).toBeVisible();
  await expect(trial.locator(".bl-panel")).toContainText("No sampled match");
  await field("rate maximum").fill("2500");
  await expect(why).toHaveAttribute("data-conflict", "false");
  await expect(chart).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await trial.getByRole("button", { name: /Lowest match/ }).click();
  const selection = await sample.inputValue();
  expect(
    await trial
      .locator(".ft-content")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true);
  await click("Try boundary point");
  await expect(trial.locator(".ft-axis")).toHaveCount(2);
  expect(await state()).toEqual(before);
  await click("Back to trial");
  await expect(sample).toHaveValue(selection);
  await expect(field("Boundary samples")).toHaveValue("7");
  await expect(field("Boundary metric")).toHaveValue(size);
  await click("Options");
  await why.locator(":scope > summary").click();
  await click("Trace limits for size");
  await expect(field("Boundary input")).toHaveValue(size);
  await field("Add outcome").selectOption(area);
  await field("Goal for area").selectOption("atLeast");
  await field("Target area").fill("64");
  await expect(chart).toHaveCount(0);
  await expect(trial.getByRole("slider", { name: "Trace size" })).toBeVisible();
  await why.locator(":scope > summary").click();
  await why.getByText("Range test", { exact: true }).click();
  await expect(why).toContainText("equations conflict across the full range");
  await expect(why).toContainText("area=size*size");
  await trial.getByRole("button", { name: /Lowest match/ }).click();
  await click("Try boundary point");
  await click("Accept design");
  await expect.poll(state).not.toEqual(before);
  await page.setViewportSize({ width: 1280, height: 900 });
  await click("Undo");
  await expect.poll(state).toEqual(before);
  expect(errors).toEqual([]);
});
console.log(
  "Equation limits, case traces, profile sampling and keyboard selection, stale invalidation, mobile Try, Back and Undo passed.",
);
