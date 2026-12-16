import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { editWorkspace } from "manifold-canvas/agent";
import { bindLiveWorkspace } from "../src/headless.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { RegionSession } from "../src/regions/document.ts";
import { runJson } from "./agent-test-cli.mjs";

const session = new RegionSession();
const workspace = bindLiveWorkspace(session);
const assistant = createCanvasAssistant(session);
const dir = await mkdtemp(join(tmpdir(), "manifold-architecture-"));
const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const call = (name, args = {}) => assistant.tool("architecture", name, args);
assistant.begin("architecture");
try {
  const caps = call("capabilities");
  assert.ok(caps.commands.includes("architecture"));
  assert.match(caps.canvas.architecture, /saveArchitecture/);
  const schema = caps.editSchema.properties.edits.items.oneOf.find(
    (s) => s.properties.operation.const === "saveArchitecture",
  );
  assert.deepEqual(schema.required, ["operation", "problem", "name", "routes"]);
  assert.deepEqual(
    schema.properties.routes,
    caps.discovery.architectureQuerySchema.properties.routes,
  );

  const ids = workspace.transaction(workspace.read().id, (editor) =>
    [1, 2].map((n) =>
      editor.createReusableModel(
        "Load " + n,
        {
          rows: [
            { id: "force", text: "load = 5 N" },
            { id: "speed", text: "speed = 2 m/s" },
            { id: "power", text: "power = " + n + " * load * speed" },
          ],
          inputs: ["force", "speed"],
          outputs: ["power"],
        },
        { x: n * 530, y: 30 },
      ),
    ),
  );
  const { items } = workspace.worksheetComponents();
  const [original, backup] = workspace.transaction(
    workspace.read().id,
    (editor) =>
      ids.map((instance, i) =>
        editor.insertWorksheetComponent({
          instance,
          revision: items.find((m) => m.instance === instance).revision,
          prefix: i ? "spare" : "main",
        }),
      ),
  );
  const problem = workspace.transaction(workspace.read().id, (editor) => {
    const check = editor.createEquation("main_power >= 10 W");
    return editor.saveEngineeringProblem({
      name: "Demand",
      space: {
        variables: [{ id: original.inputs.force, low: 4, high: 6, steps: 3 }],
        objective: { id: original.outputs.power, mode: "max" },
        requirements: [check],
        cases: [{ name: "Half speed", inputs: { [original.inputs.speed]: 1 } }],
      },
    });
  });

  const before = workspace.read();
  const read = (args = {}, opts = {}) =>
    call("inspect_canvas", { architecture: { problem, ...args }, ...opts })
      .architecture;
  const { options } = workspace.architecture({ problem });
  assert.ok(Object.isFrozen(options));
  const first = read({}, { limit: 1 });
  assert.equal(first.options.ports.items.length, 1);
  assert.ok(first.options.ports.pagination.hasMore);
  assert.deepEqual(
    read({}, { offset: 1, limit: 1 }).options.ports.items[0],
    options.ports[1],
  );
  assert.equal(options.active, "original");
  const swap = read().options.swaps.items.find(
    (s) => s.from === original.id && s.to === backup.id,
  );
  const { routes } = swap;
  assert.equal(routes.length, 3);
  assert.ok(
    routes.some(
      (r) =>
        r.target === original.outputs.power &&
        r.source === backup.outputs.power,
    ),
  );
  const { comparison } = read({ routes });
  assert.deepEqual(
    comparison,
    workspace.architecture({ problem, routes }).comparison,
  );
  assert.deepEqual(
    comparison.before.baseline.cases.map((c) => c.value),
    [10, 5],
  );
  assert.deepEqual(
    comparison.after.baseline.cases.map((c) => c.value),
    [20, 10],
  );
  assert.equal(comparison.before.grid.passed, 0);
  assert.equal(comparison.after.grid.passed, 2);
  assert.equal(comparison.changes.states, ".++");
  assert.deepEqual(comparison.changes.axes[0].values, [4, 5, 6]);
  assert.equal(comparison.changes.gained, 2);
  assert.equal(workspace.read(), before);

  const save = {
    operation: "saveArchitecture",
    problem,
    routes,
    name: "Paired load",
    as: "twin",
  };
  const batch = (...edits) => ({
    expectedDocumentId: workspace.read().id,
    edits,
  });
  const review = (...edits) =>
    call("prepare_edit", {
      explanation: "Compare both loads across the same speed cases.",
      batch: batch(...edits),
    });
  for (const invalid of [
    { scenario: "original", routes },
    { scenario: "bogus" },
    { unexpected: true },
    { routes: null },
    { routes: [] },
    { routes: [{ ...routes[0], extra: 1 }] },
  ]) {
    assert.throws(() => read(invalid));
    assert.throws(() => workspace.architecture({ problem, ...invalid }));
  }
  for (const invalid of [
    { routes: [] },
    { routes: [{ ...routes[0], extra: 1 }] },
    { routes: [routes[0], routes[0]] },
    {
      routes: [{ target: original.inputs.force, source: backup.inputs.force }],
    },
    {
      routes: [{ target: original.outputs.power, source: backup.inputs.force }],
    },
    {
      routes: [
        routes[0],
        { source: routes[0].target, target: routes[0].source },
      ],
    },
    { name: "" },
    { problem: "missing" },
    { routes: [{ ...routes[0], target: "$future" }] },
  ]) {
    const edits = [
      { operation: "createNote", text: "Rollback" },
      { ...save, ...invalid },
    ];
    assert.throws(() => review(...edits));
    assert.throws(() => editWorkspace(workspace, batch(...edits)));
    assert.equal(workspace.read(), before);
  }
  assert.throws(() => workspace.selectScenario("missing", before.id));
  assert.equal(workspace.read(), before);

  const source = join(dir, "original.manifold"),
    path = join(dir, "routes.json"),
    changes = join(dir, "edit.json"),
    output = join(dir, "variant.manifold");
  await writeFile(source, workspace.export());
  await writeFile(path, JSON.stringify(routes));
  await writeFile(changes, JSON.stringify(batch(save)));
  const query = ["architecture", source, "--problem", problem];
  const { point } = read({ routes, index: 1 }).comparison;
  assert.equal(point.before.pass, false);
  assert.equal(point.after.pass, true);
  assert.equal(point.after.cases[1].checks[0].margin, 0);
  assert.throws(() => read({ routes, index: 3 }), /grid/);
  assert.throws(() => read({ index: 0 }), /routes/);
  const jsonComparison = JSON.parse(JSON.stringify(comparison));
  const byTarget = (list) =>
    [...list].sort((a, b) => a.target.localeCompare(b.target));
  assert.deepEqual(runJson(cli, query).options, options);
  assert.deepEqual(
    runJson(cli, [...query, "--routes", path]).comparison,
    jsonComparison,
  );
  assert.deepEqual(
    runJson(cli, [...query, "--routes", path, "--index", "1"]).comparison.point,
    JSON.parse(JSON.stringify(point)),
  );
  runJson(cli, [...query, "--routes", path, "--scenario", "original"], 2);
  const { aliases } = runJson(cli, [
    "edit",
    source,
    "--changes",
    changes,
    "--output",
    output,
  ]);
  const loaded = runJson(cli, ["architecture", output, "--problem", problem]);
  assert.equal(loaded.active, aliases.twin);
  assert.deepEqual(
    byTarget(
      loaded.options.scenarios.find((c) => c.id === aliases.twin).routes,
    ),
    byTarget(routes),
  );
  const reverse = runJson(cli, [
    "architecture",
    output,
    "--problem",
    problem,
    "--scenario",
    "original",
  ]);
  assert.deepEqual(reverse.comparison.after, jsonComparison.before);
  assert.deepEqual(reverse.comparison.before, jsonComparison.after);

  const pending = review(save);
  assert.equal(workspace.read(), before);
  const added = pending.diff.canvas.scenarios.find((m) => !m.before);
  assert.deepEqual(byTarget(added.routes), byTarget(routes));
  assert.match(
    assistantReviewChanges(pending).find((c) => c.id === added.id).after,
    /main_power = spare_power/,
  );
  assistant.apply(pending.id);
  assert.equal(read().active, added.id);
  assert.equal(read({ scenario: "original" }).comparison.after.grid.passed, 0);
  assert.throws(
    () => workspace.selectScenario("original", before.id),
    (e) => e.code === "STALE_DOCUMENT",
  );
  assistant.apply(
    review({ operation: "selectScenario", scenario: "original" }).id,
  );
  assert.equal(read().active, "original");
  assert.equal(read({ scenario: added.id }).comparison.after.grid.passed, 2);
  const restore = review({ operation: "selectScenario", scenario: added.id });
  assert.match(
    assistantReviewChanges(restore).find((c) => c.id === added.id).after,
    /main_power = spare_power/,
  );
  assistant.dismiss(restore.id);
  workspace.undo(workspace.read().id);
  workspace.undo(workspace.read().id);
  assert.equal(read().options.scenarios.items.length, 1);
  const scenario = workspace.saveArchitecture(
    { problem, routes, name: "Combined" },
    workspace.read().id,
  );
  assert.equal(read().active, scenario);
  workspace.selectScenario("original", workspace.read().id);
  assert.equal(read().active, "original");

  // Route newly created objects without a second edit or guessed object IDs.
  const aliasBatch = [
    { operation: "createEquation", text: "spare_supply = 30 W", as: "supply" },
    {
      ...save,
      name: "Fixed power",
      routes: [{ target: original.outputs.power, source: "$supply" }],
    },
    { operation: "selectScenario", scenario: "original" },
    { operation: "selectScenario", scenario: "$twin" },
  ];
  assistant.apply(review(...aliasBatch).id);
  assert.equal(
    read({ scenario: "original" }).comparison.before.baseline.cases[0].value,
    30,
  );
  workspace.undo(workspace.read().id);
  const aliased = editWorkspace(workspace, batch(...aliasBatch));
  assert.equal(read().active, aliased.aliases.twin);
  console.log(
    "Architecture discovery, staged route comparisons, named scenarios, CLI replay, approval and Undo pass.",
  );
} finally {
  assistant.end("architecture");
  workspace.dispose();
  session.dispose();
  await rm(dir, { recursive: true, force: true });
}
