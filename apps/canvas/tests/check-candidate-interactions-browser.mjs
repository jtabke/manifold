import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { RegionSession } from "../src/regions/document.ts";
await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const [factor, alpha, beta, gamma, score, check] = [
    "factor=1",
    "alpha=0",
    "beta=0",
    "gamma=0",
    "score=factor*(alpha+beta+gamma-2.5)",
    "score<=4",
  ].map((text, i) => {
    const id = s.create({ x: 40, y: 40 + 75 * i });
    expect(s.write(id, text).ok).toBe(true);
    return id;
  });
  const b = s.saveScenario("Reverse", [{ region: factor, text: "factor=-1" }]);
  const problem = saveEngineeringProblem(s, {
    name: "Three losses",
    space: {
      variables: [alpha, beta, gamma].map((id) => ({
        id,
        low: 0,
        high: 1,
        steps: 2,
      })),
      objective: { id: score, mode: "max" },
      requirements: [check],
      cases: [],
    },
  });
  const storage = legacyWorkspace(s.state, []);
  s.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 900 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const state = async () => (await readWorkspace(page)).page;
  const original = await state();
  await button("Focus workspace").click();
  await button("Candidates").click();
  await button("Trade space").click();
  await field("Test conditions").selectOption(problem);
  const explore = button("Explore interactions");
  await expect(explore).toContainText("· 1");
  await explore.click();
  const grid = page.locator(".interaction-grid");
  await expect(grid).toHaveAttribute("data-x", "1");
  await expect(grid).toHaveAttribute("data-y", "1");
  await expect(page.locator(".ix-proof")).toContainText("All 7");
  await expect(field("Held gamma")).toHaveValue("1");
  await expect(page.locator(".cx-bottom")).toContainText("A leads");
  await grid.press("Control+Home");
  await expect(page.locator(".cx-bottom")).toContainText("B leads");
  await page.locator(".ix-proof > button").click();
  await expect(page.locator(".cx-bottom")).toContainText("A leads");
  await page.locator(".ix-without button").last().click();
  await expect(field("Held gamma")).toHaveValue("0");
  await expect(page.locator(".cx-bottom")).toContainText("B leads");
  await grid.press("ArrowLeft");
  await grid.press("ArrowDown");
  const beforeX = await grid.getAttribute("data-x"),
    beforeY = await grid.getAttribute("data-y");
  expect(Number(beforeX)).toBeLessThan(1);
  await field("Held gamma").fill("0.5");
  await expect(grid).toHaveAttribute("data-x", beforeX);
  await expect(grid).toHaveAttribute("data-y", beforeY);
  await field("Second shared input").selectOption(gamma);
  await expect(grid).toHaveAttribute("data-y", "0.5");
  await expect(field("Held beta")).toHaveValue(beforeY);
  await field("Second shared input").selectOption(beta);
  await expect(grid).toHaveAttribute("data-y", beforeY);
  await page.locator(".ix-list button").first().click();
  await expect(grid).toHaveAttribute("data-y", "1");
  await button("Release gamma").click();
  await field("Hold another input").selectOption(gamma);
  await field("Held gamma").fill("1");
  await field("Second minimum").fill("2");
  await expect(grid).toHaveCount(0);
  await expect(button("Try B")).toHaveCount(0);
  await expect(button("Save investigation")).toBeDisabled();
  await field("Second minimum").fill("0");
  await expect(grid).toBeVisible();
  expect(await state()).toEqual(original);
  await button("Save investigation").click();
  const form = page.getByRole("form", { name: "Save investigation" });
  await form
    .getByRole("textbox", { name: "Investigation name" })
    .fill("All together");
  await form
    .getByRole("button", { name: "Save investigation", exact: true })
    .click();
  await expect
    .poll(async () => (await state()).problems[0].investigations?.[0]?.request)
    .toMatchObject({
      input: alpha,
      second: { input: beta },
      held: [{ input: gamma, value: 1, unit: "" }],
      pair: [original.active, b],
    });
  const saved = await state();
  await page.reload();
  await button("Open investigations").click();
  await expect(grid).toHaveAttribute("data-y", "1");
  await button("Run investigation All together").click();
  await expect(field("Held gamma")).toHaveValue("1");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(grid).toBeVisible();
  expect(
    await page
      .locator(".cx-view")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
  await button("Try B").click();
  const trial = page.locator(".focus-trial");
  for (const name of ["alpha", "beta", "gamma", "factor"]) {
    await trial
      .getByRole("button", { name: "Vary " + name + " in trial", exact: true })
      .click();
    await expect(
      trial.getByLabel("Exploration value " + name, { exact: true }),
    ).toHaveValue(name === "factor" ? "-1" : "1");
  }
  expect(await state()).toEqual(saved);
  expect(errors).toEqual([]);
  await page.close();
});
