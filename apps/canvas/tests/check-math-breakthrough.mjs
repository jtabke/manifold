import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calculate,
  compileRowCalculation,
  display,
  evaluate,
  parse,
  prepareCalculation,
  references,
  same,
  solvePrepared,
} from "../src/notebook/math.ts";
import { scientificUnits } from "../src/notebook/scientific.ts";
import { compileDagKernel } from "../src/regions/compiledKernel.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { decodeWorkspace } from "../src/regions/artifacts.ts";
import { agentCapabilities } from "../src/agent.ts";

const close = (a, b, tol = 1e-11) =>
  assert.ok(
    Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)),
    `${a} != ${b} (diff=${Math.abs(a - b)})`,
  );

const resolveNone = () => {
  throw Error("Unexpected reference");
};

const eval3 = (text) =>
  evaluate(parse(`res = ${text}`, undefined, 3).expression, resolveNone, 3);

// ============================================================================
// 1. Expanded Engineering Units (v3) & Backwards Compatibility
// ============================================================================
const unitChecks = [
  // Electrical
  ["1 mOhm", 1e-3, [1, 2, -3, 0, -2]],
  ["1 kOhm", 1e3, [1, 2, -3, 0, -2]],
  ["1 MOhm", 1e6, [1, 2, -3, 0, -2]],
  ["1 uF", 1e-6, [-1, -2, 4, 0, 2]],
  ["1 nF", 1e-9, [-1, -2, 4, 0, 2]],
  ["1 pF", 1e-12, [-1, -2, 4, 0, 2]],
  ["1 mF", 1e-3, [-1, -2, 4, 0, 2]],
  ["1 uH", 1e-6, [1, 2, -2, 0, -2]],
  ["1 nH", 1e-9, [1, 2, -2, 0, -2]],
  ["1 mH", 1e-3, [1, 2, -2, 0, -2]],
  ["1 mA", 1e-3, [0, 0, 0, 0, 1]],
  ["1 uA", 1e-6, [0, 0, 0, 0, 1]],
  ["1 mV", 1e-3, [1, 2, -3, 0, -1]],
  ["1 kV", 1e3, [1, 2, -3, 0, -1]],
  ["1 kHz", 1e3, [0, 0, -1, 0]],
  ["1 MHz", 1e6, [0, 0, -1, 0]],
  ["1 GHz", 1e9, [0, 0, -1, 0]],
  ["1 Ah", 3600, [0, 0, 1, 0, 1]],
  ["1 mAh", 3.6, [0, 0, 1, 0, 1]],
  ["1 [C]", 1, [0, 0, 1, 0, 1]],
  // Mechanical / Thermal / Pressure / Energy / Length / Time
  ["1 bar", 1e5, [1, -1, -2, 0]],
  ["1 mbar", 100, [1, -1, -2, 0]],
  ["1 psi", 6894.75729276459, [1, -1, -2, 0]],
  ["1 kPa", 1e3, [1, -1, -2, 0]],
  ["1 kN", 1e3, [1, 1, -2, 0]],
  ["1 MN", 1e6, [1, 1, -2, 0]],
  ["1 kJ", 1e3, [1, 2, -2, 0]],
  ["1 MJ", 1e6, [1, 2, -2, 0]],
  ["1 mW", 1e-3, [1, 2, -3, 0]],
  ["1 uW", 1e-6, [1, 2, -3, 0]],
  ["1 MW", 1e6, [1, 2, -3, 0]],
  ["1 km", 1e3, [0, 1, 0, 0]],
  ["1 um", 1e-6, [0, 1, 0, 0]],
  ["1 nm", 1e-9, [0, 1, 0, 0]],
  ["3000 rpm", 100 * Math.PI, [0, 0, -1, 0, 0, 0, 0, 1]],
  ["1 us", 1e-6, [0, 0, 1, 0]],
  ["1 ns", 1e-9, [0, 0, 1, 0]],
  ["1 kWh", 3.6e6, [1, 2, -2, 0]],
  ["1 Nm", 1, [1, 2, -2, 0]],
];

for (const [expr, expected, dim] of unitChecks) {
  const q = eval3(expr);
  close(q.value, expected, 1e-10);
  assert.ok(same(q.dimension, dim), `Dimension mismatch for ${expr}`);
  // Also verify bracketed form [unit] works for every linear unit
  const unitName = expr.split(" ")[1].replace(/^\[|\]$/g, "");
  assert.ok(
    scientificUnits.has(unitName),
    `scientificUnits missing ${unitName}`,
  );
  const qb = eval3(`2 [${unitName}]`);
  close(qb.value, (2 / Number(expr.split(" ")[0])) * expected, 1e-10);
  assert.ok(
    same(qb.dimension, dim),
    `Bracketed dimension mismatch for ${unitName}`,
  );
}

// Engineering dimensional algebra expressions
{
  // Capacitive reactance Xc = 1 / (2 * pi * f * C) in ohms
  const xc = eval3("1 / (2 * pi * 10 kHz * 100 nF)");
  close(xc.value, 1 / (2 * Math.PI * 1e4 * 1e-7));
  assert.ok(same(xc.dimension, [1, 2, -3, 0, -2]));

  // Ohm's law with mA and mOhm -> mV (stored in V)
  const vDrop = eval3("100 mA * 50 mOhm");
  close(vDrop.value, 0.005);
  assert.ok(same(vDrop.dimension, [1, 2, -3, 0, -1]));
  assert.equal(display(vDrop), "5 mV");

  // Pneumatic cylinder force: 3 bar * 10 cm^2 = 300 N
  const force = eval3("3 bar * 10 cm^2");
  close(force.value, 300);
  assert.ok(same(force.dimension, [1, 1, -2, 0]));

  // Battery energy: 5000 mAh * 3.7 V = 66,600 J (18.5 Wh)
  const energy = eval3("5000 mAh * 3.7 V");
  close(energy.value, 66600);
  assert.ok(same(energy.dimension, [1, 2, -2, 0]));

  // Charge / time = current: 2 [C] / (4 ms) = 500 A
  const current = eval3("2 [C] / (4 ms)");
  close(current.value, 500);
  assert.ok(same(current.dimension, [0, 0, 0, 0, 1]));

  // Inductive reactance: 2 * pi * 1 MHz * 10 uH = 20*pi ohm
  const xl = eval3("2 * pi * 1 MHz * 10 uH");
  close(xl.value, 2 * Math.PI * 10);
  assert.ok(same(xl.dimension, [1, 2, -3, 0, -2]));

  // Energy / power = time: 10 kWh / (2 kW) = 5 h = 18000 s
  const duration = eval3("10 kWh / (2 kW)");
  close(duration.value, 18000);
  assert.ok(same(duration.dimension, [0, 0, 1, 0]));

  // Torque * angular velocity / (1 rad) = power in W
  const power = eval3("10 Nm * 3000 rpm / (1 rad)");
  close(power.value, 10 * 100 * Math.PI);
  assert.ok(same(power.dimension, [1, 2, -3, 0]));
}

// Affine Fahrenheit (degF / °F / [degF]) in v3
{
  const tFreeze = eval3("32 °F");
  close(tFreeze.value, 273.15);
  assert.equal(tFreeze.absolute, true);
  assert.ok(same(tFreeze.dimension, [0, 0, 0, 1]));

  const tRoom = eval3("68 degF");
  close(tRoom.value, 293.15);
  assert.equal(tRoom.absolute, true);

  const tBoil = eval3("212 [degF]");
  close(tBoil.value, 373.15);
  assert.equal(tBoil.absolute, true);

  const tNeg40 = eval3("-40 °F");
  close(tNeg40.value, 233.15);
  assert.equal(tNeg40.absolute, true);

  const deltaF = eval3("212 °F - 32 °F");
  close(deltaF.value, 100);
  assert.equal(deltaF.absolute, false);

  const fCheck = calculate([
    { id: "a", text: "T := 68 °F", x: 0, y: 0, mathVersion: 3 },
    { id: "b", text: "T <= 25 °C", x: 0, y: 0, mathVersion: 3 },
  ]);
  assert.equal(fCheck.errors.size, 0);
  assert.equal(fCheck.constraints.get("b").pass, true);
}

// Collision resistance & v2 backwards compatibility
{
  // Variable C (capacitance) is NOT hijacked by Coulomb unit [C]
  const capCircuit = calculate([
    { id: "c", text: "C := 10 uF", x: 0, y: 0, mathVersion: 3 },
    { id: "v", text: "V_in := 5 V", x: 0, y: 0, mathVersion: 3 },
    { id: "q", text: "Q := 2 C * V_in", x: 0, y: 0, mathVersion: 3 },
    {
      id: "q2",
      text: "Q_ref := 100 uA * 1 s + 2 [C]",
      x: 0,
      y: 0,
      mathVersion: 3,
    },
  ]);
  assert.equal(capCircuit.errors.size, 0);
  close(capCircuit.values.get("Q").value, 2 * 10e-6 * 5);
  close(capCircuit.values.get("Q_ref").value, 2.0001);

  // Explicit multiplication with variable named `bar` or `mA` still resolves variable
  const varCollision = calculate([
    { id: "b", text: "bar := 7", x: 0, y: 0, mathVersion: 3 },
    { id: "y", text: "y := 2 * bar", x: 0, y: 0, mathVersion: 3 },
  ]);
  assert.equal(varCollision.errors.size, 0);
  assert.equal(varCollision.values.get("y").value, 14);

  // Saved v2 equations remain frozen: new unit names stay variable references in v2
  for (const sym of ["kHz", "mOhm", "bar", "mA", "C", "rpm"]) {
    const stmt = parse(`z = 2 ${sym}`, undefined, 2);
    assert.deepEqual(
      references(stmt.expression),
      [sym],
      `v2 should keep ${sym} as ref`,
    );
  }
  assert.throws(() => parse("z = 2 [C]", undefined, 2));
  assert.throws(() => parse("z = 2 [mOhm]", undefined, 2));
  assert.throws(() => parse("z = 2 [bogusUnit]", undefined, 3));
}

// Agent capabilities expose all new units & piecewise functions
{
  const caps = agentCapabilities();
  for (const u of [
    "mOhm",
    "kOhm",
    "MOhm",
    "uF",
    "nF",
    "pF",
    "mF",
    "uH",
    "nH",
    "mH",
    "mA",
    "uA",
    "mV",
    "kV",
    "kHz",
    "MHz",
    "GHz",
    "Ah",
    "mAh",
    "C",
    "bar",
    "mbar",
    "psi",
    "kPa",
    "kN",
    "MN",
    "kJ",
    "MJ",
    "mW",
    "uW",
    "MW",
    "km",
    "um",
    "nm",
    "rpm",
    "us",
    "ns",
    "kWh",
    "Nm",
  ]) {
    assert.ok(
      caps.mathematics.units.includes(u),
      `agentCapabilities missing unit ${u}`,
    );
  }
  for (const fn of [
    "step",
    "select",
    "if_lt",
    "if_le",
    "if_gt",
    "if_ge",
    "smoothstep",
  ]) {
    assert.ok(
      caps.mathematics.functions.includes(fn),
      `agentCapabilities missing function ${fn}`,
    );
  }
}

// ============================================================================
// 2. Piecewise & Conditional Math Functions (v3 + AST + Compiled Kernel + Autodiff)
// ============================================================================
{
  // step(x)
  assert.equal(eval3("step(-0.001)").value, 0);
  assert.equal(eval3("step(0)").value, 1);
  assert.equal(eval3("step(5)").value, 1);
  assert.equal(eval3("step(-5 m)").value, 0);
  assert.equal(eval3("step(5 m)").value, 1);
  assert.ok(same(eval3("step(5 m)").dimension, [0, 0, 0, 0]));
  assert.throws(() => eval3("step(25 °C)"), /absolute Celsius/);

  // select(cond, a, b)
  const s1 = eval3("select(1, 5 m, 10 cm)");
  close(s1.value, 5);
  assert.ok(same(s1.dimension, [0, 1, 0, 0]));
  const s2 = eval3("select(0, 5 m, 10 cm)");
  close(s2.value, 0.1);
  assert.ok(same(s2.dimension, [0, 1, 0, 0]));
  const s3 = eval3("select(-2 W, 5 m, 10 cm)");
  close(s3.value, 0.1);
  // Absolute temperature branches with matching convention
  const sTemp = eval3("select(1, 100 °C, 25 °C)");
  close(sTemp.value, 373.15);
  assert.equal(sTemp.absolute, true);
  // Dimension / temperature convention mismatch rejection
  assert.throws(() => eval3("select(1, 5 m, 2 s)"), /same units/);
  assert.throws(
    () => eval3("select(1, 25 °C, 25 K)"),
    /temperature conventions/,
  );
  assert.throws(() => eval3("select(25 °C, 1, 2)"), /absolute Celsius/);

  // if_lt, if_le, if_gt, if_ge
  close(eval3("if_lt(500 mm, 1 m, 10 W, 20 W)").value, 10);
  close(eval3("if_lt(1 m, 1 m, 10 W, 20 W)").value, 20);
  close(eval3("if_le(1 m, 1 m, 10 W, 20 W)").value, 10);
  close(eval3("if_gt(2 m, 1 m, 10 W, 20 W)").value, 10);
  close(eval3("if_gt(1 m, 1 m, 10 W, 20 W)").value, 20);
  close(eval3("if_ge(1 m, 1 m, 10 W, 20 W)").value, 10);
  assert.ok(
    same(eval3("if_ge(1 m, 1 m, 10 W, 20 W)").dimension, [1, 2, -3, 0]),
  );
  // Thermal threshold with absolute °C
  close(eval3("if_gt(90 °C, 85 °C, 100 W, 50 W)").value, 100);
  close(eval3("if_gt(80 °C, 85 °C, 100 W, 50 W)").value, 50);
  // Reject mismatched units or temperature conventions
  assert.throws(() => eval3("if_lt(1 m, 1 s, 1, 2)"), /same units/);
  assert.throws(() => eval3("if_lt(1, 2, 1 m, 2 s)"), /same units/);
  assert.throws(
    () => eval3("if_gt(90 °C, 85 K, 1, 2)"),
    /temperature conventions/,
  );
  assert.throws(
    () => eval3("if_gt(1, 2, 90 °C, 85 K)"),
    /temperature conventions/,
  );

  // smoothstep(edge0, edge1, x)
  close(eval3("smoothstep(0, 1, -0.5)").value, 0);
  close(eval3("smoothstep(0, 1, 0)").value, 0);
  close(eval3("smoothstep(0, 1, 0.25)").value, 0.25 * 0.25 * (3 - 0.5));
  close(eval3("smoothstep(0, 1, 0.5)").value, 0.5);
  close(eval3("smoothstep(0, 1, 1)").value, 1);
  close(eval3("smoothstep(0, 1, 2)").value, 1);
  // Dimensional & absolute temperature smoothstep
  close(eval3("smoothstep(0 mm, 100 mm, 50 mm)").value, 0.5);
  assert.ok(
    same(eval3("smoothstep(0 mm, 100 mm, 50 mm)").dimension, [0, 0, 0, 0]),
  );
  close(eval3("smoothstep(20 °C, 80 °C, 50 °C)").value, 0.5);
  // Descending ramp (edge0 > edge1)
  close(eval3("smoothstep(10, 0, 2.5)").value, 0.75 * 0.75 * (3 - 1.5));
  // Invalid smoothstep rejection
  assert.throws(() => eval3("smoothstep(0 m, 1 s, 0.5 m)"), /matching units/);
  assert.throws(() => eval3("smoothstep(5, 5, 5)"), /distinct/);
  assert.throws(
    () => eval3("smoothstep(20 °C, 80 K, 50 °C)"),
    /temperature conventions/,
  );

  // v2 backwards compatibility: new piecewise names stay ordinary variables in v2
  for (const name of [
    "step",
    "select",
    "if_lt",
    "if_le",
    "if_gt",
    "if_ge",
    "smoothstep",
  ]) {
    const solved = calculate([
      { id: "f", text: `${name} = 3`, x: 0, y: 0, mathVersion: 2 },
      { id: "x", text: "x = 4", x: 0, y: 0, mathVersion: 2 },
      { id: "y", text: `y = ${name}(x + 1)`, x: 0, y: 0, mathVersion: 2 },
    ]);
    assert.equal(solved.errors.size, 0, `v2 variable ${name} failed`);
    assert.equal(solved.values.get("y").value, 15);
  }
}

// Compiled Kernel Parity & Exact Dual-Number Autodiff for ALL new functions
{
  const session = new RegionSession();
  try {
    const add = (text) => {
      const id = session.create();
      assert.equal(session.write(id, text).ok, true, `write failed: ${text}`);
      return id;
    };
    const x = add("x := 0.4");
    const y = add("y := 1.2");
    const e0 = add("e0 := 0.1");
    const e1 = add("e1 := 0.9");

    const fStep = add("f_step := step(x - 0.5) * 10 + x");
    const fSel = add("f_sel := select(x - 0.5, x^2 + 2*y, 3*x + y^2)");
    const fLt = add("f_lt := if_lt(x, y, x*y, x + y)");
    const fLe = add("f_le := if_le(x, 0.4, 5*x, 2*x)");
    const fGt = add("f_gt := if_gt(x, 0.5, x^3, 4*x - y)");
    const fGe = add("f_ge := if_ge(y, 1.2, y^2, y)");
    const fSmooth = add("f_smooth := smoothstep(e0, e1, x)");
    const fAtan2 = add("f_atan2 := atan2(y, x)");
    const fClamp = add("f_clamp := clamp(x * 3, e0, e1)");
    const fSinh = add("f_sinh := sinh(x)");
    const fCosh = add("f_cosh := cosh(x)");
    const fTanh = add("f_tanh := tanh(x)");
    const fCbrt = add("f_cbrt := cbrt(-8 * y)");
    const fMin3 = add("f_min3 := min(x, y, e1)");

    const outputs = [
      fStep,
      fSel,
      fLt,
      fLe,
      fGt,
      fGe,
      fSmooth,
      fAtan2,
      fClamp,
      fSinh,
      fCosh,
      fTanh,
      fCbrt,
      fMin3,
    ];
    const inputs = [x, y, e0, e1];
    const kernel = compileDagKernel(
      session.state,
      outputs,
      [],
      new Set(inputs),
    );
    assert.ok(
      kernel,
      "Expected compiled kernel for all piecewise/math functions",
    );

    // Verify exact parity against AST across multiple test points
    const testPoints = [
      { [x]: 0.4, [y]: 1.2, [e0]: 0.1, [e1]: 0.9 },
      { [x]: 0.7, [y]: 0.3, [e0]: 0.1, [e1]: 0.9 },
      { [x]: 0.25, [y]: 2.0, [e0]: 0.2, [e1]: 0.8 },
      { [x]: 1.5, [y]: 0.5, [e0]: 0.1, [e1]: 0.9 },
    ];
    const p = project(session.state);
    for (const pt of testPoints) {
      const ev = kernel.evaluate(pt);
      assert.equal(ev.diverged, false);
      const astOverrides = {
        x: { value: pt[x], dimension: [0, 0, 0, 0] },
        y: { value: pt[y], dimension: [0, 0, 0, 0] },
        e0: { value: pt[e0], dimension: [0, 0, 0, 0] },
        e1: { value: pt[e1], dimension: [0, 0, 0, 0] },
      };
      const ast = calculate(
        session.state.regions.map((r) => ({
          id: r.id,
          text: r.text,
          x: 0,
          y: 0,
          mathVersion: r.mathVersion,
        })),
        astOverrides,
      );
      assert.equal(ast.errors.size, 0);
      for (const outId of outputs) {
        const name = p.statements.get(outId).name;
        close(kernel.valueOf(outId), ast.values.get(name).value, 1e-12);
      }
    }

    // Verify exact dual-number autodiff gradients against analytical derivatives & finite differences!
    const eps = 1e-6;
    const smoothPt = { [x]: 0.25, [y]: 1.2, [e0]: 0.1, [e1]: 0.9 };
    // Analytical checks at smoothPt:
    // 1. smoothstep(e0=0.1, e1=0.9, x=0.25): u = 0.15/0.8 = 0.1875
    {
      const g = kernel.gradient(smoothPt, fSmooth, inputs);
      const u = (0.25 - 0.1) / (0.9 - 0.1);
      const span = 0.8;
      close(g.value, u * u * (3 - 2 * u));
      close(g.partials[x], (6 * u * (1 - u)) / span);
      close(g.partials[e0], (6 * u * (1 - u) * (u - 1)) / span);
      close(g.partials[e1], (6 * u * (1 - u) * -u) / span);
      close(g.partials[y], 0);
    }
    // 2. smoothstep outside [e0, e1] has exact 0 gradient
    {
      const gOut = kernel.gradient({ ...smoothPt, [x]: 1.2 }, fSmooth, inputs);
      close(gOut.value, 1);
      for (const id of inputs) close(gOut.partials[id], 0);
    }
    // 3. atan2(y=1.2, x=0.25): d/dy = x/(x^2+y^2), d/dx = -y/(x^2+y^2)
    {
      const g = kernel.gradient(smoothPt, fAtan2, [x, y]);
      const r2 = 0.25 * 0.25 + 1.2 * 1.2;
      close(g.partials[y], 0.25 / r2);
      close(g.partials[x], -1.2 / r2);
    }
    // 4. sinh, cosh, tanh, cbrt analytical gradients
    {
      const gx = 0.25;
      close(kernel.gradient(smoothPt, fSinh, [x]).partials[x], Math.cosh(gx));
      close(kernel.gradient(smoothPt, fCosh, [x]).partials[x], Math.sinh(gx));
      close(
        kernel.gradient(smoothPt, fTanh, [x]).partials[x],
        1 - Math.tanh(gx) ** 2,
      );
      // cbrt(-8*y) = -2 * y^(1/3) => d/dy = -2 / (3 * y^(2/3)) = -8 / (3 * cbrt(-8*y)^2)
      const c = Math.cbrt(-8 * 1.2);
      close(
        kernel.gradient(smoothPt, fCbrt, [y]).partials[y],
        -8 / (3 * c * c),
      );
    }
    // 5. select & if_* branch gradients match active branch!
    {
      // At x = 0.25 < 0.5: select chooses 3*x + y^2 => d/dx = 3, d/dy = 2*y = 2.4
      const gLo = kernel.gradient(smoothPt, fSel, [x, y]);
      close(gLo.partials[x], 3);
      close(gLo.partials[y], 2.4);
      // At x = 0.7 > 0.5: select chooses x^2 + 2*y => d/dx = 2*x = 1.4, d/dy = 2
      const gHi = kernel.gradient({ ...smoothPt, [x]: 0.7 }, fSel, [x, y]);
      close(gHi.partials[x], 1.4);
      close(gHi.partials[y], 2);
      // step(x - 0.5) * 10 + x => d/dx = 1 everywhere off discontinuity
      close(kernel.gradient(smoothPt, fStep, [x]).partials[x], 1);
      close(
        kernel.gradient({ ...smoothPt, [x]: 0.7 }, fStep, [x]).partials[x],
        1,
      );
    }
    // 6. clamp inside vs clamped bounds
    {
      // x = 0.25 => 3*x = 0.75 in [0.1, 0.9] => d/dx = 3, d/de0 = 0, d/de1 = 0
      const gIn = kernel.gradient(smoothPt, fClamp, [x, e0, e1]);
      close(gIn.partials[x], 3);
      close(gIn.partials[e0], 0);
      close(gIn.partials[e1], 0);
      // x = 0.5 => 3*x = 1.5 > e1 = 0.9 => clamped to e1 => d/dx = 0, d/de1 = 1
      const gHi = kernel.gradient({ ...smoothPt, [x]: 0.5 }, fClamp, [
        x,
        e0,
        e1,
      ]);
      close(gHi.partials[x], 0);
      close(gHi.partials[e1], 1);
    }
    // 7. Central finite difference cross-check across all smooth outputs at smoothPt
    for (const outId of [
      fSel,
      fLt,
      fGt,
      fSmooth,
      fAtan2,
      fClamp,
      fSinh,
      fCosh,
      fTanh,
      fCbrt,
    ]) {
      const g = kernel.gradient(smoothPt, outId, inputs);
      for (const inId of inputs) {
        const plus = { ...smoothPt, [inId]: smoothPt[inId] + eps };
        const minus = { ...smoothPt, [inId]: smoothPt[inId] - eps };
        kernel.evaluate(plus);
        const vp = kernel.valueOf(outId);
        kernel.evaluate(minus);
        const vm = kernel.valueOf(outId);
        const fd = (vp - vm) / (2 * eps);
        close(g.partials[inId], fd, 1e-6);
      }
    }
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 3. Absolute Temperature (°C and °F) Compilation in compiledKernel.ts
// ============================================================================
{
  const session = new RegionSession();
  try {
    const add = (text) => {
      const id = session.create();
      assert.equal(session.write(id, text).ok, true, `write failed: ${text}`);
      return id;
    };
    const tAmb = add("T_ambient := 25 °C");
    const qHeat = add("Q := 800 W");
    const hConv = add("h := 60 W/(m^2 K)");
    const area = add("A := 0.2 m^2");
    const tJ = add("T_j := T_ambient + Q / (h * A)");
    const dT = add("dT := T_j - 25 °C");
    const tDerate = add("P_limit := if_gt(T_j, 100 °C, 400 W, 800 W)");
    const thermalRamp = add("ramp := smoothstep(25 °C, 125 °C, T_j)");
    const reqMax = add("T_j <= 125 °C");
    const reqDelta = add("dT <= 80 K");

    const kernel = compileDagKernel(
      session.state,
      [tJ, dT, tDerate, thermalRamp],
      [reqMax, reqDelta],
      new Set([tAmb, qHeat, area]),
    );
    assert.ok(kernel, "Thermal °C worksheet MUST compile to Float64 kernel!");
    assert.equal(kernel.requirements.length, 2);

    // Compare compiled kernel vs AST across ambient temperatures and heat loads
    const sweepCases = [
      { T_amb_K: 298.15, Q_W: 800, A_m2: 0.2 }, // 25 °C -> T_j = 91.67 °C (pass)
      { T_amb_K: 328.15, Q_W: 800, A_m2: 0.2 }, // 55 °C -> T_j = 121.67 °C (pass <=125, fail dT<=80? dT=96.67 fail!)
      { T_amb_K: 333.15, Q_W: 900, A_m2: 0.2 }, // 60 °C -> T_j = 135 °C (fail <=125)
      { T_amb_K: 263.15, Q_W: 500, A_m2: 0.15 }, // -10 °C -> T_j = 45.56 °C (pass)
    ];
    for (const c of sweepCases) {
      const ov = { [tAmb]: c.T_amb_K, [qHeat]: c.Q_W, [area]: c.A_m2 };
      const res = kernel.evaluate(ov);
      assert.equal(res.diverged, false);

      const ast = calculate(
        session.state.regions.map((r) => ({
          id: r.id,
          text: r.text,
          x: 0,
          y: 0,
          mathVersion: r.mathVersion,
        })),
        {
          T_ambient: {
            value: c.T_amb_K,
            dimension: [0, 0, 0, 1],
            absolute: true,
          },
          Q: { value: c.Q_W, dimension: [1, 2, -3, 0] },
          A: { value: c.A_m2, dimension: [0, 2, 0, 0] },
        },
      );
      assert.equal(ast.errors.size, 0);

      close(kernel.valueOf(tJ), ast.values.get("T_j").value);
      close(kernel.valueOf(dT), ast.values.get("dT").value);
      close(kernel.valueOf(tDerate), ast.values.get("P_limit").value);
      close(kernel.valueOf(thermalRamp), ast.values.get("ramp").value);

      for (const req of kernel.requirements) {
        const astC = ast.constraints.get(req.id);
        const subj = res.regs[req.subjectReg];
        const bnd = res.regs[req.boundReg];
        close(bnd, astC.bound.value);
        assert.equal(
          subj <= bnd,
          astC.pass,
          `Constraint parity mismatch for ${req.id}`,
        );
      }
    }

    // Exact analytical autodiff gradients on thermal °C kernel
    const grad = kernel.gradient(
      { [tAmb]: 298.15, [qHeat]: 800, [area]: 0.2 },
      tJ,
      [tAmb, qHeat, area],
    );
    close(grad.partials[tAmb], 1);
    close(grad.partials[qHeat], 1 / (60 * 0.2));
    close(grad.partials[area], -800 / (60 * 0.2 * 0.2));

    // dT = T_j - 25 °C: ∂dT/∂T_ambient = 1 (because 25 °C is a fixed constant literal)
    const gradDt = kernel.gradient(
      { [tAmb]: 298.15, [qHeat]: 800, [area]: 0.2 },
      dT,
      [tAmb, qHeat],
    );
    close(gradDt.partials[tAmb], 1);
    close(gradDt.partials[qHeat], 1 / 12);
  } finally {
    session.dispose();
  }
}

// Affine Fahrenheit (°F) thermal worksheet compilation & autodiff
{
  const session = new RegionSession();
  try {
    const add = (text) => {
      const id = session.create();
      assert.equal(session.write(id, text).ok, true);
      return id;
    };
    const fVal = add("T_f_raw := 68");
    const tIn = add("T_in := T_f_raw [degF]");
    const pLoss = add("P := 50 W");
    const rTh = add("R_th := 0.8 K/W");
    const tOut = add("T_out := T_in + P * R_th");
    const reqF = add("T_out <= 185 °F"); // 85 °C = 358.15 K

    const kernel = compileDagKernel(
      session.state,
      [tOut],
      [reqF],
      new Set([fVal, pLoss]),
    );
    assert.ok(kernel, "Thermal °F worksheet MUST compile to Float64 kernel!");
    const ev = kernel.evaluate({ [fVal]: 68, [pLoss]: 50 });
    close(kernel.valueOf(tOut), 293.15 + 40);
    close(ev.regs[kernel.requirements[0].boundReg], 358.15);
    assert.equal(
      ev.regs[kernel.requirements[0].subjectReg] <=
        ev.regs[kernel.requirements[0].boundReg],
      true,
    );
    // Exact derivative ∂T_out(K) / ∂T_f_raw(°F) = 5/9
    const grad = kernel.gradient({ [fVal]: 68, [pLoss]: 50 }, tOut, [
      fVal,
      pLoss,
    ]);
    close(grad.partials[fVal], 5 / 9);
    close(grad.partials[pLoss], 0.8);
  } finally {
    session.dispose();
  }
}

// Verify real repo thermal example files compile cleanly (including with explicit °C units)
for (const examplePath of [
  "../../../docs/examples/inverter-unified-solve.manifold",
  "../../../docs/examples/thermal-enclosure-2d-ode.manifold",
]) {
  const bytes = readFileSync(new URL(examplePath, import.meta.url), "utf8");
  const decoded = await decodeWorkspace(bytes);
  const p = project(decoded.page);
  const reqIds = decoded.page.regions
    .filter((r) => p.kinds[r.id] === "constraint")
    .map((r) => r.id);
  const eqIds = decoded.page.regions
    .filter((r) => p.kinds[r.id] === "equation")
    .map((r) => r.id);
  const kernel = compileDagKernel(decoded.page, eqIds, reqIds, new Set(), p);
  assert.ok(kernel, `Expected compiled kernel for ${examplePath}`);
  kernel.evaluate({});
  for (const id of eqIds) {
    const ref = p.solved.values.get(p.statements.get(id).name);
    close(kernel.valueOf(id), ref.value, 1e-9);
  }
}

// Unsupported nonlinear absolute-temp ops still fail AST and safely bail out of compiledKernel
{
  const session = new RegionSession();
  try {
    const a = session.create();
    session.write(a, "T1 := 25 °C");
    const b = session.create();
    session.write(b, "bad := T1 * 2");
    assert.equal(compileDagKernel(session.state, [b]), null);
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 4. Inline Complex Phasor & 3D Vector v3 Functions + Compiled Kernel + Autodiff
// ============================================================================
{
  const ohmDim = [1, 2, -3, 0, -2];
  const radDim = [0, 0, 0, 0, 0, 0, 0, 1];
  const scalarDim = [0, 0, 0, 0];
  const energyDim = [1, 2, -2, 0];

  // Agent capability discovery exposes all 12 new functions
  const caps = agentCapabilities();
  const newComplexVecFns = [
    "z_mag",
    "z_phase",
    "z_rlc_mag",
    "z_rlc_phase",
    "z_par_mag",
    "db20",
    "db10",
    "norm2",
    "norm3",
    "dot2",
    "dot3",
    "cross_z",
  ];
  for (const fn of newComplexVecFns) {
    assert.ok(
      caps.mathematics.functions.includes(fn),
      `agentCapabilities missing v3 complex/vector function ${fn}`,
    );
  }

  // z_mag & z_phase
  const zm = eval3("z_mag(30 ohm, 40 ohm)");
  close(zm.value, 50);
  assert.ok(same(zm.dimension, ohmDim));
  const zp = eval3("z_phase(30 ohm, 40 ohm)");
  close(zp.value, Math.atan2(40, 30));
  assert.ok(same(zp.dimension, radDim));
  const zpNeg = eval3("z_phase(-1 V, 1000 mV)");
  close(zpNeg.value, (3 * Math.PI) / 4);
  assert.ok(same(zpNeg.dimension, radDim));

  // z_rlc_mag & z_rlc_phase (exact resonance check + off-resonance check)
  const R = 50;
  const L = 10e-3;
  const C = 100e-9;
  const fRes = 1 / (2 * Math.PI * Math.sqrt(L * C));
  const zResMag = eval3(`z_rlc_mag(50 ohm, 10 mH, 100 nF, ${fRes} Hz)`);
  close(zResMag.value, R, 1e-10);
  assert.ok(same(zResMag.dimension, ohmDim));
  const zResPhase = eval3(`z_rlc_phase(50 ohm, 10 mH, 100 nF, ${fRes} Hz)`);
  close(zResPhase.value, 0, 1e-10);
  assert.ok(same(zResPhase.dimension, radDim));

  const fOff = 10000; // 10 kHz
  const wOff = 2 * Math.PI * fOff;
  const xOff = wOff * L - 1 / (wOff * C);
  const zOffMag = eval3("z_rlc_mag(50 ohm, 10 mH, 100 nF, 10 kHz)");
  close(zOffMag.value, Math.hypot(R, xOff));
  assert.ok(same(zOffMag.dimension, ohmDim));
  const zOffPhase = eval3("z_rlc_phase(50 ohm, 10 mH, 100 nF, 10 kHz)");
  close(zOffPhase.value, Math.atan2(xOff, R));
  assert.ok(same(zOffPhase.dimension, radDim));
  // Accepts 1/s frequency as well as Hz
  const zPerSec = eval3("z_rlc_mag(50 ohm, 10 mH, 100 nF, 1 / (0.1 ms))");
  close(zPerSec.value, Math.hypot(R, xOff));

  // z_par_mag: |z1 * z2 / (z1 + z2)|
  const zpMag = eval3("z_par_mag(30 ohm, 40 ohm, 60 ohm, -20 ohm)");
  // z1 = 30+40j, z2 = 60-20j => z1*z2 = 2600 + 1800j, z1+z2 = 90 + 20j
  const expectedPar = Math.hypot(2600, 1800) / Math.hypot(90, 20);
  close(zpMag.value, expectedPar);
  assert.ok(same(zpMag.dimension, ohmDim));
  // Short-circuit branch yields 0 ohm
  close(eval3("z_par_mag(0 ohm, 0 ohm, 50 ohm, 25 ohm)").value, 0);
  // Parallel resonance z1 + z2 = 0 throws
  assert.throws(
    () => eval3("z_par_mag(0 ohm, 50 ohm, 0 ohm, -50 ohm)"),
    /singular/,
  );

  // db20 & db10
  close(eval3("db20(10)").value, 20);
  close(eval3("db20(0.5)").value, 20 * Math.log10(0.5));
  assert.ok(same(eval3("db20(10)").dimension, scalarDim));
  close(eval3("db10(100)").value, 20);
  close(eval3("db10(2)").value, 10 * Math.log10(2));
  assert.ok(same(eval3("db10(100)").dimension, scalarDim));

  // norm2 & norm3
  const n2 = eval3("norm2(3 m, 400 cm)");
  close(n2.value, 5);
  assert.ok(same(n2.dimension, [0, 1, 0, 0]));
  const n3 = eval3("norm3(3 m/s, 4 m/s, 12 m/s)");
  close(n3.value, 13);
  assert.ok(same(n3.dimension, [0, 1, -1, 0]));

  // dot2 & dot3: Force · Displacement = Work (J)
  const d2 = eval3("dot2(10 N, 20 N, 3 m, 50 cm)");
  close(d2.value, 10 * 3 + 20 * 0.5);
  assert.ok(same(d2.dimension, energyDim));
  const d3 = eval3("dot3(10 N, -5 N, 4 N, 2 m, 3 m, 5 m)");
  close(d3.value, 10 * 2 - 5 * 3 + 4 * 5);
  assert.ok(same(d3.dimension, energyDim));

  // cross_z: r × F = Torque (N·m)
  const cz = eval3("cross_z(2 m, 3 m, 4 N, 10 N)");
  close(cz.value, 2 * 10 - 3 * 4);
  assert.ok(same(cz.dimension, energyDim));

  // Dimensional mismatch, zero/non-positive domain, & absolute °C rejection
  for (const bad of [
    "z_mag(3 m, 4 s)",
    "z_phase(3 m, 4 s)",
    "z_phase(0 ohm, 0 ohm)",
    "z_rlc_mag(50 V, 10 mH, 100 nF, 1 kHz)",
    "z_rlc_mag(50 ohm, 10 m, 100 nF, 1 kHz)",
    "z_rlc_mag(50 ohm, 10 mH, 100 s, 1 kHz)",
    "z_rlc_mag(50 ohm, 10 mH, 100 nF, 1 m)",
    "z_rlc_mag(50 ohm, 10 mH, 100 nF, 0 Hz)",
    "z_rlc_mag(50 ohm, 10 mH, 0 nF, 1 kHz)",
    "z_rlc_phase(0 ohm, 10 mH, 100 nF, " + fRes + " Hz)",
    "z_par_mag(10 ohm, 20 ohm, 30 V, 40 ohm)",
    "db20(10 m)",
    "db20(0)",
    "db20(-5)",
    "db10(2 W)",
    "db10(0)",
    "norm2(3 m, 4 s)",
    "norm3(3 m, 4 m, 5 s)",
    "dot2(1 m, 2 s, 3 N, 4 N)",
    "dot2(1 m, 2 m, 3 N, 4 s)",
    "dot3(1 m, 2 m, 3 s, 4 N, 5 N, 6 N)",
    "dot3(1 m, 2 m, 3 m, 4 N, 5 N, 6 s)",
    "cross_z(1 m, 2 s, 3 N, 4 N)",
    "cross_z(1 m, 2 m, 3 N, 4 s)",
    "z_mag(25 °C, 30 °C)",
    "norm3(25 °C, 30 °C, 35 °C)",
  ]) {
    assert.throws(() => eval3(bad), `Expected rejection for: ${bad}`);
  }

  // v2 backwards compatibility: all 12 names stay ordinary variables in v2
  for (const name of newComplexVecFns) {
    const solved = calculate([
      { id: "f", text: `${name} = 4`, x: 0, y: 0, mathVersion: 2 },
      { id: "x", text: "x = 2", x: 0, y: 0, mathVersion: 2 },
      { id: "y", text: `y = ${name}(x + 1)`, x: 0, y: 0, mathVersion: 2 },
    ]);
    assert.equal(solved.errors.size, 0, `v2 variable ${name} failed`);
    assert.equal(solved.values.get("y").value, 12);
  }

  // Compiled Kernel Parity & Exact Dual-Number Autodiff for ALL 12 complex/vector functions
  const session = new RegionSession();
  try {
    const add = (text) => {
      const id = session.create();
      assert.equal(session.write(id, text).ok, true, `write failed: ${text}`);
      return id;
    };
    const r1 = add("r1 := 30 ohm");
    const x1 = add("x1 := 40 ohm");
    const r2 = add("r2 := 60 ohm");
    const x2 = add("x2 := -20 ohm");
    const lVal = add("L_val := 10 mH");
    const cVal = add("C_val := 100 nF");
    const fVal = add("f_val := 10 kHz");
    const gain = add("gain := 4.5");
    const vx = add("vx := 3 m");
    const vy = add("vy := 4 m");
    const vz = add("vz := 12 m");
    const fx = add("fx := 10 N");
    const fy = add("fy := -5 N");
    const fz = add("fz := 8 N");

    const oZMag = add("o_zmag := z_mag(r1, x1)");
    const oZPh = add("o_zph := z_phase(r1, x1)");
    const oRlcM = add("o_rlcm := z_rlc_mag(r1, L_val, C_val, f_val)");
    const oRlcP = add("o_rlcp := z_rlc_phase(r1, L_val, C_val, f_val)");
    const oPar = add("o_par := z_par_mag(r1, x1, r2, x2)");
    const oDb20 = add("o_db20 := db20(gain)");
    const oDb10 = add("o_db10 := db10(gain)");
    const oN2 = add("o_n2 := norm2(vx, vy)");
    const oN3 = add("o_n3 := norm3(vx, vy, vz)");
    const oD2 = add("o_d2 := dot2(vx, vy, fx, fy)");
    const oD3 = add("o_d3 := dot3(vx, vy, vz, fx, fy, fz)");
    const oCz = add("o_cz := cross_z(vx, vy, fx, fy)");

    const outputs = [
      oZMag,
      oZPh,
      oRlcM,
      oRlcP,
      oPar,
      oDb20,
      oDb10,
      oN2,
      oN3,
      oD2,
      oD3,
      oCz,
    ];
    const inputs = [
      r1,
      x1,
      r2,
      x2,
      lVal,
      cVal,
      fVal,
      gain,
      vx,
      vy,
      vz,
      fx,
      fy,
      fz,
    ];
    const kernel = compileDagKernel(
      session.state,
      outputs,
      [],
      new Set(inputs),
    );
    assert.ok(
      kernel,
      "Expected compiled Float64 kernel for all 12 complex/vector functions",
    );

    const pt = {
      [r1]: 35,
      [x1]: 45,
      [r2]: 55,
      [x2]: -15,
      [lVal]: 12e-3,
      [cVal]: 120e-9,
      [fVal]: 8000,
      [gain]: 7.2,
      [vx]: 2.5,
      [vy]: 6.0,
      [vz]: 9.5,
      [fx]: 11,
      [fy]: -4,
      [fz]: 7,
    };
    const ev = kernel.evaluate(pt);
    assert.equal(ev.diverged, false);

    // Exact AST parity at perturbed point
    const p = project(session.state);
    const astOverrides = Object.fromEntries(
      inputs.map((id) => {
        const st = p.statements.get(id);
        const q0 = p.solved.values.get(st.name);
        return [st.name, { ...q0, value: pt[id] }];
      }),
    );
    const ast = calculate(
      session.state.regions.map((r) => ({
        id: r.id,
        text: r.text,
        x: 0,
        y: 0,
        mathVersion: r.mathVersion,
      })),
      astOverrides,
    );
    assert.equal(ast.errors.size, 0);
    for (const outId of outputs) {
      const name = p.statements.get(outId).name;
      close(kernel.valueOf(outId), ast.values.get(name).value, 1e-11);
    }

    // Forward-mode dual-number autodiff vs central finite differences across EVERY output & input!
    for (const outId of outputs) {
      const grad = kernel.gradient(pt, outId, inputs);
      assert.equal(grad.diverged, false);
      for (const inId of inputs) {
        const h = Math.max(1e-13, Math.abs(pt[inId]) * 1e-6);
        kernel.evaluate({ ...pt, [inId]: pt[inId] + h });
        const vp = kernel.valueOf(outId);
        kernel.evaluate({ ...pt, [inId]: pt[inId] - h });
        const vm = kernel.valueOf(outId);
        const fd = (vp - vm) / (2 * h);
        close(grad.partials[inId], fd, 1e-5);
      }
    }
    // Exact analytical derivative checks
    close(
      kernel.gradient(pt, oDb20, [gain]).partials[gain],
      20 / (pt[gain] * Math.LN10),
    );
    close(
      kernel.gradient(pt, oDb10, [gain]).partials[gain],
      10 / (pt[gain] * Math.LN10),
    );
    close(kernel.gradient(pt, oD3, [vx]).partials[vx], pt[fx]);
    close(kernel.gradient(pt, oCz, [vx]).partials[vx], pt[fy]);
    close(kernel.gradient(pt, oCz, [vy]).partials[vy], -pt[fx]);
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 5. User-Defined Pure Functions (`fn ...`) in v3 Worksheets + Compiled Autodiff
// ============================================================================
{
  // Parse standalone function definition (`=` and `:=`)
  const fnStmt = parse(
    "fn reynolds(rho, v, D, mu) = rho * v * D / mu",
    undefined,
    3,
  );
  assert.equal(fnStmt.name, "reynolds");
  assert.deepEqual(fnStmt.params, ["rho", "v", "D", "mu"]);
  assert.deepEqual(references(fnStmt.expression), []);

  const fnStmtColon = parse("fn area_rect(w, h) := w * h", undefined, 3);
  assert.equal(fnStmtColon.name, "area_rect");
  assert.deepEqual(fnStmtColon.params, ["w", "h"]);

  // Full engineering worksheet with Reynolds number, nested functions, global capture,
  // 1-arg functions, parameter shadowing safety, and variable juxtaposition coexistence
  const session = new RegionSession();
  try {
    const add = (text) => {
      const id = session.create();
      assert.equal(session.write(id, text).ok, true, `write failed: ${text}`);
      return id;
    };
    const fnRe = add("fn reynolds(rho, v, D, mu) = rho * v * D / mu");
    const fnSq = add("fn sq(x) := x^2");
    const fnHypot2 = add("fn hypot2(a, b) = sqrt(sq(a) + sq(b))");
    const fnHypot3 = add("fn hypot3(a, b, c) = sqrt(sq(hypot2(a, b)) + sq(c))");
    const cd = add("Cd := 0.32");
    const fnDrag = add("fn drag(rho, v, A) = 0.5 * rho * sq(v) * A * Cd");
    // Parameter shadowing safety: formal param `x` must NOT cycle with equation `x := double(5)`
    const fnDouble = add("fn double(x) = 2 * x");
    const xShadow = add("x := double(5)");

    const rhoAir = add("rho_air := 1.225 kg/m^3");
    const vCruise = add("v_cruise := 25 m/s");
    const chord = add("chord := 0.25 m");
    const muAir = add("mu_air := 1.81e-5 Pa*s");
    const wingArea = add("wing_area := 0.8 m^2");

    const reOut = add("Re := reynolds(rho_air, v_cruise, chord, mu_air)");
    const dragOut = add("F_drag := drag(rho_air, v_cruise, wing_area)");
    const sqOut = add("sq_v := sq(v_cruise)");
    const h3Out = add("v_mag := hypot3(3 m/s, 4 m/s, v_cruise)");
    // Coexistence with ordinary variable juxtaposition in v3
    const jA = add("j_a := 3");
    const jB = add("j_b := 4");
    const jProd = add("j_prod := j_a(j_b + 1)");
    const reCheck = add("Re >= 100000");

    const p = project(session.state);
    assert.equal(p.errors.size, 0, `Unexpected errors: ${[...p.errors]}`);
    close(
      p.solved.values.get("Re").value,
      (1.225 * 25 * 0.25) / 1.81e-5,
      1e-10,
    );
    assert.ok(same(p.solved.values.get("Re").dimension, [0, 0, 0, 0]));
    close(
      p.solved.values.get("F_drag").value,
      0.5 * 1.225 * 25 * 25 * 0.8 * 0.32,
      1e-10,
    );
    assert.ok(same(p.solved.values.get("F_drag").dimension, [1, 1, -2, 0]));
    close(p.solved.values.get("sq_v").value, 625);
    assert.ok(same(p.solved.values.get("sq_v").dimension, [0, 2, -2, 0]));
    close(p.solved.values.get("v_mag").value, Math.hypot(3, 4, 25));
    assert.ok(same(p.solved.values.get("v_mag").dimension, [0, 1, -1, 0]));
    close(p.solved.values.get("x").value, 10);
    close(p.solved.values.get("j_prod").value, 15);
    assert.equal(p.solved.constraints.get(reCheck).pass, true);

    // Upstream dependency binding tracking in worksheetProjection!
    assert.equal(p.bindings[reOut].reynolds, fnRe);
    assert.equal(p.bindings[dragOut].drag, fnDrag);
    assert.equal(p.bindings[fnDrag].Cd, cd);
    assert.equal(p.bindings[fnDrag].sq, fnSq);
    assert.equal(p.bindings[fnHypot3].hypot2, fnHypot2);
    assert.equal(p.bindings[fnHypot2].sq, fnSq);
    assert.equal(p.bindings[xShadow].double, fnDouble);
    assert.equal(
      p.bindings[fnDouble].x,
      undefined,
      "formal parameter must not bind to outer equation x",
    );

    // Compiled Float64 kernel + exact dual-number autodiff through user-defined functions!
    const kernel = compileDagKernel(
      session.state,
      [reOut, dragOut, sqOut, h3Out, xShadow, jProd],
      [reCheck],
      new Set([rhoAir, vCruise, chord, muAir, wingArea, cd]),
    );
    assert.ok(
      kernel,
      "Expected compiled Float64 kernel through user-defined functions",
    );
    const pt = {
      [rhoAir]: 1.1,
      [vCruise]: 30,
      [chord]: 0.3,
      [muAir]: 1.9e-5,
      [wingArea]: 0.9,
      [cd]: 0.4,
    };
    const ev = kernel.evaluate(pt);
    assert.equal(ev.diverged, false);
    close(kernel.valueOf(reOut), (1.1 * 30 * 0.3) / 1.9e-5);
    close(kernel.valueOf(dragOut), 0.5 * 1.1 * 900 * 0.9 * 0.4);
    close(kernel.valueOf(sqOut), 900);
    close(kernel.valueOf(h3Out), Math.hypot(3, 4, 30));
    close(kernel.valueOf(xShadow), 10);
    close(kernel.valueOf(jProd), 15);

    // Exact gradients through reynolds, nested drag (including global Cd!), and nested hypot3
    const gRe = kernel.gradient(pt, reOut, [rhoAir, vCruise, chord, muAir]);
    close(gRe.partials[rhoAir], (30 * 0.3) / 1.9e-5);
    close(gRe.partials[vCruise], (1.1 * 0.3) / 1.9e-5);
    close(gRe.partials[chord], (1.1 * 30) / 1.9e-5);
    close(gRe.partials[muAir], -(1.1 * 30 * 0.3) / (1.9e-5 * 1.9e-5));

    const gDrag = kernel.gradient(pt, dragOut, [rhoAir, vCruise, wingArea, cd]);
    close(gDrag.partials[vCruise], 1.1 * 30 * 0.9 * 0.4);
    close(gDrag.partials[cd], 0.5 * 1.1 * 900 * 0.9);

    const gH3 = kernel.gradient(pt, h3Out, [vCruise]);
    close(gH3.partials[vCruise], 30 / Math.hypot(3, 4, 30));

    // Incremental edit to captured global Cd and function definition + Undo/Redo
    assert.equal(session.write(cd, "Cd := 0.5").ok, true);
    close(
      project(session.state).solved.values.get("F_drag").value,
      0.5 * 1.225 * 625 * 0.8 * 0.5,
    );
    assert.equal(session.write(fnDouble, "fn double(x) = 3 * x").ok, true);
    close(project(session.state).solved.values.get("x").value, 15);
    session.undo();
    close(project(session.state).solved.values.get("x").value, 10);
    session.undo();
    close(
      project(session.state).solved.values.get("F_drag").value,
      0.5 * 1.225 * 625 * 0.8 * 0.32,
    );
  } finally {
    session.dispose();
  }

  // compileRowCalculation parity with solvePrepared when using user-defined functions
  {
    const rows = [
      prepareCalculation("f1", "fn scale(x) = x * k", 3),
      prepareCalculation("k", "k := 2", 3),
      prepareCalculation("a", "a := 5 m", 3),
      prepareCalculation("y", "y := scale(a)", 3),
    ];
    const compiled = compileRowCalculation(rows);
    for (const ov of [
      {},
      { a: { value: 7, dimension: [0, 1, 0, 0] } },
      { k: { value: 4, dimension: [0, 0, 0, 0] } },
      {
        a: { value: 3, dimension: [0, 1, 0, 0] },
        k: { value: 10, dimension: [0, 0, 0, 0] },
      },
    ]) {
      const expected = solvePrepared(rows, ov).solved;
      const actual = compiled(ov);
      assert.equal(actual.errors.size, 0);
      close(actual.values.get("y").value, expected.values.get("y").value);
    }
  }

  // Validation & error rejection for invalid function definitions, arity, recursion, & depth > 8
  for (const badDef of [
    "fn empty() = 1",
    "fn dup(x, x) = x",
    "fn too_many(a, b, c, d, e, f, g, h, i) = a",
    "fn bad_rel(x) <= 5",
    "fn reserved_p(pi) = pi",
    "fn reserved_unit(kg) = kg",
    "fn sin(x) = x",
    "fn fn(x) = x",
  ]) {
    assert.throws(
      () => parse(badDef, undefined, 3),
      `Expected parse rejection for: ${badDef}`,
    );
  }

  // Arity mismatch
  {
    const res = calculate([
      { id: "f", text: "fn add2(a, b) = a + b", x: 0, y: 0, mathVersion: 3 },
      { id: "y", text: "y := add2(1, 2, 3)", x: 0, y: 0, mathVersion: 3 },
    ]);
    assert.match(res.errors.get("y"), /expects 2 arguments, got 3/);
  }
  // Dimensional mismatch inside function body
  {
    const res = calculate([
      { id: "f", text: "fn add2(a, b) = a + b", x: 0, y: 0, mathVersion: 3 },
      { id: "y", text: "y := add2(1 m, 2 s)", x: 0, y: 0, mathVersion: 3 },
    ]);
    assert.match(res.errors.get("y"), /Units do not match/);
  }
  // Referencing function without calling it
  {
    const res = calculate([
      { id: "f", text: "fn add2(a, b) = a + b", x: 0, y: 0, mathVersion: 3 },
      { id: "y", text: "y := add2 + 1", x: 0, y: 0, mathVersion: 3 },
    ]);
    assert.match(res.errors.get("y"), /Call add2\(a, b\)/);
  }
  // Direct recursion rejected
  {
    const res = calculate([
      { id: "f", text: "fn rec(x) = rec(x) + 1", x: 0, y: 0, mathVersion: 3 },
      { id: "y", text: "y := rec(1)", x: 0, y: 0, mathVersion: 3 },
    ]);
    assert.ok(res.errors.size > 0);
    assert.match(res.errors.get("f") || res.errors.get("y"), /Circular/);
  }
  // Mutual recursion rejected
  {
    const res = calculate([
      { id: "fa", text: "fn fa(x) = fb(x) + 1", x: 0, y: 0, mathVersion: 3 },
      { id: "fb", text: "fn fb(x) = fa(x) + 1", x: 0, y: 0, mathVersion: 3 },
      { id: "y", text: "y := fa(1)", x: 0, y: 0, mathVersion: 3 },
    ]);
    assert.ok(res.errors.size > 0);
    assert.match(res.errors.get("fa") || res.errors.get("y"), /Circular/);
  }
  // Nesting depth > 8 rejected (9 nested levels)
  {
    const deep = [
      { id: "f1", text: "fn f1(x) = x + 1", x: 0, y: 0, mathVersion: 3 },
      { id: "f2", text: "fn f2(x) = f1(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "f3", text: "fn f3(x) = f2(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "f4", text: "fn f4(x) = f3(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "f5", text: "fn f5(x) = f4(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "f6", text: "fn f6(x) = f5(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "f7", text: "fn f7(x) = f6(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "f8", text: "fn f8(x) = f7(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "f9", text: "fn f9(x) = f8(x)", x: 0, y: 0, mathVersion: 3 },
      { id: "ok8", text: "ok8 := f8(1)", x: 0, y: 0, mathVersion: 3 },
      { id: "bad9", text: "bad9 := f9(1)", x: 0, y: 0, mathVersion: 3 },
    ];
    const res = calculate(deep);
    assert.equal(res.errors.has("ok8"), false, "depth 8 must succeed");
    assert.equal(res.values.get("ok8").value, 2);
    assert.match(res.errors.get("bad9"), /exceeds 8 levels/);
  }
}

console.log(
  "Math breakthrough checks passed: 39+ expanded engineering units + affine °F, v3 piecewise/conditional + 12 complex/vector functions + user-defined `fn` pure functions + compiled bytecode + exact autodiff.",
);
