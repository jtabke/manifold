import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { discoveryStatus } from "../src/regions/savedDiscovery.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { createHeadlessWorkspace } from "manifold-canvas/headless";
import { editWorkspace } from "manifold-canvas/agent";

const batch = [
  { operation: "createEquation", text: "width = 2 m", as: "width" },
  { operation: "createEquation", text: "area = width^2", as: "area" },
  {
    operation: "saveEngineeringProblem",
    name: "Sizing",
    as: "sizing",
    space: {
      variables: [{ id: "$width", low: 1, high: 3, steps: 3 }],
      objective: { id: "$area", mode: "max" },
      requirements: [],
      cases: [],
    },
  },
  {
    operation: "saveDiscovery",
    problem: "$sizing",
    name: "Explore width",
    live: {
      inputs: { $width: 1.8 },
      free: ["$width"],
      objective: "$area",
      limits: { $area: 4 },
      budget: 32,
      stress: false,
    },
  },
];
const session = new RegionSession();
const assistant = createCanvasAssistant(session);
assistant.begin("discovery");
try {
  const call = (name, args = {}) => assistant.tool("discovery", name, args);
  const prepare = (...edits) =>
    call("prepare_edit", {
      explanation: "Save a discovery for replay.",
      batch: { expectedDocumentId: session.document.id, edits },
    });
  const inspect = () =>
    call("inspect_canvas", { problems: true }).problems.items[0];
  const caps = call("capabilities");
  for (const command of ["saveDiscovery", "removeDiscovery"]) {
    assert(caps.canvas.investigations.problems.includes(command));
    assert(
      caps.editSchema.properties.edits.items.oneOf.some(
        (d) => d.properties.operation.const === command,
      ),
    );
  }
  const proposal = prepare(...batch);
  assert.match(
    assistantReviewChanges(proposal).find(
      (c) => c.kind === "engineering problem",
    ).after,
    /Explore width/,
  );
  assert.equal(session.state.problems, undefined);
  assistant.apply(proposal.id);
  const {
    id: problem,
    space,
    discoveries: [entry],
  } = inspect();
  const { id, live } = entry;
  const width = space.variables[0].id;
  const area = space.objective.id;
  assert.equal(entry.status, "ready");
  assert.deepEqual(live.free, [width]);
  assert.deepEqual(live.inputs, { [width]: 1.8 });
  assert.deepEqual(live.limits, { [area]: 4 });
  assert.equal(live.objective, area);
  const replay = call("inspect_canvas", {
    designExplorer: { problem, live },
  }).designExplorer;
  assert.equal(replay.live.point.scores[0], 9);
  const loaded = (await decodeWorkspace(archive(session.native()))).page;
  const saved = loaded.problems[0];
  assert.equal(
    discoveryStatus(loaded, saved, saved.discoveries[0]).status,
    "ready",
  );
  const bad = structuredClone(loaded);
  bad.problems[0].discoveries[0].live.unknown = true;
  assert.throws(() => validateWorkspaceData(bad, []));

  const save = {
    operation: "saveDiscovery",
    problem,
    id,
    name: "Updated",
    live,
  };
  const remove = { operation: "removeDiscovery", problem, id };
  const start = session.state;
  for (const invalid of [
    { ...save, id: "missing" },
    { ...remove, id: "missing" },
    { ...save, problem: "missing" },
    { ...save, name: " " },
    { ...save, live: { ...live, stress: true } },
    { ...save, live: { ...live, inputs: { [width]: 4 } } },
    { ...save, live: { ...live, free: ["missing"] } },
    { ...save, live: { ...live, limits: { [width]: 5 } } },
    { ...save, live: { ...live, unknown: true } },
    { ...save, live: { ...live, budget: 1e6 } },
  ])
    assert.throws(() => prepare(invalid));
  assert.equal(session.state, start);
  assistant.apply(prepare(save).id);
  assert.equal(inspect().discoveries[0].name, "Updated");
  assert.equal(inspect().discoveries[0].id, id);
  assistant.apply(prepare(remove).id);
  assert.equal(inspect().discoveries, undefined);
  session.undo();
  assert.equal(inspect().discoveries[0].id, id);

  session.move(area, { x: 500, y: 60 });
  assert.equal(inspect().discoveries[0].status, "ready");
  const stress = {
    ranges: [{ input: width, low: -0.1, high: 0.1 }],
    seed: 5,
    samples: 4,
    corners: true,
  };
  saveEngineeringProblem(session, {
    id: problem,
    name: "Sizing",
    space,
    stress,
  });
  const stressed = { ...live, stress: true };
  assistant.apply(prepare({ ...save, live: stressed }).id);
  assert.equal(inspect().discoveries[0].status, "ready");
  assert.equal(inspect().discoveries[0].live.stress, true);
  saveEngineeringProblem(session, {
    id: problem,
    name: "Sizing",
    space,
    stress: { ...stress, seed: 6 },
  });
  assert.equal(inspect().discoveries[0].status, "stale");
  saveEngineeringProblem(session, { id: problem, name: "Sizing", space });
  assert.equal(inspect().discoveries[0].status, "unavailable");
  assistant.apply(prepare(save).id);
  assert.equal(inspect().discoveries[0].status, "ready");
  session.write(area, "area = 2*width^2");
  assert.equal(inspect().discoveries[0].status, "stale");
  assert.equal(
    call("inspect_canvas", { designExplorer: { problem, live } }).designExplorer
      .live.point.scores[0],
    18,
  );
  saveEngineeringProblem(session, {
    id: problem,
    name: "Sizing",
    space: { ...space, variables: [{ id: width, low: 2, high: 3, steps: 2 }] },
  });
  assert.equal(inspect().discoveries[0].status, "unavailable");
  assert.throws(() => prepare(save));
  const recovered = (await decodeWorkspace(archive(session.native()))).page;
  assert.deepEqual(recovered.problems[0].discoveries[0].live, live);
} finally {
  session.dispose();
}

const workspace = createHeadlessWorkspace();
try {
  const edit = (edits) =>
    editWorkspace(workspace, {
      edits,
      expectedDocumentId: workspace.read().id,
    });
  edit(batch);
  const problem = workspace.designSpace().problems[0];
  const [entry] = problem.discoveries;
  assert.equal(entry.status, "ready");
  const before = workspace.read().id;
  const remove = {
    operation: "removeDiscovery",
    problem: problem.id,
    id: entry.id,
  };
  assert.throws(() => edit([remove, remove]));
  assert.equal(workspace.read().id, before);
  edit([remove]);
  assert.equal(workspace.designSpace().problems[0].discoveries, undefined);
  workspace.undo(workspace.read().id);
  assert.equal(workspace.designSpace().problems[0].discoveries[0].id, entry.id);
} finally {
  workspace.dispose();
}
console.log(
  "Discovery memory: agent, aliases, review, replay, invalidation, recovery, deletion and Undo passed.",
);

// A branch can bring upstream assumptions into the same live search without
// mutating the original study or losing the saved request.
{
  const s = new RegionSession();
  const agent = createCanvasAssistant(s);
  agent.begin("branch");
  const read = (designExplorer) =>
    agent.tool("branch", "inspect_canvas", { designExplorer }).designExplorer;
  const propose = (...edits) =>
    agent.tool("branch", "prepare_edit", {
      explanation: "Review omitted assumptions.",
      batch: { expectedDocumentId: s.document.id, edits },
    });
  try {
    const created = propose(
      batch[0],
      { operation: "createEquation", text: "height = 3 m", as: "height" },
      { operation: "createEquation", text: "area = width*height", as: "area" },
      batch[2],
    );
    agent.apply(created.id);
    const before = s.state;
    const original = before.problems[0];
    const { liveRequest, omittedInputs } = read({
      problem: original.id,
      live: true,
    });
    assert.deepEqual(
      omittedInputs.map((a) => a.name),
      ["height"],
    );
    const [axis] = omittedInputs;
    const { dimensions, ...base } = original.space;
    const branch = (high) =>
      propose(
        {
          operation: "saveEngineeringProblem",
          as: "wider",
          name: "More options",
          space: {
            ...base,
            variables: [
              ...base.variables,
              { id: axis.id, low: axis.low, high, steps: 3 },
            ],
          },
        },
        {
          operation: "saveDiscovery",
          name: "Both",
          problem: "$wider",
          live: {
            ...liveRequest,
            inputs: { ...liveRequest.inputs, [axis.id]: axis.value },
          },
        },
      );
    assert.throws(() => branch(axis.low));
    assert.equal(s.state, before);
    agent.apply(branch(axis.high).id);
    const saved = s.state.problems.at(-1);
    assert.deepEqual(read({ problem: saved.id, live: true }).omittedInputs, []);
    assert.equal(
      read({
        problem: saved.id,
        live: saved.discoveries[0].live,
        discovery: true,
      }).discovery.tested.length,
      2,
    );
    s.undo();
    assert.deepEqual(s.state, before);
  } finally {
    agent.end("branch");
    s.dispose();
  }
}
