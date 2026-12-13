import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, , , power] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
  ].map((text, i) => {
    const id = session.create({ x: 58, y: 70 + i * 78 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const plot = session.addPlot(power, supply);
  session.move(plot, { x: 490, y: 70 });
  session.createModelFromPlot(plot, {
    name: "Heater power",
    at: { x: 340, y: 60 },
  });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1340, height: 850 },
  });
  const state = async () => (await readWorkspace(page)).page;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const chip = (name) => button("Remove " + name + " from request focus");
  const panel = page.locator(".canvas-assistant");
  const input = panel.getByRole("textbox", {
    name: /Ask about(?: or edit)? the canvas/,
  });
  const picker = page.getByRole("combobox", { name: "Search canvas objects" });
  const curve = page.locator('[data-plot-id="' + plot + '"]');
  await expect(button("Ask agent about Heater power")).toBeAttached();
  const before = await state();
  await button("Ask agent about Heater power").click();
  await expect(chip("Heater power")).toBeVisible();
  await button("Review model checks").click();
  const draft = await input.inputValue();
  expect(draft).toMatch(/failed or unresolved checks/);
  await button("Open calculations for Heater power").click();
  await curve.focus();
  await expect(chip("Heater power")).toBeVisible();
  await button("Use selection").click();
  await expect(chip("power vs supply")).toBeVisible();
  await input.press("End");
  await input.press("Space");
  await input.press("@");
  await expect(picker).toBeFocused();
  await picker.fill("supply");
  await picker.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(draft + " ");
  await expect(chip("supply")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "2 objects" })).toBeVisible();
  await expect(panel.getByText(/Heater power · supply = 12 V/)).toBeVisible();
  await button("Add canvas context").click();
  await picker.fill("unmatched12345");
  await expect(page.getByText("No matching canvas objects.")).toBeVisible();
  await picker.press("Escape");
  await expect(input).toBeFocused();
  await chip("supply").click();
  await input.fill("");
  await curve.hover();
  await button("Ask agent about power vs supply").click();
  await expect(button("Explain this plot")).toBeVisible();
  await chip("power vs supply").click();
  await curve.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Ask agent" }).click();
  await expect(chip("power vs supply")).toBeVisible();
  await button("Hide chat").click();
  await button("New dashboard").click();
  const dashboard = page.getByRole("region", { name: "Model dashboard" });
  await dashboard
    .getByRole("button", { name: "Ask agent about Heater power" })
    .click();
  await expect(chip("Heater power")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 720 });
  await button("Add canvas context").click();
  await expect(picker).toBeFocused();
  await expect(
    page.getByRole("listbox", { name: "Canvas objects" }),
  ).toBeInViewport({ ratio: 1 });
  await picker.fill("input");
  await picker.press("ArrowDown");
  await picker.press("Enter");
  await expect(chip("resistance")).toBeVisible();
  expect(await state()).toEqual(before);
  expect(errors).toEqual([]);
});
console.log(
  "Direct model, plot and dashboard questions, draft focus, keyboard search and mobile picker passed.",
);
