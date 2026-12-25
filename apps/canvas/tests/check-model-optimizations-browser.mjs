import { launchBrowser } from "../../../scripts/browser.mjs";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import * as f from "@manifold/foundation";
import { RegionSession } from "../src/regions/document.ts";
import { archive } from "../src/regions/artifacts.ts";
import {
  publishModel,
  instantiateModel,
  modelReference,
  reviewModelCsv,
  applyModelConnection,
  reviewInstanceUpdate,
  applyInstanceUpdate,
} from "../src/regions/modelCommands.ts";
import { createModelOptimization } from "../src/regions/modelOptimizationCommands.ts";
import { readWorkspace as readStoredWorkspace } from "./browser-workspace.mjs";
import { workspaceStorage } from "../src/regions/workspaceStorage.ts";
const readWorkspace = (page) =>
  readStoredWorkspace(
    page,
    workspaceStorage(
      "manifold.artifact-experiment.v1",
      new URL(page.url()).search,
    ),
  );
const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const s = new RegionSession(),
  def = publishModel(s, "Quadratic", {
    rows: [
      { id: "x", text: "x = 1", mathVersion: 3 },
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `q${i}`,
        text: i === 0 ? "q0 = (x - 2)^2" : `q${i} = q${i - 1} * 1 + 0`,
        mathVersion: 3,
      })),
      { id: "y", text: "y = q11", mathVersion: 3 },
    ],
    inputs: ["x"],
    outputs: ["y"],
  }),
  instance = instantiateModel(s, modelReference(s.document, def), {
    x: 0,
    y: 0,
  });
const data = s.importData("x.csv", "x\n1\n", { x: 0, y: 700 });
applyModelConnection(s, reviewModelCsv(s, instance, "x", data, 0, 0, "1"));
const native = archive(s.native());
s.dispose();
const browser = await launchBrowser(chromium);
const open = (page, text = native) =>
  page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "optimization.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
try {
  const context = await browser.newContext({
      viewport: { width: 1800, height: 1200 },
    }),
    page = await context.newPage(),
    errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url().includes("/api/optimizer/")) requests.push(r.url());
  });
  await page.goto(base);
  await open(page);
  const model = page.getByLabel("Quadratic model", { exact: true });
  await expect(model).toBeVisible();
  assert.equal(requests.length, 0, "Open must not probe or run numerical work");
  await model
    .getByRole("button", { name: "Optimize model", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const editor = page.getByRole("dialog", {
    name: "Optimize model",
    exact: true,
  });
  await expect(editor).toBeVisible();
  await expect(
    editor.getByLabel("Optimization goal", { exact: true }),
  ).toBeFocused();
  await editor
    .getByLabel("Optimization goal", { exact: true })
    .selectOption("minimize");
  await editor.getByLabel("Lower bound", { exact: true }).fill("-3");
  await editor.getByLabel("Upper bound", { exact: true }).fill("5");
  await open(page);
  await expect(editor.getByRole("alert")).toContainText("Save or cancel");
  await editor
    .getByRole("button", { name: "Create optimization", exact: true })
    .click();
  await expect(editor).toHaveCount(0);
  const card = page.getByLabel("Model optimization", { exact: true }).first();
  await expect(card).toBeVisible();
  assert.equal(requests.length, 0, "Creation/render must not execute");
  await card.getByText("Settings and actions", { exact: true }).click();
  const numerical = await context.request.get(
    base + "/api/optimizer/capability",
  );
  if (numerical.status() === 503) {
    assert.notEqual(
      process.env.MANIFOLD_REQUIRE_OPTIMIZER,
      "1",
      "Pinned numerical checks require a live optimizer",
    );
    await card
      .getByRole("button", { name: "Run optimization", exact: true })
      .click();
    await expect(card.getByRole("alert")).toBeVisible();
    console.log(
      "SKIP numerical browser Run/Apply: supported environment unavailable; offline authoring, modal keyboard/buffer and clear missing-runtime UI passed.",
    );
  } else {
    assert.equal(numerical.status(), 200);
    const backend = (await numerical.json()).backend;
    assert.equal(backend.scipy, "1.15.3");
    const before = f.current((await readWorkspace(page)).document, instance);
    await card
      .getByRole("button", { name: "Run optimization", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      card.getByLabel("Optimization termination", { exact: true }),
    ).toContainText("Converged and independently checked");
    await expect(
      card.getByLabel("Optimization candidate", { exact: true }),
    ).toContainText("x = 2 1; y = 0 1");
    assert.deepEqual(
      f.current((await readWorkspace(page)).document, instance),
      before,
      "Run preserves source binding",
    );
    await expect(card.getByRole("note")).toContainText(
      "Undo restores that exact connection",
    );
    const apply = card.getByRole("button", {
      name: "Apply change",
      exact: true,
    });
    await expect(apply).toBeEnabled();
    // An invalid pending model buffer must refuse Apply, not be silently discarded.
    const field = model.getByRole("spinbutton", {
      name: "Quadratic x",
      exact: true,
    });
    await field.fill("");
    await apply.click();
    assert.equal(
      f.current((await readWorkspace(page)).document, instance).body.inputs.x
        .kind,
      "reference",
    );
    await field.press("Escape");
    await apply.focus();
    await page.keyboard.press("Enter");
    await expect(
      card.getByLabel("Optimization status", { exact: true }),
    ).toContainText("Result from before this change");
    const applied = f.current((await readWorkspace(page)).document, instance);
    assert.equal(applied.body.inputs.x.kind, "value");
    assert(Math.abs(applied.body.inputs.x.value - 2) < 1e-7);
    await expect(
      card.getByRole("button", { name: "Apply change", exact: true }),
    ).toBeDisabled();
    await card
      .getByRole("button", { name: "Undo this change", exact: true })
      .click();
    assert.deepEqual(
      f.current((await readWorkspace(page)).document, instance),
      before,
    );
    await expect(apply).toBeEnabled();
    await card
      .getByRole("button", { name: "Compute response plot", exact: true })
      .click();
    const table = card.getByRole("table", {
      name: "Analysis result table",
      exact: true,
    });
    await expect(table).toBeVisible();
    await expect(
      card.getByRole("img", { name: "y versus x", exact: true }),
    ).toBeVisible();
    await expect(table.locator("tbody tr")).toHaveCount(25);
    await expect(card).toContainText("1–25 of 41");
    await card
      .getByRole("button", { name: "Check endpoint outputs", exact: true })
      .click();
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await card
      .getByRole("button", { name: "Compute response plot", exact: true })
      .click();
    await expect(table.locator("tbody tr")).toHaveCount(25);
    await expect(card).toContainText("1–25 of 41");
    const jobsBeforeInspect = requests.length;
    await card
      .getByRole("button", { name: "Inspect point 2", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      card.getByLabel("Selected analysis point", { exact: true }),
    ).toContainText("x = -2.8");
    assert.equal(
      requests.length,
      jobsBeforeInspect,
      "Point inspection does not execute",
    );
    // Finishing a valid but changed buffer authors the change, then exact-document guard refuses stale Apply.
    await field.fill("3");
    await apply.click();
    await expect(card.getByRole("alert")).toContainText(
      "exact reviewed baseline",
    );
    assert.equal(
      f.current((await readWorkspace(page)).document, instance).body.inputs.x
        .value,
      3,
    );
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(apply).toBeEnabled();
    await card
      .getByRole("button", { name: "Keep result", exact: true })
      .click();
    const cards = page.getByLabel("Model optimization", { exact: true });
    await expect(cards).toHaveCount(2);
    await cards
      .filter({ hasText: "Kept optimization" })
      .getByText("Settings and actions", { exact: true })
      .click();
    await expect(
      cards
        .filter({ hasText: "Kept optimization" })
        .getByRole("button", { name: "Apply change", exact: true }),
    ).toBeDisabled();
    const saved = await readWorkspace(page),
      requestsBefore = requests.length;
    await page.reload();
    await expect(
      page.getByLabel("Optimization termination", { exact: true }).first(),
    ).toContainText("Converged");
    assert.equal(
      requests.length,
      requestsBefore,
      "Reload must not launch optimizer jobs",
    );
  }
  // Saved optimization settings survive a definition update removing both selected ports.
  const changed = new RegionSession();
  const changedDef = publishModel(changed, "Changed ports", {
    rows: [
      { id: "x", text: "x = 1 m", mathVersion: 3 },
      { id: "y", text: "y = x * 2", mathVersion: 3 },
    ],
    inputs: ["x"],
    outputs: ["y"],
  });
  const changedInstance = instantiateModel(
    changed,
    modelReference(changed.document, changedDef),
    { x: 0, y: 0 },
  );
  createModelOptimization(
    changed,
    changedInstance,
    {
      input: "x",
      output: "y",
      mode: "target",
      low: 1,
      high: 2,
      target: 4,
      xTolerance: 1e-8,
      residualTolerance: 1e-8,
      displayUnits: { input: "cm", output: "cm" },
    },
    { x: 0, y: 500 },
  );
  publishModel(
    changed,
    "Changed ports",
    {
      rows: [
        { id: "time", text: "time = 1 s", mathVersion: 3 },
        { id: "result", text: "result = time * 2", mathVersion: 3 },
      ],
      inputs: ["time"],
      outputs: ["result"],
    },
    changedDef,
  );
  applyInstanceUpdate(changed, reviewInstanceUpdate(changed, changedInstance));
  await page.setViewportSize({ width: 1366, height: 1000 });
  await open(page, archive(changed.native()));
  changed.dispose();
  await expect(
    page.getByLabel("Changed ports model", { exact: true }),
  ).toBeVisible();
  const changedCard = page.getByLabel("Model optimization", { exact: true });
  await changedCard.getByText("Settings and actions", { exact: true }).click();
  await changedCard
    .getByRole("button", { name: "Edit settings / Adjust range", exact: true })
    .click();
  const changedEditor = page.getByRole("dialog", {
    name: "Edit optimization",
    exact: true,
  });
  await expect(changedEditor).toBeVisible();
  await expect(changedEditor.getByRole("alert")).toContainText(
    "Model ports or units changed",
  );
  await expect(
    changedEditor.getByLabel("Optimization input", { exact: true }),
  ).toHaveValue("time");
  await expect(
    changedEditor.getByLabel("Optimization output", { exact: true }),
  ).toHaveValue("result");
  await expect(
    changedEditor.getByLabel("Lower bound", { exact: true }),
  ).toHaveValue("0");
  await expect(
    changedEditor.getByLabel("Upper bound", { exact: true }),
  ).toHaveValue("10");
  await expect(
    changedEditor.getByLabel("Target output", { exact: true }),
  ).toHaveValue("0");
  await expect(changedEditor.getByRole("checkbox")).not.toBeChecked();
  await changedEditor.getByRole("checkbox").check();
  await changedEditor
    .getByRole("button", { name: "Save optimization settings", exact: true })
    .click();
  await expect(changedEditor).toHaveCount(0);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
