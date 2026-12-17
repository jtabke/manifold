import assert from "node:assert/strict";
import { placeCanvasView } from "../src/regions/canvasSearchEdits.ts";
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

// A saved view is part of its discovery. Personal session state is optional.
{
  const s = new RegionSession();
  const agent = createCanvasAssistant(s);
  agent.begin("view");
  const call = (name, args = {}) => agent.tool("view", name, args);
  const prepare = (...edits) =>
    call("prepare_edit", {
      explanation: "Branch from the current width study.",
      batch: { expectedDocumentId: s.document.id, edits },
    });
  const problems = () =>
    call("inspect_canvas", { problems: true }).problems.items;
  try {
    const caps = call("capabilities");
    const schema = caps.canvas.investigations.discoveryViewSchema;
    assert.deepEqual(schema.required, ["order", "focus"]);
    assert.deepEqual(
      caps.editSchema.properties.edits.items.oneOf.find(
        (d) => d.properties.operation.const === "saveDiscovery",
      ).properties.view,
      schema,
    );
    agent.apply(prepare(...batch).id);
    const source = problems()[0];
    const prior = source.discoveries[0];
    const width = source.space.variables[0].id;
    const parent = { problem: source.id, entry: prior.id, live: prior.live };
    const view = {
      order: [width],
      focus: { [width]: { low: 1.4, high: 2 } },
      pin: { [width]: 2.4 },
      parent,
      paused: true,
    };
    const live = { ...prior.live, free: [] };
    const op = {
      operation: "saveDiscovery",
      problem: "$branch",
      name: "Variant",
      live,
      view,
    };
    const proposal = prepare(
      {
        operation: "saveEngineeringProblem",
        name: "Width fork",
        space: source.space,
        as: "branch",
      },
      op,
    );
    assert.match(
      assistantReviewChanges(proposal).find(
        (c) => c.kind === "engineering problem",
      ).after,
      /Scan paused/,
    );
    agent.apply(proposal.id);
    const child = () => problems()[1].discoveries[0];
    assert.equal(child().status, "ready");
    assert.deepEqual(child().view, view);
    const look = call("inspect_canvas", {
      designExplorer: { problem: problems()[1].id, live, discovery: true },
    }).designExplorer.exploration;
    assert.equal(look.branches.length, 2);
    const replay = look.branches.find((d) => d.entry === child().id).replay;
    assert.equal(replay.problem, source.id);
    assert.deepEqual(replay.live.inputs, live.inputs);
    assert.equal(
      call("inspect_canvas", { designExplorer: replay }).designExplorer.live
        .evaluations,
      1,
    );
    const loaded = (await decodeWorkspace(archive(s.native()))).page;
    assert.deepEqual(loaded.problems[1].discoveries[0].view, view);
    const bad = structuredClone(loaded);
    bad.problems[1].discoveries[0].view.order = [];
    assert.throws(() => validateWorkspaceData(bad, []));
    const update = { ...op, problem: problems()[1].id, id: child().id };
    const unchanged = s.state;
    for (const change of [
      { extra: true },
      { paused: 1 },
      { order: [] },
      { order: [width, width] },
      { order: ["unknown"] },
      { focus: null },
      { focus: { [width]: { low: 1, high: 1 } } },
      { focus: { [width]: { low: 0, high: 2 } } },
      { focus: { unknown: { low: 1, high: 2 } } },
      { pin: {} },
      { pin: { [width]: 4 } },
      { pin: { unknown: 2 } },
      { parent: { ...parent, problem: "problem-missing" } },
      { parent: { ...parent, entry: child().id } },
      { parent: { ...parent, problem: update.problem, entry: update.id } },
      { parent: { ...parent, live: { ...live, inputs: { [width]: 4 } } } },
    ])
      assert.throws(() => prepare({ ...update, view: { ...view, ...change } }));
    assert.equal(s.state, unchanged);

    // Source edits change the comparison. Removing it does not strand the child.
    agent.apply(
      prepare({
        operation: "saveDiscovery",
        id: prior.id,
        problem: source.id,
        name: prior.name,
        live,
      }).id,
    );
    assert.equal(child().status, "stale");
    s.undo();
    assert.equal(child().status, "ready");
    agent.apply(
      prepare({
        operation: "removeDiscovery",
        problem: source.id,
        id: prior.id,
      }).id,
    );
    assert.equal(child().status, "stale");
    agent.apply(prepare({ ...update, name: "Retained" }).id);
    assert.equal(child().status, "stale");
    const restored = (await decodeWorkspace(archive(s.native()))).page;
    assert.deepEqual(restored.problems[1].discoveries[0].view.parent, parent);
    assert.throws(() =>
      prepare({ ...update, view: { ...view, parent: { ...parent, live } } }),
    );
    const { view: ignored, ...cleared } = update;
    agent.apply(prepare(cleared).id);
    assert.equal(child().view, undefined);
    assert.equal(child().status, "ready");
    s.undo();
    assert.deepEqual(child().view, view);
  } finally {
    agent.end("view");
    s.dispose();
  }
}

{
  const w = createHeadlessWorkspace();
  try {
    const save = batch.at(-1);
    const view = {
      order: ["$width"],
      focus: { $width: { low: 1.3, high: 2.5 } },
      pin: { $width: 1.4 },
      parent: { problem: "$sizing", live: save.live },
    };
    const edit = (edits) =>
      editWorkspace(w, { edits, expectedDocumentId: w.read().id });
    const before = w.read().id;
    assert.throws(() =>
      edit([
        ...batch.slice(0, -1),
        { ...save, view: { ...view, pin: { $width: 7 } } },
      ]),
    );
    assert.equal(w.read().id, before);
    edit([...batch.slice(0, -1), { ...save, view }]);
    const problem = w.designSpace().problems[0],
      saved = problem.discoveries[0];
    const width = problem.space.variables[0].id;
    assert.deepEqual(saved.view, {
      order: [width],
      focus: { [width]: { low: 1.3, high: 2.5 } },
      pin: { [width]: 1.4 },
      parent: { problem: problem.id, live: saved.live },
    });
    w.saveDiscovery(
      {
        problem: problem.id,
        id: saved.id,
        name: saved.name,
        live: saved.live,
        view: { ...saved.view, paused: true },
      },
      w.read().id,
    );
    assert(w.designSpace().problems[0].discoveries[0].view.paused);
  } finally {
    w.dispose();
  }
}

// Complete a hand-arranged grid without overwriting an occupied slot.
{
  const size = { width: 642, height: 475 };
  const source = { id: "a", x: 36, y: 30, ...size };
  const frames = [
    source,
    { ...source, id: "b", x: 702 },
    { ...source, id: "c", y: 530 },
  ];
  const corner = { x: 702, y: 530 };
  assert.deepEqual(placeCanvasView(frames, size, "a", source), corner);
  assert.deepEqual(
    placeCanvasView(
      [...frames, { ...source, id: "d", ...corner }],
      size,
      "a",
      source,
    ),
    { x: 718, y: 1045 },
  );
}

// An on-canvas search follows a problem or one of its branches without storing results.
{
  const s = new RegionSession();
  const a = createCanvasAssistant(s);
  a.begin("card");
  const call = (tool, args = {}) => a.tool("card", tool, args);
  const prepare = (...edits) =>
    call("prepare_edit", {
      explanation: "Compare a saved search with worksheet values.",
      batch: { expectedDocumentId: s.document.id, edits },
    });
  const view = {
    title: "Sizing",
    width: 940,
    height: 480,
    columns: 2,
    panels: [
      { id: "current", kind: "search", source: "$sizing" },
      { id: "branch", kind: "search", source: "$sizing", entry: "$found" },
    ],
  };
  const edits = [
    ...batch.slice(0, -1),
    { ...batch.at(-1), as: "found" },
    { operation: "createLiveView", view, as: "card" },
  ];
  try {
    const caps = call("capabilities");
    assert.match(caps.canvas.liveViews.search, /designExplorer/);
    const schema = caps.editSchema.properties.edits.items.oneOf.find(
      (rule) => rule.properties.operation.const === "createLiveView",
    );
    assert(
      schema.properties.view.properties.panels.items.oneOf.some(
        (p) => p.properties.kind.enum.includes("search") && p.properties.entry,
      ),
    );
    assert.throws(() =>
      prepare(...edits.slice(0, -1), {
        operation: "createLiveView",
        view: { ...view, panels: [{ ...view.panels[1], entry: "$unknown" }] },
      }),
    );
    assert.equal(s.state.problems, undefined);
    const proposal = prepare(...edits);
    assert.match(
      assistantReviewChanges(proposal).find((c) => c.kind === "live view")
        .after,
      /Explore width/,
    );
    a.apply(proposal.id);
    const problem = s.state.problems[0];
    const entry = problem.discoveries[0];
    const card = call("inspect_canvas").liveViews.find(
      (card) => card.title === view.title,
    );
    assert.deepEqual(card.sourceIds, [problem.id]);
    const inspect = (panel = "branch") =>
      call("inspect_canvas", { liveView: { id: card.id, panel } }).liveView;
    const branch = inspect();
    const probe = (panel, coordinates) =>
      call("inspect_canvas", { liveView: { id: card.id, panel, coordinates } })
        .liveView;
    assert.deepEqual(branch.search.coordinates, {});
    assert.throws(() => probe("branch", entry.live.inputs));
    const preview = probe("current", entry.live.inputs);
    assert.deepEqual(preview.search.coordinates, entry.live.inputs);
    assert.deepEqual(
      preview.inspect.args.designExplorer.live.inputs,
      entry.live.inputs,
    );
    assert.equal(branch.search.status, "ready");
    assert.deepEqual(branch.search.entry, entry);
    assert.deepEqual(branch.inspect.args.designExplorer, {
      problem: problem.id,
      live: entry.live,
      discovery: true,
    });
    assert.equal(
      call(branch.inspect.tool, branch.inspect.args).designExplorer.discovery
        .tested.length,
      1,
    );
    const width = problem.space.variables[0].id;
    assert.equal(
      inspect("current").inspect.args.designExplorer.live.inputs[width],
      2,
    );
    assert.match(caps.canvas.liveViews.search, /branchSearch/);
    const branchRule = caps.editSchema.properties.edits.items.oneOf.find(
      (r) => r.properties.operation.const === "branchSearch",
    );
    assert(branchRule.properties.live && branchRule.properties.space);
    const alternative = {
      operation: "branchSearch",
      id: card.id,
      panel: "branch",
      name: "Relax width",
      space: {
        ...problem.space,
        variables: [{ ...problem.space.variables[0], high: 4 }],
      },
      live: { ...entry.live, inputs: { [width]: 3.5 }, free: [] },
      as: "next",
    };
    const before = s.state;
    for (const invalid of [
      { panel: "missing" },
      { id: width },
      { space: null },
      { space: problem.space },
      { live: { ...entry.live, free: ["bad"] } },
      { limits: { [width]: 4 } },
      { name: "" },
      { parent: {} },
      { at: { x: 10 } },
      { at: { x: NaN, y: 20 } },
      { at: { x: 10, y: 20, z: 30 } },
    ])
      assert.throws(() => prepare({ ...alternative, ...invalid }));
    // Explicit spatial coordinates match Alt+Drag branch peeling.
    assert.match(caps.canvas.workspaceModes, /canvasLens.*minimap/);
    const placedAt = prepare({ ...alternative, at: { x: 920, y: 310 } });
    a.apply(placedAt.id);
    const placedRegion = s.state.regions.at(-1);
    assert.deepEqual(s.state.layout[placedRegion.id], { x: 920, y: 310 });
    s.undo();
    assert.deepEqual(s.state, before);
    const proposed = prepare(alternative);
    assert.deepEqual(s.state, before);
    const review = assistantReviewChanges(proposed);
    assert(
      review.some(
        (c) => c.kind === "live view" && c.after.includes("Relax width"),
      ),
    );
    a.apply(proposed.id);
    const child = s.state.problems[1];
    const created = s.state.regions.at(-1);
    assert.equal(created.liveView.panels[0].source, child.id);
    assert.deepEqual(child.discoveries[0].view.parent, {
      problem: problem.id,
      entry: entry.id,
      live: entry.live,
    });
    assert.deepEqual(child.discoveries[0].live, alternative.live);
    assert.deepEqual(s.state.problems[0], problem);
    assert.deepEqual(s.state.layout[created.id], {
      x: s.state.layout[card.id].x + view.width + 40,
      y: s.state.layout[card.id].y,
    });
    const placed = call("inspect_canvas", {
      liveView: { id: created.id, panel: created.liveView.panels[0].id },
    }).liveView;
    assert.equal(placed.search.status, "ready");
    assert.deepEqual(placed.search.coordinates, alternative.live.inputs);
    s.undo();
    assert.deepEqual(s.state, before);
    const stored = branch.view;
    const panel = stored.panels[1];
    const replace = (panels) => ({
      operation: "setLiveView",
      id: card.id,
      view: { ...stored, panels },
    });
    for (const change of [
      { entry: "discovery-absent" },
      { entry: 1 },
      { source: "problem-absent" },
      { kind: "value" },
      { live: entry.live },
    ])
      assert.throws(() => prepare(replace([{ ...panel, ...change }])));
    assert.throws(() =>
      prepare({
        ...batch.at(-1),
        problem: problem.id,
        live: entry.live,
        id: entry.id,
        as: "invalid",
      }),
    );
    const [copy] = s.duplicateRegions([card.id], {});
    assert.deepEqual(
      s.state.regions.find((r) => r.id === copy).liveView,
      stored,
    );
    s.undo();
    s.write(problem.space.objective.id, "area = 2*width^2");
    assert.equal(inspect().search.status, "stale");
    s.undo();
    a.apply(
      prepare({
        operation: "removeDiscovery",
        problem: problem.id,
        id: entry.id,
      }).id,
    );
    assert.equal(inspect().search.status, "unavailable");
    assert.throws(() => probe("branch", entry.live.inputs));
    assert.equal(inspect().inspect, undefined);
    const recovered = (await decodeWorkspace(archive(s.native()))).page;
    assert.deepEqual(
      recovered.regions.find((r) => r.id === card.id).liveView,
      stored,
    );
    s.undo();
    assert.equal(inspect().search.status, "ready");
    a.apply(
      prepare({ operation: "removeEngineeringProblem", id: problem.id }).id,
    );
    assert.equal(inspect("current").search.status, "unavailable");
    s.setLiveView(card.id, { ...stored, width: 960 });
    await decodeWorkspace(archive(s.native()));
    s.undo();
    s.undo();
    a.apply(prepare(replace([{ ...stored.panels[0], id: "branch" }])).id);
    assert.equal(inspect().search.entry, undefined);
  } finally {
    a.end("card");
    s.dispose();
  }
  const w = createHeadlessWorkspace();
  const edit = (edits) =>
    editWorkspace(w, { expectedDocumentId: w.read().id, edits });
  try {
    const { aliases } = edit(edits);
    const saved = w.designSpace().designViews[0];
    assert.equal(saved.id, aliases.card);
    assert.equal(saved.view.panels[1].source, aliases.sizing);
    assert.equal(saved.view.panels[1].entry, aliases.found);
    assert.deepEqual(
      w.worksheet().liveViews.find((r) => r.id === aliases.card).view,
      saved.view,
    );
    const fork = {
      operation: "branchSearch",
      id: aliases.card,
      panel: "current",
      name: "Sibling",
      limits: { [aliases.area]: 5 },
      as: "second",
    };
    const start = w.read().id;
    assert.throws(() =>
      edit([fork, { ...fork, as: "third", panel: "missing" }]),
    );
    assert.equal(w.read().id, start);
    const placed = edit([fork]).aliases.second;
    assert.equal(w.designSpace().designViews[1].id, placed);
    assert.deepEqual(
      w.designSpace().problems[1].discoveries[0].live.limits,
      fork.limits,
    );
    w.undo(w.read().id);
    assert.deepEqual(w.designSpace().designViews, [saved]);
    const change = {
      operation: "setLiveView",
      id: aliases.card,
      view: { ...saved.view, panels: [saved.view.panels[0]] },
    };
    const before = w.read().id;
    assert.throws(() => edit([change, { ...change, view }]));
    assert.equal(w.read().id, before);
    assert.throws(() =>
      edit([
        {
          ...change,
          preserveSelection: true,
          view: { ...change.view, selection: [] },
        },
      ]),
    );
    edit([{ ...change, preserveSelection: true }]);
    assert.deepEqual(w.designSpace().designViews[0].view, change.view);
    w.undo(w.read().id);
    assert.deepEqual(w.designSpace().designViews[0], saved);
  } finally {
    w.dispose();
  }
}
