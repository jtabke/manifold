import assert from "node:assert/strict";
import {
  analyzeBudgetBreakdown,
  evaluateArchitectureMatrix,
  evaluateCrossoverSweep,
} from "../src/regions/architectureTrade.ts";
import { buildDesignBriefHtml } from "../src/regions/designBriefExport.ts";
import { evaluateMissionProfile } from "../src/regions/missionProfile.ts";
import { evaluateBlueprint } from "../src/regions/parametricBlueprint.ts";
import {
  STARTER_WORKBENCHES,
  populateStarterWorkbench,
} from "../src/regions/starterWorkbenches.ts";
import { compileDagKernel } from "../src/regions/compiledKernel.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { designSpaceDimensions } from "../src/regions/designSpaceInputs.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { createLiveSolver } from "../src/regions/liveDesign.ts";

// ============================================================================
// 1. PERSISTENT CLOSED-LOOP SIZING + SNOWBALL DIVERGENCE + AGENT PARITY
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("systems");
  const call = (name, args = {}) => assistant.tool("systems", name, args);
  const prepareApply = (explanation, ...edits) => {
    const proposal = call("prepare_edit", {
      explanation,
      batch: { expectedDocumentId: session.document.id, edits },
    });
    assistant.apply(proposal.id);
    return proposal;
  };

  // Discover new operations in capabilities
  const caps = call("capabilities");
  const ops = caps.editSchema.properties.edits.items.oneOf.map(
    (d) => d.properties.operation.const,
  );
  for (const op of [
    "setSizingClosure",
    "removeSizingClosure",
    "setModelVariants",
    "switchModelVariant",
  ]) {
    assert(ops.includes(op), `Expected ${op} in agent editSchema`);
  }

  // Coupled aircraft mass model: m_calc = payload + k_growth * m_guess
  // Analytical fixed point: m* = payload / (1 - k_growth) when k_growth < 1,
  // and snowballs / diverges when k_growth >= 1!
  const payload = session.create({ x: 40, y: 40 });
  assert.equal(session.write(payload, "payload = 10 kg").ok, true);
  const kGrowth = session.create({ x: 40, y: 100 });
  assert.equal(session.write(kGrowth, "k_growth = 0.5").ok, true);
  const mGuess = session.create({ x: 40, y: 160 });
  assert.equal(session.write(mGuess, "m_guess = 10 kg").ok, true);
  const mCalc = session.create({ x: 40, y: 220 });
  assert.equal(
    session.write(mCalc, "m_calc = payload + k_growth * m_guess").ok,
    true,
  );
  const maxMass = session.create({ x: 40, y: 280 });
  assert.equal(session.write(maxMass, "m_calc <= 30 kg").ok, true);

  // Pin persistent sizing closure via agent
  prepareApply("Pin closed-loop mass sizing", {
    operation: "setSizingClosure",
    name: "Mass closure",
    inputId: mGuess,
    targetId: mCalc,
    as: "massLoop",
  });

  const inspectedClosures = call("inspect_canvas", { closures: true }).closures;
  assert.equal(inspectedClosures.items.length, 1);
  assert.equal(inspectedClosures.items[0].inputName, "m_guess");
  assert.equal(inspectedClosures.items[0].targetName, "m_calc");
  assert.equal(inspectedClosures.items[0].enabled, true);

  // Build design space sweeping k_growth from 0.2 (converges to 12.5 kg) to 1.15 (diverges / snowballs!)
  const space = {
    variables: [{ id: kGrowth, low: 0.2, high: 1.15, steps: 5 }],
    objective: { id: mCalc, mode: "min" },
    requirements: [maxMass],
    cases: [],
  };
  const probId = session.editEngineeringProblem({
    save: {
      name: "Closed-loop sizing",
      space: {
        ...space,
        dimensions: designSpaceDimensions(session.state, space),
      },
    },
  });
  const problem = session.state.problems.find((p) => p.id === probId);
  const solve = createLiveSolver(session.state, problem, false);

  // Converged point: k_growth = 0.5 -> exact fixed point m* = 10 / (1 - 0.5) = 20 kg!
  const conv = solve({
    inputs: { [kGrowth]: 0.5 },
    free: [],
    objective: mCalc,
    limits: {},
    stress: false,
    budget: 1,
  });
  assert.equal(conv.point.pass, true);
  assert.notEqual(conv.point.diverged, true);
  assert(
    Math.abs(conv.point.score - 20) < 0.05,
    `Expected converged fixed point ~20 kg, got ${conv.point.score}`,
  );

  // Verify compiled Float64 kernel parity & exact Implicit Function Theorem gradient!
  // Analytical fixed point m* = payload / (1 - k_growth) => dm*/dk_growth = payload / (1 - k_growth)^2
  // At payload = 10, k_growth = 0.5 => m* = 20, dm*/dk_growth = 10 / 0.25 = 40.0!
  const kernel = compileDagKernel(
    session.state,
    [mCalc],
    [maxMass],
    new Set([kGrowth]),
  );
  assert(kernel, "Expected compiled Float64 kernel");
  const gradRes = kernel.gradient({ [kGrowth]: 0.5 }, mCalc, [kGrowth]);
  assert.equal(gradRes.diverged, false);
  assert(
    Math.abs(gradRes.value - 20) < 1e-4,
    `Expected kernel value ~20, got ${gradRes.value}`,
  );
  assert(
    Math.abs(gradRes.partials[kGrowth] - 40) < 1e-3,
    `Expected exact IFT gradient dm*/dk = 40, got ${gradRes.partials[kGrowth]}`,
  );

  // Diverged / Mass Snowball point: k_growth = 1.15 -> diverges!
  const snowball = solve({
    inputs: { [kGrowth]: 1.15 },
    free: [],
    objective: mCalc,
    limits: {},
    stress: false,
    budget: 1,
  });
  assert.equal(snowball.point.diverged, true);
  assert.equal(snowball.point.pass, false);
  assert.equal(snowball.point.score, null);

  // Round-trip .manifold persistence preserves closures
  const decoded = await decodeWorkspace(archive(session.native()));
  assert.equal(decoded.page.closures?.length, 1);
  assert.equal(decoded.page.closures[0].inputId, mGuess);

  // Reject invalid closure requests
  assert.throws(() =>
    call("prepare_edit", {
      explanation: "Invalid self-closure",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          { operation: "setSizingClosure", inputId: mGuess, targetId: mGuess },
        ],
      },
    }),
  );

  // Remove closure via agent + verify Undo restores it
  const loopId = inspectedClosures.items[0].id;
  prepareApply("Remove closure", {
    operation: "removeSizingClosure",
    id: loopId,
  });
  assert.equal(
    call("inspect_canvas", { closures: true }).closures.items.length,
    0,
  );
  session.undo();
  assert.equal(
    call("inspect_canvas", { closures: true }).closures.items.length,
    1,
  );

  assistant.end("systems");
}

// ============================================================================
// 2. POLYMORPHIC SUBSYSTEM VARIANTS + BUDGET BREAKDOWN + CROSSOVER SWEEP
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("arch");
  const call = (name, args = {}) => assistant.tool("arch", name, args);
  const prepareApply = (explanation, ...edits) => {
    const proposal = call("prepare_edit", {
      explanation,
      batch: { expectedDocumentId: session.document.id, edits },
    });
    assistant.apply(proposal.id);
  };

  // Multi-physics model: Battery (high power, heavy energy at long range)
  // vs Fuel (tiny fuel mass at long range, heavier engine fixed overhead)
  const range = session.create({ x: 40, y: 40 });
  assert.equal(session.write(range, "range = 10000 m").ok, true);
  const pHov = session.create({ x: 40, y: 100 });
  assert.equal(session.write(pHov, "p_hov = 15 kW").ok, true);
  const mStruct = session.create({ x: 40, y: 160 });
  assert.equal(session.write(mStruct, "m_struct = 6 kg").ok, true);
  const kBat = session.create({ x: 40, y: 220 });
  assert.equal(session.write(kBat, "k_bat = 0.00045 kg/m").ok, true);
  const kFuel = session.create({ x: 40, y: 280 });
  assert.equal(session.write(kFuel, "k_fuel = 0.00005 kg/m").ok, true);
  const kP = session.create({ x: 40, y: 340 });
  assert.equal(session.write(kP, "k_p = 2.5 kW/kg").ok, true);
  const mEng = session.create({ x: 40, y: 400 });
  assert.equal(session.write(mEng, "m_eng = 8 kg").ok, true);

  // Subsystem member equations (Energy & Power Store)
  const mEnergyE = session.create({ x: 340, y: 40 });
  assert.equal(session.write(mEnergyE, "m_energy_e = range * k_bat").ok, true);
  const mEnergyP = session.create({ x: 340, y: 100 });
  assert.equal(session.write(mEnergyP, "m_energy_p = p_hov / k_p").ok, true);
  const mEnergy = session.create({ x: 340, y: 160 });
  assert.equal(
    session.write(mEnergy, "m_energy = max(m_energy_e, m_energy_p)").ok,
    true,
  );
  const mTotal = session.create({ x: 640, y: 100 });
  assert.equal(session.write(mTotal, "m_total = m_struct + m_energy").ok, true);

  // Create Subsystem NestedModel for Energy Store
  const modelId = "model-energy-store";
  session.makeModel(
    {
      id: modelId,
      name: "Energy Store",
      members: [mEnergyE, mEnergyP, mEnergy],
      inputs: [range, pHov, kBat, kP],
      outputs: [mEnergy],
      presentation: { folded: true, icon: "battery" },
    },
    { x: 340, y: 40 },
  );

  // Attach 2 real physics variants via agent
  prepareApply("Attach Battery and Jet-A physics variants", {
    operation: "setModelVariants",
    model: modelId,
    activeVariant: "var-battery",
    variants: [
      {
        id: "var-battery",
        name: "Li-Ion Battery",
        description: "Power-vs-energy limited pack",
        equations: {
          [mEnergyE]: "m_energy_e = range * k_bat",
          [mEnergyP]: "m_energy_p = p_hov / k_p",
          [mEnergy]: "m_energy = max(m_energy_e, m_energy_p)",
        },
      },
      {
        id: "var-fuel",
        name: "Jet-A Turbine",
        description: "Heavier engine base + tiny chemical fuel burn",
        equations: {
          [mEnergyE]: "m_energy_e = range * k_fuel",
          [mEnergyP]: "m_energy_p = m_eng",
          [mEnergy]: "m_energy = m_energy_e + m_energy_p",
        },
      },
    ],
  });

  // Discover variants via inspect_canvas.worksheetModels
  const wm = call("inspect_canvas", {}).worksheetModels.find(
    (m) => m.id === modelId,
  );
  assert.equal(wm.activeVariant, "var-battery");
  assert.equal(wm.variants.length, 2);

  // Verify Budget Breakdown detects PWR-LIM at range=10 km (m_energy_p=6kg > m_energy_e=4.5kg)!
  const space = {
    variables: [{ id: range, low: 5000, high: 40000, steps: 5 }],
    objective: { id: mTotal, mode: "min" },
    requirements: [],
    cases: [],
  };
  const probId = session.editEngineeringProblem({
    save: {
      name: "Energy Trade",
      space: {
        ...space,
        dimensions: designSpaceDimensions(session.state, space),
      },
    },
  });
  const problem = session.state.problems.find((p) => p.id === probId);
  const bdPwr = analyzeBudgetBreakdown(session.state, problem, {
    inputs: { [range]: 10000 },
    free: [],
    objective: mTotal,
    limits: {},
    stress: false,
    budget: 1,
  });
  assert(bdPwr, "Expected budget breakdown");
  const energyItemPwr = bdPwr.items.find((i) => i.name === "m_energy");
  assert.equal(energyItemPwr.regime, "PWR-LIM");

  // At range=30 km, m_energy_e=13.5kg > m_energy_p=6kg -> flips to ENG-LIM!
  const bdEng = analyzeBudgetBreakdown(session.state, problem, {
    inputs: { [range]: 30000 },
    free: [],
    objective: mTotal,
    limits: {},
    stress: false,
    budget: 1,
  });
  assert.equal(
    bdEng.items.find((i) => i.name === "m_energy").regime,
    "ENG-LIM",
  );

  // Switch physics variant atomically via agent (Battery -> Jet-A Turbine)
  const beforeMass = project(session.state).solved.values.get("m_total").value;
  assert.equal(beforeMass, 12); // 6 + max(4.5, 6) = 12 kg
  prepareApply("Switch Energy Store to Jet-A Turbine", {
    operation: "switchModelVariant",
    model: modelId,
    variant: "var-fuel",
  });
  const afterMass = project(session.state).solved.values.get("m_total").value;
  assert.equal(afterMass, 14.5); // 6 + (0.5 + 8) = 14.5 kg

  // Undo restores Battery variant & equations in one step!
  session.undo();
  assert.equal(project(session.state).solved.values.get("m_total").value, 12);

  // Reject invalid variant switch
  assert.throws(() =>
    call("prepare_edit", {
      explanation: "Invalid variant",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "switchModelVariant",
            model: modelId,
            variant: "missing",
          },
        ],
      },
    }),
  );

  // Create a live Multi-Architecture Crossover Panel comparing BOTH Subsystem Variants!
  // Battery: max(0.45*R, 6) + 6 vs Jet-A: (0.05*R + 8) + 6
  // Exact crossover: 0.45*R = 0.05*R + 8 => 0.40*R = 8 => R = 20 km!
  const crossoverSpec = {
    sweepId: range,
    low: 5000,
    high: 40000,
    steps: 15,
    metricId: mTotal,
    higherIsBetter: false,
    series: [
      {
        id: "s-batt",
        label: "Li-Ion Battery",
        variant: { modelId, variantId: "var-battery" },
      },
      {
        id: "s-fuel",
        label: "Jet-A Turbine",
        variant: { modelId, variantId: "var-fuel" },
      },
    ],
  };

  const directEval = evaluateCrossoverSweep(session.state, crossoverSpec);
  assert.equal(directEval.crossovers.length, 1);
  assert(
    Math.abs(directEval.crossovers[0].xDisplay - 20000) < 250,
    `Expected exact crossover at ~20000 m, got ${directEval.crossovers[0].xDisplay} m`,
  );
  assert.equal(directEval.crossovers[0].risingLabel, "Jet-A Turbine");

  // Place Crossover Panel through agent createLiveView + inspect through inspect_canvas!
  prepareApply("Place crossover sweep card", {
    operation: "createLiveView",
    as: "crossCard",
    view: {
      title: "Battery vs Jet-A Range Crossover",
      width: 620,
      height: 380,
      columns: 1,
      panels: [
        {
          id: "panel-cross",
          title: "Range Crossover",
          kind: "crossover",
          crossover: crossoverSpec,
        },
      ],
    },
    at: { x: 40, y: 360 },
  });

  const lvId = call("inspect_canvas", {}).liveViews[0].id;
  const inspected = call("inspect_canvas", {
    liveView: { id: lvId, panel: "panel-cross" },
  }).liveView;
  assert.equal(inspected.crossover.crossovers.length, 1);
  assert(Math.abs(inspected.crossover.crossovers[0].xDisplay - 20000) < 250);

  // Place Live Architecture Decision Matrix Panel through agent + inspect!
  prepareApply("Place decision matrix card", {
    operation: "createLiveView",
    as: "matrixCard",
    view: {
      title: "Architecture Decision Matrix",
      width: 640,
      height: 360,
      columns: 1,
      panels: [
        {
          id: "panel-matrix",
          title: "Decision Matrix",
          kind: "matrix",
          matrix: {
            problemId: probId,
            includeStudies: true,
            includeVariants: true,
            includeCatalog: true,
          },
        },
      ],
    },
    at: { x: 700, y: 360 },
  });

  const matrixLv = call("inspect_canvas", {}).liveViews.find(
    (v) => v.title === "Architecture Decision Matrix",
  );
  assert(matrixLv, "Expected matrix live view");
  const inspectedMatrix = call("inspect_canvas", {
    liveView: { id: matrixLv.id, panel: "panel-matrix" },
  }).liveView;
  assert(inspectedMatrix.matrix.rows.length >= 3);
  assert(
    inspectedMatrix.matrix.rows.some((r) => r.sourceKind === "variant"),
    "Expected subsystem variants inside matrix",
  );
  const directMat = evaluateArchitectureMatrix(session.state, {
    problemId: probId,
  });
  assert.equal(directMat.rows.length, inspectedMatrix.matrix.rows.length);

  // 4. Chained Mission Timeline Strip (fuel burn, payload drop, battery voltage sag, thermal ODE)
  const missionSpec = {
    problemId: probId,
    energyStore: "battery",
    initialMassKg: 180,
    capacityWh: 4200,
    nominalVoltageV: 400,
    internalResistanceOhm: 0.14,
    minVoltageV: 335,
    minSocPct: 15,
    ambientTempC: 25,
    maxTempC: 105,
    motorEta: 0.9,
    motorThermalMassJPerK: 20000,
    motorCoolingWPerK: 42,
    segments: [
      {
        id: "s1",
        name: "Takeoff Hover",
        kind: "hover",
        durationS: 60,
        powerW: 32000,
      },
      {
        id: "s2",
        name: "Outbound Cruise",
        kind: "cruise",
        distanceM: 7408,
        speedMps: 30,
        powerW: 16000,
      },
      {
        id: "s3",
        name: "Payload Drop",
        kind: "drop",
        durationS: 20,
        payloadDropKg: 80,
        powerW: 32000,
      },
      {
        id: "s4",
        name: "Unloaded Return",
        kind: "return",
        distanceM: 1852,
        speedMps: 32,
        powerW: 16000,
      },
      {
        id: "s5",
        name: "Landing Hover",
        kind: "hover",
        durationS: 60,
        powerW: 32000,
      },
    ],
  };

  // Battery transient: verifies payload drop reduces landing hover power, and detects real voltage sag / thermal limit
  const battEval = evaluateMissionProfile(session.state, missionSpec);
  assert.equal(battEval.segments.length, 5);
  assert(
    battEval.segments[4].peakPowerKw < battEval.segments[0].peakPowerKw,
    "Landing hover after 80 kg payload drop must require less power than loaded takeoff hover",
  );
  assert(
    battEval.minVoltageV < 400 && battEval.peakPackLossW > 0,
    "Expected real I*R voltage sag and I^2*R pack loss",
  );
  assert(
    battEval.peakMotorTempC > 25,
    "Expected lumped thermal ODE temperature rise",
  );

  // Fuel mode: verifies continuous fuel burn reduces aircraft mass beyond payload drop!
  const fuelEval = evaluateMissionProfile(session.state, {
    ...missionSpec,
    energyStore: "fuel",
    fuelMassKg: 10,
  });
  assert(
    fuelEval.fuelBurnedKg > 0.2,
    `Expected measurable fuel burn, got ${fuelEval.fuelBurnedKg}`,
  );
  assert(
    fuelEval.finalMassKg < 180 - 80,
    "Expected final mass < initialMass - payloadDrop due to continuous fuel burn",
  );

  // Agent parity: place mission live view, inspect through inspect_canvas, reject invalid mission
  prepareApply("Place chained mission timeline", {
    operation: "createLiveView",
    as: "missionCard",
    view: {
      title: "DARPA LIFT Mission Profile",
      width: 720,
      height: 360,
      columns: 1,
      panels: [
        {
          id: "panel-mission",
          title: "5-Segment Mission",
          kind: "mission",
          mission: missionSpec,
        },
      ],
    },
    at: { x: 40, y: 780 },
  });

  const missionLv = call("inspect_canvas", {}).liveViews.find(
    (v) => v.title === "DARPA LIFT Mission Profile",
  );
  assert(missionLv, "Expected mission live view");
  const inspectedMission = call("inspect_canvas", {
    liveView: { id: missionLv.id, panel: "panel-mission" },
  }).liveView;
  assert.equal(inspectedMission.mission.segments.length, 5);
  assert.equal(inspectedMission.mission.energyStore, "battery");
  assert(inspectedMission.mission.totalEnergyWh > 0);

  // Reject invalid mission (empty segments)
  assert.throws(() =>
    call("prepare_edit", {
      explanation: "Invalid mission with zero segments",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "createLiveView",
            view: {
              title: "Bad Mission",
              width: 500,
              height: 300,
              columns: 1,
              panels: [
                {
                  id: "bad-m",
                  kind: "mission",
                  mission: { energyStore: "battery", segments: [] },
                },
              ],
            },
            at: { x: 0, y: 0 },
          },
        ],
      },
    }),
  );

  // 5. Standalone HTML Design Brief Export + XSS safety check
  const briefHtml = buildDesignBriefHtml(
    session.state,
    'LIFT <script>alert("xss")</script> Brief',
  );
  assert(briefHtml.includes("<!doctype html>"));
  assert(
    !briefHtml.includes('<script>alert("xss")</script>'),
    "HTML title must be escaped",
  );
  assert(briefHtml.includes("Decision Matrix"));
  assert(briefHtml.includes("Range Crossover"));
  assert(briefHtml.includes("5-Segment Mission"));
  assert(briefHtml.includes("<svg"));

  // Round-trip .manifold persistence preserves variants, crossover, matrix & mission panels!
  const decoded = await decodeWorkspace(archive(session.native()));
  assert.equal(decoded.page.models[0].variants.length, 2);
  const liveKinds = decoded.page.regions
    .filter((r) => r.liveView)
    .flatMap((r) => r.liveView.panels.map((p) => p.kind));
  assert(liveKinds.includes("crossover"));
  assert(liveKinds.includes("matrix"));
  assert(liveKinds.includes("mission"));

  assistant.end("arch");
}

// ============================================================================
// 6. Scoped Physics Block Library, Side-by-Side Duplication, Auto-Tidy & Monte Carlo Yield
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("mc");
  const call = (tool, args = {}) => assistant.tool("mc", tool, args);
  const apply = (explanation, edits) => {
    const prep = call("prepare_edit", {
      explanation,
      batch: { expectedDocumentId: session.document.id, edits },
    });
    assert.equal(prep.status, "pending");
    assistant.apply(prep.id);
    return prep;
  };

  // Discover starter physics block library via inspect_canvas
  const lib = call("inspect_canvas", { physicsLibrary: true }).physicsLibrary;
  assert(lib.items.length >= 6, "Expected >= 6 starter physics blocks");
  assert(lib.items.some((b) => b.id === "rotor-hover"));
  assert(lib.items.some((b) => b.id === "energy-store"));

  // Instantiate Hover Physics + wire its live p_hover output directly into Energy Store in ONE atomic batch!
  apply("Instantiate and wire two scoped physics blocks", [
    {
      operation: "instantiatePhysicsBlock",
      templateId: "rotor-hover",
      prefix: "tilt",
      name: "Tiltrotor Hover",
      at: { x: 40, y: 60 },
      as: "hoverBlk",
    },
    {
      operation: "instantiatePhysicsBlock",
      templateId: "energy-store",
      prefix: "batt",
      name: "Battery Pack A",
      bindings: { p_peak: "$hoverBlk.outputs.p_hover" },
      at: { x: 480, y: 60 },
      as: "energyA",
    },
  ]);

  // Duplicate Energy Store into a live side-by-side Jet-A instance with ZERO variable collisions!
  const modelsBefore = call("inspect_canvas", {}).worksheetModels;
  const energyAModel = modelsBefore.find((m) => m.name === "Battery Pack A");
  assert(energyAModel, "Expected Battery Pack A model");

  apply("Duplicate Energy Store as live Jet-A peer & switch its variant", [
    {
      operation: "duplicateScopedModel",
      model: energyAModel.id,
      prefix: "jeta",
      name: "Jet-A Store B",
      at: { x: 920, y: 60 },
      as: "energyB",
    },
    {
      operation: "switchModelVariant",
      model: "$energyB",
      variant: "var-jeta",
    },
    {
      operation: "tidyCanvas",
    },
  ]);

  const projNow = project(session.state);
  const battMass = projNow.solved.values.get("batt_m_energy")?.value;
  const jetaMass = projNow.solved.values.get("jeta_m_energy")?.value;
  assert(
    Number.isFinite(battMass) && Number.isFinite(jetaMass),
    "Both side-by-side scoped energy stores must evaluate live simultaneously",
  );
  assert(
    jetaMass < battMass,
    `Expected side-by-side Jet-A (${jetaMass.toFixed(2)} kg) < Li-Ion Battery (${battMass.toFixed(2)} kg)`,
  );

  // Reject invalid physics block template ID
  assert.throws(() =>
    call("prepare_edit", {
      explanation: "Invalid physics block",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          { operation: "instantiatePhysicsBlock", templateId: "warp-drive" },
        ],
      },
    }),
  );

  // Real-time Compiled Monte Carlo Yield + Cpk + Variance Drivers + 3-Sigma Robust Opt via inspect_canvas!
  const massReg = session.state.regions.find((r) =>
    r.text.startsWith("tilt_gross_mass"),
  ).id;
  const diskReg = session.state.regions.find((r) =>
    r.text.startsWith("tilt_disk_area"),
  ).id;
  const pHoverReg = session.state.regions.find((r) =>
    r.text.startsWith("tilt_p_hover"),
  ).id;
  const limId = session.create({ x: 40, y: 500 });
  session.write(limId, "tilt_p_hover <= 20 kW");

  apply("Save problem + live search card for Monte Carlo yield", [
    {
      operation: "saveEngineeringProblem",
      as: "mcProb",
      name: "Hover Power Robust Study",
      space: {
        variables: [
          { id: diskReg, low: 5, high: 14, steps: 7 },
          { id: massReg, low: 90, high: 150, steps: 7 },
        ],
        objective: { id: pHoverReg, mode: "min" },
        requirements: [limId],
        cases: [],
      },
      limits: { [pHoverReg]: 20000 },
    },
    {
      operation: "createLiveView",
      as: "mcView",
      view: {
        title: "Monte Carlo Hover Study",
        width: 580,
        height: 440,
        columns: 1,
        panels: [{ id: "p-mc", kind: "search", source: "$mcProb" }],
      },
      at: { x: 40, y: 620 },
    },
  ]);
  const mcViewId = call("inspect_canvas", {}).liveViews[0].id;
  const mcInspected = call("inspect_canvas", {
    liveView: {
      id: mcViewId,
      panel: "p-mc",
      monteCarlo: { samples: 1500, sigmaPct: 5, seed: 7, robustOptimize: true },
    },
  }).liveView.search.monteCarlo;

  assert.equal(mcInspected.samples, 1500);
  assert.equal(mcInspected.compiled, true);
  assert(mcInspected.yieldPct >= 0 && mcInspected.yieldPct <= 100);
  assert(mcInspected.histogram.length === 20);
  assert(mcInspected.varianceDrivers.length >= 2);
  assert(mcInspected.mean > 0 && mcInspected.stdDev > 0);
  assert(mcInspected.cpk !== null);

  assistant.end("mc");
}

// ============================================================================
// 7. Compiled Empirical Datasheet Curves (interp/clamp) & Parametric 2D Blueprint
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("bp");
  const call = (tool, args = {}) => assistant.tool("bp", tool, args);

  const v = session.create({ x: 40, y: 40 });
  assert.equal(session.write(v, "v = 24 m/s").ok, true);
  const eta = session.create({ x: 40, y: 110 });
  assert.equal(
    session.write(
      eta,
      "eta = interp(v, 10 m/s, 0.68, 20 m/s, 0.78, 28 m/s, 0.86, 40 m/s, 0.74)",
    ).ok,
    true,
  );
  const clamped = session.create({ x: 40, y: 180 });
  assert.equal(
    session.write(clamped, "c_eta = clamp(eta, 0.70, 0.80)").ok,
    true,
  );

  const p0 = project(session.state);
  assert(Math.abs(p0.solved.values.get("eta").value - 0.82) < 1e-12);
  assert(Math.abs(p0.solved.values.get("c_eta").value - 0.8) < 1e-12);

  // Compiled Float64 DAG kernel + exact analytical derivative through interp()!
  const k = compileDagKernel(session.state, [v], [eta, clamped]);
  assert(k, "Compiled kernel must support interp() and clamp()");
  const grad = k.gradient({ [v]: 24 }, eta, [v]);
  assert(Math.abs(grad.value - 0.82) < 1e-12);
  assert(
    Math.abs(grad.partials[v] - 0.01) < 1e-12,
    `Expected exact interp slope 0.01, got ${grad.partials[v]}`,
  );

  // Reject mismatched units in interp()
  const badInterp = session.create({ x: 40, y: 250 });
  assert.equal(
    session.write(badInterp, "bad = interp(v, 10 kg, 0.5, 20 kg, 0.9)").ok,
    true,
  );
  assert(
    project(session.state).errors.has(badInterp),
    "Expected unit-mismatch error on interp()",
  );
  session.undo();
  session.undo();

  // Parametric 2D Aircraft Blueprint: PASS at 8.5 m^2, COLLISION at 28 m^2!
  const disk = session.create({ x: 40, y: 320 });
  assert.equal(session.write(disk, "disk_area = 8.5 m^2").ok, true);
  const ld = session.create({ x: 40, y: 390 });
  assert.equal(session.write(ld, "ld_cruise = 14").ok, true);
  const gross = session.create({ x: 40, y: 460 });
  assert.equal(session.write(gross, "gross = 126 kg").ok, true);

  const prep = call("prepare_edit", {
    explanation: "Place parametric 2D aircraft blueprint",
    batch: {
      expectedDocumentId: session.document.id,
      edits: [
        {
          operation: "createLiveView",
          as: "bpView",
          view: {
            title: "Aircraft CAD Blueprint",
            width: 580,
            height: 390,
            columns: 1,
            panels: [
              {
                id: "p-bp",
                title: "Top-Down Envelope",
                kind: "blueprint",
                blueprint: {
                  preset: "aircraft-top",
                  diskAreaId: disk,
                  ldId: ld,
                  grossMassId: gross,
                  rotorCount: 2,
                  boxWidthM: 6.2,
                  boxLengthM: 3.8,
                },
              },
            ],
          },
          at: { x: 420, y: 40 },
        },
      ],
    },
  });
  assistant.apply(prep.id);
  const bpId = call("inspect_canvas", {}).liveViews[0].id;
  const bpOk = call("inspect_canvas", {
    liveView: { id: bpId, panel: "p-bp" },
  }).liveView.blueprint;
  assert.equal(bpOk.pass, true);
  assert.equal(bpOk.aircraft.rotorCount, 2);
  assert(bpOk.aircraft.rotorDiameterM > 2.0);

  // Oversize disk_area to 28 m^2 -> blueprint detects geometric collision & box overflow!
  session.write(disk, "disk_area = 28 m^2");
  const bpClash = call("inspect_canvas", {
    liveView: { id: bpId, panel: "p-bp" },
  }).liveView.blueprint;
  assert.equal(bpClash.pass, false);
  assert(bpClash.checks.some((c) => !c.pass));

  // HTML Design Brief includes Blueprint section + .manifold round-trip preserves blueprint panel!
  const html = buildDesignBriefHtml(session.state, "Blueprint Test");
  assert(html.includes("Top-Down Envelope"));
  assert(html.includes("Tip–Fuselage"));
  const decoded = await decodeWorkspace(archive(session.native()));
  assert(
    decoded.page.regions
      .filter((r) => r.liveView)
      .flatMap((r) => r.liveView.panels.map((p) => p.kind))
      .includes("blueprint"),
  );

  // Reject invalid blueprint preset
  assert.throws(() =>
    call("prepare_edit", {
      explanation: "Invalid blueprint preset",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "createLiveView",
            view: {
              title: "Bad BP",
              width: 400,
              height: 300,
              columns: 1,
              panels: [
                {
                  id: "bad-bp",
                  kind: "blueprint",
                  blueprint: { preset: "submarine" },
                },
              ],
            },
            at: { x: 0, y: 0 },
          },
        ],
      },
    }),
  );

  assistant.end("bp");
}

// ============================================================================
// 8. Live Cross-Card Probe Overrides, CSV -> Compiled interp() & Starter Gallery
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("csvcurve");
  const call = (tool, args = {}) => assistant.tool("csvcurve", tool, args);

  // Discover createCurveFromCsv in Agent capabilities
  const caps = call("capabilities");
  const ops = caps.editSchema.properties.edits.items.oneOf.map(
    (item) => item.properties.operation.const,
  );
  assert(
    ops.includes("createCurveFromCsv"),
    "Expected createCurveFromCsv in agent capabilities",
  );

  // Import a 24-row manufacturer propeller efficiency datasheet CSV
  const rows = ["Speed (m/s),Efficiency,Thrust (N)"];
  for (let i = 0; i < 24; i++) {
    const v = 4 + i * 2; // 4..50 m/s
    const eta = 0.86 - 0.0005 * (v - 24) ** 2;
    const thrust = Math.max(10, 420 - 6.5 * v);
    rows.push(`${v},${eta.toFixed(4)},${thrust.toFixed(1)}`);
  }
  const dsId = session.importData("prop_curve.csv", rows.join("\n"), {
    x: 40,
    y: 40,
  });
  const vId = session.create({ x: 40, y: 380 });
  assert.equal(session.write(vId, "v_air = 24 m/s").ok, true);

  // Convert CSV datasheet -> Douglas-Peucker decimated (<=10 knots) compiled interp() curve via Agent!
  const prep = call("prepare_edit", {
    explanation: "Convert manufacturer CSV into compiled interp() curve",
    batch: {
      expectedDocumentId: session.document.id,
      edits: [
        {
          operation: "createCurveFromCsv",
          as: "etaCurve",
          datasetId: dsId,
          xColumn: "Speed (m/s)",
          yColumn: "Efficiency",
          inputId: vId,
          outputName: "eta_prop",
          maxKnots: 10,
        },
      ],
    },
  });
  assistant.apply(prep.id);

  const p = project(session.state);
  const etaRegion = session.state.regions.find((r) =>
    r.text.startsWith("eta_prop = interp("),
  );
  assert(etaRegion, "Expected eta_prop = interp(...) region");
  assert(
    !p.errors.has(etaRegion.id),
    "Generated interp() curve must evaluate cleanly",
  );
  const etaVal = p.solved.values.get("eta_prop").value;
  assert(
    Math.abs(etaVal - 0.86) < 0.005,
    `Expected eta_prop ~0.86 at 24 m/s, got ${etaVal}`,
  );
  // Count knots: interp(v_air, x1, y1, ...) has 1 + 2*k comma-separated args
  const commaCount = (etaRegion.text.match(/,/g) ?? []).length;
  const knotCount = commaCount / 2;
  assert.equal(knotCount, 10, `Expected decimated 10 knots, got ${knotCount}`);

  // Verify compiled Float64 DAG kernel + exact analytical derivative on CSV-generated curve
  const kernel = compileDagKernel(session.state, [vId], [etaRegion.id]);
  assert(kernel, "Compiled kernel must compile CSV-generated interp() curve");
  const g16 = kernel.gradient({ [vId]: 16 }, etaRegion.id, [vId]);
  assert(
    g16.partials[vId] > 0,
    "Slope at 16 m/s (left of peak 24 m/s) must be positive",
  );
  const g36 = kernel.gradient({ [vId]: 36 }, etaRegion.id, [vId]);
  assert(
    g36.partials[vId] < 0,
    "Slope at 36 m/s (right of peak 24 m/s) must be negative",
  );

  // Reject identical X and Y columns cleanly
  assert.throws(() =>
    call("prepare_edit", {
      explanation: "Reject identical columns",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "createCurveFromCsv",
            datasetId: dsId,
            xColumn: 0,
            yColumn: 0,
            inputId: vId,
          },
        ],
      },
    }),
  );

  // Live Cross-Card Probe Overrides on Blueprint & Mission (non-mutating!)
  const disk = session.create({ x: 40, y: 450 });
  assert.equal(session.write(disk, "disk_area = 8.5 m^2").ok, true);
  const pHov = session.create({ x: 40, y: 520 });
  assert.equal(session.write(pHov, "p_hov = 20 kW").ok, true);
  const pCr = session.create({ x: 40, y: 590 });
  assert.equal(session.write(pCr, "p_cr = 12 kW").ok, true);
  const ePack = session.create({ x: 40, y: 660 });
  assert.equal(session.write(ePack, "e_pack = 10 kWh").ok, true);

  const bpSpec = {
    preset: "aircraft-top",
    diskAreaId: disk,
    rotorCount: 2,
    boxWidthM: 6.2,
    boxLengthM: 3.8,
  };
  assert.equal(evaluateBlueprint(session.state, bpSpec).pass, true);
  const bpOverride = evaluateBlueprint(session.state, bpSpec, { [disk]: 28 });
  assert.equal(
    bpOverride.pass,
    false,
    "Live override disk_area=28 must fail geometry check",
  );
  assert.equal(
    evaluateBlueprint(session.state, bpSpec).pass,
    true,
    "Live override must NOT mutate underlying page",
  );

  const missionSpec = {
    energyStore: "battery",
    hoverPowerId: pHov,
    cruisePowerId: pCr,
    capacityWhId: ePack,
    segments: [
      { id: "s1", name: "Hover", kind: "hover", durationS: 480 },
      { id: "s2", name: "Cruise", kind: "cruise", durationS: 1200 },
    ],
  };
  const mBase = evaluateMissionProfile(session.state, missionSpec);
  assert.equal(mBase.pass, true);
  const mLive = evaluateMissionProfile(session.state, missionSpec, {
    [pCr]: 45_000, // 45 kW cruise drains 10 kWh pack below reserve!
  });
  assert.equal(
    mLive.pass,
    false,
    "Live override p_cr=45kW must trigger battery limit",
  );
  assert(mLive.minSocPct < mBase.minSocPct);

  assistant.end("csvcurve");

  // Starter Workbench Gallery: all 3 templates load with 0 errors and Undo cleanly!
  for (const starter of STARTER_WORKBENCHES) {
    const s = new RegionSession();
    const label = populateStarterWorkbench(s, starter.id);
    assert(label.length > 0);
    const proj = project(s.state);
    assert.equal(
      proj.errors.size,
      0,
      `Starter "${starter.id}" had equation errors: ${[...proj.errors.values()].join("; ")}`,
    );
    if (starter.id === "weather-station") {
      // An answer and the equations behind it, and nothing else.
      assert.equal(s.state.regions.length, 22);
      assert(s.state.answer && !s.state.models?.length);
      s.undo();
      assert.equal(s.state.regions.length, 0);
      continue;
    }
    assert(
      (s.state.models?.length ?? 0) >= 2 ||
        s.state.regions.filter((r) => !!r.liveView).length >= 3,
      `Starter "${starter.id}" must instantiate at least 2 scoped physics blocks or 3 live systems cards`,
    );
    if (starter.id !== "rocket-stages") {
      assert(
        s.state.regions.some((r) => !!r.liveView),
        `Starter "${starter.id}" must include live visualization cards`,
      );
    }
    s.undo();
    assert.equal(
      s.state.regions.length,
      0,
      `Single Undo on starter "${starter.id}" must restore blank canvas`,
    );
  }
}

// ============================================================================
// 9. 1-Click Quick Design Space Map + Agent/MCP Parity + Empty-Canvas Rejection
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("qds");
  const call = (tool, args = {}) => assistant.tool("qds", tool, args);

  // Discover quickDesignSpace in capabilities
  const caps = call("capabilities");
  const ops = caps.editSchema.properties.edits.items.oneOf.map(
    (item) => item.properties.operation.const,
  );
  assert(
    ops.includes("quickDesignSpace"),
    "Expected quickDesignSpace in agent capabilities",
  );

  // Reject cleanly on empty canvas
  assert.throws(() =>
    call("prepare_edit", {
      explanation: "Cannot create Design Space Map on empty canvas",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [{ operation: "quickDesignSpace" }],
      },
    }),
  );

  // Populate eVTOL starter workbench -> 1-click quickDesignSpace auto-discovers drivers & drops 2D Search Map!
  populateStarterWorkbench(session, "evtol-trade");
  const prep = call("prepare_edit", {
    explanation: "Auto-create 2D Design Space Map from eVTOL starter model",
    batch: {
      expectedDocumentId: session.document.id,
      edits: [
        {
          operation: "quickDesignSpace",
          name: "eVTOL Quick Trade Map",
          as: "evtolMap",
        },
      ],
    },
  });
  assistant.apply(prep.id);

  assert(
    (session.state.problems?.length ?? 0) === 1,
    "Expected 1 saved study from quickDesignSpace",
  );
  assert.equal(session.state.problems[0].name, "eVTOL Quick Trade Map");
  assert(
    session.state.problems[0].space.variables.length >= 2,
    "Expected at least 2 auto-discovered free design variables",
  );
  const searchView = session.state.regions.find((r) =>
    r.liveView?.panels.some((pn) => pn.kind === "search"),
  );
  assert(searchView, "Expected live 2D Design Space Map card placed on canvas");

  // Single undo removes both the saved study and the placed search card atomically
  session.undo();
  assert.equal(session.state.problems?.length ?? 0, 0);

  assistant.end("qds");
}

// ============================================================================
// 10. Compiled Auto-Diff Causal Levers & "Solve to Pass" X-Ray + MCP Parity
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("levers");
  const call = (tool, args = {}) => assistant.tool("levers", tool, args);

  populateStarterWorkbench(session, "evtol-trade");
  const hoverModel = session.state.models.find((m) =>
    m.name.includes("Rotor Hover"),
  );
  assert(hoverModel, "Expected Rotor Hover Physics subsystem");

  // 1. Inspect causal levers on a subsystem model via MCP inspect_canvas!
  const hoverLevers = call("inspect_canvas", {
    causalLevers: { target: hoverModel.id, limit: 5 },
  }).causalLevers;
  assert.equal(
    hoverLevers.compiled,
    true,
    "Expected compiled auto-diff kernel",
  );
  assert(hoverLevers.levers.length >= 3, "Expected >=3 ranked upstream levers");
  // Physics sanity check: hover power P ~ m^(3/2) / (FM * sqrt(A))
  // So elasticity of gross_mass is +150%, disk_area is -50%!
  const massLever = hoverLevers.levers.find(
    (l) => l.name === "hover_gross_mass",
  );
  const areaLever = hoverLevers.levers.find(
    (l) => l.name === "hover_disk_area",
  );
  assert(massLever && areaLever);
  assert(
    Math.abs(massLever.elasticityPct - 150) < 1.5,
    `Expected gross_mass elasticity ~+150%, got ${massLever.elasticityPct}`,
  );
  assert(
    Math.abs(areaLever.elasticityPct - -50) < 1.5,
    `Expected disk_area elasticity ~-50%, got ${areaLever.elasticityPct}`,
  );
  assert.equal(
    hoverLevers.levers[0].name,
    "hover_gross_mass",
    "gross_mass must rank #1 sensitivity driver for hover power",
  );

  // 2. Add a failing power gate `hover_p_hover <= 14 kW` -> exact Solve to Pass!
  const gateId = session.create({ x: 40, y: 800 });
  assert.equal(session.write(gateId, "hover_p_hover <= 14 kW").ok, true);
  const gateLevers = call("inspect_canvas", {
    causalLevers: { target: gateId, limit: 6 },
  }).causalLevers;
  assert.equal(gateLevers.kind, "constraint");
  assert.equal(gateLevers.pass, false);
  const areaFix = gateLevers.levers.find((l) => l.name === "hover_disk_area");
  assert(areaFix?.solveToPass, "Expected exact solveToPass on hover_disk_area");
  // Applying that exact 1-variable fix flips hover_p_hover <= 14 kW to PASS!
  assert.equal(
    session.write(
      areaFix.id,
      `hover_disk_area = ${areaFix.solveToPass.value} m^2`,
    ).ok,
    true,
  );
  const afterFix = project(session.state).solved.constraints.get(gateId);
  assert.equal(
    afterFix?.pass,
    true,
    "Applying solveToPass value must make the failing constraint pass",
  );

  // 3. Reject invalid target and invalid limit
  assert.throws(() =>
    call("inspect_canvas", {
      causalLevers: { target: "nonexistent-region-id" },
    }),
  );
  assert.throws(() =>
    call("inspect_canvas", {
      causalLevers: { target: hoverModel.id, limit: 99 },
    }),
  );

  assistant.end("levers");
}

// ============================================================================
// 11–14. Domain-Agnostic 4-Pillar Engineering Suite (Power Electronics Inverter)
// ============================================================================
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("generic-pillars");
  const call = (tool, args = {}) =>
    assistant.tool("generic-pillars", tool, args);

  const addEq = (text, x, y) => {
    const id = session.create({ x, y });
    const res = session.write(id, text);
    assert.equal(res.ok, true, `Failed equation ${text}: ${res.error}`);
    return id;
  };

  // Non-aerospace Power Electronics Inverter + Heatsink Enclosure worksheet
  const rdsId = addEq("r_ds = 0.008 ohm", 40, 40);
  const costFetId = addEq("c_fet = 14", 40, 80);
  const rthBaseId = addEq("r_th_base = 0.55 K/W", 40, 120);
  const costSinkId = addEq("c_sink = 28", 40, 160);
  const sinkWId = addEq("w_sink = 80 mm", 40, 200);
  const fanRId = addEq("r_fan = 30 mm", 40, 240);
  const iLoadId = addEq("i_load = 65 A", 40, 280);
  const tAmbId = addEq("t_amb = 25", 40, 320);
  const pLossId = addEq("p_loss = i_load^2 * r_ds + 8 W", 320, 40);
  const rthEffId = addEq("r_th_eff = r_th_base * (80 mm / w_sink)", 320, 80);
  const tJuncId = addEq(
    "t_junc = t_amb + (p_loss * r_th_eff) / (1 K)",
    320,
    120,
  );
  const totalCostId = addEq(
    "c_total = c_fet + c_sink + 0.15 * (w_sink / (1 mm))",
    320,
    160,
  );
  const tGateId = addEq("t_junc <= 95", 320, 200);
  const peakSyncId = addEq("t_peak_transient = 70", 320, 240);

  // Import 2 discrete OTS component CSV catalogs (MOSFETs × Heatsinks)
  const fetCsvId = session.importData(
    "MOSFET Catalog",
    [
      "Part,r_ds,c_fet",
      "Si-Budget-12m,0.012,8",
      "SiC-Mid-6m,0.006,18",
      "GaN-Pro-3m,0.003,32",
    ].join("\n"),
    { x: 40, y: 400 },
  );
  const sinkCsvId = session.importData(
    "Heatsink Catalog",
    [
      "Profile,r_th_base,c_sink",
      "Extruded-Std,0.75,18",
      "Skived-Cu,0.42,42",
    ].join("\n"),
    { x: 340, y: 400 },
  );

  // --- Section 11: Declarative Parametric 2D Geometry & Clearance Engine ---
  const bpPanelId = "panel-param-bp";
  const bpViewId = session.createLiveView(
    {
      title: "Inverter Enclosure Layout",
      width: 580,
      height: 380,
      columns: 1,
      panels: [
        {
          id: bpPanelId,
          title: "PCB + Heatsink + Fan Packaging",
          kind: "blueprint",
          blueprint: {
            preset: "parametric",
            unitLabel: "mm",
            unitScale: 1000,
            envelope: {
              label: "1U Chassis",
              width: 220,
              height: 120,
            },
            shapes: [
              {
                id: "heatsink",
                label: "Heatsink",
                kind: "rect",
                x: -35,
                y: 0,
                widthId: sinkWId,
                height: 76,
                dragVarId: sinkWId,
                dragProp: "width",
              },
              {
                id: "fan",
                label: "Blower Fan",
                kind: "circle",
                x: 52,
                y: 0,
                radiusId: fanRId,
                role: "keepout",
                dragVarId: fanRId,
                dragProp: "radius",
              },
            ],
            clearances: [
              {
                id: "clr-hs-fan",
                label: "Heatsink–Fan Gap",
                aId: "heatsink",
                bId: "fan",
                minGap: 10,
              },
              {
                id: "clr-hs-box",
                label: "Heatsink in Chassis",
                aId: "heatsink",
                bId: "envelope",
                minGap: 8,
              },
            ],
          },
        },
      ],
    },
    { x: 660, y: 40 },
  );

  const bpInsp = call("inspect_canvas", {
    liveView: { id: bpViewId, panel: bpPanelId },
  }).liveView.blueprint;
  assert.equal(bpInsp.preset, "parametric");
  assert.equal(
    bpInsp.pass,
    true,
    "Baseline 80mm heatsink + 30mm fan should pass 10mm gap (gap=17mm)",
  );
  const hsFanGap = bpInsp.parametric.clearances.find(
    (c) => c.id === "clr-hs-fan",
  );
  assert(
    Math.abs(hsFanGap.gap - 17) < 0.2,
    `Expected exact gap 17mm (52-30 - (-35+40)), got ${hsFanGap.gap}`,
  );
  // Reject invalid parametric blueprint (unknown shape reference in clearance)
  assert.throws(() =>
    session.createLiveView(
      {
        title: "Bad BP",
        width: 480,
        height: 320,
        columns: 1,
        panels: [
          {
            id: "bad-bp",
            kind: "blueprint",
            blueprint: {
              preset: "parametric",
              shapes: [{ id: "a", label: "A", kind: "circle", radius: 10 }],
              clearances: [
                { id: "c1", label: "Bad", aId: "a", bId: "missing" },
              ],
            },
          },
        ],
      },
      { x: 0, y: 0 },
    ),
  );

  // --- Section 12: Generic Multi-Phase State-Space Simulator + Export Sync ---
  const ssPanelId = "panel-duty";
  const ssViewId = session.createLiveView(
    {
      title: "Inverter Thermal Duty Cycle",
      width: 600,
      height: 390,
      columns: 1,
      panels: [
        {
          id: ssPanelId,
          title: "Burst → Nominal → Cooldown ODE",
          kind: "mission",
          mission: {
            mode: "state-space",
            energyStore: "battery",
            segments: [],
            states: [
              {
                id: "temp",
                name: "Junction Temp",
                unit: "°C",
                initialId: tAmbId,
                max: 95,
              },
              {
                id: "soc",
                name: "Pack SoC",
                unit: "%",
                initial: 100,
                min: 20,
              },
            ],
            phases: [
              {
                id: "ph-burst",
                name: "Peak Surge",
                durationS: 90,
                rates: {
                  temp: {
                    rateId: pLossId,
                    rateScale: 0.025,
                    decay: 0.012,
                    eqId: tAmbId,
                  },
                  soc: { rate: -0.25 },
                },
              },
              {
                id: "ph-cruise",
                name: "Continuous",
                durationS: 240,
                rates: {
                  temp: {
                    rateId: pLossId,
                    rateScale: 0.012,
                    decay: 0.015,
                    eqId: tAmbId,
                  },
                  soc: { rate: -0.1 },
                },
              },
              {
                id: "ph-cool",
                name: "Cooldown",
                durationS: 120,
                rates: {
                  temp: { rate: 0.05, decay: 0.02, eqId: tAmbId },
                  soc: { rate: 0 },
                },
              },
            ],
            exportBindings: [
              { regionId: peakSyncId, stateId: "temp", metric: "max" },
            ],
          },
        },
      ],
    },
    { x: 660, y: 450 },
  );

  const ssInsp = call("inspect_canvas", {
    liveView: { id: ssViewId, panel: ssPanelId },
  }).liveView.mission;
  assert.equal(ssInsp.mode, "state-space");
  assert.equal(ssInsp.stateSpace.states.length, 2);
  assert.equal(ssInsp.stateSpace.phases.length, 3);
  const tempState = ssInsp.stateSpace.states.find((s) => s.id === "temp");
  assert(
    tempState.max > 55 && tempState.max < 95,
    `Expected realistic peak temp 55–95°C, got ${tempState.max}`,
  );
  assert.equal(ssInsp.exportValues?.length, 1);
  assert.equal(ssInsp.exportValues[0].regionId, peakSyncId);
  assert(Math.abs(ssInsp.exportValues[0].value - tempState.max) < 1e-6);

  // Reject invalid state-space mission referencing unknown state in phase rates
  assert.throws(() =>
    session.createLiveView(
      {
        title: "Bad SS",
        width: 480,
        height: 320,
        columns: 1,
        panels: [
          {
            id: "bad-ss",
            kind: "mission",
            mission: {
              mode: "state-space",
              energyStore: "battery",
              segments: [],
              states: [{ id: "temp", name: "T", unit: "C", initial: 25 }],
              phases: [
                {
                  id: "p1",
                  name: "P1",
                  durationS: 10,
                  rates: { missing_state: { rate: 1 } },
                },
              ],
            },
          },
        ],
      },
      { x: 0, y: 0 },
    ),
  );

  // --- Section 13: Hybrid Discrete-Catalog × Continuous-Sizing BOM Synthesizer ---
  const synPanelId = "panel-bom-synth";
  const synViewId = session.createLiveView(
    {
      title: "Discrete BOM Synthesizer",
      width: 620,
      height: 440,
      columns: 1,
      panels: [
        {
          id: synPanelId,
          title: "MOSFET × Heatsink × Fin-Width Frontier",
          kind: "synthesizer",
          synthesizer: {
            objectiveId: totalCostId,
            objectiveMode: "min",
            secondaryId: tJuncId,
            secondaryMode: "min",
            catalogs: [
              {
                datasetId: fetCsvId,
                labelColumn: "Part",
                columnBindings: { r_ds: rdsId, c_fet: costFetId },
              },
              {
                datasetId: sinkCsvId,
                labelColumn: "Profile",
                columnBindings: { r_th_base: rthBaseId, c_sink: costSinkId },
              },
            ],
            continuousInputIds: [sinkWId],
            requirementIds: [tGateId],
            optimizeContinuous: true,
          },
        },
      ],
    },
    { x: 1280, y: 40 },
  );

  const synInsp = call("inspect_canvas", {
    liveView: { id: synViewId, panel: synPanelId },
  }).liveView.synthesizer;
  assert.equal(
    synInsp.compiled,
    true,
    "BOM Synthesizer must compile Float64 kernel",
  );
  assert.equal(
    synInsp.totalCombos,
    6,
    "Expected 3 MOSFETs × 2 Heatsinks = 6 BOMs",
  );
  assert(
    synInsp.feasibleCount >= 4,
    `Expected >=4 buildable BOMs, got ${synInsp.feasibleCount}`,
  );
  assert(
    synInsp.paretoCount >= 2,
    `Expected >=2 Pareto-optimal BOMs, got ${synInsp.paretoCount}`,
  );
  assert(
    synInsp.best && synInsp.best.pass,
    "Best ranked BOM must satisfy thermal constraint",
  );

  // Verify full .manifold serialization round-trip preserves all 3 new live views!
  const restored = (await decodeWorkspace(archive(session.native()))).page;
  assert(
    restored.regions.some((r) =>
      r.liveView?.panels.some((p) => p.kind === "synthesizer"),
    ),
    "Deserialized page must preserve synthesizer panel",
  );
  assert(
    restored.regions.some((r) =>
      r.liveView?.panels.some(
        (p) => p.kind === "blueprint" && p.blueprint.preset === "parametric",
      ),
    ),
    "Deserialized page must preserve parametric blueprint panel",
  );
  assert(
    restored.regions.some((r) =>
      r.liveView?.panels.some(
        (p) => p.kind === "mission" && p.mission.mode === "state-space",
      ),
    ),
    "Deserialized page must preserve state-space mission panel",
  );

  // Reject invalid synthesizer referencing non-CSV region as catalog
  assert.throws(() =>
    session.createLiveView(
      {
        title: "Bad Synth",
        width: 480,
        height: 320,
        columns: 1,
        panels: [
          {
            id: "bad-syn",
            kind: "synthesizer",
            synthesizer: {
              objectiveId: totalCostId,
              objectiveMode: "min",
              catalogs: [
                {
                  datasetId: rdsId, // not a CSV!
                  columnBindings: { r_ds: rdsId },
                },
              ],
            },
          },
        ],
      },
      { x: 0, y: 0 },
    ),
  );

  // --- Section 14: Multi-Scenario Worst-Corner Causal Levers ---
  // Baseline (t_amb = 25°C) passes t_junc <= 95, but Hot-Ambient corner (t_amb = 75°C) fails!
  const baseCheck = project(session.state).solved.constraints.get(tGateId);
  assert.equal(baseCheck?.pass, true, "Baseline 25°C should pass t_junc <= 95");
  const hotId = session.branch({ inherit: true });
  assert.equal(session.write(tAmbId, "t_amb = 75").ok, true);
  // Switch back to Baseline so active scenario PASSES, while Hot corner FAILS!
  session.switchContext("original");
  assert.equal(
    project(session.state).solved.constraints.get(tGateId)?.pass,
    true,
    "Active Baseline passes",
  );

  const cornerLevers = call("inspect_canvas", {
    causalLevers: { target: tGateId, limit: 6, allScenarios: true },
  }).causalLevers;
  assert.equal(cornerLevers.allScenarios, true);
  assert.equal(
    cornerLevers.limitingScenario?.id,
    hotId,
    "Worst-corner analysis must detect the Hot-Ambient corner even while viewing Baseline!",
  );
  assert.equal(cornerLevers.pass, false, "Limiting corner must report fail");
  assert.equal(cornerLevers.scenarios.length, 2);
  const sinkFix = cornerLevers.levers.find((l) => l.name === "w_sink");
  assert(
    sinkFix?.solveToPass,
    "Worst-corner solver must compute exact w_sink fix for the Hot-Ambient corner",
  );
  // Apply that exact fix to Hot-Ambient corner and confirm it now PASSES!
  session.switchContext(hotId);
  assert.equal(
    session.write(
      sinkWId,
      `w_sink = ${(sinkFix.solveToPass.value * 1000).toFixed(2)} mm`,
    ).ok,
    true,
  );
  assert.equal(
    project(session.state).solved.constraints.get(tGateId)?.pass,
    true,
    "Applying worst-corner solveToPass fix must pass the Hot-Ambient corner!",
  );
  // One heatsink serves every corner; do not leave a corner-only width behind.
  session.undo();

  // Reject invalid allScenarios type
  assert.throws(() =>
    call("inspect_canvas", {
      causalLevers: { target: tGateId, allScenarios: "yes" },
    }),
  );

  // --- Section 15: Unified Multi-Domain BOM Synthesizer (Geometry + Transient Gates) ---
  assert.equal(
    synInsp.unifiedGates &&
      synInsp.unifiedGates.geometry >= 2 &&
      synInsp.unifiedGates.transient >= 2,
    true,
    `Expected unifiedGates enforcing 2D + ODE checks, got ${JSON.stringify(synInsp.unifiedGates)}`,
  );
  // Verify smart compound engineering unit display (r_th_eff renders as K/W, not kg^-1·m^-2·s^3·K)
  const rthProj = project(session.state);
  const rthQ = rthProj.solved.values.get("r_th_eff");
  assert(rthQ, "Expected solved r_th_eff quantity");
  const { displayWorksheetValue } = await import(
    "../src/regions/worksheetDisplayUnit.ts"
  );
  assert(
    displayWorksheetValue(rthQ).includes("K/W"),
    `Expected r_th_eff to format cleanly with K/W, got ${displayWorksheetValue(rthQ)}`,
  );
  // Verify new non-aerospace 1U Power Inverter starter workbench populates cleanly with 1-step Undo
  const invSession = new RegionSession();
  populateStarterWorkbench(invSession, "power-inverter");
  assert(
    invSession.state.regions.some((r) =>
      r.liveView?.panels.some((p) => p.kind === "synthesizer"),
    ),
    "power-inverter starter must include BOM synthesizer",
  );
  assert.equal(
    invSession.state.contexts.length,
    2,
    "power-inverter starter must include Hot-Ambient corner",
  );

  // --- Section 16: Joint Multi-Constraint Inverse Solver + Contradiction (IIS) & Breakthroughs ---
  // Set Hot-Ambient corner to 58°C (fails transient Peak Surge > 95°C at baseline r_ds=8mΩ, w_sink=80mm,
  // but is jointly solvable by improving r_ds + w_sink while respecting the 2D Fan Gap!)
  session.switchContext("original");
  assert.equal(session.write(sinkWId, "w_sink = 80 mm").ok, true);
  session.switchContext(hotId);
  assert.equal(session.write(tAmbId, "t_amb = 58").ok, true);
  session.switchContext("original");

  // 16a. Multi-variable Joint Solve across Math + 2D Clearances + Transient ODE + Both Corners!
  const jointOk = call("inspect_canvas", {
    jointSolve: {
      inputIds: [sinkWId, rdsId, rthBaseId],
      includeGeometry: true,
      includeTransient: true,
      allScenarios: true,
      boundsScale: 3.5,
    },
  }).jointSolve;
  assert.equal(
    jointOk.solved,
    true,
    `Expected joint multi-domain solver to find feasible vector, got status=${jointOk.status}`,
  );
  assert.equal(
    jointOk.afterPassCount,
    jointOk.totalGates,
    "All unified Math + 2D + ODE + corner gates must pass at joint solution",
  );
  assert(
    jointOk.counts.geometry >= 2 &&
      jointOk.counts.transient >= 2 &&
      jointOk.counts.scenarios === 2,
  );

  // 16b. Physical Wall -> IIS Contradiction & Breakthrough Threshold Detection!
  // Raise Hot-Ambient to 78°C and allow ONLY w_sink inside [70mm, 130mm]:
  // thermal requires w_sink >= 108mm while 2D Fan Gap (>= 10mm) requires w_sink <= 94mm -> true physical contradiction!
  session.switchContext(hotId);
  assert.equal(session.write(tAmbId, "t_amb = 78").ok, true);
  session.switchContext("original");
  const jointWall = call("inspect_canvas", {
    jointSolve: {
      inputIds: [sinkWId],
      includeGeometry: true,
      includeTransient: false,
      allScenarios: true,
      bounds: { [sinkWId]: [0.07, 0.13] },
    },
  }).jointSolve;
  assert.equal(
    jointWall.status,
    "no-solution-found",
    "Tight heatsink-only trade against Hot-Ambient + 2D Fan Gap must hit a wall without falsely claiming a worksheet proof",
  );
  assert(
    jointWall.contradictions.length >= 1,
    "Physical wall must detect at least one opposing IIS constraint pair",
  );
  assert(
    jointWall.contradictions[0].cosine < -0.5,
    `Expected strong negative cosine for opposing constraints, got ${jointWall.contradictions[0].cosine}`,
  );
  assert(
    jointWall.breakthroughs.length >= 1,
    "Physical wall must report exact technology breakthrough thresholds",
  );
  // Reject invalid jointSolve arguments
  assert.throws(() =>
    call("inspect_canvas", { jointSolve: { boundsScale: 0.5 } }),
  );
  assert.throws(() =>
    call("inspect_canvas", { jointSolve: { bounds: { [sinkWId]: [10, 5] } } }),
  );

  // --- Section 17: Compiled Test-Data Assimilation ("Calibrate to Reality") ---
  // Generate synthetic bench test measurements with hidden degraded hardware:
  // true r_ds = 0.0125 ohm (vs nominal 0.008) and true r_th_base = 0.72 K/W (vs nominal 0.55)
  const benchRows = ["i_load,t_meas"];
  for (const iVal of [20, 35, 50, 65, 80]) {
    const pTrue = iVal * iVal * 0.0125 + 8;
    const tTrue = 25 + pTrue * 0.72;
    benchRows.push(`${iVal},${tTrue.toFixed(3)}`);
  }
  const benchCsvId = session.importData(
    "Bench Thermal Telemetry",
    benchRows.join("\n"),
    { x: 640, y: 860 },
  );

  const calRes = call("inspect_canvas", {
    calibrate: {
      datasetId: benchCsvId,
      xColumn: "i_load",
      yColumn: "t_meas",
      inputId: iLoadId,
      outputId: tJuncId,
      fitInputIds: [rdsId, rthBaseId],
    },
  }).calibrate;
  assert.equal(
    calRes.compiled,
    true,
    "Calibration must use compiled Float64 dual-number kernel",
  );
  assert(
    calRes.afterRmse < 0.2 && calRes.afterRmse < calRes.beforeRmse * 0.05,
    `Expected massive RMSE reduction: before=${calRes.beforeRmse}, after=${calRes.afterRmse}`,
  );
  assert(calRes.afterR2 > 0.999, `Expected R² > 0.999, got ${calRes.afterR2}`);
  const calRds = calRes.parameters.find((p) => p.id === rdsId);
  const calRth = calRes.parameters.find((p) => p.id === rthBaseId);
  assert(
    calRds && Math.abs(calRds.after - 0.0125) < 0.001,
    `Expected calibrated r_ds ~0.0125, got ${calRds?.after}`,
  );
  assert(
    calRth && Math.abs(calRth.after - 0.72) < 0.04,
    `Expected calibrated r_th_base ~0.72, got ${calRth?.after}`,
  );
  assert(
    calRes.marginImpact.length > 0,
    "Expected post-calibration margin shift analysis",
  );
  // Reject invalid calibrate requests
  assert.throws(() =>
    call("inspect_canvas", {
      calibrate: {
        datasetId: benchCsvId,
        xColumn: 0,
        yColumn: 0,
        inputId: iLoadId,
        outputId: tJuncId,
      },
    }),
  );
  assert.throws(() =>
    call("inspect_canvas", {
      calibrate: {
        datasetId: rdsId, // not a CSV
        xColumn: 0,
        yColumn: 1,
        inputId: iLoadId,
        outputId: tJuncId,
      },
    }),
  );

  assistant.end("generic-pillars");
}

console.log(
  "Systems engineering checks passed (closed-loop sizing, snowball divergence, polymorphic subsystem variants, budget breakdown, crossover sweep, decision matrix, chained mission timeline, HTML design brief export, scoped physics block library, side-by-side duplication, auto-tidy, compiled Monte Carlo yield, empirical interp/clamp curves, parametric 2D blueprint [aircraft/beam/declarative], generic state-space duty-cycle ODE + export sync, discrete-catalog × continuous BOM synthesizer with unified 2D+ODE gates, multi-domain joint inverse solver + IIS contradiction & breakthrough detector, compiled test-data model calibration, live probe broadcast overrides, CSV-to-interp generator, starter workbenches, 1-click quickDesignSpace, compiled auto-diff causal levers & worst-corner solve-to-pass, and full agent parity).",
);
