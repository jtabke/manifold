import assert from "node:assert/strict";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { RegionSession } from "../src/regions/document.ts";
import {
  activeExploration,
  explorationRange,
} from "../src/regions/assistantExploration.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
try {
  const [
    supply,
    resistance,
    current,
    power,
    check,
    width,
    thermal,
    gap,
    area,
    delta,
    edge,
  ] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
    "width = 3 mm",
    "thermal = 25 degC",
    "ratio = 1 V / (supply - 16 V)",
    "area = width * width",
    "delta = thermal - 10 degC",
    "edge = 1 mm / (width - 1 mm * delta / (1 K))",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const plot = session.addPlot(power, supply);
  session.createModelFromPlot(plot, { name: "Heater" });
  const doc = session.document;
  assistant.begin("sweep", "read-only");
  const inspect = (exploration) =>
    assistant.tool("sweep", "inspect_canvas", { exploration }).exploration;
  assert.match(
    assistant.tool("sweep", "capabilities", {}).canvas.exploration,
    /inspect_canvas.*trial\.rows.*attention\.workspaceStyle/,
  );
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties.exploration;
  assert.deepEqual(schema.required, ["input", "low", "high"]);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.fromScenario.type, "string");
  const targetSchema = mcpTools.find((t) => t.name === "inspect_canvas")
    .inputSchema.properties.trialTarget;
  assert.deepEqual(targetSchema.required, ["output"]);
  assert.equal(targetSchema.additionalProperties, false);
  assert.equal(targetSchema.properties.inputs.minItems, 1);
  assert.equal(targetSchema.properties.near.type, "number");
  assert.deepEqual(targetSchema.properties.inputs.items.required, [
    "input",
    "low",
    "high",
  ]);
  assert.equal(
    targetSchema.properties.inputs.items.additionalProperties,
    false,
  );
  assert.match(
    assistant.tool("sweep", "capabilities", {}).canvas.trialTarget,
    /trialTarget.*drivers.*pull.*near.*attention.trialTarget.*exploration/,
  );
  const jointSchema = mcpTools.find((t) => t.name === "inspect_canvas")
    .inputSchema.properties.jointTarget;
  assert.deepEqual(jointSchema.required, ["goals", "inputs"]);
  assert.equal(jointSchema.additionalProperties, false);
  assert.equal(jointSchema.properties.tradeoffs.const, true);
  assert.deepEqual(
    jointSchema.properties.inputs,
    targetSchema.properties.inputs,
  );
  const goalList = jointSchema.properties.goals;
  assert.equal(goalList.minItems, 1);
  assert.deepEqual(goalList.items.required, ["output", "target"]);
  assert.equal(goalList.items.additionalProperties, false);
  assert.equal(goalList.items.properties.tolerance.exclusiveMinimum, 0);
  assert.deepEqual(goalList.items.properties.mode.enum, [
    "target",
    "atLeast",
    "atMost",
  ]);
  const searches = jointSchema.properties.study;
  assert.deepEqual(searches.required, ["plot", "cases"]);
  assert.equal(searches.additionalProperties, false);
  assert.deepEqual(searches.properties.cases.items, {
    type: "integer",
    minimum: 0,
  });
  assert.equal(searches.properties.cases.uniqueItems, true);
  assert.equal(searches.properties.cases.minItems, 1);
  const discoverySchema = mcpTools.find((t) => t.name === "inspect_canvas")
    .inputSchema.properties.jointTargetInputs;
  assert.deepEqual(discoverySchema.required, ["outputs"]);
  assert.equal(discoverySchema.additionalProperties, false);
  assert.equal(discoverySchema.properties.outputs.uniqueItems, true);
  const sensitivitySchema = mcpTools.find((t) => t.name === "inspect_canvas")
    .inputSchema.properties.jointSensitivity;
  assert.deepEqual(sensitivitySchema.required, ["goals", "inputs", "groups"]);
  assert.ok(!Object.hasOwn(sensitivitySchema.properties, "tradeoffs"));
  assert.equal(sensitivitySchema.additionalProperties, false);
  assert.equal(sensitivitySchema.properties.groups.minItems, 1);
  assert.equal(sensitivitySchema.properties.groups.uniqueItems, true);
  assert.deepEqual(
    sensitivitySchema.properties.groups.items,
    jointSchema.properties.inputs,
  );
  for (const key of ["goals", "inputs", "study"])
    assert.deepEqual(
      sensitivitySchema.properties[key],
      jointSchema.properties[key],
    );
  const boundarySchema = mcpTools.find((t) => t.name === "inspect_canvas")
    .inputSchema.properties.jointBoundary;
  assert.deepEqual(boundarySchema.required, ["goals", "inputs", "axis"]);
  assert.ok(!Object.hasOwn(boundarySchema.properties, "tradeoffs"));
  assert.equal(boundarySchema.additionalProperties, false);
  assert.equal(boundarySchema.properties.inputs.minItems, 2);
  assert.deepEqual(
    boundarySchema.properties.inputs.items,
    jointSchema.properties.inputs.items,
  );
  assert.deepEqual(boundarySchema.properties.goals, goalList);
  assert.deepEqual(boundarySchema.properties.study, searches);
  assert.equal(boundarySchema.properties.axis.type, "string");
  assert.equal(boundarySchema.properties.samples.type, "integer");
  assert.equal(boundarySchema.properties.samples.minimum, 2);
  assert.equal(boundarySchema.properties.samples.maximum, 100);
  const caps = assistant.tool("sweep", "capabilities", {}).canvas;
  assert.match(
    caps.jointBoundary,
    /jointTargetInputs.*axis.*attention\.jointBoundary.*attention\.boundaryPoint.*necessary.*points.*matched/,
  );
  assert.match(caps.jointTarget, /necessary/);
  assert.match(
    caps.jointSensitivity,
    /jointTargetInputs.*groups.*attention.jointSensitivity.*baseline.*movement.*probes/,
  );
  assert.match(caps.jointTargetInputs, /items.*drives.*xray/);
  assert.match(caps.jointTarget, /atLeast.*atMost.*study.cases.*cases.*pass/);
  assert.match(
    assistant.tool("sweep", "capabilities", {}).canvas.jointTarget,
    /jointTarget.*trialTarget.*attention.jointTarget.*matched.*keepInputs/,
  );
  const shelf = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties.candidates;
  assert.deepEqual(shelf.required, ["ids"]);
  assert.equal(shelf.properties.ids.uniqueItems, true);
  assert.equal(shelf.properties.ids.minItems, 1);
  assert.equal(shelf.additionalProperties, false);
  const goals = shelf.properties.tradeSpace;
  assert.deepEqual(goals.required, ["x", "y", "xMode", "yMode"]);
  assert.deepEqual(goals.properties.xMode.enum, ["min", "max"]);
  assert.deepEqual(goals.properties.yMode.enum, ["min", "max"]);
  assert.equal(goals.additionalProperties, false);
  const caseScope = goals.properties.scope;
  assert.deepEqual(caseScope.required, ["plot", "caseIndex"]);
  assert.equal(caseScope.additionalProperties, false);
  assert.deepEqual(caseScope.properties.caseIndex.anyOf, [
    { type: "integer", minimum: 0 },
    { const: "all" },
  ]);
  assert.equal(goals.properties.check.type, "string");
  const robustnessSchema = shelf.properties.robustness;
  const optimizeSchema = shelf.properties.robustSearch;
  assert.deepEqual(optimizeSchema.required, [
    ...robustnessSchema.required,
    "from",
    "inputs",
  ]);
  assert.equal(optimizeSchema.properties.from.type, "string");
  assert.deepEqual(
    optimizeSchema.properties.inputs.items,
    jointSchema.properties.inputs.items,
  );
  assert.equal(optimizeSchema.properties.inputs.minItems, 1);
  assert.equal(optimizeSchema.additionalProperties, false);
  for (const [key, field] of Object.entries(robustnessSchema.properties))
    assert.deepEqual(optimizeSchema.properties[key], field);
  assert.match(
    caps.robustSearch,
    /candidates\.robustSearch.*robustnessInputs.*attention\.candidateShelf\.robustSearch.*contributions.*exploration.*keepInputs/,
  );
  const crossoverSchema = shelf.properties.crossover;
  assert.deepEqual(shelf.properties.crossoverOptions.required, [
    "plot",
    "output",
  ]);
  assert.equal(crossoverSchema.additionalProperties, false);
  assert.deepEqual(shelf.properties.crossoverPoint.required, [
    "design",
    "value",
  ]);
  assert.equal(crossoverSchema.properties.pair.uniqueItems, true);
  assert.equal(crossoverSchema.properties.pair.minItems, 2);
  assert.equal(crossoverSchema.properties.pair.maxItems, 2);
  assert.deepEqual(crossoverSchema.properties.mode.enum, ["min", "max"]);
  assert.equal(crossoverSchema.properties.target.type, "number");
  assert.match(
    caps.crossover,
    /crossoverOptions.*candidates.crossover.*attention.candidateShelf.crossover.*points.items.*events.items.*fromScenario.*saveInvestigation/,
  );
  for (const name of ["interactions", "combinations"]) {
    assert.deepEqual(shelf.properties[name].required, [
      "plot",
      "caseIndex",
      "pair",
      "output",
      "mode",
    ]);
    assert.equal(shelf.properties[name].additionalProperties, false);
  }
  assert.deepEqual(crossoverSchema.properties.second.required, [
    "input",
    "low",
    "high",
    "unit",
    "samples",
  ]);
  assert.deepEqual(crossoverSchema.properties.held.items.required, [
    "input",
    "value",
    "unit",
  ]);
  assert.equal(shelf.properties.crossoverPoint.properties.y.type, "number");
  assert.match(
    caps.interactions,
    /candidates.interactions.*candidates.combinations.*verifiedSubsets.*crossoverPoint.*crossoverY/,
  );
  const assumptionSchema = shelf.properties.assumptionDiscovery;
  assert.deepEqual(assumptionSchema.required, [
    ...optimizeSchema.required,
    "expansion",
  ]);
  assert.equal(assumptionSchema.additionalProperties, false);
  assert.equal(assumptionSchema.properties.expansion.exclusiveMinimum, 0);
  for (const [key, field] of Object.entries(optimizeSchema.properties))
    assert.deepEqual(assumptionSchema.properties[key], field);
  assert.match(
    caps.assumptionDiscovery,
    /candidates\.assumptionDiscovery.*expansion.*attention\.candidateShelf\.assumptionDiscovery.*reference.*alternatives\.items.*measurements\.items.*partial.*exploration.*keepInputs/,
  );
  assert.match(
    caps.investigations.saved,
    /investigations:true.*investigationId.*saveInvestigation.*removeInvestigation/,
  );
  const inspection = mcpTools.find(
    (t) => t.name === "inspect_canvas",
  ).inputSchema;
  assert.equal(inspection.properties.investigations.const, true);
  assert.equal(inspection.properties.investigation.type, "string");
  const operations = assistant.tool("sweep", "capabilities", {}).editSchema
    .properties.edits.items.oneOf;
  const operation = (name) =>
    operations.find((d) => d.properties.operation.const === name);
  const saveSchema = operation("saveInvestigation");
  assert.deepEqual(saveSchema.required, [
    "operation",
    "name",
    "ids",
    "request",
  ]);
  assert.deepEqual(saveSchema.properties.request.anyOf, [
    robustnessSchema,
    optimizeSchema,
    assumptionSchema,
    crossoverSchema,
  ]);
  assert.equal(
    saveSchema.properties.request.properties.pair.items.not.const,
    "trial",
  );
  assert.equal(
    saveSchema.properties.request.not.properties.from.const,
    "trial",
  );
  assert.equal(saveSchema.additionalProperties, false);
  assert.deepEqual(operation("removeInvestigation").required, [
    "operation",
    "id",
  ]);
  assert.deepEqual(shelf.properties.robustnessInputs.required, ["plot"]);
  assert.equal(
    shelf.properties.robustnessInputs.properties.output.type,
    "string",
  );
  assert.equal(robustnessSchema.properties.corners.type, "boolean");
  assert.match(caps.candidateRobustness, /corners:true.*corners.worst/);
  assert.deepEqual(robustnessSchema.required, [
    "plot",
    "caseIndex",
    "ranges",
    "samples",
    "seed",
  ]);
  assert.deepEqual(
    robustnessSchema.properties.caseIndex,
    caseScope.properties.caseIndex,
  );
  assert.deepEqual(robustnessSchema.properties.target.properties.mode.enum, [
    "atLeast",
    "atMost",
  ]);
  assert.equal(
    robustnessSchema.properties.ranges.items.properties.low.maximum,
    0,
  );
  assert.equal(
    robustnessSchema.properties.ranges.items.properties.high.minimum,
    0,
  );
  for (const schema of [
    shelf.properties.robustnessInputs,
    robustnessSchema,
    robustnessSchema.properties.target,
    robustnessSchema.properties.ranges.items,
  ])
    assert.equal(schema.additionalProperties, false);
  assert.match(
    caps.candidateRobustness,
    /candidates\.robustnessInputs.*ranges.*attention\.candidateShelf\.robustness.*drivers.*flips/,
  );
  assert.match(
    assistant.tool("sweep", "capabilities", {}).canvas.designScenarios,
    /candidates\.studies.*tradeSpace\.scope.*tradeSpace\.check.*tradeSpace\.drivers/,
  );
  assert.match(
    assistant.tool("sweep", "capabilities", {}).canvas.designScenarios,
    /candidateShelf.*candidates\.metrics\.items.*candidates\.tradeSpace.*dominatedBy.*frontier.*fromScenario.*keepInputs/,
  );
  assert.equal(schema.properties.value.type, "number");
  assert.equal(schema.properties.reference.type, "number");
  assert.deepEqual(schema.properties.others.items.required, ["input", "value"]);
  assert.equal(schema.properties.others.items.additionalProperties, false);
  assert.match(
    assistant.tool("sweep", "capabilities", {}).canvas.exploration,
    /others.*saveScenario/,
  );
  const tools = canvasTools(() => {}, { permissions: "read-only" });
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .exploration,
    schema,
  );
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .candidates,
    shelf,
  );
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .trialTarget,
    targetSchema,
  );
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .jointTarget,
    jointSchema,
  );
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .jointTargetInputs,
    discoverySchema,
  );
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .jointSensitivity,
    sensitivitySchema,
  );
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .jointBoundary,
    boundarySchema,
  );
  const solve = (trialTarget, exploration) =>
    assistant.tool("sweep", "inspect_canvas", {
      trialTarget,
      ...(exploration ? { exploration } : {}),
    }).trialTarget;
  const targetDiscovery = solve({ output: power });
  assert.equal(targetDiscovery.current, 18);
  assert.equal(targetDiscovery.unit, "W");
  assert.equal(targetDiscovery.target, 18);
  assert.deepEqual(
    targetDiscovery.drivers.map((d) => d.input),
    [supply, resistance],
  );
  assert.ok(
    targetDiscovery.drivers.every((d) => !("samples" in d) && !("pull" in d)),
  );
  const volts = { input: supply, low: 10, high: 20, unit: "V" };
  const ohms = { input: resistance, low: 4, high: 18, unit: "ohm" };
  const desired = {
    output: power,
    target: 32,
    unit: "W",
    inputs: [volts, ohms],
  };
  const matches = solve(desired);
  assert.deepEqual(
    matches.drivers.map((d) => d.solutions[0].value),
    [16, 4.5],
  );
  for (const d of matches.drivers) {
    const solution = d.solutions[0];
    assert.equal(solution.achieved, 32);
    assert.equal(solution.checks.find((c) => c.id === check).pass, false);
    assert.equal(
      solution.checks.find((c) => c.id === check).margin,
      "8 W over",
    );
  }
  const temperatures = solve({
    output: delta,
    target: 19,
    inputs: [{ input: thermal, low: 20, high: 35, unit: "°C" }],
  });
  assert.equal(temperatures.drivers[0].current, 25);
  assert.equal(temperatures.drivers[0].solutions[0].value, 29);
  assert.deepEqual(temperatures.drivers[0].pull, {
    matched: true,
    value: 29,
    achieved: 19,
  });
  const areaTarget = {
    output: area,
    target: 0.000049,
    inputs: [{ input: width, low: -9, high: 9, unit: "mm" }],
  };
  const lengths = solve(areaTarget);
  assert.equal(lengths.drivers[0].current, 3);
  assert.equal(lengths.drivers[0].low, -9);
  assert.equal(lengths.drivers[0].high, 9);
  assert.deepEqual(
    lengths.drivers[0].solutions.map((s) => Number(s.value.toPrecision(12))),
    [7, -7],
  );
  assert.equal(lengths.drivers[0].pull.matched, true);
  assert.equal(Number(lengths.drivers[0].pull.value.toPrecision(12)), 7);
  const negativeBranch = { ...areaTarget, near: -6 };
  const negativePull = solve(negativeBranch).drivers[0].pull;
  assert.equal(negativePull.matched, true);
  assert.equal(Number(negativePull.value.toPrecision(12)), -7);
  assert.equal(
    Number(negativePull.achieved.toPrecision(12)),
    negativeBranch.target,
  );
  const miss = solve({ ...desired, target: -5 }).drivers[0];
  assert.deepEqual(miss.solutions, []);
  assert.deepEqual(miss.pull, { value: 10, achieved: 12.5, matched: false });
  const missTrial = inspect({
    ...volts,
    output: power,
    value: miss.pull.value,
  }).trial;
  assert.equal(
    missTrial.rows.find((r) => r.id === power).trial.value,
    "12.5 W",
  );
  for (const invalid of [
    null,
    {},
    { output: "missing" },
    { output: supply },
    { ...desired, target: "2 W" },
    { ...desired, target: Infinity },
    { ...desired, near: 16 },
    { output: power, target: 32, near: 16 },
    { output: power, inputs: [volts], near: 16 },
    ...[null, "16", Infinity, NaN, 9, 21].map((near) => ({
      ...desired,
      inputs: [volts],
      near,
    })),
    { ...desired, unit: "kW" },
    { ...desired, inputs: "unknown" },
    { ...desired, inputs: [] },
    { ...desired, inputs: [volts, volts] },
    ...[
      { input: width },
      { input: power },
      { unit: "mV" },
      { low: 21 },
      { high: 10 },
      { low: "10" },
      { high: null },
      { apply: true },
    ].map((overrides) => ({
      ...desired,
      inputs: [{ ...volts, ...overrides }],
    })),
    { ...desired, apply: true },
  ])
    assert.throws(() => solve(invalid));
  assert.equal(session.document, doc);
  const request = { input: supply, low: 12, high: 20, unit: "V", step: 0.5 };
  const preview = inspect(request);
  assert.equal(preview.documentId, doc.id);
  assert.equal(preview.current, 12);
  assert.equal(preview.unit, "V");
  assert.equal(preview.response.output, power);
  assert.equal(preview.response.unit, "W");
  assert.equal(preview.response.points.length, 81);
  assert.deepEqual(preview.response.points[0], {
    x: 12,
    y: 18,
    limit: 24,
    pass: true,
  });
  assert.deepEqual(preview.response.points.at(-1), {
    x: 20,
    y: 50,
    limit: 24,
    pass: false,
  });
  assert.equal(
    inspect({ ...request, output: current }).response.points.at(-1).y,
    2.5,
  );
  const discontinuous = inspect({ ...request, output: gap }).response.points;
  assert.equal(discontinuous[40].x, 16);
  assert.equal(discontinuous[40].y, undefined);
  assert.equal(discontinuous[80].y, 0.25);
  // A held reference may predate a change to the slider bounds. The trial
  // itself must lie in range, and can fall between the 81 sampled points.
  const focused = { ...request, value: 16, reference: 10, output: power };
  const { trial } = inspect(focused);
  assert.equal(trial.value, 16);
  assert.equal(trial.reference, 10);
  assert.deepEqual(
    trial.rows.map((r) => r.id),
    [current, power, check, gap],
  );
  const effect = (id) => trial.rows.find((r) => r.id === id);
  assert.equal(effect(power).current.value, "18 W");
  assert.equal(effect(power).trial.value, "32 W");
  assert.equal(effect(power).reference.value, "12.5 W");
  assert.deepEqual(effect(check).trial, {
    value: "32 W",
    pass: false,
    margin: "8 W over",
  });
  assert.equal(effect(check).reference.pass, true);
  assert.equal(effect(check).current.margin, "6 W margin");
  assert.equal(effect(gap).trial.value, "Unresolved");
  assert.match(effect(gap).trial.error, /zero/i);
  const offGrid = inspect({ ...request, value: 12.04 }).trial;
  assert.equal(
    offGrid.rows.find((r) => r.id === current).trial.value,
    "1.505 A",
  );
  assert.ok(!("reference" in offGrid.rows[0]));
  assert.equal(inspect({ ...request, reference: 0 }).trial.value, 12);
  const portion = assistant.tool("sweep", "inspect_canvas", {
    exploration: focused,
    offset: 1,
    limit: 2,
  }).exploration.trial;
  assert.deepEqual(portion.rows, trial.rows.slice(1, 3));
  assert.deepEqual(portion.pagination, {
    offset: 1,
    limit: 2,
    total: 4,
    hasMore: true,
  });
  const mm = inspect({ input: width, low: 4, high: 9, step: 0.1, unit: "mm" });
  assert.equal(mm.start, 4);
  assert.equal(mm.current, 3);
  const scaled = explorationRange(session.state, mm);
  assert.equal(scaled.range.low, 0.004);
  assert.equal(scaled.range.step, 0.0001);
  assert.deepEqual(
    activeExploration(session.state, width, 0.007, scaled.range),
    { input: width, unit: "mm", low: 4, high: 9, value: 7, step: 0.1 },
  );
  const widthTrial = activeExploration(
    session.state,
    width,
    0.007,
    scaled.range,
    { reference: 0.003 },
  );
  assert.equal(widthTrial.focus, true);
  assert.equal(widthTrial.reference, 3);
  assert.equal(
    inspect({
      input: width,
      low: 4,
      high: 9,
      value: 7,
      reference: 3,
      unit: "mm",
    }).trial.rows[0].trial.value,
    "0.000049 m²",
  );
  const temp = inspect({
    input: thermal,
    low: 20,
    high: 50,
    step: 1,
    unit: "°C",
  });
  assert.equal(explorationRange(session.state, temp).range.low, 293.15);
  const tempTrial = activeExploration(
    session.state,
    thermal,
    302.15,
    explorationRange(session.state, temp).range,
    { output: temp.response.output, reference: 283.15 },
  );
  assert.equal(tempTrial.value, 29);
  assert.equal(tempTrial.reference, 10);
  assert.equal(tempTrial.output, temp.response.output);
  const { focus, ...tempRange } = tempTrial;
  assert.ok(focus);
  assert.equal(inspect(tempRange).trial.rows[0].trial.value, "19 K");
  // Only supply varies in the curve. The comparison includes independent
  // effects and uses each input's unit, including the temperature offset.
  const held = [
    { input: resistance, value: 16, reference: 4 },
    {
      input: width,
      value: 7,
      reference: 3,
      low: 4,
      high: 9,
      step: 0.1,
      unit: "mm",
    },
    { input: thermal, value: 29, reference: 10, unit: "°C" },
  ];
  const multi = inspect({ ...focused, others: held });
  const heldPoint = { ...focused, others: held };
  const heldTarget = { ...desired, target: 20.25 };
  const adjusted = solve(heldTarget, heldPoint);
  assert.equal(adjusted.current, 16);
  const solution = adjusted.drivers[0].solutions[0];
  assert.equal(solution.value, 18);
  const pull = adjusted.drivers[0].pull;
  assert.deepEqual(pull, { value: 18, achieved: 20.25, matched: true });
  const reproduced = inspect({ ...heldPoint, value: pull.value });
  assert.equal(
    reproduced.trial.rows.find((r) => r.id === power).trial.value,
    "20.25 W",
  );
  assert.equal(
    reproduced.trial.rows.find((r) => r.id === check).trial.margin,
    "3.75 W margin",
  );
  assert.deepEqual(reproduced.trial.others, multi.trial.others);
  // Both targets must be met on one design. At 22.5 W and 1.5 A, the
  // heater needs 15 V and 10 ohm, with trial width and temperature held.
  const jointRequest = {
    goals: [
      { output: power, target: 22.5, unit: "W", tolerance: 1e-7 },
      { output: current, target: 1.5, unit: "A", tolerance: 1e-8 },
    ],
    inputs: [volts, ohms],
  };
  const jointSolve = (jointTarget, exploration) =>
    assistant.tool("sweep", "inspect_canvas", {
      jointTarget,
      ...(exploration ? { exploration } : {}),
    }).jointTarget;
  // A worksheet limit can fail even when the requested goals are achieved.
  const overLimit = jointSolve({
    goals: [
      { output: power, target: 25 },
      { output: current, target: 25 / 15 },
    ],
    inputs: [volts, ohms],
  });
  assert.equal(overLimit.goals[0].current, 18);
  assert.ok(overLimit.goals[0].tolerance > 0);
  assert.equal(overLimit.solutions[0].matched, true);
  assert.equal(
    overLimit.solutions[0].checks.find((c) => c.id === check).pass,
    false,
  );
  const joint = jointSolve(jointRequest, heldPoint);
  assert.ok(!Object.hasOwn(joint, "tradeoffs"));
  assert.deepEqual(
    jointSolve({ ...jointRequest, tradeoffs: true }, heldPoint).tradeoffs.rows,
    [],
  );
  // With 16 ohm held, the power goal needs at least 17 V. Meeting the
  // current target instead needs about 14 V. Keep each change independent.
  const conflictRequest = {
    inputs: [volts],
    goals: [
      { output: power, target: 18.0625, mode: "atLeast", unit: "W" },
      { output: current, target: 0.875, unit: "A", tolerance: 0.001 },
    ],
  };
  const heldConflict = jointSolve(conflictRequest, heldPoint);
  const { tradeoffs, ...originalSearch } = jointSolve(
    { ...conflictRequest, tradeoffs: true },
    heldPoint,
  );
  assert.deepEqual(originalSearch, heldConflict);
  assert.equal(originalSearch.solutions[0].matched, false);
  assert.ok(tradeoffs.evaluations > originalSearch.evaluations);
  assert.equal(tradeoffs.rows.length, 2);
  assert.deepEqual(
    new Set(tradeoffs.rows.map((r) => r.output)),
    new Set([power, current]),
  );
  for (const { output, goal, solution } of tradeoffs.rows) {
    assert.equal(goal.output, output);
    assert.ok(solution.matched);
    if (output === power) {
      assert.equal(goal.mode, "atLeast");
      assert.ok(goal.target < 18.0625);
      assert.ok(!Object.hasOwn(goal, "tolerance"));
    } else {
      assert.equal(goal.target, 0.875);
      assert.ok(goal.tolerance > 0.001);
    }
    const replay = jointSolve(
      {
        ...conflictRequest,
        goals: conflictRequest.goals.map((g) =>
          g.output === output ? goal : g,
        ),
      },
      heldPoint,
    );
    assert.deepEqual(replay.solutions[0], solution);
    assert.deepEqual(
      solution.values.map((v) => v.input),
      [supply],
    );
    const trial = inspect({
      ...heldPoint,
      value: solution.values[0].value,
    }).trial;
    assert.deepEqual(trial.others, multi.trial.others);
    assert.equal(trial.rows.find((r) => r.id === check).trial.pass, true);
  }
  assert.deepEqual(
    joint.goals.map((g) => g.current),
    [16, 1],
  );
  assert.deepEqual(
    joint.inputs.map((i) => i.current),
    [16, 16],
  );
  assert.ok(joint.evaluations > 0);
  const option = joint.solutions[0];
  const compared = assistant.tool("sweep", "inspect_canvas", {
    jointSensitivity: { ...jointRequest, inputs: [volts], groups: [[ohms]] },
    exploration: heldPoint,
  }).jointSensitivity;
  assert.equal(compared.baseline.matched, false);
  assert.deepEqual(compared.rows[0].solution, option);
  assert.equal(compared.rows[0].axes[0].current, 16);
  assert.ok(Math.abs(compared.rows[0].movement - 6 / 14) < 1e-6);
  assert.deepEqual(
    compared.rows[0].probes.map((p) => p.value),
    [15.3, 16.7],
  );
  assert.equal(compared.rows[0].probes[0].results[0].caseIndex, undefined);
  // The response has a pole at 16 V. Preserve the gap in a worksheet
  // profile without inferring that the whole search is infeasible.
  const gapProfile = assistant.tool("sweep", "inspect_canvas", {
    jointBoundary: {
      goals: [
        { output: gap, target: 0, mode: "atLeast" },
        { output: power, target: 10, mode: "atLeast" },
      ],
      inputs: [{ ...volts, low: 12 }, ohms],
      axis: supply,
      samples: 3,
    },
  }).jointBoundary;
  assert.equal(
    gapProfile.points.find((p) => p.value === 16).solution,
    undefined,
  );
  assert.ok(gapProfile.points.some((p) => p.solution?.matched));
  assert.ok(!gapProfile.necessary?.conflict);
  // With resistance >= 4 ohm, 49 W requires at least 14 V. The
  // original interval for supply * current loses that correlation.
  const coupled = assistant.tool("sweep", "inspect_canvas", {
    jointBoundary: {
      goals: [{ output: power, target: 49, mode: "atLeast" }],
      inputs: [volts, ohms],
      axis: supply,
      samples: 3,
    },
  }).jointBoundary;
  const test = coupled.necessary.steps.find((t) => t.excluded);
  assert.equal(test.input, supply);
  assert.equal(test.source, power);
  assert.equal(test.excluded.low, 10);
  assert.ok(test.excluded.high > 13.9999 && test.excluded.high <= 14);
  assert.equal(coupled.necessary.bounds[0].low, test.excluded.high);
  assert.ok(coupled.points.some((p) => p.solution?.matched));
  assert.equal(option.matched, true);
  assert.ok(option.results.every((r) => r.met));
  const chosen = (id) => option.values.find((v) => v.input === id).value;
  assert.ok(Math.abs(chosen(supply) - 15) < 1e-6);
  assert.ok(Math.abs(chosen(resistance) - 10) < 1e-6);
  assert.equal(option.checks.find((c) => c.id === check).pass, true);
  const jointPreview = {
    ...heldPoint,
    value: chosen(supply),
    others: [{ ...held[0], value: chosen(resistance) }, ...held.slice(1)],
  };
  const jointTrial = inspect(jointPreview).trial;
  assert.equal(
    jointTrial.rows.find((r) => r.id === power).trial.value,
    "22.5 W",
  );
  assert.equal(
    jointTrial.rows.find((r) => r.id === current).trial.value,
    "1.5 A",
  );
  assert.deepEqual(jointTrial.others.slice(1), multi.trial.others.slice(1));
  assert.equal(jointTrial.keepInputs.length, 4);
  // Holding trial resistance at 16 ohm makes these two targets incompatible.
  const locked = jointSolve({ ...jointRequest, inputs: [volts] }, heldPoint);
  assert.ok(locked.solutions.length > 0);
  assert.ok(
    locked.solutions.every((s) => !s.matched && s.results.some((r) => !r.met)),
  );
  const firstGoal = jointRequest.goals[0];
  for (const invalid of [
    null,
    {},
    { ...jointRequest, apply: true },
    ...[
      [],
      null,
      [firstGoal, firstGoal],
      [{ output: power }],
      [{ ...firstGoal, target: "22.5" }],
      [{ ...firstGoal, unit: "kg" }],
      [{ ...firstGoal, unit: null }],
      [{ ...firstGoal, output: supply }],
      [{ ...firstGoal, run: true }],
      [{ ...firstGoal, mode: "atMost" }],
      [{ ...firstGoal, mode: "atLeast" }],
      [{ ...firstGoal, mode: "minimum" }],
      [{ ...firstGoal, mode: null }],
      ...[0, -1, Infinity, "1", null].map((tolerance) => [
        { ...firstGoal, tolerance },
      ]),
    ].map((goals) => ({ ...jointRequest, goals })),
    ...[
      [],
      null,
      [volts, volts],
      [{ ...volts, unit: "mV" }],
      [{ ...volts, high: 10 }],
      [{ ...volts, input: width }],
      [{ ...volts, locked: true }],
    ].map((inputs) => ({ ...jointRequest, inputs })),
  ])
    assert.throws(() => jointSolve(invalid));
  assert.equal(session.document, doc);
  const rows = multi.trial.rows;
  assert.deepEqual(
    rows.map((r) => r.id),
    [current, power, check, gap, area, delta, edge],
  );
  assert.equal(multi.response.points[0].y, 9);
  assert.equal(multi.response.points.at(-1).y, 25);
  assert.equal(multi.response.points.at(-1).pass, false);
  assert.equal(rows[1].current.value, "18 W");
  assert.equal(rows[1].trial.value, "16 W");
  assert.equal(rows[1].reference.value, "25 W");
  assert.equal(rows[2].trial.margin, "8 W margin");
  assert.equal(rows[2].reference.pass, false);
  assert.equal(rows[4].trial.value, "0.000049 m²");
  assert.equal(rows[5].trial.value, "19 K");
  assert.equal(rows[5].reference.value, "0 K");
  assert.equal(multi.trial.others[0].high, 16);
  assert.deepEqual(multi.trial.others[1], held[1]);
  const partial = inspect({
    ...request,
    others: [held[0], { input: width, value: 7 }],
  }).trial;
  assert.equal(partial.value, 12);
  assert.equal(partial.reference, 12);
  assert.equal(partial.others[1].reference, 3);
  assert.equal(partial.rows[1].reference.value, "36 W");
  const unresolved = inspect({
    ...request,
    others: [{ input: resistance, value: 0 }],
  });
  assert.equal(unresolved.trial.keepInputs, undefined);
  assert.match(unresolved.response.error, /zero/i);
  assert.match(unresolved.trial.rows[0].trial.error, /zero/i);
  assert.ok(!("reference" in unresolved.trial.rows[0]));
  const singular = inspect({
    input: width,
    low: 3,
    high: 9,
    value: 4,
    output: edge,
    others: [{ input: thermal, value: 13 }],
  });
  assert.equal(singular.response.points.length, 81);
  assert.equal(singular.response.points[0].y, undefined);
  assert.ok(Number.isFinite(singular.response.points[1].y));
  // Reconstruct the same request from an active trial's base-unit state.
  const liveOthers = multi.trial.others.map((other) => {
    const { range, unit } = explorationRange(session.state, other);
    return {
      input: other.input,
      range,
      value: unit.toBase(other.value),
      reference: unit.toBase(other.reference),
    };
  });
  const { focus: isLive, ...live } = activeExploration(
    session.state,
    supply,
    16,
    explorationRange(session.state, request).range,
    { output: power, reference: 10, others: liveOthers },
  );
  assert.equal(isLive, true);
  assert.deepEqual(inspect(live), multi);
  for (const others of [
    null,
    {},
    [null],
    [held[0], held[0]],
    [{ input: supply, value: 14 }],
    [{ input: resistance }],
    [{ input: power, value: 2 }],
    [{ ...held[0], value: "16" }],
    [{ ...held[0], reference: Infinity }],
    [{ ...held[0], unit: "V" }],
    [{ ...held[0], step: 0 }],
    [{ ...held[0], high: 15 }],
    [{ ...held[0], high: null }],
    [{ ...held[0], accept: true }],
  ])
    assert.throws(() => inspect({ ...request, others }));
  for (const override of [
    { value: NaN },
    { value: "14" },
    { value: 11.9 },
    { value: 20.1 },
    { reference: "12" },
    { reference: Infinity },
    { reference: null },
    { focus: true },
    { input: "gone" },
    { input: power },
    { input: check },
    { low: "12" },
    { low: NaN },
    { high: Infinity },
    { high: 11 },
    { high: 12 },
    { step: 0 },
    { step: "1" },
    { step: -1 },
    { step: 12 },
    { step: 1e-80 },
    { output: resistance },
    { output: "missing" },
    { unit: "mV" },
    { accept: true },
    { run: true },
  ]) {
    assert.throws(() => inspect({ ...request, ...override }));
  }
  assert.equal(session.document, doc);
  const focusedMatches = solve(desired, focused);
  const focusedJoint = jointSolve(jointRequest, focused);
  assistant.end("sweep");
  const mcp = createMcpCanvas(
    session,
    { read: () => ({}) },
    {
      inspect: () => ({
        workspaceStyle: "focus",
        comparingBaseline: true,
        trialTarget: desired,
        jointTarget: jointRequest,
        exploration: activeExploration(
          session.state,
          supply,
          16,
          explorationRange(session.state, request).range,
          { output: power, reference: 10 },
        ),
      }),
    },
    { scope: "read" },
  );
  try {
    const read = (exploration) =>
      mcp.call("read", "inspect_canvas", { exploration });
    assert.deepEqual((await read(request)).exploration, preview);
    const { attention } = await mcp.call("focus", "inspect_canvas", {});
    assert.equal(attention.workspaceStyle, "focus");
    const { focus: active, ...view } = attention.exploration;
    assert.equal(active, true);
    assert.deepEqual(view, focused);
    const advertised = await mcp.call("read", "capabilities", {});
    assert.match(advertised.canvas.trialTarget, /drivers.*pull.*near/);
    assert.match(advertised.canvas.exploration, /attention.comparingBaseline/);
    assert.equal(attention.comparingBaseline, true);
    const pulled = (
      await mcp.call("read", "inspect_canvas", { trialTarget: negativeBranch })
    ).trialTarget;
    assert.deepEqual(pulled.drivers[0].pull, negativePull);
    await assert.rejects(
      mcp.call("read", "inspect_canvas", {
        trialTarget: { ...negativeBranch, near: -10 },
      }),
    );
    assert.deepEqual(attention.trialTarget, desired);
    assert.match(advertised.canvas.jointTarget, /attention.jointTarget/);
    assert.match(
      advertised.canvas.jointTarget,
      /tradeoffs:true.*tradeoffs.rows.*row.goal/,
    );
    for (const offset of [0, 1, 2]) {
      const { jointTarget } = await mcp.call("read", "inspect_canvas", {
        jointTarget: { ...conflictRequest, tradeoffs: true },
        exploration: live,
        offset,
        limit: 1,
      });
      assert.deepEqual(jointTarget.tradeoffs.pagination, {
        offset,
        limit: 1,
        total: 2,
        hasMore: offset === 0,
      });
      assert.deepEqual(
        jointTarget.tradeoffs.rows,
        tradeoffs.rows.slice(offset, offset + 1),
      );
    }
    for (const invalid of [
      { tradeoffs: false },
      { tradeoffs: null },
      { tradeoffs: "true" },
      { tradeoffs: { apply: true } },
      { tradeoffs: true, goals: [firstGoal] },
    ]) {
      await assert.rejects(
        mcp.call("read", "inspect_canvas", {
          jointTarget: { ...jointRequest, ...invalid },
        }),
      );
    }
    assert.deepEqual(attention.jointTarget, jointRequest);
    assert.deepEqual(
      (
        await mcp.call("read", "inspect_canvas", {
          jointTarget: attention.jointTarget,
          exploration: view,
        })
      ).jointTarget,
      focusedJoint,
    );
    assert.deepEqual(
      (
        await mcp.call("read", "inspect_canvas", {
          jointTarget: jointRequest,
          exploration: live,
        })
      ).jointTarget,
      joint,
    );
    await assert.rejects(
      mcp.call("read", "inspect_canvas", {
        jointTarget: { ...jointRequest, inputs: [{ ...volts, run: true }] },
      }),
    );
    await assert.rejects(
      mcp.call("read", "inspect_canvas", {
        jointTarget: { ...jointRequest, goals: [{ ...firstGoal, unit: "kg" }] },
      }),
    );
    assert.deepEqual(
      (
        await mcp.call("read", "inspect_canvas", {
          trialTarget: attention.trialTarget,
          exploration: view,
        })
      ).trialTarget,
      focusedMatches,
    );
    assert.deepEqual(
      (
        await mcp.call("read", "inspect_canvas", {
          trialTarget: heldTarget,
          exploration: live,
        })
      ).trialTarget,
      adjusted,
    );
    await assert.rejects(
      mcp.call("read", "inspect_canvas", {
        trialTarget: { ...desired, unit: "kg" },
      }),
    );
    await assert.rejects(
      mcp.call("read", "inspect_canvas", {
        trialTarget: { ...desired, inputs: [{ ...volts, input: width }] },
      }),
    );
    assert.deepEqual((await read(view)).exploration.trial, trial);
    assert.deepEqual((await read(live)).exploration, multi);
    await assert.rejects(read({ ...request, others: [held[0], held[0]] }));
    await assert.rejects(read({ ...request, value: 21 }));
    await assert.rejects(read({ ...request, reference: "10 V" }));
    await assert.rejects(read({ ...request, high: 10 }));
    await assert.rejects(read({ ...request, apply: true }));
    assert.equal(session.document, doc);
  } finally {
    mcp.close();
  }

  // Save, compare and branch through the real edit and read interfaces.
  assistant.begin("candidates", "reviewed-edits");
  const call = (tool, args = {}) => assistant.tool("candidates", tool, args);
  const save = (name, inputs) => {
    const result = call("prepare_edit", {
      explanation: "Save a trial without switching the working design",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [{ operation: "saveScenario", name, inputs }],
      },
    });
    assistant.apply(result.id);
    return call("inspect_canvas").scenarios.find((c) => c.label === name).id;
  };
  const jointDesign = save("Targeted design", jointTrial.keepInputs);
  const savedJoint = call("inspect_canvas", {
    exploration: { ...request, fromScenario: jointDesign },
  }).exploration.trial;
  assert.equal(
    savedJoint.rows.find((r) => r.id === power).trial.value,
    "22.5 W",
  );
  assert.equal(
    savedJoint.rows.find((r) => r.id === current).trial.value,
    "1.5 A",
  );
  session.undo();
  assert.deepEqual(
    call("inspect_canvas").scenarios.map((c) => c.id),
    ["original"],
  );
  const seed = save("Light", [
    { region: supply, text: "supply = 13 V" },
    { region: resistance, text: "resistance = 10 ohm" },
    { region: thermal, text: "thermal = 30 degC" },
    { region: width, text: "width = 5 mm" },
  ]);
  const loaded = { ...request, fromScenario: seed };
  const original = session.document;
  const recall = call("inspect_canvas", { exploration: loaded }).exploration;
  assert.equal(recall.fromScenario, seed);
  assert.equal(recall.trial.value, 13);
  assert.equal(
    recall.trial.others.find((axis) => axis.input === thermal).value,
    30,
  );
  assert.equal(
    recall.trial.others.find((axis) => axis.input === width).value,
    5,
  );
  assert.ok(Math.abs(recall.response.points[0].y - 14.4) < 1e-12);
  assert.equal(
    recall.trial.rows.find((r) => r.id === power).trial.value,
    "16.9 W",
  );
  const trialRequest = {
    ...loaded,
    value: 15,
    others: [{ input: resistance, value: 9 }],
  };
  const tradeSpace = { x: width, y: power, xMode: "min", yMode: "max" };
  const shortlist = { ids: ["original", seed], tradeSpace };
  const discovery = call("inspect_canvas", {
    candidates: { ids: [seed] },
  }).candidates;
  assert.equal(discovery.tradeSpace, undefined);
  assert.deepEqual(discovery.studies, []);
  assert.equal(
    discovery.rows.some((r) => r.id === width),
    false,
  );
  assert.deepEqual(
    discovery.metrics.items.find((m) => m.id === width),
    {
      id: width,
      label: "width",
      kind: "quantity",
      unit: "mm",
    },
  );
  assert.equal(discovery.metrics.items.find((m) => m.id === power).unit, "W");
  assert.equal(
    discovery.metrics.items.some((m) => m.id === check),
    false,
  );
  const withTrial = call("inspect_canvas", {
    candidates: shortlist,
    exploration: trialRequest,
  });
  const matrix = withTrial.candidates;
  assert.deepEqual(
    matrix.columns.map((c) => c.id),
    ["trial", "original", seed],
  );
  assert.equal(matrix.columns[0].trial, true);
  assert.equal(matrix.columns[1].active, true);
  assert.deepEqual(
    matrix.rows.find((r) => r.id === power).cells.map((c) => c.value),
    ["25 W", "18 W", "16.9 W"],
  );
  assert.deepEqual(
    matrix.rows.find((r) => r.id === check).cells.map((c) => c.pass),
    [false, true, true],
  );
  assert.equal(withTrial.exploration.trial.others.length, 3);
  assert.equal(withTrial.exploration.trial.keepInputs.length, 4);
  assert.equal(withTrial.exploration.working, undefined);
  assert.equal(withTrial.working, undefined);
  const trade = matrix.tradeSpace;
  assert.deepEqual(trade.goals, tradeSpace);
  assert.deepEqual(trade.frontier, ["original"]);
  assert.deepEqual(
    trade.points.map(({ id, x, status }) => [id, x, status]),
    [
      ["trial", 5, "failed"],
      ["original", 3, "frontier"],
      [seed, 5, "dominated"],
    ],
  );
  assert.equal(trade.points[0].trial, true);
  assert.equal(trade.points[0].y, 25);
  assert.equal(trade.points[0].checks[0].id, check);
  assert.equal(trade.points[0].checks[0].pass, false);
  assert.equal(trade.points[0].checks[0].margin, "1 W over");
  assert.equal(trade.points[1].active, true);
  assert.equal(trade.points[2].dominatedBy, "original");
  const exact = call("inspect_canvas", {
    candidates: shortlist,
    exploration: { ...request, value: 12.04 },
  }).candidates.tradeSpace;
  assert.deepEqual(exact.frontier, ["trial"]);
  assert.ok(Math.abs(exact.points[0].y - 12.04 ** 2 / 8) < 1e-12);
  assert.equal(exact.points[1].dominatedBy, "trial");
  const unresolvedPoint = call("inspect_canvas", {
    candidates: { ...shortlist, tradeSpace: { ...tradeSpace, y: gap } },
    exploration: {
      ...request,
      value: 16,
      others: [{ input: resistance, value: 16 }],
    },
  }).candidates.tradeSpace.points[0];
  assert.equal(unresolvedPoint.status, "unresolved");
  assert.equal(unresolvedPoint.y, undefined);
  assert.match(unresolvedPoint.yError, /zero/i);
  for (const candidates of [
    { ids: [] },
    { ids: [seed, seed] },
    { ids: [seed, "missing"] },
    { ids: seed },
    { ids: [null] },
    { ids: [seed], apply: true },
    { ...shortlist, tradeSpace: null },
    { ...shortlist, tradeSpace: { ...tradeSpace, x: power } },
    { ...shortlist, tradeSpace: { ...tradeSpace, y: check } },
    { ...shortlist, tradeSpace: { ...tradeSpace, x: "missing" } },
    { ...shortlist, tradeSpace: { ...tradeSpace, xMode: "target" } },
    { ...shortlist, tradeSpace: { x: width, y: power, xMode: "min" } },
    { ...shortlist, tradeSpace: { ...tradeSpace, selected: seed } },
    {
      ...shortlist,
      tradeSpace: { ...tradeSpace, scope: { plot, caseIndex: 0 } },
    },
  ])
    assert.throws(() => call("inspect_canvas", { candidates }));
  for (const overrides of [
    { fromScenario: "unknown" },
    { fromScenario: null },
    { low: 14 },
    { unit: "kg" },
    { others: [{ input: resistance, value: 8, unit: "V" }] },
  ])
    assert.throws(() =>
      call("inspect_canvas", { exploration: { ...loaded, ...overrides } }),
    );
  assert.equal(session.document, original);
  const branch = save("Lighter", withTrial.exploration.trial.keepInputs);
  assert.equal(session.state.active, "original");
  const candidates = { ids: [seed, branch, "original"] };
  const table = call("inspect_canvas", { candidates }).candidates;
  assert.deepEqual(table.metrics, discovery.metrics);
  assert.deepEqual(
    table.columns.map((c) => c.id),
    candidates.ids,
  );
  assert.deepEqual(
    table.rows.find((r) => r.id === power).cells.map((c) => c.value),
    ["16.9 W", "25 W", "18 W"],
  );
  assert.deepEqual(
    table.rows.find((r) => r.id === width).cells.map((c) => c.value),
    ["5 mm", "5 mm", "3 mm"],
  );
  assert.deepEqual(
    table.rows.find((r) => r.id === thermal).cells.map((c) => c.value),
    ["30 °C", "30 °C", "25 °C"],
  );
  const reader = createMcpCanvas(
    session,
    { read: () => ({}) },
    {
      inspect: () => ({
        candidateShelf: {
          open: true,
          scenarioIds: candidates.ids,
          filter: "all",
          query: "",
          tradeSpace: { ...tradeSpace, selected: seed },
        },
      }),
    },
    { scope: "read" },
  );
  try {
    const beforeRead = session.document;
    const capabilities = await reader.call("read", "capabilities", {});
    assert.match(capabilities.canvas.designScenarios, /candidates\.tradeSpace/);
    const page = await reader.call("read", "inspect_canvas", {
      candidates,
      offset: 1,
      limit: 2,
    });
    assert.deepEqual(page.attention.candidateShelf.scenarioIds, candidates.ids);
    const { selected, ...axes } = page.attention.candidateShelf.tradeSpace;
    assert.equal(selected, seed);
    assert.deepEqual(axes, tradeSpace);
    const mapped = await reader.call("read", "inspect_canvas", {
      candidates: {
        ids: page.attention.candidateShelf.scenarioIds,
        tradeSpace: { ...axes, x: supply, y: resistance },
      },
    });
    assert.deepEqual(
      mapped.candidates.tradeSpace.points.map(({ id, x, y }) => [id, x, y]),
      [
        [seed, 13, 10],
        [branch, 15, 9],
        ["original", 12, 8],
      ],
    );
    assert.deepEqual(page.candidates.metrics, {
      items: table.metrics.items.slice(1, 3),
      pagination: {
        offset: 1,
        limit: 2,
        total: table.metrics.items.length,
        hasMore: true,
      },
    });
    const ranked = await reader.call("read", "inspect_canvas", {
      candidates: { ...shortlist, tradeSpace: axes },
      exploration: trialRequest,
      offset: 1,
      limit: 1,
    });
    assert.deepEqual(ranked.candidates.tradeSpace, trade);
    assert.deepEqual(page.candidates.rows, table.rows.slice(1, 3));
    assert.deepEqual(page.candidates.pagination, {
      offset: 1,
      limit: 2,
      total: table.rows.length,
      hasMore: true,
    });
    const same = await reader.call("read", "inspect_canvas", {
      exploration: loaded,
    });
    assert.deepEqual(same.exploration.trial, recall.trial);
    await assert.rejects(
      reader.call("read", "inspect_canvas", {
        candidates: { ids: ["missing"] },
      }),
    );
    await assert.rejects(
      reader.call("read", "inspect_canvas", {
        candidates: { ...shortlist, tradeSpace: { ...axes, yMode: "target" } },
      }),
    );
    assert.equal(session.document, beforeRead);
  } finally {
    reader.close();
  }
  session.undo();
  assert.deepEqual(
    call("inspect_canvas").scenarios.map((c) => c.id),
    ["original", seed],
  );

  // Reproduce Try point without keeping the failing sample or copying its
  // case overrides into the worksheet. Grid inputs are in physical base units.
  const otherCheck = session.create();
  assert.ok(session.write(otherCheck, "supply <= 13 V").ok);
  const study = {
    variables: [
      { id: supply, low: 12, high: 16, steps: 3 },
      { id: width, low: 0.003, high: 0.005, steps: 3 },
    ],
    requirements: [check],
    constants: [thermal],
    objective: { id: power, mode: "max" },
    cases: [
      { name: "Warm", inputs: { [resistance]: 12 } },
      { name: "Low resistance", inputs: { [resistance]: 6 } },
    ],
    selected: 4,
  };
  const setup = call("prepare_edit", {
    explanation: "Compare exact candidate points using the saved cases",
    batch: {
      expectedDocumentId: session.document.id,
      edits: [{ operation: "setDesignSpace", plot, space: study }],
    },
  });
  assistant.apply(setup.id);
  const savedStudy = session.document;
  const { investigation, candidates: choices } = call("inspect_canvas", {
    investigation: plot,
    candidates: { ids: shortlist.ids },
  });
  assert.equal(choices.studies.length, 1);
  const [saved] = choices.studies;
  assert.equal(saved.plot, plot);
  assert.deepEqual(saved.requirements, [check]);
  assert.deepEqual(
    saved.cases.map(({ caseIndex, name }) => [caseIndex, name]),
    [
      [0, "Nominal"],
      [1, "Warm"],
      [2, "Low resistance"],
    ],
  );
  assert.deepEqual(saved.cases[1].inputs, { [resistance]: 12 });
  const { selected: sample } = call("inspect_canvas", {
    designSpace: {
      space: investigation.study.space,
      index: investigation.space.probe.heldIndex,
      caseIndex: 1,
    },
  }).designSpace;
  assert.equal(sample.pass, false);
  const [primary, ...others] = study.variables.map(({ id }) => {
    const { scale, offset, unit } = investigation.designOptions.inputs.find(
      (input) => input.id === id,
    );
    return { input: id, value: (sample.inputs[id] - offset) / scale, unit };
  });
  const gridTrial = { ...request, ...primary, others };
  assert.equal(primary.value, 14);
  assert.equal(others[0].value, 4);
  const query = (settings) => ({
    exploration: gridTrial,
    candidates: { ...shortlist, tradeSpace: { ...tradeSpace, ...settings } },
  });
  const scope = { plot, caseIndex: "all" };
  const scoped = query({ scope, check });
  const stressed = call("inspect_canvas", scoped);
  // The case at 6 ohm puts the original 12 V design at exactly 24 W.
  // Half the stratified draws exceed this ceiling. Neither the saved
  // 13 V design nor the 14 V trial can pass with just a ±1 V deviation.
  const robustnessInputs = { plot, output: current };
  const robustness = {
    ...scope,
    output: current,
    ranges: [
      { input: width, low: -0.25, high: 0.5, unit: "mm" },
      { input: supply, low: -1, high: 1, unit: "V" },
    ],
    samples: 16,
    seed: 17,
    target: { value: 0.89, mode: "atLeast", unit: "A" },
    corners: true,
  };
  const pairedRequest = {
    ...scoped,
    candidates: { ...scoped.candidates, robustnessInputs, robustness },
  };
  const paired = call("inspect_canvas", pairedRequest).candidates;
  assert.deepEqual(paired.tradeSpace, stressed.candidates.tradeSpace);
  const eligible = paired.robustnessInputs;
  assert.equal(eligible.objective.output, current);
  assert.equal(eligible.objective.unit, "A");
  assert.ok(eligible.outputs.items.some((a) => a.output === power));
  assert.equal(eligible.inputs.items.find((a) => a.input === supply).unit, "V");
  assert.ok(!eligible.inputs.items.some((a) => a.input === thermal));
  const report = paired.robustness;
  assert.deepEqual(
    report.rows.map((r) => [
      r.id,
      r.baseline.pass,
      r.passed,
      r.failed,
      r.unresolved,
    ]),
    [
      ["trial", false, 0, 16, 0],
      ["original", true, 8, 8, 0],
      [seed, false, 0, 16, 0],
    ],
  );
  const comparedOriginal = report.rows[1];
  assert.equal(comparedOriginal.baseline.value, 1);
  assert.equal(comparedOriginal.corners.passed, 2);
  assert.equal(comparedOriginal.corners.failed, 2);
  assert.equal(comparedOriginal.corners.unresolved, 0);
  assert.equal(comparedOriginal.corners.worst.caseIndex, 1);
  assert.equal(comparedOriginal.corners.worst.index, 1);
  assert.deepEqual(comparedOriginal.corners.worst.deviations, [
    { input: width, value: -0.25 },
    { input: supply, value: -1 },
  ]);
  assert.equal(report.evaluations, 3 * 3 * (1 + 16 * 3 + 4));
  assert.equal(comparedOriginal.drivers[0].input, supply);
  assert.equal(comparedOriginal.drivers[1].input, width);
  assert.equal(comparedOriginal.drivers[1].flips, 0);
  assert.equal(comparedOriginal.drivers[0].rescued, 8);
  assert.equal(comparedOriginal.drivers[0].lost, 0);
  assert.equal(comparedOriginal.drivers[0].flips, 8);
  assert.equal(comparedOriginal.worst.caseIndex, 1);
  assert.equal(comparedOriginal.cases[2].failed, 8);
  const paged = call("inspect_canvas", {
    ...pairedRequest,
    offset: 1,
    limit: 1,
  }).candidates;
  assert.deepEqual(paged.robustness.rows, [comparedOriginal]);
  assert.equal(paged.robustness.pagination.hasMore, true);
  assert.deepEqual(
    paged.robustnessInputs.inputs.items,
    eligible.inputs.items.slice(1, 2),
  );
  assert.deepEqual(
    paged.robustnessInputs.outputs.items,
    eligible.outputs.items.slice(1, 2),
  );
  const defaults = call("inspect_canvas", {
    candidates: {
      ids: ["original"],
      robustnessInputs: { plot },
      robustness: {
        ...scope,
        ranges: robustness.ranges,
        seed: 17,
        samples: 16,
      },
    },
  }).candidates;
  assert.equal(defaults.robustnessInputs.objective.output, power);
  assert.equal(defaults.robustness.rows[0].passed, 8);
  assert.equal(defaults.robustness.rows[0].corners, undefined);
  // Every random draw can pass despite failures exactly at the high end.
  const extreme = (corners) =>
    call("inspect_canvas", {
      candidates: {
        ids: ["original"],
        robustness: {
          ...robustness,
          caseIndex: 1,
          corners,
          target: { mode: "atMost", value: (13 - 1e-9) / 12, unit: "A" },
        },
      },
    }).candidates.robustness.rows[0];
  const { corners, overall, ...sampled } = extreme(true);
  const { overall: drawVerdict, ...drawsOnly } = extreme(false);
  assert.deepEqual(sampled, drawsOnly);
  assert.deepEqual(overall, {
    pass: false,
    worst: corners.worst.value,
    caseName: "Warm",
  });
  assert.deepEqual(drawVerdict, {
    pass: true,
    worst: sampled.worst.value,
    caseName: "Warm",
  });
  assert.equal(sampled.passed, 16);
  assert.equal(corners.failed, 2);
  assert.equal(corners.worst.index, 3);
  assert.equal(corners.worst.pass, false);
  assert.equal(corners.worst.deviations[1].value, 1);
  const limited = call("inspect_canvas", {
    candidates: {
      ids: ["original"],
      robustness: {
        ...robustness,
        caseIndex: 1,
        target: { mode: "atMost", value: 1, unit: "A" },
      },
    },
  }).candidates.robustness.rows[0];
  assert.equal(limited.passed, 8);
  assert.equal(limited.cases.length, 1);
  assert.ok(limited.worst.value > 1);
  // Keep the same deviations and case overrides at every proposed voltage.
  // The warm case needs (V - 1) / 12 >= 0.8 A and the low resistance
  // case needs (V + 1)^2 / 6 <= 24 W. A passing option lies in [10.6,11].
  const conditions = {
    ...robustness,
    target: { ...robustness.target, value: 0.8 },
  };
  const robustSearch = {
    ...conditions,
    from: "trial",
    inputs: [{ input: supply, low: 10, high: 14, unit: "V" }],
  };
  const optimize = (request, exploration = gridTrial, extra = {}) =>
    call("inspect_canvas", {
      candidates: { ids: shortlist.ids, robustSearch: request },
      exploration,
      ...extra,
    }).candidates.robustSearch;
  const optimized = optimize(robustSearch);
  assert.equal(optimized.inputs[0].current, 14);
  assert.equal(optimized.baseline.matched, false);
  assert.equal(optimized.baseline.corners.failed, 4);
  assert.ok(optimized.designs > 1);
  assert.ok(optimized.evaluations > optimized.designs);
  const strongest = optimized.options[0];
  assert.equal(strongest.matched, true);
  assert.equal(strongest.values[0].input, supply);
  assert.ok(
    strongest.values[0].value >= 10.6 - 1e-9 && strongest.values[0].value <= 11,
  );
  assert.equal(strongest.passed, conditions.samples);
  assert.equal(strongest.corners.passed, 4);
  assert.equal(strongest.limiting.caseIndex, 1);
  assert.equal(strongest.limiting.kind, "corner");
  assert.equal(
    strongest.contributions.find((d) => d.input === supply).matched,
    false,
  );
  assert.equal(strongest.exploration.input, supply);
  assert.equal(
    strongest.exploration.others.find((d) => d.input === width).value,
    4,
  );
  assert.equal(strongest.exploration.fromScenario, undefined);
  const previewOptimized = (option) =>
    call("inspect_canvas", {
      exploration: option.exploration,
      candidates: { ids: ["original"], robustness: conditions },
    });
  const trialPreview = previewOptimized(strongest);
  assert.equal(
    trialPreview.candidates.robustness.rows[0].corners.worst.value,
    strongest.worst,
  );
  assert.deepEqual(
    trialPreview.exploration.trial.keepInputs.map((i) => i.region),
    [supply, width],
  );
  const pageOne = optimize(robustSearch, gridTrial, { limit: 1 });
  assert.deepEqual(pageOne.options, [strongest]);
  assert.equal(pageOne.pagination.total, optimized.options.length);
  assert.equal(pageOne.pagination.hasMore, optimized.options.length > 1);
  const savedSearch = optimize({ ...robustSearch, from: seed });
  assert.equal(savedSearch.inputs[0].current, 13);
  const bestSaved = savedSearch.options[0];
  assert.equal(bestSaved.matched, true);
  assert.equal(bestSaved.exploration.fromScenario, seed);
  const savedPreview = previewOptimized(bestSaved);
  assert.deepEqual(
    new Set(savedPreview.exploration.trial.keepInputs.map((v) => v.region)),
    new Set([supply, resistance, width, thermal]),
  );
  assert.equal(
    savedPreview.exploration.trial.others.find((d) => d.input === resistance)
      .value,
    10,
  );
  assert.equal(
    savedPreview.exploration.trial.others.find((d) => d.input === width).value,
    5,
  );
  // The primary trial input can be held as the optimizer changes another input.
  const primaryHeld = optimize(robustSearch, {
    input: width,
    value: 4.5,
    low: 2,
    high: 6,
    unit: "mm",
    others: [{ input: supply, value: 14 }],
  }).options[0];
  assert.equal(
    primaryHeld.exploration.others.find((d) => d.input === width).value,
    4.5,
  );
  // A trial can override its seed on a second adjustable axis.
  const seeded = optimize(
    {
      ...robustSearch,
      inputs: [
        ...robustSearch.inputs,
        { input: width, low: 3, high: 5, unit: "mm" },
      ],
    },
    { ...gridTrial, fromScenario: seed },
  );
  assert.equal(seeded.inputs[1].current, 4);
  const seededOption = seeded.options[0];
  assert.equal(seededOption.exploration.fromScenario, seed);
  const seededOptionTrial = previewOptimized(seededOption).exploration.trial;
  assert.equal(
    seededOptionTrial.others.find((a) => a.input === width).value,
    seededOption.values[1].value,
  );
  assert.equal(
    seededOptionTrial.others.find((a) => a.input === thermal).value,
    30,
  );
  assert.equal(
    seededOptionTrial.others.find((a) => a.input === resistance).value,
    10,
  );
  const invalidSearch = [
    null,
    {},
    { ...robustSearch, from: "missing" },
    { ...robustSearch, from: null },
    { ...robustSearch, apply: true },
    { ...robustSearch, corners: "true" },
    { ...robustSearch, caseIndex: 3 },
    { ...robustSearch, seed: -1 },
    { ...robustSearch, target: { ...conditions.target, save: true } },
    { ...robustSearch, ranges: [{ input: supply, low: 1, high: 2 }] },
    ...[
      null,
      [],
      [...robustSearch.inputs, ...robustSearch.inputs],
      [{ ...robustSearch.inputs[0], apply: true }],
      [{ ...robustSearch.inputs[0], unit: "A" }],
      [{ ...robustSearch.inputs[0], low: 14 }],
      [{ input: thermal, low: 10, high: 40 }],
    ].map((inputs) => ({ ...robustSearch, inputs })),
  ].map((robustSearch) => ({
    candidates: { ids: shortlist.ids, robustSearch },
    exploration: gridTrial,
  }));
  invalidSearch.push(
    { candidates: { ids: shortlist.ids, robustSearch } },
    {
      candidates: { ids: shortlist.ids, robustSearch },
      exploration: { input: supply, low: 10, high: 16 },
    },
    {
      candidates: {
        ids: ["original"],
        robustSearch: { ...robustSearch, from: seed },
      },
    },
  );
  for (const args of invalidSearch)
    assert.throws(() => call("inspect_canvas", args));
  assert.equal(session.document, savedStudy);
  // The upper nominal bound is 0.1 V short. Test a single extension
  // against unchanged cases and offsets, and inspect a narrower deviation
  // separately on the original reference.
  const assumptionDiscovery = {
    ...robustSearch,
    inputs: [{ input: supply, low: 9, high: 10.5, unit: "V" }],
    expansion: 0.2,
  };
  const diagnose = (settings, options = {}) =>
    call("inspect_canvas", {
      candidates: { ids: shortlist.ids, assumptionDiscovery: settings },
      exploration: gridTrial,
      ...options,
    }).candidates.assumptionDiscovery;
  const findings = diagnose(assumptionDiscovery);
  assert.equal(findings.reference.matched, false);
  assert.equal(findings.reference.exploration.value, 10.5);
  assert.equal(findings.reference.exploration.high, 10.5);
  assert.equal(findings.reference.exploration.others[0].value, 4);
  assert.equal(
    previewOptimized(findings.reference).candidates.robustness.rows[0].corners
      .worst.value,
    findings.reference.worst,
  );
  assert.equal(findings.alternatives.pagination.total, 1);
  const [expanded] = findings.alternatives.items;
  assert.equal(expanded.input, supply);
  assert.equal(expanded.side, "high");
  assert.equal(expanded.before, 10.5);
  assert.ok(expanded.after >= 10.6 - 1e-9 && expanded.after <= 10.8);
  assert.equal(expanded.matched, true);
  assert.equal(expanded.exploration.high, expanded.after);
  assert.equal(expanded.exploration.value, expanded.after);
  assert.equal(expanded.exploration.low, 9);
  const expandedPreview = previewOptimized(expanded);
  const expandedRow = expandedPreview.candidates.robustness.rows[0];
  assert.equal(expandedRow.corners.worst.value, expanded.worst);
  assert.equal(expandedRow.corners.passed, 4);
  assert.equal(expandedRow.passed, conditions.samples);
  assert.equal(expandedPreview.exploration.trial.others[0].value, 4);
  const [sensitive, unchanged] = findings.measurements.items;
  assert.equal(sensitive.input, supply);
  assert.equal(sensitive.matched, true);
  assert.ok(sensitive.scale > 0 && sensitive.scale < 1);
  assert.equal(sensitive.low, -sensitive.scale);
  assert.equal(sensitive.high, sensitive.scale);
  const narrowed = call("inspect_canvas", {
    exploration: findings.reference.exploration,
    candidates: {
      ids: ["original"],
      robustness: {
        ...conditions,
        ranges: conditions.ranges.map((range) =>
          range.input === sensitive.input
            ? { ...range, low: sensitive.low, high: sensitive.high }
            : range,
        ),
      },
    },
  }).candidates.robustness.rows[0];
  assert.equal(narrowed.corners.worst.value, sensitive.worst);
  assert.equal(narrowed.corners.passed, 4);
  assert.equal(narrowed.passed, conditions.samples);
  assert.equal(unchanged.input, width);
  assert.equal(unchanged.scale, null);
  const otherPage = diagnose(assumptionDiscovery, { limit: 1, offset: 1 });
  assert.deepEqual(otherPage.measurements.items, [unchanged]);
  assert.equal(otherPage.measurements.pagination.total, 2);
  assert.deepEqual(otherPage.alternatives.items, []);
  assert.deepEqual(otherPage.reference, findings.reference);
  // The opposite extension must replay all held settings from a saved design.
  const lowerBound = diagnose({
    ...assumptionDiscovery,
    from: seed,
    inputs: [
      { input: width, low: 3, high: 5, unit: "mm" },
      { input: supply, low: 11.25, high: 13.25, unit: "V" },
    ],
  }).alternatives.items[0];
  assert.equal(lowerBound.side, "low");
  assert.equal(lowerBound.exploration.input, supply);
  assert.equal(lowerBound.exploration.others[0].input, width);
  assert.equal(lowerBound.exploration.low, lowerBound.after);
  assert.equal(lowerBound.exploration.high, 13.25);
  assert.equal(lowerBound.exploration.fromScenario, seed);
  assert.deepEqual(
    new Set(
      previewOptimized(lowerBound).exploration.trial.keepInputs.map(
        (a) => a.region,
      ),
    ),
    new Set([supply, resistance, width, thermal]),
  );
  const invalidDiscovery = [
    ...invalidSearch.map(({ candidates, ...options }) => ({
      ...options,
      candidates: {
        ids: candidates.ids,
        assumptionDiscovery: { ...candidates.robustSearch, expansion: 0.2 },
      },
    })),
    ...[
      null,
      robustSearch,
      ...[0, -1, "0.2", null].map((expansion) => ({
        ...assumptionDiscovery,
        expansion,
      })),
    ].map((request) => ({
      candidates: { ids: shortlist.ids, assumptionDiscovery: request },
      exploration: gridTrial,
    })),
  ];
  for (const args of invalidDiscovery)
    assert.throws(() => call("inspect_canvas", args));
  assert.throws(() => optimize(assumptionDiscovery));
  assert.equal(session.document, savedStudy);
  const invalidRobustness = [
    null,
    {},
    { ...robustness, apply: true },
    { ...robustness, plot: supply },
    { ...robustness, caseIndex: 3 },
    { ...robustness, caseIndex: "0" },
    { ...robustness, output: check },
    { ...robustness, seed: -1 },
    { ...robustness, samples: 1 },
    { ...robustness, samples: 10000 },
    ...[null, 0, "true", {}].map((corners) => ({ ...robustness, corners })),
    ...[
      null,
      {},
      { ...robustness.target, apply: true },
      { ...robustness.target, mode: "target" },
      { ...robustness.target, unit: "V" },
    ].map((target) => ({ ...robustness, target })),
    ...[
      [],
      [...robustness.ranges, ...robustness.ranges],
      [{ input: thermal, low: -1, high: 1 }],
      [{ input: supply, low: 1, high: 2 }],
      [{ ...robustness.ranges[0], apply: true }],
      [{ ...robustness.ranges[0], unit: "A" }],
    ].map((ranges) => ({ ...robustness, ranges })),
  ].map((robustness) => ({ ids: shortlist.ids, robustness }));
  for (const robustnessInputs of [
    null,
    { plot: check },
    { plot, output: "missing" },
    { plot, apply: true },
  ])
    invalidRobustness.push({ ids: shortlist.ids, robustnessInputs });
  for (const candidates of invalidRobustness)
    assert.throws(() => call("inspect_canvas", { candidates }));
  assert.equal(session.document, savedStudy);
  const testedJoint = call("inspect_canvas", {
    ...scoped,
    exploration: jointPreview,
  }).candidates.tradeSpace.points[0];
  assert.deepEqual(
    testedJoint.cases.map((c) => c.pass),
    [true, true, false],
  );
  // The heater has a supply limit that only binds at low resistance.
  // Include the study when searching so the returned trial can pass every case.
  const studyDrivers = { outputs: [area, delta], plot };
  const discover = (options) =>
    call("inspect_canvas", {
      jointTargetInputs: studyDrivers,
      exploration: gridTrial,
      ...options,
    }).jointTargetInputs;
  const identified = discover();
  assert.deepEqual(identified.study.constants, [thermal]);
  assert.deepEqual(identified.study.cases, saved.cases);
  assert.deepEqual(identified.study.requirements, [check]);
  const widthDriver = identified.items.find((d) => d.input === width);
  assert.deepEqual(
    [widthDriver.low, widthDriver.high, widthDriver.unit, widthDriver.current],
    [3, 5, "mm", 4],
  );
  assert.deepEqual(widthDriver.drives, [area]);
  assert.deepEqual(identified.items.find((d) => d.input === supply).drives, [
    check,
  ]);
  assert.ok(!identified.items.some((d) => d.input === thermal));
  const firstPage = discover({ limit: 1 });
  assert.equal(firstPage.pagination.hasMore, true);
  assert.deepEqual(discover({ offset: 1 }).items, identified.items.slice(1));
  const robust = {
    goals: [
      { output: power, mode: "atLeast", target: 10, unit: "W" },
      { output: current, mode: "atMost", target: 1.95, unit: "A" },
    ],
    inputs: [{ ...volts, low: 11, high: 16 }],
    study: { plot, cases: [0, 1, 2] },
  };
  const robustRead = (jointTarget) =>
    call("inspect_canvas", { jointTarget, exploration: gridTrial }).jointTarget;
  const found = robustRead(robust);
  assert.equal(found.inputs[0].current, 14);
  const fit = found.solutions[0];
  assert.equal(fit.matched, true);
  assert.deepEqual(
    fit.cases.map((c) => c.caseIndex),
    [0, 1, 2],
  );
  assert.ok(
    fit.cases.every(
      (c) => c.pass && c.checks[0].pass && c.results.every((r) => r.met),
    ),
  );
  const voltage = fit.values[0].value;
  assert.ok(voltage >= 11 && voltage <= 12);
  assert.ok(
    Math.abs(fit.cases[1].results[0].achieved - voltage ** 2 / 12) < 1e-9,
  );
  assert.ok(
    Math.abs(fit.cases[2].results[0].achieved - voltage ** 2 / 6) < 1e-9,
  );
  const robustPreview = call("inspect_canvas", {
    ...scoped,
    exploration: { ...gridTrial, low: 11, value: voltage },
  });
  assert.equal(robustPreview.exploration.trial.others[0].value, 4);
  assert.deepEqual(
    robustPreview.exploration.trial.keepInputs.map((v) => v.region),
    [supply, width],
  );
  assert.ok(
    robustPreview.candidates.tradeSpace.points[0].cases.every((c) => c.pass),
  );
  // The fixed 6 ohm case caps supply at 1.95 A * 6 ohm, even if the
  // nominal resistance can vary. Check the algebra and numerical replay
  // separately, retaining the held width assignment throughout.
  const boundaryRequest = {
    ...robust,
    inputs: [...robust.inputs, ohms],
    axis: supply,
    samples: 5,
  };
  const profile = (settings = {}, paging = {}) =>
    call("inspect_canvas", {
      exploration: gridTrial,
      jointBoundary: { ...boundaryRequest, ...settings },
      ...paging,
    }).jointBoundary;
  const supplyLimit = (result) =>
    result.necessary.bounds.find((b) => b.input === supply).high;
  assert.ok(Math.abs(supplyLimit(found) - 11.7) < 1e-7);
  const boundary = profile();
  assert.equal(boundary.necessary.conflict, false);
  assert.ok(Math.abs(supplyLimit(boundary) - 11.7) < 1e-7);
  assert.ok(
    boundary.necessary.steps.some(
      (step) =>
        step.input === supply &&
        step.caseIndex === 2 &&
        step.unit === "V" &&
        step.edge === "high" &&
        step.source === current &&
        step.path.includes(current),
    ),
  );
  const conflict = robustRead({ ...robust, inputs: [{ ...volts, low: 13 }] });
  assert.equal(conflict.necessary.conflict, true);
  assert.equal(conflict.necessary.contradiction.caseIndex, 2);
  assert.ok(!conflict.solutions.some((s) => s.matched));
  // Reaching 13 W at 12 ohm would violate the saved 24 W check at
  // 6 ohm. Loosening the current goal cannot repair that requirement.
  const caseTradeoffs = robustRead({
    ...robust,
    goals: [{ ...robust.goals[0], target: 13 }, robust.goals[1]],
    tradeoffs: true,
  }).tradeoffs;
  assert.deepEqual(
    caseTradeoffs.rows.map((r) => r.output),
    [power],
  );
  const repaired = caseTradeoffs.rows[0].solution;
  assert.deepEqual(
    repaired.cases.map((c) => c.caseIndex),
    [0, 1, 2],
  );
  assert.ok(repaired.cases.every((c) => c.pass && c.checks[0].pass));
  assert.equal(boundary.axis.current, 14);
  assert.equal(boundary.axis.input, supply);
  assert.equal(boundary.points[0].value, 11);
  assert.equal(boundary.points.at(-1).value, 16);
  assert.ok(boundary.points.length >= 5);
  assert.ok(boundary.evaluations > 0);
  assert.ok(
    boundary.points.every(
      (p) => !p.solution?.matched || p.value <= 11.7 + 1e-9,
    ),
  );
  const chosenPoint = boundary.points.find((p) => p.solution?.matched);
  assert.ok(chosenPoint.solution.cases.every((c) => c.pass));
  const settings = chosenPoint.solution.values;
  assert.equal(
    settings.find((v) => v.input === supply).value,
    chosenPoint.value,
  );
  const pointPreview = call("inspect_canvas", {
    ...scoped,
    exploration: {
      ...gridTrial,
      low: 11,
      high: 16,
      value: chosenPoint.value,
      others: [
        ...others,
        {
          input: resistance,
          value: settings.find((v) => v.input === resistance).value,
          unit: "ohm",
        },
      ],
    },
  });
  assert.ok(
    pointPreview.candidates.tradeSpace.points[0].cases.every((c) => c.pass),
  );
  assert.equal(pointPreview.exploration.trial.others[0].value, 4);
  const profilePage = profile({}, { limit: 2, offset: 1 });
  assert.equal(profilePage.pagination.total, boundary.points.length);
  assert.equal(profilePage.pagination.hasMore, true);
  assert.deepEqual(profilePage.points, boundary.points.slice(1, 3));
  assert.deepEqual(profilePage.necessary, boundary.necessary);
  for (const invalid of [
    { axis: width },
    { axis: power },
    { axis: null },
    { axis: 0 },
    { axis: "" },
    { inputs: robust.inputs },
    { inputs: [volts, volts] },
    { apply: true },
    { inputs: [volts, { ...ohms, unit: "kg" }] },
    { study: { ...robust.study, cases: [1, 1] } },
    ...[0, 1, 3.5, 101, NaN, "3", null].map((samples) => ({ samples })),
  ])
    assert.throws(() => profile(invalid));
  assert.throws(() => robustRead(boundaryRequest));
  assert.equal(session.document, savedStudy);
  const requirementOnly = robustRead({
    ...robust,
    goals: [{ output: area, target: 0.000016 }],
  });
  assert.equal(requirementOnly.solutions[0].matched, true);
  const subset = robustRead({
    ...robust,
    study: { plot, cases: [1] },
    goals: [{ output: power, mode: "atLeast", target: 13 }],
  });
  assert.deepEqual(
    subset.solutions[0].cases.map((c) => c.caseIndex),
    [1],
  );
  assert.equal(subset.solutions[0].matched, true);
  const missed = robustRead({
    ...robust,
    goals: [{ output: power, mode: "atLeast", target: 13 }],
  });
  assert.equal(missed.solutions[0].matched, false);
  assert.ok(missed.solutions[0].cases.some((c) => !c.pass));
  // At the current 4 mm trial, varying resistance cannot meet an area
  // target. Varying width can, but the supply must still pass all cases.
  const millimeters = { input: width, low: 3, high: 5, unit: "mm" };
  const comparisonRequest = {
    ...robust,
    goals: [{ output: area, mode: "atLeast", target: 0.000022 }],
    groups: [[ohms], [millimeters], [ohms, millimeters]],
  };
  const compare = (edits = {}, page = {}) =>
    call("inspect_canvas", {
      jointSensitivity: { ...comparisonRequest, ...edits },
      exploration: gridTrial,
      ...page,
    }).jointSensitivity;
  const sensitivity = compare();
  assert.equal(sensitivity.baseline.matched, false);
  assert.equal(sensitivity.rows.length, 3);
  assert.equal(sensitivity.pagination.hasMore, false);
  assert.deepEqual(
    sensitivity.rows.map((r) => r.solution.matched),
    [true, true, false],
  );
  const widthOnly = sensitivity.rows.find(
    (r) => r.axes.length === 1 && r.axes[0].input === width,
  );
  assert.equal(widthOnly.axes[0].current, 4);
  assert.equal(widthOnly.axes[0].unit, "mm");
  assert.deepEqual(
    widthOnly.probes.map((p) => p.value),
    [3.9, 4.1],
  );
  for (const probe of widthOnly.probes) {
    const reading = probe.results[0];
    assert.ok(Math.abs(reading.achieved - (probe.value / 1000) ** 2) < 1e-15);
    assert.equal(reading.output, area);
    assert.equal(reading.met, false);
    assert.equal(reading.name, saved.cases[reading.caseIndex].name);
  }
  assert.deepEqual(
    widthOnly.solution,
    robustRead({
      goals: comparisonRequest.goals,
      study: robust.study,
      inputs: [...robust.inputs, millimeters],
    }).solutions[0],
  );
  assert.ok(widthOnly.solution.cases.every((c) => c.pass));
  const combined = sensitivity.rows.find((r) => r.axes.length === 2);
  assert.equal(combined.solution.values.length, 3);
  const partialComparison = compare({}, { limit: 1 });
  assert.equal(partialComparison.pagination.hasMore, true);
  assert.equal(partialComparison.rows[0].solution.matched, false);
  assert.ok(partialComparison.evaluations < sensitivity.evaluations);
  assert.deepEqual(compare({}, { offset: 1, limit: 1 }).rows, [widthOnly]);
  assert.deepEqual(compare({}, { offset: 3 }).rows, []);
  for (const groups of [
    null,
    undefined,
    {},
    [],
    [[]],
    [ohms],
    [[volts]],
    [[ohms, ohms]],
    [[ohms], [ohms]],
    [
      [ohms, millimeters],
      [millimeters, ohms],
    ],
    [[ohms], [{ ...millimeters, input: thermal }]],
    [[ohms], [{ ...millimeters, unit: "kg" }]],
    [[{ ...millimeters, high: 1 }]],
    [[{ ...millimeters, apply: true }]],
  ])
    assert.throws(() => compare({ groups }, { limit: 1 }));
  assert.throws(() => compare({ apply: true }));
  assert.throws(() => robustRead(comparisonRequest));
  assert.equal(session.document, savedStudy);
  const badStudies = [
    null,
    {},
    { plot },
    { cases: [0] },
    { plot, cases: [0], apply: true },
    { plot: power, cases: [0] },
    ...[null, [], [1, 1], [3], ["0"], [0.5], [-1], "all"].map((cases) => ({
      plot,
      cases,
    })),
  ];
  for (const study of badStudies)
    assert.throws(() => robustRead({ ...robust, study }));
  assert.throws(() =>
    robustRead({
      ...robust,
      goals: [{ output: delta, target: 15 }],
      inputs: [{ input: thermal, low: 10, high: 30 }],
    }),
  );
  for (const jointTargetInputs of [
    null,
    {},
    { outputs: [power], unlock: true },
    { outputs: [power], plot: supply },
    ...[[], [power, power], [supply], [check]].map((outputs) => ({ outputs })),
  ])
    assert.throws(() => discover({ jointTargetInputs }));
  assert.equal(session.document, savedStudy);
  const result = stressed.candidates.tradeSpace;
  assert.deepEqual(result.scope, scope);
  assert.equal(result.check, check);
  assert.deepEqual(
    result.drivers.map((d) => d.id),
    [supply, resistance],
  );
  assert.deepEqual(result.frontier, ["original"]);
  assert.deepEqual(
    result.cases.map((c) => [c.passed, c.failed, c.unresolved]),
    [
      [2, 1, 0],
      [3, 0, 0],
      [1, 2, 0],
    ],
  );
  const [grid, base, light] = result.points;
  assert.equal(grid.x, 4);
  assert.equal(grid.yCase, 1);
  assert.equal(grid.status, "failed");
  assert.deepEqual(
    grid.cases.map((c) => c.pass),
    [false, true, false],
  );
  assert.deepEqual(
    grid.checks.map((c) => [c.id, c.caseIndex]),
    [[check, 2]],
  );
  assert.deepEqual(grid.driverValues, [
    { id: supply, value: "14 V", overridden: false },
    { id: resistance, value: "6 ohm", overridden: true },
  ]);
  assert.equal(grid.cases[0].y, 24.5);
  assert.equal(base.cases[2].y, 24);
  assert.ok(Math.abs(light.cases[0].y - 16.9) < 1e-12);
  assert.ok(Math.abs(light.cases[1].y - 169 / 12) < 1e-12);
  assert.deepEqual(
    stressed.exploration.trial.keepInputs.map((a) => a.region),
    [supply, width],
  );
  const warm = call("inspect_canvas", query({ scope: { plot, caseIndex: 1 } }))
    .candidates.tradeSpace;
  assert.equal(warm.points[0].status, "frontier");
  assert.equal(warm.points[0].y, grid.cases[1].y);
  assert.deepEqual(warm.cases, result.cases);
  const traced = call("inspect_canvas", query({ check: otherCheck })).candidates
    .tradeSpace;
  assert.deepEqual(
    traced.drivers.map((d) => d.id),
    [supply],
  );
  assert.deepEqual(
    traced.points.map((p) => p.driverValues[0].value),
    ["14 V", "12 V", "13 V"],
  );
  const seededTrial = call("inspect_canvas", {
    ...scoped,
    exploration: { ...loaded, value: 12.04 },
  }).candidates.tradeSpace.points[0];
  assert.ok(Math.abs(seededTrial.cases[0].y - 12.04 ** 2 / 10) < 1e-12);
  assert.ok(Math.abs(seededTrial.cases[2].y - 12.04 ** 2 / 6) < 1e-12);
  const invalidScopes = [
    null,
    {},
    { plot },
    { caseIndex: 0 },
    { ...scope, apply: true },
    { ...scope, plot: supply },
    ...[-1, 0.5, 3, "1", null].map((caseIndex) => ({ plot, caseIndex })),
  ];
  for (const invalid of invalidScopes)
    assert.throws(() => call("inspect_canvas", query({ scope: invalid })));
  for (const invalid of [null, otherCheck, power, "missing"])
    assert.throws(() =>
      call("inspect_canvas", query({ scope, check: invalid })),
    );
  const crossover = {
    plot,
    caseIndex: 0,
    output: power,
    outputUnit: "W",
    mode: "max",
    pair: ["trial", seed],
    input: supply,
    low: 10,
    high: 16,
    unit: "V",
    samples: 9,
    target: 18,
  };
  const stressReader = createMcpCanvas(
    session,
    { read: () => ({}) },
    {
      inspect: () => ({
        jointTarget: robust,
        jointSensitivity: comparisonRequest,
        jointBoundary: boundaryRequest,
        boundaryPoint: { value: chosenPoint.value, metric: current },
        exploration: { ...gridTrial, focus: true },
        candidateShelf: {
          open: true,
          scenarioIds: shortlist.ids,
          selected: "trial",
          tradeSpace: { ...tradeSpace, scope, check, selected: "trial" },
          robustness,
          robustSearch,
          assumptionDiscovery,
          crossover,
          crossoverValue: 10,
        },
      }),
    },
    { scope: "read" },
  );
  try {
    const read = (options) =>
      stressReader.call("read", "inspect_canvas", options);
    const info = await read({ candidates: { ids: shortlist.ids } });
    assert.deepEqual(info.candidates.studies, choices.studies);
    const { focus, ...exploration } = info.attention.exploration;
    assert.equal(focus, true);
    const shelfState = info.attention.candidateShelf;
    assert.deepEqual(shelfState.crossover, crossover);
    const sweep = {
      exploration,
      candidates: {
        ids: shelfState.scenarioIds,
        crossoverOptions: { plot, output: power },
        crossover: shelfState.crossover,
      },
    };
    const { crossoverOptions: available, crossover: series } = (
      await read(sweep)
    ).candidates;
    assert.equal(available.output.unit, "W");
    const axis = available.inputs.items.find((a) => a.input === supply);
    assert.deepEqual([axis.unit, axis.low, axis.high], ["V", 12, 16]);
    assert.deepEqual(
      series.designs.map((d) => d.id),
      crossover.pair,
    );
    const sample = series.points.items[0];
    assert.equal(sample.value, shelfState.crossoverValue);
    assert.equal(sample.leader, 0);
    assert.deepEqual(
      sample.readings.map((r) => r.value),
      [12.5, 10],
    );
    assert.ok(series.events.items.some((e) => e.kind === "target"));
    assert.ok(series.events.items.some((e) => e.kind === "check"));
    const event = series.events.items[0];
    const slice = (await read({ ...sweep, offset: event.right, limit: 1 }))
      .candidates.crossover;
    assert.deepEqual(slice.points.items, [series.points.items[event.right]]);
    assert.equal(slice.points.pagination.total, series.points.pagination.total);
    const events = (await read({ ...sweep, offset: 1, limit: 1 })).candidates
      .crossover.events;
    assert.deepEqual(events.items, [series.events.items[1]]);
    const preview = async (crossoverPoint) =>
      (
        await read({
          ...sweep,
          candidates: { ...sweep.candidates, crossoverPoint },
        })
      ).candidates.crossoverPoint;
    const point = await preview({ design: seed, value: sample.value });
    assert.equal(point.exploration.fromScenario, seed);
    assert.equal(point.exploration.reference, 13);
    const probe = await read({ exploration: point.exploration });
    assert.equal(
      probe.exploration.trial.rows.find((r) => r.id === power).trial.value,
      "10 W",
    );
    const fromTrial = await preview({ design: "trial", value: sample.value });
    assert.equal(fromTrial.exploration.reference, 14);
    const trialReplay = (await read({ exploration: fromTrial.exploration }))
      .exploration.trial;
    assert.equal(trialReplay.others.find((r) => r.input === width).value, 4);
    assert.equal(
      trialReplay.rows.find((r) => r.id === power).trial.value,
      "12.5 W",
    );
    const mapped = await read({
      exploration,
      candidates: {
        ids: shelfState.scenarioIds,
        crossover: {
          ...crossover,
          second: {
            input: resistance,
            low: 6,
            high: 12,
            unit: "ohm",
            samples: 5,
          },
        },
        crossoverPoint: { design: "trial", value: sample.value, y: 12 },
      },
    });
    const mapTrial = (
      await read({ exploration: mapped.candidates.crossoverPoint.exploration })
    ).exploration.trial;
    assert.equal(mapTrial.others.find((o) => o.input === resistance).value, 12);
    assert.equal(mapTrial.others.find((o) => o.input === width).value, 4);
    const nominalHeld = await read({
      exploration: {
        ...exploration,
        others: exploration.others.map((o) =>
          o.input === width ? { ...o, value: 3 } : o,
        ),
      },
      candidates: {
        ...sweep.candidates,
        crossoverPoint: { design: "trial", value: sample.value },
      },
    });
    assert.equal(
      nominalHeld.candidates.crossoverPoint.exploration.others.find(
        (o) => o.input === width,
      ).value,
      3,
    );
    for (const invalid of [
      { design: "original", value: sample.value },
      { design: seed, value: 10.012345 },
      { design: seed, value: sample.value, y: 1 },
      { design: seed, value: sample.value, apply: true },
    ]) {
      await assert.rejects(preview(invalid));
    }
    await assert.rejects(
      read({
        candidates: {
          ids: shortlist.ids,
          crossoverPoint: { design: seed, value: sample.value },
        },
      }),
    );
    await assert.rejects(read({ candidates: sweep.candidates }));
    for (const patch of [
      { pair: [seed, seed] },
      { pair: [seed, "missing"] },
      { input: thermal },
      { samples: 1 },
      { unit: "kg" },
      { outputUnit: "kW" },
      { target: "18" },
      { apply: true },
    ])
      await assert.rejects(
        read({
          ...sweep,
          candidates: {
            ...sweep.candidates,
            crossover: { ...crossover, ...patch },
          },
        }),
      );
    await assert.rejects(
      read({
        candidates: {
          ids: shortlist.ids,
          crossoverOptions: { plot, output: power, apply: true },
        },
      }),
    );
    assert.deepEqual(shelfState.robustness, robustness);
    assert.deepEqual(shelfState.robustSearch, robustSearch);
    const optimizedReplay = await read({
      candidates: {
        ids: shelfState.scenarioIds,
        robustSearch: shelfState.robustSearch,
      },
      exploration,
    });
    assert.deepEqual(optimizedReplay.candidates.robustSearch, optimized);
    const replayVerified = await read({
      exploration:
        optimizedReplay.candidates.robustSearch.options[0].exploration,
      candidates: { ids: ["original"], robustness: conditions },
    });
    assert.deepEqual(
      replayVerified.candidates.robustness,
      trialPreview.candidates.robustness,
    );
    for (const args of invalidSearch) await assert.rejects(read(args));
    assert.deepEqual(shelfState.assumptionDiscovery, assumptionDiscovery);
    const repeatedFindings = await read({
      candidates: {
        ids: shelfState.scenarioIds,
        assumptionDiscovery: shelfState.assumptionDiscovery,
      },
      exploration,
    });
    const replayed = repeatedFindings.candidates.assumptionDiscovery;
    assert.deepEqual(replayed, findings);
    const verified = await read({
      exploration: replayed.alternatives.items[0].exploration,
      candidates: { ids: ["original"], robustness: conditions },
    });
    assert.deepEqual(verified.candidates.robustness.rows[0], expandedRow);
    for (const args of invalidDiscovery) await assert.rejects(read(args));
    const sampleReplay = await read({
      candidates: {
        ids: shelfState.scenarioIds,
        robustness: shelfState.robustness,
        robustnessInputs,
      },
      exploration,
    });
    assert.deepEqual(sampleReplay.candidates.robustness, report);
    assert.deepEqual(sampleReplay.candidates.robustnessInputs, eligible);
    for (const candidates of invalidRobustness)
      await assert.rejects(read({ candidates }));
    const repeated = await read({
      jointTarget: info.attention.jointTarget,
      jointSensitivity: info.attention.jointSensitivity,
      jointBoundary: info.attention.jointBoundary,
      jointTargetInputs: studyDrivers,
      exploration,
      xray: { id: check },
    });
    assert.deepEqual(repeated.jointTarget, found);
    assert.deepEqual(repeated.jointSensitivity, sensitivity);
    assert.deepEqual(info.attention.jointBoundary, boundaryRequest);
    assert.deepEqual(repeated.jointBoundary, boundary);
    const selectionPoint = info.attention.boundaryPoint;
    assert.equal(selectionPoint.metric, current);
    assert.equal(
      repeated.jointBoundary.points.find(
        (p) => p.value === selectionPoint.value,
      ).solution.matched,
      true,
    );
    await assert.rejects(
      read({ jointBoundary: { ...boundaryRequest, axis: check } }),
    );
    await assert.rejects(
      read({ jointBoundary: { ...boundaryRequest, samples: 1 } }),
    );
    await assert.rejects(
      read({ jointBoundary: { ...boundaryRequest, apply: true } }),
    );
    await assert.rejects(
      read({ jointSensitivity: { ...comparisonRequest, groups: [[volts]] } }),
    );
    await assert.rejects(
      read({
        jointSensitivity: {
          ...comparisonRequest,
          groups: [[{ ...ohms, apply: true }]],
        },
      }),
    );
    assert.deepEqual(repeated.jointTargetInputs, identified);
    assert.ok(repeated.xray.rows.some((r) => r.id === supply));
    for (const study of badStudies)
      await assert.rejects(read({ jointTarget: { ...robust, study } }));
    await assert.rejects(
      read({ jointTargetInputs: { ...studyDrivers, outputs: [width] } }),
    );
    const { selected: selection, ...settings } =
      info.attention.candidateShelf.tradeSpace;
    assert.equal(selection, "trial");
    assert.deepEqual(
      (await read(query(settings))).candidates.tradeSpace,
      result,
    );
    await assert.rejects(read(query({ scope, check: otherCheck })));
    await assert.rejects(read(query({ scope: { plot, caseIndex: 3 } })));
  } finally {
    stressReader.close();
  }
  assert.equal(session.document, savedStudy);
  // An explicit reviewed save must include the seed's unadjusted assignments.
  const beforeSave = session.state;
  const adjustedId = save(
    "Expanded voltage",
    expandedPreview.exploration.trial.keepInputs,
  );
  const kept = call("inspect_canvas", {
    candidates: { ids: [adjustedId], robustness: conditions },
  }).candidates.robustness.rows[0];
  assert.equal(kept.corners.worst.value, expanded.worst);
  assert.equal(kept.passed, conditions.samples);
  session.undo();
  assert.deepEqual(session.state, beforeSave);
  const robustId = save(
    "Optimized voltage",
    savedPreview.exploration.trial.keepInputs,
  );
  const retained = call("inspect_canvas", {
    candidates: { ids: [robustId], robustness: conditions },
  }).candidates.robustness.rows[0];
  assert.equal(retained.corners.worst.value, bestSaved.worst);
  assert.equal(retained.passed, bestSaved.passed);
  const reopened = call("inspect_canvas", {
    exploration: { ...request, low: 10, fromScenario: robustId },
  }).exploration.trial;
  assert.equal(reopened.others.find((a) => a.input === width).value, 5);
  assert.equal(reopened.others.find((a) => a.input === thermal).value, 30);
  session.undo();
  assert.deepEqual(session.state, beforeSave);
  {
    // A saved investigation stores settings only. Inspect, branch and replay
    // through the same guarded surface exposed to built-in chat and MCP.
    const list = (options = {}) =>
      call("inspect_canvas", { investigations: true, ...options })
        .investigations;
    const editStudy = (...edits) =>
      call("prepare_edit", {
        explanation: "Save a reproducible design investigation",
        batch: { expectedDocumentId: session.document.id, edits },
      });
    const investigationEdit = {
      operation: "saveInvestigation",
      name: "Voltage limits",
      note: "Test the voltage cap",
      ids: shortlist.ids,
      request: { ...assumptionDiscovery, from: seed },
    };
    assert.equal(list().pagination.total, 0);
    // A crossover replays the pair under the original assumptions, without
    // saving any derived samples or ephemeral trial IDs.
    assert.throws(() =>
      editStudy({ ...investigationEdit, request: crossover }),
    );
    const { outputUnit, ...unstamped } = crossover;
    const savedSweep = { ...unstamped, pair: ["original", seed] };
    const preview = call("inspect_canvas", {
      candidates: { ids: shortlist.ids, crossover: savedSweep },
    }).candidates.crossover;
    const proposed = editStudy({ ...investigationEdit, request: savedSweep });
    assert.equal(list().pagination.total, 0);
    assistant.apply(proposed.id);
    const [stored] = list().items;
    assert.equal(stored.mode, "crossover");
    assert.equal(stored.status, "ready");
    assert.deepEqual(stored.request, { ...savedSweep, outputUnit });
    const replayed = call("inspect_canvas", {
      candidates: { ids: stored.ids, [stored.mode]: stored.request },
    }).candidates.crossover;
    assert.deepEqual(replayed, preview);
    session.undo();
    assert.deepEqual(session.state, beforeSave);
    for (const investigations of [false, null, {}, 1])
      assert.throws(() => list({ investigations }));
    for (const invalid of [
      { ids: ["original", "missing"] },
      { ids: ["original"] },
      { ids: [seed, seed] },
      { request: assumptionDiscovery },
      { request: { ...investigationEdit.request, expansion: 0 } },
      { request: { ...investigationEdit.request, caseIndex: 3 } },
      {
        request: {
          ...investigationEdit.request,
          inputs: [{ input: supply, low: 9, high: 11, unit: "A" }],
        },
      },
      { request: { ...investigationEdit.request, matched: true } },
      { id: "not-an-investigation" },
      { name: "  " },
      { note: 1 },
      { result: {} },
    ])
      assert.throws(() => editStudy({ ...investigationEdit, ...invalid }));
    assert.throws(() =>
      editStudy({ operation: "removeInvestigation", id: "unknown" }),
    );
    assert.throws(() =>
      editStudy(investigationEdit, {
        operation: "removeInvestigation",
        id: "unknown",
      }),
    );
    assert.deepEqual(session.state, beforeSave);
    const proposal = editStudy(investigationEdit);
    assert.equal(list().pagination.total, 0);
    assert.ok(
      assistantReviewChanges(proposal).some(
        (c) => c.id === plot && c.after.includes("Voltage limits"),
      ),
    );
    assistant.apply(proposal.id);
    const first = list().items[0];
    assert.ok(first.id);
    assert.equal(first.status, "ready");
    assert.equal(first.mode, "assumptionDiscovery");
    assert.equal(first.name, investigationEdit.name);
    assert.equal(first.note, investigationEdit.note);
    assert.deepEqual(first.ids, shortlist.ids);
    assert.deepEqual(first.request, investigationEdit.request);
    const setupRead = call("inspect_canvas", { investigation: plot });
    assert.equal(setupRead.investigation.study.investigations, undefined);
    assert.equal(
      setupRead.plots.find((p) => p.id === plot).investigationCount,
      1,
    );
    assert.throws(() =>
      editStudy({
        operation: "setInvestigation",
        source: plot,
        study: { space: study, investigations: [first] },
      }),
    );
    const readerStudy = createMcpCanvas(
      session,
      { read: () => ({}) },
      {
        inspect: () => ({
          candidateShelf: { open: true, investigationId: first.id },
        }),
      },
      { scope: "read" },
    );
    try {
      const read = (opts) => readerStudy.call("read", "inspect_canvas", opts);
      const info = await read({ investigations: true });
      const selected = info.investigations.items.find(
        (entry) => entry.id === info.attention.candidateShelf.investigationId,
      );
      assert.deepEqual(selected, first);
      const replay = await read({
        candidates: { ids: selected.ids, [selected.mode]: selected.request },
      });
      assert.deepEqual(
        replay.candidates.assumptionDiscovery,
        call("inspect_canvas", {
          candidates: {
            ids: shortlist.ids,
            assumptionDiscovery: investigationEdit.request,
          },
        }).candidates.assumptionDiscovery,
      );
      await assert.rejects(read({ investigations: "true" }));
    } finally {
      readerStudy.close();
    }
    const retune = editStudy({
      ...investigationEdit,
      id: first.id,
      request: {
        ...investigationEdit.request,
        inputs: [{ input: supply, low: 9, high: 11, unit: "V" }],
      },
    });
    const updated = assistantReviewChanges(retune).find((c) => c.id === plot);
    assert.match(updated.before, /9–10.5 V/);
    assert.match(updated.after, /9–11 V/);
    assistant.apply(retune.id);
    assert.equal(list().items[0].request.inputs[0].high, 11);
    session.undo();
    assert.deepEqual(list().items, [first]);
    const revise = {
      ...investigationEdit,
      id: first.id,
      name: "Warm comparison",
      request: { ...robustness, caseIndex: 1 },
    };
    const branch = {
      ...investigationEdit,
      name: "Voltage search",
      request: { ...robustSearch, from: seed },
    };
    assistant.apply(editStudy(revise, branch).id);
    const revised = list({ limit: 1 });
    assert.equal(revised.pagination.hasMore, true);
    assert.equal(revised.items[0].id, first.id);
    assert.equal(revised.items[0].mode, "robustness");
    assert.equal(revised.items[0].caseName, "Warm");
    assert.equal(revised.items[0].request.caseIndex, 1);
    const second = list({ limit: 1, offset: 1 }).items[0];
    assert.notEqual(second.id, first.id);
    assert.equal(second.mode, "robustSearch");
    assert.deepEqual(
      call("inspect_canvas", {
        candidates: { ids: second.ids, [second.mode]: second.request },
      }).candidates.robustSearch,
      savedSearch,
    );
    assistant.apply(
      editStudy({
        operation: "setDesignSpace",
        plot,
        space: { ...study, cases: study.cases.slice().reverse() },
      }).id,
    );
    assert.equal(list().items[0].request.caseIndex, 2);
    assistant.apply(
      editStudy({
        operation: "setDesignSpace",
        plot,
        space: { ...study, cases: study.cases.slice(1) },
      }).id,
    );
    const unavailable = list().items[0];
    assert.equal(unavailable.status, "unavailable");
    assert.match(unavailable.issue, /Warm/);
    assert.equal(list().items[1].status, "ready");
    assistant.apply(
      editStudy({ operation: "removeInvestigation", id: unavailable.id }).id,
    );
    assert.deepEqual(list().items, [second]);
    session.undo();
    assert.deepEqual(list().items, [unavailable, second]);
    session.undo();
    assert.equal(list().items[0].status, "ready");
    session.undo();
    assert.deepEqual(list().items, [revised.items[0], second]);
    session.undo();
    assert.deepEqual(list().items, [first]);
    session.undo();
    assert.deepEqual(session.state, beforeSave);
  }
  assistant.end("candidates");
  session.setResultDisplayUnit(power, "kW");
  assistant.begin("scaled-pull", "read-only");
  const scaledPull = assistant.tool("scaled-pull", "inspect_canvas", {
    trialTarget: { ...desired, inputs: [volts], unit: "kW", target: 0.032 },
  }).trialTarget.drivers[0].pull;
  assert.deepEqual(scaledPull, { value: 16, achieved: 0.032, matched: true });
  assistant.end("scaled-pull");
} finally {
  assistant.close();
  session.dispose();
}
// A two-input scan and a three-input combination both change the winner.
// Keep the third move in the map and verify the cursor replays all three.
{
  const sheet = new RegionSession();
  const [a, b, c, sign, metric] = [
    "rise = 0",
    "fall = 0",
    "loss = 0",
    "gain = 1",
    "score = gain * (1.2 - rise - fall - loss)",
  ].map((text) => {
    const id = sheet.create();
    assert.ok(sheet.write(id, text).ok, text);
    return id;
  });
  const plot = sheet.addPlot(metric, a);
  setDesignSpace(sheet, plot, {
    variables: [a, b, c].map((id) => ({ id, low: 0, high: 1, steps: 3 })),
    objective: { id: metric, mode: "max" },
    requirements: [],
    cases: [],
  });
  const other = sheet.saveScenario("Negative gain", [
    { region: sign, text: "gain = -1" },
  ]);
  const ids = [sheet.state.active, other];
  const settings = {
    plot,
    caseIndex: 0,
    pair: ids,
    output: metric,
    mode: "max",
  };
  const before = sheet.document;
  const beforePage = sheet.state;
  const writer = createCanvasAssistant(sheet);
  let cursor;
  const reader = createMcpCanvas(
    sheet,
    { read: () => ({}) },
    { inspect: () => ({ candidateShelf: cursor }) },
    { scope: "read" },
  );
  try {
    writer.begin("maps", "reviewed-edits");
    const tool = (name, args = {}) => writer.tool("maps", name, args);
    const inspect = (args) => reader.call("read", "inspect_canvas", args);
    const read = async (request, options = {}) =>
      (await inspect({ candidates: { ids, ...request }, ...options }))
        .candidates;
    const { interactions, combinations } = await read({
      interactions: settings,
      combinations: settings,
    });
    assert.equal(interactions.total, 3);
    assert.equal(interactions.tested, 3);
    assert.equal(interactions.truncated, false);
    const pair = interactions.findings.items.find((f) => f.kind === "lead");
    assert.ok(pair);
    assert.equal(combinations.inputs, 3);
    const triple = combinations.findings.items.find((f) => f.kind === "lead");
    assert.equal(triple.verifiedSubsets, 7);
    assert.equal(triple.changes.length, 3);
    assert.equal(triple.baseline.leader, 0);
    assert.equal(triple.combined.leader, 1);
    assert.deepEqual(
      triple.without.map((p) => p.leader),
      [0, 0, 0],
    );
    assert.equal(triple.request.held.length, 1);
    const part = (
      await read({ interactions: settings }, { limit: 1, offset: 1 })
    ).interactions.findings;
    assert.deepEqual(part.items, [interactions.findings.items[1]]);
    assert.equal(part.pagination.total, interactions.findings.items.length);
    for (const witness of [pair, triple]) {
      const { request: crossover, x, y } = witness;
      cursor = {
        open: true,
        scenarioIds: ids,
        crossover,
        crossoverValue: x,
        crossoverY: y,
      };
      const active = (await inspect({})).attention.candidateShelf;
      assert.deepEqual(active, cursor);
      const pick = {
        design: other,
        value: active.crossoverValue,
        y: active.crossoverY,
      };
      const { crossover: map, crossoverPoint } = await read({
        crossover: active.crossover,
        crossoverPoint: pick,
      });
      assert.equal(map.xs.pagination.total, crossover.samples);
      assert.equal(map.ys.pagination.total, crossover.second.samples);
      assert.equal(
        map.points.pagination.total,
        crossover.samples * crossover.second.samples,
      );
      const offset =
        map.ys.items.indexOf(y) * map.xs.pagination.total +
        map.xs.items.indexOf(x);
      const cell = (await read({ crossover }, { offset, limit: 1 })).crossover
        .points.items[0];
      assert.equal(cell.value, x);
      assert.equal(cell.y, y);
      assert.equal(cell.leader, 1);
      const { trial } = (
        await inspect({ exploration: crossoverPoint.exploration })
      ).exploration;
      assert.equal(trial.value, x);
      assert.equal(
        trial.others.find((o) => o.input === crossover.second.input).value,
        y,
      );
      for (const h of crossover.held ?? [])
        assert.equal(
          trial.others.find((o) => o.input === h.input).value,
          h.value,
        );
      for (const patch of [
        { y: undefined },
        { y: -1 },
        { value: -1 },
        { design: "missing" },
        { apply: true },
      ]) {
        await assert.rejects(
          read({ crossover, crossoverPoint: { ...pick, ...patch } }),
        );
      }
    }
    for (const op of ["interactions", "combinations"]) {
      for (const patch of [
        { apply: true },
        { outputUnit: "m" },
        { pair: [other, other] },
      ])
        await assert.rejects(read({ [op]: { ...settings, ...patch } }));
    }
    const crossover = triple.request;
    const held = crossover.held[0];
    for (const patch of [
      { second: null },
      { second: { ...crossover.second, input: crossover.input } },
      { second: { ...crossover.second, unit: "kg" } },
      { held: [held, held] },
      { held: [{ ...held, input: crossover.input }] },
      { held: [{ ...held, unit: "kg" }] },
    ])
      await assert.rejects(read({ crossover: { ...crossover, ...patch } }));
    const { second, ...one } = crossover;
    await assert.rejects(read({ crossover: one }));
    assert.equal(sheet.document, before);
    const save = (request) =>
      tool("prepare_edit", {
        explanation: "Keep this decision map",
        batch: {
          expectedDocumentId: sheet.document.id,
          edits: [
            {
              operation: "saveInvestigation",
              name: "Joint effect",
              ids,
              request,
            },
          ],
        },
      });
    assert.throws(() => save({ ...crossover, held: [held, held] }));
    const proposal = save(crossover);
    assert.equal(sheet.document, before);
    writer.apply(proposal.id);
    const saved = tool("inspect_canvas", { investigations: true })
      .investigations.items[0];
    assert.equal(saved.mode, "crossover");
    assert.deepEqual(saved.request, { ...crossover, outputUnit: "" });
    const replay = tool("inspect_canvas", {
      candidates: { ids: saved.ids, [saved.mode]: saved.request },
    }).candidates.crossover;
    assert.deepEqual(replay, (await read({ crossover })).crossover);
    sheet.undo();
    assert.deepEqual(sheet.state, beforePage);
  } finally {
    reader.close();
    writer.close();
    sheet.dispose();
  }
}
console.log(
  "Agent exploration samples, joint targets, sensitivity comparisons, feasibility boundaries, candidate robustness, robust optimization, assumption discovery and Focus trials verified through built-in and MCP reads, including exact values, references, units, check margins, pagination and no mutations.",
);
