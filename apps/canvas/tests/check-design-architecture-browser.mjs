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
    space: {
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
  const compare = page.getByRole("dialog", {
    name: "Compare architectures",
    exact: true,
  });
  const open = async () => {
    await button(page, "Open Design Explorer").click();
    await button(explorer, "Compare architectures").click();
    await expect(compare).toBeVisible();
  };
  await open();
  const field = (name) =>
    compare.getByRole(name === "Scenario name" ? "textbox" : "combobox", {
      name,
      exact: true,
    });
  const run = () => button(compare, "Compare designs").click();
  const scores = compare.getByRole("table", { name: "Architecture results" });
  await expect(button(compare, "Compare designs")).toBeDisabled();
  await field("Target port 1").selectOption(a.outputs.force);
  await field("Source 1").selectOption(b.outputs.force);
  await run();
  await expect(
    compare.getByRole("status").filter({ hasText: "No longer driving" }),
  ).toContainText("spring_x");
  await expect(scores).toContainText("3 / 3");
  await button(compare, "Add route").click();
  await expect(scores).toHaveCount(0);
  await field("Target port 2").selectOption(b.outputs.force);
  await field("Source 2").selectOption(a.outputs.force);
  await run();
  await expect(compare.getByRole("alert")).toContainText("cycle");
  await expect(button(compare, "Save and activate")).toHaveCount(0);
  expect(await read()).toEqual(before);
  await button(compare, "Remove route 2").click();
  await field("Component swap").selectOption({ label: "Spring → Parallel" });
  await expect(field("Source 1")).toHaveValue(b.outputs.force);
  await expect(field("Source 2")).toHaveValue(a.inputs.stiffness);
  await expect(field("Source 3")).toHaveValue(a.inputs.displacement);
  await run();
  await expect(scores).toContainText("1 / 3");
  await expect(scores).toContainText("2 / 3");
  const grid = compare.getByRole("slider", { name: "Inspect grid design" });
  await expect(grid).toHaveAttribute("aria-valuetext", /Newly feasible.*2 mm/);
  await button(compare, "Inspect grid cases").click();
  await expect(
    compare.getByRole("heading", { name: /Operating cases · Grid design 2/ }),
  ).toBeVisible();
  await expect(
    compare.getByRole("table", { name: "Softer comparison" }),
  ).toContainText("-5");
  await grid.press("ArrowRight");
  await expect(grid).toHaveAttribute("aria-valuetext", /Passes both.*3 mm/);
  await button(compare, "Next design · Fails both").click();
  await expect(grid).toHaveAttribute("aria-valuetext", /Fails both.*1 mm/);
  await expect(
    compare.getByRole("table", { name: "Softer comparison" }),
  ).toContainText("-10");
  await button(compare, "Use worksheet values").click();
  await expect(
    compare.getByRole("table", { name: "Softer comparison" }),
  ).toContainText("-5");
  expect(await read()).toEqual(before);
  await page.setViewportSize({ width: 390, height: 710 });
  expect(
    await compare.evaluate((el) =>
      [el, ...el.querySelectorAll(".da-columns,.da-compose,.da-readout")].every(
        (e) => e.scrollWidth <= e.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  const save = button(compare, "Save and activate");
  await field("Scenario name").fill("Original");
  await save.click();
  await expect(compare.getByRole("alert")).toContainText(
    "different scenario name",
  );
  expect(await read()).toEqual(before);
  await field("Scenario name").fill("Dual springs");
  await save.click();
  await expect(explorer).toBeHidden();
  await page.setViewportSize({ width: 1366, height: 850 });
  await expect(result).toContainText("40 N");
  const saved = await read();
  expect(saved.contexts).toHaveLength(2);
  expect(saved.active).toBe(saved.contexts[1].id);
  expect(saved.problems).toEqual(before.problems);
  expect(saved.regions).toEqual(before.regions);
  await button(page, "Undo").click();
  await expect(result).toContainText("20 N");
  expect((await read()).contexts).toHaveLength(1);
  await button(page, "Redo").click();
  await expect(result).toContainText("40 N");
  expect((await read()).active).toBe(saved.active);
  await page.reload();
  await expect(result).toContainText("40 N");
  await open();
  await field("Compare with").selectOption("original");
  await run();
  await expect(scores).toContainText("Dual springs");
  await expect(grid).toHaveAttribute(
    "aria-valuetext",
    /No longer feasible.*2 mm/,
  );
  await expect(scores).toContainText("1 / 3");
  await expect(save).toHaveCount(0);
  await compare.press("Escape");
  await expect(explorer).toBeVisible();
  await button(explorer, "Close Design Explorer").click();
  await button(page, "Original").click();
  await expect(result).toContainText("20 N");
  expect(errors).toEqual([]);
});
console.log(
  "Architecture comparisons cover swaps, manual connections, rejected cycles, grid and case results, mobile, activation, Undo, reload and return to Original.",
);
