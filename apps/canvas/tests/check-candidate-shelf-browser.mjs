import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, load, current, power, limit] = [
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
  setDesignSpace(session, plot, {
    variables: [{ id: supply, low: 10, high: 20, steps: 2 }],
    objective: { id: power, mode: "max" },
    requirements: [limit],
    cases: [{ name: "Low resistance", inputs: { [load]: 5 } }],
  });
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
  const shelf = page.getByRole("region", { name: "Candidate shelf" });
  const table = shelf.getByRole("table", { name: "Candidate comparison" });
  const row = (name) =>
    table
      .locator("tbody tr")
      .filter({ has: page.getByRole("rowheader", { name, exact: true }) });
  const open = (name) => button("Explore candidate " + name, shelf).click();
  const save = async (name) => {
    await action("Save candidate");
    const draft = trial.getByLabel("Candidate name");
    await draft.fill(name);
    await draft.press("Enter");
  };
  await start();
  await set(16);
  await save("Peak");
  await expect(row("power").locator("td")).toHaveText(["32 W", "18 W", "32 W"]);
  await expect(value).toHaveValue("16");
  await expect.poll(async () => (await state()).contexts.length).toBe(2);
  expect((await state()).active).toBe("original");
  expect((await state()).regions).toEqual(original.regions);
  await button("Undo").click();
  await expect(button("Explore candidate Peak", shelf)).toHaveCount(0);
  await expect(value).toHaveValue("16");
  await button("Redo").click();
  await expect(button("Explore candidate Peak", shelf)).toBeVisible();
  await save("peak");
  await expect(trial.getByRole("alert")).toContainText("different name");
  await action("Cancel naming candidate");
  await action("Add input");
  await action("Add resistance");
  const resistance = trial.getByLabel("Exploration value resistance");
  await resistance.fill("10");
  await resistance.press("Enter");
  await action("Vary supply in trial");
  await set(15);
  await action("Set reference");
  await save("Efficient");
  await set(14);
  await action("Table");
  await expect(row("power").locator("td")).toHaveText([
    "19.6 W",
    "18 W",
    "22.5 W",
    "32 W",
  ]);
  await button("Use Peak as reference", shelf).click();
  await expect(trial.locator(".tv-readings")).toContainText("32 W");
  await expect(trial.locator(".tv-readings")).toContainText("19.6 W");
  await expect(value).toHaveValue("14");
  await button("Use Efficient as reference", shelf).click();
  await open("Peak");
  await expect(value).toHaveValue("16");
  await expect(trial.locator(".tv-held")).toContainText("resistance = 8");
  await set(13);
  await save("Peak variant");
  await action("Back to trial");
  await expect(value).toHaveValue("14");
  await expect(
    trial.getByRole("table", { name: "Trial samples" }),
  ).toBeVisible();
  await expect(trial.locator(".tv-readings")).toContainText("22.5 W");
  await expect(row("power").locator("td")).toHaveText([
    "19.6 W",
    "18 W",
    "21.125 W",
    "22.5 W",
    "32 W",
  ]);
  const beforeTrade = await state();
  const scenario = (name) =>
    beforeTrade.contexts.find((c) => c.label === name).id;
  const selected = shelf.getByLabel("Selected candidate");
  const trade = () => button("Trade space", shelf).click();
  const matrix = () => button("Comparison table", shelf).click();
  await trade();
  await expect(shelf.getByLabel("X metric")).toHaveValue(supply);
  await expect(shelf.getByLabel("Y metric")).toHaveValue(power);
  await expect(shelf.locator(".ts-legend")).toContainText(
    "Pareto frontier · 3",
  );
  await expect(selected).toHaveValue("trial");
  await expect(shelf.locator(".ts-delta")).toHaveText(["-1", "+1.525"]);
  const stress = () => button("Stress test · 2 cases", shelf).click();
  const cases = shelf.locator(".ts-cases");
  await stress();
  await action("Target");
  const target = trial.getByLabel("Output target", { exact: true });
  await target.fill("22.5");
  await expect(trial.locator(".tt-study").first()).toContainText(
    "1/2 cases pass · Low resistance failed",
  );
  await trial.locator(".tt-study summary").first().click();
  await expect(trial.locator(".tt-study").first()).toContainText("21 W over");
  await action("Try supply at 15 V");
  await expect(value).toHaveValue("15");
  await expect(trial.locator(".tv-held")).toContainText("resistance = 10");
  await expect(trial.locator(".tv-readings")).toContainText("Reference");
  await expect(trial.locator(".ft-study")).toContainText("1/2 cases pass");
  await action("Back to trial");
  await expect(target).toHaveValue("22.5");
  await action("Together");
  await trial.getByLabel("Add outcome").selectOption(current);
  await trial.getByLabel("Target current", { exact: true }).fill("1.5");
  const option = trial.locator(".jr-option").first();
  await expect(option).toContainText("2/2 targets met");
  await expect(option.locator(".tt-study")).toContainText("1/2 cases pass");
  await option.locator(".tt-study summary").click();
  await expect(option).toContainText("21 W over");
  await action("One at a time");
  await expect(target).toHaveValue("22.5");
  await action("Together");
  await expect(trial.getByLabel("Target current", { exact: true })).toHaveValue(
    "1.5",
  );
  // Solve the selected study itself. A 22.5 W, 1.5 A nominal match
  // requires 10 ohm, conflicting with the case's fixed 5 ohm load.
  const field = (name) => trial.getByLabel(name, { exact: true });
  await field("Solve for").selectOption(plot);
  await expect(option).toHaveAttribute("data-matched", "false");
  await expect(option.locator(".tt-study")).toHaveCount(0);
  await option.locator(".jr-cases summary").click();
  await expect(option.locator('[data-case-index="1"]')).toContainText(
    "Fixed by case · resistance = 5",
  );
  await trial.locator(".jt-study summary").click();
  const lowCase = field("Solve for Low resistance");
  await lowCase.uncheck();
  await expect(option).toHaveAttribute("data-matched", "true");
  await expect(option).toContainText("1/1");
  await field("Solve for Nominal").uncheck();
  await expect(trial).toContainText("Select at least one case");
  await expect(option).toHaveCount(0);
  await expect(button("Ask about output target", trial)).toBeDisabled();
  await action("Select all");
  await expect(lowCase).toBeChecked();
  await trial.locator(".jt-study summary").click();
  await action("Lock resistance");
  await field("Goal for current").selectOption("atLeast");
  await field("Goal for power").selectOption("atMost");
  await expect(option).toHaveAttribute("data-matched", "false");
  // The same locked-load comparison supports a direct preview, and
  // local sensitivity uses the original search before retuning voltage.
  await action("Compare assumptions");
  const rowResult = trial.locator(".sr-row");
  await expect(trial.locator(".sr-original")).toContainText("0/2 cases pass");
  await expect(rowResult).toHaveAttribute("data-matched", "true");
  await trial.locator(".sp-setup summary").click();
  await action("Clear selection");
  await expect(rowResult).toHaveCount(0);
  await expect(button("Ask about output target", trial)).toBeDisabled();
  await field("Compare resistance").check();
  const high = field("resistance comparison maximum");
  await high.fill("0");
  await expect(trial).toContainText("increasing range for resistance");
  await expect(rowResult).toHaveCount(0);
  await high.fill("13");
  await trial.locator(".sp-setup summary").click();
  await action("Options");
  await action("Compare assumptions");
  await rowResult.locator("summary").first().click();
  await rowResult.locator(".sp-probes summary").click();
  await expect(rowResult.locator(".sp-reading")).toHaveCount(6);
  await expect(rowResult).toContainText("Fixed by case · Low resistance");
  await action("Try comparison resistance");
  await expect(trial.locator(".ft-study")).toContainText("2/2 cases pass");
  expect(await state()).toEqual(beforeTrade);
  await action("Back to trial");
  await expect(rowResult).toHaveAttribute("data-matched", "true");
  await expect(field("resistance comparison maximum")).toHaveValue("13");
  await action("Options");
  await trial.locator(".jt-shortfall summary").click();
  await field("Inspect shortfall").selectOption("0:" + current);
  await action("Unlock resistance for search");
  await expect(option).toHaveAttribute("data-matched", "true");
  await expect(option).toContainText("2/2 cases pass");
  await expect(option.locator(".jr-goal").first()).toContainText("≤");
  await expect(option.locator(".jr-goal").nth(1)).toContainText("≥");
  await action("Try joint option 1");
  await expect(trial.locator(".ft-study")).toContainText("2/2 cases pass");
  expect(await state()).toEqual(beforeTrade);
  await action("Back to trial");
  await expect(field("Goal for power")).toHaveValue("atMost");
  await expect(field("Solve for")).toHaveValue(plot);
  await expect(option).toContainText("2/2 cases pass");
  await action("Return to trial");
  await action("Table");
  await expect(value).toHaveValue("14");
  expect(await state()).toEqual(beforeTrade);
  await expect(cases).toContainText("Nominal 4/5");
  await expect(cases).toContainText("Low resistance 0/5");
  await expect(trial.locator(".ft-study")).toContainText("1/2 cases pass");
  await expect(shelf.locator(".ts-legend")).toContainText(
    "No qualifying designs",
  );
  await cases.getByText("Nominal").click();
  await expect(shelf.locator(".ts-legend")).toContainText(
    "Pareto frontier · 3",
  );
  await trial.locator(".ft-study").click();
  const inspector = shelf.locator(".ts-inspector");
  await expect(inspector).toContainText("15.2 W over");
  await expect(inspector).toContainText("Fixed by case");
  await expect(cases.getByText("Low resistance")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(trial.locator(".ft-effects summary")).toContainText("Worksheet");
  await expect(resistance).toHaveCount(0);
  await button("Vary resistance for Trial", shelf).click();
  await expect(resistance).toHaveValue("10");
  await expect(inspector).toContainText("15.2 W over");
  await button("Vary supply for Trial", shelf).click();
  await expect(value).toHaveValue("14");
  await set(10.5);
  await expect(trial.locator(".ft-study")).toContainText("2/2 cases pass");
  await expect(inspector).toContainText("Pass");
  await set(14);
  await selected.selectOption(scenario("Peak"));
  await expect(inspector).toContainText("27.2 W over");
  await button("Vary supply for Peak", shelf).click();
  await expect(selected).toHaveValue("trial");
  await expect(value).toHaveValue("16");
  await action("Back to trial");
  await expect(value).toHaveValue("14");
  await expect(trial.locator(".tv-readings")).toContainText("22.5 W");
  await button("All checks", shelf).click();
  await shelf.getByLabel("Test conditions").selectOption("");
  await expect(trial.locator(".ft-study")).toHaveCount(0);
  expect(await state()).toEqual(beforeTrade);
  await button("Peak variant ↗", shelf).click();
  await expect(selected).toHaveValue(scenario("Peak variant"));
  await expect(value).toHaveValue("14");
  await button("Next frontier design", shelf).click();
  await expect(selected).toHaveValue(scenario("Efficient"));
  await button("Inspect Peak", shelf).click();
  await expect(shelf.locator(".ts-summary")).toHaveText("1 failed check");
  await expect(shelf.locator(".ts-detail li")).toContainText("8 W");
  await button("Use Peak as reference", shelf).click();
  await expect(value).toHaveValue("14");
  await expect(trial.locator(".tv-readings")).toContainText("32 W");
  await open("Peak");
  await expect(value).toHaveValue("16");
  await expect(shelf.locator(".ts-mark")).toHaveCount(4);
  await expect(selected).toHaveValue("trial");
  await shelf.locator('[data-point="trial"]').click();
  await expect(selected).toHaveValue(scenario("Peak"));
  await shelf.locator('[data-point="' + scenario("Peak") + '"]').click();
  await expect(selected).toHaveValue("trial");
  await action("Back to trial");
  await expect(value).toHaveValue("14");
  await shelf.getByLabel("X objective").selectOption("max");
  await expect(shelf.locator(".ts-legend")).toContainText(
    "Pareto frontier · 1",
  );
  await button("Swap axes", shelf).click();
  await expect(shelf.getByLabel("X metric")).toHaveValue(power);
  await shelf.getByLabel("Y metric").selectOption(power);
  await expect(shelf.getByLabel("X metric")).toHaveValue(supply);
  await action("Plot");
  const mark = trial.locator('[data-candidate-mark="original"]');
  await mark.click();
  await expect(selected).toHaveValue("original");
  await expect(value).toHaveValue("14");
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(selected).toBeInViewport();
  await expect(shelf.locator(".ts-summary")).toBeInViewport();
  await button("Choose candidates", shelf).click();
  await shelf.getByLabel("Efficient", { exact: true }).uncheck();
  await button("Done", shelf).click();
  await expect(shelf.locator(".ts-legend")).toContainText(
    "Pareto frontier · 2",
  );
  await expect(
    trial.locator('[data-candidate-mark="' + scenario("Efficient") + '"]'),
  ).toHaveCount(0);
  await button("Choose candidates", shelf).click();
  await button("Show all", shelf).click();
  await button("Done", shelf).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await matrix();
  await expect(button("Select candidate Original", shelf)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button("Investigate power <= 24 W for Efficient", shelf).click();
  await expect(selected).toHaveValue(scenario("Efficient"));
  await expect(inspector).toContainText("1.5 W margin");
  await matrix();
  await expect(mark).toHaveCount(0);
  expect(await state()).toEqual(beforeTrade);
  await button("Choose candidates", shelf).click();
  await shelf.getByLabel("Peak", { exact: true }).uncheck();
  await button("Done", shelf).click();
  await expect(row("power").locator("td")).toHaveCount(4);
  await button("Checks", shelf).click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await button("All", shelf).click();
  await shelf.getByLabel("Filter candidate rows").fill("resist");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(row("resistance")).toBeVisible();
  await action("Cancel");
  await expect.poll(async () => (await state()).contexts.length).toBe(4);
  const saved = await state();
  expect(saved.active).toBe("original");
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Candidates").click();
  await expect(row("power").locator("td")).toHaveText([
    "18 W",
    "21.125 W",
    "22.5 W",
    "32 W",
  ]);
  await trade();
  await selected.selectOption(scenario("Efficient"));
  await expect(shelf.locator(".ts-chart")).toBeVisible();
  await stress();
  const mobileCase = shelf.getByLabel("Active study case");
  await expect(mobileCase).toBeVisible();
  await mobileCase.selectOption("1");
  await expect(shelf.locator(".ts-detail li")).toContainText("21 W over");
  await mobileCase.selectOption("0");
  await expect(shelf.locator(".ts-detail li")).toContainText("1.5 W margin");
  expect(await shelf.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await open("Efficient");
  await expect(shelf).toHaveCount(0);
  await expect(trial).toBeVisible();
  await trial.getByLabel("Trial output").selectOption(power);
  await expect(trial.locator(".tv-readings")).toContainText("22.5 W");
  await action("Cancel");
  expect(await state()).toEqual(saved);
  expect(errors).toEqual([]);
});
console.log(
  "Candidate capture, Pareto navigation, linked trial, check margins, filters, Undo, branching and mobile reopen pass.",
);
