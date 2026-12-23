import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createHeadlessWorkspace,
  openHeadlessWorkspace,
} from "manifold-canvas/headless";
import {
  editWorkspace,
  inspectWorkspace,
  studyWorkspace,
  validateWorkspace,
} from "manifold-canvas/agent";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { STEFAN_BOLTZMANN } from "../src/regions/conservationNonlinear.ts";
import { compileAndSolveConservationNetwork } from "../src/regions/conservationPorts.ts";
import { worksheetDeletionReferences } from "../src/regions/deletionReferences.ts";
import { RegionSession } from "../src/regions/document.ts";
import { analyzeModelConsistency } from "../src/regions/modelConsistency.ts";
import { buildPageFromDsl, exportPageToDsl } from "../src/regions/systemDsl.ts";

function assertClose(actual, expected, tol, label) {
  assert.ok(Number.isFinite(actual), `${label} must be finite (got ${actual})`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

// ============================================================================
// 1. Analytical Thermal RC Transient Step Response (DC + Transient from 1 Model)
// ============================================================================
{
  const Q = 40; // W
  const R = 0.5; // K/W
  const C = 50; // J/K -> tau = 25 s
  const Tamb = 25; // °C
  const tau = R * C;

  const sol = compileAndSolveConservationNetwork({
    id: "rc_thermal",
    name: "RC Thermal Step",
    temperatureUnit: "C",
    components: [
      {
        id: "amb",
        kind: "ground",
        referenceValue: Tamb,
        ports: [{ id: "ref", domain: "thermal" }],
      },
      {
        id: "heat",
        kind: "flow-source",
        value: Q,
        ports: [{ id: "out", domain: "thermal" }],
      },
      {
        id: "rth",
        kind: "resistor",
        resistance: R,
        ports: [
          { id: "a", domain: "thermal" },
          { id: "b", domain: "thermal" },
        ],
      },
      {
        id: "cth",
        kind: "capacitor",
        capacitance: C,
        ports: [
          { id: "a", domain: "thermal" },
          { id: "b", domain: "thermal" },
        ],
      },
    ],
    connections: [
      { from: "heat.out", to: "rth.a" },
      { from: "heat.out", to: "cth.a" },
      { from: "rth.b", to: "amb.ref" },
      { from: "cth.b", to: "amb.ref" },
    ],
    transient: {
      initialMode: "reference",
      stepsPerPhase: 50,
      phases: [
        { id: "p1", name: "1 Tau", durationS: tau },
        { id: "p2", name: "To 4 Tau", durationS: 3 * tau },
      ],
    },
    limits: [
      {
        id: "t_lim",
        label: "Junction",
        portRef: "heat.out",
        measure: "effort",
        max: 50,
        scope: "both",
      },
    ],
  });

  // Exact DC steady-state: 25 + 40 * 0.5 = 45 °C
  assertClose(sol.ports["heat.out"].effort, 45.0, 1e-11, "RC DC steady-state");
  assert.ok(sol.transient, "Expected transient solution");
  const trNode = sol.transient.portNodes["heat.out"];
  const idx1Tau = 50; // end of phase 1 (t = tau)
  const expected1Tau = Tamb + Q * R * (1 - Math.exp(-1));
  const expected4Tau = Tamb + Q * R * (1 - Math.exp(-4));
  assertClose(
    trNode.values[idx1Tau],
    expected1Tau,
    0.05,
    "RC transient at t = 1*tau",
  );
  assertClose(trNode.end, expected4Tau, 0.05, "RC transient at t = 4*tau");
  assert.equal(sol.limitChecks.length, 2);
  assert.ok(sol.limitChecks.every((c) => c.pass));
}

// ============================================================================
// 2. Underdamped Series RLC Transient Response (Capacitor + Inductor)
// ============================================================================
{
  // V = 10V, R = 1 ohm, L = 1 H, C = 0.1 F -> alpha = R/(2L) = 0.5, omega0 = sqrt(10), wd = sqrt(9.75)
  const V = 10;
  const R = 1;
  const L = 1;
  const C = 0.1;
  const alpha = R / (2 * L);
  const wd = Math.sqrt(1 / (L * C) - alpha * alpha);
  const analyticVc = (t) =>
    V *
    (1 -
      Math.exp(-alpha * t) *
        (Math.cos(wd * t) + (alpha / wd) * Math.sin(wd * t)));

  const sol = compileAndSolveConservationNetwork({
    id: "rlc_series",
    name: "Underdamped Series RLC",
    components: [
      {
        id: "gnd",
        kind: "ground",
        referenceValue: 0,
        ports: [{ id: "ref", domain: "electrical" }],
      },
      {
        id: "vs",
        kind: "effort-source",
        value: V,
        ports: [
          { id: "p", domain: "electrical" },
          { id: "n", domain: "electrical" },
        ],
      },
      {
        id: "r1",
        kind: "resistor",
        resistance: R,
        ports: [
          { id: "a", domain: "electrical" },
          { id: "b", domain: "electrical" },
        ],
      },
      {
        id: "l1",
        kind: "inductor",
        inductance: L,
        ports: [
          { id: "a", domain: "electrical" },
          { id: "b", domain: "electrical" },
        ],
      },
      {
        id: "c1",
        kind: "capacitor",
        capacitance: C,
        ports: [
          { id: "a", domain: "electrical" },
          { id: "b", domain: "electrical" },
        ],
      },
    ],
    connections: [
      { from: "vs.n", to: "gnd.ref" },
      { from: "vs.p", to: "r1.a" },
      { from: "r1.b", to: "l1.a" },
      { from: "l1.b", to: "c1.a" },
      { from: "c1.b", to: "gnd.ref" },
    ],
    transient: {
      initialMode: "reference",
      stepsPerPhase: 100,
      phases: [{ id: "step", name: "Step", durationS: 2.0 }],
    },
  });

  // DC steady state: capacitor open (I = 0), inductor short -> Vc = 10 V
  assertClose(sol.ports["c1.a"].effort, 10, 1e-11, "RLC DC capacitor voltage");
  assertClose(sol.ports["l1.a"].flow, 0, 1e-11, "RLC DC inductor current");

  const vcTrace = sol.transient.portNodes["c1.a"];
  assert.ok(
    vcTrace.max > 15.0,
    `Underdamped RLC must overshoot 10 V (got peak ${vcTrace.max})`,
  );
  // Compare against analytical Vc(t) at t = 1.0 s (index 50) and t = 2.0 s (index 100)
  assertClose(vcTrace.values[50], analyticVc(1.0), 0.15, "RLC Vc(1.0s)");
  assertClose(vcTrace.values[100], analyticVc(2.0), 0.15, "RLC Vc(2.0s)");
}

// ============================================================================
// 3. Nonlinear Constitutive Laws (Radiation, Power-Law, Diode, Temp-Resistor, Body C_th)
// ============================================================================
{
  // 3a. Stefan-Boltzmann radiation equilibrium in °C
  const Q = 100;
  const eps = 0.9;
  const area = 0.2;
  const TambC = 25;
  const expectedTC =
    Math.pow(
      Math.pow(TambC + 273.15, 4) + Q / (eps * STEFAN_BOLTZMANN * area),
      0.25,
    ) - 273.15;

  const radSol = compileAndSolveConservationNetwork({
    id: "rad_plate",
    name: "Radiating Plate",
    temperatureUnit: "C",
    components: [
      {
        id: "amb",
        kind: "ground",
        referenceValue: TambC,
        ports: [{ id: "ref", domain: "thermal" }],
      },
      {
        id: "q",
        kind: "flow-source",
        value: Q,
        ports: [{ id: "out", domain: "thermal" }],
      },
      {
        id: "rad",
        kind: "nonlinear-resistor",
        ports: [
          { id: "a", domain: "thermal" },
          { id: "b", domain: "thermal" },
        ],
        law: { type: "radiation", emissivity: eps, areaM2: area },
      },
      // Capacitor whose thermal capacitance is derived automatically from its physical body
      {
        id: "plate",
        kind: "capacitor",
        ports: [
          { id: "a", domain: "thermal" },
          { id: "b", domain: "thermal" },
        ],
        body: {
          x: 0,
          y: 0,
          width: 0.2,
          height: 0.2,
          depth: 0.005,
          densityKgM3: 2700,
          specificHeatJKgK: 900,
        },
      },
    ],
    connections: [
      { from: "q.out", to: "rad.a" },
      { from: "q.out", to: "plate.a" },
      { from: "rad.b", to: "amb.ref" },
      { from: "plate.b", to: "amb.ref" },
    ],
    transient: {
      initialMode: "reference",
      stepsPerPhase: 30,
      phases: [{ id: "heat", name: "Warmup", durationS: 120 }],
    },
  });
  assertClose(
    radSol.ports["q.out"].effort,
    expectedTC,
    1e-6,
    "Stefan-Boltzmann radiation equilibrium °C",
  );
  assert.ok(radSol.maxFlowResidual < 1e-8);
  assert.ok(
    radSol.transient.portNodes["q.out"].end > TambC &&
      radSol.transient.portNodes["q.out"].end < expectedTC + 1e-4,
  );

  // 3b. Turbulent fluid orifice (power-law exponent 0.5): m_dot = k * sqrt(dP) -> dP = (m_dot/k)^2
  const mDot = 0.4;
  const kOrifice = 0.02;
  const fluidSol = compileAndSolveConservationNetwork({
    id: "orifice",
    name: "Turbulent Orifice",
    components: [
      {
        id: "atm",
        kind: "ground",
        referenceValue: 101325,
        ports: [{ id: "ref", domain: "fluid" }],
      },
      {
        id: "pump",
        kind: "flow-source",
        value: mDot,
        ports: [{ id: "out", domain: "fluid" }],
      },
      {
        id: "valve",
        kind: "nonlinear-resistor",
        ports: [
          { id: "a", domain: "fluid" },
          { id: "b", domain: "fluid" },
        ],
        law: { type: "power-law", coeff: kOrifice, exponent: 0.5 },
      },
    ],
    connections: [
      { from: "pump.out", to: "valve.a" },
      { from: "valve.b", to: "atm.ref" },
    ],
  });
  assertClose(
    fluidSol.ports["pump.out"].effort - 101325,
    (mDot / kOrifice) ** 2,
    1e-6,
    "Power-law turbulent orifice pressure drop",
  );

  // 3c. Shockley diode + series resistor
  const diodeSol = compileAndSolveConservationNetwork({
    id: "diode_ckt",
    name: "Diode + Resistor",
    components: [
      {
        id: "gnd",
        kind: "ground",
        referenceValue: 0,
        ports: [{ id: "ref", domain: "electrical" }],
      },
      {
        id: "vs",
        kind: "effort-source",
        value: 5,
        ports: [
          { id: "p", domain: "electrical" },
          { id: "n", domain: "electrical" },
        ],
      },
      {
        id: "r",
        kind: "resistor",
        resistance: 100,
        ports: [
          { id: "a", domain: "electrical" },
          { id: "b", domain: "electrical" },
        ],
      },
      {
        id: "d1",
        kind: "nonlinear-resistor",
        ports: [
          { id: "a", domain: "electrical" },
          { id: "b", domain: "electrical" },
        ],
        law: { type: "diode", iSat: 1e-12, ideality: 1.0, vThermal: 0.02585 },
      },
    ],
    connections: [
      { from: "vs.n", to: "gnd.ref" },
      { from: "vs.p", to: "r.a" },
      { from: "r.b", to: "d1.a" },
      { from: "d1.b", to: "gnd.ref" },
    ],
  });
  const vd = diodeSol.ports["d1.a"].effort;
  const id = diodeSol.ports["d1.a"].flow;
  assert.ok(
    vd > 0.5 && vd < 0.8,
    `Expected silicon diode drop ~0.63V, got ${vd}`,
  );
  assertClose(vd + id * 100, 5.0, 1e-8, "Diode KVL");
  assert.ok(diodeSol.maxFlowResidual < 1e-9);

  // 3d. Temperature-dependent resistor
  const trSol = compileAndSolveConservationNetwork({
    id: "temp_r",
    name: "Temp Resistor",
    temperatureUnit: "C",
    components: [
      {
        id: "amb",
        kind: "ground",
        referenceValue: 25,
        ports: [{ id: "ref", domain: "thermal" }],
      },
      {
        id: "q",
        kind: "flow-source",
        value: 50,
        ports: [{ id: "out", domain: "thermal" }],
      },
      {
        id: "rt",
        kind: "nonlinear-resistor",
        ports: [
          { id: "a", domain: "thermal" },
          { id: "b", domain: "thermal" },
        ],
        law: { type: "temp-resistor", r0: 1.0, alpha: 0.004, refEffort: 25 },
      },
    ],
    connections: [
      { from: "q.out", to: "rt.a" },
      { from: "rt.b", to: "amb.ref" },
    ],
  });
  const tj = trSol.ports["q.out"].effort;
  const rEff = 1.0 * (1 + 0.004 * (0.5 * (tj + 25) - 25));
  assertClose(
    (tj - 25) / rEff,
    50,
    1e-8,
    "Temp-dependent resistor equilibrium",
  );
}

// ============================================================================
// 4. Document Persistence, Undo/Redo, System DSL Round-Trip, Deletion Guard & Agent Parity
// ============================================================================
{
  const ws = createHeadlessWorkspace();
  try {
    let docId = ws.read().id;
    const created = editWorkspace(ws, {
      expectedDocumentId: docId,
      edits: [
        { operation: "createEquation", text: "t_amb = 25", as: "amb" },
        { operation: "createEquation", text: "p_heat = 40 W", as: "pwr" },
        { operation: "createEquation", text: "r_hs = 0.5 K/W", as: "rhs" },
        {
          operation: "setConservationNetwork",
          network: {
            id: "thermal_net",
            name: "Heatsink Thermal RC",
            temperatureUnit: "C",
            components: [
              {
                id: "amb",
                kind: "ground",
                ports: [{ id: "ref", domain: "thermal" }],
                referenceValueId: "$amb",
              },
              {
                id: "src",
                kind: "flow-source",
                ports: [{ id: "out", domain: "thermal" }],
                valueId: "$pwr",
              },
              {
                id: "r",
                kind: "resistor",
                ports: [
                  { id: "a", domain: "thermal" },
                  { id: "b", domain: "thermal" },
                ],
                resistanceId: "$rhs",
              },
              {
                id: "c",
                kind: "capacitor",
                ports: [
                  { id: "a", domain: "thermal" },
                  { id: "b", domain: "thermal" },
                ],
                capacitance: 50,
              },
            ],
            connections: [
              { from: "src.out", to: "r.a" },
              { from: "src.out", to: "c.a" },
              { from: "r.b", to: "amb.ref" },
              { from: "c.b", to: "amb.ref" },
            ],
            transient: {
              initialMode: "reference",
              stepsPerPhase: 20,
              phases: [
                {
                  id: "p1",
                  name: "Run",
                  durationS: 60,
                  sourceScale: { src: 1.5 },
                },
              ],
            },
            limits: [
              {
                id: "junc",
                label: "Junction",
                portRef: "src.out",
                measure: "effort",
                max: 85,
                scope: "both",
              },
            ],
          },
        },
      ],
    });

    // Inspect parity
    const snap = inspectWorkspace(ws);
    assert.equal(snap.worksheet.networks?.length, 1);
    assert.equal(snap.worksheet.networks[0].id, "thermal_net");

    // study({ conservation: true }) solves persisted page.networks with live bindings
    const studyRes = studyWorkspace(ws, { conservation: true });
    assert.equal(studyRes.networks.length, 1);
    assertClose(
      studyRes.conservation.ports["src.out"].effort,
      45.0,
      1e-10,
      "Bound DC steady-state",
    );
    assert.ok(studyRes.conservation.transient.portNodes["src.out"].max > 50);

    // Save + reload persistence
    const saved = ws.export();
    const reopened = await openHeadlessWorkspace(saved);
    try {
      const snap2 = inspectWorkspace(reopened);
      assert.equal(snap2.worksheet.networks?.length, 1);
      assert.equal(snap2.worksheet.networks[0].name, "Heatsink Thermal RC");

      // System DSL export -> rebuild lossless round-trip
      const dsl = reopened.exportDsl();
      assert.ok(dsl.includes('network thermal_net "Heatsink Thermal RC"'));
      assert.ok(dsl.includes("resistor r a:thermal b:thermal R @r_hs"));
      const rebuilt = buildPageFromDsl(dsl);
      try {
        assert.equal(rebuilt.session.state.networks?.length, 1);
        const solRebuilt = compileAndSolveConservationNetwork(
          rebuilt.session.state.networks[0],
          undefined,
          { page: rebuilt.session.state },
        );
        assertClose(
          solRebuilt.ports["src.out"].effort,
          45.0,
          1e-10,
          "DSL round-trip DC",
        );
        assertClose(
          solRebuilt.transient.portNodes["src.out"].max,
          studyRes.conservation.transient.portNodes["src.out"].max,
          1e-8,
          "DSL round-trip transient peak",
        );

        // Deletion reference guard blocks deleting a region bound to a persisted network
        const blockers = worksheetDeletionReferences(
          rebuilt.session.state,
          [],
          new Set([rebuilt.symbols.r_hs]),
        );
        assert.ok(
          blockers.some((b) => b.kind === "Conservation network"),
          "Deleting a worksheet region referenced by a persisted network must be flagged",
        );
      } finally {
        rebuilt.session.dispose();
      }
    } finally {
      reopened.dispose();
    }

    // Remove + Undo + Redo
    docId = ws.read().id;
    editWorkspace(ws, {
      expectedDocumentId: docId,
      edits: [{ operation: "removeConservationNetwork", id: "thermal_net" }],
    });
    assert.equal(inspectWorkspace(ws).worksheet.networks, undefined);
    ws.undo(ws.read().id);
    assert.equal(inspectWorkspace(ws).worksheet.networks?.length, 1);
    ws.redo(ws.read().id);
    assert.equal(inspectWorkspace(ws).worksheet.networks, undefined);

    // Invalid network specs must be rejected
    docId = ws.read().id;
    assert.throws(() =>
      editWorkspace(ws, {
        expectedDocumentId: docId,
        edits: [
          {
            operation: "setConservationNetwork",
            network: {
              id: "bad",
              name: "Bad",
              components: [],
              connections: [],
            },
          },
        ],
      }),
    );
    assert.throws(() =>
      editWorkspace(ws, {
        expectedDocumentId: docId,
        edits: [
          { operation: "removeConservationNetwork", id: "does_not_exist" },
        ],
      }),
    );
  } finally {
    ws.dispose();
  }

  // Live Canvas Assistant prepare_edit + apply parity
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  try {
    assistant.begin("net-edit");
    const prop = assistant.tool("net-edit", "prepare_edit", {
      explanation: "Add persisted RC network",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          { operation: "createEquation", text: "r_val = 2 ohm", as: "r" },
          {
            operation: "setConservationNetwork",
            network: {
              id: "simple_rc",
              name: "Simple RC",
              components: [
                {
                  id: "g",
                  kind: "ground",
                  referenceValue: 0,
                  ports: [{ id: "ref", domain: "electrical" }],
                },
                {
                  id: "v",
                  kind: "effort-source",
                  value: 10,
                  ports: [
                    { id: "p", domain: "electrical" },
                    { id: "n", domain: "electrical" },
                  ],
                },
                {
                  id: "r1",
                  kind: "resistor",
                  resistanceId: "$r",
                  ports: [
                    { id: "a", domain: "electrical" },
                    { id: "b", domain: "electrical" },
                  ],
                },
              ],
              connections: [
                { from: "v.n", to: "g.ref" },
                { from: "v.p", to: "r1.a" },
                { from: "r1.b", to: "g.ref" },
              ],
            },
          },
        ],
      },
    });
    assistant.apply(prop.id);
    assert.equal(session.state.networks?.length, 1);
    assistant.end("net-edit");
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 5. Flagship Inverter Demo: Single Thermal RC Model Fixes Heatsink Sensitivity
// ============================================================================
{
  const inverterPath = fileURLToPath(
    new URL(
      "../../../docs/examples/inverter-unified-solve.manifold",
      import.meta.url,
    ),
  );
  const raw = readFileSync(inverterPath, "utf8");
  const ws = await openHeadlessWorkspace(raw);
  try {
    const before = studyWorkspace(ws, { gates: true, consistency: true });
    assert.equal(
      before.consistency.ok,
      true,
      "Upgraded inverter demo must have zero physics disagreements",
    );
    const hotPeakBefore = before.gates.gates.find(
      (g) =>
        g.scenarioLabel === "Hot-Ambient 58°C" &&
        g.label.includes("Peak Junction"),
    );
    assert.ok(
      hotPeakBefore && !hotPeakBefore.pass,
      "Baseline Hot-Ambient surge peak must fail (> 95 °C)",
    );

    // Widening heatsink 10x must drop the transient peak temperature dramatically!
    const wsWide = await openHeadlessWorkspace(raw);
    try {
      editWorkspace(wsWide, {
        expectedDocumentId: wsWide.read().id,
        edits: [
          {
            operation: "updateEquation",
            region: "@w_sink",
            text: "w_sink = 800 mm",
          },
        ],
      });
      const wideGates = studyWorkspace(wsWide, { gates: true }).gates.gates;
      const hotPeakWide = wideGates.find(
        (g) =>
          g.scenarioLabel === "Hot-Ambient 58°C" &&
          g.label.includes("Peak Junction"),
      );
      assert.ok(
        hotPeakWide.value < hotPeakBefore.value - 25,
        `10x wider heatsink must drastically lower transient peak (before=${hotPeakBefore.value}, wide=${hotPeakWide.value})`,
      );
    } finally {
      wsWide.dispose();
    }

    // Cutting base thermal resistance 11x must ALSO drop transient peak dramatically!
    const wsLowR = await openHeadlessWorkspace(raw);
    try {
      editWorkspace(wsLowR, {
        expectedDocumentId: wsLowR.read().id,
        edits: [
          {
            operation: "updateEquation",
            region: "@r_th_base",
            text: "r_th_base = 0.05 K/W",
          },
        ],
      });
      const lowRGates = studyWorkspace(wsLowR, { gates: true }).gates.gates;
      const hotPeakLowR = lowRGates.find(
        (g) =>
          g.scenarioLabel === "Hot-Ambient 58°C" &&
          g.label.includes("Peak Junction"),
      );
      assert.ok(
        hotPeakLowR.value < hotPeakBefore.value - 25,
        `11x lower r_th_base must drastically lower transient peak (before=${hotPeakBefore.value}, lowR=${hotPeakLowR.value})`,
      );
    } finally {
      wsLowR.dispose();
    }

    // Joint solver now fixes Hot-Ambient peak using heatsink (w_sink) while keeping i_load = 65 A fixed!
    const solved = studyWorkspace(ws, { solve: true }).solve;
    assert.equal(solved.status, "solved");
    assert.ok(!solved.changes.some((c) => c.name === "i_load"));
    const sinkChange = solved.changes.find((c) => c.name === "w_sink");
    assert.ok(
      sinkChange && sinkChange.deltaPct > 1,
      `Solver must widen heatsink w_sink to fix thermal surge peak (got deltaPct=${sinkChange?.deltaPct})`,
    );
  } finally {
    ws.dispose();
  }
}

// ============================================================================
// 6. Duplicate-Model & Silent Physics Disagreement Detector
// ============================================================================
{
  // 6a. Uncoupled worksheet + hard-coded ODE (exact replica of the original bug)
  const ws = createHeadlessWorkspace();
  try {
    editWorkspace(ws, {
      expectedDocumentId: ws.read().id,
      edits: [
        { operation: "createEquation", text: "i_load = 65 A", as: "il" },
        { operation: "createEquation", text: "r_ds = 0.008 ohm", as: "rds" },
        {
          operation: "createEquation",
          text: "r_th_base = 0.55 K/W",
          as: "rthb",
        },
        { operation: "createEquation", text: "w_sink = 80 mm", as: "ws" },
        { operation: "createEquation", text: "t_amb = 25", as: "tamb" },
        {
          operation: "createEquation",
          text: "p_loss = i_load^2 * r_ds + 8 W",
          as: "ploss",
        },
        {
          operation: "createEquation",
          text: "r_th_eff = r_th_base * (80 mm / w_sink)",
          as: "rtheff",
        },
        {
          operation: "createEquation",
          text: "t_junc = t_amb + (p_loss * r_th_eff) / (1 K)",
          as: "tj",
        },
        { operation: "createEquation", text: "t_junc <= 95", as: "chk" },
        {
          operation: "createLiveView",
          view: {
            title: "Uncoupled Thermal ODE",
            width: 500,
            height: 300,
            columns: 1,
            panels: [
              {
                id: "p-ode",
                title: "Hard-Coded Rates ODE",
                kind: "mission",
                mission: {
                  mode: "state-space",
                  energyStore: "battery",
                  segments: [],
                  states: [
                    {
                      id: "temp",
                      name: "Junction",
                      unit: "°C",
                      initialId: "$tamb",
                      max: 95,
                    },
                  ],
                  phases: [
                    {
                      id: "ph1",
                      name: "Continuous",
                      durationS: 240,
                      rates: {
                        temp: {
                          rateId: "$ploss",
                          rateScale: 0.012,
                          decay: 0.015,
                          eqId: "$tamb",
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    });

    const consistency = studyWorkspace(ws, { consistency: true }).consistency;
    assert.equal(consistency.ok, false);
    assert.ok(
      consistency.disagreements.some((d) => d.kind === "value-disagreement"),
      "Must flag numerical equilibrium disagreement between worksheet t_junc and hard-coded ODE",
    );
    const disc = consistency.disagreements.find(
      (d) => d.kind === "sensitivity-disconnect",
    );
    assert.ok(disc, "Must flag causal sensitivity disconnect");
    const discNames = new Set(disc.disconnectedInputs.map((x) => x.name));
    assert.ok(discNames.has("w_sink") && discNames.has("r_th_base"));

    // validateWorkspace must surface consistencyWarnings
    const validation = validateWorkspace(ws);
    assert.ok(
      validation.consistencyWarnings?.length >= 2,
      "validateWorkspace must surface consistencyWarnings for uncoupled models",
    );
  } finally {
    ws.dispose();
  }

  // 6b. Worksheet equation disagreeing with persisted conservation network steady-state
  const { session } = buildPageFromDsl(`
workspace "Network Disagreement"
input t_amb = 25
input p_loss = 40 W
input r_th = 0.5 K/W
eq t_junc = t_amb + 3 * (p_loss * r_th) / (1 K)
check t_junc <= 95

network thermal_rc "Thermal RC" {
  unit C
  ground amb ref:thermal ref @t_amb
  source q flow out:thermal value @p_loss
  resistor r a:thermal b:thermal R @r_th
  connect q.out -> r.a
  connect r.b -> amb.ref
  limit lim_j "Junction" q.out effort max 95 scope both
}
`);
  try {
    const report = analyzeModelConsistency(session.state);
    assert.equal(report.ok, false);
    assert.ok(
      report.disagreements.some((d) => d.kind === "network-disagreement"),
      "Must flag worksheet vs conservation network steady-state disagreement",
    );
  } finally {
    session.dispose();
  }
}

console.log(
  "Conservation storage/nonlinear dynamics, document persistence, DSL round-trip, unified solver coupling, and model consistency checks passed.",
);
