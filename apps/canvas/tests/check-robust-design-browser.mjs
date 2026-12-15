import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { saveInvestigation } from "../src/regions/savedInvestigations.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, resistance, power, limit] = [
    "supply = 8 V",
    "resistance = 6 ohm",
    "power = supply^2 / resistance",
    "power <= 24 W",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 80 + 100 * i });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const space = {
    variables: [{ id: supply, low: 4, high: 12, steps: 3 }],
    requirements: [limit],
    cases: [{ name: "Low resistance", inputs: { [resistance]: 3 } }],
    objective: { id: power, mode: "max" },
  };
  const plot = session.addPlot(power, supply);
  setDesignSpace(session, plot, space);
  const investigation = saveInvestigation(session, {
    ids: [session.state.active],
    name: "Tolerance test",
    request: {
      plot,
      caseIndex: 0,
      output: power,
      ranges: [{ input: supply, low: -1, high: 1 }],
      samples: 8,
      seed: 21,
      corners: true,
    },
  });
  saveEngineeringProblem(session, { name: "Operating envelope", space });
  const { page, errors } = await openCanvasPage(browser, {
    storage: legacyWorkspace(session.state, []),
    viewport: { width: 1320, height: 850 },
  });
  session.dispose();
  const read = async () => (await readWorkspace(page)).page;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const explorer = page.getByRole("dialog", { name: "Design Explorer" });
  const setup = page.getByRole("dialog", { name: "Robust search" });
  const progress = page.getByRole("region", { name: "Adaptive sampling" });
  const details = page.getByLabel("Design details");
  await click("Open Design Explorer");
  await click("Check current design");
  await click("Robust search");
  await field("Add uncertain input").selectOption(supply);
  await field("supply lower deviation").fill("1");
  await field("supply upper deviation").fill("2");
  await expect(button("Run robust search")).toBeDisabled();
  await expect(setup.getByRole("alert")).toContainText("including zero");
  await page.keyboard.press("Escape");
  await expect(setup).toBeHidden();
  await click("Adaptive search");
  await click("Robust search");
  await field("Import deviations").selectOption(investigation);
  await expect(field("supply lower deviation")).toHaveValue("-1");
  await expect(field("Seed")).toHaveValue("21");
  await expect(field("Test extremes")).toBeChecked();
  await field("Draws").fill("100000");
  await expect(button("Run robust search")).toBeDisabled();
  await field("Draws").fill("12");
  await field("Seed").fill("9");
  await click("Run robust search");
  await expect(progress).toContainText("128 designs");
  await expect(progress).toContainText("12 draws and 2 corners");
  await expect(details).toContainText("12/12 pass");
  await expect(details).toContainText("2/2 pass");
  await expect(details).toContainText("Baseline ·");
  await expect(details).toContainText("Corner #");
  const slider = page.getByRole("slider", { name: "Inspect design" });
  await slider.press("Home");
  // Midpoint (8 V) passes both cases until the upper corner tests 9 V.
  await expect(details).toContainText("Fails checks");
  await expect(details).toContainText("1/2 pass");
  await expect(details).toContainText("Low resistance · Corner #2");
  await details.getByText("Limiting deviations", { exact: true }).click();
  await expect(details.getByText("+1 V", { exact: true })).toBeVisible();
  await expect(details.getByText("-1 V", { exact: true })).toBeVisible();
  await expect(button("Keep as design")).toHaveCount(0);
  await expect(details).toContainText("Changes that meet the target");
  await details.getByRole("button", { name: /^#\d+ · Matches$/ }).click();
  await click("Set reference");
  const selected = await slider.getAttribute("aria-valuenow");
  await click("More samples");
  await expect(progress).toContainText("256 designs");
  await expect(slider).toHaveAttribute("aria-valuenow", selected);
  await expect(button("Clear reference")).toBeVisible();
  await click("Keep as design");
  await field("Design name").fill("Safe supply");
  await click("Save problem & design #" + selected);
  await expect(explorer).toBeHidden();
  const stress = {
    ranges: [{ input: supply, low: -1, high: 1, unit: "V" }],
    samples: 12,
    seed: 9,
    corners: true,
  };
  await expect
    .poll(async () => (await read()).problems[0].stress)
    .toEqual(stress);
  expect((await read()).contexts.at(-1).label).toBe("Safe supply");
  expect((await read()).plots[0].study.investigations[0].request.samples).toBe(
    8,
  );
  await click("Undo");
  await expect
    .poll(async () => (await read()).problems[0].stress)
    .toBeUndefined();
  expect((await read()).contexts).toHaveLength(1);
  await click("Redo");
  await expect
    .poll(async () => (await read()).problems[0].stress)
    .toEqual(stress);
  await page.reload();
  await click("Open Design Explorer");
  await click("Rename");
  await field("Problem name").fill("Supply");
  await click("Save problem");
  await expect.poll(async () => (await read()).problems[0].name).toBe("Supply");
  expect((await read()).problems[0].stress).toEqual(stress);
  await click("Open Design Explorer");
  await click("Edit problem");
  await click("Robust search");
  await expect(field("Draws")).toHaveValue("12");
  await click("Clear deviations");
  await click("Save problem");
  await expect
    .poll(async () => (await read()).problems[0].stress)
    .toBeUndefined();
  // Hold the worker's first load so cancellation never races a fast search.
  await click("Open Design Explorer");
  await click("New problem");
  await page.setViewportSize({ width: 390, height: 720 });
  await click("Robust search");
  await field("Import deviations").selectOption(investigation);
  await expect(setup).toBeVisible();
  expect(
    await setup.evaluate((el) =>
      [el, ...el.querySelectorAll(".dw-stress-fields")].every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  await field("supply upper deviation").fill("0.5");
  await field("Test extremes").uncheck();
  await field("Draws").fill("512");
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route("**/adaptiveDesign.worker-*.js", async (route) => {
    await held;
    await route.continue();
  });
  try {
    await click("Run robust search");
    await click("Cancel search");
    await expect(
      explorer.getByRole("region", { name: "Worksheet evaluation" }),
    ).toBeVisible();
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  await click("Robust search");
  await expect(field("supply upper deviation")).toHaveValue("0.5");
  await expect(field("Test extremes")).not.toBeChecked();
  await field("Draws").fill("4");
  await click("Run robust search");
  await expect(progress).toContainText("4 draws");
  expect((await read()).problems).toHaveLength(1);
  expect(errors).toEqual([]);
  await page.close();
});
