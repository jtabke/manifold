import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const [w, h, k, o] = [
    "width=3",
    "height=4",
    "factor=1",
    "area=width*height*factor",
  ].map((text, i) => {
    const id = s.create({ x: 80, y: 70 + 100 * i });
    expect(s.write(id, text).ok).toBe(true);
    return id;
  });
  const problem = saveEngineeringProblem(s, {
    name: "Base",
    space: {
      variables: [w, h].map((id) => ({ id, low: 1, high: 7, steps: 4 })),
      objective: { id: o, mode: "max" },
      requirements: [],
      cases: [{ name: "Storm", inputs: { [k]: 0.5 } }],
    },
    limits: { [o]: 5 },
  });
  const { page, errors } = await openCanvasPage(browser, {
    storage: legacyWorkspace(s.state, []),
    viewport: { width: 1440, height: 970 },
  });
  s.dispose();
  const read = async () => (await readWorkspace(page)).page;
  const pane = page.getByRole("region", { name: "Live design", exact: true });
  const field = (name) => pane.getByLabel(name, { exact: true });
  const click = (name) =>
    pane.getByRole("button", { name, exact: true }).click();
  const open = () =>
    page.getByRole("button", { name: "Open live design" }).click();
  const score = pane.locator(".ld-outcome strong");
  const level = (name) =>
    field("Exploration level").selectOption({ label: name });
  await open();
  await expect(score).toContainText("6");
  await click("Pin design");
  await click("Pause discovery");
  await field("Horizontal variable").selectOption(h);
  await click("Zoom into design field");
  await click("Branch");
  await click("Rename branch");
  await expect(field("Branch name")).toHaveValue("Branch 1");
  const branch = (await read()).problems[0].discoveries[0];
  expect(branch.view.order).toEqual([h, w]);
  expect(branch.view.focus[h].low).toBeGreaterThan(1);
  expect(branch.view.pin[w]).toBe(3);
  expect(branch.view.parent.problem).toBe(problem);
  await expect(pane.locator(".ldm-overlay circle").first()).toBeVisible();
  await click("Overlay reference matches");
  await expect(pane.locator(".ldm-overlay circle")).toHaveCount(0);
  await field("Branch name").fill("Fork");
  await field("Value of width").fill("3.2");
  await field("Value of width").press("Tab");
  await expect(score).toContainText("6.4");
  await click("Update branch");
  await expect(field("Switch branch").locator("option:checked")).toContainText(
    "Fork",
  );
  await click("Return to source branch");
  await expect(score).toContainText("6");
  await expect(field("Horizontal variable")).toHaveValue(h);
  await expect(pane.getByText("Fit", { exact: true })).toBeVisible();
  await field("Switch branch").selectOption(branch.id);
  await expect(score).toContainText("6.4");
  await level("System");
  await expect(
    pane.getByRole("region", { name: "System dependencies" }),
  ).toContainText("area=width");
  await level("Mission");
  await expect(
    pane.getByRole("region", { name: "Mission overview" }),
  ).toContainText("Storm");
  await pane.getByRole("button", { name: /factor ·/ }).click();
  await expect(field("Find assumption")).toHaveValue("factor");
  await field("factor · Storm").fill("0.75");
  await field("New study name").fill("Less loss");
  await click("Create branch");
  await expect(score).toContainText("9.6");
  const compare = pane.getByRole("region", { name: "Branch comparison" });
  await expect(compare).toContainText("6.4");
  const after = await read();
  expect(after.problems[0].space.cases[0].inputs[k]).toBe(0.5);
  expect(after.problems[1].space.cases[0].inputs[k]).toBe(0.75);
  expect(after.problems[1].discoveries[0].view.parent.entry).toBe(branch.id);
  await level("Compare");
  const runs = pane.getByRole("region", { name: "Compare saved branches" });
  await expect(runs).toContainText("6.4");
  await expect(runs).toContainText("9.6");
  await expect(
    runs.locator(".lb-result").filter({ hasText: "Less loss" }),
  ).toContainText("6.4");
  await level("Design");
  await field("Goal limit").fill("9");
  await field("Goal limit").press("Tab");
  await click("Close live design");
  await page.reload();
  await open();
  await expect(field("Goal limit")).toHaveValue("9");
  await expect(field("Horizontal variable")).toHaveValue(h);
  await expect(
    pane.getByRole("button", { name: "Resume discovery" }),
  ).toBeVisible();
  await expect(pane.getByRole("button", { name: "Restore pin" })).toBeVisible();
  await expect(pane.getByText("Fit", { exact: true })).toBeVisible();
  await click("Return to source branch");
  await expect(field("Live study")).toHaveValue(problem);
  await expect(field("Goal limit")).toHaveValue("5");
  await expect(score).toContainText("6.4");
  await page.setViewportSize({ width: 390, height: 780 });
  await expect
    .poll(() => pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    .toBe(true);
  expect(await read()).toEqual(after);
  await page.setViewportSize({ width: 1440, height: 970 });
  await click("Fit");
  const map = field("Design field");
  await map.scrollIntoViewIfNeeded();
  const box = await map.boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 36, box.y + box.height * 0.5, {
    steps: 4,
  });
  await page.mouse.up();
  await expect(field("Find assumption")).toHaveValue("height");
  expect(Number(await field("Max height").inputValue())).toBeGreaterThan(7);
  await click("Cancel");
  await click("Assumptions");
  await pane
    .locator(".ld-branch-assumptions summary")
    .filter({ hasText: "factor" })
    .first()
    .click();
  await field("Vary factor instead").check();
  await expect(
    pane.getByRole("form", { name: "Branch assumptions" }),
  ).toContainText("removed from this branch");
  await click("Create branch");
  await expect(field("Value of factor")).toHaveValue("1");
  const released = (await read()).problems.at(-1);
  expect(released.space.cases).toEqual([]);
  expect(released.discoveries[0].view.pin[k]).toBe(1);
  await click("Ask agent to explore branches");
  await expect(page.locator(".canvas-assistant textarea").first()).toHaveValue(
    /Which assumptions are limiting/,
  );
  expect(errors).toEqual([]);
  await page.close();
});
