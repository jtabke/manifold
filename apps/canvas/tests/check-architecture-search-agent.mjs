import { placeDrivePair } from "./architecture-fixture.mjs";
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
const dir = await mkdtemp(join(tmpdir(), "manifold-search-"));
const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const call = (name, args = {}) => assistant.tool("architecture", name, args);
assistant.begin("architecture");
try {
  const caps = call("capabilities");
  assert.match(caps.canvas.architecture, /search/);
  assert.deepEqual(
    caps.discovery.architectureQuerySchema.properties.search.required,
    ["budget", "maxArchitectures"],
  );
  const schema = caps.editSchema.properties.edits.items.oneOf.find(
    (s) => s.properties.operation.const === "saveArchitecture",
  );
  assert.equal(schema.properties.stress.type, "boolean");
  assert.equal(schema.properties.inputs.additionalProperties.type, "number");
  const { original } = placeDrivePair(workspace);
  const { speed, force } = original.inputs;
  const { power } = original.outputs;
  const problem = workspace.transaction(workspace.read().id, (edits) => {
    const check = edits.createEquation("main_power >= 5 W");
    return edits.saveEngineeringProblem({
      name: "Power",
      space: {
        objective: { id: power, mode: "max" },
        variables: [{ id: speed, low: 1, high: 4, steps: 4 }],
        requirements: [check],
        cases: [{ name: "Low force", inputs: { [force]: 3 } }],
      },
      limits: { [power]: 10.5 },
      stress: {
        ranges: [{ input: speed, low: -0.1, high: 0.1 }],
        seed: 12,
        corners: true,
        samples: 4,
      },
    });
  });

  const read = (query = {}, page = {}) =>
    call("inspect_canvas", { architecture: { problem, ...query }, ...page })
      .architecture;
  const before = workspace.read();
  const { options } = workspace.architecture({ problem });
  assert.ok(options.capacity >= 12 && options.stressCapacity >= 12);
  const { moves } = options;
  assert.equal(moves.length, 1);
  assert.deepEqual(read().options.moves.items, moves);
  const search = { maxArchitectures: 4, budget: 12, stress: true };
  const { search: report } = workspace.architecture({ problem, search });
  assert.ok(Object.isFrozen(report));
  assert.equal(report.truncated, false);
  assert.equal(report.runs.length, 2);
  assert.equal(report.frontier.length, 1);
  const [{ run, point }] = report.frontier;
  assert.equal(run, 1);
  assert.equal(point.inputs[speed], 4);
  assert.equal(point.cases.length, 2);
  assert.ok(Math.abs(point.scores[0] - 23.4) < 1e-10);
  assert.equal(report.goals[0].limit, 10.5);
  const { routes } = report.runs[run];
  assert.deepEqual(routes, moves[0].routes);
  assert.deepEqual(
    read({ search }, { limit: 1, offset: 1 }).search.runs.items,
    [report.runs[1]],
  );
  assert.deepEqual(read({ search }).search.frontier.items, report.frontier);
  assert.equal(
    read({ search: { ...search, maxArchitectures: 1 } }).search.truncated,
    true,
  );
  assert.equal(
    read({ search: { ...search, moves: [] } }).search.runs.pagination.total,
    1,
  );
  assert.deepEqual(
    workspace.architecture({ problem, search: { ...search, moves } }).search,
    report,
  );
  for (const invalid of [
    { search, scenario: "original" },
    { search, routes },
    { search, index: 0 },
    { search: null },
    { search: { ...search, budget: options.stressCapacity + 1 } },
    { search: { ...search, maxArchitectures: 0 } },
    { search: { ...search, unexpected: true } },
    {
      search: {
        ...search,
        moves: [{ name: "Bad", routes: [{ target: power, source: speed }] }],
      },
    },
  ]) {
    assert.throws(() => read(invalid));
    assert.throws(() => workspace.architecture({ problem, ...invalid }));
  }
  assert.equal(workspace.read(), before);

  const candidate = {
    name: "Optimized pair",
    problem,
    routes,
    inputs: point.inputs,
    stress: true,
  };
  const save = { operation: "saveArchitecture", ...candidate, as: "pair" };
  const batch = (edit) => ({
    expectedDocumentId: workspace.read().id,
    edits: [edit],
  });
  const prepare = (edit) =>
    call("prepare_edit", {
      explanation: "Keep this sampled architecture.",
      batch: batch(edit),
    });
  for (const invalid of [
    { inputs: { [speed]: 1 } }, // passes checks but misses the objective limit
    { inputs: { [speed]: 1.75 } }, // nominally eligible but fails at a stress corner
    { inputs: {} },
    { inputs: { [speed]: 5 } },
    { inputs: { [speed]: 4, unexpected: 1 } },
    { stress: "yes" },
    { inputs: { $missing: 4 } },
  ]) {
    assert.throws(() => prepare({ ...save, ...invalid }));
    assert.throws(() =>
      editWorkspace(workspace, batch({ ...save, ...invalid })),
    );
    assert.equal(workspace.read(), before);
  }
  const file = join(dir, "base.manifold"),
    path = join(dir, "search.json"),
    edit = join(dir, "edit.json"),
    output = join(dir, "optimized.manifold");
  await writeFile(file, workspace.export());
  await writeFile(path, JSON.stringify(search));
  await writeFile(edit, JSON.stringify(batch(save)));
  const query = ["architecture", file, "--problem", problem, "--search", path];
  assert.deepEqual(
    runJson(cli, query).search,
    JSON.parse(JSON.stringify(report)),
  );
  runJson(cli, [...query, "--index", "0"], 2);
  const { aliases } = runJson(cli, [
    "edit",
    file,
    "--changes",
    edit,
    "--output",
    output,
  ]);
  const reopened = runJson(cli, [
    "architecture",
    output,
    "--problem",
    problem,
    "--scenario",
    "original",
  ]);
  assert.equal(reopened.active, aliases.pair);
  assert.equal(reopened.comparison.before.baseline.scores[0], 24);
  assert.equal(reopened.comparison.after.baseline.scores[0], 6);

  const proposal = prepare(save);
  assert.equal(workspace.read(), before);
  const row = assistantReviewChanges(proposal).find(
    (r) => r.kind === "scenario" && r.label === save.name,
  );
  assert.match(row.after, /main_power = spare_power/);
  assert.match(row.after, /main_speed := 4/);
  assistant.apply(proposal.id);
  assert.equal(read().active, row.id);
  assert.equal(
    read({ scenario: "original" }).comparison.before.baseline.scores[0],
    24,
  );
  assert.throws(
    () => workspace.saveArchitecture(candidate, before.id),
    (err) => err.code === "STALE_DOCUMENT",
  );
  workspace.undo(workspace.read().id);
  assert.equal(read().active, "original");
  assert.equal(read().options.scenarios.items.length, 1);

  const active = {
    ...candidate,
    name: "Optimize original",
    routes: [],
    inputs: report.runs[0].best.inputs,
  };
  const id = workspace.saveArchitecture(active, workspace.read().id);
  assert.equal(read().active, id);
  assert.equal(
    read({ scenario: "original" }).comparison.before.baseline.scores[0],
    12,
  );
  workspace.undo(workspace.read().id);
  assistant.apply(prepare({ ...save, ...active }).id);
  assert.equal(
    read({ scenario: "original" }).comparison.before.baseline.scores[0],
    12,
  );
  console.log(
    "Architecture search discovery, adaptive and stress previews, exact save, CLI replay, approval, rejection and Undo pass.",
  );
} finally {
  assistant.end("architecture");
  workspace.dispose();
  session.dispose();
  await rm(dir, { recursive: true, force: true });
}
