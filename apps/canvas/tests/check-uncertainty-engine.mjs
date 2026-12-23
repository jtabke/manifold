import assert from "node:assert/strict";
import { buildPageFromDsl } from "../src/regions/systemDsl.ts";
import {
  normalCdf,
  normalInvCdf,
  parseToleranceAnnotation,
  propagateUncertainty,
  solveReliableDesign,
} from "../src/regions/uncertaintyEngine.ts";

// ============================================================================
// TEST 1: Analytical FOSM + Affine Arithmetic on P = I^2 * R
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "Joule Heating FOSM Verification"

input I = 10 A
input R = 5 ohm
eq P = I^2 * R
check P <= 550 W
`);
  const page = session.state;

  // Test with @symbol references and explicit 1σ = halfWidth (interval/tolerance parity: ±2% and ±4%)
  const res = propagateUncertainty(
    page,
    [
      { id: "@I", sigmaPct: 2, halfWidthPct: 2 },
      { id: "@R", sigmaPct: 4, halfWidthPct: 4 },
    ],
    { outputIds: ["@P"] },
  );

  assert.equal(
    res.compiled,
    true,
    "P = I^2 * R DAG must compile to Float64 kernel",
  );
  assert.ok(
    res.elapsedMs < 25,
    `Expected fast compiled propagation (<25ms), got ${res.elapsedMs.toFixed(3)}ms`,
  );
  assert.equal(res.outputs.length, 1);

  const pOut = res.outputs[0];
  assert.equal(pOut.id, symbols.P);
  assert.equal(pOut.name, "P");
  assert.ok(
    Math.abs(pOut.nominal - 500) < 1e-9,
    `Expected P=500, got ${pOut.nominal}`,
  );

  // Exact analytical FOSM: sigma_P / P = sqrt((2 * 0.02)^2 + (0.04)^2) = sqrt(0.0032) = 5.656854249...%
  const expectedRelSigmaPct = Math.sqrt(0.0032) * 100;
  const expectedSigma = 500 * Math.sqrt(0.0032);
  assert.ok(
    Math.abs(pOut.relSigmaPct - expectedRelSigmaPct) < 1e-9,
    `Expected relSigmaPct=${expectedRelSigmaPct}, got ${pOut.relSigmaPct}`,
  );
  assert.ok(
    Math.abs(pOut.sigma - expectedSigma) < 1e-9,
    `Expected sigma=${expectedSigma}, got ${pOut.sigma}`,
  );

  // Exact variance shares: 50% I, 50% R (sum = 100%)
  assert.equal(pOut.varianceBreakdown.length, 2);
  const shareI = pOut.varianceBreakdown.find((v) => v.inputId === symbols.I);
  const shareR = pOut.varianceBreakdown.find((v) => v.inputId === symbols.R);
  assert.ok(shareI && shareR);
  assert.ok(
    Math.abs(shareI.varianceSharePct - 50) < 1e-9,
    `Expected 50% share for I, got ${shareI.varianceSharePct}`,
  );
  assert.ok(
    Math.abs(shareR.varianceSharePct - 50) < 1e-9,
    `Expected 50% share for R, got ${shareR.varianceSharePct}`,
  );
  assert.ok(Math.abs(shareI.sensitivity - 100) < 1e-9, "∂P/∂I = 2*I*R = 100");
  assert.ok(Math.abs(shareR.sensitivity - 100) < 1e-9, "∂P/∂R = I^2 = 100");

  // Exact Affine Arithmetic worst-case: ±(2*2% + 1*4%) = ±8% => [460, 540] W
  assert.ok(
    Math.abs(pOut.intervalLow - 460) < 1e-9,
    `Expected intervalLow=460, got ${pOut.intervalLow}`,
  );
  assert.ok(
    Math.abs(pOut.intervalHigh - 540) < 1e-9,
    `Expected intervalHigh=540, got ${pOut.intervalHigh}`,
  );

  // Verify gate summary for `check P <= 550 W`
  assert.equal(res.gates.length, 1);
  const gate = res.gates[0];
  assert.equal(gate.domain, "worksheet");
  assert.ok(Math.abs(gate.nominalMargin - 50) < 1e-9);
  assert.ok(Math.abs(gate.marginSigma - expectedSigma) < 1e-9);
  assert.ok(Math.abs(gate.worstCaseMargin - 10) < 1e-9, "550 - 540 = 10 W");
  assert.ok(
    Math.abs(gate.passProbability - normalCdf(50 / expectedSigma)) < 1e-9,
  );
  assert.ok(Math.abs(gate.cpk - 50 / (3 * expectedSigma)) < 1e-9);
  assert.equal(res.limitingGateId, gate.id);

  // Verify distribution defaults:
  // 1) uniform with halfWidth => sigma = halfWidth / sqrt(3)
  // 2) normal with sigma => 3σ half-width = 3 * sigma
  const resUniform = propagateUncertainty(
    page,
    [{ id: symbols.R, halfWidthPct: 6, distribution: "uniform" }],
    { outputIds: [symbols.P] },
  );
  const uOut = resUniform.outputs[0];
  const expectedUniformSigma = 100 * ((0.06 * 5) / Math.sqrt(3));
  assert.ok(
    Math.abs(uOut.sigma - expectedUniformSigma) < 1e-9,
    `Uniform sigma mismatch: expected ${expectedUniformSigma}, got ${uOut.sigma}`,
  );
  assert.ok(
    Math.abs(uOut.intervalHigh - uOut.nominal - 30) < 1e-9,
    "Uniform ±6% on R => ±30 W affine half-width",
  );

  const resNormal = propagateUncertainty(
    page,
    [{ id: "@R", sigmaPct: 2, distribution: "normal" }],
    { outputIds: ["@P"] },
  );
  const nOut = resNormal.outputs[0];
  assert.ok(
    Math.abs(nOut.sigma - 10) < 1e-9,
    "Normal 2% 1σ on R=5 => sigma_R=0.1 => sigma_P=10 W",
  );
  assert.ok(
    Math.abs(nOut.intervalHigh - nOut.nominal - 30) < 1e-9,
    "Normal 3σ half-width = 3 * 10 = 30 W",
  );

  console.log(
    `[PASS] Test 1: Analytical FOSM & Affine Arithmetic (P = I^2*R, elapsed=${res.elapsedMs.toFixed(3)}ms)`,
  );
}

// ============================================================================
// TEST 2: normalCdf / normalInvCdf Accuracy (<1e-7) + parseToleranceAnnotation
// ============================================================================
{
  // Known reference quantiles
  assert.equal(normalCdf(0), 0.5);
  assert.equal(normalInvCdf(0.5), 0);
  assert.ok(Math.abs(normalCdf(1.959963984540054) - 0.975) < 1e-12);
  assert.ok(Math.abs(normalCdf(-1.959963984540054) - 0.025) < 1e-12);
  assert.ok(Math.abs(normalCdf(3) - 0.9986501019683699) < 1e-12);
  assert.ok(Math.abs(normalCdf(-3) - 0.001349898031630093) < 1e-12);
  assert.ok(Math.abs(normalCdf(5) - 0.9999997133484281) < 1e-12);

  // Round-trip accuracy < 1e-7 across wide z and p ranges
  const zGrid = [
    -5.5, -4, -3, -2, -1, -0.5, -0.01, 0, 0.01, 0.5, 1, 2, 3, 4, 5.5,
  ];
  for (const z of zGrid) {
    const p = normalCdf(z);
    const zBack = normalInvCdf(p);
    assert.ok(
      Math.abs(zBack - z) < 1e-7,
      `Round-trip z=${z} -> p=${p} -> zBack=${zBack} (err=${Math.abs(zBack - z)})`,
    );
  }

  const pGrid = [
    1e-7,
    1e-5,
    1e-3,
    0.01,
    0.1,
    0.25,
    0.5,
    0.75,
    0.9,
    0.99,
    0.9973,
    0.999,
    1 - 1e-6,
  ];
  for (const p of pGrid) {
    const z = normalInvCdf(p);
    const pBack = normalCdf(z);
    assert.ok(
      Math.abs(pBack - p) < 1e-7,
      `Round-trip p=${p} -> z=${z} -> pBack=${pBack} (err=${Math.abs(pBack - p)})`,
    );
  }

  // Tolerance annotation parsing: +- and ±, % and absolute units, scientific notation guard
  const t1 = parseToleranceAnnotation("10 mOhm +- 5%");
  assert.equal(t1.baseText, "10 mOhm");
  assert.equal(t1.halfWidthPct, 5);
  assert.ok(Math.abs(t1.sigmaPct - 5 / Math.sqrt(3)) < 1e-12);

  const t2 = parseToleranceAnnotation("10 mOhm ± 5%");
  assert.equal(t2.baseText, "10 mOhm");
  assert.equal(t2.halfWidthPct, 5);

  const t3 = parseToleranceAnnotation("25 °C +- 3 K");
  assert.equal(t3.baseText, "25 °C");
  assert.ok(Math.abs(t3.halfWidth - 3) < 1e-12);
  assert.equal(t3.unit, "K");

  const t4 = parseToleranceAnnotation("1.5 mm ± 0.05 mm");
  assert.equal(t4.baseText, "1.5 mm");
  assert.ok(
    Math.abs(t4.halfWidth - 5e-5) < 1e-12,
    `Expected 5e-5 m, got ${t4.halfWidth}`,
  );
  assert.equal(t4.unit, "mm");

  const t5 = parseToleranceAnnotation("R = 10 mOhm ± 2% (1σ)");
  assert.equal(t5.baseText, "R = 10 mOhm");
  assert.equal(t5.sigmaPct, 2);
  assert.equal(t5.halfWidthPct, 6);
  assert.equal(t5.distribution, "normal");

  const tPlain = parseToleranceAnnotation("x = 1.5e-3 m");
  assert.equal(tPlain.baseText, "x = 1.5e-3 m");
  assert.equal(tPlain.sigmaPct, undefined);
  assert.equal(tPlain.halfWidth, undefined);

  console.log(
    "[PASS] Test 2: normalCdf/normalInvCdf (<1e-7 round-trip) & parseToleranceAnnotation",
  );
}

// ============================================================================
// TEST 3: RBDO Cliff Recovery (50% Yield Cliff -> >=99.7% Analytical & >=99% MC)
// ============================================================================
{
  // Cantilever beam sizing right on the deterministic stress cliff:
  //   sigma_bend = 6 * F * L / (b * h^2) <= sigma_allow
  // At F = 500 N, L = 0.5 m, b = 15 mm, h = 22.360679775 mm:
  //   sigma_bend = 6 * 500 * 0.5 / (0.015 * 0.022360679775^2) = 200.000 MPa === sigma_allow!
  // Starting at this deterministic optimum gives a 50% yield cliff (Cpk ≈ 0)!
  const { session, symbols } = buildPageFromDsl(`
workspace "Cantilever Beam RBDO Cliff Recovery"

input F = 500 N
input L = 0.5 m
input b = 15 mm
input h = 22.360679775 mm
input sigma_allow = 200 MPa

eq area = b * h
eq stress = 6 * F * L / (b * h^2)
check stress <= sigma_allow
`);
  const page = session.state;

  const rbdo = solveReliableDesign(page, {
    uncertainties: [
      { id: "@F", sigmaPct: 5, distribution: "normal" },
      { id: "@h", sigmaPct: 2, distribution: "normal" },
      { id: "@sigma_allow", sigmaPct: 3, distribution: "normal" },
    ],
    designInputs: ["@b", "@h"],
    bounds: {
      "@b": [0.012, 0.025],
      "@h": [0.015, 0.05],
    },
    objectiveId: "@area",
    objectiveMode: "min",
    targetYieldPct: 99.7,
    mcSamples: 500,
    mcSeed: 20260401,
  });

  // 1. Confirm baseline was indeed on the 50% yield cliff (Cpk ≈ 0)
  const beforeGate = rbdo.before.gates[0];
  assert.ok(
    Math.abs(beforeGate.passPct - 50) < 0.5,
    `Expected baseline ~50% cliff, got ${beforeGate.passPct.toFixed(2)}%`,
  );
  assert.ok(
    Math.abs(beforeGate.cpk) < 0.05,
    `Expected baseline Cpk ≈ 0, got ${beforeGate.cpk.toFixed(3)}`,
  );

  // 2. Confirm RBDO converged to reliable design
  assert.equal(
    rbdo.solved,
    true,
    `Expected RBDO solved=true, got status=${rbdo.status}`,
  );
  assert.equal(rbdo.status, "solved");

  const afterGate = rbdo.after.gates[0];
  assert.ok(
    afterGate.passPct >= 99.5,
    `Expected analytical gate yield >= 99.5%, got ${afterGate.passPct.toFixed(3)}%`,
  );
  assert.ok(
    rbdo.after.overallPassPctApprox >= 99.5,
    `Expected analytical system yield >= 99.5%, got ${rbdo.after.overallPassPctApprox.toFixed(3)}%`,
  );
  assert.ok(
    rbdo.monteCarlo.samples === 500,
    `Expected 500 MC verification draws, got ${rbdo.monteCarlo.samples}`,
  );
  assert.ok(
    rbdo.monteCarlo.empiricalYieldPct >= 99.0,
    `Expected independent 500-draw MC yield >= 99.0%, got ${rbdo.monteCarlo.empiricalYieldPct.toFixed(2)}%`,
  );

  // 3. Verify near-optimality: because stress ~ 1/(b*h^2) while area = b*h,
  // minimizing area subject to b*h^2 >= const drives b to its lower bound (12 mm)
  // and raises h to carry the moment with minimum area!
  const bSolved = rbdo.inputs[symbols.b];
  const hSolved = rbdo.inputs[symbols.h];
  const areaSolved = rbdo.objectiveAfter;
  assert.ok(
    bSolved <= 0.013,
    `Optimizer should reduce width b toward lower bound 12 mm to minimize area; got ${(bSolved * 1000).toFixed(2)} mm`,
  );

  // Compute exact analytical minimum area at b = 12 mm where margin - z_target * sigma_m = 0:
  // stress(h) = 1500 / (0.012 * h^2); relative sigma of stress = sqrt(0.05^2 + (2*0.02)^2) = sqrt(0.0041) ≈ 6.4031%
  // margin = 200e6 - stress, sigma_m = sqrt((0.03*200e6)^2 + (sqrt(0.0041)*stress)^2)
  // Solving 200e6 - s = z * sqrt(36e12 + 0.0041 * s^2) at z = normalInvCdf(0.997) ≈ 2.7478 gives s ≈ 162.8 MPa
  const zExact = normalInvCdf(0.997);
  let loS = 1e6;
  let hiS = 200e6;
  for (let k = 0; k < 60; k++) {
    const mid = 0.5 * (loS + hiS);
    const sig = Math.sqrt((0.03 * 200e6) ** 2 + 0.0041 * mid * mid);
    if (200e6 - mid >= zExact * sig) loS = mid;
    else hiS = mid;
  }
  const hOptExact = Math.sqrt((6 * 500 * 0.5) / (0.012 * loS));
  const areaOptExact = 0.012 * hOptExact;
  const optimalityGapPct = ((areaSolved - areaOptExact) / areaOptExact) * 100;
  assert.ok(
    optimalityGapPct >= -0.5 && optimalityGapPct <= 4.0,
    `Expected near-optimal area within 4% of analytical optimum (${(areaOptExact * 1e6).toFixed(2)} mm^2), got ${(areaSolved * 1e6).toFixed(2)} mm^2 (gap=${optimalityGapPct.toFixed(2)}%)`,
  );

  console.log(
    `[PASS] Test 3: RBDO Cliff Recovery (before=${beforeGate.passPct.toFixed(1)}% -> FOSM=${afterGate.passPct.toFixed(2)}%, MC=${rbdo.monteCarlo.empiricalYieldPct.toFixed(1)}%, gap=${optimalityGapPct.toFixed(2)}%, b=${(bSolved * 1000).toFixed(2)}mm, h=${(hSolved * 1000).toFixed(2)}mm, elapsed=${rbdo.elapsedMs.toFixed(1)}ms)`,
  );
}

// ============================================================================
// TEST 4: Multi-Gate Thermal RBDO + Validation / Invalid Request Rejection
// ============================================================================
{
  const { session } = buildPageFromDsl(`
workspace "Thermal Sink Multi-Gate RBDO"

input p_loss = 80 W
input t_amb = 40 K
input r_th = 0.75 K/W
eq t_j = t_amb + p_loss * r_th
eq mass = 0.2 kg + 0.4 kg / (r_th * (1 W/K))

check t_j <= 100 K
check mass <= 1.2 kg
`);
  const page = session.state;

  // Baseline: t_j = 40 + 80 * 0.75 = 100 K (50% cliff on thermal gate!)
  const res = solveReliableDesign(page, {
    uncertainties: [
      { id: "@p_loss", sigmaPct: 5, distribution: "normal" },
      { id: "@t_amb", sigmaAbs: 2, distribution: "normal" },
    ],
    designInputs: ["@r_th"],
    objectiveId: "@mass",
    objectiveMode: "min",
    // Default targetYieldPct (99.73% -> 3σ, Cpk >= 1.0)
    mcSamples: 500,
    mcSeed: 42,
  });

  assert.equal(res.solved, true);
  assert.ok(
    res.after.minCpk >= 0.99,
    `Expected default RBDO minCpk >= 1.0, got ${res.after.minCpk.toFixed(3)}`,
  );
  assert.ok(res.after.overallPassPctApprox >= 99.73);
  assert.ok(res.monteCarlo.empiricalYieldPct >= 99.0);

  // Invalid request rejections
  assert.throws(
    () => propagateUncertainty(page, [{ id: "@nonexistent", sigmaPct: 5 }]),
    /Unresolved symbol/,
  );
  assert.throws(
    () => propagateUncertainty(page, [{ id: "@p_loss", sigmaPct: -2 }]),
    /non-negative finite/,
  );
  assert.throws(
    () =>
      propagateUncertainty(page, [
        { id: "@p_loss", sigmaPct: 2 },
        { id: "@p_loss", sigmaPct: 3 },
      ]),
    /Duplicate uncertainty/,
  );
  assert.throws(
    () =>
      solveReliableDesign(page, {
        uncertainties: [{ id: "@p_loss", sigmaPct: 5 }],
        targetYieldPct: 100,
      }),
    /targetYieldPct/,
  );

  console.log(
    `[PASS] Test 4: Thermal Multi-Gate RBDO (minCpk=${res.after.minCpk.toFixed(2)}, FOSM=${res.after.overallPassPctApprox.toFixed(2)}%, MC=${res.monteCarlo.empiricalYieldPct.toFixed(1)}%) & Input Validation`,
  );
}

// ============================================================================
// TEST 5: Multi-Domain Propagation (Worksheet + 2D Blueprint + Operating Corners)
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "Packaging Clearance & Thermal Corner Uncertainty"

input p_loss = 50 W
input t_amb = 25 K
input r_th = 1.0 K/W
input w_mod = 40 mm
input h_mod = 30 mm

eq t_j = t_amb + p_loss * r_th
check t_j <= 105 K

corner hot "Hot Ambient" {
  t_amb = 45 K
}
`);

  session.createLiveView({
    title: "Enclosure Packaging",
    width: 600,
    height: 360,
    columns: 1,
    panels: [
      {
        id: "bp-pack",
        title: "Chassis Clearance",
        kind: "blueprint",
        blueprint: {
          preset: "parametric",
          unitLabel: "mm",
          unitScale: 1000,
          envelope: { width: 80, height: 60, label: "Box" },
          shapes: [
            {
              id: "mod",
              label: "Module",
              kind: "rect",
              x: -10,
              y: 0,
              widthId: symbols.w_mod,
              heightId: symbols.h_mod,
              role: "part",
            },
            {
              id: "wall",
              label: "Shield",
              kind: "rect",
              x: 20,
              y: 0,
              width: 10,
              height: 40,
              role: "obstacle",
            },
          ],
          clearances: [
            {
              id: "clr-wall",
              label: "Module to Shield",
              aId: "mod",
              bId: "wall",
              minGap: 3,
            },
          ],
        },
      },
    ],
  });

  const page = session.state;
  const multi = propagateUncertainty(
    page,
    [
      { id: "@p_loss", sigmaPct: 5, distribution: "normal" },
      { id: "@w_mod", sigmaAbs: 0.0005, distribution: "normal" }, // 0.5 mm 1σ
    ],
    {
      outputIds: ["@t_j"],
      includeGeometry: true,
      includeTransient: false,
      allScenarios: true,
    },
  );

  // Should evaluate both worksheet corners (original + hot) and blueprint clearances
  const wsGates = multi.gates.filter((g) => g.domain === "worksheet");
  const geoGates = multi.gates.filter((g) => g.domain === "geometry");
  assert.equal(
    wsGates.length,
    2,
    "Expected 2 worksheet gates across 2 scenarios",
  );
  assert.ok(geoGates.length >= 1, "Expected >=1 geometry blueprint gate");

  // Clearance gate between mod (right edge = -10 + w_mod/2 = 10mm) and wall (left edge = 15mm):
  // gap = 5mm, minGap = 3mm => nominalMargin = 2mm; d(gap)/d(w_mod) = -0.5 => marginSigma = 0.25mm!
  const clrGate = geoGates.find((g) => g.label === "Module to Shield");
  assert.ok(clrGate, "Expected Module to Shield clearance gate");
  assert.ok(
    Math.abs(clrGate.nominalMargin - 2.0) < 1e-6,
    `Expected 2.0mm clearance margin, got ${clrGate.nominalMargin}`,
  );
  assert.ok(
    Math.abs(clrGate.marginSigma - 0.25) < 1e-3,
    `Expected ~0.25mm clearance sigma (0.5mm * 0.5), got ${clrGate.marginSigma}`,
  );
  assert.equal(clrGate.dominantDrivers[0]?.inputId, symbols.w_mod);

  // Hot corner thermal gate has tighter margin (105 - 95 = 10 K) than original (105 - 75 = 30 K)
  const hotCtx = page.contexts.find((c) => c.id !== "original");
  assert.ok(hotCtx, "Expected hot corner context");
  const hotWs = wsGates.find((g) => g.id.endsWith(`@${hotCtx.id}`));
  assert.ok(hotWs, "Expected hot corner worksheet gate");
  assert.ok(Math.abs(hotWs.nominalMargin - 10) < 1e-9);
  assert.ok(
    Math.abs(hotWs.marginSigma - 2.5) < 1e-9,
    "5% of 50W * 1 K/W = 2.5 K",
  );
  assert.equal(multi.limitingGateId, hotWs.id);

  console.log(
    `[PASS] Test 5: Multi-Domain Propagation (Worksheet corners + 2D Blueprint clearances, limiting=${multi.limitingGateId})`,
  );
}

// ============================================================================
// Test 6: Corners are included by default and scatter around their own values
// ============================================================================
{
  const { session } = buildPageFromDsl(`
workspace "Corner scatter"
input t_amb = 20 @role(environment)
input rise = 30 @role(decision) @bounds(5, 60)
eq t_j = t_amb + rise
check t_j <= 95
corner hot "Hot" {
  t_amb = 60
}
network rc "RC" {
  unit C
  ground amb ref:thermal ref @t_amb
  source q flow out:thermal value @rise
  resistor r a:thermal b:thermal R 1
  connect q.out -> r.a
  connect r.b -> amb.ref
  limit lim "Junction" q.out effort max 95
}
`);
  try {
    const page = session.state;
    const specs = [
      { id: "@t_amb", sigmaPct: 5 },
      { id: "@rise", sigmaAbs: 1 },
    ];
    const all = propagateUncertainty(page, specs);
    const hotId = page.contexts[1].id;
    const hot = (r, prefix) =>
      r.gates.find((g) => g.id.startsWith(prefix) && g.id.endsWith(hotId));
    for (const prefix of ["ws:", "net:"]) {
      const g = hot(all, prefix);
      assert.ok(g, `Expected a ${prefix} gate in the hot corner`);
      assert.ok(Math.abs(g.nominalMargin - 5) < 1e-6, `${g.nominalMargin}`);
      // 5% of the corner's 60, not of the original 20.
      assert.ok(
        Math.abs(g.marginSigma - Math.hypot(3, 1)) < 1e-3,
        `${prefix} sigma ${g.marginSigma}`,
      );
    }
    assert.equal(
      propagateUncertainty(page, specs, { allScenarios: false }).gates.length,
      2,
    );
    // The optimizer's own Monte Carlo must agree with its analytic result.
    const rbdo = solveReliableDesign(page, {
      uncertainties: specs,
      designInputs: ["@rise"],
      targetYieldPct: 95,
      mcSamples: 4000,
    });
    assert.equal(rbdo.solved, true);
    assert.ok(rbdo.inputs[Object.keys(rbdo.inputs)[0]] < 30);
    for (const g of rbdo.after.gates) {
      const drawn = rbdo.monteCarlo.perGateYieldPct[g.id];
      assert.ok(
        Math.abs(drawn - g.passPct) < 1.5,
        `${g.id}: drawn ${drawn}%, analytic ${g.passPct}%`,
      );
    }
  } finally {
    session.dispose();
  }
  console.log(
    "[PASS] Test 6: Corner scatter, network limits and RBDO agreement",
  );
}

console.log("All uncertaintyEngine checks passed!");
