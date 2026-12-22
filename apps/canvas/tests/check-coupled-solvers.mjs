import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  evaluateCatalogSynthesizer,
  validateSynthesizerSpec,
} from "../src/regions/catalogSynthesizer.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { solveJointSystem } from "../src/regions/jointSolver.ts";
import {
  evaluateMissionProfile,
  validateMissionSpec,
} from "../src/regions/missionProfile.ts";
import {
  evaluateBlueprint,
  validateBlueprintSpec,
} from "../src/regions/parametricBlueprint.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
  solveCoupledClosures,
  validateSizingClosures,
} from "../src/regions/sizingClosure.ts";
import { worksheetProjection } from "../src/regions/worksheetProjection.ts";

function addEq(session, text, x = 40, y = 40) {
  const id = session.create({ x, y });
  const res = session.write(id, text);
  assert.equal(res.ok, true, `Failed equation "${text}": ${res.error}`);
  return id;
}

// ============================================================================
// 1. COUPLED NONLINEAR STATE-SPACE ODEs (RK4 + ADAPTIVE SUBSTEPPING)
// ============================================================================
{
  const session = new RegionSession();
  const kSpringId = addEq(session, "neg_omega_sq = -4", 40, 40);

  // 1A. 2nd-order damped harmonic oscillator:
  // dx/dt = v, dv/dt = -4*x - 0.6*v, x(0) = 1, v(0) = 0 over T = 5 s
  // Analytical solution: gamma = 0.3, omega_d = sqrt(4 - 0.09) = sqrt(3.91)
  //   x(t) = exp(-gamma*t) * (cos(omega_d*t) + (gamma/omega_d)*sin(omega_d*t))
  //   v(t) = -exp(-gamma*t) * (4/omega_d) * sin(omega_d*t)
  const oscSpec = {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states: [
      { id: "x", name: "Position", unit: "m", initial: 1, min: -1.5, max: 1.5 },
      { id: "v", name: "Velocity", unit: "m/s", initial: 0, min: -3, max: 3 },
    ],
    phases: [
      {
        id: "ph-osc",
        name: "Free Damped Ringdown",
        durationS: 5,
        rates: {
          x: { rate: 0, couplings: [{ stateId: "v", coeff: 1 }] },
          v: {
            rate: 0,
            decay: 0.6,
            eq: 0,
            couplings: [{ stateId: "x", coeffId: kSpringId }],
          },
        },
      },
    ],
  };

  validateMissionSpec(session.state, oscSpec);
  const oscEval = evaluateMissionProfile(session.state, oscSpec);
  assert.equal(oscEval.mode, "state-space");
  assert.equal(oscEval.pass, true);
  const gamma = 0.3;
  const omegaD = Math.sqrt(4 - gamma * gamma);
  const T = 5;
  const xExact =
    Math.exp(-gamma * T) *
    (Math.cos(omegaD * T) + (gamma / omegaD) * Math.sin(omegaD * T));
  const vExact = -Math.exp(-gamma * T) * (4 / omegaD) * Math.sin(omegaD * T);
  const xSummary = oscEval.stateSpace.states.find((s) => s.id === "x");
  const vSummary = oscEval.stateSpace.states.find((s) => s.id === "v");
  assert(
    Math.abs(xSummary.end - xExact) < 1e-4,
    `RK4 oscillator x(5) error too large: got ${xSummary.end}, exact ${xExact}`,
  );
  assert(
    Math.abs(vSummary.end - vExact) < 1e-4,
    `RK4 oscillator v(5) error too large: got ${vSummary.end}, exact ${vExact}`,
  );

  // 1B. Coupled 2-node thermal network (Junction T1 <-> Heatsink T2):
  // C1 = 1, C2 = 2, G12 = 2, G1a = 0.5, G2a = 1.5, P = 100 W, Ta = 25 C
  // dT1/dt = (100 - 2*25)/1 - 2.5*(T1 - 25) + 2*T2 = 50 - 2.5*(T1 - 25) + 2*(T2 - 25) + 50...
  // Careful: dT1/dt = 100 - 2*(T1 - T2) - 0.5*(T1 - 25) = (100 - 2*25) - 2.5*(T1 - 25) + 2*T2
  // Check at T1=T2=25: 50 - 0 + 50 = 100!
  // dT2/dt = (2*(T1 - T2) - 1.5*(T2 - 25))/2 = (-1*25) - 1.75*(T2 - 25) + 1*T1
  // Check at T1=T2=25: -25 - 0 + 25 = 0!
  // Exact steady-state: T1* = 25 + 700/9.5 = 98.6842105 C, T2* = 25 + 400/9.5 = 67.1052632 C
  const thermalSpec = {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states: [
      { id: "t1", name: "Junction", unit: "°C", initial: 25, max: 110 },
      { id: "t2", name: "Heatsink", unit: "°C", initial: 25, max: 80 },
    ],
    phases: [
      {
        id: "ph-heat",
        name: "Thermal Soak",
        durationS: 30,
        rates: {
          t1: {
            rate: 50,
            decay: 2.5,
            eq: 25,
            couplings: [{ stateId: "t2", coeff: 2 }],
          },
          t2: {
            rate: -25,
            decay: 1.75,
            eq: 25,
            couplings: [{ stateId: "t1", coeff: 1 }],
          },
        },
      },
    ],
  };
  const thEval = evaluateMissionProfile(session.state, thermalSpec);
  const t1End = thEval.stateSpace.states.find((s) => s.id === "t1").end;
  const t2End = thEval.stateSpace.states.find((s) => s.id === "t2").end;
  const t1ExactSS = 25 + 700 / 9.5;
  const t2ExactSS = 25 + 400 / 9.5;
  assert(
    Math.abs(t1End - t1ExactSS) < 1e-3,
    `2-node thermal T1 steady state mismatch: got ${t1End}, exact ${t1ExactSS}`,
  );
  assert(
    Math.abs(t2End - t2ExactSS) < 1e-3,
    `2-node thermal T2 steady state mismatch: got ${t2End}, exact ${t2ExactSS}`,
  );

  // 1C. Nonlinear power coupling (Logistic ODE: dx/dt = r*x - r*x^2) + Physical Clamps (SoC in [0, 100]%)
  // Analytical logistic solution: x(t) = 1 / (1 + (1/x0 - 1)*exp(-r*t))
  const rLog = 0.8;
  const x0Log = 0.1;
  const tLog = 4;
  const logExact = 1 / (1 + (1 / x0Log - 1) * Math.exp(-rLog * tLog));
  const nonlinClampSpec = {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states: [
      { id: "pop", name: "Normalized Pop", unit: "", initial: x0Log },
      { id: "soc", name: "SoC", unit: "%", initial: 15 },
    ],
    phases: [
      {
        id: "ph-drain",
        name: "Logistic + Drain to Floor",
        durationS: tLog,
        rates: {
          pop: {
            rate: 0,
            couplings: [
              { stateId: "pop", coeff: rLog, power: 1 },
              { stateId: "pop", coeff: -rLog, power: 2 },
            ],
          },
          soc: { rate: -10, clampMin: 0, clampMax: 100 },
        },
      },
      {
        id: "ph-charge",
        name: "Charge to Ceiling",
        durationS: 10,
        rates: {
          pop: { rate: 0 },
          soc: { rate: 25, clampMin: 0, clampMax: 100 },
        },
      },
    ],
  };
  const ncEval = evaluateMissionProfile(session.state, nonlinClampSpec);
  const popPhase1 = ncEval.stateSpace.phases[0].endValues.pop;
  const socPhase1 = ncEval.stateSpace.phases[0].endValues.soc;
  const socSummary = ncEval.stateSpace.states.find((s) => s.id === "soc");
  assert(
    Math.abs(popPhase1 - logExact) < 1e-5,
    `Nonlinear logistic ODE mismatch: got ${popPhase1}, exact ${logExact}`,
  );
  assert.equal(
    socPhase1,
    0,
    `SoC should saturate at clampMin=0, got ${socPhase1}`,
  );
  assert.equal(
    socSummary.min,
    0,
    `SoC min must never dip below clampMin=0, got ${socSummary.min}`,
  );
  assert.equal(
    socSummary.end,
    100,
    `SoC should saturate at clampMax=100, got ${socSummary.end}`,
  );
  assert.equal(
    socSummary.max,
    100,
    `SoC max must never exceed clampMax=100, got ${socSummary.max}`,
  );

  // 1C-b. Stiff exponential decay (decay = 40 s^-1 over T = 5 s -> tau = 0.025 s)
  const stiffEval = evaluateMissionProfile(session.state, {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states: [{ id: "fast", name: "Fast RC", unit: "V", initial: 10 }],
    phases: [
      {
        id: "ph-stiff",
        name: "Stiff Transient",
        durationS: 5,
        rates: { fast: { rate: 0, decay: 40, eq: 2 } },
      },
    ],
  });
  const fastEnd = stiffEval.stateSpace.states[0].end;
  assert(
    Math.abs(fastEnd - 2) < 1e-6 && Number.isFinite(fastEnd),
    `Stiff RK4 decay should settle accurately to eq=2, got ${fastEnd}`,
  );

  // 1D. Lifted ceilings (24 states, 32 phases) + validation rejections
  const bigStates = Array.from({ length: 12 }, (_, i) => ({
    id: `s${i}`,
    name: `State ${i}`,
    unit: "",
    initial: i,
  }));
  const bigPhases = Array.from({ length: 20 }, (_, i) => ({
    id: `p${i}`,
    name: `Phase ${i}`,
    durationS: 1,
    rates: { s0: { rate: 0.1 } },
  }));
  validateMissionSpec(session.state, {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states: bigStates,
    phases: bigPhases,
  });
  assert.throws(() =>
    validateMissionSpec(session.state, {
      mode: "state-space",
      energyStore: "battery",
      segments: [],
      states: Array.from({ length: 25 }, (_, i) => ({
        id: `s${i}`,
        name: `S${i}`,
        unit: "",
      })),
      phases: [{ id: "p0", name: "P0", durationS: 1, rates: {} }],
    }),
  );
  assert.throws(() =>
    validateMissionSpec(session.state, {
      mode: "state-space",
      energyStore: "battery",
      segments: [],
      states: [{ id: "s0", name: "S0", unit: "" }],
      phases: [
        {
          id: "p0",
          name: "P0",
          durationS: 1,
          rates: { s0: { couplings: [{ stateId: "nope", coeff: 1 }] } },
        },
      ],
    }),
  );
  assert.throws(() =>
    validateMissionSpec(session.state, {
      mode: "state-space",
      energyStore: "battery",
      segments: [],
      states: [{ id: "s0", name: "S0", unit: "" }],
      phases: [
        {
          id: "p0",
          name: "P0",
          durationS: 1,
          rates: { s0: { clampMin: 10, clampMax: 5 } },
        },
      ],
    }),
  );
}

// ============================================================================
// 2. SIMULTANEOUS MULTI-VARIABLE COUPLED NONLINEAR CLOSURE SOLVER
// ============================================================================
{
  // 2A. 2-variable cross-coupled nonlinear system:
  // x_calc = sqrt(10 - y^2), y_calc = 3 / x -> exact analytical root (x*, y*) = (3, 1)!
  const s2 = new RegionSession();
  const xId = addEq(s2, "x = 2.2", 40, 40);
  const yId = addEq(s2, "y = 1.6", 40, 80);
  const xCalc = addEq(s2, "x_calc = sqrt(10 - y^2)", 300, 40);
  const yCalc = addEq(s2, "y_calc = 3 / x", 300, 80);

  const res2 = solveCoupledClosures(
    s2.state,
    [
      { inputId: xId, targetId: xCalc },
      { inputId: yId, targetId: yCalc },
    ],
    { tolerance: 1e-8 },
  );
  assert.equal(res2.converged, true, "2-var coupled system must converge");
  assert.equal(res2.method, "newton", "2-var coupled system should use Newton");
  assert(
    res2.iterations.length <= 8,
    `Expected fast quadratic Newton convergence (<=8 iters), got ${res2.iterations.length}`,
  );
  const xSol = res2.variables.find((v) => v.inputId === xId);
  const ySol = res2.variables.find((v) => v.inputId === yId);
  assert(
    Math.abs(xSol.value - 3) < 1e-6 && Math.abs(ySol.value - 1) < 1e-6,
    `Expected analytical root (3, 1), got (${xSol.value}, ${ySol.value})`,
  );
  assert.equal(res2.patches.length, 2);
  // Apply returned patches and confirm worksheet residuals vanish!
  for (const patch of res2.patches) {
    assert.equal(s2.write(patch.regionId, patch.nextText).ok, true);
  }
  const pAfter2 = project(s2.state);
  assert(
    Math.abs(
      pAfter2.solved.values.get("x").value -
        pAfter2.solved.values.get("x_calc").value,
    ) < 1e-4,
  );
  assert(
    Math.abs(
      pAfter2.solved.values.get("y").value -
        pAfter2.solved.values.get("y_calc").value,
    ) < 1e-4,
  );

  // 2B. 3-variable strongly coupled nonlinear system (fixed-point diverges since |df1/dx| = 3 > 1!):
  // x^2 + y = 5, y^2 + z = 2, z^2 + x = 3 -> exact analytical root (2, 1, 1)!
  const s3 = new RegionSession();
  const aId = addEq(s3, "a = 2.4", 40, 40);
  const bId = addEq(s3, "b = 0.7", 40, 80);
  const cId = addEq(s3, "c = 1.4", 40, 120);
  const aCalc = addEq(s3, "a_calc = 5 - a^2 + a - b", 300, 40);
  const bCalc = addEq(s3, "b_calc = 2 - b^2 + b - c", 300, 80);
  const cCalc = addEq(s3, "c_calc = 3 - c^2 + c - a", 300, 120);

  const res3 = solveCoupledClosures(
    s3.state,
    [
      { inputId: aId, targetId: aCalc },
      { inputId: bId, targetId: bCalc },
      { inputId: cId, targetId: cCalc },
    ],
    { tolerance: 1e-8 },
  );
  assert.equal(
    res3.converged,
    true,
    "3-var strongly coupled system must converge",
  );
  assert(
    res3.residualNorm < 1e-7,
    `Expected tiny residualNorm < 1e-7, got ${res3.residualNorm}`,
  );
  const [va, vb, vc] = res3.variables;
  assert(
    Math.abs(va.value - 2) < 1e-6 &&
      Math.abs(vb.value - 1) < 1e-6 &&
      Math.abs(vc.value - 1) < 1e-6,
    `Expected analytical root (2, 1, 1), got (${va.value}, ${vb.value}, ${vc.value})`,
  );

  // 2C. Persistent multi-loop convergeSizingClosures upgrades automatically to simultaneous Newton!
  const pageWithClosures = {
    ...s3.state,
    closures: [
      { id: "loop-a", inputId: aId, targetId: aCalc, tolerance: 1e-6 },
      { id: "loop-b", inputId: bId, targetId: bCalc, tolerance: 1e-6 },
      { id: "loop-c", inputId: cId, targetId: cCalc, tolerance: 1e-6 },
    ],
  };
  validateSizingClosures(pageWithClosures, pageWithClosures.closures);
  const proj3 = project(pageWithClosures);
  const compiled3 = compileSizingClosures(pageWithClosures, proj3);
  assert.equal(compiled3.length, 3);
  const solver3 = worksheetProjection.studySolver(pageWithClosures, [
    aId,
    bId,
    cId,
    aCalc,
    bCalc,
    cCalc,
  ]);
  const params3 = {};
  const conv3 = convergeSizingClosures(compiled3, params3, solver3);
  assert.equal(
    conv3.converged,
    true,
    "convergeSizingClosures must converge on 3-var system where damped fixed-point stalls/diverges",
  );
  assert(
    Math.abs(params3.a.value - 2) < 1e-5 &&
      Math.abs(params3.b.value - 1) < 1e-5 &&
      Math.abs(params3.c.value - 1) < 1e-5 &&
      Math.abs(conv3.result.values.get("a_calc").value - 2) < 1e-5 &&
      Math.abs(conv3.result.values.get("b_calc").value - 1) < 1e-5 &&
      Math.abs(conv3.result.values.get("c_calc").value - 1) < 1e-5,
    `Expected converged (2, 1, 1), got (${params3.a.value}, ${params3.b.value}, ${params3.c.value})`,
  );

  // 2D. Ceiling raised from 16 -> 32 loops
  const s32 = new RegionSession();
  const loops32 = [];
  for (let i = 0; i < 32; i++) {
    const inp = addEq(s32, `u${i} = 1`, 40, 20 + i * 20);
    const out = addEq(s32, `v${i} = 0.5 * u${i} + 1`, 260, 20 + i * 20);
    loops32.push({ id: `l-${i}`, inputId: inp, targetId: out });
  }
  validateSizingClosures(s32.state, loops32);
  const extraIn = addEq(s32, "u32 = 1", 40, 700);
  const extraOut = addEq(s32, "v32 = u32", 260, 700);
  assert.throws(() =>
    validateSizingClosures(s32.state, [
      ...loops32,
      { id: "l-32", inputId: extraIn, targetId: extraOut },
    ]),
  );
}

// ============================================================================
// 3. CONSTRAINED NONLINEAR OBJECTIVE OPTIMIZATION IN jointSolver.ts
// ============================================================================
{
  // Multi-domain problem:
  // Minimize mass = 0.05 * w_mm + 0.04 * h_mm (kg)
  // Subject to:
  //   1. Worksheet area gate: area_mm2 = w_mm * h_mm >= 3600
  //   2. 2D Blueprint clearance: rect(x=-30, width=w_mm) vs fan(x=40, r=15), minGap=5 -> w_mm <= 100?
  //      Make fan at x=20, r=15, minGap=5 -> right edge of rect at -30 + w/2 <= 20 - 15 - 5 = 0 -> w_mm <= 60?
  //      Wait: to make 2D gate actively bind at w=50: rect at x=-25, fan at x=20, r=15, minGap=5 ->
  //      right edge = -25 + w/2 <= 20 - 15 - 5 = 0 -> w <= 50!
  //      Analytical optimum with w <= 50 & w*h >= 3600:
  //        Unconstrained AM-GM wants w=53.666, h=67.082 (mass=5.3666).
  //        With 2D binding w <= 50: w* = 50, h* = 72, mass* = 0.05*50 + 0.04*72 = 5.38 kg!
  //   3. State-Space ODE thermal gate: peak temp <= 90 C where heat rate = 180 / h_mm
  //      At h = 72: rate = 2.5, decay = 0.05, eq = 25 -> steady temp = 25 + 2.5/0.05 = 75 C <= 90 C (passes!).
  //      At h < 55.4: peak temp > 90 C (fails!).
  const session = new RegionSession();
  const wId = addEq(session, "w_mm = 45", 40, 40);
  const hId = addEq(session, "h_mm = 110", 40, 80);
  addEq(session, "area_mm2 = w_mm * h_mm", 280, 40);
  addEq(session, "heat_rate = 180 / h_mm", 280, 80);
  const massId = addEq(session, "mass = 0.05 * w_mm + 0.04 * h_mm", 280, 120);
  addEq(session, "area_mm2 >= 3600", 280, 160);
  const heatRateId = session.state.regions.find((r) =>
    r.text.startsWith("heat_rate ="),
  ).id;

  session.createLiveView(
    {
      title: "2D Layout",
      width: 480,
      height: 320,
      columns: 1,
      panels: [
        {
          id: "bp1",
          kind: "blueprint",
          blueprint: {
            preset: "parametric",
            unitLabel: "mm",
            unitScale: 1,
            shapes: [
              {
                id: "sink",
                label: "Sink",
                kind: "rect",
                x: -25,
                y: 0,
                widthId: wId,
                height: 40,
              },
              {
                id: "fan",
                label: "Fan",
                kind: "circle",
                x: 20,
                y: 0,
                radius: 15,
              },
            ],
            clearances: [
              {
                id: "clr-sf",
                label: "Sink-Fan Gap",
                aId: "sink",
                bId: "fan",
                minGap: 5,
              },
            ],
          },
        },
        {
          id: "ode1",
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
                initial: 25,
                max: 90,
              },
            ],
            phases: [
              {
                id: "ph1",
                name: "Load",
                durationS: 60,
                rates: {
                  temp: { rateId: heatRateId, decay: 0.05, eq: 25 },
                },
              },
            ],
          },
        },
      ],
    },
    { x: 600, y: 40 },
  );

  // 3A. Start from ALREADY-FEASIBLE over-designed point (w=45, h=110 -> area=4950, gap=7.5>=5, mass=6.65)
  const optFeas = solveJointSystem(session.state, {
    inputIds: [wId, hId],
    objectiveId: massId,
    objectiveMode: "min",
    includeGeometry: true,
    includeTransient: true,
    boundsScale: 3,
    maxIterations: 60,
  });
  assert.equal(
    optFeas.solved,
    true,
    "Constrained optimization must stay feasible",
  );
  assert.equal(optFeas.status, "solved");
  assert.equal(optFeas.afterPassCount, optFeas.totalGates);
  assert(
    optFeas.counts.worksheet >= 1 &&
      optFeas.counts.geometry >= 1 &&
      optFeas.counts.transient >= 1,
    "Must simultaneously enforce worksheet + 2D + ODE gates",
  );
  assert(
    Math.abs(optFeas.objectiveBefore - 6.65) < 1e-6,
    `Expected objectiveBefore=6.65, got ${optFeas.objectiveBefore}`,
  );
  assert(
    optFeas.objectiveAfter < 5.55 && optFeas.objectiveAfter >= 5.37,
    `Expected constrained optimum near 5.38 kg, got ${optFeas.objectiveAfter}`,
  );
  assert(optFeas.objectiveDeltaPct < -15);

  // 3B. Start from INFEASIBLE point (w=65 violates 2D gap, h=40 violates area & ODE thermal)
  assert.equal(session.write(wId, "w_mm = 65").ok, true);
  assert.equal(session.write(hId, "h_mm = 40").ok, true);
  const optInfeas = solveJointSystem(session.state, {
    inputIds: [wId, hId],
    objectiveId: massId,
    objectiveMode: "min",
    includeGeometry: true,
    includeTransient: true,
    boundsScale: 3.5,
    maxIterations: 70,
  });
  assert.equal(
    optInfeas.solved,
    true,
    "Constrained optimizer starting infeasible must reach feasibility and optimize",
  );
  assert.equal(optInfeas.afterPassCount, optInfeas.totalGates);
  assert(
    optInfeas.objectiveAfter < 5.65,
    `Expected converged mass near 5.38 kg from infeasible start, got ${optInfeas.objectiveAfter}`,
  );

  // 3C. High-dimensional test (>10 vars, e.g. 16 variables) + objectiveMode="max"
  const s16 = new RegionSession();
  const varIds = [];
  const terms = [];
  for (let i = 0; i < 16; i++) {
    varIds.push(addEq(s16, `x${i} = 2`, 40, 20 + i * 20));
    terms.push(`x${i}`);
  }
  const sumId = addEq(s16, `total = ${terms.join(" + ")}`, 280, 40);
  addEq(s16, "total <= 48", 280, 80);
  const res16 = solveJointSystem(s16.state, {
    inputIds: varIds,
    objectiveId: sumId,
    objectiveMode: "max",
    boundsScale: 3,
    maxIterations: 40,
  });
  assert.equal(res16.solved, true);
  assert.equal(Object.keys(res16.inputs).length, 16);
  assert(
    res16.objectiveAfter > 44 && res16.objectiveAfter <= 48.01,
    `Expected 16-var maximization near 48, got ${res16.objectiveAfter}`,
  );

  // Validation rejections
  assert.throws(() =>
    solveJointSystem(session.state, { objectiveId: "missing-id" }),
  );
  assert.throws(() =>
    solveJointSystem(session.state, {
      objectiveId: massId,
      objectiveMode: "invalid",
    }),
  );
  assert.throws(() =>
    solveJointSystem(session.state, {
      objectiveId: massId,
      objectiveWeight: -1,
    }),
  );
}

// ============================================================================
// 4. SCALABLE MULTI-CATALOG BOM SYNTHESIZER (3 CATALOGS, 1,000 COMBOS < 200ms)
// ============================================================================
{
  const session = new RegionSession();
  const mCostId = addEq(session, "c_m = 20", 40, 40);
  const mMassId = addEq(session, "m_m = 1", 40, 80);
  const bCostId = addEq(session, "c_b = 30", 40, 120);
  const bMassId = addEq(session, "m_b = 2", 40, 160);
  const eCostId = addEq(session, "c_e = 15", 40, 200);
  const eEffId = addEq(session, "eta_e = 0.9", 40, 240);
  const totalCostId = addEq(session, "cost_tot = c_m + c_b + c_e", 280, 40);
  const totalMassId = addEq(session, "mass_tot = (m_m + m_b) / eta_e", 280, 80);
  const reqId = addEq(session, "mass_tot <= 4.2", 280, 120);

  // Build 3 deterministic catalogs of 10 parts each -> 10 * 10 * 10 = 1,000 exact combinations!
  const motors = Array.from({ length: 10 }, (_, i) => ({
    name: `M${i + 1}`,
    c: 15 + i * 6,
    m: Number((1.8 - i * 0.11).toFixed(3)),
  }));
  const batts = Array.from({ length: 10 }, (_, i) => ({
    name: `B${i + 1}`,
    c: 25 + i * 8,
    m: Number((2.9 - i * 0.16).toFixed(3)),
  }));
  const escs = Array.from({ length: 10 }, (_, i) => ({
    name: `E${i + 1}`,
    c: 10 + i * 4,
    eta: Number((0.82 + i * 0.017).toFixed(4)),
  }));

  const mCsv = session.importData(
    "Motors",
    ["Part,c_m,m_m", ...motors.map((r) => `${r.name},${r.c},${r.m}`)].join(
      "\n",
    ),
    { x: 40, y: 320 },
  );
  const bCsv = session.importData(
    "Batteries",
    ["Part,c_b,m_b", ...batts.map((r) => `${r.name},${r.c},${r.m}`)].join("\n"),
    { x: 240, y: 320 },
  );
  const eCsv = session.importData(
    "Controllers",
    ["Part,c_e,eta_e", ...escs.map((r) => `${r.name},${r.c},${r.eta}`)].join(
      "\n",
    ),
    { x: 440, y: 320 },
  );

  const synthSpec = {
    objectiveId: totalCostId,
    objectiveMode: "min",
    secondaryId: totalMassId,
    secondaryMode: "min",
    catalogs: [
      {
        datasetId: mCsv,
        labelColumn: "Part",
        columnBindings: { c_m: mCostId, m_m: mMassId },
      },
      {
        datasetId: bCsv,
        labelColumn: "Part",
        columnBindings: { c_b: bCostId, m_b: bMassId },
      },
      {
        datasetId: eCsv,
        labelColumn: "Part",
        columnBindings: { c_e: eCostId, eta_e: eEffId },
      },
    ],
    requirementIds: [reqId],
    includeLiveConstraints: false,
  };
  validateSynthesizerSpec(session.state, synthSpec);

  const t0 = performance.now();
  const synRes = evaluateCatalogSynthesizer(session.state, synthSpec);
  const elapsedMs = performance.now() - t0;

  assert.equal(synRes.compiled, true);
  assert.equal(synRes.totalCombos, 1000);
  assert.equal(synRes.truncated, false);
  assert(
    elapsedMs < 200,
    `Expected 1,000-combo BOM synthesis in < 200ms, took ${elapsedMs.toFixed(1)}ms`,
  );

  // Independent brute-force oracle across all 1,000 combos
  const oracleFeasible = [];
  for (const m of motors) {
    for (const b of batts) {
      for (const e of escs) {
        const cost = m.c + b.c + e.c;
        const mass = (m.m + b.m) / e.eta;
        if (mass <= 4.2 + 1e-9) {
          oracleFeasible.push({
            label: `${m.name} + ${b.name} + ${e.name}`,
            cost,
            mass,
          });
        }
      }
    }
  }
  oracleFeasible.sort((a, b) => a.cost - b.cost);
  const oraclePareto = oracleFeasible.filter(
    (r) =>
      !oracleFeasible.some(
        (o) =>
          o !== r &&
          o.cost <= r.cost &&
          o.mass <= r.mass &&
          (o.cost < r.cost - 1e-9 || o.mass < r.mass - 1e-9),
      ),
  );

  assert.equal(synRes.feasibleCount, oracleFeasible.length);
  assert.equal(synRes.paretoCount, oraclePareto.length);
  assert(
    Math.abs(synRes.best.objective - oracleFeasible[0].cost) < 1e-9,
    `Expected exact optimal cost ${oracleFeasible[0].cost}, got ${synRes.best.objective}`,
  );
  assert.equal(synRes.best.pareto, true);

  // Stratified sampling test when Cartesian product > maxCombos
  const stratRes = evaluateCatalogSynthesizer(session.state, {
    ...synthSpec,
    maxCombos: 125,
  });
  assert.equal(stratRes.truncated, true);
  assert.equal(stratRes.totalCombos, 125);
  // Every catalog must sample BOTH row 1 and row 10 (proving stratified coverage, not naive prefix!)
  for (let c = 0; c < 3; c++) {
    const seenRows = new Set(stratRes.rows.map((r) => r.parts[c].row));
    assert(
      seenRows.has(1) && seenRows.has(10),
      `Catalog ${c} stratified sample must include both endpoints (rows 1 and 10), saw ${[...seenRows].join(",")}`,
    );
  }

  // Validation: up to 6 catalogs allowed, 7 rejected; maxCombos > 10000 rejected
  assert.throws(() =>
    validateSynthesizerSpec(session.state, {
      ...synthSpec,
      catalogs: [
        ...synthSpec.catalogs,
        ...synthSpec.catalogs,
        synthSpec.catalogs[0],
      ],
    }),
  );
  assert.throws(() =>
    validateSynthesizerSpec(session.state, {
      ...synthSpec,
      maxCombos: 10001,
    }),
  );
}

// ============================================================================
// 5. RICHER 2D GEOMETRY: ROTATED OBB + POLYGONS (CONVEX & CONCAVE) + ENVELOPE
// ============================================================================
{
  const session = new RegionSession();
  const angleId = addEq(session, "theta_deg = 45", 40, 40);

  // 5A. Rotated OBB (20x20 at 45 deg -> corner at x = 10*sqrt(2) = 14.1421356)
  // vs Axis-aligned rect (20x20 at x=30 -> left edge at x=20)
  // Exact analytical gap = 20 - 10*sqrt(2) = 5.8578644
  const obbSpec = {
    preset: "parametric",
    unitLabel: "mm",
    unitScale: 1,
    envelope: { width: 40, height: 40, label: "Box" },
    shapes: [
      {
        id: "diamond",
        label: "Diamond OBB",
        kind: "rect",
        x: 0,
        y: 0,
        width: 20,
        height: 20,
        rotationDegId: angleId,
      },
      {
        id: "block",
        label: "Block",
        kind: "rect",
        x: 30,
        y: 0,
        width: 20,
        height: 20,
      },
      {
        id: "circ",
        label: "Sensor",
        kind: "circle",
        x: 12,
        y: 12,
        radius: 5,
      },
    ],
    clearances: [
      {
        id: "clr-obb-rect",
        label: "Diamond-Block",
        aId: "diamond",
        bId: "block",
        minGap: 2,
      },
      {
        id: "clr-obb-circ",
        label: "Diamond-Sensor",
        aId: "diamond",
        bId: "circ",
        minGap: 1,
      },
      {
        id: "clr-obb-env",
        label: "Diamond-Envelope",
        aId: "diamond",
        bId: "envelope",
        minGap: 5,
      },
    ],
  };
  validateBlueprintSpec(session.state, obbSpec);
  const obbEval = evaluateBlueprint(session.state, obbSpec);
  assert.equal(obbEval.pass, true);
  const cRect = obbEval.parametric.clearances.find(
    (c) => c.id === "clr-obb-rect",
  );
  const expectedGapRect = 20 - 10 * Math.SQRT2;
  assert(
    Math.abs(cRect.gap - expectedGapRect) < 1e-6,
    `OBB-Rect gap mismatch: got ${cRect.gap}, exact ${expectedGapRect}`,
  );
  assert(
    Math.abs(Math.hypot(cRect.bx - cRect.ax, cRect.by - cRect.ay) - cRect.gap) <
      1e-6,
    "OBB-Rect witness distance must equal gap",
  );

  // Exact OBB-Circle gap: center (12,12) to edge x+y = 10*sqrt(2) is 12*sqrt(2) - 10, minus r=5 -> 12*sqrt(2) - 15
  const cCirc = obbEval.parametric.clearances.find(
    (c) => c.id === "clr-obb-circ",
  );
  const expectedGapCirc = 12 * Math.SQRT2 - 15;
  assert(
    Math.abs(cCirc.gap - expectedGapCirc) < 1e-6,
    `OBB-Circle gap mismatch: got ${cCirc.gap}, exact ${expectedGapCirc}`,
  );

  // Exact rotated OBB-Envelope gap: 20 - 10*sqrt(2)
  const cEnv = obbEval.parametric.clearances.find(
    (c) => c.id === "clr-obb-env",
  );
  assert(
    Math.abs(cEnv.gap - expectedGapRect) < 1e-6,
    `OBB-Envelope gap mismatch: got ${cEnv.gap}, exact ${expectedGapRect}`,
  );

  // Live rotation override: rotate diamond back to 0 deg -> gap jumps to 20 - 10 = 10!
  const obbRot0 = evaluateBlueprint(session.state, obbSpec, { [angleId]: 0 });
  const cRect0 = obbRot0.parametric.clearances.find(
    (c) => c.id === "clr-obb-rect",
  );
  assert(
    Math.abs(cRect0.gap - 10) < 1e-6,
    `At 0 deg rotation expected gap=10, got ${cRect0.gap}`,
  );

  // 5B. Overlapping OBB-Rect exact SAT negative penetration depth:
  // Move block to x = 22 (left edge at x = 12), diamond tip at 10*sqrt(2) = 14.1421356
  // Exact penetration along x-axis = -(10*sqrt(2) - 12) = -2.1421356!
  const overlapSpec = {
    ...obbSpec,
    shapes: [
      obbSpec.shapes[0],
      { ...obbSpec.shapes[1], x: 22 },
      // Oversized 30x30 diamond at 45 deg protrudes outside 40x40 envelope by 15*sqrt(2) - 20 = 1.2132034
      {
        id: "big-diamond",
        label: "Big Diamond",
        kind: "rect",
        x: 0,
        y: 0,
        width: 30,
        height: 30,
        rotationDeg: 45,
      },
    ],
    clearances: [
      {
        id: "clr-ov",
        label: "Overlap",
        aId: "diamond",
        bId: "block",
        minGap: 0,
      },
      {
        id: "clr-big-env",
        label: "Big in Box",
        aId: "big-diamond",
        bId: "envelope",
        minGap: 0,
      },
    ],
  };
  const ovEval = evaluateBlueprint(session.state, overlapSpec);
  assert.equal(ovEval.pass, false);
  const cOv = ovEval.parametric.clearances.find((c) => c.id === "clr-ov");
  const expectedPen = -(10 * Math.SQRT2 - 12);
  assert(
    Math.abs(cOv.gap - expectedPen) < 1e-6,
    `Exact OBB-Rect SAT penetration mismatch: got ${cOv.gap}, exact ${expectedPen}`,
  );
  const cBigEnv = ovEval.parametric.clearances.find(
    (c) => c.id === "clr-big-env",
  );
  const expectedEnvPen = 20 - 15 * Math.SQRT2;
  assert(
    Math.abs(cBigEnv.gap - expectedEnvPen) < 1e-6,
    `Exact rotated envelope protrusion mismatch: got ${cBigEnv.gap}, exact ${expectedEnvPen}`,
  );

  // 5C. Concave L-shaped polygon + circle nestled INSIDE the concave notch (no false collision!)
  // plus overlapping circle & overlapping polygon!
  const concaveSpec = {
    preset: "parametric",
    unitLabel: "mm",
    unitScale: 1,
    shapes: [
      {
        id: "l-bracket",
        label: "L-Bracket",
        kind: "polygon",
        x: 0,
        y: 0,
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 10 },
          { x: 10, y: 10 },
          { x: 10, y: 40 },
          { x: 0, y: 40 },
        ],
      },
      {
        id: "notch-circ",
        label: "Notch Cable",
        kind: "circle",
        x: 25,
        y: 25,
        radius: 5,
      },
      {
        id: "clash-circ",
        label: "Clashing Bolt",
        kind: "circle",
        x: 13,
        y: 25,
        radius: 5,
      },
      {
        id: "notch-box",
        label: "Notch Module",
        kind: "rect",
        x: 25,
        y: 25,
        width: 10,
        height: 10,
      },
    ],
    clearances: [
      {
        id: "clr-notch-circ",
        label: "L vs Notch Cable",
        aId: "l-bracket",
        bId: "notch-circ",
        minGap: 5,
      },
      {
        id: "clr-clash-circ",
        label: "L vs Clashing Bolt",
        aId: "l-bracket",
        bId: "clash-circ",
        minGap: 0,
      },
      {
        id: "clr-notch-box",
        label: "L vs Notch Module",
        aId: "l-bracket",
        bId: "notch-box",
        minGap: 5,
      },
    ],
  };
  validateBlueprintSpec(session.state, concaveSpec);
  const ccEval = evaluateBlueprint(session.state, concaveSpec);
  const cNotchCirc = ccEval.parametric.clearances.find(
    (c) => c.id === "clr-notch-circ",
  );
  const cClashCirc = ccEval.parametric.clearances.find(
    (c) => c.id === "clr-clash-circ",
  );
  const cNotchBox = ccEval.parametric.clearances.find(
    (c) => c.id === "clr-notch-box",
  );
  assert(
    Math.abs(cNotchCirc.gap - 10) < 1e-6 && cNotchCirc.pass,
    `Circle in concave notch expected gap=10, got ${cNotchCirc.gap}`,
  );
  assert(
    Math.abs(cClashCirc.gap - -2) < 1e-6 && !cClashCirc.pass,
    `Clashing circle expected penetration=-2, got ${cClashCirc.gap}`,
  );
  assert(
    Math.abs(cNotchBox.gap - 10) < 1e-6 && cNotchBox.pass,
    `Box in concave notch expected gap=10, got ${cNotchBox.gap}`,
  );

  // 5D. Overlapping concave L-bracket vs overlapping rect (negative penetration!)
  const concaveOverlapEval = evaluateBlueprint(session.state, {
    preset: "parametric",
    unitLabel: "mm",
    unitScale: 1,
    shapes: [
      concaveSpec.shapes[0],
      {
        id: "intruder",
        label: "Intruder",
        kind: "rect",
        x: 13,
        y: 25,
        width: 10,
        height: 10,
      },
    ],
    clearances: [
      {
        id: "clr-l-intruder",
        label: "L vs Intruder",
        aId: "l-bracket",
        bId: "intruder",
        minGap: 0,
      },
    ],
  });
  const cIntruder = concaveOverlapEval.parametric.clearances[0];
  assert(
    cIntruder.gap < 0 && Math.abs(cIntruder.gap - -2) < 1e-6 && !cIntruder.pass,
    `Overlapping rect into concave L-bracket leg expected penetration=-2, got ${cIntruder.gap}`,
  );

  // Validation rejections
  assert.throws(() =>
    validateBlueprintSpec(session.state, {
      preset: "parametric",
      shapes: [
        {
          id: "bad-poly",
          label: "Line",
          kind: "polygon",
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
          ],
        },
      ],
    }),
  );
  assert.throws(() =>
    validateBlueprintSpec(session.state, {
      preset: "parametric",
      shapes: [
        {
          id: "bad-rot",
          label: "NaN Rot",
          kind: "rect",
          width: 10,
          height: 10,
          rotationDeg: Number.NaN,
        },
      ],
    }),
  );
}

console.log(
  "Coupled physics & solver checks passed (RK4 coupled nonlinear ODEs + harmonic oscillator + 2-node thermal + clamps, simultaneous multi-variable Newton-Raphson closures + auto-upgrade, constrained nonlinear ALM+BFGS/LM joint optimization across math+2D+ODE, 3-catalog 1,000-combo BOM synthesizer + stratified sampling, and exact 2D rotated OBB + concave polygon clearance & SAT penetration).",
);
