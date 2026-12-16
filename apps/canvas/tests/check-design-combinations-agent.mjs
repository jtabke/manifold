import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bindLiveWorkspace } from "../src/headless.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { RegionSession } from "../src/regions/document.ts";
import { runJson } from "./agent-test-cli.mjs";

const session = new RegionSession();
const workspace = bindLiveWorkspace(session);
const assistant = createCanvasAssistant(session);
const dir = await mkdtemp(join(tmpdir(), "manifold-combinations-"));
const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const call = (name, args = {}) => assistant.tool("combos", name, args);
assistant.begin("combos");
try {
  const caps = call("capabilities");
  assert.match(caps.canvas.architecture, /combinations:true/);
  assert.match(caps.discovery.architecture, /--combination-options/);
  assert.match(caps.discovery.architecture, /--combinations/);
  const [discover, search] =
    caps.discovery.architectureQuerySchema.properties.combinations.anyOf;
  assert.equal(discover.const, true);
  assert.deepEqual(search.required, ["budget"]);
  assert.equal(search.additionalProperties, false);
  assert.equal(search.properties.inputs.uniqueItems, true);
  // Neither input alone can reach the goal in the low-efficiency case.
  const { problem, force, speed, efficiency } = workspace.transaction(
    workspace.read().id,
    (e) => {
      const force = e.createEquation("load = 5 N");
      const speed = e.createEquation("speed = 2 m/s");
      const efficiency = e.createEquation("efficiency = 1");
      const power = e.createEquation("power = load * speed * efficiency");
      const check = e.createEquation("power >= 15 W");
      const problem = e.saveEngineeringProblem({
        name: "Power target",
        space: {
          objective: { id: power, mode: "max" },
          variables: [
            { id: force, low: 5, high: 10, steps: 5 },
            { id: speed, low: 2, high: 4, steps: 5 },
          ],
          requirements: [check],
          cases: [{ name: "Low efficiency", inputs: { [efficiency]: 0.8 } }],
        },
        limits: { [power]: 25 },
        stress: {
          ranges: [{ input: speed, low: -0.1, high: 0.1 }],
          samples: 3,
          corners: true,
          seed: 42,
        },
      });
      return { problem, force, speed, efficiency };
    },
  );
  const before = workspace.read();
  const inspect = (combinations, extra = {}) =>
    workspace.architecture({ problem, combinations, ...extra }).combinations;
  const live = (combinations, page = {}, extra = {}) =>
    call("inspect_canvas", {
      architecture: { problem, combinations, ...extra },
      ...page,
    }).architecture.combinations;
  const options = inspect(true);
  assert.ok(Object.isFrozen(options.variables));
  assert.deepEqual(
    options.variables.map((v) => v.id),
    [force, speed],
  );
  const second = live(true, { offset: 1, limit: 1 });
  assert.equal(second.variables.pagination.total, 2);
  assert.deepEqual(second.variables.items, [options.variables[1]]);
  const plan = { budget: 128, stress: true };
  assert.ok(options.stressCapacity >= plan.budget);
  for (const id of [force, speed]) {
    const locked = inspect({ ...plan, inputs: [id] });
    assert.equal(locked.matched, 0);
    assert.ok(locked.closest.issues.length > 0);
    assert.deepEqual(locked.alternatives, []);
  }
  const result = inspect(plan);
  assert.ok(result.baselineIssues.length > 0);
  assert.ok(result.matched > 0);
  assert.ok(result.tested <= plan.budget);
  assert.equal(result.alternatives.length, 1);
  const page = live(plan, { limit: 1 });
  assert.equal(page.alternatives.pagination.total, 1);
  assert.deepEqual(page.alternatives.items, result.alternatives);
  assert.deepEqual(live(plan, { limit: 1, offset: 1 }).alternatives.items, []);
  const [{ point, changes }] = result.alternatives;
  assert.deepEqual(
    new Set(changes.map((c) => c.input)),
    new Set([force, speed]),
  );
  assert.ok(changes.every((c) => c.without?.length));
  assert.ok(point.pass && point.scores[0] >= 25 && point.stress);
  assert.ok(point.cases.every((c) => c.pass));
  for (const bad of [
    null,
    false,
    {},
    { budget: 0 },
    { budget: 1.5 },
    { budget: options.capacity + 1 },
    { ...plan, budget: options.stressCapacity + 1 },
    { ...plan, unexpected: true },
    { ...plan, inputs: [] },
    { ...plan, inputs: [force, force] },
    { ...plan, inputs: [efficiency] },
    { ...plan, stress: "yes" },
  ]) {
    assert.throws(() => inspect(bad));
    assert.throws(() => live(bad));
  }
  for (const extra of [
    { routes: [] },
    { scenario: "original" },
    { index: 0 },
    { understanding: true },
    { search: { budget: 1, maxArchitectures: 1 } },
    { synthesis: { budget: 1 } },
  ]) {
    assert.throws(() => inspect(true, extra));
    assert.throws(() => live(true, {}, extra));
  }
  const file = join(dir, "machine.manifold");
  const path = join(dir, "search.json");
  await writeFile(file, workspace.export());
  await writeFile(path, JSON.stringify(plan));
  const args = ["architecture", file, "--problem", problem];
  assert.deepEqual(
    runJson(cli, [...args, "--combination-options"]).combinations,
    options,
  );
  assert.deepEqual(
    runJson(cli, [...args, "--combinations", path]).combinations,
    JSON.parse(JSON.stringify(result)),
  );
  runJson(cli, [...args, "--combinations", path, "--understand"], 2);
  runJson(cli, [...args, "--combination-options", "--combinations", path], 2);
  await writeFile(path, "true");
  runJson(cli, [...args, "--combinations", path], 2);
  await writeFile(path, JSON.stringify({ ...plan, inputs: [efficiency] }));
  runJson(cli, [...args, "--combinations", path], 2);
  assert.equal(workspace.read(), before);

  const prepare = (inputs) =>
    call("prepare_edit", {
      explanation: "Keep the combined power design.",
      batch: {
        expectedDocumentId: before.id,
        edits: [
          {
            operation: "saveArchitecture",
            problem,
            name: "Power design",
            inputs,
            routes: [],
            stress: true,
          },
        ],
      },
    });
  // A proposal must still meet the original goal under deviations.
  assert.throws(() => prepare({ [force]: 10, [speed]: 2 }));
  const proposal = prepare(point.inputs);
  assert.equal(workspace.read(), before);
  assistant.apply(proposal.id);
  const kept = live(plan);
  assert.deepEqual(kept.baseline.scores, point.scores);
  assert.deepEqual(kept.baselineIssues, []);
  assert.equal(kept.tested, 0);
  workspace.undo(workspace.read().id);
  assert.deepEqual(live(plan).baseline, result.baseline);
  console.log(
    "Combination discovery, simultaneous changes, CLI replay, stress validation, guarded approval and Undo passed.",
  );
} finally {
  assistant.end("combos");
  workspace.dispose();
  session.dispose();
  await rm(dir, { recursive: true, force: true });
}
