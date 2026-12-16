import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, height, area] = [
    "width = 30 cm",
    "height = 4 m",
    "area = width*height",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 60 + 86 * i });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const open = () =>
    openCanvasPage(browser, {
      storage: legacyWorkspace(session.state, []),
      viewport: { width: 1480, height: 980 },
    });
  const { page, errors } = await open();
  const read = async () => (await readWorkspace(page)).page;
  const original = await read();
  const region = (id) => page.locator(`[data-region-id="${id}"]`).first();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const pane = page.getByRole("region", { name: "Live design", exact: true });
  const widthValue = async () =>
    Number(await field("Value of width").inputValue());
  await region(area).click({ position: { x: 3, y: 3 } });
  await click("Live design for selection");
  await expect(field("Design field")).toBeVisible();
  await expect(field("Live objective")).toHaveValue(area);
  await expect(field("Live study")).toHaveValue(area);
  await expect.poll(widthValue).toBe(30);
  await pane.getByText("Input ranges", { exact: false }).click();
  await field("Minimum width").fill("60");
  await click("Apply ranges");
  await expect(pane.getByRole("alert")).toContainText("increasing");
  await field("Minimum width").fill("10");
  await field("Maximum width").fill("70");
  await click("Apply ranges");
  await click("Pin design");
  await pane.locator("summary").filter({ hasText: "Input ranges" }).click();
  await field("Include height").uncheck();
  await click("Apply ranges");
  await expect(field("Probe curve")).toBeVisible();
  await expect(field("Value of height")).toHaveCount(0);
  await pane.locator("summary").filter({ hasText: "Input ranges" }).click();
  await field("Include height").check();
  await click("Apply ranges");
  await expect(field("Value of height")).toHaveValue("4");
  await expect(field("Design field")).toBeVisible();
  await field("Objective direction").selectOption("min");
  await field("Goal limit").fill("2");
  await expect(pane).toContainText("Meets limits");
  const drag = async (cancel) => {
    const input = region(width).locator(".er-scrubbable").first();
    await input.hover();
    const box = await input.boundingBox();
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.down();
    await page.mouse.move(x + 33, y, { steps: 5 });
    await expect.poll(widthValue).toBeGreaterThan(30);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  };
  await drag(true);
  await expect.poll(widthValue).toBe(30);
  await drag(false);
  await expect(region(area).locator(".ld-trial-value")).toContainText("Trial");
  await expect.poll(widthValue).toBeGreaterThan(30);
  expect(await read()).toEqual(original);
  await click("Keep design");
  await field("Study name").fill("Sizing");
  await field("Design name").fill("Wider");
  await click("Save both");
  await expect(pane).toBeHidden();
  await expect.poll(async () => (await read()).contexts.length).toBe(2);
  const saved = await read();
  expect(saved.problems).toHaveLength(1);
  const study = saved.problems[0];
  expect(study.id).not.toBe(area);
  expect(study.name).toBe("Sizing");
  expect(study.limits[area]).toBe(2);
  expect(study.space.objective.mode).toBe("min");
  const range = study.space.variables.find((v) => v.id === width);
  expect(range.low).toBeCloseTo(0.1);
  expect(range.high).toBeCloseTo(0.7);
  expect(saved.contexts.at(-1).overrides[width]).toBeTruthy();
  await click("Undo");
  await expect.poll(read).toEqual(original);

  await region(width).click({ button: "right", position: { x: 4, y: 4 } });
  await page
    .getByRole("menuitem", { name: "Live design", exact: true })
    .click();
  await expect(field("Live study")).toHaveValue(width);
  await expect(field("Live objective")).toHaveValue(area);
  await pane.locator("summary").filter({ hasText: "Input ranges" }).click();
  await field("Include height").uncheck();
  await click("Apply ranges");
  await click("Save study");
  await click("Save study");
  await expect.poll(async () => (await read()).problems?.length).toBe(1);
  expect((await read()).contexts).toEqual(original.contexts);
  expect((await read()).problems[0].space.constants).toEqual([height]);
  expect(errors).toEqual([]);
  await page.close();

  const plot = session.addPlot(area, width);
  session.move(plot, { x: 45, y: 380 });
  const curve = await open();
  const beforePlot = (await readWorkspace(curve.page)).page;
  await curve.page
    .getByRole("button", { name: "Live design from plot" })
    .click();
  await expect(
    curve.page.getByLabel("Live study", { exact: true }),
  ).toHaveValue(plot);
  const chart = curve.page.getByLabel("Live response curve", { exact: true });
  await expect(
    curve.page.getByText("Drag to explore live design", { exact: false }),
  ).toBeVisible();
  const box = await chart.boundingBox();
  await chart.hover();
  await curve.page.mouse.down();
  await curve.page.mouse.move(
    box.x + 0.8 * box.width,
    box.y + 0.4 * box.height,
    { steps: 4 },
  );
  await curve.page.mouse.up();
  await expect
    .poll(async () =>
      Number(
        await curve.page
          .getByLabel("Value of width", { exact: true })
          .inputValue(),
      ),
    )
    .not.toBe(30);
  await expect(
    curve.page.getByRole("button", { name: "Try on canvas" }),
  ).toBeEnabled();
  expect((await readWorkspace(curve.page)).page).toEqual(beforePlot);
  expect(curve.errors).toEqual([]);
  await curve.page.close();

  const model = "model-" + crypto.randomUUID();
  session.createWorksheetModel(
    {
      id: model,
      name: "Panel",
      members: [width, height, area],
      inputs: [width, height],
      outputs: [area],
      presentation: { folded: true, primaryOutput: area, exploreInput: height },
    },
    { x: 50, y: 65 },
  );
  const card = await open();
  session.dispose();
  await card.page
    .getByRole("button", { name: "Live design for Panel" })
    .click();
  await expect(card.page.getByLabel("Live study", { exact: true })).toHaveValue(
    model,
  );
  await expect(
    card.page.getByLabel("Design field", { exact: true }),
  ).toBeVisible();
  await expect(
    card.page.getByLabel("Live objective", { exact: true }),
  ).toHaveValue(area);
  expect(card.errors).toEqual([]);
  await card.page.close();
});
