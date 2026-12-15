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
const dir = await mkdtemp(join(tmpdir(), "manifold-component-"));
const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const call = (name, args = {}) => assistant.tool("components", name, args);
const operation = "insertWorksheetComponent";
assistant.begin("components");
try {
  const { spring, scale, force, distance } = workspace.transaction(
    workspace.read().id,
    (editor) => ({
      spring: editor.createModel("spring"),
      scale: editor.createModel("scale"),
      force: editor.createEquation("load = 7 N"),
      distance: editor.createEquation("travel = 5 mm"),
    }),
  );
  const before = workspace.read();
  const caps = call("capabilities");
  assert.match(caps.canvas.worksheetComponents, /worksheetComponents:true/);
  assert.ok(caps.commands.includes("worksheet-components"));
  const schema = caps.editSchema.properties.edits.items.oneOf.find(
    (s) => s.properties.operation.const === operation,
  );
  assert.deepEqual(schema.required, [
    "operation",
    "instance",
    "revision",
    "prefix",
  ]);
  assert.equal(schema.properties.bindings.additionalProperties.type, "string");

  const inspect = (offset) =>
    call("inspect_canvas", { worksheetComponents: true, offset, limit: 1 })
      .worksheetComponents;
  assert.throws(() => call("inspect_canvas", { worksheetComponents: false }));
  assert.equal(inspect(0).pagination.hasMore, true);
  const items = [...inspect(0).items, ...inspect(1).items];
  const available = workspace.worksheetComponents();
  assert.deepEqual(items, available.items);
  assert.deepEqual(available.unavailable, []);
  const source = items.find((item) => item.instance === spring);
  const displacement = source.inputs.find(
    (input) => input.id === "displacement",
  );
  assert.ok(displacement.choices.some((c) => c.id === distance));
  assert.ok(!displacement.choices.some((c) => c.id === force));
  assert.ok(
    source.outputs
      .find((port) => port.id === "force")
      .symbol.startsWith(source.prefix + "_"),
  );
  const root = {
    operation,
    instance: spring,
    revision: source.revision,
    prefix: "front",
    as: "support",
    bindings: { displacement: distance },
  };
  const batch = (...edits) => ({ expectedDocumentId: before.id, edits });
  const propose = (...edits) =>
    call("prepare_edit", {
      explanation: "Compare spring loads across the available travel.",
      batch: batch(...edits),
    });
  for (const invalid of [
    { revision: "stale" },
    { prefix: "a+b" },
    { bindings: { unknown: force } },
    { bindings: { displacement: force } },
    { bindings: { displacement: 9 } },
    { bindings: [] },
    { bindings: { displacement: "$forward" } },
    { extra: true },
  ]) {
    const edits = [
      { operation: "createNote", text: "Do not retain this note" },
      { ...root, ...invalid },
    ];
    assert.throws(() => propose(...edits));
    assert.throws(() => editWorkspace(workspace, batch(...edits)));
    assert.equal(workspace.read(), before);
  }

  // Build, wire, and study two reusable models in one publication. The design
  // variable is a new local input. The second component consumes the first.
  const edits = [
    { operation: "createEquation", text: "stroke = 3 mm", as: "stroke" },
    { ...root, bindings: { displacement: "$stroke" } },
    {
      operation,
      instance: scale,
      revision: items.find((item) => item.instance === scale).revision,
      prefix: "rear",
      as: "lever",
      bindings: { load: "$support.outputs.force" },
    },
    {
      operation: "createPlot",
      input: "$stroke",
      output: "$lever.outputs.force",
      as: "systemPlot",
    },
    {
      operation: "saveEngineeringProblem",
      name: "Leverage",
      as: "study",
      space: {
        variables: [{ id: "$lever.inputs.factor", low: 1, high: 3, steps: 3 }],
        objective: { id: "$lever.outputs.force", mode: "max" },
        requirements: [],
        cases: [],
      },
    },
  ];
  const original = join(dir, "original.manifold"),
    changes = join(dir, "changes.json"),
    placed = join(dir, "placed.manifold");
  await writeFile(original, workspace.export());
  await writeFile(changes, JSON.stringify(batch(...edits)));
  const discovery = runJson(cli, ["worksheet-components", original]);
  assert.equal(discovery.documentId, before.id);
  assert.deepEqual(discovery.items, items);
  const { aliases } = runJson(cli, [
    "edit",
    original,
    "--changes",
    changes,
    "--output",
    placed,
  ]);
  const worksheet = runJson(cli, ["worksheet", placed]);
  const output = worksheet.regions.find(
    (r) => r.id === aliases["lever.outputs.force"],
  );
  assert.equal(output.quantity.value, 60);
  assert.equal(output.quantity.unit, "N");
  const copy = runJson(cli, ["worksheet-components", placed]).placed.find(
    (m) => m.id === aliases.lever,
  );
  assert.equal(copy.componentOrigin.instance, scale);
  assert.equal(copy.componentOrigin.rows.force, output.id);
  const design = runJson(cli, [
    "design-space",
    placed,
    "--problem",
    aliases.study,
  ]);
  assert.equal(design.results.best.value, 90);

  const proposal = propose(...edits);
  assert.equal(proposal.status, "pending");
  assert.equal(workspace.read(), before);
  assert.equal(proposal.diff.canvas.worksheetModels.length, 2);
  assistant.apply(proposal.id);
  const { worksheetModels, problems } = call("inspect_canvas", {
    problems: true,
  });
  assert.equal(worksheetModels.length, 2);
  assert.equal(session.state.plots.length, 1);
  assert.ok(
    worksheetModels.every(
      (m) => !m.members.includes(session.state.plots[0].id),
    ),
  );
  assert.ok(
    worksheetModels.every((m) => m.folded && m.unresolvedIds.length === 0),
  );
  const support = worksheetModels.find(
    (m) => m.componentOrigin.instance === spring,
  );
  assert.equal(support.componentOrigin.revision, source.revision);
  assert.equal(support.componentOrigin.rows.force, support.outputs[0]);
  const { designOptions, suggested } = call("inspect_canvas", {
    designExplorer: { options: true },
  }).designExplorer;
  const primary = designOptions.outputs.find(
    (o) => o.id === suggested.space.objective.id,
  );
  assert.equal(primary.model.role, "output");
  assert.equal(
    primary.model.id,
    worksheetModels.find((m) => m.componentOrigin.instance === scale).id,
  );
  const problem = problems.items[0];
  assert.ok(
    worksheetModels.some((m) => m.outputs.includes(problem.space.objective.id)),
  );
  const search = () => workspace.designSpace({ problem: problem.id }).results;
  assert.equal(search().best.value, 90);
  const stroke = workspace
    .worksheet()
    .regions.find((r) => r.name === "stroke").id;
  workspace.updateEquation(stroke, "stroke = 4 mm", workspace.read().id);
  assert.equal(search().best.value, 120);
  workspace.undo(workspace.read().id);
  workspace.undo(workspace.read().id);
  assert.deepEqual(
    workspace.worksheet().regions.map((r) => r.id),
    [force, distance],
  );
  assert.equal(session.state.models?.length ?? 0, 0);
  assert.equal(session.state.problems?.length ?? 0, 0);
  const request = {
    instance: spring,
    revision: source.revision,
    prefix: source.prefix,
    bindings: { displacement: distance },
  };
  const reviewed = workspace.worksheetComponents();
  const direct = workspace.insertWorksheetComponent(
    request,
    reviewed.documentId,
  );
  assert.deepEqual(direct.upstream, []);
  assert.equal(workspace.worksheetComponents().placed[0].id, direct.id);
  assert.throws(
    () => workspace.insertWorksheetComponent(request, reviewed.documentId),
    { code: "STALE_DOCUMENT" },
  );
  workspace.setModelInput(spring, "stiffness", 15, workspace.read().id);
  assert.equal(
    workspace.worksheet().regions.find((r) => r.id === direct.outputs.force)
      .quantity.value,
    50,
    "The worksheet snapshot stays independent of later scalar model edits",
  );
  assert.throws(
    () =>
      workspace.insertWorksheetComponent(
        { ...request, prefix: "other" },
        workspace.read().id,
      ),
    /revision/,
  );
  // Author an independent model, inspect the pinned source and current
  // instance, then use the accepted revision in a second placement batch.
  const template = {
    rows: [
      { id: "pull", text: "pull = 14 N" },
      { id: "velocity", text: "speed = 3 m/s", mathVersion: 3 },
      { id: "shaft", text: "power = pull*speed", mathVersion: 3 },
    ],
    inputs: ["pull", "velocity"],
    outputs: ["shaft"],
  };
  const publish = {
    operation: "createReusableModel",
    name: "Conveyor",
    source: template,
    at: { x: 20, y: 60 },
    as: "belt",
  };
  const adjust = {
    operation: "setModelInput",
    model: "$belt",
    input: "velocity",
    value: 5,
  };
  const attach = ({ instance, revision, prefix }) => ({
    operation,
    instance,
    revision,
    prefix,
    bindings: { pull: force },
    as: "drive",
  });
  const publishSchema = caps.editSchema.properties.edits.items.oneOf.find(
    (s) => s.properties.operation.const === publish.operation,
  );
  assert.deepEqual(publishSchema.required, [
    "operation",
    "name",
    "source",
    "at",
  ]);
  assert.deepEqual(
    publishSchema.properties.source.properties.rows.items.properties.mathVersion
      .enum,
    [2, 3],
  );
  assert.match(caps.discovery.reusableModels, /source.rows/);
  assert.match(caps.canvas.reusableModels, /worksheetComponents/);
  const baseline = workspace.read();
  const customBatch = (...edits) => ({
    expectedDocumentId: workspace.read().id,
    edits,
  });
  const review = (...edits) =>
    call("prepare_edit", {
      explanation: "Publish and use a conveyor power calculation.",
      batch: customBatch(...edits),
    });
  for (const bad of [
    { name: " " },
    { name: "X".repeat(161) },
    { at: { x: 0, y: 1e7 } },
    { definition: "existing" },
    { source: { ...template, outputs: [] } },
    { source: { ...template, inputs: ["shaft"] } },
    { source: { ...template, script: "ignored" } },
    { source: { ...template, rows: [...template.rows, template.rows[0]] } },
    {
      source: {
        ...template,
        rows: template.rows.map((r) => ({ ...r, mathVersion: 1 })),
      },
    },
    {
      source: {
        ...template,
        rows: [...template.rows, { id: "bad", text: "bad = speed + pull" }],
      },
    },
  ]) {
    const invalid = { ...publish, ...bad };
    assert.throws(() => review(invalid));
    assert.throws(() => editWorkspace(workspace, customBatch(invalid)));
    assert.equal(workspace.read(), baseline);
  }
  const pending = review(publish, adjust);
  assert.equal(workspace.read(), baseline);
  assert.deepEqual(pending.diff.models[0].after.source, template);
  assert.match(
    assistantReviewChanges(pending).find((c) => c.kind === "scalar model")
      .after,
    /power = pull\*speed/,
  );
  assistant.apply(pending.id);
  const instance = call("inspect_canvas", {
    worksheetComponents: true,
  }).worksheetComponents.items.find((item) => item.name === "Conveyor");
  assert.deepEqual(instance.source, template);
  assert.equal(instance.inputs.find((i) => i.id === "velocity").value, 5);
  assert.equal(
    workspace.describeModel(instance.instance).requests[0].result.status,
    "ready",
  );
  assistant.apply(review(attach(instance)).id);
  const placedModel = workspace
    .worksheetComponents()
    .placed.find((p) => p.componentOrigin.instance === instance.instance);
  assert.equal(
    workspace
      .worksheet()
      .regions.find((r) => r.id === placedModel.componentOrigin.rows.shaft)
      .quantity.value,
    35,
  );
  workspace.undo(workspace.read().id);
  workspace.undo(workspace.read().id);
  assert.equal(workspace.models().length, 2);

  const authored = join(dir, "authored.manifold"),
    connected = join(dir, "connected.manifold");
  await writeFile(changes, JSON.stringify(batch(publish, adjust)));
  const created = runJson(cli, [
    "edit",
    original,
    "--changes",
    changes,
    "--output",
    authored,
  ]);
  const custom = runJson(cli, ["worksheet-components", authored]).items.find(
    (item) => item.instance === created.aliases.belt,
  );
  assert.deepEqual(custom.source, template);
  await writeFile(
    changes,
    JSON.stringify({
      expectedDocumentId: created.documentId,
      edits: [attach(custom)],
    }),
  );
  const result = runJson(cli, [
    "edit",
    authored,
    "--changes",
    changes,
    "--output",
    connected,
  ]);
  const [reading] = runJson(cli, [
    "worksheet",
    connected,
    "--region",
    result.aliases["drive.outputs.shaft"],
  ]).regions;
  assert.equal(reading.quantity.value, 35);
  assert.equal(reading.quantity.unit, "W");
  const authoredId = workspace.createReusableModel(
    publish.name,
    template,
    publish.at,
    workspace.read().id,
  );
  assert.deepEqual(workspace.describeModel(authoredId).source, template);
  console.log(
    "Component discovery, revision checks, atomic CLI and reviewed assembly, live search and Undo pass.",
  );
} finally {
  assistant.end("components");
  assistant.close();
  workspace.dispose();
  session.dispose();
  await rm(dir, { recursive: true, force: true });
}
