import { expect } from "@playwright/test";
import { modelPort } from "@manifold/foundation";
import { RegionSession } from "../src/regions/document.ts";
import { archive } from "../src/regions/artifacts.ts";
import {
  applyModelConnection,
  insertModel,
  modelReference,
  reviewModelConnection,
} from "../src/regions/modelCommands.ts";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const stroke = session.create({ x: 60, y: 70 });
  expect(session.write(stroke, "stroke = 4 mm").ok).toBe(true);
  const spring = insertModel(session, "spring", { x: 60, y: 200 });
  const scale = insertModel(session, "scale", { x: 540, y: 200 });
  applyModelConnection(
    session,
    reviewModelConnection(
      session,
      scale,
      "load",
      modelReference(session.document, spring, modelPort("force")),
    ),
  );
  const { page, errors } = await openCanvasPage(browser);
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "assembly.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(archive(session.native())),
  });
  session.dispose();
  await page.waitForURL(/\?canvas=/);
  const key = `manifold.artifact-experiment.v1.canvas-${new URL(page.url()).searchParams.get("canvas")}`;
  const read = async () => (await readWorkspace(page, key)).page;
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const start = async (name) => {
    const card = page.getByLabel(name + " model", { exact: true });
    await button(card, "Use in worksheet").click();
    return page.getByRole("dialog", { name: "Use " + name + " in worksheet" });
  };

  const editor = await start("Spring");
  await page.setViewportSize({ width: 390, height: 680 });
  const prefix = editor.getByLabel("Symbol prefix");
  const place = button(editor, "Place component");
  await expect(prefix).toBeInViewport();
  await expect(place).toBeInViewport();
  expect(
    await editor.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.setViewportSize({ width: 1600, height: 1100 });
  await prefix.fill("2 bad");
  await place.click();
  await expect(editor.getByRole("alert")).toBeVisible();
  expect((await read()).models ?? []).toHaveLength(0);
  await prefix.fill("Left");
  await expect(editor.locator("code")).toHaveText("Left_F");
  await expect(
    editor.getByLabel("Worksheet source for Stiffness").locator("option"),
  ).toHaveCount(1);
  await editor
    .getByLabel("Worksheet source for Displacement")
    .selectOption(stroke);
  await place.click();
  await expect(editor).toBeHidden();
  const result = button(page, "Inspect model output Left_F");
  await expect(result).toContainText("40 N");
  await expect(result).toBeInViewport();
  const state = await read();
  expect(state.models).toHaveLength(1);
  expect(state.models[0].presentation.folded).toBe(true);
  await page.locator(`[data-region-id="${stroke}"] .er-math-line`).dblclick();
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await writer.fill("stroke = 6 mm");
  await writer.press("Escape");
  await expect(result).toContainText("60 N");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(result).toContainText("40 N");
  await button(page, "Vary Left_k").press("ArrowRight");
  await expect(result).not.toContainText("40 N");
  await expect(
    page.getByLabel("Spring model", { exact: true }).getByLabel("Model force"),
  ).toHaveText("20 N");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(result).toContainText("40 N");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(result).toBeHidden();
  expect((await read()).regions).toHaveLength(1);

  const linked = await start("Force scale");
  await expect(linked.getByLabel("Worksheet source for Load")).toContainText(
    "Include Spring",
  );
  await linked.getByLabel("Symbol prefix").fill("Total");
  await button(linked, "Place component").click();
  const total = button(page, "Inspect model output Total_F");
  await expect(total).toContainText("40 N");
  expect((await read()).models).toHaveLength(2);
  await page.reload();
  await expect(total).toContainText("40 N");
  await button(page, "Vary spring_k").press("ArrowRight");
  await expect(total).not.toContainText("40 N");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(total).toContainText("40 N");
  await button(page, "Open Design Explorer").click();
  await expect(
    page.getByRole("dialog", { name: "Design Explorer" }),
  ).toContainText("Total_F");
  const goals = page.getByLabel("Design objective", { exact: true });
  await expect(goals.locator("option:checked")).toContainText("Total_F");
  await expect(goals.locator('optgroup[label$="· Outputs"]')).toHaveCount(2);
  await expect(goals.locator('optgroup[label$="· Inputs"]')).toHaveCount(2);
  expect(errors).toEqual([]);
});
console.log(
  "Worksheet components link live quantities, include upstream models, undo and reopen for design exploration.",
);
