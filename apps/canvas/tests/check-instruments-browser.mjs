import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { heater } from "./visualization-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const { session, id, current } = heater();
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1240, height: 840 },
  });
  const plot = page.locator('[data-plot-id="' + id + '"]');
  const editor = page.getByRole("dialog", { name: "Investigation" });
  const button = (name) => editor.getByRole("button", { name, exact: true });
  const open = async () => {
    await plot.hover();
    await plot
      .getByRole("button", { name: "Investigate", exact: true })
      .click();
    await button("Components").click();
  };
  const display = editor.locator(".ins-display");
  const read = async () => (await readWorkspace(page)).page.plots[0].study;
  await open();
  await expect(display).toContainText("18 W");
  const slider = editor.getByRole("slider", { name: "Preview supply" });
  await slider.press("End");
  await expect(slider).toHaveAttribute("aria-valuetext", "20 V");
  await expect(display).toContainText("50 W");
  await expect(display).toContainText("Fail");
  await button("Reset inputs").click();
  await expect(display).toContainText("18 W");
  await editor
    .getByRole("combobox", { name: "Value", exact: true })
    .selectOption(current);
  await button("Add instrument").click();
  await expect(display).toContainText("1.5 A");
  await button("Add slider").click();
  const second = editor.getByRole("slider", { name: "Preview resistance" });
  await second.press("End");
  await expect(display).not.toContainText("1.5 A");
  await button("Reset inputs").click();
  await slider.press("End");
  await button("Edit layers").click();
  const json = editor.getByLabel("Instrument JSON");
  const spec = JSON.parse(await json.inputValue());
  await json.fill(
    JSON.stringify({ ...spec, marks: [{ kind: "foreignObject", x: 1, y: 1 }] }),
  );
  await button("Apply layers").click();
  await expect(editor.getByRole("alert")).toContainText("Layer 1");
  await expect(button("Save investigation")).toBeDisabled();
  await expect(button("Design map")).toBeDisabled();
  const extra = { kind: "text", x: 60, y: 136, label: "<b>literal label</b>" };
  await json.fill(JSON.stringify({ ...spec, marks: [...spec.marks, extra] }));
  await button("Apply layers").click();
  await expect(display).toContainText(extra.label);
  await expect(display.locator("b")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 750 });
  await expect(button("Save investigation")).toBeInViewport();
  expect(
    await editor
      .locator(".iv-scroll")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1240, height: 840 });
  expect(await read()).toBeUndefined();
  await button("Save investigation").click();
  await expect
    .poll(async () => (await read())?.surface?.point)
    .toEqual([20, 8]);
  expect((await read()).instruments.marks.at(-1)).toEqual(extra);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(read).toBeUndefined();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect
    .poll(async () => (await read())?.surface?.point)
    .toEqual([20, 8]);
  await page.reload();
  await open();
  await expect(display).toContainText("50 W");
  await expect(display).toContainText("2.5 A");
  await expect(display).toContainText(extra.label);
  expect(errors).toEqual([]);
});
console.log(
  "Component templates, linked sliders, custom editing, invalid layers, mobile, Undo/Redo and reload pass.",
);
