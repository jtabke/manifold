import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { heater } from "./visualization-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const { session, id, power, current } = heater();
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1240, height: 840 },
  });
  const plot = page.locator('[data-plot-id="' + id + '"]');
  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("dialog", { name: "Plot settings" });
  const pick = (name) =>
    editor
      .getByRole("group", { name: "Visualization" })
      .getByRole("button", { name, exact: true })
      .click();
  const read = async () => (await readWorkspace(page)).page.plots[0];
  const expand = async () => {
    await plot.hover();
    await button("Expand plot").click();
  };
  await expand();
  const before = await read();
  await expect(editor.locator("[data-linked-fill]")).toBeVisible();
  await pick("Designs");
  const watts = editor.locator('[data-design-output="' + power + '"]');
  await expect(watts.locator(".sb-reading")).toHaveText([
    "18 WPass",
    "10.125 WPass",
    "32 WFail",
  ]);
  await expect(
    editor.locator('[data-design-output="' + current + '"] .sb-reading'),
  ).toHaveText(["1.5 A", "1.125 A", "2 A"]);
  await expect(watts.locator("[aria-current=true]")).toHaveCount(1);
  await button("Apply to plot").click();
  await expect
    .poll(read)
    .toEqual({ ...before, view: { ...before.view, designs: true } });
  await expect(plot.locator("[data-design-output]")).toHaveCount(2);
  await button("Undo").click();
  await expect.poll(read).toEqual(before);
  await button("Redo").click();
  await expect(plot.locator("[data-design-output]")).toHaveCount(2);
  await expect.poll(async () => (await read()).view?.designs).toBe(true);
  await page.reload();
  await plot.getByRole("tab", { name: "Data" }).click();
  const table = plot.getByRole("table", { name: "Design values" });
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(table.getByRole("row").last()).toHaveText("Boost32 WFail2 A");
  await plot.getByRole("tab", { name: "Response" }).click();
  await expand();
  await pick("Area");
  await button("Apply to plot").click();
  await expect.poll(read).toEqual(before);
  expect(errors).toEqual([]);
});
console.log(
  "Worksheet comparison, measurements, mixed units, checks, Undo and view restoration pass.",
);
