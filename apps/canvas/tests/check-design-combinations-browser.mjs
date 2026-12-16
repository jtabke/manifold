import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { archive } from "../src/regions/artifacts.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { findCombinations } from "../src/regions/designCombinations.ts";
import { proposeValue } from "../src/regions/exploration.ts";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, height, allowance, , , area, minWidth, minHeight] = [
    "width = 20 mm",
    "height = 30 mm",
    "allowance = 1 mm",
    "opening = width - allowance",
    "clearance = height - allowance",
    "area = opening * clearance",
    "opening >= 25 mm",
    "clearance >= 35 mm",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 65 * i + 40 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const problem = saveEngineeringProblem(session, {
    name: "Clear opening",
    space: {
      objective: { id: area, mode: "max" },
      variables: [
        { id: width, low: 0.02, high: 0.04, steps: 4 },
        { id: height, low: 0.03, high: 0.05, steps: 4 },
      ],
      requirements: [minWidth, minHeight],
      cases: [{ name: "Thick edge", inputs: { [allowance]: 0.002 } }],
    },
    limits: { [area]: 0.0012 },
    stress: {
      ranges: [{ input: width, low: -0.001, high: 0.001 }],
      samples: 4,
      corners: true,
      seed: 4,
    },
  });
  const report = findCombinations(session.state, problem, {
    budget: 80,
    stress: true,
  });
  const winner = report.alternatives[0];
  expect(winner.changes.length).toBe(2);
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1280, height: 760 },
  });
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "clearance.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(archive(session.native())),
  });
  await expect(page.getByText("area", { exact: true }).first()).toBeAttached();
  const key = `manifold.artifact-experiment.v1.canvas-${new URL(page.url()).searchParams.get("canvas")}`;
  const read = async () => (await readWorkspace(page, key)).page;
  const before = await read();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "System graph",
    exact: true,
  });
  await click("Open Design Explorer");
  await click("System graph");
  await click("Find combinations");
  await expect(dialog).toContainText("20 mm");
  const run = "Search combinations";
  const unlock = (name) => dialog.getByRole("checkbox", { name });
  await click("Clear optional");
  await expect(dialog.getByRole("button", { name: run })).toBeDisabled();
  await unlock(/width/).check();
  await dialog.getByLabel("Sample budget").fill("80");
  // Hold one worker idle so the cancellation action cannot race a fast solve.
  await page.route(
    "**/designCombinations.worker-*.js",
    (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: "self.onmessage=()=>{}",
      }),
    { times: 1 },
  );
  const loaded = page.waitForResponse("**/designCombinations.worker-*.js");
  await click(run);
  await loaded;
  await click("Cancel search");
  await click(run);
  await expect(dialog).toContainText("No match in this sample");
  await expect(dialog).toContainText("Closest sample");
  await expect(
    dialog.getByRole("button", { name: "Save and activate" }),
  ).toHaveCount(0);
  await click("Edit search");
  await unlock(/height/).check();
  await unlock("Include saved deviations").check();
  await click(run);
  await expect(dialog).toContainText("width + height");
  await expect(dialog).toContainText("All cases with saved deviations");
  await expect(dialog).toContainText("Reset width");
  await expect(dialog).toContainText("Reset height");
  await dialog
    .locator("aside")
    .getByText(/Thick edge/)
    .first()
    .click();
  await expect(dialog.locator("aside")).toContainText("opening >= 25 mm");
  expect(await read()).toEqual(before);
  await page.setViewportSize({ width: 390, height: 720 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await dialog.getByLabel("Scenario name").fill("Clearance option");
  await click("Save and activate");
  await expect(dialog).toBeHidden();
  const saved = await read();
  expect(saved.contexts[1].label).toBe("Clearance option");
  expect(saved.active).toBe(saved.contexts[1].id);
  for (const id of [width, height]) {
    expect(saved.contexts[1].overrides[id]).toBe(
      proposeValue(session.state, id, winner.point.inputs[id]).text,
    );
  }
  expect(saved.problems).toEqual(before.problems);
  await click("Undo");
  expect((await read()).contexts).toHaveLength(1);
  expect(errors).toEqual([]);
  session.dispose();
});
console.log(
  "Joint change search, cancellation, locked inputs, deviations, exact save and Undo passed.",
);
