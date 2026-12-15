import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, resistance, current, power, limit] = [
    "supply = 12 V",
    "resistance = 6 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
  ].map((text, i) => {
    const id = session.create({ x: 55, y: 50 + i * 78 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const space = {
    variables: [{ id: supply, low: 4, high: 14, steps: 3 }],
    objective: { id: power, mode: "max" },
    requirements: [limit],
    cases: [{ name: "Low resistance", inputs: { [resistance]: 3 } }],
  };
  session.saveScenario("Lower voltage", [
    { region: supply, text: "supply = 6 V" },
  ]);
  const higher = session.saveScenario("Higher resistance", [
    { region: supply, text: "supply = 6 V" },
    { region: resistance, text: "resistance = 8 ohm" },
  ]);
  // A problem with no host plot can run both workers and own a saved stress test.
  const problem = saveEngineeringProblem(session, {
    name: "Operating envelope",
    space,
  });
  const standalone = legacyWorkspace(session.state, []);
  session.undo();
  const plot = session.addPlot(power, supply);
  session.move(plot, { x: 500, y: 60 });
  setDesignSpace(session, plot, space);
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  {
    const { page, errors } = await openCanvasPage(browser, {
      storage: standalone,
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const field = (name) => page.getByLabel(name, { exact: true });
    await click("Focus workspace");
    await click("Candidates");
    await click("Trade space");
    await expect(field("Test conditions")).toContainText("Operating envelope");
    await field("Test conditions").selectOption(problem);
    await click("Robustness");
    await field("Add uncertain input").selectOption(supply);
    await field("supply lower deviation").fill("-2");
    await field("supply upper deviation").fill("2");
    await field("Draws").fill("16");
    await expect(
      page.getByRole("button", { name: "Inspect robustness of Lower voltage" }),
    ).toContainText("16/16");
    await click("Save investigation");
    const form = page.getByRole("form", { name: "Save investigation" });
    await form
      .getByRole("textbox", { name: "Investigation name" })
      .fill("Stress without a plot");
    await form
      .getByRole("button", { name: "Save investigation", exact: true })
      .click();
    const saved = async () => (await readWorkspace(page)).page;
    await expect
      .poll(
        async () =>
          (await saved()).problems[0].investigations?.[0]?.request.plot,
      )
      .toBe(problem);
    expect((await saved()).plots).toHaveLength(0);
    await page.reload();
    await click("Open investigations");
    await expect(
      page.getByRole("region", { name: "Live investigation results" }),
    ).toContainText("2 of 3 pass");
    await click("Run investigation Stress without a plot");
    await expect(field("Draws")).toHaveValue("16");
    await expect(
      page.getByRole("button", { name: "Inspect robustness of Original" }),
    ).toContainText("0/16");
    await page.reload();
    await click("Explore");
    await click("Explore supply");
    await field("Trial output").selectOption(power);
    await click("Target");
    await field("Output target").fill("4");
    await click("Together");
    await field("Goal for power").selectOption("atLeast");
    await field("Solve for").selectOption(problem);
    await expect(page.locator(".jr-option").first()).toContainText(
      "2/2 cases pass",
    );
    expect(errors).toEqual([]);
    await page.close();
  }
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 900 },
  });
  const before = await readWorkspace(page);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Focus workspace").click();
  await button("Candidates").click();
  await button("Trade space").click();
  await button("Stress test · 2 cases").click();
  const toggle = button("Robustness");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const panel = page.getByRole("region", { name: "Candidate robustness" });
  const field = (name) => panel.getByLabel(name, { exact: true });
  const original = button("Inspect robustness of Original");
  const lower = button("Inspect robustness of Lower voltage");
  const detail = panel.locator(".rb-detail");
  await field("Add uncertain input").selectOption(supply);
  const low = field("supply lower deviation");
  const high = field("supply upper deviation");
  await low.fill("-2");
  await high.fill("2");
  await field("Draws").fill("16");
  await field("Seed").fill("2027");
  const scope = field("Robustness case");
  await expect(scope).toHaveValue("all");
  // At 3 ohm, even the smallest original voltage exceeds the power
  // limit and the largest alternative voltage still passes.
  await expect(original).toContainText("0/16");
  await expect(lower).toContainText("16/16");
  await scope.selectOption("0");
  // The nominal limit is exactly at 12 V. A stratified draw lands on
  // either side of the limit eight times, independently of the seed.
  await expect(original).toContainText("8/16");
  await original.click();
  await expect(detail).toContainText("Measurement priority");
  await expect(detail).toContainText("supply");
  await expect(detail).toContainText("8 changed");
  await expect(detail).toContainText("8 fail → pass");
  await panel.getByRole("checkbox", { name: /Test extremes/ }).check();
  await expect(detail.locator(".rb-corners")).toContainText("1 pass · 1 fail");
  await expect(original).toContainText("8/16");
  await detail.locator(".rb-corners summary").click();
  await expect(detail.locator(".rb-corners")).toContainText("supply -2 V");
  await panel.getByRole("checkbox", { name: /Test extremes/ }).uncheck();
  await expect(detail.locator(".rb-corners")).toHaveCount(0);
  await field("Robustness output").selectOption(current);
  await field("Robustness goal").selectOption("atLeast");
  await field("Robustness target").fill("1");
  // Now the alternative also straddles the new minimum of 6 V.
  await expect(lower).toContainText("8/16");
  await expect(original).toContainText("8/16");
  await lower.click();
  await expect(lower).toHaveAttribute("aria-pressed", "true");
  await scope.selectOption("1");
  await expect(original).toContainText("0/16");
  await expect(lower).toContainText("16/16");
  await scope.selectOption("all");
  await expect(lower).toContainText("8/16");
  await detail.locator("summary").click();
  await expect(detail).toContainText("Nominal · 8 pass · 8 fail");
  await expect(detail).toContainText("Low resistance · 16 pass · 0 fail");
  await expect(detail).toContainText("Worst draw");
  // The second deviation participates in the paired replays. Removing
  // it must restore exactly the original one-input comparison.
  await field("Add uncertain input").selectOption(resistance);
  await field("resistance lower deviation").fill("-0.5");
  await field("resistance upper deviation").fill("0.5");
  await expect(detail.locator(".rb-driver")).toHaveCount(2);
  await button("Remove deviation for resistance").click();
  await expect(lower).toContainText("8/16");
  await expect(detail.locator(".rb-driver")).toHaveCount(1);
  // Neither stale nor invalid samples can survive a range edit.
  await low.fill("3");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(original).toHaveCount(0);
  await expect(lower).toHaveCount(0);
  await low.fill("-2");
  await expect(lower).toContainText("8/16");
  await page.setViewportSize({ width: 390, height: 844 });
  await field("Draws").fill("32");
  await expect(lower).toContainText("16/32");
  await original.click();
  await expect(original).toHaveAttribute("aria-pressed", "true");
  await expect(detail).toContainText("Measurement priority");
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await toggle.click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByLabel("Selected candidate")).toHaveValue("original");
  await page.setViewportSize({ width: 1280, height: 900 });
  await toggle.click();
  await scope.selectOption("0");
  await panel.getByRole("checkbox", { name: /Test extremes/ }).check();
  const inspect = (name) =>
    panel.getByRole("button", {
      name: "Inspect robustness of " + name,
      exact: true,
    });
  await expect(inspect("Higher resistance")).toContainText("0/32");
  await inspect("Higher resistance").click();
  const optimize = panel.getByRole("button", {
    name: "Optimize design",
    exact: true,
  });
  await optimize.click();
  await expect(optimize).toHaveAttribute("aria-pressed", "true");
  const search = panel.getByRole("region", { name: "Robust optimization" });
  const design = (name) => search.getByLabel(name, { exact: true });
  const run = search.getByRole("button", {
    name: "Search designs",
    exact: true,
  });
  const preview = search.getByRole("button", {
    name: "Try optimized design 1",
    exact: true,
  });
  await design("Add design input").selectOption(supply);
  const min = design("supply design minimum");
  const max = design("supply design maximum");
  await min.fill("6");
  await max.fill("10");
  await search.getByRole("button", { name: "Compare", exact: true }).click();
  await optimize.click();
  await expect(min).toHaveValue("6");
  await expect(max).toHaveValue("10");
  await run.click();
  await expect(preview).toBeVisible();
  await expect(run).toBeDisabled();
  // A changed bound invalidates the old proposal, even if the new range
  // is valid. An inverted range must never leave a stale Try action.
  await min.fill("7");
  await expect(preview).toHaveCount(0);
  await min.fill("11");
  await expect(search.getByRole("alert")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await min.fill("6");
  await run.click();
  await expect(preview).toBeVisible();
  expect((await readWorkspace(page)).page).toEqual(before.page);
  await preview.click();
  // Only 10 V can supply 1 A at the low endpoint of the ±2 V range
  // with the saved 8 ohm resistance. The original worksheet uses 6 ohm.
  await expect(inspect("Trial")).toHaveAttribute("aria-pressed", "true");
  await expect(inspect("Trial")).toContainText("32/32");
  await expect(detail.locator(".rb-corners")).toContainText("2 pass · 0 fail");
  const trial = page.locator(".focus-trial");
  for (const [name, value] of [
    ["supply", "10"],
    ["resistance", "8"],
  ]) {
    await trial
      .getByRole("button", { name: "Vary " + name + " in trial", exact: true })
      .click();
    await expect(
      trial.getByLabel("Exploration value " + name, { exact: true }),
    ).toHaveValue(value);
  }
  // Cap the saved design below the 10 V minimum. A 10% extension of the
  // 3.8 V search span can reach it without changing the ±2 V test.
  await inspect("Higher resistance").click();
  await optimize.click();
  await expect(min).toHaveValue("6");
  await max.fill("9.8");
  await run.click();
  await expect(preview).toBeVisible();
  await expect(search).toContainText("Still misses");
  await button("Explore assumptions").click();
  const discovery = panel.getByRole("region", { name: "Assumption discovery" });
  const extra = discovery.getByLabel("Extra range (%)", { exact: true });
  const check = button("Check assumptions");
  const alternative = button("Try alternative 1");
  await expect(extra).toHaveValue("10");
  await extra.fill("0");
  await expect(check).toBeDisabled();
  await expect(discovery.getByRole("alert")).toBeVisible();
  await expect(alternative).toHaveCount(0);
  await extra.fill("10");
  await check.click();
  await expect(alternative).toBeVisible();
  await expect(discovery).toContainText("Raise the supply maximum");
  await expect(discovery).toContainText("2/2 extremes");
  // At the 9.8 V reference, tightening the ±2 V offsets to ±1.8 V
  // would also clear 1 A. This diagnostic must not edit the test.
  const measurements = discovery.getByRole("region", {
    name: "Measurement priorities",
  });
  await expect(measurements).toContainText("supply");
  await expect(measurements).toContainText("% narrower");
  await measurements.locator("summary").click();
  await expect(measurements.getByText(/Tested offsets.* V/)).toBeVisible();
  // A smaller extension cannot reach 10 V. Never allow trying a stale
  // alternative, either while editing or after a fresh diagnosis.
  await field("Robustness target").fill("");
  await expect(alternative).toHaveCount(0);
  await expect(check).toBeDisabled();
  await field("Robustness target").fill("1");
  await expect(check).toBeEnabled();
  await expect(alternative).toHaveCount(0);
  await extra.fill("1");
  await expect(alternative).toHaveCount(0);
  await check.click();
  await expect(button("Try reference design")).toBeVisible();
  await expect(alternative).toHaveCount(0);
  await button("Try reference design").click();
  await expect(detail.locator(".rb-corners")).toContainText("1 pass · 1 fail");
  await expect(
    trial.getByLabel("Exploration value supply", { exact: true }),
  ).toHaveValue("9.8");
  await inspect("Higher resistance").click();
  await optimize.click();
  await button("Explore assumptions").click();
  await button("Back to optimization").click();
  await expect(max).toHaveValue("9.8");
  await button("Explore assumptions").click();
  await extra.fill("10");
  await check.click();
  await expect(alternative).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await alternative.scrollIntoViewIfNeeded();
  await expect(alternative).toBeInViewport();
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await alternative.click();
  await expect(inspect("Trial")).toHaveAttribute("aria-pressed", "true");
  await expect(inspect("Trial")).toContainText("32/32");
  await expect(detail.locator(".rb-corners")).toContainText("2 pass · 0 fail");
  await expect(low).toHaveValue("-2");
  await expect(high).toHaveValue("2");
  await expect(field("Robustness target")).toHaveValue("1");
  const volts = Number(
    await trial
      .getByLabel("Exploration value supply", { exact: true })
      .inputValue(),
  );
  expect(volts).toBeGreaterThanOrEqual(10);
  expect(volts).toBeLessThanOrEqual(10.18);
  await button("Vary resistance in trial").click();
  await expect(
    trial.getByLabel("Exploration value resistance", { exact: true }),
  ).toHaveValue("8");
  const after = await readWorkspace(page);
  expect(after.document.id).toBe(before.document.id);
  expect(after.page).toEqual(before.page);

  // Save only the chosen designs, even though the previous preview is
  // still visible. The new investigation must survive a fresh canvas.
  const shelf = page.getByRole("region", { name: "Candidate shelf" });
  await button("Choose candidates").click();
  await shelf.getByLabel("Lower voltage", { exact: true }).uncheck();
  await button("Done").click();
  await inspect("Higher resistance").click();
  await optimize.click();
  await expect(max).toHaveValue("9.8");
  await button("Explore assumptions").click();
  const save = button("Save investigation");
  await extra.fill("-1");
  await expect(save).toBeDisabled();
  await extra.fill("7");
  await check.click();
  await expect(alternative).toBeVisible();
  await save.click();
  const form = page.getByRole("form", { name: "Save investigation" });
  await expect(form).toContainText("live trial is excluded");
  const name = form.getByRole("textbox", { name: "Investigation name" });
  const note = form.getByRole("textbox", { name: "Investigation note" });
  const submit = (label) =>
    form.getByRole("button", { name: label, exact: true }).click();
  const saved = async () =>
    (await readWorkspace(page)).page.plots.find((p) => p.id === plot).study
      .investigations ?? [];
  await name.fill("   ");
  await submit("Save investigation");
  await expect(form.getByRole("alert")).toBeVisible();
  expect(await saved()).toEqual([]);
  const title = "Find a supply limit";
  const memo = "Keep at least 1 A under the load.";
  const reopen = (title) => button("Run investigation " + title);
  await name.fill(title);
  await note.fill(memo);
  await submit("Save investigation");
  await expect(reopen(title)).toBeVisible();
  const overview = shelf.getByRole("region", {
    name: "Live investigation results",
  });
  await expect(overview).toContainText("0 of 2 pass");
  await expect(
    overview.getByRole("button", { name: /^Review design/ }),
  ).toHaveCount(2);
  await expect(button("Review design Trial")).toHaveCount(0);
  await expect(button("Review design Lower voltage")).toHaveCount(0);
  await expect(button("Review design Original")).toContainText("Miss");
  await button("Review design Higher resistance").click();
  const mark = page.locator('[data-candidate-mark="' + higher + '"]').first();
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await expect(mark).toHaveAttribute("data-status", "failed");
  await expect(overview).toContainText("0/32 draws");
  await expect(overview).toContainText("1/2 extremes");
  await expect(shelf).toContainText(memo);
  await expect.poll(saved).toHaveLength(1);
  const [record] = await saved();
  expect(record).toMatchObject({
    id: expect.any(String),
    name: title,
    note: memo,
    ids: ["original", higher],
    request: {
      plot,
      caseIndex: 0,
      output: current,
      from: higher,
      seed: 2027,
      samples: 32,
      corners: true,
      expansion: 0.07,
      target: { mode: "atLeast", value: 1, unit: "A" },
      ranges: [{ input: supply, low: -2, high: 2, unit: "V" }],
      inputs: [{ input: supply, low: 6, high: 9.8, unit: "V" }],
    },
  });
  await button("Inspect design").click();
  await expect(inspect("Higher resistance")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(inspect("Trial")).toHaveCount(0);
  await expect(inspect("Lower voltage")).toHaveCount(0);
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Open investigations").click();
  await expect(reopen(title)).toBeVisible();
  expect(await shelf.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await reopen(title).click();
  await expect(alternative).toBeVisible();
  await expect(extra).toHaveValue("7");
  await expect(scope).toHaveValue("0");
  await expect(field("Robustness output")).toHaveValue(current);
  await expect(field("Robustness goal")).toHaveValue("atLeast");
  await expect(field("Robustness target")).toHaveValue("1");
  await expect(field("Seed")).toHaveValue("2027");
  await expect(field("Draws")).toHaveValue("32");
  await expect(low).toHaveValue("-2");
  await expect(high).toHaveValue("2");
  await expect(
    panel.getByRole("checkbox", { name: /Test extremes/ }),
  ).toBeChecked();
  await expect(discovery).toContainText("2/2 extremes");
  await expect(trial).toHaveCount(0);
  expect(await saved()).toEqual([record]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await button("Back to optimization").click();
  await expect(design("Starting design")).toHaveValue(higher);
  await expect(min).toHaveValue("6");
  await expect(max).toHaveValue("9.8");

  // Replacing a study keeps its ID. Saving a variation leaves it intact.
  await button("Explore assumptions").click();
  await extra.fill("1");
  await check.click();
  await expect(button("Try reference design")).toBeVisible();
  await expect(alternative).toHaveCount(0);
  await save.click();
  await expect(name).toHaveValue(title);
  await expect(note).toHaveValue(memo);
  await submit("Update investigation");
  const updated = {
    ...record,
    request: { ...record.request, expansion: 0.01 },
  };
  await expect.poll(saved).toEqual([updated]);
  await reopen(title).click();
  await expect(button("Try reference design")).toBeVisible();
  await expect(alternative).toHaveCount(0);
  await extra.fill("9");
  await expect(save).toBeDisabled();
  await check.click();
  await expect(alternative).toBeVisible();
  await save.click();
  const branch = "Wider supply range";
  await name.fill(branch);
  await submit("Save as new");
  await expect(reopen(branch)).toBeVisible();
  await expect.poll(saved).toHaveLength(2);
  const both = await saved();
  expect(both).toContainEqual(updated);
  const copy = both.find((item) => item.name === branch);
  expect(copy.id).not.toEqual(record.id);
  expect(copy.request).toEqual({ ...record.request, expansion: 0.09 });
  await button("Remove investigation " + branch).click();
  await expect.poll(saved).toEqual([updated]);
  await button("Undo").click();
  await expect.poll(saved).toEqual(both);
  expect(errors).toEqual([]);
});
console.log(
  "Candidate robustness, stale invalidation, optimization, assumption previews and named investigations with mobile replay, branching and Undo passed.",
);
