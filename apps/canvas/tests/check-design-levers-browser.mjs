import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const [width, loss, extra, reach, limit] = [
    "width=80 cm",
    "loss=10 cm",
    "extra=0 cm",
    "reach=width-loss-extra",
    "width>=30 cm",
  ].map((text, i) => {
    const id = s.create({ x: 40, y: 80 + 100 * i });
    expect(s.write(id, text).ok).toBe(true);
    return id;
  });
  saveEngineeringProblem(s, {
    name: "Assembly",
    space: {
      variables: [{ id: width, low: 0.2, high: 1, steps: 4 }],
      objective: { id: reach, mode: "max" },
      cases: [{ name: "Clearance", inputs: { [extra]: 0.02 } }],
      requirements: [limit],
    },
    limits: { [reach]: 0.875 },
    stress: {
      ranges: [{ input: loss, low: -0.5, high: 1 }],
      samples: 6,
      seed: 7,
      corners: true,
    },
  });
  const { page, errors } = await openCanvasPage(browser, {
    storage: legacyWorkspace(s.state, []),
    viewport: { width: 1320, height: 850 },
  });
  s.dispose();
  const state = async () => (await readWorkspace(page)).page;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const scan = page.getByRole("dialog", { name: "Find improvements" });
  const detail = scan.getByRole("region", { name: "Expanded design" });
  const initial = await state();
  await click("Open Design Explorer");
  await click("Robust search");
  await click("Run robust search");
  await click("Find improvements");
  await click("Other inputs");
  await expect(detail).toContainText("10 → 9 cm");
  await expect(detail).toContainText("Reset");
  await expect(detail).toContainText("Clearance");
  await click("Closest match");
  await expect(detail).toContainText("Smallest tested");
  await scan.getByText(/^Input ranges/).click();
  await field("loss lower bound").fill("11");
  await expect(button("Run scan")).toBeDisabled();
  await field("loss lower bound").fill("8");
  await click("Run scan");
  await expect(detail).toContainText("10 → 8 cm");
  await page.setViewportSize({ width: 390, height: 740 });
  expect(
    await scan.evaluate((el) =>
      [el, ...el.querySelectorAll(".di-body,.di-list")].every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  await click("Try input");
  await expect(button("Edit deviations")).toBeVisible();
  await expect(button("Find improvements")).toBeVisible();
  await click("Back to original");
  expect(await state()).toEqual(initial);
  await click("Find improvements");
  await click("Other inputs");
  await click("Save copy & design");
  await field("New problem name").fill("Reduced loss");
  await field("Design name").fill("Rebalanced");
  await click("Save both");
  await expect(scan).toBeHidden();
  await expect.poll(async () => (await state()).problems.length).toBe(2);
  const changed = await state(),
    copy = changed.problems[1];
  expect(changed.problems[0]).toEqual(initial.problems[0]);
  expect(changed.active).toBe(initial.active);
  expect(copy.space.variables[1].id).toBe(loss);
  expect(copy.stress).toEqual(initial.problems[0].stress);
  expect(copy.limits).toEqual(initial.problems[0].limits);
  expect(changed.contexts.at(-1).overrides[loss]).toMatch(/9 cm/);
  await page.setViewportSize({ width: 1320, height: 850 });
  await click("Undo");
  await expect.poll(state).toEqual(initial);
  expect(errors).toEqual([]);
  await page.close();
});
