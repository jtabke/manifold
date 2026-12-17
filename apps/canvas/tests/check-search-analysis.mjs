import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  summarizeCanvas,
  assistantCapabilities,
} from "../src/regions/assistantCanvas.ts";
import {
  analyzeCaseMargins,
  computeCanvasPareto,
  computeComponentSwaps,
  computeSensitivityTornado,
  computeToleranceAudit,
  optimizeAllVariables,
} from "../src/regions/searchAnalysis.ts";
import { solveSizingClosure } from "../src/regions/sizingClosure.ts";
import { solveParetoFrontier } from "../src/regions/frontierSolver.ts";
import {
  discoverCsvHardwareCatalogs,
  evaluateHardwareCatalog,
} from "../src/regions/componentCatalog.ts";
import { createLiveSolver } from "../src/regions/liveDesign.ts";
import { designSpaceDimensions } from "../src/regions/designSpaceInputs.ts";

// 1. Implicit fixed-point sizing closure (coupled MTOW snowball: mtow = 12 kg + 0.25 * mtow -> 16 kg).
{
  const session = new RegionSession();
  const dry = session.create({ x: 40, y: 40 });
  assert.equal(session.write(dry, "dry = 12 kg").ok, true);
  const guess = session.create({ x: 40, y: 100 });
  assert.equal(session.write(guess, "mtow_guess = 10 kg").ok, true);
  const battery = session.create({ x: 40, y: 160 });
  assert.equal(session.write(battery, "battery = 0.25 * mtow_guess").ok, true);
  const calc = session.create({ x: 40, y: 220 });
  assert.equal(session.write(calc, "mtow_calc = dry + battery").ok, true);
  const unrelated = session.create({ x: 40, y: 280 });
  assert.equal(session.write(unrelated, "span = 3 m").ok, true);

  const closure = solveSizingClosure(session.state, {
    inputId: guess,
    targetId: calc,
  });
  assert.equal(closure.converged, true);
  assert.ok(
    Math.abs(closure.value - 16) < 1e-3,
    `Expected 16 kg, got ${closure.value}`,
  );
  assert.ok(Math.abs(closure.residual) < 1e-3);
  assert.ok(closure.iterations.length >= 2 && closure.iterations.length <= 10);

  // Agent interface parity + validation
  const agentClosure = summarizeCanvas(session, {
    sizingClosure: { inputId: guess, targetId: calc },
  });
  assert.equal(agentClosure.sizingClosure.converged, true);
  assert.ok(Math.abs(agentClosure.sizingClosure.value - 16) < 1e-3);

  // Reject incompatible dimensions and non-dependent targets
  assert.throws(
    () =>
      solveSizingClosure(session.state, {
        inputId: guess,
        targetId: unrelated,
      }),
    /depend/,
  );
  const lengthCalc = session.create({ x: 40, y: 340 });
  assert.equal(
    session.write(lengthCalc, "wing_len = span + mtow_guess / (1 kg/m)").ok,
    true,
  );
  assert.throws(
    () =>
      solveSizingClosure(session.state, {
        inputId: guess,
        targetId: lengthCalc,
      }),
    /physical dimensions/,
  );
  assert.throws(
    () =>
      summarizeCanvas(session, {
        sizingClosure: { inputId: guess, targetId: calc, tolerance: -1 },
      }),
    /tolerance/,
  );
  session.dispose();
}

// 2. Multi-case Margin Budget, Sensitivity Tornado, ±% Tolerance Audit, Pareto Frontier,
//    Component Swaps, Multi-Var Optimize, and Agent Inspection Parity.
{
  const session = new RegionSession();
  const glide = session.create({ x: 40, y: 40 });
  assert.equal(session.write(glide, "glide = 14").ok, true);
  const usable = session.create({ x: 40, y: 100 });
  assert.equal(session.write(usable, "usable = 0.85").ok, true);
  const dry = session.create({ x: 40, y: 160 });
  assert.equal(session.write(dry, "dry = 15 kg").ok, true);
  const score = session.create({ x: 40, y: 220 });
  assert.equal(
    session.write(score, "headroom = glide * usable - dry / (2 kg)").ok,
    true,
  );
  const minMargin = session.create({ x: 40, y: 280 });
  assert.equal(session.write(minMargin, "headroom >= 3").ok, true);

  const space = {
    variables: [
      { id: glide, low: 10, high: 18, steps: 5 },
      { id: usable, low: 0.7, high: 0.95, steps: 5 },
    ],
    objective: { id: score, mode: "max" },
    requirements: [minMargin],
    cases: [
      { name: "Heavy dry", inputs: { [dry]: 16 } },
      { name: "Light dry", inputs: { [dry]: 14 } },
    ],
  };
  const spaceWithDims = {
    ...space,
    dimensions: designSpaceDimensions(session.state, space),
  };

  const problemA = session.editEngineeringProblem({
    save: {
      name: "A · Baseline",
      space: spaceWithDims,
      limits: { [score]: 3.5 },
    },
  });
  const liveA = {
    inputs: { [glide]: 14, [usable]: 0.85 },
    free: [],
    objective: score,
    limits: { [score]: 3.5 },
    stress: false,
    budget: 16,
  };
  const discA = session.editEngineeringProblem({
    discovery: {
      save: {
        problem: problemA,
        name: "Initial",
        live: liveA,
        view: { order: [glide, usable], focus: {} },
      },
    },
  });

  // Create sibling concept B with lighter dry mass case to test Swaps
  const spaceB = {
    ...space,
    cases: [{ name: "Lighter dry", inputs: { [dry]: 13.5 } }],
  };
  const problemB = session.editEngineeringProblem({
    save: {
      name: "B · Lighter frame",
      space: {
        ...spaceB,
        dimensions: designSpaceDimensions(session.state, spaceB),
      },
      limits: { [score]: 3.5 },
    },
  });
  session.editEngineeringProblem({
    discovery: {
      save: {
        problem: problemB,
        name: "Lighter",
        live: liveA,
        view: { order: [glide, usable], focus: {} },
      },
    },
  });

  const viewId = session.createLiveView(
    {
      title: "A · Baseline",
      width: 640,
      height: 480,
      columns: 1,
      panels: [
        { id: "design", kind: "search", source: problemA, entry: discA },
      ],
    },
    { x: 400, y: 40 },
  );

  const probObj = session.state.problems.find((p) => p.id === problemA);
  const solved = createLiveSolver(session.state, probObj, false)(liveA);

  // Case margin budget sorted worst-first (Heavy dry has lowest margin!)
  const margins = analyzeCaseMargins(
    session.state,
    probObj,
    liveA,
    solved.point,
  );
  assert.equal(margins.length, 3);
  assert.equal(margins[0].name, "Heavy dry");

  // Sensitivity tornado ranks glide, usable, and dry (case override)
  const tornado = computeSensitivityTornado(
    session.state,
    probObj,
    liveA,
    solved,
  );
  assert.ok(tornado.length >= 2);
  assert.ok(tornado[0].bestGain >= tornado[1].bestGain);

  // Deterministic ±5% tolerance audit + measureFirst
  const audit = computeToleranceAudit(session.state, probObj, liveA, 5);
  assert.equal(audit.tolerancePct, 5);
  assert.ok(audit.evaluated >= 28);
  assert.ok(audit.measureFirst.length === 2);
  assert.throws(
    () => computeToleranceAudit(session.state, probObj, liveA, 0),
    /between 0.1% and 50%/,
  );
  assert.throws(
    () => computeToleranceAudit(session.state, probObj, liveA, 60),
    /between 0.1% and 50%/,
  );

  // Multi-variable Optimize Here improves score significantly
  const opt = optimizeAllVariables(session.state, probObj, liveA);
  assert.ok(opt.afterScore > opt.beforeScore);
  assert.equal(opt.afterMatch, true);

  // Canvas Pareto frontier
  const pareto = computeCanvasPareto(
    session.state,
    probObj,
    liveA,
    [],
    solved.point,
  );
  assert.ok(pareto.options.length >= 2);
  assert.ok(pareto.frontier.length >= 1);

  // Component/Concept Swaps includes sibling B · Lighter frame with reference cross-check
  const swaps = computeComponentSwaps(session.state, probObj, liveA, solved);
  assert.ok(swaps.some((s) => s.name === "B · Lighter frame" && s.delta > 0));

  // Multi-variable Pareto frontier solver + contrasting knee concepts
  const mvFrontier = solveParetoFrontier(session.state, probObj, liveA, {
    xAxis: `var:${glide}`,
    budget: 80,
  });
  assert.ok(mvFrontier.evaluated >= 40);
  assert.ok(mvFrontier.frontier.length >= 3);
  assert.ok(mvFrontier.knees.length >= 2);
  assert.throws(
    () => solveParetoFrontier(session.state, probObj, liveA, { budget: 5 }),
    /12 and 400/,
  );
  assert.throws(
    () =>
      solveParetoFrontier(session.state, probObj, liveA, {
        xAxis: "var:nonexistent",
      }),
    /valid Pareto horizontal axis/,
  );

  // Discrete Hardware Catalog evaluation (optimizing continuous sizing per option)
  const catalog = evaluateHardwareCatalog(session.state, probObj, liveA, [
    { id: "hw-heavy", name: "Heavy Pack", overrides: { [dry]: 16.5 } },
    { id: "hw-light", name: "Ultra-Light Pack", overrides: { [dry]: 12.5 } },
  ]);
  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].name, "Ultra-Light Pack");
  assert.ok(catalog[0].score > catalog[1].score);
  assert.throws(
    () =>
      evaluateHardwareCatalog(session.state, probObj, liveA, [
        { id: "bad", name: "Bad", overrides: { missing: 1 } },
      ]),
    /Unknown input/,
  );

  // CSV Hardware Catalog auto-discovery on canvas
  const csvId = session.importData(
    "BatteryCatalog.csv",
    "Option,dry (kg),usable\nMolicel P45B,14.2,0.9\nAmprius Si-Anode,12.8,0.88\n",
    { x: 40, y: 400 },
  );
  assert.ok(csvId);
  const discovered = discoverCsvHardwareCatalogs(session.state, probObj);
  assert.equal(discovered.length, 2);
  assert.equal(discovered[0].name, "Molicel P45B");

  // Agent discovery & inspection parity + invalid rejection
  const caps = assistantCapabilities();
  assert.match(caps.canvas.workspaceModes, /sizingClosure/);
  assert.match(caps.canvas.workspaceModes, /tolerancePct/);
  assert.match(caps.canvas.workspaceModes, /frontier/);
  assert.match(caps.canvas.workspaceModes, /catalog/);

  const inspected = summarizeCanvas(session, {
    liveView: {
      id: viewId,
      panel: "design",
      analysis: true,
      tolerancePct: 5,
      frontier: { xAxis: `var:${glide}`, budget: 60 },
      catalog: true,
    },
  });
  assert.ok(inspected.liveView.search.analysis.caseMargins.length === 3);
  assert.ok(inspected.liveView.search.analysis.tornado.length >= 2);
  assert.ok(
    inspected.liveView.search.analysis.optimize.afterScore > opt.beforeScore,
  );
  assert.equal(
    inspected.liveView.search.analysis.toleranceAudit.tolerancePct,
    5,
  );
  assert.ok(inspected.liveView.search.frontier.frontier.length >= 3);
  assert.ok(inspected.liveView.search.frontier.knees.length >= 2);
  assert.equal(inspected.liveView.search.catalog.length, 2);
  assert.equal(inspected.liveView.search.catalog[0].name, "Molicel P45B");
  assert.ok(
    inspected.liveView.search.catalog[0].score >
      inspected.liveView.search.catalog[1].score,
  );
  assert.throws(
    () =>
      summarizeCanvas(session, {
        liveView: { id: viewId, panel: "design", tolerancePct: 99 },
      }),
    /between 0.1% and 50%/,
  );
  assert.throws(
    () =>
      summarizeCanvas(session, {
        liveView: { id: viewId, panel: "design", frontier: { budget: 9999 } },
      }),
    /12 and 400/,
  );
  session.dispose();
}

console.log(
  "Search analytics, ±tolerance audit, Pareto frontier, swaps, multi-var optimize, sizing closure, and agent parity passed.",
);
