import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { archive } from "../src/regions/artifacts.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const [force, speed, , , supply, check] = [
    "load = 5 N",
    "speed = 2000 mm/s",
    "power = load * speed",
    "threshold = 12 W",
    "supply = min(power,threshold)",
    "power <= threshold",
    "unused = 1 W",
  ].map((text, i) => {
    const id = s.create({ x: 60, y: 70 + i * 80 });
    expect(s.write(id, text).ok).toBe(true);
    return id;
  });
  saveEngineeringProblem(s, {
    name: "Machine",
    space: {
      objective: { id: supply, mode: "max" },
      variables: [{ id: force, low: 3, high: 8, steps: 4 }],
      requirements: [check],
      cases: [{ name: "Slow", inputs: { [speed]: 1 } }],
    },
  });
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1280, height: 760 },
  });
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "machine.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(archive(s.native())),
  });
  s.dispose();
  await expect(
    page.getByText("supply", { exact: true }).first(),
  ).toBeAttached();
  const key = `manifold.artifact-experiment.v1.canvas-${new URL(page.url()).searchParams.get("canvas")}`;
  const read = async () => (await readWorkspace(page, key)).page;
  const before = await read();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Open Design Explorer");
  await click("System graph");
  const dialog = page.getByRole("dialog", {
    name: "System graph",
    exact: true,
  });
  const panel = dialog.locator("aside");
  const trace = dialog.getByLabel("Trace worksheet row");
  await expect(trace).toHaveValue(supply);
  await expect(dialog).not.toContainText("unused");
  await expect(panel).toContainText("Limited by power");
  await dialog
    .getByRole("group", { name: "Direct worksheet connections" })
    .getByRole("button", { name: /^power / })
    .click();
  await expect(dialog).toContainText("power = load * speed");
  await click("Back along path");
  await expect(trace).toHaveValue(supply);
  await trace.selectOption(check);
  await expect(dialog).toContainText("power <= threshold");
  await dialog.getByRole("button", { name: /Drivers ·/ }).click();
  await dialog.getByRole("button", { name: /load variable/ }).click();
  await expect(trace).toHaveValue(force);
  const input = panel.getByRole("spinbutton");
  await expect(input).toHaveValue("5");
  await expect(panel).toContainText("Study range · 3 to 8 N");
  await input.fill("10");
  await click("Preview");
  const path = dialog.getByRole("group", {
    name: "Direct worksheet connections",
  });
  await expect(path).toContainText("5 N → 10 N");
  await expect(path).toContainText("10 W → 20 W");
  await expect(panel).toContainText("Outside study bounds");
  await expect(panel).toContainText("Limited by power → threshold");
  await panel
    .getByText(/Nominal/)
    .first()
    .click();
  await expect(panel).toContainText("Margin · Pass → Fail");
  await panel.getByLabel("Preview an input").selectOption(speed);
  await expect(input).toHaveValue("2000");
  await expect(dialog).not.toContainText("Nominal preview");
  await input.fill("3000");
  await click("Preview");
  await expect(panel).toContainText("Slow · Case overrides input");
  await expect(panel).not.toContainText("Outside study bounds");
  await click("Reset preview");
  await expect(input).toHaveValue("2000");
  await expect(dialog).not.toContainText("Nominal preview");
  await input.fill("");
  await click("Preview");
  await expect(panel).not.toContainText("Current → Preview");
  await page.setViewportSize({ width: 390, height: 720 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await click("Close system graph");
  expect(await read()).toEqual(before);
  expect(errors).toEqual([]);
});
console.log(
  "Ungrouped worksheet traces, controlling inputs, case-aware previews and read-only behavior passed.",
);
