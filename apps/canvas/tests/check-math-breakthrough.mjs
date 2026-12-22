import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  calculate,
  display,
  evaluate,
  parse,
  references,
  same,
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

console.log(
  "Math breakthrough checks passed: 39+ expanded engineering units + affine °F, v3 piecewise/conditional functions + compiled bytecode + exact autodiff, and absolute °C/°F compiled kernel parity.",
);
