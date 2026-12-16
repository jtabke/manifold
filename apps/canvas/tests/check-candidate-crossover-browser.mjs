import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, gain, bias, score, check] = [
    "width=1 cm",
    "gain=1",
    "bias=4 cm",
    "score=width*gain+bias",
    "score<=65 mm",
  ].map((text, i) => {
    const id = session.create({ x: 55, y: 50 + i * 78 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  session.setResultDisplayUnit(score, "mm");
  const steep = session.saveScenario("Steep", [
    { region: gain, text: "gain=2" },
    { region: bias, text: "bias=2 cm" },
  ]);
  const problem = saveEngineeringProblem(session, {
    name: "Operating envelope",
    space: {
      variables: [{ id: width, low: 0, high: 0.04, steps: 3 }],
      objective: { id: score, mode: "max" },
      requirements: [check],
      cases: [{ name: "Fixed gain", inputs: { [gain]: 2.5 } }],
    },
  });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 900 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const state = async () => (await readWorkspace(page)).page;
  const baseline = await state();
  await button("Focus workspace").click();
  await button("Candidates").click();
  await button("Trade space").click();
  await field("Test conditions").selectOption(problem);
  const banner = button("Explore crossovers");
  await expect(banner).toContainText("lead changes");
  await expect(banner).toContainText("cm");
  await banner.click();
  await field("Crossover case").selectOption("0");
  await field("Design B").selectOption(steep);
  await expect(field("Shared input")).toHaveValue(width);
  const slider = page.locator(".cross-slider");
  await expect(slider).toBeVisible();
  await field("Sweep minimum").fill("5");
  await expect(slider).toHaveCount(0);
  await expect(button("Try A")).toHaveCount(0);
  await field("Sweep minimum").fill("1");
  await field("Crossover target").fill("70");
  await field("Initial samples").fill("13");
  const changes = page.locator(".cx-events");
  await expect(changes.locator('[data-kind="target"]').first()).toBeVisible();
  await expect(changes.locator('[data-kind="check"]').first()).toBeVisible();
  await changes.locator('[data-kind="lead"] button').last().click();
  await expect(page.locator(".cx-bottom")).toContainText("B leads");
  await slider.press("Home");
  await expect(slider).toHaveAttribute("aria-valuenow", "1");
  await expect(page.locator(".cx-bottom")).toContainText("A leads");
  expect(await state()).toEqual(baseline);
  await button("Save investigation").click();
  const form = page.getByRole("form", { name: "Save investigation" });
  await form
    .getByRole("textbox", { name: "Investigation name" })
    .fill("Width switch");
  await form
    .getByRole("button", { name: "Save investigation", exact: true })
    .click();
  await expect
    .poll(async () => (await state()).problems[0].investigations?.[0]?.request)
    .toMatchObject({
      plot: problem,
      caseIndex: 0,
      input: width,
      unit: "cm",
      outputUnit: "mm",
      low: 1,
      high: 4,
      samples: 13,
      target: 70,
      pair: [baseline.active, steep],
    });
  const saved = await state();
  await page.reload();
  await button("Open investigations").click();
  await expect(slider).toBeVisible();
  await button("Run investigation Width switch").click();
  await expect(field("Sweep minimum")).toHaveValue("1");
  await expect(field("Crossover target")).toHaveValue("70");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(slider).toBeVisible();
  expect(
    await page
      .locator(".cx-view")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuenow", "4");
  await button("Try B").click();
  const trial = page.locator(".focus-trial");
  await expect(trial).toBeVisible();
  for (const [name, value] of [
    ["width", "4"],
    ["gain", "2"],
    ["bias", "2"],
  ]) {
    await trial
      .getByRole("button", { name: "Vary " + name + " in trial", exact: true })
      .click();
    await expect(
      trial.getByLabel("Exploration value " + name, { exact: true }),
    ).toHaveValue(value);
  }
  expect(await state()).toEqual(saved);
  expect(errors).toEqual([]);
  await page.close();
});
