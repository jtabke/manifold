import { expect } from "@playwright/test";
import { bindLiveWorkspace } from "../src/headless.ts";
import { RegionSession } from "../src/regions/document.ts";
import { archive } from "../src/regions/artifacts.ts";
import { placePowerSystem } from "./architecture-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const s = new RegionSession();
  const workspace = bindLiveWorkspace(s);
  const { original, battery } = placePowerSystem(workspace);
  const problem = workspace.transaction(workspace.read().id, (editor) =>
    editor.saveEngineeringProblem({
      name: "Reduce draw",
      space: {
        objective: { id: battery.outputs.output, mode: "min" },
        objectives: [{ id: original.outputs.power, mode: "max" }],
        variables: [{ id: original.inputs.speed, low: 2, high: 4, steps: 3 }],
        requirements: [],
        cases: [],
      },
      stress: {
        ranges: [{ input: original.inputs.force, low: -1, high: 1 }],
        samples: 3,
        seed: 42,
      },
    }),
  );
  workspace.setSystemGraph(
    problem,
    {
      variables: [],
      relations: [],
      portTypes: [battery.inputs.load, original.outputs.power].map((port) => ({
        port,
        type: "Power",
      })),
    },
    workspace.read().id,
  );
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1366, height: 850 },
  });
  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "power.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(archive(s.native())),
  });
  workspace.dispose();
  s.dispose();
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const result = button(page, "Inspect model output battery_result");
  await expect(result).toBeAttached();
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
  const checkbox = (name) => dialog.getByRole("checkbox", { name });
  await button(page, "Open Design Explorer").click();
  await button(explorer, "Search architectures").click();
  await click("Generate systems");
  const typed = checkbox(/Require matching/);
  const load = checkbox(/battery_load/);
  await expect(typed).toBeChecked();
  await expect(load).toBeChecked();
  await load.uncheck();
  await expect(button(dialog, "Build proposals")).toBeDisabled();
  await load.check();
  // Keep the first worker idle so cancellation cannot race a fast answer.
  await page.route(
    "**/architectureSearch.worker-*.js",
    (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: "self.onmessage = () => {}",
      }),
    { times: 1 },
  );
  const idle = page.waitForResponse(/architectureSearch\.worker-/);
  await click("Build proposals");
  await idle;
  await click("Cancel generation");
  await expect(load).toBeChecked();
  await click("Build proposals");
  await expect(dialog).toContainText("No systems found");
  await expect(button(dialog, "Optimize selected")).toBeDisabled();
  await click("Edit generation");
  await typed.uncheck();
  await dialog.getByText(/Required components/).click();
  await checkbox(/^controller$/i).check();
  await click("Build proposals");
  const first = checkbox(/^System 1 .*controller/i);
  await expect(first).toBeChecked();
  await expect(dialog).toContainText("Swap ·");
  await click("None");
  await expect(button(dialog, "Optimize selected")).toBeDisabled();
  await first.check();
  await expect(dialog).toContainText("1 selected");
  await expect(dialog).toContainText("without type labels");
  await page.setViewportSize({ width: 390, height: 720 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await checkbox("Include saved deviations").check();
  await dialog.getByLabel("Adaptive samples per architecture").fill("12");
  await click("Optimize selected");
  await expect(dialog).toContainText("with deviations");
  await expect(dialog).not.toContainText("Rejected");
  await dialog
    .getByRole("button", { name: /System 1 · .*controller/i })
    .click();
  const inspector = dialog.locator("aside");
  await expect(inspector).toContainText("System 1 ·");
  await inspector.getByText(/Connections ·/).click();
  await expect(inspector).toContainText("battery_load ← controller_result");
  expect(await read()).toEqual(before);
  await dialog.getByLabel("Scenario name").fill("Recovered");
  await click("Save and activate");
  await expect(explorer).toBeHidden();
  await page.setViewportSize({ width: 1366, height: 850 });
  const saved = await read();
  expect(saved.contexts[1].overrides[battery.inputs.load]).toBe(
    "battery_load = controller_result",
  );
  expect(saved.contexts[1].overrides[original.inputs.speed]).toMatch(
    /^main_speed = /,
  );
  expect(saved.contexts[1].overrides[original.outputs.power]).toBeUndefined();
  expect(saved.active).toBe(saved.contexts[1].id);
  expect(saved.problems).toEqual(before.problems);
  expect(saved.contexts[1].label).toBe("Recovered");
  await button(page, "Undo").click();
  expect((await read()).contexts).toHaveLength(1);
  expect(errors).toEqual([]);
});
console.log(
  "System synthesis proposes compatible routes, compares only reviewed systems with saved deviations and saves with Undo.",
);
