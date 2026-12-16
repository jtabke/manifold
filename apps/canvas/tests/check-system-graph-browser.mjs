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
      { id: "preload", text: "preload = 2 mm", mathVersion: 3 },
      { id: "force", text: "F = k * (x + preload)", mathVersion: 3 },
    ],
    inputs: ["stiffness", "displacement", "preload"],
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
    name: "System graph",
    exact: true,
  });
  const open = async () => {
    await button(page, "Open Design Explorer").click();
    await button(explorer, "System graph").click();
    await expect(dialog).toBeVisible();
  };
  const add = async (kind, id) => {
    await dialog.getByLabel("Relationship").selectOption(kind);
    await dialog.getByLabel("Related model").selectOption(id);
    await button(dialog, "Add rule").click();
  };
  const click = (name) => button(dialog, name).click();
  await open();
  await click("Inspect Spring");
  await add("requires", b.id);
  await expect(dialog.getByRole("status")).toContainText("requires Parallel");
  await click("Remove rule 1");
  await add("alternative", b.id);
  await dialog.getByLabel("Port type spring_F").fill("Axial load");
  await click("Worksheet");
  await expect(dialog.getByLabel("Trace worksheet row")).toBeVisible();
  await click("Models");
  await expect(dialog.getByLabel("Port type spring_F")).toHaveValue(
    "Axial load",
  );
  await click("Inspect Parallel");
  await add("excludes", a.id);
  await dialog.getByLabel("Port type parallel_F").fill("Axial load");
  await dialog.getByLabel("Optimize parallel_preload").check();
  await dialog.getByLabel("parallel_preload minimum").fill("1");
  await dialog.getByLabel("parallel_preload maximum").fill("0");
  await expect(dialog.getByRole("alert")).toContainText("bounds");
  await expect(button(dialog, "Save system")).toBeDisabled();
  await dialog.getByLabel("parallel_preload maximum").fill("4");
  await expect(dialog.getByRole("alert")).toBeHidden();
  expect(await read()).toEqual(before);
  await page.setViewportSize({ width: 390, height: 720 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await click("Save system");
  await expect(explorer).toBeHidden();
  await page.setViewportSize({ width: 1366, height: 850 });
  const saved = await read();
  expect(saved.problems[0].system.variables).toEqual([
    { model: b.id, input: b.inputs.preload, low: 0.001, high: 0.004 },
  ]);
  expect(saved.problems[0].system.portTypes).toHaveLength(2);
  expect(saved.problems[0].system.relations).toHaveLength(2);
  expect(saved.regions).toEqual(before.regions);
  await button(page, "Undo").click();
  expect((await read()).problems).toEqual(before.problems);
  await button(page, "Redo").click();
  expect((await read()).problems).toEqual(saved.problems);
  await page.reload();
  await open();
  await click("Inspect Parallel");
  await expect(dialog.getByLabel("parallel_preload maximum")).toHaveValue("4");
  await expect(dialog.getByLabel("Port type parallel_F")).toHaveValue(
    "Axial load",
  );
  await click("Clear all");
  await expect(
    dialog.getByLabel("Optimize parallel_preload"),
  ).not.toBeChecked();
  await click("Close system graph");
  expect((await read()).problems).toEqual(saved.problems);
  await button(explorer, "Search architectures").click();
  const search = page.getByRole("dialog", {
    name: "Search architectures",
    exact: true,
  });
  await button(search, "Run search").click();
  await expect(search.locator("aside")).toContainText("parallel_preload");
  await expect(search.locator("aside")).toContainText("4 mm");
  expect(errors).toEqual([]);
});
console.log(
  "System graph dependencies, substitutions, typed ports, authored-unit conditional ranges, invalid drafts, Undo, reload, search and compact layout passed.",
);
