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
const dir = await mkdtemp(join(tmpdir(), "manifold-understanding-"));
const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const call = (name, args = {}) => assistant.tool("trace", name, args);
assistant.begin("trace");
try {
  const caps = call("capabilities");
  assert.match(caps.canvas.architecture, /understanding/);
  assert.match(caps.discovery.architecture, /--understand/);
  assert.match(caps.discovery.architecture, /--probe/);
  const [trace, probe] =
    caps.discovery.architectureQuerySchema.properties.understanding.anyOf;
  assert.equal(trace.const, true);
  assert.deepEqual(probe.required, ["input", "value"]);
  assert.equal(probe.additionalProperties, false);

  const { force, speed, power, check, extra, problem, threshold, supply } =
    workspace.transaction(workspace.read().id, (e) => {
      const force = e.createEquation("load = 5 N");
      const speed = e.createEquation("speed = 2 m/s");
      const power = e.createEquation("power = load * speed");
      const threshold = e.createEquation("threshold = 12 W");
      const supply = e.createEquation("supply = min(power,threshold)");
      const check = e.createEquation("power <= threshold");
      const extra = e.createEquation("other = 4 W");
      const problem = e.saveEngineeringProblem({
        name: "Machine",
        space: {
          objective: { id: power, mode: "max" },
          objectives: [{ id: supply, mode: "max" }],
          variables: [{ id: force, low: 3, high: 8, steps: 4 }],
          requirements: [check],
          cases: [{ name: "Slow", inputs: { [speed]: 1 } }],
        },
      });
      return { force, speed, power, check, extra, problem, threshold, supply };
    });
  const before = workspace.read();
  const read = (understanding, page = {}, additional = {}) =>
    call("inspect_canvas", {
      architecture: { problem, understanding, ...additional },
      ...page,
    }).architecture.understanding;
  const inspect = (understanding) =>
    workspace.architecture({ problem, understanding }).understanding;
  const map = inspect(true);
  assert.ok(Object.isFrozen(map.nodes));
  assert.deepEqual(map.goals, [power, supply]);
  assert.deepEqual(map.requirements, [check]);
  const driver = map.nodes.find((n) => n.id === speed);
  assert.ok(driver.axis);
  assert.deepEqual(
    new Set(map.nodes.find((n) => n.id === power).inputs),
    new Set([speed, force]),
  );
  assert.deepEqual(new Set(driver.impact), new Set([power, supply, check]));
  assert.deepEqual(driver.consumers, [power]);
  assert.ok(!map.nodes.some((n) => n.id === extra));
  assert.ok(map.groups.some((g) => g.members.includes(power)));
  const page = read(true, { offset: 1, limit: 1 });
  for (const key of ["nodes", "groups", "selectors"]) {
    assert.equal(page[key].pagination.total, map[key].length);
    assert.deepEqual(page[key].items, map[key].slice(1, 2));
  }
  const request = { input: speed, value: 3 };
  const trial = inspect(request);
  assert.deepEqual(
    trial.baseline.cases.map((c) => c.value),
    [10, 5],
  );
  assert.deepEqual(
    trial.probe.after.cases.map((c) => c.value),
    [15, 5],
  );
  assert.deepEqual(
    trial.probe.after.cases.map((c) => c.pass),
    [false, true],
  );
  assert.deepEqual(trial.probe.overriddenCases, ["Slow"]);
  assert.deepEqual(map.selectors, [
    { id: supply, kind: "min", cases: [[power], [power]] },
  ]);
  assert.deepEqual(trial.probe.selectors, [
    { id: supply, kind: "min", cases: [[threshold], [power]] },
  ]);
  const live = read(request);
  assert.deepEqual(live.probe.after, trial.probe.after);
  assert.deepEqual(live.nodes.items, trial.nodes);
  assert.ok(map.nodes.every((n) => n.preview === undefined));
  const output = trial.nodes.find((n) => n.id === power);
  assert.match(output.reading, /^10\b/);
  assert.match(output.preview, /^15\b/);
  assert.equal(trial.nodes.find((n) => n.id === check).preview, "Fail");
  assert.equal(trial.nodes.find((n) => n.id === force).preview, undefined);
  assert.deepEqual(live.selectors.items, map.selectors);
  assert.deepEqual(live.probe.selectors.items, trial.probe.selectors);
  for (const invalid of [
    false,
    null,
    {},
    { input: speed, value: "3" },
    { ...request, extra: true },
    ...["unknown", extra, power].map((input) => ({ ...request, input })),
  ]) {
    assert.throws(() => read(invalid));
    assert.throws(() => inspect(invalid));
  }
  for (const conflict of [
    { routes: [] },
    { scenario: "original" },
    { index: 0 },
    { synthesis: { budget: 1 } },
    { search: { budget: 1, maxArchitectures: 1 } },
  ]) {
    assert.throws(() => read(true, {}, conflict));
    assert.throws(() =>
      workspace.architecture({ problem, understanding: true, ...conflict }),
    );
  }
  const file = join(dir, "machine.manifold"),
    plan = join(dir, "probe.json");
  await writeFile(file, workspace.export());
  await writeFile(plan, JSON.stringify(request));
  const query = ["architecture", file, "--problem", problem];
  assert.deepEqual(runJson(cli, [...query, "--understand"]).understanding, map);
  assert.deepEqual(
    runJson(cli, [...query, "--probe", plan]).understanding,
    trial,
  );
  runJson(cli, [...query, "--understand", "--probe", plan], 2);
  runJson(cli, [...query, "--understand", "--index", "0"], 2);
  await writeFile(plan, "true");
  runJson(cli, [...query, "--probe", plan], 2);
  await writeFile(plan, JSON.stringify({ ...request, input: power }));
  runJson(cli, [...query, "--probe", plan], 2);
  assert.equal(workspace.read(), before);

  // A probe does not grant editing privileges. Replay with a guarded change.
  const proposal = call("prepare_edit", {
    explanation: "Check the proposed speed change.",
    batch: {
      expectedDocumentId: before.id,
      edits: [
        { operation: "updateEquation", region: speed, text: "speed = 3 m/s" },
      ],
    },
  });
  assert.equal(workspace.read(), before);
  assistant.apply(proposal.id);
  assert.deepEqual(read(true).baseline.cases, trial.probe.after.cases);
  workspace.undo(workspace.read().id);
  assert.deepEqual(read(true).baseline, map.baseline);
  console.log(
    "Automatic system understanding, paged discovery, probes, CLI parity, review and Undo passed.",
  );
} finally {
  assistant.end("trace");
  workspace.dispose();
  session.dispose();
  await rm(dir, { recursive: true, force: true });
}
