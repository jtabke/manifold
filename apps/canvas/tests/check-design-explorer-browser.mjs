import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [length, cap, area, cost, r] = [
    "length = 2 m",
    "cap = 10 m^2",
    "area = length^2",
    "cost = length * 2",
    "area <= cap",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 80 + i * 100 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const seed = () =>
    openCanvasPage(browser, {
      storage: legacyWorkspace(session.state, []),
      viewport: { width: 1320, height: 850 },
    });
  const open = async (page) => {
    await page.getByRole("button", { name: "Open Design Explorer" }).click();
    const dialog = page.getByRole("dialog", { name: "Design Explorer" });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  {
    const { page, errors } = await seed();
    const dialog = await open(page);
    await dialog.getByLabel("length samples", { exact: true }).fill("5");
    await button(dialog, "Search designs").click();
    await expect(
      dialog.getByLabel("area minimum", { exact: true }),
    ).toBeVisible();
    const read = async () => (await readWorkspace(page)).page;
    expect((await read()).plots).toHaveLength(0);
    await button(dialog, "Set reference").click();
    await dialog.getByRole("slider", { name: "Inspect design" }).press("Home");
    await expect(dialog).toContainText("Δ vs #4");
    await button(dialog, "Keep as design").click();
    await dialog.getByLabel("Design name", { exact: true }).fill("Short");
    await button(dialog, "Save study & design #0").click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => (await read()).plots[0]?.study?.space?.reference)
      .toBe(4);
    expect((await read()).contexts.at(-1).label).toBe("Short");
    await button(page, "Undo").click();
    await expect.poll(async () => (await read()).plots.length).toBe(0);
    expect((await read()).contexts.some((c) => c.label === "Short")).toBe(
      false,
    );
    expect(errors).toEqual([]);
    await page.close();
  }
  const plot = session.addPlot(area, length);
  setDesignSpace(session, plot, {
    variables: [{ id: length, low: 1, high: 3, steps: 5 }],
    requirements: [r],
    objective: { id: area, mode: "max" },
    objectives: [{ id: cost, mode: "min" }],
    cases: [{ name: "Restricted", inputs: { [cap]: 0.5 } }],
  });
  const { page, errors } = await seed();
  session.dispose();
  const dialog = await open(page);
  const field = (name) => dialog.getByLabel(name, { exact: true });
  const action = (name) => button(dialog, name).click();
  await expect(dialog).toContainText("No samples pass all cases");
  await expect(dialog).toContainText("Near misses");
  await action("Explore Nominal · 5 pass");
  await expect(button(dialog, "Keep as design")).toHaveCount(0);
  await expect(dialog).toContainText("Case pass only");
  await expect(dialog).toContainText("Pareto · 5");
  await field("area limit").press("End");
  await expect(field("area minimum")).toHaveValue("9");
  await expect(dialog).toContainText("Pareto · 1");
  await field("area limit").press("Delete");
  await field("area minimum").fill("4");
  await field("cost maximum").fill("3");
  await expect(dialog).toContainText("No designs meet these filters");
  await dialog.getByRole("button", { name: /Set cost ≤ 4/ }).click();
  await expect(dialog).toContainText("Matches · 1");
  await action("Group frontier");
  await action("#2");
  await action("Set reference");
  await action("Refine around #2");
  await expect(dialog).toContainText("Group · 1");
  await action("Save study");
  await expect(dialog).toBeHidden();
  const read = async () =>
    (await readWorkspace(page)).page.plots[0].study.space;
  await expect.poll(async () => (await read()).variables[0].steps).toBe(7);
  expect((await read()).selection).toEqual([3]);
  expect((await read()).selected).toBe(3);
  expect((await read()).reference).toBe(3);
  await page.reload();
  await page.setViewportSize({ width: 390, height: 780 });
  await button(page, "View").click();
  await button(page, "Design Explorer").click();
  await expect(field("Explore case")).toHaveValue("0");
  await action("Problem");
  await expect(field("area minimum")).toBeVisible();
  await expect(field("area minimum")).toHaveValue("");
  await action("Design #3");
  await expect(dialog.getByText("All-case margins")).toBeVisible();
  await action("Chart · 7");
  await expect(dialog).toContainText("Group · 1");
  expect(
    await dialog
      .locator(".dw-body")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await field("Explore case").selectOption("-1");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect((await read()).focus.caseIndex).toBe(0);
  expect(errors).toEqual([]);
});
console.log(
  "Design Explorer filtering, cases, reference, refinement, groups, atomic save, Undo and mobile passed.",
);
