import assert from "node:assert/strict";
import { bodeResponse } from "../src/notebook/structuredMath.ts";
import { buildPageFromDsl } from "../src/regions/systemDsl.ts";
import {
  liveViewReferences,
  liveViewSchema,
  remapLiveView,
  validateLiveView,
} from "../src/regions/liveView.ts";
import { runUnifiedStudy } from "../src/regions/unifiedStudy.ts";

// Minimal JSON Schema Draft-07 subset validator for testing `liveViewSchema`
function validateJsonSchema(schema, value, path = "$") {
  const errors = [];
  if (schema.oneOf) {
    const matches = schema.oneOf.filter(
      (sub) => validateJsonSchema(sub, value, path).length === 0,
    );
    if (matches.length !== 1) {
      errors.push(
        `${path}: expected exactly 1 oneOf match, got ${matches.length}`,
      );
    }
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(
      `${path}: ${JSON.stringify(value)} not in enum ${JSON.stringify(schema.enum)}`,
    );
    return errors;
  }
  if (schema.type) {
    if (schema.type === "integer") {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        errors.push(
          `${path}: expected integer, got ${typeof value} (${value})`,
        );
        return errors;
      }
    } else if (schema.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push(`${path}: expected finite number, got ${typeof value}`);
        return errors;
      }
    } else if (schema.type === "array") {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected array`);
        return errors;
      }
    } else if (schema.type === "object") {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        errors.push(`${path}: expected object`);
        return errors;
      }
    } else if (typeof value !== schema.type) {
      errors.push(`${path}: expected ${schema.type}, got ${typeof value}`);
      return errors;
    }
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: length < ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: length > ${schema.maxLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: failed pattern ${schema.pattern}`);
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: ${value} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: ${value} > maximum ${schema.maximum}`);
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(
        `${path}: array length ${value.length} < minItems ${schema.minItems}`,
      );
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(
        `${path}: array length ${value.length} > maxItems ${schema.maxItems}`,
      );
    }
    if (schema.items) {
      value.forEach((item, idx) => {
        errors.push(
          ...validateJsonSchema(schema.items, item, `${path}[${idx}]`),
        );
      });
    }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(value, reqKey)) {
          errors.push(`${path}: missing required key "${reqKey}"`);
        }
      }
    }
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (Object.hasOwn(props, k)) {
        errors.push(...validateJsonSchema(props[k], v, `${path}.${k}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected key "${k}"`);
      } else if (
        schema.additionalProperties &&
        typeof schema.additionalProperties === "object"
      ) {
        errors.push(
          ...validateJsonSchema(schema.additionalProperties, v, `${path}.${k}`),
        );
      }
    }
  }
  return errors;
}

// ============================================================================
// 1. MULTI-DOMAIN WORKSPACE: MATH + 2D POLYGON BLUEPRINT + COUPLED ODE + CORNERS + VARIANTS
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "Power Module Trade Study"

input p_loss = 65 W
input t_amb = 25 K
input w_mod = 40 mm
input h_mod = 30 mm
input rot_deg = 15
input k_couple = 0.02

subsystem thermal "Thermal Path" {
  input r_th = 0.9 K/W
  eq t_j = t_amb + p_loss * r_th
  eq mass_th = 0.25 kg + 0.18 kg / (r_th * (1 W/K))

  variant passive "Natural Convection" {
    eq r_th = 1.4 K/W
    eq mass_th = 0.30 kg
  }
  variant finned "Extruded Fin Sink" active {
    eq r_th = 0.9 K/W
    eq mass_th = 0.45 kg
  }
  variant liquid "Cold Plate Loop" {
    eq r_th = 0.45 K/W
    eq mass_th = 0.65 kg
  }
}

eq mass_pkg = 0.15 kg + 250 (kg / m^2) * w_mod * h_mod
eq mass_total = mass_th + mass_pkg
eq cost_total = 40 + 60 * (mass_total / (1 kg)) + 30 / (r_th * (1 W/K))

check t_j <= 95 K
check mass_total <= 1.2 kg

corner hot "Hot Ambient" {
  t_amb = 45 K
}
`);

  try {
    // Attach a LiveView containing BOTH a rotated/polygon 2D Blueprint AND a coupled State-Space ODE!
    const liveView = {
      title: "Unified Multi-Domain View",
      width: 900,
      height: 520,
      columns: 2,
      panels: [
        {
          id: "bp-1",
          title: "Module Packaging",
          kind: "blueprint",
          blueprint: {
            preset: "parametric",
            unitLabel: "mm",
            unitScale: 1000,
            envelope: { width: 120, height: 100, label: "Chassis" },
            shapes: [
              {
                id: "mod",
                label: "Power Module",
                kind: "rect",
                x: -20,
                y: 0,
                widthId: symbols.w_mod,
                heightId: symbols.h_mod,
                rotationDegId: symbols.rot_deg,
                role: "part",
              },
              {
                id: "shield",
                label: "Polygon Baffle",
                kind: "polygon",
                x: 35,
                y: 0,
                rotationDeg: 10,
                points: [
                  { x: -10, y: -15 },
                  { x: 10, y: -10 },
                  { x: 10, y: 10 },
                  { x: -10, y: 15 },
                ],
                role: "obstacle",
              },
            ],
            clearances: [
              {
                id: "clr-mod-shield",
                label: "Module to Baffle",
                aId: "mod",
                bId: "shield",
                minGap: 5,
              },
              {
                id: "clr-mod-env",
                label: "Module in Chassis",
                aId: "mod",
                bId: "envelope",
                minGap: 4,
              },
            ],
          },
        },
        {
          id: "ode-1",
          title: "Coupled Thermal Transient",
          kind: "mission",
          mission: {
            mode: "state-space",
            energyStore: "battery",
            segments: [],
            states: [
              {
                id: "tdie",
                name: "Die Temp",
                unit: "°C",
                initial: 40,
                max: 115,
              },
              {
                id: "tcase",
                name: "Case Temp",
                unit: "°C",
                initial: 35,
                max: 95,
              },
            ],
            phases: [
              {
                id: "burst",
                name: "Peak Burst",
                durationS: 30,
                rates: {
                  tdie: {
                    rateId: symbols.p_loss,
                    rateScale: 0.04,
                    decay: 0.03,
                    eq: 35,
                    couplings: [
                      { stateId: "tcase", coeffId: symbols.k_couple, power: 1 },
                    ],
                    clampMin: 0,
                    clampMax: 200,
                  },
                  tcase: {
                    rate: 0.2,
                    decay: 0.04,
                    eq: 30,
                    couplings: [{ stateId: "tdie", coeff: 0.015, power: 1 }],
                    clampMin: 0,
                    clampMax: 180,
                  },
                },
              },
            ],
          },
        },
      ],
    };

    // Validate liveView against liveViewSchema AND validateLiveView
    const schemaErrors = validateJsonSchema(liveViewSchema, liveView);
    assert.deepEqual(
      schemaErrors,
      [],
      `liveViewSchema errors: ${schemaErrors.join("; ")}`,
    );
    validateLiveView(session.state, liveView);

    // Verify liveViewReferences and remapLiveView handle coeffId & rotationDegId
    const refs = new Set(liveViewReferences(liveView));
    assert(
      refs.has(symbols.rot_deg),
      "liveViewReferences must include rotationDegId",
    );
    assert(
      refs.has(symbols.k_couple),
      "liveViewReferences must include couplings[].coeffId",
    );

    const remapped = remapLiveView(
      liveView,
      new Map([
        [symbols.rot_deg, "remapped-rot"],
        [symbols.k_couple, "remapped-k"],
      ]),
    );
    assert.equal(
      remapped.panels[0].blueprint.shapes[0].rotationDegId,
      "remapped-rot",
      "remapLiveView must remap shape.rotationDegId",
    );
    assert.equal(
      remapped.panels[1].mission.phases[0].rates.tdie.couplings[0].coeffId,
      "remapped-k",
      "remapLiveView must remap couplings[].coeffId",
    );

    session.createLiveView(liveView);
    const page = session.state;

    // 1A. Default call -> evaluates all Math + 2D + ODE + Corner gates
    const defRes = runUnifiedStudy(page);
    assert.deepEqual(defRes.operations, ["gates"]);
    assert.ok(defRes.gates);
    assert.equal(
      defRes.gates.counts.scenarios,
      2,
      "must evaluate both corners",
    );
    assert(
      defRes.gates.counts.worksheet >= 4,
      "must include worksheet gates across corners",
    );
    assert(
      defRes.gates.counts.geometry >= 4,
      "must include 2D blueprint gates across corners",
    );
    assert(
      defRes.gates.counts.transient >= 4,
      "must include coupled ODE gates across corners",
    );
    // In Hot Ambient corner: t_j = 45 + 65 * 0.9 = 103.5 K > 95 K -> fails!
    assert.equal(defRes.gates.pass, false, "hot corner violates t_j <= 95 K");

    // 1B. Composable call in ONE invocation: gates + levers + solve + pareto + yield + variants
    const combo = runUnifiedStudy(page, {
      gates: { allScenarios: true },
      levers: { target: "thermal.t_j", allScenarios: true, limit: 4 },
      solve: {
        inputs: ["@r_th", "@w_mod", "@h_mod"],
        objective: "@mass_total",
        objectiveMode: "min",
        bounds: {
          "thermal.r_th": [0.3, 1.5],
          "@w_mod": [0.02, 0.06],
          h_mod: [0.02, 0.05],
        },
        allScenarios: true,
      },
      pareto: {
        inputs: [
          { id: "thermal.r_th", low: 0.35, high: 0.75 },
          { id: "@w_mod", low: 0.025, high: 0.05 },
        ],
        objectives: [
          { id: "@mass_total", mode: "min" },
          { id: "cost_total", mode: "min" },
        ],
        budget: 96,
        seed: 7,
        allScenarios: true,
      },
      yield: {
        distributions: [
          { input: "@p_loss", sigmaPct: 8 },
          { input: "thermal.r_th", sigmaPct: 5 },
          { input: "@w_mod", low: 0.036, high: 0.044 },
        ],
        samples: 250,
        seed: 99,
        allScenarios: false,
      },
      variants: {
        model: "thermal",
        objective: "@mass_total",
        objectiveMode: "min",
        allScenarios: true,
      },
    });

    assert.deepEqual(combo.operations, [
      "gates",
      "levers",
      "solve",
      "pareto",
      "yield",
      "variants",
    ]);

    // Check levers
    assert.equal(combo.levers.target, symbols["thermal.t_j"]);
    assert.equal(combo.levers.allScenarios, true);
    assert.equal(combo.levers.limitingScenario.label, "Hot Ambient");
    assert(combo.levers.levers.length >= 2);

    // Check constrained nonlinear objective solve
    assert.equal(
      combo.solve.solved,
      true,
      "ALM solver must satisfy all corners + geometry + ODE",
    );
    assert.equal(combo.solve.afterPassCount, combo.solve.totalGates);
    assert(Number.isFinite(combo.solve.objectiveBefore));
    assert(Number.isFinite(combo.solve.objectiveAfter));
    assert(
      combo.solve.inputs[symbols["thermal.r_th"]] <= 0.77,
      "r_th must decrease so Hot Ambient t_j <= 95 K",
    );

    // Check 2-objective Pareto frontier + knee + extremes
    assert.equal(combo.pareto.budget, 96);
    assert(combo.pareto.feasibleCount > 10, "expected feasible Pareto samples");
    assert(
      combo.pareto.frontierCount >= 2,
      "expected non-trivial 2D Pareto frontier",
    );
    assert.ok(combo.pareto.knee, "expected Pareto knee candidate");
    assert.equal(combo.pareto.extremes.length, 2);
    // Verify strict non-dominance across frontier
    const f = combo.pareto.frontier;
    for (let i = 0; i < f.length; i++) {
      assert.equal(f[i].pass, true);
      for (let j = 0; j < f.length; j++) {
        if (i === j) continue;
        const mI = f[i].objectives[symbols.mass_total];
        const cI = f[i].objectives[symbols.cost_total];
        const mJ = f[j].objectives[symbols.mass_total];
        const cJ = f[j].objectives[symbols.cost_total];
        const jDominatesI =
          mJ <= mI + 1e-12 &&
          cJ <= cI + 1e-12 &&
          (mJ < mI - 1e-12 || cJ < cI - 1e-12);
        assert.equal(
          jDominatesI,
          false,
          `frontier point ${i} dominated by ${j}`,
        );
      }
    }
    // Verify determinism with same seed
    const paretoRepeat = runUnifiedStudy(page, {
      pareto: {
        inputs: [
          { id: "thermal.r_th", low: 0.35, high: 0.75 },
          { id: "@w_mod", low: 0.025, high: 0.05 },
        ],
        objectives: [
          { id: "@mass_total", mode: "min" },
          { id: "cost_total", mode: "min" },
        ],
        budget: 96,
        seed: 7,
        allScenarios: true,
      },
    }).pareto;
    assert.deepEqual(paretoRepeat.frontier, combo.pareto.frontier);

    // Check deterministic Monte Carlo Yield + Cpk
    assert.equal(combo.yield.samples, 250);
    assert(combo.yield.yieldPct >= 0 && combo.yield.yieldPct <= 100);
    assert(combo.yield.gates.length >= 6);
    assert(
      typeof combo.yield.cpk === "number" && Number.isFinite(combo.yield.cpk),
      "expected finite Cpk estimate",
    );
    const yieldRepeat = runUnifiedStudy(page, {
      yield: {
        distributions: [
          { input: "@p_loss", sigmaPct: 8 },
          { input: "thermal.r_th", sigmaPct: 5 },
          { input: "@w_mod", low: 0.036, high: 0.044 },
        ],
        samples: 250,
        seed: 99,
        allScenarios: false,
      },
    }).yield;
    assert.deepEqual(
      yieldRepeat,
      combo.yield,
      "yield analysis must be 100% deterministic",
    );

    // Check variants sweep & ranking (and verify page was NOT mutated)
    assert.equal(combo.variants.totalVariants, 3);
    assert.equal(
      combo.variants.feasibleCount,
      1,
      "only liquid variant passes Hot Ambient t_j <= 95 K",
    );
    assert.equal(combo.variants.best.variantId, "liquid");
    assert.equal(combo.variants.rows[0].rank, 1);
    assert.equal(combo.variants.rows[0].variantId, "liquid");
    assert.equal(
      page.models[0].activeVariant,
      "finned",
      "variants sweep must not mutate page.models",
    );

    // Also test `variants: true` sweeping all models with variants (no objective)
    const allVar = runUnifiedStudy(page, { variants: true }).variants;
    assert.equal(allVar.totalVariants, 3);
    assert.equal(allVar.best.variantId, "liquid");

    // 1C. 3-Objective Pareto (general dominance filter)
    const pareto3 = runUnifiedStudy(page, {
      pareto: {
        inputs: [
          { id: "thermal.r_th", low: 0.35, high: 0.75 },
          { id: "@w_mod", low: 0.025, high: 0.05 },
        ],
        objectives: [
          { id: "@mass_total", mode: "min" },
          { id: "@cost_total", mode: "min" },
          { id: "thermal.t_j", mode: "min" },
        ],
        budget: 64,
        seed: 0,
        allScenarios: true,
      },
    }).pareto;
    assert.equal(pareto3.objectives.length, 3);
    assert.equal(pareto3.extremes.length, 3);
    assert(pareto3.frontierCount >= 2);
    assert.ok(pareto3.knee);

    // 1D. Yield with guaranteed failures -> verify worstFailure witness populated
    const tightYield = runUnifiedStudy(page, {
      yield: {
        distributions: [{ input: "@p_loss", sigmaPct: 12 }],
        samples: 120,
        seed: 123,
        allScenarios: true,
      },
    }).yield;
    assert(tightYield.failCount > 0, "hot corner must produce failing samples");
    assert.ok(tightYield.worstFailure, "expected worstFailure witness");
    assert(tightYield.worstFailure.failedGates.length >= 1);
    assert(tightYield.worstFailure.worstMargin < 0);
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 2. SOLVE FEASIBILITY PROJECTION + IIS CONTRADICTION / BREAKTHROUGH DETECTION
// ============================================================================
{
  const { session } = buildPageFromDsl(`
workspace "Feasibility & IIS Study"
input x = 2
eq y = x * 4
eq z = 20 - x * 2
check y >= 12
check z >= 10
`);
  try {
    // Feasible region is x in [3, 5]; currently x=2 violates y>=12
    const feas = runUnifiedStudy(session.state, {
      solve: { inputs: ["@x"], bounds: { "@x": [1, 8] } },
    }).solve;
    assert.equal(feas.solved, true);
    assert.equal(feas.status, "solved");
    assert(feas.inputs[Object.keys(feas.inputs)[0]] >= 3 - 1e-4);
  } finally {
    session.dispose();
  }

  // Contradicting requirements: y >= 24 (x >= 6) AND z >= 16 (x <= 2) -> IIS!
  const { session: iisSession } = buildPageFromDsl(`
workspace "Physical Wall"
input x = 4
eq y = x * 4
eq z = 20 - x * 2
check y >= 24
check z >= 16
`);
  try {
    const iisRes = runUnifiedStudy(iisSession.state, {
      solve: { inputs: ["@x"], bounds: { "@x": [1, 8] } },
    }).solve;
    assert.equal(iisRes.status, "proven-infeasible");
    assert.equal(iisRes.solved, false);
    assert.equal(iisRes.infeasibilityProof?.method, "interval-contractor");
    assert(
      iisRes.contradictions.length >= 1,
      "expected IIS contradiction between y >= 24 and z >= 16",
    );
    assert(iisRes.contradictions[0].cosine < -0.5);
  } finally {
    iisSession.dispose();
  }
}

// ============================================================================
// 3. COUPLED CLOSURES (EXPLICIT LOOPS WITH SEMANTIC REFS + PAGE.CLOSURES)
// ============================================================================
{
  const { session } = buildPageFromDsl(`
workspace "Coupled Mass-Power Closure"
input m_guess = 10 kg
input p_guess = 100 W
subsystem sizing "Vehicle Sizing" {
  eq p_calc = 60 W + 8 (W/kg) * m_guess
  eq m_calc = 5 kg + 0.04 (kg/W) * p_guess + 0.1 * m_guess
}
closure c_mass "Mass Balance" {
  guess @m_guess -> target sizing.m_calc tol 1e-6
}
closure c_power "Power Balance" {
  guess @p_guess -> target sizing.p_calc tol 1e-6
}
`);
  try {
    // Analytical solution:
    // p = 60 + 8m
    // m = 5 + 0.04(60 + 8m) + 0.1m = 7.4 + 0.42m => 0.58m = 7.4 => m = 7.4 / 0.58 = 12.75862069 kg
    // p = 60 + 8 * 12.75862069 = 162.0689655 W
    const expectedM = 7.4 / 0.58;
    const expectedP = 60 + 8 * expectedM;

    // 3A. Explicit loops using semantic symbol refs
    const explicitRes = runUnifiedStudy(session.state, {
      closures: {
        loops: [
          { input: "@m_guess", target: "sizing.m_calc", tolerance: 1e-7 },
          { input: "p_guess", target: "sizing.p_calc", tolerance: 1e-7 },
        ],
      },
    }).closures;
    assert.equal(explicitRes.converged, true);
    assert.equal(explicitRes.variables.length, 2);
    const mVar = explicitRes.variables.find((v) => v.inputName === "m_guess");
    const pVar = explicitRes.variables.find((v) => v.inputName === "p_guess");
    assert(Math.abs(mVar.value - expectedM) < 1e-4);
    assert(Math.abs(pVar.value - expectedP) < 1e-3);

    // 3B. Implicit `closures: true` reading `page.closures`
    const implicitRes = runUnifiedStudy(session.state, {
      closures: true,
    }).closures;
    assert.equal(implicitRes.converged, true);
    assert.equal(implicitRes.variables.length, 2);
    assert(
      Math.abs(
        implicitRes.variables.find((v) => v.inputName === "m_guess").value -
          expectedM,
      ) < 1e-4,
    );
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 4. MULTI-CATALOG BOM SYNTHESIS WITH SEMANTIC SYMBOL REFS + LIVEVIEW SCHEMA
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "3-Catalog Drive BOM"
input m_motor = 0.5 kg
input c_motor = 80
input eff_motor = 0.88
input m_cell = 0.4 kg
input c_cell = 50
input e_cell = 120
input m_esc = 0.15 kg
input c_esc = 40
input t_frame = 3 mm

eq total_mass = m_motor + m_cell + m_esc + 0.08 kg * (t_frame / (1 mm))
eq total_cost = c_motor + c_cell + c_esc + 5 * (t_frame / (1 mm))
eq endurance = e_cell * eff_motor / (total_mass / (1 kg))

check endurance >= 55
check total_mass <= 1.8 kg
`);
  try {
    const motorsId = session.importData(
      "motors",
      "Part,Mass,Cost,Eff\nM1,0.45,75,0.85\nM2,0.55,110,0.93\nM3,0.70,95,0.90",
      { x: 600, y: 100 },
    );
    const cellsId = session.importData(
      "cells",
      "Cell,Mass,Cost,Wh\nC1,0.35,45,95\nC2,0.50,70,150",
      { x: 600, y: 300 },
    );
    const escId = session.importData(
      "escs",
      "ESC,Mass,Cost\nE1,0.12,35\nE2,0.18,55",
      { x: 600, y: 500 },
    );

    // Run BOM through unifiedStudy using semantic symbol refs AND dataset labels
    const bomRes = runUnifiedStudy(session.state, {
      bom: {
        objectiveId: "@total_cost",
        objectiveMode: "min",
        secondaryId: "total_mass",
        secondaryMode: "min",
        continuousInputIds: ["@t_frame"],
        maxCombos: 24,
        catalogs: [
          {
            datasetId: "motors",
            labelColumn: "Part",
            columnBindings: {
              Mass: "@m_motor",
              Cost: "c_motor",
              Eff: "@eff_motor",
            },
          },
          {
            datasetId: cellsId,
            labelColumn: "Cell",
            columnBindings: {
              Mass: "@m_cell",
              Cost: "@c_cell",
              Wh: "@e_cell",
            },
          },
          {
            datasetId: "@escs",
            labelColumn: "ESC",
            columnBindings: {
              Mass: "@m_esc",
              Cost: "@c_esc",
            },
          },
        ],
      },
    }).bom;

    assert.equal(bomRes.totalCombos, 12, "3 × 2 × 2 = 12 BOM combos");
    assert(bomRes.feasibleCount >= 1, "expected feasible BOM rows");
    assert(bomRes.paretoCount >= 1, "expected Pareto-optimal BOM rows");
    assert.ok(bomRes.best);
    assert.equal(bomRes.best.pass, true);
    assert.equal(bomRes.best.parts.length, 3);

    // Also validate 3-catalog synthesizer panel against liveViewSchema & validateLiveView!
    const synthView = {
      title: "3-Catalog Synthesizer",
      width: 820,
      height: 500,
      columns: 1,
      panels: [
        {
          id: "syn-1",
          title: "BOM Trade",
          kind: "synthesizer",
          synthesizer: {
            objectiveId: symbols.total_cost,
            objectiveMode: "min",
            secondaryId: symbols.total_mass,
            secondaryMode: "min",
            continuousInputIds: [symbols.t_frame],
            maxCombos: 5000,
            catalogs: [
              {
                datasetId: motorsId,
                labelColumn: "Part",
                columnBindings: {
                  Mass: symbols.m_motor,
                  Cost: symbols.c_motor,
                  Eff: symbols.eff_motor,
                },
              },
              {
                datasetId: cellsId,
                labelColumn: "Cell",
                columnBindings: {
                  Mass: symbols.m_cell,
                  Cost: symbols.c_cell,
                  Wh: symbols.e_cell,
                },
              },
              {
                datasetId: escId,
                labelColumn: "ESC",
                columnBindings: {
                  Mass: symbols.m_esc,
                  Cost: symbols.c_esc,
                },
              },
            ],
          },
        },
      ],
    };
    const synthSchemaErrors = validateJsonSchema(liveViewSchema, synthView);
    assert.deepEqual(
      synthSchemaErrors,
      [],
      `synthesizer liveViewSchema errors: ${synthSchemaErrors.join("; ")}`,
    );
    validateLiveView(session.state, synthView);

    // Verify updated schema limits directly
    const panelOneOf = liveViewSchema.properties.panels.items.oneOf;
    const missionPanelSchema = panelOneOf.find(
      (p) => p.properties.kind.enum[0] === "mission",
    ).properties.mission;
    assert.equal(missionPanelSchema.properties.states.maxItems, 24);
    assert.equal(missionPanelSchema.properties.phases.maxItems, 32);
    assert.equal(missionPanelSchema.properties.exportBindings.maxItems, 24);
    const rateProps =
      missionPanelSchema.properties.phases.items.properties.rates
        .additionalProperties.properties;
    assert.ok(rateProps.couplings);
    assert.ok(rateProps.clampMin);
    assert.ok(rateProps.clampMax);

    const bpPanelSchema = panelOneOf.find(
      (p) => p.properties.kind.enum[0] === "blueprint",
    ).properties.blueprint;
    assert.equal(bpPanelSchema.properties.shapes.maxItems, 48);
    assert.equal(bpPanelSchema.properties.clearances.maxItems, 48);
    assert.deepEqual(
      bpPanelSchema.properties.shapes.items.properties.kind.enum,
      ["rect", "circle", "polygon"],
    );
    assert.ok(bpPanelSchema.properties.shapes.items.properties.rotationDeg);
    assert.ok(bpPanelSchema.properties.shapes.items.properties.rotationDegId);
    assert.ok(bpPanelSchema.properties.shapes.items.properties.points);

    const synPanelSchema = panelOneOf.find(
      (p) => p.properties.kind.enum[0] === "synthesizer",
    ).properties.synthesizer;
    assert.equal(synPanelSchema.properties.catalogs.maxItems, 6);
    assert.equal(synPanelSchema.properties.continuousInputIds.maxItems, 12);
    assert.equal(synPanelSchema.properties.requirementIds.maxItems, 64);
    assert.deepEqual(synPanelSchema.properties.maxCombos, {
      type: "integer",
      minimum: 1,
      maximum: 10000,
    });
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 5. STRICT INPUT VALIDATION & ERROR MESSAGES
// ============================================================================
{
  const { session } = buildPageFromDsl(`
workspace "Validation Target"
input a = 10
input b = 20
eq c = a + b
eq d = a * b
check c <= 40
`);
  try {
    const page = session.state;

    // Unknown top-level key
    assert.throws(
      () => runUnifiedStudy(page, { bogus: true }),
      /Unknown key\(s\) in UnifiedStudyRequest: bogus/,
    );
    // Unknown nested key
    assert.throws(
      () => runUnifiedStudy(page, { gates: { extraFlag: true } }),
      /Unknown key\(s\) in gates: extraFlag/,
    );
    // Invalid objective mode
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          solve: { objective: "@c", objectiveMode: "median" },
        }),
      /objectiveMode/,
    );
    // objectiveMode without objective
    assert.throws(
      () => runUnifiedStudy(page, { solve: { objectiveMode: "min" } }),
      /Specify solve\.objective/,
    );
    // Out-of-range Pareto budget
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          pareto: {
            inputs: [{ id: "@a", low: 1, high: 20 }],
            objectives: [
              { id: "@c", mode: "min" },
              { id: "@d", mode: "max" },
            ],
            budget: 9999,
          },
        }),
      /pareto\.budget must be an integer between 4 and 5000/,
    );
    // Invalid Pareto objective mode
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          pareto: {
            inputs: [{ id: "@a", low: 1, high: 20 }],
            objectives: [
              { id: "@c", mode: "min" },
              { id: "@d", mode: "target" },
            ],
          },
        }),
      /mode must be 'min' or 'max'/,
    );
    // Out-of-range yield samples
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          yield: {
            distributions: [{ input: "@a", sigmaPct: 5 }],
            samples: 5001,
          },
        }),
      /yield\.samples must be an integer between 10 and 5000/,
    );
    // Missing distribution spread
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          yield: {
            distributions: [{ input: "@a" }],
          },
        }),
      /requires sigmaPct, sigmaAbs, or both low and high/,
    );
    // Unresolved semantic reference
    assert.throws(
      () => runUnifiedStudy(page, { levers: { target: "@does_not_exist" } }),
      /Unresolved symbol reference/,
    );
    // Inverted bounds
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          solve: { bounds: { "@a": [20, 5] } },
        }),
      /requires low < high/,
    );
    // No closures on page when closures: true
    assert.throws(
      () => runUnifiedStudy(page, { closures: true }),
      /No enabled sizing closure loops/,
    );
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 6. BODE MAGNITUDE/PHASE & STABILITY MARGIN STUDY MODE (LIVE @SYMBOL COEFFS)
// ============================================================================
{
  // 6A. 1st-Order RC Low-Pass Filter with live @symbol resolution:
  // H(s) = 1 / (R*C*s + 1), R = 1 kOhm, C = 100 nF => tau = 1e-4 s, fc = 1/(2*pi*R*C) ≈ 1591.55 Hz
  const { session } = buildPageFromDsl(`
workspace "RC Low-Pass & Control Loop Bode"
input r_filt = 1000 ohm
input c_filt = 100 nF
eq tau_rc = r_filt * c_filt
eq fc_rc = 1 / (2 * pi * tau_rc)

input k_loop = 4
input tau_p = 1
eq a3 = tau_p^3
eq a2 = 3 * tau_p^2
eq a1 = 3 * tau_p

check fc_rc >= 1000 Hz
`);
  try {
    const page = session.state;
    const fcExpected = 1 / (2 * Math.PI * 1000 * 100e-9);
    const fMinus3DbExact = fcExpected * Math.sqrt(Math.pow(10, 0.3) - 1);

    const rcStudy = runUnifiedStudy(page, {
      gates: true,
      bode: {
        numerator: [1],
        denominator: ["@tau_rc", 1],
        fMinHz: 10,
        fMaxHz: 100000,
        points: 201,
      },
    });
    assert.deepEqual(rcStudy.operations, ["gates", "bode"]);
    assert.equal(rcStudy.gates.pass, true);
    const rc = rcStudy.bode;
    assert.equal(rc.points.length, 201);
    assert.deepEqual(rc.numerator, [1]);
    assert(Math.abs(rc.denominator[0] - 1e-4) < 1e-12);
    assert.equal(rc.denominator[1], 1);
    assert(Math.abs(rc.dcGainDb - 0) < 1e-12);
    // Exact -3 dB cutoff interpolation & proximity to 1/(2*pi*R*C)
    assert.ok(rc.bandwidthHz !== null);
    assert(
      Math.abs(rc.bandwidthHz - fMinus3DbExact) / fMinus3DbExact < 1e-7,
      `RC bandwidth ${rc.bandwidthHz} != ${fMinus3DbExact}`,
    );
    assert(
      Math.abs(rc.bandwidthHz - fcExpected) / fcExpected < 0.003,
      `RC -3 dB cutoff should match 1/(2*pi*R*C) within 0.3%`,
    );
    assert(
      Math.abs(
        bodeResponse(rc.numerator, rc.denominator, rc.bandwidthHz).magnitudeDb -
          -3,
      ) < 1e-8,
    );
    assert.equal(rc.phaseCrossoverHz, null);
    assert.equal(rc.gainMarginDb, null);

    // 6B. 3rd-Order Feedback Loop L(s) = K / (s + 1)^3 = K / (s^3 + 3 s^2 + 3 s + 1)
    // Resolved live from worksheet symbols ["@k_loop"] and ["@a3", "@a2", "@a1", 1]
    const loopRes = runUnifiedStudy(page, {
      bode: {
        numerator: ["@k_loop"],
        denominator: ["@a3", "@a2", "@a1", 1],
        fMinHz: 0.01,
        fMaxHz: 10,
        points: 250,
      },
    }).bode;

    // Analytical stability margins for K = 4:
    //   DC gain = 20 log10(4) = 12.0411998 dB
    //   w_gc = sqrt(4^(2/3) - 1), f_gc = w_gc / (2*pi)
    //   PM = 180 - 3 * atan(w_gc) * 180 / pi ≈ +27.136 deg
    //   w_pc = sqrt(3), f_pc = sqrt(3) / (2*pi)
    //   GM = -20 log10(4 / 8) = +6.0205999 dB
    const wGc4 = Math.sqrt(Math.pow(4, 2 / 3) - 1);
    const fGc4 = wGc4 / (2 * Math.PI);
    const pm4 = 180 - (3 * Math.atan(wGc4) * 180) / Math.PI;
    const fPc = Math.sqrt(3) / (2 * Math.PI);
    const gm4 = 20 * Math.log10(8 / 4);

    assert(Math.abs(loopRes.dcGainDb - 20 * Math.log10(4)) < 1e-10);
    assert(Math.abs(loopRes.gainCrossoverHz - fGc4) < 1e-8);
    assert(Math.abs(loopRes.phaseMarginDeg - pm4) < 1e-6);
    assert(Math.abs(loopRes.phaseCrossoverHz - fPc) < 1e-8);
    assert(Math.abs(loopRes.gainMarginDb - gm4) < 1e-6);
    // Unwrapped phase must be strictly decreasing past -180 deg (no +180 wrap jump!)
    assert(loopRes.points[loopRes.points.length - 1].phaseDeg < -240);

    // 6C. Unstable 3rd-Order Feedback Loop L(s) = 10 / (s + 1)^3 -> negative PM & negative GM!
    const unstable = runUnifiedStudy(page, {
      bode: {
        numerator: [10],
        denominator: [1, 3, 3, 1],
        fMinHz: 0.01,
        fMaxHz: 10,
        points: 200,
      },
    }).bode;
    const wGc10 = Math.sqrt(Math.pow(10, 2 / 3) - 1);
    const pm10 = 180 - (3 * Math.atan(wGc10) * 180) / Math.PI;
    const gm10 = 20 * Math.log10(8 / 10);
    assert(pm10 < 0 && gm10 < 0);
    assert(Math.abs(unstable.gainCrossoverHz - wGc10 / (2 * Math.PI)) < 1e-8);
    assert(Math.abs(unstable.phaseMarginDeg - pm10) < 1e-6);
    assert(Math.abs(unstable.phaseCrossoverHz - fPc) < 1e-8);
    assert(Math.abs(unstable.gainMarginDb - gm10) < 1e-6);

    // 6D. 2nd-Order Integrator + Lag L(s) = 2 / (s * (0.5 s + 1)) = 2 / (0.5 s^2 + s + 0)
    // Pole at origin => dcGainDb = null, bandwidthHz = null, exact PM > 0, no phase crossover
    const intLoop = runUnifiedStudy(page, {
      bode: {
        numerator: [2],
        denominator: [0.5, 1, 0],
        fMinHz: 0.01,
        fMaxHz: 20,
        points: 200,
      },
    }).bode;
    // |L(jw)| = 2 / (w * sqrt(0.25 w^2 + 1)) = 1 => 0.25 w^4 + w^2 - 4 = 0 => w^2 = 2*(sqrt(5) - 1)
    const wGcInt = Math.sqrt(2 * (Math.sqrt(5) - 1));
    const pmInt = 90 - (Math.atan(0.5 * wGcInt) * 180) / Math.PI;
    assert.equal(intLoop.dcGainDb, null);
    assert.equal(intLoop.bandwidthHz, null);
    assert(Math.abs(intLoop.gainCrossoverHz - wGcInt / (2 * Math.PI)) < 1e-8);
    assert(Math.abs(intLoop.phaseMarginDeg - pmInt) < 1e-6);
    assert.equal(intLoop.phaseCrossoverHz, null);
    assert.equal(intLoop.gainMarginDb, null);

    // 6E. Bode validation rejects malformed inputs
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          bode: { numerator: [1], denominator: [0, 0], fMinHz: 1, fMaxHz: 10 },
        }),
      /non-zero/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          bode: { numerator: [1], denominator: [1, 1], fMinHz: 0, fMaxHz: 10 },
        }),
      /strictly positive/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          bode: {
            numerator: [1],
            denominator: [1, 1],
            fMinHz: 100,
            fMaxHz: 10,
          },
        }),
      /greater than bode\.fMinHz/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          bode: {
            numerator: ["@no_such_symbol"],
            denominator: [1, 1],
            fMinHz: 1,
            fMaxHz: 100,
          },
        }),
      /Unresolved symbol reference/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          bode: {
            numerator: [1],
            denominator: [1, 1],
            fMinHz: 1,
            fMaxHz: 100,
            bogusKey: 1,
          },
        }),
      /Unknown key\(s\) in bode/,
    );
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 7. WAVE-1 FIRST-PRINCIPLES ENGINES VIA UNIFIED STUDY
//    (acausal, uncertainty, rbdo, radar, topologies, assimilate, conservation)
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "Wave-1 First-Principles Thermal Power Stage"

input i_load = 20 A
input r_on = 15 mOhm
input t_amb = 25 K
input r_th = 1.1 K/W
input k_mass = 0.2 kg

subsystem cooling "Cooling Architecture" {
  input fin_factor = 1.0
  eq r_eff = r_th / fin_factor
  eq m_sink = 0.2 kg + k_mass * fin_factor

  variant passive "Passive Sink" active {
    eq fin_factor = 1.0
  }
  variant forced "Forced Air" {
    eq fin_factor = 1.8
  }
}

eq p_loss = i_load^2 * r_on
eq t_j = t_amb + p_loss * r_eff
eq cost = 20 + 80 * (m_sink / (1 kg))

check t_j <= 35 K
check m_sink <= 0.9 kg
`);

  try {
    const page = session.state;

    // 7A. Acausal inversion: pin target t_j = 31 K and unpin r_th -> solve exact r_th & sensitivities!
    // Nominal: p_loss = 400 * 0.015 = 6 W, fin_factor = 1.0 -> t_j = 25 + 6 * r_th = 31 => r_th = 1.0 K/W
    const acausalStudy = runUnifiedStudy(page, {
      acausal: {
        pinned: {
          "@t_j": { value: 31, unit: "K" },
        },
        unpin: ["@r_th"],
        initialGuesses: { "@r_th": 1.2 },
        computeSensitivities: true,
      },
    });
    assert.deepEqual(acausalStudy.operations, ["acausal"]);
    assert.equal(acausalStudy.acausal.converged, true);
    assert.equal(acausalStudy.acausal.status, "solved");
    assert(
      Math.abs(acausalStudy.acausal.values.r_th.value - 1.0) < 1e-6,
      `Expected acausal r_th = 1.0 K/W, got ${acausalStudy.acausal.values.r_th.value}`,
    );
    assert(
      Math.abs(acausalStudy.acausal.sensitivities.r_th.t_j - 1 / 6) < 1e-5,
      "Expected dr_th/dt_j = 1/p_loss = 1/6",
    );

    // 7B. Compiled Uncertainty Propagation (FOSM + Affine + Cpk)
    const uncStudy = runUnifiedStudy(page, {
      uncertainty: {
        inputs: [
          { id: "@i_load", sigmaPct: 5, distribution: "normal" },
          { id: "@r_on", halfWidthPct: 6, distribution: "uniform" },
          { id: "@r_th", sigmaPct: 4, distribution: "normal" },
        ],
        outputIds: ["@p_loss", "@t_j"],
        targetYieldPct: 99.73,
        includeGeometry: false,
        includeTransient: false,
        allScenarios: false,
      },
    });
    assert.deepEqual(uncStudy.operations, ["uncertainty"]);
    const unc = uncStudy.uncertainty;
    assert.equal(unc.outputs.length, 2);
    const tjSummary = unc.outputs.find((o) => o.id === symbols.t_j);
    assert.ok(tjSummary);
    assert(Math.abs(tjSummary.nominal - 31.6) < 1e-6);
    assert(tjSummary.sigma > 0 && Number.isFinite(tjSummary.sigma));
    assert(tjSummary.intervalHigh > tjSummary.nominal);
    assert(tjSummary.intervalLow < tjSummary.nominal);
    assert(unc.gates.length >= 2);
    assert(Number.isFinite(unc.minCpk));

    // 7C. Reliability-Based Design Optimization (RBDO) with MC verification
    const rbdoStudy = runUnifiedStudy(page, {
      rbdo: {
        uncertainties: [
          { id: "@i_load", sigmaPct: 8, distribution: "normal" },
          { id: "@r_on", sigmaPct: 5, distribution: "normal" },
        ],
        designInputs: ["@r_th"],
        bounds: { "@r_th": [0.2, 2.0] },
        objectiveId: "@m_sink",
        objectiveMode: "min",
        targetYieldPct: 99.73,
        includeGeometry: false,
        includeTransient: false,
        allScenarios: false,
        mcSamples: 200,
        mcSeed: 77,
      },
    });
    assert.deepEqual(rbdoStudy.operations, ["rbdo"]);
    const rbdo = rbdoStudy.rbdo;
    assert(
      rbdo.status === "solved" || rbdo.status === "already-reliable",
      `Unexpected RBDO status: ${rbdo.status}`,
    );
    assert.equal(rbdo.solved, true);
    assert(
      rbdo.after.minCpk >= 0.98,
      `Expected after minCpk >= 1, got ${rbdo.after.minCpk}`,
    );
    assert.equal(rbdo.monteCarlo.samples, 200);
    assert(rbdo.monteCarlo.empiricalYieldPct >= 97);

    // 7D. Breakthrough Radar (KKT shadow prices & technology lever sensitivities)
    const radarStudy = runUnifiedStudy(page, {
      radar: {
        objective: "@m_sink",
        objectiveMode: "min",
        designInputs: ["@fin_factor"],
        technologyParameters: ["@r_on", "@i_load"],
        includeGeometry: false,
        includeTransient: false,
        allScenarios: false,
      },
    });
    assert.deepEqual(radarStudy.operations, ["radar"]);
    const radar = radarStudy.radar;
    assert.equal(radar.feasible, true);
    assert(radar.constraintShadowPrices.length >= 1);
    assert(radar.technologyLevers.length === 2);
    assert(
      typeof radar.topBottleneck === "string" && radar.topBottleneck.length > 0,
    );

    // 7E. Multi-Topology Architecture Synthesis + Regime Crossover Sweep
    const coolingModelId = page.models[0].id;
    const topoStudy = runUnifiedStudy(page, {
      topologies: {
        slots: [
          {
            id: "cooling",
            name: "Cooling Mode",
            options: [
              {
                id: "passive",
                label: "Passive Sink",
                modelId: coolingModelId,
                variantId: "passive",
              },
              {
                id: "forced",
                label: "Forced Air",
                modelId: coolingModelId,
                variantId: "forced",
              },
            ],
          },
          {
            id: "mosfet",
            name: "MOSFET Class",
            options: [
              { id: "si", label: "Si MOSFET", overrides: { "@r_on": 0.018 } },
              { id: "sic", label: "SiC MOSFET", overrides: { "@r_on": 0.008 } },
            ],
          },
        ],
        rules: [
          {
            kind: "excludes",
            ifSlot: "cooling",
            ifOption: "passive",
            targetSlot: "mosfet",
            targetOption: "si",
          },
        ],
        objective: "@cost",
        objectiveMode: "min",
        secondary: "@t_j",
        secondaryMode: "min",
        optimizeContinuous: false,
        includeGeometry: false,
        includeTransient: false,
        allScenarios: false,
        crossoverSweep: {
          parameter: "@i_load",
          low: 15,
          high: 35,
          steps: 9,
        },
      },
    });
    assert.deepEqual(topoStudy.operations, ["topologies"]);
    const topo = topoStudy.topologies;
    assert.equal(topo.totalCombinations, 4);
    assert.equal(topo.prunedByRules, 1);
    assert.equal(topo.evaluatedCount, 3);
    assert(topo.feasibleCount >= 1);
    assert(topo.paretoFrontier.length >= 1);
    assert.ok(topo.crossover);
    assert.equal(topo.crossover.samples.length, 9);

    // 7F. Bayesian Parameter Assimilation & Missing-Physics Discrepancy Detection
    // True r_on = 0.020 ohm, true r_th = 1.4 K/W; priors centered at nominal (0.015, 1.1)
    const obsCurrents = [10, 15, 20, 25, 30, 35];
    const observations = obsCurrents.map((cur) => ({
      inputs: { "@i_load": cur },
      observed: 25 + cur * cur * 0.02 * 1.4,
      measurementSigma: 0.05,
    }));
    const assimStudy = runUnifiedStudy(page, {
      assimilate: {
        outputId: "@t_j",
        parameters: [
          { id: "@r_th", priorMean: 1.1, priorSigma: 0.8, low: 0.1 },
        ],
        observations: obsCurrents.map((cur) => ({
          inputs: { "@i_load": cur },
          observed: 25 + cur * cur * 0.015 * 1.45,
          measurementSigma: 0.05,
        })),
      },
    });
    assert.deepEqual(assimStudy.operations, ["assimilate"]);
    const assim = assimStudy.assimilate;
    assert.equal(assim.converged, true);
    assert.equal(assim.observationCount, observations.length);
    assert(
      Math.abs(assim.posteriors[0].posteriorMean - 1.45) < 0.02,
      `Expected posterior r_th ≈ 1.45, got ${assim.posteriors[0].posteriorMean}`,
    );
    assert(assim.posteriorRmse < assim.priorRmse);
    assert.equal(assim.discrepancy.structuralErrorDetected, false);

    // 7G. Typed Physical Conservation Network (Bond-Graph / MNA)
    const consStudy = runUnifiedStudy(page, {
      conservation: {
        id: "thermal_divider",
        name: "Thermal Series Divider",
        components: [
          {
            id: "heater",
            kind: "flow-source",
            value: 100,
            ports: [{ id: "out", domain: "thermal" }],
          },
          {
            id: "r_tim",
            kind: "resistor",
            resistance: 0.2,
            ports: [
              { id: "a", domain: "thermal" },
              { id: "b", domain: "thermal" },
            ],
          },
          {
            id: "r_sink",
            kind: "resistor",
            resistance: 0.8,
            ports: [
              { id: "a", domain: "thermal" },
              { id: "b", domain: "thermal" },
            ],
          },
          {
            id: "amb",
            kind: "ground",
            referenceValue: 300,
            ports: [{ id: "gnd", domain: "thermal" }],
          },
        ],
        connections: [
          { from: "heater.out", to: "r_tim.a" },
          { from: "r_tim.b", to: "r_sink.a" },
          { from: "r_sink.b", to: "amb.gnd" },
        ],
      },
    });
    assert.deepEqual(consStudy.operations, ["conservation"]);
    const cons = consStudy.conservation;
    assert(cons.maxFlowResidual < 1e-10);
    assert(cons.effortLawMaxResidual < 1e-10);
    // T_junction = 300 + 100 * (0.2 + 0.8) = 400 K; T_mid = 300 + 100 * 0.8 = 380 K
    assert(Math.abs(cons.ports["heater.out"].effort - 400) < 1e-9);
    assert(Math.abs(cons.ports["r_sink.a"].effort - 380) < 1e-9);
    assert(cons.synthesizedEquations.length > 0);

    // 7H. Strict validation rejects unknown keys across all 7 new operations
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          acausal: { pinned: { "@t_j": 31 }, extraKey: 1 },
        }),
      /Unknown key\(s\) in acausal/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          uncertainty: {
            inputs: [{ id: "@i_load", sigmaPct: 5 }],
            extraKey: 1,
          },
        }),
      /Unknown key\(s\) in uncertainty/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          rbdo: {
            uncertainties: [{ id: "@i_load", sigmaPct: 5 }],
            extraKey: 1,
          },
        }),
      /Unknown key\(s\) in rbdo/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          radar: { objective: "@m_sink", objectiveMode: "min", extraKey: 1 },
        }),
      /Unknown key\(s\) in radar/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          topologies: {
            slots: [{ id: "s", name: "S", options: [{ id: "a", label: "A" }] }],
            objective: "@cost",
            objectiveMode: "min",
            extraKey: 1,
          },
        }),
      /Unknown key\(s\) in topologies/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          assimilate: {
            outputId: "@t_j",
            parameters: [{ id: "@r_th", priorSigma: 0.5 }],
            extraKey: 1,
          },
        }),
      /Unknown key\(s\) in assimilate/,
    );
    assert.throws(
      () =>
        runUnifiedStudy(page, {
          conservation: {
            id: "c",
            name: "C",
            components: [
              {
                id: "g",
                kind: "ground",
                ports: [{ id: "p", domain: "thermal" }],
              },
            ],
            connections: [],
            extraKey: 1,
          },
        }),
      /Unknown key\(s\) in conservation/,
    );
  } finally {
    session.dispose();
  }
}

console.log(
  "UnifiedStudy facade (gates, levers, solve, IIS, closures, pareto, yield, bom, variants, bode, acausal, uncertainty, rbdo, radar, topologies, assimilate, conservation) and Wave-1 LiveView schemas pass.",
);
