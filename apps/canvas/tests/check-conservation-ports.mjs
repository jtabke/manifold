import assert from "node:assert/strict";
import {
  PHYSICAL_DOMAINS,
  compileAndSolveConservationNetwork,
  derivePhysicalBody,
  materializeConservationNetwork,
  validateConservationNetwork,
} from "../src/regions/conservationPorts.ts";
import { RegionSession, project } from "../src/regions/document.ts";

function assertClose(actual, expected, tol = 1e-10, label = "value") {
  assert.ok(
    Number.isFinite(actual),
    `${label} should be finite (got ${actual})`,
  );
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

// Verify PHYSICAL_DOMAINS registry completeness
assert.deepEqual(Object.keys(PHYSICAL_DOMAINS).sort(), [
  "electrical",
  "fluid",
  "mechanical",
  "rotational",
  "thermal",
]);
assert.equal(PHYSICAL_DOMAINS.thermal.effort, "T");
assert.equal(PHYSICAL_DOMAINS.thermal.effortUnit, "K");
assert.equal(PHYSICAL_DOMAINS.thermal.flow, "Q_dot");
assert.equal(PHYSICAL_DOMAINS.thermal.flowUnit, "W");
assert.equal(PHYSICAL_DOMAINS.electrical.effort, "V");
assert.equal(PHYSICAL_DOMAINS.electrical.flow, "I");
assert.equal(PHYSICAL_DOMAINS.mechanical.effort, "v");
assert.equal(PHYSICAL_DOMAINS.mechanical.flow, "F");
assert.equal(PHYSICAL_DOMAINS.rotational.effort, "omega");
assert.equal(PHYSICAL_DOMAINS.rotational.flow, "tau");
assert.equal(PHYSICAL_DOMAINS.fluid.effort, "P");
assert.equal(PHYSICAL_DOMAINS.fluid.flow, "m_dot");

// ---------------------------------------------------------------------------
// Test 1: Electrical resistor network (48V source + 2-stage voltage divider + load)
// ---------------------------------------------------------------------------
const electricalSpec = {
  id: "elec_divider",
  name: "48V Two-Stage Voltage Divider",
  components: [
    {
      id: "gnd",
      kind: "ground",
      referenceValue: 0,
      ports: [{ id: "ref", domain: "electrical" }],
    },
    {
      id: "vsrc",
      kind: "effort-source",
      value: 48,
      ports: [
        { id: "pos", domain: "electrical" },
        { id: "neg", domain: "electrical" },
      ],
    },
    {
      id: "r1",
      kind: "resistor",
      resistance: 10,
      ports: [
        { id: "a", domain: "electrical" },
        { id: "b", domain: "electrical" },
      ],
    },
    {
      id: "r2",
      kind: "resistor",
      resistance: 20,
      ports: [
        { id: "a", domain: "electrical" },
        { id: "b", domain: "electrical" },
      ],
    },
    {
      id: "r3",
      kind: "resistor",
      resistance: 15,
      ports: [
        { id: "a", domain: "electrical" },
        { id: "b", domain: "electrical" },
      ],
    },
    {
      id: "rload",
      kind: "resistor",
      resistance: 30,
      ports: [
        { id: "a", domain: "electrical" },
        { id: "b", domain: "electrical" },
      ],
    },
  ],
  connections: [
    { from: "vsrc.neg", to: "gnd.ref" },
    { from: "vsrc.pos", to: "r1.a" },
    { from: "r1.b", to: "r2.a" },
    { from: "r1.b", to: "r3.a" },
    { from: "r2.b", to: "gnd.ref" },
    { from: "r3.b", to: "rload.a" },
    { from: "rload.b", to: "gnd.ref" },
  ],
};

const elecSol = compileAndSolveConservationNetwork(electricalSpec);

// Exact closed-form analytical solution:
// R_stage2 = 15 + 30 = 45 ohm; R_mid = (20 * 45) / (20 + 45) = 180 / 13 ohm
// R_total = 10 + 180 / 13 = 310 / 13 ohm
// I_total = 48 / (310 / 13) = 312 / 155 A
// V_mid = 48 * (180 / 310) = 864 / 31 V
// V_load = V_mid * (30 / 45) = 576 / 31 V
const expectedITotal = 312 / 155;
const expectedVMid = 864 / 31;
const expectedVLoad = 576 / 31;
const expectedIR2 = expectedVMid / 20;
const expectedIR3 = expectedVMid / 45;
const expectedPSource = 48 * expectedITotal;

assertClose(elecSol.ports["vsrc.pos"].effort, 48, 1e-12, "V_src");
assertClose(elecSol.ports["gnd.ref"].effort, 0, 1e-12, "V_gnd");
assertClose(elecSol.ports["r1.b"].effort, expectedVMid, 1e-12, "V_mid");
assertClose(elecSol.ports["rload.a"].effort, expectedVLoad, 1e-12, "V_load");

// KVL around each loop
assertClose(
  elecSol.ports["vsrc.pos"].effort -
    elecSol.ports["r1.b"].effort -
    10 * elecSol.ports["r1.a"].flow,
  0,
  1e-12,
  "KVL R1",
);
assertClose(
  elecSol.ports["r1.b"].effort -
    elecSol.ports["r3.b"].effort -
    15 * elecSol.ports["r3.a"].flow,
  0,
  1e-12,
  "KVL R3",
);

// Branch currents & KCL
assertClose(elecSol.ports["r1.a"].flow, expectedITotal, 1e-12, "I_r1");
assertClose(elecSol.ports["r2.a"].flow, expectedIR2, 1e-12, "I_r2");
assertClose(elecSol.ports["r3.a"].flow, expectedIR3, 1e-12, "I_r3");
assertClose(elecSol.ports["rload.a"].flow, expectedIR3, 1e-12, "I_rload");
assertClose(
  elecSol.ports["r1.b"].flow +
    elecSol.ports["r2.a"].flow +
    elecSol.ports["r3.a"].flow,
  0,
  1e-12,
  "KCL mid junction",
);

// Conservation residuals & exact power balance
assert.ok(
  elecSol.maxFlowResidual < 1e-12,
  `maxFlowResidual too large: ${elecSol.maxFlowResidual}`,
);
assert.ok(
  elecSol.effortLawMaxResidual < 1e-12,
  `effortLawMaxResidual too large: ${elecSol.effortLawMaxResidual}`,
);
const sumResistorPower =
  elecSol.components.r1.powerDissipatedW +
  elecSol.components.r2.powerDissipatedW +
  elecSol.components.r3.powerDissipatedW +
  elecSol.components.rload.powerDissipatedW;
assertClose(
  elecSol.components.vsrc.powerSuppliedW,
  expectedPSource,
  1e-12,
  "P_source",
);
assertClose(sumResistorPower, expectedPSource, 1e-12, "sum P_resistors");
assert.ok(
  elecSol.powerBalanceResidualW < 1e-12,
  `powerBalanceResidualW too large: ${elecSol.powerBalanceResidualW}`,
);

// ---------------------------------------------------------------------------
// Test 2: Coupled Multi-Domain Electromechanical Motor
// 24V electrical source + 0.5 ohm winding -> transformer K_t = 0.2 Nm/A ->
// rotational viscous load (B = 0.05 Nm/(rad/s), i.e., R_rot = omega / tau = 20)
// ---------------------------------------------------------------------------
const motorSpec = {
  id: "dc_motor",
  name: "24V DC Motor Drive",
  components: [
    {
      id: "egnd",
      kind: "ground",
      referenceValue: 0,
      ports: [{ id: "ref", domain: "electrical" }],
    },
    {
      id: "rgnd",
      kind: "ground",
      referenceValue: 0,
      ports: [{ id: "ref", domain: "rotational" }],
    },
    {
      id: "vbus",
      kind: "effort-source",
      value: 24,
      ports: [
        { id: "pos", domain: "electrical" },
        { id: "neg", domain: "electrical" },
      ],
    },
    {
      id: "rwinding",
      kind: "resistor",
      resistance: 0.5,
      ports: [
        { id: "a", domain: "electrical" },
        { id: "b", domain: "electrical" },
      ],
    },
    {
      // Primary: rotational (e1 = omega, f1 = tau)
      // Secondary: electrical (e2 = V = K_t * omega, f1 = tau = K_t * I)
      id: "em_transducer",
      kind: "transformer",
      ratio: 0.2,
      ports: [
        { id: "shaft_p", domain: "rotational" },
        { id: "shaft_n", domain: "rotational" },
        { id: "arm_p", domain: "electrical" },
        { id: "arm_n", domain: "electrical" },
      ],
    },
    {
      // Viscous load: tau = B * omega with B = 0.05 Nm/(rad/s) => omega = (1/B) * tau = 20 * tau
      id: "viscous_load",
      kind: "resistor",
      resistance: 20,
      ports: [
        { id: "a", domain: "rotational" },
        { id: "b", domain: "rotational" },
      ],
    },
  ],
  connections: [
    { from: "vbus.neg", to: "egnd.ref" },
    { from: "vbus.pos", to: "rwinding.a" },
    { from: "rwinding.b", to: "em_transducer.arm_p" },
    { from: "em_transducer.arm_n", to: "egnd.ref" },
    { from: "em_transducer.shaft_p", to: "viscous_load.a" },
    { from: "em_transducer.shaft_n", to: "rgnd.ref" },
    { from: "viscous_load.b", to: "rgnd.ref" },
  ],
};

const motorSol = compileAndSolveConservationNetwork(motorSpec);

// Analytical DC motor solution:
// V_bus = I * R_w + K_t * omega; tau = K_t * I; omega = R_rot * tau = (K_t / B) * I
// => I = V_bus / (R_w + K_t^2 / B) = 24 / (0.5 + 0.04 / 0.05) = 24 / 1.3 A
const kt = 0.2;
const rWinding = 0.5;
const rRot = 20;
const expectedMotorI = 24 / (rWinding + kt * kt * rRot);
const expectedMotorTau = kt * expectedMotorI;
const expectedMotorOmega = rRot * expectedMotorTau;
const expectedBackEmf = kt * expectedMotorOmega;
const expectedMotorPIn = 24 * expectedMotorI;
const expectedMotorPWinding = expectedMotorI * expectedMotorI * rWinding;
const expectedMotorPMech = expectedMotorOmega * expectedMotorTau;

assertClose(
  motorSol.ports["rwinding.a"].flow,
  expectedMotorI,
  1e-12,
  "armature current I",
);
assertClose(
  motorSol.ports["em_transducer.arm_p"].effort,
  expectedBackEmf,
  1e-12,
  "back EMF V",
);
assertClose(
  motorSol.ports["viscous_load.a"].flow,
  expectedMotorTau,
  1e-12,
  "shaft torque tau",
);
assertClose(
  motorSol.ports["viscous_load.a"].effort,
  expectedMotorOmega,
  1e-12,
  "shaft speed omega",
);
assertClose(
  motorSol.components.vbus.powerSuppliedW,
  expectedMotorPIn,
  1e-12,
  "electrical input power",
);
assertClose(
  motorSol.components.rwinding.powerDissipatedW,
  expectedMotorPWinding,
  1e-12,
  "winding copper loss",
);
assertClose(
  motorSol.components.viscous_load.powerDissipatedW,
  expectedMotorPMech,
  1e-12,
  "mechanical shaft power",
);
assertClose(
  motorSol.components.em_transducer.powerW,
  0,
  1e-12,
  "ideal transducer net power loss = 0",
);
assertClose(
  motorSol.components.em_transducer.powerTransferredW,
  expectedMotorPMech,
  1e-12,
  "transducer transferred power",
);
assertClose(
  expectedMotorPWinding + expectedMotorPMech,
  expectedMotorPIn,
  1e-12,
  "electromechanical energy conservation",
);
assert.ok(
  motorSol.maxFlowResidual < 1e-12,
  `motor maxFlowResidual too large: ${motorSol.maxFlowResidual}`,
);
assert.ok(
  motorSol.powerBalanceResidualW < 1e-12,
  `motor powerBalanceResidualW too large: ${motorSol.powerBalanceResidualW}`,
);

// ---------------------------------------------------------------------------
// Test 3: Strict physical domain mismatch rejection
// ---------------------------------------------------------------------------
const mismatchedSpec = {
  id: "bad_domain_net",
  name: "Illegal Electrical-to-Thermal Wiring",
  components: [
    {
      id: "v1",
      kind: "effort-source",
      value: 12,
      ports: [{ id: "out", domain: "electrical" }],
    },
    {
      id: "rth",
      kind: "resistor",
      resistance: 5,
      ports: [
        { id: "a", domain: "thermal" },
        { id: "b", domain: "thermal" },
      ],
    },
    {
      id: "amb",
      kind: "ground",
      referenceValue: 298.15,
      ports: [{ id: "ref", domain: "thermal" }],
    },
  ],
  connections: [
    { from: "v1.out", to: "rth.a" },
    { from: "rth.b", to: "amb.ref" },
  ],
};

assert.throws(
  () => validateConservationNetwork(mismatchedSpec),
  /domain mismatch.*electrical.*thermal/i,
  "Connecting electrical port directly to thermal port must throw a descriptive domain mismatch error",
);
assert.throws(
  () => compileAndSolveConservationNetwork(mismatchedSpec),
  /domain mismatch.*electrical.*thermal/i,
);

// Also check invalid resistor & singular floating network rejection
assert.throws(
  () =>
    validateConservationNetwork({
      ...electricalSpec,
      components: electricalSpec.components.map((c) =>
        c.id === "r1" ? { ...c, resistance: -5 } : c,
      ),
    }),
  /strictly positive/i,
);

assert.throws(
  () =>
    compileAndSolveConservationNetwork({
      id: "ungrounded",
      name: "Floating Island",
      components: [
        {
          id: "r1",
          kind: "resistor",
          resistance: 10,
          ports: [
            { id: "a", domain: "electrical" },
            { id: "b", domain: "electrical" },
          ],
        },
      ],
      connections: [],
    }),
  /singular/i,
);

// ---------------------------------------------------------------------------
// Test 4: Spatial proximity auto-coupling (Hot MOSFET A near Capacitor B)
// ---------------------------------------------------------------------------
function makeThermalBoardSpec(gapM, enableCoupling = true) {
  const mosfetWidth = 0.015;
  const mosfetHeight = 0.015;
  const mosfetDepth = 0.005;
  return {
    id: "power_stage_thermal",
    name: "MOSFET and Capacitor Thermal Crosstalk",
    components: [
      {
        id: "ambient",
        kind: "ground",
        referenceValue: 298.15,
        ports: [{ id: "ref", domain: "thermal" }],
      },
      {
        id: "mosfet",
        kind: "flow-source",
        value: 15, // 15 W heat dissipation
        ports: [{ id: "case", domain: "thermal" }],
        body: {
          x: 0,
          y: 0,
          z: 0,
          width: mosfetWidth,
          height: mosfetHeight,
          depth: mosfetDepth,
          densityKgM3: 2330,
          specificHeatJKgK: 700,
          thermalConductivityWMK: 148,
        },
      },
      {
        id: "r_mosfet_amb",
        kind: "resistor",
        resistance: 4, // 4 K/W to ambient
        ports: [
          { id: "a", domain: "thermal" },
          { id: "b", domain: "thermal" },
        ],
      },
      {
        id: "capacitor",
        kind: "resistor",
        resistance: 25, // 25 K/W from capacitor case to ambient
        ports: [
          { id: "case", domain: "thermal" },
          { id: "amb", domain: "thermal" },
        ],
        body: {
          x: mosfetWidth + gapM,
          y: 0,
          z: 0,
          width: 0.015,
          height: 0.015,
          depth: 0.01,
          densityKgM3: 2700,
          specificHeatJKgK: 900,
        },
      },
    ],
    connections: [
      { from: "mosfet.case", to: "r_mosfet_amb.a" },
      { from: "r_mosfet_amb.b", to: "ambient.ref" },
      { from: "capacitor.amb", to: "ambient.ref" },
    ],
    autoSpatialCoupling: {
      enabled: enableCoupling,
      maxCouplingDistanceM: 0.02,
      airConductivityWMK: 0.026,
      minClearanceM: 0.002,
    },
  };
}

// Verify derived physical body mass, inertia, and thermal capacitance
const mosfetBody = derivePhysicalBody(
  makeThermalBoardSpec(0.005).components[1].body,
);
const expectedMosfetVol = 0.015 * 0.015 * 0.005;
const expectedMosfetMass = expectedMosfetVol * 2330;
const expectedMosfetCap = expectedMosfetMass * 700;
const expectedMosfetIzz =
  (expectedMosfetMass * (0.015 * 0.015 + 0.015 * 0.015)) / 12;
assertClose(mosfetBody.volumeM3, expectedMosfetVol, 1e-15, "MOSFET volume");
assertClose(mosfetBody.massKg, expectedMosfetMass, 1e-12, "MOSFET mass");
assertClose(
  mosfetBody.thermalCapJK,
  expectedMosfetCap,
  1e-12,
  "MOSFET thermal cap",
);
assertClose(mosfetBody.Izz, expectedMosfetIzz, 1e-15, "MOSFET Izz");

// Compare uncoupled vs 5mm gap (passes clearance) vs 1mm gap (fails clearance & heats cap more!)
const thermalUncoupled = compileAndSolveConservationNetwork(
  makeThermalBoardSpec(0.005, false),
);
const thermalGap5mm = compileAndSolveConservationNetwork(
  makeThermalBoardSpec(0.005, true),
);
const thermalGap1mm = compileAndSolveConservationNetwork(
  makeThermalBoardSpec(0.001, true),
);

// Uncoupled: capacitor sits at exact ambient 298.15 K, MOSFET at 298.15 + 15*4 = 358.15 K
assertClose(
  thermalUncoupled.ports["capacitor.case"].effort,
  298.15,
  1e-12,
  "uncoupled cap temp",
);
assertClose(
  thermalUncoupled.ports["mosfet.case"].effort,
  358.15,
  1e-12,
  "uncoupled MOSFET temp",
);

// 5 mm gap: passes 2 mm clearance, auto-coupled with exact R_prox = d / (k_air * A_face)
assert.equal(thermalGap5mm.spatialClearances.length, 1);
assert.equal(thermalGap5mm.spatialClearances[0].pass, true);
assertClose(thermalGap5mm.spatialClearances[0].gapM, 0.005, 1e-12, "gap 5mm");
const expectedFacingArea = 0.015 * 0.005; // overlapping y (15mm) * z (5mm)
const expectedRProx5mm = 0.005 / (0.026 * expectedFacingArea);
assertClose(
  thermalGap5mm.spatialCouplings[0].facingAreaM2,
  expectedFacingArea,
  1e-15,
  "facing area",
);
assertClose(
  thermalGap5mm.spatialCouplings[0].resistanceKW,
  expectedRProx5mm,
  1e-9,
  "R_prox at 5mm",
);
const tCap5mm = thermalGap5mm.ports["capacitor.case"].effort;
assert.ok(
  tCap5mm > 298.15,
  `Capacitor temp at 5mm (${tCap5mm} K) should rise above ambient 298.15 K due to thermal crosstalk`,
);

// 1 mm gap: fails 2 mm clearance gate, and capacitor gets significantly hotter!
assert.equal(thermalGap1mm.spatialClearances.length, 1);
assert.equal(thermalGap1mm.spatialClearances[0].pass, false);
assertClose(
  thermalGap1mm.spatialClearances[0].marginM,
  -0.001,
  1e-12,
  "clearance violation margin",
);
const tCap1mm = thermalGap1mm.ports["capacitor.case"].effort;
assert.ok(
  tCap1mm > tCap5mm,
  `Capacitor temp at 1mm (${tCap1mm} K) must exceed temp at 5mm (${tCap5mm} K)`,
);
assert.ok(
  thermalGap5mm.maxFlowResidual < 1e-12 &&
    thermalGap1mm.maxFlowResidual < 1e-12,
  "Thermal KCL residuals must remain < 1e-12 W under proximity auto-coupling",
);
assert.ok(
  thermalGap5mm.powerBalanceResidualW < 1e-12 &&
    thermalGap1mm.powerBalanceResidualW < 1e-12,
  "Thermal power balance residuals must remain < 1e-12 W",
);
assertClose(
  thermalGap5mm.components.mosfet.body.massKg,
  expectedMosfetMass,
  1e-12,
  "attached solved body mass",
);
assertClose(
  thermalGap5mm.components.capacitor.body.thermalCapJK,
  0.015 * 0.015 * 0.01 * 2700 * 900,
  1e-12,
  "capacitor thermal cap",
);

// ---------------------------------------------------------------------------
// Test 5: materializeConservationNetwork into a live RegionSession
// ---------------------------------------------------------------------------
const session = new RegionSession();
try {
  // Materialize electrical divider, electromechanical motor, and thermally coupled board!
  const matElec = materializeConservationNetwork(session, electricalSpec);
  const matMotor = materializeConservationNetwork(session, motorSpec, {
    at: { x: 700, y: 110 },
  });
  const matThermal = materializeConservationNetwork(
    session,
    makeThermalBoardSpec(0.005, true),
    { at: { x: 1400, y: 110 } },
  );

  // Verify NestedModels exist on the session page
  const models = session.state.models ?? [];
  assert.equal(models.length, 3, "Expected 3 materialized NestedModels");
  assert.ok(models.some((m) => m.id === matElec.modelId));
  assert.ok(models.some((m) => m.id === matMotor.modelId));
  assert.ok(models.some((m) => m.id === matThermal.modelId));

  // Verify EVERY materialized equation evaluates cleanly with ZERO errors in Manifold!
  const proj = project(session.state);
  assert.equal(
    proj.errors.size,
    0,
    `Unexpected Manifold evaluation errors: ${JSON.stringify([...proj.errors.entries()])}`,
  );

  // Verify live computed Manifold values match MNA solution
  const pElecErr = proj.solved.values.get(`${matElec.prefix}_P_balance_err`);
  assert.ok(pElecErr, "Electrical power balance error quantity should exist");
  assertClose(pElecErr.value, 0, 1e-11, "Manifold electrical P_balance_err");

  const r1Current = proj.solved.values.get(`${matElec.prefix}_r1_I`);
  assert.ok(r1Current, "Electrical R1 current quantity should exist");
  assertClose(
    r1Current.value,
    expectedITotal,
    1e-11,
    "Manifold evaluated R1 current",
  );

  const motorPErr = proj.solved.values.get(
    `${matMotor.prefix}_em_transducer_P_err`,
  );
  assert.ok(motorPErr, "Motor cross-domain power error quantity should exist");
  assertClose(
    motorPErr.value,
    0,
    1e-11,
    "Manifold motor cross-domain P_err (V*A vs omega*tau)",
  );

  const motorBalErr = proj.solved.values.get(
    `${matMotor.prefix}_P_balance_err`,
  );
  assert.ok(motorBalErr, "Motor global power balance error should exist");
  assertClose(
    motorBalErr.value,
    0,
    1e-11,
    "Manifold motor global P_balance_err",
  );

  // Verify spatial clearance constraint evaluated to PASS in Manifold!
  const clearanceRegion = session.state.regions.find((r) =>
    r.text.includes(`${matThermal.prefix}_gap_mosfet_capacitor >=`),
  );
  assert.ok(clearanceRegion, "Spatial clearance constraint region must exist");
  const checkedConstraint = proj.solved.constraints.get(clearanceRegion.id);
  assert.ok(checkedConstraint, "Spatial clearance constraint must be checked");
  assert.equal(
    checkedConstraint.pass,
    true,
    "5mm >= 2mm clearance constraint must pass in Manifold",
  );

  // Verify single-transaction Undo removes the last materialized NestedModel cleanly
  assert.equal(session.canUndo, true);
  session.undo();
  assert.equal(
    (session.state.models ?? []).length,
    2,
    "Single Undo should roll back the entire materialized conservation network atomically",
  );
} finally {
  session.dispose();
}

console.log("All conservation ports & bond-graph compiler tests passed!");
