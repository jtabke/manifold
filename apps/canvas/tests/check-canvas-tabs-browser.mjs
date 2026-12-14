import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";
import { MEMORY_STORAGE } from "../src/regions/workspaceMemory.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [x, y] = ["x = 3 m", "y = 2*x"].map((text, i) => {
    const id = session.create({ x: 110, y: 100 + i * 75 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  session.createWorksheetModel(
    {
      id: "model-drive",
      name: "Drive",
      members: [x, y],
      inputs: [x],
      outputs: [y],
      presentation: { folded: true },
    },
    { x: 125, y: 130 },
  );
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1360, height: 860 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const settled = () =>
    expect(page.locator("main.er-app")).toHaveAttribute("aria-busy", "false");
  const memory = () =>
    page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) || "null"),
      MEMORY_STORAGE,
    );
  const state = async () => (await readWorkspace(page)).page;
  const before = await state();
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  const card = page.locator('[data-model-id="model-drive"]');
  const result = page.locator('[data-result-for="y"]');
  await button("Open Drive in new tab").click();
  await settled();
  await expect(tab("Drive")).toHaveAttribute("aria-selected", "true");
  await expect(result).toContainText("6 m");
  await button("Zoom in").click();
  await page.locator('[data-region-id="' + x + '"] .er-math-line').click();
  await expect
    .poll(async () => (await memory())?.camera.zoom)
    .toBeCloseTo(1.05);
  const inside = await memory();
  await tab("Drive").press("F2");
  const name = page.getByLabel("Canvas tab name");
  await name.fill("Detail");
  await name.press("Enter");
  await tab("Detail").press("ArrowLeft");
  await settled();
  await expect(card).toBeVisible();
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  await tab("Overview").press("ArrowRight");
  await settled();
  await expect(result).toBeVisible();
  await expect
    .poll(async () => (await memory())?.tabs?.items[1]?.name)
    .toBe("Detail");
  expect((await memory()).camera).toEqual(inside.camera);
  expect((await memory()).selected).toEqual(inside.selected);
  expect(await state()).toEqual(before);
  await page.reload();
  await expect(tab("Detail")).toHaveAttribute("aria-selected", "true");
  await expect(result).toBeVisible();
  await page.locator('[data-region-id="' + x + '"] .er-math-line').dblclick();
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await writer.fill("x = 8 m");
  await tab("Overview").click();
  await settled();
  await expect(card).toContainText("16 m");
  await button("Undo").click();
  await expect(card).toContainText("6 m");
  await button("Compare tabs").click();
  await expect(
    page.getByRole("region", { name: "Comparison canvas" }),
  ).toBeVisible();
  await expect.poll(async () => !!(await memory())?.tabs?.compare).toBe(true);
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Comparison canvas" }),
  ).toBeVisible();
  await button("Close canvas tab Detail").click();
  await expect(
    page.getByRole("region", { name: "Comparison canvas" }),
  ).toBeHidden();
  await expect(tab("Overview")).toBeVisible();
  await button("New canvas tab").click();
  await settled();
  await expect(tab("View 2")).toHaveAttribute("aria-selected", "true");
  // The split target appears only while dragging a canvas tab.
  const source = await tab("Overview").boundingBox();
  const pane = await page.locator(".canvas-primary").boundingBox();
  await page.mouse.move(source.x + 10, source.y + 10);
  await page.mouse.down();
  await page.mouse.move(source.x + 16, source.y - 20, { steps: 5 });
  await expect(page.getByText("Compare here", { exact: true })).toBeVisible();
  await page.mouse.move(pane.x + pane.width * 0.8, pane.y + 140, { steps: 8 });
  await page.mouse.up();
  await expect(
    page.getByRole("region", { name: "Comparison canvas" }),
  ).toBeVisible();
  await button("Close comparison").click();
  await tab("View 2").press("Delete");
  await settled();
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  expect(await state()).toEqual(before);
  for (let i = 0; i < 12; i++) await button("New canvas tab").click();
  await expect(tab("View 13")).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => (await memory())?.tabs?.items.length).toBe(13);
  await page.reload();
  await expect(tab("View 13")).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});
