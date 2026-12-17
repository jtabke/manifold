import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession, semanticKey } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const ids = ["x = 3 m", "y = 2 m", "a = 2*x", "b = a + y", "b <= 8 m"].map(
    (text, i) => {
      const id = session.create({ x: 110, y: 100 + i * 80 });
      expect(session.write(id, text).ok).toBe(true);
      return id;
    },
  );
  const [x, y, a, b] = ids;
  const plot = session.addPlot(b, x);
  session.createWorksheetModel(
    {
      id: "model-span",
      name: "Span",
      members: [...ids, plot],
      inputs: [x, y],
      outputs: [b, a],
      presentation: { folded: true },
    },
    { x: 110, y: 90 },
  );
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 890 },
  });
  const card = page.locator('[data-model-id="model-span"]').first();
  const button = (name) => card.getByRole("button", { name, exact: true });
  const menu = card.getByRole("dialog", { name: "Model appearance Span" });
  const state = async () => (await readWorkspace(page)).page;
  const before = await state();
  // No tool row obscures a resting title. Hover and keyboard focus reveal
  // the same actions without pushing down the values or the check.
  const tools = card.locator(".nm-header-actions");
  await expect(tools).toHaveCSS("opacity", "0");
  const result = button("Inspect model output b");
  await expect(result).toContainText("8 m");
  const reading = await result.boundingBox();
  const heading = card.getByRole("heading", { name: "Span" });
  const titleBounds = await heading.boundingBox();
  await heading.hover();
  await expect(tools).toHaveCSS("opacity", "1");
  expect(await heading.boundingBox()).toEqual(titleBounds);
  expect(await result.boundingBox()).toEqual(reading);
  await page.mouse.move(5, 5);
  await expect(tools).toHaveCSS("opacity", "0");
  await card.focus();
  await expect(tools).toHaveCSS("opacity", "1");
  expect(await state()).toEqual(before);
  const open = async () => {
    await card.hover();
    await button("Model options Span").click();
    await expect(menu).toBeVisible();
  };
  const show = async (kind) => {
    await open();
    await menu.getByLabel("Model exterior", { exact: true }).selectOption(kind);
    await button("Close model appearance").click();
    await expect(card).toHaveAttribute("data-exterior", kind);
  };
  const undo = () => page.getByLabel("Undo", { exact: true }).click();
  await show("parameters");
  await expect(card).toHaveAttribute("data-folded", "true");
  await expect(
    card.getByRole("group", { name: "Model parameters" }),
  ).toBeVisible();
  await expect(button("Inspect model output b")).toContainText("8 m");
  await button("Vary x").press("ArrowRight");
  await expect(card).toContainText("Failed");
  await expect(button("Inspect model output b")).not.toContainText("8 m");
  await undo();
  await expect(card).toContainText("1 check passed");
  await open();
  await menu.getByLabel("Main result").selectOption(a);
  await menu.getByLabel("Lead input").selectOption(y);
  await menu.getByLabel("Model exterior", { exact: true }).press("Escape");
  await expect(menu).toBeHidden();
  await expect(card.locator(".mx-input").first()).toContainText("y");
  await expect(button("Inspect model output a")).toContainText("6 m");
  await show("interface");
  await button("Expand model Span").click();
  await expect(
    card.locator(".nm-brief-inputs [data-quantity-id]").first(),
  ).toHaveAttribute("data-quantity-id", y);
  await expect(
    card.locator(".nm-outputs [data-quantity-id]").first(),
  ).toHaveAttribute("data-quantity-id", a);
  await button("Fold model Span").click();
  await show("results");
  await expect(card.locator(".mx-output").first()).toContainText("6 m");
  await expect(card.locator(".mx-output")).toHaveCount(2);
  await show("diagram");
  const diagram = card.getByRole("group", { name: "Model dependency diagram" });
  await expect(diagram.locator("path")).toHaveCount(3);
  await expect(
    diagram.getByRole("button", {
      name: "Inspect model output b · Depends on y, x",
    }),
  ).toBeVisible();
  await show("equation");
  await open();
  await menu.getByLabel("Model exterior source").selectOption(b);
  await button("Close model appearance").click();
  await expect(card.getByLabel("Evaluated equation b")).toContainText("8 m");
  await show("response");
  await expect(card.locator("[data-exterior-source]")).toHaveAttribute(
    "data-exterior-source",
    plot,
  );
  const response = card.getByRole("group", { name: "Model response preview" });
  await expect(response).toContainText("b = 8 m");
  await expect(response.locator("circle")).toHaveCount(1);
  const previewBox = await card.locator("[data-exterior-source]").boundingBox();
  const checksBox = await card.locator(".nm-check").boundingBox();
  expect(previewBox.y + previewBox.height).toBeLessThanOrEqual(checksBox.y);
  await button("Vary x").press("ArrowRight");
  await expect(response).not.toContainText("b = 8 m");
  await expect(card).toContainText("Failed");
  await undo();
  await expect(response).toContainText("b = 8 m");
  await button("Expand model Span").click();
  await card.getByLabel("Detail for Span").selectOption("detail");
  await expect(card.getByLabel("Model calculation preview")).toBeVisible();
  await expect(response).toBeVisible();
  await button("Fold model Span").click();
  await expect(card.getByLabel("Model calculation preview")).toBeHidden();
  await expect(response).toBeVisible();
  const accepted = await state();
  expect(accepted.models[0].presentation).toMatchObject({
    folded: true,
    exterior: { kind: "response", source: plot },
    primaryOutput: a,
    exploreInput: y,
  });
  expect(semanticKey(accepted)).toBe(semanticKey(before));
  expect(accepted.layout).toEqual(before.layout);
  await page.reload();
  await expect(response).toContainText("b = 8 m");
  await open();
  await button("Reset appearance").click();
  await button("Close model appearance").click();
  await expect(card).toHaveAttribute("data-exterior", "interface");
  await expect(card).toHaveAttribute("data-folded", "true");
  await undo();
  await expect(response).toBeVisible();
  await card.press("Enter");
  await expect(page.locator(`[data-region-id="${x}"]`)).toBeVisible();
  expect(errors).toEqual([]);
});
