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
    const action = (name) => button(dialog, name).click();
    const field = (name) => dialog.getByLabel(name, { exact: true });
    await field("Problem name").fill("Envelope");
    await field("area minimum").fill("1");
    await action("Set reference");
    await dialog.getByRole("slider", { name: "Inspect design" }).press("Home");
    await expect(dialog).toContainText("Δ vs #4");
    await button(dialog, "Keep as design").click();
    await dialog.getByLabel("Design name", { exact: true }).fill("Short");
    await button(dialog, "Save problem & design #0").click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => (await read()).problems?.[0]?.space.reference)
      .toBe(4);
    expect((await read()).contexts.at(-1).label).toBe("Short");
    expect((await read()).plots).toHaveLength(0);
    const original = (await read()).problems[0];
    expect(original.name).toBe("Envelope");
    expect(original.limits).toEqual({ [area]: 1 });
    await button(page, "Undo").click();
    await expect.poll(async () => (await read()).problems?.length ?? 0).toBe(0);
    expect((await read()).contexts.some((c) => c.label === "Short")).toBe(
      false,
    );
    await button(page, "Redo").click();
    await expect.poll(async () => (await read()).problems?.length).toBe(1);
    await page.reload();
    await open(page);
    await expect(field("Design study")).toHaveValue(original.id);
    await expect(field("area minimum")).toHaveValue("1");
    await action("Check current design");
    await expect(
      dialog.getByRole("region", { name: "Worksheet evaluation" }),
    ).toContainText("1 of 1 pass");
    await action("Search designs");
    await expect(field("area minimum")).toHaveValue("1");
    await action("Adaptive search");
    await expect(
      dialog.getByRole("region", { name: "Adaptive sampling" }),
    ).toContainText("128 designs");
    await action("Grid search");
    await expect(dialog).toContainText("Δ vs #4");
    await action("Rename");
    await field("Problem name").fill("Small envelope");
    await action("Save problem");
    await expect
      .poll(async () => (await read()).problems[0].name)
      .toBe("Small envelope");
    expect((await read()).problems[0].id).toBe(original.id);
    await open(page);
    await action("Save a copy");
    await field("Problem name").fill("small envelope");
    await action("Save problem");
    await expect(dialog.getByRole("alert")).toContainText("unique");
    await field("Problem name").fill("Fine grid");
    await action("Edit problem");
    await field("length samples").fill("20000");
    await expect(button(dialog, "Search designs")).toHaveCount(0);
    await action("Check current design");
    await expect(dialog).toContainText("Grid preview unavailable");
    await action("Save problem");
    await expect.poll(async () => (await read()).problems.length).toBe(2);
    const copy = (await read()).problems[1];
    expect(copy.name).toBe("Fine grid");
    expect(copy.id).not.toBe(original.id);
    expect(copy.limits).toEqual(original.limits);
    expect(copy.space.variables[0].steps).toBe(20000);
    await page.reload();
    await open(page);
    await field("Design study").selectOption(copy.id);
    await expect(dialog).toContainText("1 of 1 pass");
    await action("Adaptive search");
    const sampling = dialog.getByRole("region", { name: "Adaptive sampling" });
    await expect(sampling).toContainText("128 designs");
    await expect(button(dialog, "Grid search")).toHaveCount(0);
    await expect(button(dialog, "Refine around")).toHaveCount(0);
    await action("Set reference");
    await action("Group frontier");
    await action("More samples");
    await expect(sampling).toContainText("256 designs");
    await expect(button(dialog, "Clear reference")).toBeVisible();
    await expect(button(dialog, "Clear group")).toBeVisible();
    await dialog.getByRole("slider", { name: "Inspect design" }).press("Home");
    await expect(dialog).toContainText("Design #0");
    await action("Inspect best area match");
    await expect(button(dialog, "Clear reference")).toBeVisible();
    await dialog.getByRole("slider", { name: "Inspect design" }).press("Home");
    await action("Keep as design");
    await field("Design name").fill("Between samples");
    await action("Save problem & design #0");
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => (await read()).contexts.at(-1).label)
      .toBe("Between samples");
    const kept = (await read()).problems[1];
    expect(kept.space.selected).toBe(copy.space.selected);
    expect(kept.space.reference).toBe(copy.space.reference);
    expect(kept.space.selection).toEqual(copy.space.selection);
    await button(page, "Undo").click();
    await expect
      .poll(async () => (await read()).contexts.at(-1).label)
      .toBe("Short");
    await open(page);
    await field("Design study").selectOption(copy.id);
    await action("Remove");
    await action("Confirm removal");
    await expect.poll(async () => (await read()).problems.length).toBe(1);
    expect((await read()).plots).toHaveLength(0);
    await open(page);
    await action("New problem");
    await action("Save problem");
    await expect.poll(async () => (await read()).problems.length).toBe(2);
    expect((await read()).plots).toHaveLength(0);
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
  await page.setViewportSize({ width: 1320, height: 850 });
  await open(page);
  const prior = await read();
  await field("area minimum").fill("3");
  await action("Save as problem");
  await field("Problem name").fill("Plot branch");
  await action("Save problem");
  await expect
    .poll(async () => (await readWorkspace(page)).page.problems?.[0]?.limits)
    .toEqual({ [area]: 3 });
  expect(await read()).toEqual(prior);
  expect(errors).toEqual([]);
});
console.log(
  "Design Explorer filtering, cases, reference, refinement, groups, atomic save, Undo and mobile passed.",
);
