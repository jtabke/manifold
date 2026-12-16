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
import { placeDrivePair } from "./architecture-fixture.mjs";

const session = new RegionSession();
const workspace = bindLiveWorkspace(session);
const assistant = createCanvasAssistant(session);
const dir = await mkdtemp(join(tmpdir(), "manifold-system-"));
const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const call = (name, args = {}) => assistant.tool("system", name, args);
assistant.begin("system");
try {
  const caps = call("capabilities");
  assert.match(caps.canvas.architecture, /setSystemGraph/);
  const schema = caps.editSchema.properties.edits.items.oneOf.find(
    (s) => s.properties.operation.const === "setSystemGraph",
  );
  assert.deepEqual(schema.required, ["operation", "problem", "spec"]);
  assert.deepEqual(schema.properties.spec.required, [
    "portTypes",
    "relations",
    "variables",
  ]);
  assert.deepEqual(
    schema.properties.spec.properties.relations.items.properties.kind.enum,
    ["requires", "excludes", "alternative"],
  );
  const { original, backup } = placeDrivePair(workspace);
  const speed = original.inputs.speed,
    power = original.outputs.power,
    load = backup.inputs.force;
  const space = {
    objective: { id: power, mode: "max" },
    variables: [{ id: speed, low: 1, high: 4, steps: 4 }],
    requirements: [],
    cases: [],
  };
  const problem = workspace.saveEngineeringProblem(
    { name: "Power", space },
    workspace.read().id,
  );
  const read = (extra = {}) =>
    call("inspect_canvas", { architecture: { problem, ...extra } })
      .architecture;
  const batch = (...edits) => ({
    expectedDocumentId: workspace.read().id,
    edits,
  });
  const propose = (...edits) =>
    call("prepare_edit", {
      explanation: "Review compatible drives.",
      batch: batch(...edits),
    });
  const empty = { relations: [], variables: [], portTypes: [] };
  const initial = read().options.system;
  assert.deepEqual(initial.spec, empty);
  assert.deepEqual(initial, workspace.architecture({ problem }).options.system);
  assert.equal(initial.models.find((m) => m.id === original.id).active, true);
  const spare = initial.models.find((m) => m.id === backup.id);
  assert.equal(spare.active, false);
  assert.ok(spare.ports.some((p) => p.id === load && p.adjustable));
  const spec = {
    portTypes: [power, backup.outputs.power].map((port) => ({
      port,
      type: "shaft power",
    })),
    relations: [{ model: original.id, kind: "alternative", other: backup.id }],
    variables: [{ model: backup.id, input: load, low: 3, high: 7 }],
  };
  const edit = { operation: "setSystemGraph", problem, spec };
  const before = workspace.read();
  for (const invalid of [
    { problem: "unknown" },
    { spec: null },
    { spec: { variables: [] } },
    { spec: { ...spec, unsupported: true } },
    {
      spec: {
        ...spec,
        relations: [{ ...spec.relations[0], model: "$missing" }],
      },
    },
    { spec: { ...spec, relations: [{ ...spec.relations[0], kind: "bogus" }] } },
    {
      spec: {
        ...spec,
        relations: [{ ...spec.relations[0], other: original.id }],
      },
    },
    {
      spec: { ...spec, portTypes: [{ port: "missing", type: "shaft power" }] },
    },
    { spec: { ...spec, variables: [{ ...spec.variables[0], high: 2 }] } },
    {
      spec: {
        ...spec,
        variables: [{ ...spec.variables[0], model: original.id }],
      },
    },
  ]) {
    const edits = [
      { operation: "createNote", text: "Rollback" },
      { ...edit, ...invalid },
    ];
    assert.throws(() => propose(...edits));
    assert.throws(() => editWorkspace(workspace, batch(...edits)));
    assert.equal(workspace.read(), before);
  }
  const file = join(dir, "start.manifold"),
    changes = join(dir, "edit.json"),
    output = join(dir, "system.manifold");
  await writeFile(file, workspace.export());
  await writeFile(changes, JSON.stringify(batch(edit)));
  runJson(cli, ["edit", file, "--changes", changes, "--output", output]);
  const restored = runJson(cli, ["architecture", output, "--problem", problem])
    .options.system;
  assert.deepEqual(restored.spec, spec);
  const proposal = propose(edit);
  assert.equal(workspace.read(), before);
  const row = assistantReviewChanges(proposal, (id) =>
    id === backup.id ? "Backup" : id === original.id ? "Main" : undefined,
  ).find((r) => r.id === problem);
  assert.match(row.after, /Main can be replaced by Backup/);
  const { dimensions, ...stored } =
    proposal.diff.canvas.problems[0].after.system;
  assert.deepEqual(stored, spec);
  assert.equal(typeof dimensions[load], "string");
  assistant.apply(proposal.id);
  assert.deepEqual(read().options.system, restored);
  assert.throws(
    () => workspace.setSystemGraph(problem, empty, before.id),
    (e) => e.code === "STALE_DOCUMENT",
  );
  const routes = [
    { target: power, source: backup.outputs.power },
    { target: backup.inputs.speed, source: speed },
  ];
  const search = {
    budget: 16,
    maxArchitectures: 2,
    moves: [{ name: "Adjustable force", routes }],
  };
  const { runs, frontier } = read({ search }).search;
  assert.ok(!runs.items[0].variables.includes(load));
  assert.ok(runs.items[1].variables.includes(load));
  assert.equal(frontier.items[0].run, 1);
  assert.equal(frontier.items[0].point.inputs[load], 7);
  const save = {
    operation: "saveArchitecture",
    problem,
    name: "Flexible drive",
    routes,
    inputs: frontier.items[0].point.inputs,
  };
  assistant.apply(propose(save).id);
  assert.ok(
    read().options.system.models.find((m) => m.id === backup.id).active,
  );
  workspace.undo(workspace.read().id);
  workspace.undo(workspace.read().id);
  assert.deepEqual(read().options.system, initial);
  const requires = {
    ...empty,
    relations: [{ model: backup.id, kind: "requires", other: original.id }],
  };
  workspace.setSystemGraph(problem, requires, workspace.read().id);
  assert.throws(() => read({ routes }));
  assert.throws(() => propose(save));
  assert.ok(read({ search }).search.runs.items[1].error);
  workspace.setSystemGraph(
    problem,
    {
      ...requires,
      relations: [{ model: original.id, kind: "requires", other: backup.id }],
    },
    workspace.read().id,
  );
  assert.match(read().options.system.issues.join(" "), /requires/);
  const clear = propose({ ...edit, spec: empty });
  assert.match(
    assistantReviewChanges(clear).find((r) => r.id === problem).after,
    /No system rules/,
  );
  assistant.apply(clear.id);
  assert.deepEqual(read().options.system.spec, empty);
  const { instance, revision } = workspace.worksheetComponents().items[0];
  const aliasEdits = [
    {
      operation: "insertWorksheetComponent",
      prefix: "third",
      instance,
      revision,
      as: "third",
    },
    {
      operation: "saveEngineeringProblem",
      name: "More power",
      space,
      as: "other",
    },
    {
      ...edit,
      problem: "$other",
      spec: {
        relations: [{ model: "$third", kind: "excludes", other: original.id }],
        portTypes: [{ port: "$third.outputs.power", type: "shaft power" }],
        variables: [
          { model: "$third", input: "$third.inputs.force", low: 1, high: 4 },
        ],
      },
    },
  ];
  for (const live of [false, true]) {
    if (live) assistant.apply(propose(...aliasEdits).id);
    else editWorkspace(workspace, batch(...aliasEdits));
    const added = workspace
      .designSpace()
      .problems.find((p) => p.name === "More power");
    const graph = workspace.architecture({ problem: added.id }).options.system;
    const third = graph.models.find(
      (m) => m.id === graph.spec.relations[0].model,
    );
    assert.ok(third.ports.some((p) => p.id === graph.spec.portTypes[0].port));
    assert.ok(third.ports.some((p) => p.id === graph.spec.variables[0].input));
    workspace.undo(workspace.read().id);
  }
  console.log(
    "System graph discovery, preview, guarded approval, invalid rollback, search, exact keep, aliases, CLI reload and Undo pass.",
  );
} finally {
  assistant.end("system");
  workspace.dispose();
  session.dispose();
  await rm(dir, { recursive: true, force: true });
}
