import assert from "node:assert/strict";
import { same } from "../src/notebook/math.ts";
import {
  analyzeAcausalStructure,
  parseAcausalRelation,
  solveAcausalSystem,
  solvePageAcausal,
} from "../src/regions/acausalSolver.ts";
import { RegionSession } from "../src/regions/document.ts";

function assertClose(actual, expected, tol, label) {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual} (err = ${Math.abs(actual - expected)})`,
  );
}

// ============================================================================
// TEST 1: OHM + JOULE + THERMAL (FORWARD & INVERSE PINNING + SENSITIVITIES)
// ============================================================================
{
  const rels = [
    parseAcausalRelation("ohm", "V = I * R"),
    parseAcausalRelation("joule", "P = V * I"),
    parseAcausalRelation("thermal", "T_j - T_a = P * R_th"),
  ];

  assert.deepEqual(rels[0].variables, ["V", "I", "R"]);
  assert.deepEqual(rels[1].variables, ["P", "V", "I"]);
  assert.deepEqual(rels[2].variables, ["T_j", "T_a", "P", "R_th"]);

  // 1A. Forward solve: pin (V=48 V, R=2 ohm, T_a=25 °C, R_th=0.1 K/W) -> I, P, T_j
  const fwd = solveAcausalSystem(rels, {
    V: { value: 48, unit: "V" },
    R: { value: 2, unit: "ohm" },
    T_a: { value: 25, unit: "°C" },
    R_th: { value: 0.1, unit: "K/W" },
  });

  assert.equal(
    fwd.converged,
    true,
    `Forward failed: ${fwd.diagnostics.join("; ")}`,
  );
  assert.equal(fwd.status, "solved");
  assert.equal(fwd.structure.status, "square");
  assert.equal(fwd.structure.dof, 0);
  assert.equal(fwd.structure.blocks.length, 3);
  assert.ok(
    fwd.structure.blocks.every((b) => !b.coupled && b.equations.length === 1),
  );
  assert.ok(
    fwd.maxResidual < 1e-9,
    `Forward residual too large: ${fwd.maxResidual}`,
  );

  assertClose(fwd.values.I.value, 24, 1e-9, "Forward I");
  assert.ok(
    same(fwd.values.I.dimension, [0, 0, 0, 0, 1]),
    "I dimension must be A",
  );

  assertClose(fwd.values.P.value, 1152, 1e-9, "Forward P");
  assert.ok(
    same(fwd.values.P.dimension, [1, 2, -3, 0]),
    "P dimension must be W",
  );

  assertClose(fwd.values.T_j.value, 273.15 + 140.2, 1e-9, "Forward T_j (K)");
  assert.equal(
    fwd.values.T_j.absolute,
    true,
    "T_j must remain absolute temperature",
  );
  assert.ok(
    same(fwd.values.T_j.dimension, [0, 0, 0, 1]),
    "T_j dimension must be K",
  );

  // 1B. Inverse solve: pin (T_j=125 °C, V=48 V, T_a=25 °C, R_th=0.2 K/W) -> P, I, R
  const invPins = {
    T_j: { value: 125, unit: "°C" },
    V: { value: 48, unit: "V" },
    T_a: { value: 25, unit: "°C" },
    R_th: { value: 0.2, unit: "K/W" },
  };
  const inv = solveAcausalSystem(rels, invPins);

  assert.equal(
    inv.converged,
    true,
    `Inverse failed: ${inv.diagnostics.join("; ")}`,
  );
  assert.equal(inv.status, "solved");
  assert.equal(inv.structure.status, "square");
  assert.equal(inv.structure.dof, 0);
  assert.equal(inv.structure.blocks.length, 3);
  // BLT order must reverse causality: thermal (P) -> joule (I) -> ohm (R)
  assert.deepEqual(
    inv.structure.blocks.map((b) => b.equations[0]),
    ["thermal", "joule", "ohm"],
  );
  assert.ok(
    inv.maxResidual < 1e-9,
    `Inverse residual too large: ${inv.maxResidual}`,
  );

  assertClose(inv.values.P.value, 500, 1e-9, "Inverse P");
  assert.ok(same(inv.values.P.dimension, [1, 2, -3, 0]), "Inverse P dim W");

  assertClose(inv.values.I.value, 500 / 48, 1e-9, "Inverse I");
  assert.ok(same(inv.values.I.dimension, [0, 0, 0, 0, 1]), "Inverse I dim A");

  assertClose(inv.values.R.value, 4.608, 1e-9, "Inverse R");
  assert.ok(
    same(inv.values.R.dimension, [1, 2, -3, 0, -2]),
    "Inverse R dim ohm",
  );

  // Verify implicit sensitivity dR / dT_j against finite-difference re-solve to < 1e-5
  const epsT = 1e-4;
  const invPlus = solveAcausalSystem(
    rels,
    { ...invPins, T_j: { value: 125 + epsT, unit: "°C" } },
    { computeSensitivities: false },
  );
  const invMinus = solveAcausalSystem(
    rels,
    { ...invPins, T_j: { value: 125 - epsT, unit: "°C" } },
    { computeSensitivities: false },
  );
  assert.equal(invPlus.converged, true);
  assert.equal(invMinus.converged, true);
  const fdSens =
    (invPlus.values.R.value - invMinus.values.R.value) / (2 * epsT);
  const implicitSens = inv.sensitivities.R.T_j;
  const analyticalSens = -(48 * 48 * 0.2) / (100 * 100); // -0.04608 ohm/K

  assertClose(
    implicitSens,
    fdSens,
    1e-5,
    "dR/dT_j vs finite-difference re-solve",
  );
  assertClose(implicitSens, analyticalSens, 1e-7, "dR/dT_j vs analytical");

  // 1C. Arbitrary expressions on both sides: V^2 / R = P, F = m * a, 1/R_tot = 1/R1 + 1/R2
  const rPow = parseAcausalRelation("pow", "V^2 / R = P");
  const powSolved = solveAcausalSystem([rPow], {
    P: { value: 200, unit: "W" },
    R: { value: 8, unit: "ohm" },
  });
  assert.equal(powSolved.converged, true);
  assertClose(Math.abs(powSolved.values.V.value), 40, 1e-9, "V from V^2/R = P");
  assert.ok(same(powSolved.values.V.dimension, [1, 2, -3, 0, -1]), "V dim");

  const rNewton = parseAcausalRelation("newton", "F = m * a");
  assert.deepEqual(rNewton.variables, ["F", "m", "a"]);
  const newtonSolved = solveAcausalSystem([rNewton], {
    F: { value: 15, unit: "N" },
    a: { value: 3, unit: "m/s^2" },
  });
  assert.equal(newtonSolved.converged, true);
  assertClose(newtonSolved.values.m.value, 5, 1e-9, "m from F = m*a");
  assert.ok(same(newtonSolved.values.m.dimension, [1, 0, 0, 0]), "m dim kg");

  const rPar = parseAcausalRelation("par", "1/R_tot = 1/R1 + 1/R2");
  const parSolved = solveAcausalSystem([rPar], {
    R1: { value: 10, unit: "ohm" },
    R_tot: { value: 4, unit: "ohm" },
  });
  assert.equal(parSolved.converged, true);
  assertClose(
    parSolved.values.R2.value,
    20 / 3,
    1e-9,
    "R2 from 1/R_tot = 1/R1 + 1/R2",
  );
  assert.ok(
    same(parSolved.values.R2.dimension, [1, 2, -3, 0, -2]),
    "R2 dim ohm",
  );
}

// ============================================================================
// TEST 2: COUPLED 2x2 NONLINEAR ALGEBRAIC LOOP (BLT SCC OF SIZE 2)
// ============================================================================
{
  const rels = [
    parseAcausalRelation("circle", "x^2 + y^2 = 25"),
    parseAcausalRelation("hyperbola", "x * y = 12"),
  ];

  const struct = analyzeAcausalStructure(rels, []);
  assert.equal(struct.status, "square");
  assert.equal(struct.dof, 0);
  assert.equal(struct.blocks.length, 1);
  assert.equal(struct.blocks[0].coupled, true);
  assert.equal(struct.blocks[0].equations.length, 2);
  assert.equal(struct.blocks[0].variables.length, 2);

  const solved = solveAcausalSystem(rels, {});
  assert.equal(
    solved.converged,
    true,
    `Coupled 2x2 failed: ${solved.diagnostics.join("; ")}`,
  );
  assert.equal(solved.status, "solved");
  assert.ok(
    solved.maxResidual < 1e-9,
    `Coupled residual too large: ${solved.maxResidual}`,
  );

  const x = solved.values.x.value;
  const y = solved.values.y.value;
  const is34 = Math.abs(x - 3) < 1e-9 && Math.abs(y - 4) < 1e-9;
  const is43 = Math.abs(x - 4) < 1e-9 && Math.abs(y - 3) < 1e-9;
  assert.ok(
    is34 || is43,
    `Expected (3, 4) or (4, 3) to < 1e-9, got (${x}, ${y})`,
  );

  // Also verify recovery when caller passes a singular symmetric guess (x=1, y=1)
  const fromSingular = solveAcausalSystem(
    rels,
    {},
    { initialGuesses: { x: 1, y: 1 } },
  );
  assert.equal(fromSingular.converged, true);
  assert.ok(fromSingular.maxResidual < 1e-9);
  const xs = fromSingular.values.x.value;
  const ys = fromSingular.values.y.value;
  assert.ok(
    (Math.abs(Math.abs(xs) - 3) < 1e-9 && Math.abs(Math.abs(ys) - 4) < 1e-9) ||
      (Math.abs(Math.abs(xs) - 4) < 1e-9 && Math.abs(Math.abs(ys) - 3) < 1e-9),
    `Unexpected root from singular start: (${xs}, ${ys})`,
  );

  // Verify implicit sensitivities on a parameterized coupled 2x2 loop:
  // x^2 + y^2 = r2, x * y = p at (r2 = 25, p = 12)
  const paramLoop = [
    parseAcausalRelation("circle_p", "x^2 + y^2 = r2"),
    parseAcausalRelation("hyperbola_p", "x * y = p"),
  ];
  const loopSolved = solveAcausalSystem(
    paramLoop,
    { r2: 25, p: 12 },
    { initialGuesses: { x: 2.5, y: 4.5 } },
  );
  assert.equal(loopSolved.converged, true);
  assertClose(loopSolved.values.x.value, 3, 1e-9, "Parameterized loop x");
  assertClose(loopSolved.values.y.value, 4, 1e-9, "Parameterized loop y");
  const epsP = 1e-5;
  const loopPlus = solveAcausalSystem(
    paramLoop,
    { r2: 25 + epsP, p: 12 },
    { initialGuesses: { x: 3, y: 4 }, computeSensitivities: false },
  );
  const loopMinus = solveAcausalSystem(
    paramLoop,
    { r2: 25 - epsP, p: 12 },
    { initialGuesses: { x: 3, y: 4 }, computeSensitivities: false },
  );
  const fdDxDr2 =
    (loopPlus.values.x.value - loopMinus.values.x.value) / (2 * epsP);
  assertClose(
    loopSolved.sensitivities.x.r2,
    fdDxDr2,
    1e-6,
    "Coupled 2x2 dx/dr2 sensitivity",
  );
}

// ============================================================================
// TEST 3: UNDERDETERMINED, OVERDETERMINED & STRUCTURALLY SINGULAR SYSTEMS
// ============================================================================
{
  const rels = [
    parseAcausalRelation("ohm", "V = I * R"),
    parseAcausalRelation("joule", "P = V * I"),
  ];

  // 3A. Underdetermined: 2 eqs, 3 free vars (I, R, P) -> dof = +1
  const under = solveAcausalSystem(rels, { V: { value: 12, unit: "V" } });
  assert.equal(under.converged, false);
  assert.equal(under.status, "underdetermined");
  assert.equal(under.structure.status, "underdetermined");
  assert.equal(under.structure.dof, 1);
  assert.equal(under.structure.unmatchedVariables.length, 1);
  assert.equal(under.structure.unmatchedEquations.length, 0);
  assert.ok(
    under.diagnostics.length > 0 &&
      /underdetermined/i.test(under.diagnostics[0]),
  );

  // 3B. Overdetermined: 2 eqs, 1 free var (P) -> dof = -1
  const over = solveAcausalSystem(rels, {
    V: { value: 12, unit: "V" },
    I: { value: 2, unit: "A" },
    R: { value: 6, unit: "ohm" },
  });
  assert.equal(over.converged, false);
  assert.equal(over.status, "overdetermined");
  assert.equal(over.structure.status, "overdetermined");
  assert.equal(over.structure.dof, -1);
  assert.equal(over.structure.unmatchedEquations.length, 1);
  assert.equal(over.structure.unmatchedVariables.length, 0);
  assert.ok(
    over.diagnostics.length > 0 && /overdetermined/i.test(over.diagnostics[0]),
  );

  // 3C. Structurally singular: 3 eqs, 3 free vars (x, y, z), but {e1, e2} only touch {x}
  const singularRels = [
    parseAcausalRelation("e1", "x = 2"),
    parseAcausalRelation("e2", "3 * x = 6"),
    parseAcausalRelation("e3", "y + z = 10"),
  ];
  const sing = solveAcausalSystem(singularRels, {});
  assert.equal(sing.converged, false);
  assert.equal(sing.status, "structurally-singular");
  assert.equal(sing.structure.status, "structurally-singular");
  assert.equal(sing.structure.dof, 0);
  assert.equal(sing.structure.unmatchedEquations.length, 1);
  assert.equal(sing.structure.unmatchedVariables.length, 1);
  assert.ok(
    sing.diagnostics.length > 0 &&
      /structurally singular/i.test(sing.diagnostics[0]),
  );
}

// ============================================================================
// TEST 4: DIMENSIONAL MISMATCH REJECTION (F = m + a, V = m + s, V = 1 m + 1 s)
// ============================================================================
{
  // 4A. F = m + a with m in kg, a in m/s^2
  const badNewton = [parseAcausalRelation("bad_newton", "F = m + a")];
  const res1 = solveAcausalSystem(badNewton, {
    m: { value: 2, unit: "kg" },
    a: { value: 3, unit: "m/s^2" },
  });
  assert.equal(res1.converged, false);
  assert.equal(res1.status, "dimension-mismatch");
  assert.ok(res1.diagnostics.length > 0);

  // 4B. V = m + s with m in m, s in s
  const badMS = [parseAcausalRelation("bad_ms", "V = m + s")];
  const res2 = solveAcausalSystem(badMS, {
    m: { value: 1, unit: "m" },
    s: { value: 1, unit: "s" },
  });
  assert.equal(res2.converged, false);
  assert.equal(res2.status, "dimension-mismatch");

  // 4C. V = 1 m + 1 s (literal unit mismatch)
  const badLit = [parseAcausalRelation("bad_lit", "V = 1 m + 1 s")];
  const res3 = solveAcausalSystem(badLit, {});
  assert.equal(res3.converged, false);
  assert.equal(res3.status, "dimension-mismatch");

  // 4D. Cross-equation dimensional contradiction on a square system:
  // c1 forces dim(a) = V/kg while c3 forces dim(a) = m/s^2
  const res4 = solveAcausalSystem(
    [
      parseAcausalRelation("c1", "F = m * a"),
      parseAcausalRelation("c2", "v = a * t"),
      parseAcausalRelation("c3", "p_aux = a + 1 m/s^2"),
    ],
    {
      F: { value: 10, unit: "V" },
      m: { value: 2, unit: "kg" },
      t: { value: 2, unit: "s" },
    },
  );
  assert.equal(res4.converged, false);
  assert.equal(res4.status, "dimension-mismatch");
}

// ============================================================================
// TEST 5: solvePageAcausal ON A REAL RegionSession WORKSHEET (ZERO REWRITES)
// ============================================================================
{
  const session = new RegionSession();
  try {
    const add = (text) => {
      const id = session.create();
      const res = session.write(id, text, 3);
      assert.equal(res.ok, true, `Failed writing "${text}": ${res.error}`);
      return id;
    };

    // Standard forward MOSFET thermal worksheet:
    //   i_load = 20 A, r_ds = 50 mOhm, t_a = 25 °C, r_th = 2 K/W
    //   p_loss = i_load^2 * r_ds  (= 20 W)
    //   t_j = t_a + p_loss * r_th (= 65 °C)
    add("i_load = 20 A");
    const rdsId = add("r_ds = 50 mOhm");
    add("t_a = 25 °C");
    add("r_th = 2 K/W");
    add("p_loss = i_load^2 * r_ds");
    const tjId = add("t_j = t_a + p_loss * r_th");
    add("t_j <= 125 °C"); // constraint must be safely ignored by acausal equality extractor

    // Invert: pin t_j = 125 °C, unpin r_ds -> exact p_loss = 50 W, r_ds = 0.125 ohm (125 mOhm)
    const inv1 = solvePageAcausal(
      session.state,
      { t_j: { value: 125, unit: "°C" } },
      { unpin: ["r_ds"] },
    );

    assert.equal(
      inv1.converged,
      true,
      `Page inverse failed: ${inv1.diagnostics.join("; ")}`,
    );
    assert.equal(inv1.status, "solved");
    assert.equal(inv1.structure.status, "square");
    assert.ok(inv1.maxResidual < 1e-9);
    assertClose(inv1.values.p_loss.value, 50, 1e-9, "Page inverse p_loss");
    assertClose(inv1.values.r_ds.value, 0.125, 1e-9, "Page inverse r_ds (ohm)");
    assert.ok(
      same(inv1.values.r_ds.dimension, [1, 2, -3, 0, -2]),
      "r_ds dim ohm",
    );

    // Sensitivity check: r_ds = (t_j - t_a) / (r_th * i_load^2) => d(r_ds)/d(t_j) = 1 / (2 * 400) = 0.00125 ohm/K
    assertClose(
      inv1.sensitivities.r_ds.t_j,
      1 / (2 * 400),
      1e-7,
      "Page inverse d(r_ds)/d(t_j)",
    );

    // Same inversion using `@symbol` syntax
    const inv2 = solvePageAcausal(
      session.state,
      { "@t_j": { value: 105, unit: "°C" } },
      { unpin: ["@r_ds"] },
    );
    assert.equal(inv2.converged, true);
    assertClose(inv2.values.p_loss.value, 40, 1e-9, "@symbol p_loss");
    assertClose(inv2.values.r_ds.value, 0.1, 1e-9, "@symbol r_ds");

    // Same inversion using raw region IDs
    const inv3 = solvePageAcausal(
      session.state,
      { [tjId]: { value: 85, unit: "°C" } },
      { unpin: [rdsId] },
    );
    assert.equal(inv3.converged, true);
    assertClose(inv3.values.p_loss.value, 30, 1e-9, "Region ID p_loss");
    assertClose(inv3.values.r_ds.value, 0.075, 1e-9, "Region ID r_ds");
  } finally {
    session.dispose();
  }
}

console.log("check-acausal-solver: all tests passed");
