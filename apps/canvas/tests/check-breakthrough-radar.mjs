import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { solveJointSystem } from "../src/regions/jointSolver.ts";
import {
  analyzeBreakthroughRadar,
  synthesizeTopologies,
} from "../src/regions/breakthroughRadar.ts";

function addEq(session, text, x = 40, y = 40) {
  const id = session.create({ x, y });
  const res = session.write(id, text);
  assert.equal(res.ok, true, `Failed writing "${text}": ${res.error}`);
  return id;
}

// ============================================================================
// TEST 1A: Analytical KKT Shadow Prices (Two Active Constraints + Inactive + Tech Lever)
// min m = rho * w * h
// s.t. S := w * h^2 >= 100   (active -> exact lambda_S = rho / 5 = 0.54)
//      h <= 5                (active -> exact lambda_h = 4 * rho = 10.8)
//      w <= 50               (inactive -> active: false, shadowPrice: 0)
// Technology parameter: rho = 2.7 (auto-discovered -> exact elasticity = 1.0)
// ============================================================================
{
  const session = new RegionSession();
  addEq(session, "rho := 2.7", 40, 40);
  addEq(session, "w := 10", 40, 80);
  addEq(session, "h := 4", 40, 120);
  addEq(session, "mass := rho * w * h", 260, 40);
  addEq(session, "S := w * h^2", 260, 80);
  const sGateId = addEq(session, "S >= 100", 260, 120);
  const hGateId = addEq(session, "h <= 5", 260, 160);
  const wGateId = addEq(session, "w <= 50", 260, 200);

  const radar = analyzeBreakthroughRadar(session.state, {
    objective: "mass",
    objectiveMode: "min",
    designInputs: ["w", "h"],
    boundsScale: 3.0,
  });

  assert.equal(radar.feasible, true, "Test 1A should converge feasibly");
  assert.equal(radar.objectiveName, "mass");
  assert.equal(radar.objectiveMode, "min");

  // Analytical optimum: h* = 5, w* = 4, mass* = 2.7 * 4 * 5 = 54
  assert(
    Math.abs(radar.optimalObjective - 54) / 54 < 0.01,
    `Expected optimalObjective ~ 54, got ${radar.optimalObjective}`,
  );

  // Finite-difference re-optimization ground truth for S >= b (b = 100 -> 101)
  const fdSession = new RegionSession(structuredClone(session.state));
  assert.equal(fdSession.write(sGateId, "S >= 101").ok, true);
  const fdS = solveJointSystem(fdSession.state, {
    inputIds: [
      session.state.regions.find((r) => r.text.startsWith("w :=")).id,
      session.state.regions.find((r) => r.text.startsWith("h :=")).id,
    ],
    objectiveId: session.state.regions.find((r) => r.text.startsWith("mass :="))
      .id,
    objectiveMode: "min",
    boundsScale: 3.0,
    maxIterations: 80,
  });
  const fdLambdaS = fdS.objectiveAfter - radar.optimalObjective;

  // Finite-difference re-optimization ground truth for h <= b (b = 5 -> 5.05, relaxing by +0.05)
  const fdSessionH = new RegionSession(structuredClone(session.state));
  assert.equal(fdSessionH.write(hGateId, "h <= 5.05").ok, true);
  const fdH = solveJointSystem(fdSessionH.state, {
    inputIds: [
      session.state.regions.find((r) => r.text.startsWith("w :=")).id,
      session.state.regions.find((r) => r.text.startsWith("h :=")).id,
    ],
    objectiveId: session.state.regions.find((r) => r.text.startsWith("mass :="))
      .id,
    objectiveMode: "min",
    boundsScale: 3.0,
    maxIterations: 80,
  });
  const fdLambdaH = (radar.optimalObjective - fdH.objectiveAfter) / 0.05;

  const spS = radar.constraintShadowPrices.find(
    (c) => c.gateId === `ws:${sGateId}`,
  );
  const spH = radar.constraintShadowPrices.find(
    (c) => c.gateId === `ws:${hGateId}`,
  );
  const spW = radar.constraintShadowPrices.find(
    (c) => c.gateId === `ws:${wGateId}`,
  );

  assert.ok(
    spS && spH && spW,
    "All 3 constraint shadow prices must be present",
  );

  // Active S >= 100: analytical lambda = 0.54
  assert.equal(spS.active, true, "S >= 100 must be active");
  assert(
    Math.abs(spS.shadowPrice - 0.54) / 0.54 < 0.02,
    `Expected lambda_S ~ 0.54, got ${spS.shadowPrice}`,
  );
  assert(
    Math.abs(spS.shadowPrice - fdLambdaS) / fdLambdaS < 0.05,
    `KKT lambda_S (${spS.shadowPrice}) must match FD re-opt (${fdLambdaS}) within 5%`,
  );
  assert(
    Math.abs(spS.normalizedTaxPct - 100) < 3,
    `Expected S >= 100 normalizedTaxPct ~ 100%, got ${spS.normalizedTaxPct}`,
  );
  assert(
    Math.abs(spS.improvementFor10PctRelaxation - 5.4) < 0.2,
    `Expected 10% relaxation improvement ~ 5.4, got ${spS.improvementFor10PctRelaxation}`,
  );

  // Active h <= 5: analytical lambda = 10.8
  assert.equal(spH.active, true, "h <= 5 must be active");
  assert(
    Math.abs(spH.shadowPrice - 10.8) / 10.8 < 0.02,
    `Expected lambda_h ~ 10.8, got ${spH.shadowPrice}`,
  );
  assert(
    Math.abs(spH.shadowPrice - fdLambdaH) / fdLambdaH < 0.05,
    `KKT lambda_h (${spH.shadowPrice}) must match FD re-opt (${fdLambdaH}) within 5%`,
  );

  // Inactive w <= 50: active === false, shadowPrice === 0
  assert.equal(spW.active, false, "w <= 50 must be inactive");
  assert.equal(spW.shadowPrice, 0, "Inactive constraint shadowPrice must be 0");
  assert.equal(spW.normalizedTaxPct, 0);
  assert(spW.margin > 40, `Expected slack margin > 40, got ${spW.margin}`);

  // Auto-discovered technology lever rho: exact elasticity 1.0, sensitivity 20
  const rhoLever = radar.technologyLevers.find((t) => t.name === "rho");
  assert.ok(rhoLever, "rho must be auto-discovered as technology lever");
  assert(
    Math.abs(rhoLever.elasticity - 1.0) < 0.02,
    `Expected rho elasticity 1.0, got ${rhoLever.elasticity}`,
  );
  assert(
    Math.abs(rhoLever.sensitivity - 20) / 20 < 0.02,
    `Expected rho sensitivity ~ 20, got ${rhoLever.sensitivity}`,
  );
  assert(
    Math.abs(rhoLever.improvementFor10PctBreakthrough - 5.4) < 0.2,
    `Expected rho 10% improvement ~ 5.4, got ${rhoLever.improvementFor10PctBreakthrough}`,
  );
  assert.ok(radar.topBottleneck.length > 0);
}

// ============================================================================
// TEST 1B: Box-Bound Active KKT Verification (min m = rho * w * h, S = w*h^2 >= 100, w <= 50)
// No explicit h constraint -> h hits upper box bound h_hi = 4 * 2.5 = 10, w* = 1.0 (interior)
// Exact analytical lambda_S = rho / h_hi = 2.7 / 10 = 0.27
// ============================================================================
{
  const session = new RegionSession();
  addEq(session, "rho := 2.7", 40, 40);
  addEq(session, "w := 2", 40, 80);
  addEq(session, "h := 4", 40, 120);
  addEq(session, "mass := rho * w * h", 260, 40);
  addEq(session, "S := w * h^2", 260, 80);
  const sGateId = addEq(session, "S >= 100", 260, 120);
  const wGateId = addEq(session, "w <= 50", 260, 160);

  const radar = analyzeBreakthroughRadar(session.state, {
    objective: "mass",
    objectiveMode: "min",
    designInputs: ["w", "h"],
    technologyParameters: ["rho"],
    boundsScale: 2.5,
  });

  assert.equal(radar.feasible, true, "Test 1B should converge feasibly");
  // Optimal: h* = 10, w* = 1, mass* = 27
  assert(
    Math.abs(radar.optimalObjective - 27) / 27 < 0.02,
    `Expected optimalObjective ~ 27, got ${radar.optimalObjective}`,
  );

  // FD ground truth for S >= 101 warm-started from x* with identical box bounds
  const wId = session.state.regions.find((r) => r.text.startsWith("w :=")).id;
  const hId = session.state.regions.find((r) => r.text.startsWith("h :=")).id;
  const mId = session.state.regions.find((r) =>
    r.text.startsWith("mass :="),
  ).id;
  const fdSession = new RegionSession(structuredClone(session.state));
  assert.equal(
    fdSession.write(wId, `w := ${radar.optimalInputs[wId]}`).ok,
    true,
  );
  assert.equal(
    fdSession.write(hId, `h := ${radar.optimalInputs[hId]}`).ok,
    true,
  );
  assert.equal(fdSession.write(sGateId, "S >= 101").ok, true);
  const fdS = solveJointSystem(fdSession.state, {
    inputIds: [wId, hId],
    objectiveId: mId,
    objectiveMode: "min",
    bounds: {
      [wId]: [2 / 2.5, 2 * 2.5],
      [hId]: [4 / 2.5, 4 * 2.5],
    },
    maxIterations: 80,
  });
  const fdLambdaS = fdS.objectiveAfter - radar.optimalObjective;

  const spS = radar.constraintShadowPrices.find(
    (c) => c.gateId === `ws:${sGateId}`,
  );
  const spW = radar.constraintShadowPrices.find(
    (c) => c.gateId === `ws:${wGateId}`,
  );
  assert.equal(spS.active, true);
  assert(
    Math.abs(spS.shadowPrice - 0.27) / 0.27 < 0.03,
    `Expected box-bounded lambda_S ~ 0.27, got ${spS.shadowPrice}`,
  );
  assert(
    Math.abs(spS.shadowPrice - fdLambdaS) / fdLambdaS < 0.05,
    `Box-bounded KKT lambda_S (${spS.shadowPrice}) must match FD re-opt (${fdLambdaS}) within 5%`,
  );
  assert.equal(spW.active, false);
  assert.equal(spW.shadowPrice, 0);

  const rhoLever = radar.technologyLevers.find((t) => t.name === "rho");
  assert.ok(rhoLever);
  assert(
    Math.abs(rhoLever.elasticity - 1.0) < 0.02,
    `Expected rho elasticity 1.0, got ${rhoLever.elasticity}`,
  );
}

// ============================================================================
// TEST 1C: Constraint-Coupled Technology Parameter + Maximization Mode + Validation
// max P = x * y  s.t.  x + y <= cap  (where cap = 20 is a tech param -> elasticity +2.0!)
// Optimal: x* = y* = 10, P* = 100, dP*/dcap = cap / 2 = 10 -> elasticity = (20/100)*10 = 2.0
// ============================================================================
{
  const session = new RegionSession();
  addEq(session, "cap := 20", 40, 40);
  addEq(session, "x := 6", 40, 80);
  addEq(session, "y := 8", 40, 120);
  addEq(session, "perf := x * y", 260, 40);
  addEq(session, "sum_xy := x + y", 260, 80);
  const capGateId = addEq(session, "sum_xy <= cap", 260, 120);

  const radar = analyzeBreakthroughRadar(session.state, {
    objective: "perf",
    objectiveMode: "max",
    designInputs: ["x", "y"],
    technologyParameters: ["cap"],
    boundsScale: 3.0,
  });

  assert.equal(radar.feasible, true);
  assert(
    Math.abs(radar.optimalObjective - 100) / 100 < 0.02,
    `Expected max perf ~ 100, got ${radar.optimalObjective}`,
  );
  const spCap = radar.constraintShadowPrices.find(
    (c) => c.gateId === `ws:${capGateId}`,
  );
  assert.equal(spCap.active, true);
  assert(
    Math.abs(spCap.shadowPrice - 10) / 10 < 0.05,
    `Expected lambda_cap ~ 10, got ${spCap.shadowPrice}`,
  );
  const capLever = radar.technologyLevers.find((t) => t.name === "cap");
  assert.ok(capLever);
  assert(
    Math.abs(capLever.elasticity - 2.0) < 0.08,
    `Expected cap elasticity ~ 2.0, got ${capLever.elasticity}`,
  );
  assert(
    capLever.summary.startsWith("Increasing cap"),
    `Beneficial direction for cap in max mode must be Increasing, got "${capLever.summary}"`,
  );

  // Reject invalid requests
  assert.throws(() =>
    analyzeBreakthroughRadar(session.state, {
      objective: "nonexistent_var",
      objectiveMode: "min",
    }),
  );
  assert.throws(() =>
    analyzeBreakthroughRadar(session.state, {
      objective: "perf",
      objectiveMode: "invalid",
    }),
  );
  assert.throws(() =>
    analyzeBreakthroughRadar(session.state, {
      objective: "perf",
      objectiveMode: "max",
      boundsScale: 0.5,
    }),
  );
}

// ============================================================================
// TEST 2: Multi-Topology Architecture Synthesis (3 x 2 x 2 = 12 Architectures)
// - Excludes rules prune 4 invalid combinations -> 8 valid topologies
// - Real NestedModel physics variants on drivetrain slot + overrides on powertrain & airframe
// - Continuous sizing (`span`) optimized inside each valid topology
// - 2D Global Multi-Topology Pareto Frontier (min total_mass, min total_cost)
// - Regime crossover sweep across range in [10, 160] verifying BOTH analytical crossovers:
//     1) Battery -> Hybrid at range*  = 20 / (0.6 * 1.05 * 0.9 / 0.95) = 33.5097
//     2) Hybrid -> FuelCell at range** = 20 / (0.15 * 1.05 * 0.9 / 0.95) = 134.0388
// ============================================================================
{
  const session = new RegionSession();
  addEq(session, "range := 25", 40, 40);
  addEq(session, "m_fixed := 15", 40, 80);
  addEq(session, "k_range := 1.0", 40, 120);
  addEq(session, "c_fixed := 400", 40, 160);
  const etaId = addEq(session, "eta_drive := 0.95", 40, 200);
  addEq(session, "drag_mult := 0.9", 40, 240);
  addEq(session, "cost_mult := 1.4", 40, 280);

  // Continuous sizing variable (initially over-designed at span = 3.0)
  addEq(session, "span := 3.0", 280, 40);
  addEq(
    session,
    "m_energy := (k_range * drag_mult / eta_drive) * range",
    280,
    80,
  );
  addEq(session, "lift_cap := 40 * span", 280, 120);
  addEq(session, "lift_cap >= m_energy", 280, 160);
  addEq(session, "m_struct := 2 * span", 280, 200);
  addEq(session, "total_mass := m_fixed + m_energy + m_struct", 280, 240);
  addEq(
    session,
    "total_cost := c_fixed * cost_mult + 10 * m_struct + 4 * m_energy",
    280,
    280,
  );

  // Group eta_drive into a NestedModel with 2 polymorphic physics variants
  const driveModelId = "model-drivetrain";
  session.makeModel(
    {
      id: driveModelId,
      name: "Drivetrain",
      members: [etaId],
      inputs: [],
      outputs: [etaId],
    },
    { x: 40, y: 200 },
  );
  session.setModelVariants(
    driveModelId,
    [
      {
        id: "direct",
        name: "Direct Drive",
        equations: { [etaId]: "eta_drive := 0.95" },
      },
      {
        id: "geared",
        name: "Geared Drive",
        equations: { [etaId]: "eta_drive := 0.85" },
      },
    ],
    "direct",
  );

  const synth = synthesizeTopologies(session.state, {
    slots: [
      {
        id: "powertrain",
        name: "Powertrain",
        options: [
          {
            id: "battery",
            label: "Battery",
            overrides: { m_fixed: 15, k_range: 1.0, c_fixed: 400 },
          },
          {
            id: "hybrid",
            label: "Series Hybrid",
            overrides: { m_fixed: 35, k_range: 0.4, c_fixed: 900 },
          },
          {
            id: "fuelcell",
            label: "Fuel Cell",
            overrides: { m_fixed: 55, k_range: 0.25, c_fixed: 1600 },
          },
        ],
      },
      {
        id: "drivetrain",
        name: "Drivetrain",
        options: [
          {
            id: "direct",
            label: "Direct Drive",
            modelId: driveModelId,
            variantId: "direct",
          },
          {
            id: "geared",
            label: "Geared Drive",
            modelId: driveModelId,
            variantId: "geared",
          },
        ],
      },
      {
        id: "airframe",
        name: "Airframe",
        options: [
          {
            id: "composite",
            label: "Composite",
            overrides: { drag_mult: 0.9, cost_mult: 1.4 },
          },
          {
            id: "aluminum",
            label: "Aluminum",
            overrides: { drag_mult: 1.05, cost_mult: 0.85 },
          },
        ],
      },
    ],
    rules: [
      {
        kind: "excludes",
        ifSlot: "powertrain",
        ifOption: "fuelcell",
        targetSlot: "airframe",
        targetOption: "aluminum",
      },
      {
        kind: "excludes",
        ifSlot: "powertrain",
        ifOption: "hybrid",
        targetSlot: "drivetrain",
        targetOption: "geared",
      },
    ],
    objective: "total_mass",
    objectiveMode: "min",
    secondary: "total_cost",
    secondaryMode: "min",
    designInputs: ["span"],
    optimizeContinuous: true,
    boundsScale: 10,
    crossoverSweep: {
      parameter: "range",
      low: 10,
      high: 160,
      steps: 16,
    },
  });

  // 3 * 2 * 2 = 12 combinations; 4 pruned by excludes rules -> 8 evaluated
  assert.equal(synth.totalCombinations, 12);
  assert.equal(synth.prunedByRules, 4);
  assert.equal(synth.truncated, false);
  assert.equal(synth.evaluatedCount, 8);
  assert.equal(synth.feasibleCount, 8);

  // Verify excluded architectures were actually pruned
  assert.equal(
    synth.candidates.some(
      (c) =>
        c.choices.powertrain === "fuelcell" &&
        c.choices.airframe === "aluminum",
    ),
    false,
    "fuelcell + aluminum must be pruned by excludes rule",
  );
  assert.equal(
    synth.candidates.some(
      (c) =>
        c.choices.powertrain === "hybrid" && c.choices.drivetrain === "geared",
    ),
    false,
    "hybrid + geared must be pruned by excludes rule",
  );

  // Verify continuous sizing converged inside best architecture (Battery + Direct Drive + Composite)
  // At range = 25: m_energy = (1.0 * 0.9 / 0.95) * 25 = 23.6842 -> span* = 0.5921 -> m_struct* = 1.1842
  // total_mass* = 15 + 1.05 * 23.6842 = 39.8684 (vs baseline un-optimized with span=3 -> 44.684)
  assert.ok(synth.bestFeasible);
  assert.equal(
    synth.bestFeasible.id,
    "powertrain=battery|drivetrain=direct|airframe=composite",
  );
  assert.equal(synth.bestFeasible.optimized, true);
  assert(
    Math.abs(synth.bestFeasible.objectiveValue - 39.8684) < 0.2,
    `Expected optimized Battery+Direct+Composite mass ~ 39.87, got ${synth.bestFeasible.objectiveValue}`,
  );

  // Verify 2D Global Multi-Topology Pareto Frontier (Composite = lowest mass, Aluminum = lowest cost)
  assert.equal(
    synth.paretoFrontier.length,
    2,
    `Expected exactly 2 Pareto-optimal topologies (Composite vs Aluminum), got ${synth.paretoFrontier.length}: ${synth.paretoFrontier.map((c) => c.id).join(", ")}`,
  );
  const paretoIds = new Set(synth.paretoFrontier.map((c) => c.id));
  assert.ok(
    paretoIds.has("powertrain=battery|drivetrain=direct|airframe=composite"),
    "Battery + Direct + Composite must be on Pareto frontier",
  );
  assert.ok(
    paretoIds.has("powertrain=battery|drivetrain=direct|airframe=aluminum"),
    "Battery + Direct + Aluminum must be on Pareto frontier",
  );
  // Geared Drive variants must be strictly dominated and off the Pareto frontier
  assert.equal(
    synth.paretoFrontier.some((c) => c.choices.drivetrain === "geared"),
    false,
    "Geared drive variants must be dominated by Direct Drive",
  );

  // Verify exact regime crossover sweep!
  assert.ok(synth.crossover, "crossover result must be present");
  assert.equal(synth.crossover.parameterName, "range");
  assert.equal(
    synth.crossover.crossovers.length,
    2,
    `Expected 2 regime crossovers across [10, 160], got ${synth.crossover.crossovers.length}: ${JSON.stringify(synth.crossover.crossovers)}`,
  );

  const exactCross1 = 20 / (0.6 * 1.05 * (0.9 / 0.95)); // 33.509700...
  const exactCross2 = 20 / (0.15 * 1.05 * (0.9 / 0.95)); // 134.038800...

  const c1 = synth.crossover.crossovers[0];
  const c2 = synth.crossover.crossovers[1];

  assert.equal(
    c1.fromTopologyId,
    "powertrain=battery|drivetrain=direct|airframe=composite",
  );
  assert.equal(
    c1.toTopologyId,
    "powertrain=hybrid|drivetrain=direct|airframe=composite",
  );
  assert(
    Math.abs(c1.parameterValue - exactCross1) / exactCross1 < 0.015,
    `Expected crossover 1 near ${exactCross1.toFixed(2)}, got ${c1.parameterValue.toFixed(3)}`,
  );

  assert.equal(
    c2.fromTopologyId,
    "powertrain=hybrid|drivetrain=direct|airframe=composite",
  );
  assert.equal(
    c2.toTopologyId,
    "powertrain=fuelcell|drivetrain=direct|airframe=composite",
  );
  assert(
    Math.abs(c2.parameterValue - exactCross2) / exactCross2 < 0.015,
    `Expected crossover 2 near ${exactCross2.toFixed(2)}, got ${c2.parameterValue.toFixed(3)}`,
  );

  assert.equal(synth.crossover.regimes.length, 3);
  assert(
    synth.crossover.summary.includes("Battery") &&
      synth.crossover.summary.includes("Series Hybrid") &&
      synth.crossover.summary.includes("Fuel Cell"),
    `Crossover summary should mention all 3 winning regimes: ${synth.crossover.summary}`,
  );

  // Test `requires` rule & maxTopologies validation
  const reqSynth = synthesizeTopologies(session.state, {
    slots: [
      {
        id: "powertrain",
        name: "Powertrain",
        options: [
          {
            id: "battery",
            label: "Battery",
            overrides: { m_fixed: 15, k_range: 1.0 },
          },
          {
            id: "hybrid",
            label: "Hybrid",
            overrides: { m_fixed: 35, k_range: 0.4 },
          },
        ],
      },
      {
        id: "airframe",
        name: "Airframe",
        options: [
          {
            id: "composite",
            label: "Composite",
            overrides: { drag_mult: 0.9 },
          },
          { id: "aluminum", label: "Aluminum", overrides: { drag_mult: 1.05 } },
        ],
      },
    ],
    rules: [
      {
        kind: "requires",
        ifSlot: "powertrain",
        ifOption: "hybrid",
        targetSlot: "airframe",
        targetOption: "composite",
      },
    ],
    objective: "total_mass",
    objectiveMode: "min",
    optimizeContinuous: false,
  });
  assert.equal(reqSynth.totalCombinations, 4);
  assert.equal(reqSynth.prunedByRules, 1);
  assert.equal(reqSynth.evaluatedCount, 3);
  assert.equal(
    reqSynth.candidates.some(
      (c) =>
        c.choices.powertrain === "hybrid" && c.choices.airframe === "aluminum",
    ),
    false,
  );

  // Reject invalid synthesis requests
  assert.throws(() =>
    synthesizeTopologies(session.state, {
      slots: [],
      objective: "total_mass",
      objectiveMode: "min",
    }),
  );
  assert.throws(() =>
    synthesizeTopologies(session.state, {
      slots: [{ id: "s1", name: "S1", options: [{ id: "o1", label: "O1" }] }],
      objective: "total_mass",
      objectiveMode: "min",
      maxTopologies: 300,
    }),
  );
}

console.log(
  "Shadow-Price Breakthrough Radar & Multi-Topology Synthesizer checks pass.",
);
