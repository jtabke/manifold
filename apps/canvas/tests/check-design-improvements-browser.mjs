import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, loss, extra, reach, limit, impossible] = [
    "width = 80 cm",
    "loss = 1 cm",
    "extra = 0 cm",
    "reach = width - loss - extra",
    "width >= 30 cm",
    "width >= 105 cm",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 80 + 100 * i });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const space = {
    variables: [{ id: width, low: 0.2, high: 1, steps: 4 }],
    objective: { id: reach, mode: "max" },
    cases: [{ name: "Extra clearance", inputs: { [extra]: 0.02 } }],
    requirements: [limit],
  };
  saveEngineeringProblem(session, {
    name: "Reach",
    space: { ...space, focus: { view: "map", caseIndex: 0 } },
    limits: { [reach]: 0.98 },
  });
  saveEngineeringProblem(session, {
    name: "Tolerance",
    space,
    limits: { [reach]: 0.95 },
    stress: {
      ranges: [{ input: loss, low: -0.5, high: 4 }],
      samples: 6,
      seed: 7,
      corners: true,
    },
  });
  saveEngineeringProblem(session, {
    name: "Clearance",
    space: { ...space, requirements: [impossible] },
  });
  const { page, errors } = await openCanvasPage(browser, {
    storage: legacyWorkspace(session.state, []),
    viewport: { width: 1320, height: 850 },
  });
  session.dispose();
  const read = async () => (await readWorkspace(page)).page;
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const scan = page.getByRole("dialog", { name: "Find improvements" });
  const proposal = scan.getByRole("region", { name: "Proposed change" });
  const tested = scan.getByRole("group", { name: "Tested changes" });
  const settings = () => scan.getByText(/^Scan settings/).click();
  const expansion = () => scan.getByLabel(/^Maximum expansion/);
  await click("Open Design Explorer");
  const original = (await read()).problems;
  await click("Adaptive search");
  // Nominal matches the filter, but the worst case at 1 m is 0.97 m.
  await expect(field("Explore case")).toHaveValue("0");
  await expect(
    page.getByText(
      "No sampled design meets the checks and filters across all cases.",
    ),
  ).toBeVisible();
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route("**/designImprovements.worker-*.js", async (route) => {
    await held;
    await route.continue();
  });
  try {
    await click("Find improvements");
    await click("Cancel scan");
    await expect(scan).toBeHidden();
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
  await click("Find improvements");
  await expect(proposal).toContainText("width · Upper bound");
  await expect(proposal).toContainText("100 → 101 cm");
  await expect(proposal).toContainText("Required ≥ 0.98 m");
  await expect(proposal).toContainText("0.97 →");
  await settings();
  await expansion().fill("0");
  await expect(scan.getByRole("button", { name: "Run scan" })).toBeDisabled();
  await expansion().fill("0.5");
  await click("Run scan");
  await expect(scan).toContainText("No matching change found");
  await expect(
    proposal.getByRole("button", { name: "Save copy & design" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await click("Find improvements");
  await click("Try change");
  await expect(field("Explore case")).toHaveValue("-1");
  await expect(field("Problem name")).toHaveValue("Reach copy");
  await expect(field("reach minimum")).toHaveValue("0.98");
  await expect(
    page.getByRole("button", { name: "Inspect best reach match" }),
  ).toBeVisible();
  await click("Back to original");
  await expect(field("Explore case")).toHaveValue("0");
  expect((await read()).problems).toEqual(original);
  await field("Design study").selectOption({ label: "Clearance" });
  await click("Discard and switch");
  await click("Adaptive search");
  await click("Find improvements");
  await expect(proposal).toContainText("width · Upper bound");
  await click("Close improvements");
  await field("Design study").selectOption({ label: "Tolerance" });
  await click("Discard and switch");
  await click("Robust search");
  await click("Run robust search");
  await click("Find improvements");
  await page.setViewportSize({ width: 390, height: 720 });
  await settings();
  await expansion().fill("0");
  await expect(field("Test width")).toBeDisabled();
  await click("Clear selection");
  await expect(scan.getByRole("button", { name: "Run scan" })).toBeDisabled();
  await field("Test loss").check();
  await click("Run scan");
  await expect(tested.getByRole("button")).toHaveCount(3);
  await tested.getByRole("button", { name: /loss · Upper deviation/ }).click();
  await expect(proposal).toContainText("4 → 2 cm");
  expect(
    await scan.evaluate((el) =>
      [el, ...el.querySelectorAll(".di-body,.di-list")].every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  await click("Try change");
  await expect(
    page.getByRole("button", { name: "Edit deviations" }),
  ).toBeVisible();
  await click("Edit deviations");
  await expect(field("loss upper deviation")).toHaveValue("2");
  await click("Close robust search");
  await click("Back to original");
  await click("Find improvements");
  await tested.getByRole("button", { name: /loss · Upper deviation/ }).click();
  await click("Save copy & design");
  await field("New problem name").fill("Tolerance");
  await click("Save both");
  await expect(scan.getByRole("alert")).toContainText("unique problem name");
  expect((await read()).problems).toEqual(original);
  await field("New problem name").fill("Tighter loss");
  await field("Design name").fill("Improved reach");
  await click("Save both");
  await expect(scan).toBeHidden();
  await expect.poll(async () => (await read()).problems.length).toBe(4);
  const changed = await read();
  expect(changed.problems.slice(0, 3)).toEqual(original);
  const copy = changed.problems[3];
  expect(copy.name).toBe("Tighter loss");
  expect(copy.limits).toEqual(original[1].limits);
  expect(copy.space.requirements).toEqual([limit]);
  expect(copy.stress.ranges).toEqual([
    { input: loss, low: -0.5, high: 2, unit: "cm" },
  ]);
  expect(changed.contexts.at(-1).label).toBe("Improved reach");
  expect(changed.contexts.at(-1).overrides[width]).toMatch(/100 cm/);
  await page.setViewportSize({ width: 1320, height: 850 });
  await click("Undo");
  await expect.poll(async () => (await read()).problems).toEqual(original);
  expect((await read()).contexts).toHaveLength(1);
  await click("Redo");
  await expect.poll(async () => (await read()).problems.at(-1)).toEqual(copy);
  expect(errors).toEqual([]);
  await page.close();
});
