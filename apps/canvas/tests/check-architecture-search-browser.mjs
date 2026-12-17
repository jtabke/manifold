import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { archive } from "../src/regions/artifacts.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import {
  insertModel,
  instantiateModel,
  modelReference,
  publishModel,
} from "../src/regions/modelCommands.ts";
import { worksheetComponent } from "../src/regions/worksheetComponents.ts";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const original = insertModel(s, "spring", { x: 80, y: 710 });
  const definition = publishModel(s, "Parallel", {
    rows: [
      { id: "stiffness", text: "k = 8 N/mm", mathVersion: 3 },
      { id: "displacement", text: "x = 4 mm", mathVersion: 3 },
      { id: "force", text: "F = 2 * k * x", mathVersion: 3 },
    ],
    inputs: ["stiffness", "displacement"],
    outputs: ["force"],
  });
  const parallel = instantiateModel(s, modelReference(s.document, definition), {
    x: 520,
    y: 710,
  });
  function place(instance, prefix, x) {
    const { revision } = worksheetComponent(s, instance);
    return s.insertWorksheetComponent({
      instance,
      revision,
      prefix,
      at: { x, y: 80 },
    });
  }
  const a = place(original, "spring", 80),
    b = place(parallel, "parallel", 520);
  const limit = s.create({ x: 80, y: 475 });
  expect(s.write(limit, "spring_F >= 15 N").ok).toBe(true);
  saveEngineeringProblem(s, {
    name: "Spring load",
    stress: {
      ranges: [{ input: a.inputs.stiffness, low: -1, high: 1 }],
      samples: 3,
      seed: 42,
    },
    space: {
      objectives: [{ id: a.inputs.displacement, mode: "min" }],
      objective: { id: a.outputs.force, mode: "max" },
      variables: [
        { id: a.inputs.displacement, low: 0.001, high: 0.003, steps: 3 },
      ],
      requirements: [limit],
      cases: [{ name: "Softer", inputs: { [a.inputs.stiffness]: 5000 } }],
    },
  });
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1366, height: 850 },
  });
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "spring-assembly.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(archive(s.native())),
  });
  s.dispose();
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const result = button(page, "Inspect model output spring_F");
  await expect(result).toContainText("20 N");
  const key = `manifold.artifact-experiment.v1.canvas-${new URL(page.url()).searchParams.get("canvas")}`;
  const read = async () => (await readWorkspace(page, key)).page;
  const before = await read();
  const explorer = page.getByRole("dialog", {
    name: "Design Explorer",
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: "Search architectures",
    exact: true,
  });
  const click = (name) => button(dialog, name).click();
  await button(page, "Open live design").click();
  await button(page, "Explore architectures").click();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: /Spring → Parallel/ }),
  ).toBeChecked();
  await button(dialog, "Close architecture search").click();
  await button(page, "Close live design").click();
  await button(page, "Open Design Explorer").click();
  await button(explorer, "Search architectures").click();
  const swap = dialog.getByRole("checkbox", { name: /Spring → Parallel/ });
  await expect(swap).toBeChecked();
  await click("None");
  await expect(swap).not.toBeChecked();
  await expect(dialog).toContainText("Only the active architecture");
  await click("All");
  const attempts = dialog.getByLabel("Architecture attempts");
  const samples = dialog.getByLabel("Adaptive samples per architecture");
  await attempts.fill("1");
  await samples.fill("16");
  await click("Run search");
  await expect(dialog).toContainText("More combinations remain");
  await click("Edit search");
  await attempts.fill("4");
  await click("Add custom change");
  await dialog.getByLabel("Change name").fill("Loop");
  const set = async (n, target, source) => {
    await dialog.getByLabel("Target port " + n).selectOption(target);
    await dialog.getByLabel("Source " + n).selectOption(source);
  };
  await set(1, a.outputs.force, b.outputs.force);
  await click("Add route");
  await set(2, b.outputs.force, a.outputs.force);
  await click("Include change");
  await click("Run search");
  await expect(dialog).toContainText("Rejected");
  await expect(dialog).toContainText("cycle");
  await click("Edit search");
  await dialog.getByRole("checkbox", { name: "Loop" }).uncheck();
  await dialog
    .getByRole("checkbox", { name: "Include saved deviations" })
    .check();
  await click("Run search");
  await expect(dialog).toContainText("with deviations");
  await expect(dialog).not.toContainText("Rejected");
  const axis = dialog.getByLabel("Vertical axis");
  await axis.selectOption("0");
  await expect(dialog.getByLabel("Horizontal axis")).toHaveValue("1");
  await click("Next frontier design");
  await click("Previous frontier design");
  await dialog.getByRole("button", { name: /2 · Spring → Parallel/ }).click();
  const inspector = dialog.locator("aside");
  await inspector.getByText("Connections · 3", { exact: true }).click();
  await expect(inspector).toContainText("spring_F ← parallel_F");
  await expect(inspector).toContainText("Softer");
  await inspector.getByText("Softer · Pass", { exact: true }).click();
  await expect(inspector).toContainText("spring_F >= 15 N");
  await expect(inspector).toContainText("3 mm");
  await expect(inspector).toContainText("On the combined frontier");
  expect(await read()).toEqual(before);
  await page.setViewportSize({ width: 390, height: 720 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  const name = dialog.getByLabel("Scenario name");
  await name.fill("Original");
  await click("Save and activate");
  await expect(dialog.getByRole("alert")).toContainText(
    "different scenario name",
  );
  expect(await read()).toEqual(before);
  await name.fill("Optimal springs");
  await click("Save and activate");
  await expect(explorer).toBeHidden();
  await page.setViewportSize({ width: 1366, height: 850 });
  await expect(result).toContainText("60 N");
  const saved = await read();
  expect(saved.active).toBe(saved.contexts[1].id);
  expect(saved.problems).toEqual(before.problems);
  expect(saved.contexts[1].label).toBe("Optimal springs");
  await button(page, "Undo").click();
  await expect(result).toContainText("20 N");
  expect((await read()).contexts).toHaveLength(1);
  expect(errors).toEqual([]);
});
console.log(
  "Architecture search discovers and combines moves, rejects cycles, compares robust frontier designs and saves exact inputs and routes with Undo.",
);
