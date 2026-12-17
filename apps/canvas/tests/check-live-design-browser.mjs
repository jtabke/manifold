import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, height, trim, reach, check] = [
    "width=3",
    "height=4",
    "trim=2",
    "reach=width+height+trim",
    "width>=2",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 90 + 90 * i });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  saveEngineeringProblem(session, {
    name: "Assembly",
    space: {
      variables: [width, height, trim].map((id) => ({
        id,
        low: 2,
        high: 10,
        steps: 3,
      })),
      objective: { id: reach, mode: "max" },
      requirements: [check],
      cases: [],
    },
    limits: { [reach]: 8 },
  });
  const { page, errors } = await openCanvasPage(browser, {
    storage: legacyWorkspace(session.state, []),
    viewport: { width: 1400, height: 900 },
  });
  session.dispose();
  const read = async () => (await readWorkspace(page)).page;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const pane = page.getByRole("region", { name: "Live design", exact: true });
  const map = field("Design field");
  const value = async (name) =>
    Number(await field("Value of " + name).inputValue());
  const initial = await read();

  await click("Open live design");
  await expect(pane).toBeVisible();
  await expect(map).toBeVisible();
  await expect(button("Auto-size trim")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await click("Pin design");

  // Both coordinates move continuously while the third input stays held.
  await map.scrollIntoViewIfNeeded();
  const box = await map.boundingBox();
  await page.mouse.move(box.x + box.width / 4, box.y + (box.height * 3) / 4);
  await page.mouse.down();
  await page.mouse.move(box.x + (box.width * 3) / 4, box.y + box.height / 4, {
    steps: 5,
  });
  await page.mouse.up();
  await expect.poll(() => value("width")).toBeCloseTo(8, 0);
  await expect.poll(() => value("height")).toBeCloseTo(8, 0);
  expect(await value("trim")).toBe(2);
  await expect(pane).toContainText("Pinned · 9");
  const held = await value("width");
  const beforeKey = await value("height");
  await map.press("ArrowDown");
  await expect.poll(() => value("height")).toBeLessThan(beforeKey);
  expect(await value("width")).toBe(held);
  await click("Restore pin");
  await expect.poll(() => value("width")).toBe(3);
  await expect.poll(() => value("height")).toBe(4);
  await field("Value of width").fill("100");
  await field("Value of width").press("Tab");
  await expect.poll(() => value("width")).toBe(3);
  expect(await read()).toEqual(initial);

  // The temporary target needs more travel than the pinned design permits.
  await field("Goal limit").fill("15");
  await field("Goal limit").press("Tab");
  await expect(pane).toContainText("Outside limits");
  await expect(button("Lock nearest match")).toBeVisible();
  await expect(pane).toContainText("289/289 sampled");
  await field("Slide goal limit").press("End");
  await expect(pane).toContainText(/1 match(es)? · 289\/289 sampled/);
  await field("Goal limit").fill("15");
  await click("Auto-size trim");
  await expect(button("Auto-size trim")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(pane).toContainText("Meets limits");
  await expect(pane).toContainText("Pinned · 9");
  await expect.poll(() => value("trim")).toBe(10);
  await expect(page.locator(".ld-trial-value").first()).toContainText("10");
  await click("Keep design");
  await field("Design name").fill("Longer travel");
  await click("Save design");
  await expect(pane).toBeHidden();
  await expect.poll(async () => (await read()).contexts.length).toBe(2);
  const saved = await read();
  expect(saved.active).toBe(initial.active);
  expect(saved.problems).toEqual(initial.problems);
  expect(saved.contexts.at(-1).label).toBe("Longer travel");
  expect(saved.contexts.at(-1).overrides[trim]).toMatch(/=\s*10$/);
  await click("Undo");
  await expect.poll(read).toEqual(initial);
  await click("Open Design Explorer");
  await click("Live design");
  await expect(pane).toBeVisible();
  // Returning via Explorer retains the previous solver state.
  await expect(button("Auto-size trim")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await click("Auto-size trim");
  await click("Auto-size width");
  await click("Auto-size height");
  await expect(field("Probe curve")).toBeVisible();
  await expect.poll(() => value("height")).toBe(10);
  await click("Auto-size trim");
  await expect(pane).toContainText("All variables are free");
  await expect.poll(() => value("trim")).toBe(10);
  await click("Hold all");
  await expect(map).toBeVisible();
  await page.setViewportSize({ width: 390, height: 780 });
  await expect
    .poll(() => pane.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    .toBe(true);
  await page.setViewportSize({ width: 1400, height: 900 });
  await click("Try on canvas");
  await expect(pane).toBeHidden();
  expect(await read()).toEqual(initial);
  expect(errors).toEqual([]);
  await page.close();
});
