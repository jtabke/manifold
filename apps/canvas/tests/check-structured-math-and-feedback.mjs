import assert from "node:assert/strict";
import { same } from "../src/notebook/math.ts";
import { scientificQuantity } from "../src/notebook/scientific.ts";
import {
  complexQuantity,
  polarQuantity,
  fromRealQuantity,
  cadd,
  csub,
  cmul,
  cdiv,
  cneg,
  cconj,
  cabs,
  carg,
  cpow,
  cparallel,
  impedanceR,
  impedanceL,
  impedanceC,
  bodeResponse,
  vectorQuantity,
  matrixQuantity,
  vadd,
  vsub,
  vscale,
  vdot,
  vcross,
  vnorm,
  vunit,
  madd,
  msub,
  mscale,
  mtranspose,
  mmul,
  mvec,
  mdet,
  minv,
  mlinsolve,
} from "../src/notebook/structuredMath.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { evaluateMissionProfile } from "../src/regions/missionProfile.ts";

const approx = (actual, expected, tol = 1e-6, label = "") => {
  assert(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`,
  );
};

// ============================================================================
// 1. Units-Aware Complex Numbers & AC RLC / Bode Analysis
// ============================================================================
{
  const R = scientificQuantity(100, "ohm");
  const L = scientificQuantity(10, "mH"); // 0.01 H
  const C = scientificQuantity(10, "uF"); // 1e-5 F

  // Exact resonant frequency: f0 = 1 / (2 * pi * sqrt(L * C))
  const f0Val = 1 / (2 * Math.PI * Math.sqrt(L.value * C.value));
  const f0Hz = scientificQuantity(f0Val, "Hz");
  const w0RadS = scientificQuantity(2 * Math.PI * f0Val, "rad/s");

  const zR = impedanceR(R);
  const zL_hz = impedanceL(L, f0Hz);
  const zL_rad = impedanceL(L, w0RadS);
  const zC_hz = impedanceC(C, f0Hz);
  const zC_rad = impedanceC(C, w0RadS);

  // Hz and rad/s inputs produce identical impedances in Ohms
  approx(zL_hz.im, zL_rad.im, 1e-9, "Z_L Hz vs rad/s");
  approx(zC_hz.im, zC_rad.im, 1e-9, "Z_C Hz vs rad/s");
  assert.equal(same(zR.dimension, [1, 2, -3, 0, -2]), true);
  assert.equal(same(zL_hz.dimension, zR.dimension), true);
  assert.equal(same(zC_hz.dimension, zR.dimension), true);

  // Series RLC at resonance: Im(Z) = 0, |Z| = R, phase = 0 rad
  const zSeries = cadd(zR, cadd(zL_hz, zC_hz));
  approx(zSeries.re, 100, 1e-9, "Series RLC Re(Z) at f0");
  approx(zSeries.im, 0, 1e-9, "Series RLC Im(Z) at f0");
  approx(cabs(zSeries).value, 100, 1e-9, "Series RLC |Z| at f0");
  approx(carg(zSeries).value, 0, 1e-12, "Series RLC phase at f0");
  assert.equal(same(carg(zSeries).dimension, [0, 0, 0, 0, 0, 0, 0, 1]), true);

  // Off-resonance series & parallel RLC impedance
  const fOff = scientificQuantity(f0Val * 2, "Hz");
  const zL2 = impedanceL(L, fOff);
  const zC2 = impedanceC(C, fOff);
  const zPar = cparallel(zR, cparallel(zL2, zC2));
  // Verify exact Y_total = 1/R + 1/(j w L) + j w C => Z_par = 1 / Y_total
  const one = complexQuantity(1, 0);
  const yTot = cadd(cdiv(one, zR), cadd(cdiv(one, zL2), cdiv(one, zC2)));
  const zParCheck = cdiv(one, yTot);
  approx(zPar.re, zParCheck.re, 1e-9, "Parallel RLC Re");
  approx(zPar.im, zParCheck.im, 1e-9, "Parallel RLC Im");
  assert.equal(same(zPar.dimension, zR.dimension), true);

  // Ohm's law with phasors: V = 10 V ∠ 30° -> I = V / Z_par in Amperes, S = V * conj(I) in VA/W
  const V = polarQuantity(10, Math.PI / 6, "V");
  const I = cdiv(V, zPar);
  assert.equal(same(I.dimension, [0, 0, 0, 0, 1]), true, "Current in A");
  const S = cmul(V, cconj(I));
  assert.equal(same(S.dimension, [1, 2, -3, 0]), true, "Complex power in W");
  approx(cabs(csub(cmul(I, zPar), V)).value, 0, 1e-12, "I * Z = V");

  // Algebra helpers: fromRealQuantity, cneg, cpow
  const zReal = fromRealQuantity(scientificQuantity(2, "m"));
  const zCubed = cpow(zReal, 3);
  approx(zCubed.re, 8, 1e-12, "2 m ^ 3");
  assert.equal(same(zCubed.dimension, [0, 3, 0, 0]), true);
  const zInv = cpow(complexQuantity(0, 2, "s"), -2); // (2j s)^-2 = -0.25 s^-2
  approx(zInv.re, -0.25, 1e-12, "(2j)^-2 re");
  approx(zInv.im, 0, 1e-12, "(2j)^-2 im");
  assert.equal(same(zInv.dimension, [0, 0, -2, 0]), true);
  assert.equal(cneg(complexQuantity(3, -4)).re, -3);
  assert.equal(cneg(complexQuantity(3, -4)).im, 4);

  // Bode response: 1st-order RC low-pass H(s) = 1 / (R*C*s + 1) at cutoff fc = 1/(2*pi*R*C)
  const tau = R.value * C.value; // 1 ms
  const fc = 1 / (2 * Math.PI * tau);
  const bodeAtFc = bodeResponse([1], [tau, 1], fc);
  approx(bodeAtFc.freqHz, fc, 1e-9, "Bode fc");
  approx(bodeAtFc.magnitude, Math.SQRT1_2, 1e-9, "Bode |H(fc)| = 1/sqrt(2)");
  approx(bodeAtFc.magnitudeDb, -3.0102999566, 1e-4, "Bode -3.0103 dB at fc");
  approx(bodeAtFc.phaseDeg, -45, 1e-9, "Bode -45 deg at fc");

  // Bode also accepts Quantity frequency (Hz or rad/s)
  const bodeQty = bodeResponse(
    [1],
    [tau, 1],
    scientificQuantity(1 / tau, "rad/s"),
  );
  approx(bodeQty.magnitudeDb, -3.0102999566, 1e-4, "Bode Quantity rad/s");
  approx(bodeQty.phaseDeg, -45, 1e-9, "Bode Quantity phase");

  // Dimensional mismatch, singularity, and immutability checks
  assert.throws(() => cadd(zR, V), /Units do not match/);
  assert.throws(() => csub(zR, I), /Units do not match/);
  assert.throws(() => cparallel(zR, V), /Units do not match/);
  assert.throws(() => cparallel(zL_hz, zC_hz), /singular/i); // lossless LC pole
  assert.throws(
    () => cdiv(V, complexQuantity(0, 0, "ohm")),
    /Division by zero/,
  );
  assert.throws(() => carg(complexQuantity(0, 0)), /undefined/i);
  assert.throws(() => impedanceR(L), /Units do not match/);
  assert.throws(() => impedanceL(R, f0Hz), /Units do not match/);
  assert.throws(() => impedanceC(C, scientificQuantity(0, "Hz")), /infinite/i);
  assert.throws(() => impedanceL(L, scientificQuantity(5, "m")), /Frequency/);
  assert.throws(() => complexQuantity(NaN, 0), /finite/);
  assert.throws(() => (zSeries.re = 999), TypeError);
  assert.throws(() => (zSeries.dimension[0] = 99), TypeError);
}

// ============================================================================
// 2. Units-Aware Vector & Matrix Engineering Algebra
// ============================================================================
{
  // 3D torque: tau = r [m] x F [N] -> [N*m] = [kg*m^2/s^2]
  const r = vectorQuantity([2, 0, 0], "m");
  const F = vectorQuantity([0, 50, 0], "N");
  const tau = vcross(r, F);
  assert.deepEqual([...tau.values], [0, 0, 100]);
  assert.equal(same(tau.dimension, [1, 2, -2, 0]), true, "Torque in N·m");

  // Right-hand rule & orthogonality: r · (r x F) = 0 and F · (r x F) = 0
  approx(vdot(r, tau).value, 0, 1e-12, "r orthogonal to r x F");
  approx(vdot(F, tau).value, 0, 1e-12, "F orthogonal to r x F");

  // Work W = F · d in Joules
  const d = vectorQuantity([3, 4, 0], "m");
  const work = vdot(F, d);
  approx(work.value, 200, 1e-12, "Work = F · d");
  assert.equal(same(work.dimension, [1, 2, -2, 0]), true, "Work in J");

  // vnorm, vunit, vadd, vsub, vscale (both arg orders + dimensional scalar)
  approx(vnorm(d).value, 5, 1e-12, "||d|| = 5 m");
  assert.equal(same(vnorm(d).dimension, [0, 1, 0, 0]), true);
  const dHat = vunit(d);
  approx(vnorm(dHat).value, 1, 1e-12, "||vunit(d)|| = 1");
  assert.equal(same(dHat.dimension, [0, 0, 0, 0]), true);
  assert.deepEqual([...vadd(r, d).values], [5, 4, 0]);
  assert.deepEqual([...vsub(d, r).values], [1, 4, 0]);
  const vVel = vscale(d, scientificQuantity(0.5, "Hz")); // m * s^-1 = m/s
  assert.deepEqual([...vVel.values], [1.5, 2, 0]);
  assert.equal(same(vVel.dimension, [0, 1, -1, 0]), true);
  const vVel2 = vscale(scientificQuantity(0.5, "Hz"), d);
  assert.deepEqual([...vVel2.values], [1.5, 2, 0]);

  // 2-Spring series stiffness matrix K [N/m] * u [m] = F [N]
  // k1 = 1000 N/m (ground to node 1), k2 = 2000 N/m (node 1 to node 2)
  // K = [[k1 + k2, -k2], [-k2, k2]] = [[3000, -2000], [-2000, 2000]] N/m
  // F = [100, 200] N => u1 = (100+200)/1000 = 0.3 m, u2 = 0.3 + 200/2000 = 0.4 m
  const K = matrixQuantity(
    [
      [3000, -2000],
      [-2000, 2000],
    ],
    "N/m",
  );
  const fVec = vectorQuantity([100, 200], "N");
  const u = mlinsolve(K, fVec);
  approx(u.values[0], 0.3, 1e-12, "Node 1 displacement");
  approx(u.values[1], 0.4, 1e-12, "Node 2 displacement");
  assert.equal(same(u.dimension, [0, 1, 0, 0]), true, "Displacement in m");

  // Forward check K * u = F
  const fCheck = mvec(K, u);
  approx(fCheck.values[0], 100, 1e-10, "K*u F1");
  approx(fCheck.values[1], 200, 1e-10, "K*u F2");
  assert.equal(same(fCheck.dimension, fVec.dimension), true);

  // Matrix inverse & determinant
  const detK = mdet(K);
  approx(detK.value, 2e6, 1e-6, "det(K) = k1 * k2");
  assert.equal(same(detK.dimension, [2, 0, -4, 0]), true, "det(K) in (N/m)^2");

  const Kinv = minv(K);
  assert.equal(same(Kinv.dimension, [-1, 0, 2, 0]), true, "K^-1 in m/N");
  const I = mmul(K, Kinv);
  assert.equal(same(I.dimension, [0, 0, 0, 0]), true, "K * K^-1 dimensionless");
  approx(I.values[0][0], 1, 1e-12);
  approx(I.values[0][1], 0, 1e-12);
  approx(I.values[1][0], 0, 1e-12);
  approx(I.values[1][1], 1, 1e-12);

  // madd, msub, mscale, mtranspose
  const K2 = madd(K, K);
  assert.deepEqual(
    K2.values.map((row) => [...row]),
    [
      [6000, -4000],
      [-4000, 4000],
    ],
  );
  const Kzero = msub(K, K);
  assert.equal(Kzero.values[0][0], 0);
  const Kt = mtranspose(
    matrixQuantity(
      [
        [1, 2, 3],
        [4, 5, 6],
      ],
      "m",
    ),
  );
  assert.equal(Kt.rows, 3);
  assert.equal(Kt.cols, 2);
  assert.equal(Kt.values[2][1], 6);
  const mScaled = mscale(2, K);
  assert.equal(mScaled.values[0][0], 6000);

  // Extreme SI scale check: picofarad capacitance matrix [1e-12 F]
  const Cmat = matrixQuantity(
    [
      [2, -1],
      [-1, 2],
    ],
    "pF",
  );
  const Qvec = vectorQuantity([3e-12, 0], "C");
  const Vvec = mlinsolve(Cmat, Qvec); // [2 V, 1 V]
  approx(Vvec.values[0], 2, 1e-10, "pF matrix V1");
  approx(Vvec.values[1], 1, 1e-10, "pF matrix V2");
  assert.equal(same(Vvec.dimension, [1, 2, -3, 0, -1]), true, "Voltage in V");

  // Error & immutability checks
  assert.throws(() => vadd(r, F), /Units do not match/);
  assert.throws(
    () => vcross(vectorQuantity([1, 2]), vectorQuantity([3, 4])),
    /3D/,
  );
  assert.throws(() => vunit(vectorQuantity([0, 0, 0], "m")), /zero/i);
  assert.throws(
    () =>
      madd(
        K,
        matrixQuantity(
          [
            [1, 2],
            [3, 4],
          ],
          "m",
        ),
      ),
    /Units do not match/,
  );
  assert.throws(() => matrixQuantity([[1, 2], [3]]), /rectangular/i);
  assert.throws(
    () => vectorQuantity(new Array(65).fill(1)),
    /between 1 and 64/,
  );
  const singular = matrixQuantity(
    [
      [1, 2],
      [2, 4],
    ],
    "N/m",
  );
  assert.throws(() => mlinsolve(singular, fVec), /singular/i);
  assert.throws(() => minv(singular), /singular/i);
  assert.throws(() => (u.values[0] = 99), TypeError);
  assert.throws(() => (K.values[0][0] = 99), TypeError);
}

// ============================================================================
// 3. Live Transient ODE -> Worksheet DAG Feedback
// ============================================================================
{
  const session = new RegionSession();
  const addEq = (text, x, y) => {
    const id = session.create({ x, y });
    const res = session.write(id, text);
    assert.equal(res.ok, true, `Failed equation ${text}: ${res.error}`);
    return id;
  };

  // Thermal RC worksheet:
  // dT/dt = p_loss / c_th - (1 / (r_th * c_th)) * (T - t_amb)
  // Exact analytical solution for step power P over duration t:
  // T(t) = t_amb + p_loss * r_th * (1 - exp(-t / (r_th * c_th)))
  const pLossId = addEq("p_loss = 40 W", 40, 40);
  const rThId = addEq("r_th = 1.5 K/W", 40, 80);
  const cThId = addEq("c_th = 20 J/K", 40, 120);
  const tAmbId = addEq("t_amb = 298.15 K", 40, 160);
  const heatRateId = addEq("heat_rate = p_loss / c_th", 40, 200);
  const decayRateId = addEq("decay_rate = 1 / (r_th * c_th)", 40, 240);

  // Target worksheet region receiving live transient peak from ODE exportBindings
  const tPeakId = addEq("t_peak = 298.15 K", 340, 40);
  const dtRiseId = addEq("dt_rise = 0 K", 340, 80);
  // Downstream equation and constraint driven by live transient peak!
  const deratingId = addEq(
    "derating = (t_peak - 298.15 K) * 0.01 / K",
    340,
    120,
  );
  const limitId = addEq("t_peak <= 398.15 K", 340, 160);

  const missionSpec = {
    mode: "state-space",
    energyStore: "battery",
    segments: [],
    states: [
      {
        id: "tj",
        name: "Junction Temp",
        unit: "K",
        initialId: tAmbId,
        max: 398.15,
      },
    ],
    phases: [
      {
        id: "ph-load",
        name: "Full Load",
        durationS: 120,
        rates: {
          tj: {
            rateId: heatRateId,
            decayId: decayRateId,
            eqId: tAmbId,
          },
        },
      },
    ],
    exportBindings: [
      { regionId: tPeakId, stateId: "tj", metric: "max" },
      { regionId: dtRiseId, stateId: "tj", metric: "delta" },
    ],
  };

  session.createLiveView(
    {
      title: "Thermal RC Transient",
      width: 560,
      height: 360,
      columns: 1,
      panels: [
        {
          id: "panel-rc",
          title: "Junction Thermal ODE",
          kind: "mission",
          mission: missionSpec,
        },
      ],
    },
    { x: 660, y: 40 },
  );

  // Baseline check at p_loss = 40 W:
  // tau = 1.5 * 20 = 30 s, t = 120 s => T_peak = 298.15 + 60 * (1 - exp(-4))
  const expected40 = 298.15 + 40 * 1.5 * (1 - Math.exp(-120 / 30));
  const p1 = project(session.state);
  const missionEval1 = evaluateMissionProfile(session.state, missionSpec);
  const tPeak1 = p1.solved.values.get("t_peak");
  const dtRise1 = p1.solved.values.get("dt_rise");
  const derating1 = p1.solved.values.get("derating");
  const check1 = p1.solved.constraints.get(limitId);

  approx(tPeak1.value, expected40, 1e-3, "Live t_peak at 40 W");
  approx(
    tPeak1.value,
    missionEval1.exportValues[0].value,
    1e-9,
    "project() matches evaluateMissionProfile()",
  );
  approx(dtRise1.value, expected40 - 298.15, 1e-3, "Live dt_rise delta");
  approx(
    derating1.value,
    (expected40 - 298.15) * 0.01,
    1e-4,
    "Downstream derating at 40 W",
  );
  assert.equal(same(tPeak1.dimension, [0, 0, 0, 1]), true);
  assert.equal(check1?.pass, true, "t_peak <= 398.15 K passes at 40 W");

  // Immutability check on live-feedback solved projection
  assert.throws(() => p1.solved.values.set("t_peak", tPeak1));
  assert.throws(() => (tPeak1.dimension[3] = 99), TypeError);

  // Increase p_loss = 80 W -> t_peak, dt_rise, derating & constraint MUST update automatically!
  assert.equal(session.write(pLossId, "p_loss = 80 W").ok, true);
  const expected80 = 298.15 + 80 * 1.5 * (1 - Math.exp(-120 / 30)); // ~415.95 K > 398.15 K
  const p2 = project(session.state);
  const tPeak2 = p2.solved.values.get("t_peak");
  const derating2 = p2.solved.values.get("derating");
  const check2 = p2.solved.constraints.get(limitId);

  approx(tPeak2.value, expected80, 1e-3, "Live t_peak at 80 W");
  approx(
    derating2.value,
    (expected80 - 298.15) * 0.01,
    1e-4,
    "Downstream derating at 80 W",
  );
  assert.equal(check2?.pass, false, "t_peak <= 398.15 K flips to FAIL at 80 W");

  // Undo restores p_loss = 40 W and flips constraint back to PASS
  session.undo();
  assert.equal(
    project(session.state).solved.constraints.get(limitId)?.pass,
    true,
  );

  // Scenario isolation: branch scenario with p_loss = 80 W does not pollute original
  const hotBranch = session.branch();
  assert.equal(session.write(pLossId, "p_loss = 80 W").ok, true);
  assert.equal(
    project(session.state, hotBranch).solved.constraints.get(limitId)?.pass,
    false,
  );
  assert.equal(
    project(session.state, "original").solved.constraints.get(limitId)?.pass,
    true,
  );
  session.switchContext("original");

  // Cycle guard test: direct self-reference (heatRateId) AND transitive upstream ancestor (pLossId)
  // must be safely skipped without corrupting upstream inputs or hanging!
  session.createLiveView(
    {
      title: "Cyclic Export Guard Test",
      width: 560,
      height: 360,
      columns: 1,
      panels: [
        {
          id: "panel-cyclic",
          title: "Self-Referential ODE",
          kind: "mission",
          mission: {
            ...missionSpec,
            exportBindings: [
              { regionId: heatRateId, stateId: "tj", metric: "max" }, // direct mission input
              { regionId: pLossId, stateId: "tj", metric: "max" }, // transitive ancestor of heatRateId
            ],
          },
        },
      ],
    },
    { x: 660, y: 440 },
  );
  const pCyclic = project(session.state);
  approx(
    pCyclic.solved.values.get("p_loss").value,
    40,
    1e-12,
    "Cycle guard preserves upstream ancestor p_loss",
  );
  approx(
    pCyclic.solved.values.get("heat_rate").value,
    2,
    1e-12,
    "Cycle guard preserves direct mission input heat_rate",
  );

  // Absolute Celsius (°C) target region feedback check
  const cSession = new RegionSession();
  const cPow = cSession.create({ x: 40, y: 40 });
  assert.equal(cSession.write(cPow, "p_w = 50").ok, true);
  const cPeak = cSession.create({ x: 40, y: 80 });
  assert.equal(cSession.write(cPeak, "t_j_peak = 25 °C").ok, true);
  const cMargin = cSession.create({ x: 40, y: 120 });
  assert.equal(
    cSession.write(cMargin, "t_margin = 125 °C - t_j_peak").ok,
    true,
  );
  const cCheck = cSession.create({ x: 40, y: 160 });
  assert.equal(cSession.write(cCheck, "t_j_peak <= 125 °C").ok, true);
  cSession.createLiveView(
    {
      title: "Celsius Thermal ODE",
      width: 520,
      height: 320,
      columns: 1,
      panels: [
        {
          id: "panel-c",
          kind: "mission",
          mission: {
            mode: "state-space",
            energyStore: "battery",
            segments: [],
            states: [
              { id: "tj", name: "Tj", unit: "°C", initial: 25, max: 125 },
            ],
            phases: [
              {
                id: "p1",
                name: "Load",
                durationS: 200,
                rates: {
                  tj: { rateId: cPow, rateScale: 0.05, decay: 0.04, eq: 25 },
                },
              },
            ],
            exportBindings: [{ regionId: cPeak, stateId: "tj", metric: "max" }],
          },
        },
      ],
    },
    { x: 400, y: 40 },
  );
  // Steady-state Celsius rise = (50 * 0.05) / 0.04 = 62.5°C -> Tj_peak ~ 87.5°C (360.65 K)
  const pC = project(cSession.state);
  approx(
    pC.solved.values.get("t_j_peak").value - 273.15,
    87.5,
    0.05,
    "Absolute °C peak",
  );
  approx(
    pC.solved.values.get("t_margin").value,
    37.5,
    0.05,
    "Absolute °C margin in K",
  );
  assert.equal(pC.solved.constraints.get(cCheck)?.pass, true);
  // Push p_w = 100 -> steady-state rise = 125°C -> Tj_peak ~ 150°C > 125°C -> FAIL
  assert.equal(cSession.write(cPow, "p_w = 100").ok, true);
  assert.equal(
    project(cSession.state).solved.constraints.get(cCheck)?.pass,
    false,
  );

  session.dispose();
  cSession.dispose();
}

console.log(
  "Structured math (complex RLC/Bode, 3D vectors, stiffness matrix mlinsolve) and live transient ODE -> worksheet DAG feedback checks passed.",
);
