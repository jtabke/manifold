import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const [x, y, check, t, u, v, w] = [
    "x = 3 m",
    "y = 2*x",
    "y <= 5 m",
    "t = 4 m",
    "u = 3*t",
    "v = 5*t",
    "w = 7*t",
  ].map((text, i) => {
    const id = s.create({ x: 130, y: 80 + i * 65 });
    expect(s.write(id, text).ok).toBe(true);
    return id;
  });
  s.createWorksheetModel(
    {
      id: "model-span",
      name: "Span",
      members: [x, y, check],
      inputs: [x],
      outputs: [y],
    },
    { x: 450, y: 90 },
  );
  s.setEquationDisplay(v, { mode: "value" });
  s.setEquationDisplay(w, { width: 310 });
  const plot = s.addPlot(u, t);
  const storage = legacyWorkspace(s.state, []);
  s.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 850 },
  });
  const card = page.locator('[data-model-id="model-span"]').first();
  const region = (id) => page.locator('[data-region-id="' + id + '"]').first();
  const curve = page.locator('[data-plot-id="' + plot + '"]').first();
  const state = async () => (await readWorkspace(page)).page;
  const before = await state();
  const changeZoom = async (direction, level) => {
    for (
      let i = 0;
      i < 25 && (await card.getAttribute("data-detail")) !== level;
      i++
    )
      await page
        .getByRole("button", { name: "Zoom " + direction, exact: true })
        .click();
    await expect(card).toHaveAttribute("data-detail", level);
  };
  await changeZoom("out", "compact");
  await expect(card).toHaveAttribute("data-distant", "true");
  await expect(card).toContainText("1 check needs attention");
  await expect(card).toContainText("6 m");
  await expect(region(u)).toHaveAttribute("data-zoom-summary", "true");
  await expect(region(u)).toContainText("12 m");
  await expect(region(v)).toHaveAttribute("data-equation-display", "value");
  await expect(region(w)).toHaveAttribute("data-equation-display", "full");
  await expect(region(t)).not.toHaveAttribute("data-zoom-summary", "true");
  await expect(curve).toHaveAttribute("data-zoom-summary", "true");
  await expect(curve.locator("header")).toContainText("12 m");
  await region(u).click({ position: { x: 2, y: 2 } });
  await expect(region(u)).toHaveAttribute("data-equation-display", "full");
  await expect(
    region(u).getByRole("button", { name: "Edit u", exact: true }),
  ).toBeVisible();
  await changeZoom("in", "detail");
  await expect(region(u)).toHaveAttribute("data-equation-display", "full");
  await expect(card.getByLabel("Model calculation preview")).toContainText("y");
  expect(await state()).toEqual(before);
  expect(errors).toEqual([]);
});
console.log(
  "Semantic zoom preserves checks, equation display choices and worksheet content.",
);
