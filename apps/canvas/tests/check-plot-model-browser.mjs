import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, resistance, current, power, check, other] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
    "backup = supply / 2",
  ].map((text, i) => {
    const id = session.create({ x: 58, y: 70 + i * 78 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const plot = session.addPlot(power, supply);
  session.move(plot, { x: 490, y: 70 });
  session.setPlotMathFolded(plot, true);
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1240, height: 890 },
  });
  const state = async () => (await readWorkspace(page)).page;
  const curve = page.locator('[data-plot-id="' + plot + '"]');
  const row = (id) => page.locator('[data-region-id="' + id + '"]');
  const button = (name) => page.getByRole("button", { name, exact: true });
  const review = page.getByRole("dialog", { name: "Create model from plot" });
  const create = review.getByRole("button", {
    name: "Create model",
    exact: true,
  });
  const open = async () => {
    await curve.click({ button: "right" });
    await page
      .getByRole("menuitem", { name: "Create model from plot", exact: true })
      .click();
    await expect(review).toBeVisible();
  };
  await expect(curve).toBeVisible();
  const before = await state();
  await open();
  await expect(review.getByLabel("Input supply")).toBeDisabled();
  await expect(review.getByLabel("Output power")).toBeDisabled();
  await expect(review).toContainText("12 V");
  await expect(review).toContainText("8 ohm");
  await expect(review).toContainText("Shared");
  await review.getByLabel("Model name").fill(" ");
  await expect(create).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  expect(await state()).toEqual(before);
  await curve.focus();
  await button("Create model").click();
  await expect(review).toBeVisible();
  await review.getByLabel("Model name").fill("Heater power");
  await review.getByLabel("Input resistance").uncheck();
  await review.getByText(/More outputs/).click();
  await review.getByLabel("Output current").check();
  await review.getByText(/2 equations and 1 check/).click();
  await expect(review).toContainText("power = supply * current");
  await page.setViewportSize({ width: 390, height: 780 });
  expect(
    await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.setViewportSize({ width: 1240, height: 890 });
  await create.click();
  const card = page.getByLabel("Model Heater power", { exact: true });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("data-folded", "true");
  await expect(card).toHaveAttribute("data-exterior", "response");
  await expect(card).toContainText("18 W");
  await expect(curve).toBeHidden();
  await expect(row(supply)).toBeVisible();
  await expect(row(other)).toBeVisible();
  await expect(row(resistance)).toBeHidden();
  const model = (await state()).models[0];
  expect(model.members).toEqual([resistance, current, power, check, plot]);
  expect(model.inputs).toEqual([supply]);
  expect(model.outputs).toEqual([power, current]);
  expect(model.presentation.exterior.source).toEqual(plot);
  await expect(card.getByRole("slider")).toHaveCount(1);
  await card.getByRole("slider", { name: "Adjust supply" }).press("End");
  await expect(card).toContainText("Failed");
  await expect(row(other)).toContainText("9.9");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(card).toContainText("18 W");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(curve).toBeVisible();
  expect(await state()).toEqual(before);
  await button("Redo").click();
  await expect(card).toBeVisible();
  // Redo renders synchronously. Wait for the browser's storage transaction
  // and verify the original model identity before reloading the document.
  expect((await state()).models).toEqual([model]);
  await page.reload();
  await expect(card).toBeVisible();
  await button("New dashboard").click();
  const board = page.getByRole("region", { name: "Model dashboard" });
  await board.getByRole("slider", { name: "Adjust supply" }).press("End");
  await expect(board).toContainText("Failed");
  await board.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(board).toContainText("18 W");
  await page.getByRole("tab", { name: "Overview", exact: true }).click();
  await button("Open calculations for Heater power").click();
  await expect(row(power)).toBeVisible();
  await expect(curve).toBeVisible();
  await expect(button("Show math")).toBeVisible();
  await button("Edit power").first().dblclick();
  const editor = page.getByLabel("Write an engineering region");
  await expect(editor).toHaveValue("power = supply * current");
  await editor.fill("power = supply * current * 2");
  await editor.press("Control+Enter");
  await button("Back through models").click();
  await expect(card).toContainText("36 W");
  await expect(card).toContainText("Failed");
  expect(errors).toEqual([]);
});
console.log(
  "Live plot review, shared inputs, responsive layout, folded source edits, checks, Undo and reload passed.",
);
