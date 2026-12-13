import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const ids = [
    "reach = 40 mm",
    "factor = 2",
    "span = factor * reach",
    "span <= 80 mm",
  ].map((text, index) => {
    const id = session.create({ x: 85, y: 80 + index * 65 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const [reach, factor, span] = ids;
  const plot = session.addPlot(span, reach);
  session.setEquationDisplay(span, { unit: "mm" });
  session.createWorksheetModel(
    {
      id: "model-link",
      name: "Link travel",
      members: [...ids, plot],
      inputs: [factor, reach],
      outputs: [span],
      presentation: {
        folded: true,
        exterior: { kind: "response", source: plot },
      },
    },
    { x: 120, y: 80 },
  );
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1210, height: 900 },
  });
  const card = page.locator('[data-model-id="model-link"]').first();
  const slider = card.getByRole("slider", { name: "Adjust reach" });
  const other = card.getByRole("slider", { name: "Adjust factor" });
  const state = async () => (await readWorkspace(page)).page;
  const before = await state();
  const undo = () => page.getByLabel("Undo", { exact: true }).click();
  const output = card.getByRole("button", {
    name: "Inspect model output span",
  });
  await expect(slider).toHaveAttribute("aria-valuetext", "40 mm");
  await expect(output).toContainText("80 mm");
  expect(Number(await slider.getAttribute("aria-valuemin"))).toBeCloseTo(14);
  expect(Number(await slider.getAttribute("aria-valuemax"))).toBeCloseTo(66);
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "40.5 mm");
  await expect(output).toContainText("81 mm");
  await expect(page.getByLabel("Previous value")).toHaveCount(0);
  await expect(card).toContainText("Failed");
  await undo();
  await expect(output).toContainText("80 mm");
  const drag = async () => {
    const box = await slider.boundingBox();
    const mid = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, mid);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.75, mid, { steps: 6 });
    await expect(slider).toHaveAttribute("aria-valuetext", "53 mm");
    await expect(output).toContainText("106 mm");
    expect(await state()).toEqual(before);
  };
  await drag();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(output).toContainText("80 mm");
  expect(await state()).toEqual(before);
  await drag();
  await page.mouse.up();
  await expect
    .poll(async () => (await state()).regions.find((r) => r.id === reach).text)
    .toContain("53 mm");
  await undo();
  await expect(output).toContainText("80 mm");
  expect(await state()).toEqual(before);
  await other.press("End");
  await expect(other).toHaveAttribute("aria-valuetext", "3.3");
  await expect(output).toContainText("132 mm");
  await undo();
  await expect(output).toContainText("80 mm");
  await card
    .getByRole("button", { name: "Open calculations for Link travel" })
    .click();
  await expect(page.locator(`[data-region-id="${span}"]`)).toBeVisible();
  expect(await state()).toEqual(before);
  expect(errors).toEqual([]);
});
console.log(
  "Model controls preserve authored units and plot bounds, preview, cancel, commit once and open the original calculations.",
);
