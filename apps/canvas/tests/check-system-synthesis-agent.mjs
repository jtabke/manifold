import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bindLiveWorkspace } from "../src/headless.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { RegionSession } from "../src/regions/document.ts";
import { runJson } from "./agent-test-cli.mjs";
import { placePowerSystem } from "./architecture-fixture.mjs";

const session = new RegionSession();
const workspace = bindLiveWorkspace(session);
const assistant = createCanvasAssistant(session);
const dir = await mkdtemp(join(tmpdir(), "manifold-synthesis-"));
const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const call = (name, args = {}) => assistant.tool("synthesis", name, args);
assistant.begin("synthesis");
try {
  const caps = call("capabilities");
  assert.match(caps.canvas.architecture, /synthesis/);
  const schema = caps.discovery.architectureQuerySchema.properties;
  assert.deepEqual(schema.synthesis.required, ["budget"]);
  assert.equal(schema.search.properties.independent.type, "boolean");

  const { original, battery, backup } = placePowerSystem(workspace);
  const instance = workspace.transaction(workspace.read().id, (editor) =>
    editor.createReusableModel(
      "Recovery",
      {
        rows: [
          { id: "in", text: "load = 1 W" },
          { id: "out", text: "draw = 0.8 * load" },
        ],
        inputs: ["in"],
        outputs: ["out"],
      },
      { x: 1000, y: 400 },
    ),
  );
  const revision = workspace
    .worksheetComponents()
    .items.find((m) => m.instance === instance).revision;
  // Deliberately leave this model unwired. The connection must be synthesized.
  const recovery = workspace.transaction(workspace.read().id, (editor) =>
    editor.insertWorksheetComponent({ instance, revision, prefix: "recovery" }),
  );
  const target = battery.inputs.load,
    source = original.outputs.power;
  const problem = workspace.transaction(workspace.read().id, (editor) => {
    const requirement = editor.createEquation("main_power >= 10 W");
    return editor.saveEngineeringProblem({
      name: "Reduce draw",
      space: {
        objective: { id: battery.outputs.output, mode: "min" },
        variables: [{ id: original.inputs.speed, low: 2, high: 4, steps: 3 }],
        requirements: [requirement],
        cases: [],
      },
    });
  });
  workspace.setSystemGraph(
    problem,
    {
      variables: [],
      relations: [],
      portTypes: [target, source, recovery.inputs.in, recovery.outputs.out].map(
        (port) => ({ port, type: "Power" }),
      ),
    },
    workspace.read().id,
  );
  const read = (args = {}, page = {}) =>
    call("inspect_canvas", { architecture: { problem, ...args }, ...page })
      .architecture;
  const before = workspace.read();
  const { options } = workspace.architecture({ problem });
  const discovery = read().options.synthesis;
  assert.deepEqual(discovery.targets.items, options.synthesis.targets);
  assert.ok(discovery.targets.items.some((t) => t.id === target));
  assert.ok(discovery.components.items.some((m) => m.id === recovery.id));
  assert.deepEqual(
    read({}, { limit: 1, offset: 1 }).options.synthesis.components.items,
    options.synthesis.components.slice(1, 2),
  );
  const synthesis = {
    budget: 256,
    targets: [target],
    required: [recovery.id],
    typedOnly: true,
  };
  const report = workspace.architecture({ problem, synthesis }).synthesis;
  assert.ok(Object.isFrozen(report));
  assert.ok(report.examined > 0);
  const live = read({ synthesis }, { limit: 1 }).synthesis;
  assert.deepEqual(live.candidates.items, report.candidates.slice(0, 1));
  assert.equal(live.candidates.pagination.total, report.candidates.length);
  assert.equal(live.rejected.pagination.total, report.rejected.length);
  const candidate = report.candidates.find(
    (c) =>
      c.routes.length === 2 &&
      c.paths.some(
        (p) =>
          p.target === target &&
          p.source === source &&
          p.via.includes(recovery.id),
      ),
  );
  assert.ok(candidate);
  assert.ok(candidate.active.includes(recovery.id));
  assert.equal(candidate.untyped, 0);
  const { routes, name } = candidate;
  assert.ok(
    routes.some(
      (r) => r.target === target && r.source === recovery.outputs.out,
    ),
  );
  assert.ok(
    routes.some((r) => r.target === recovery.inputs.in && r.source === source),
  );
  const search = {
    budget: 12,
    maxArchitectures: 8,
    independent: true,
    moves: [{ name, routes }],
  };
  const optimized = read({ search }).search;
  assert.equal(optimized.runs.pagination.total, 2);
  const [{ point, run }] = optimized.frontier.items;
  assert.equal(run, 1);
  assert.equal(point.scores[0], 80);
  const moves = [
    ...search.moves,
    {
      name: "Backup",
      routes: [{ target: source, source: backup.outputs.power }],
    },
  ];
  assert.equal(
    read({ search: { ...search, moves } }).search.runs.pagination.total,
    3,
  );
  assert.equal(
    read({ search: { ...search, moves, independent: false } }).search.runs
      .pagination.total,
    4,
  );
  for (const bad of [
    { synthesis: null },
    { synthesis: {} },
    { synthesis: { budget: 0 } },
    { synthesis: { budget: 1, unknown: true } },
    { synthesis: { ...synthesis, targets: ["missing"] } },
    { synthesis: { ...synthesis, required: ["unknown"] } },
    { synthesis: { ...synthesis, typedOnly: "false" } },
    { synthesis, routes },
    { synthesis, index: 0 },
    { synthesis, scenario: "original" },
    { synthesis, search },
    { search: { ...search, independent: "true" } },
  ]) {
    assert.throws(() => workspace.architecture({ problem, ...bad }));
    assert.throws(() => read(bad));
  }
  assert.equal(workspace.read(), before);

  const file = join(dir, "original.manifold"),
    plan = join(dir, "plan.json"),
    optimize = join(dir, "optimize.json");
  await writeFile(file, workspace.export());
  await writeFile(plan, JSON.stringify(synthesis));
  await writeFile(optimize, JSON.stringify(search));
  const query = ["architecture", file, "--problem", problem];
  assert.deepEqual(runJson(cli, query).options.synthesis, options.synthesis);
  assert.deepEqual(
    runJson(cli, [...query, "--synthesize", plan]).synthesis,
    report,
  );
  const results = runJson(cli, [...query, "--search", optimize]).search;
  assert.deepEqual(
    results.frontier,
    JSON.parse(JSON.stringify(optimized.frontier.items)),
  );
  runJson(cli, [...query, "--synthesize", plan, "--search", optimize], 2);

  const proposal = call("prepare_edit", {
    explanation: "Keep the synthesized recovery path.",
    batch: {
      expectedDocumentId: before.id,
      edits: [
        {
          operation: "saveArchitecture",
          problem,
          name: "Recovered",
          routes,
          inputs: point.inputs,
        },
      ],
    },
  });
  assert.equal(workspace.read(), before);
  assistant.apply(proposal.id);
  assert.deepEqual(
    read({ scenario: "original" }).comparison.before.baseline.scores,
    point.scores,
  );
  assert.ok(
    read().options.system.models.find((m) => m.id === recovery.id).active,
  );
  workspace.undo(workspace.read().id);
  assert.equal(read().active, "original");
  console.log(
    "System synthesis discovery, independent optimization, CLI replay, invalid requests, review and Undo passed.",
  );
} finally {
  assistant.end("synthesis");
  workspace.dispose();
  session.dispose();
  await rm(dir, { recursive: true, force: true });
}
