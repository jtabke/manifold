import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { RegionSession } from "../src/regions/document.ts";
import {
  ExternalComputeRegistry,
  createSubprocessPythonExecutor,
} from "../src/regions/externalCompute.ts";
import {
  fitDiscrepancySurrogate,
  runMultiFidelityOptimization,
} from "../src/regions/multiFidelity.ts";

const WORKER_SCRIPT = fileURLToPath(
  new URL("../external_compute.py", import.meta.url),
);

const approx = (actual, expected, tol, label) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`,
  );
};

// ---------------------------------------------------------------------------
// 0. Unit tests for RbfDiscrepancyModel / fitDiscrepancySurrogate
// ---------------------------------------------------------------------------
{
  // Empty samples -> zero shift
  const m0 = fitDiscrepancySurrogate([]);
  assert.equal(m0.predict([1, 2]), 0);
  assert.equal(m0.meanBias, 0);
  assert.equal(m0.maxAbsTrainingError, 0);

  // 1 sample -> exact constant shift
  const m1 = fitDiscrepancySurrogate([{ x: [1.5, 2.5], delta: 4.2 }]);
  approx(m1.predict([0, 0]), 4.2, 1e-12, "1-point constant shift");
  approx(m1.predict([9, -3]), 4.2, 1e-12, "1-point constant shift far");
  approx(m1.meanBias, 4.2, 1e-12, "1-point meanBias");
  approx(m1.maxAbsTrainingError, 0, 1e-12, "1-point training error");

  // 2 samples in 2D (2 <= m <= d) -> exact linear interpolation along sampled axis,
  // zero spurious slope along unsampled orthogonal axis!
  const m2 = fitDiscrepancySurrogate(
    [
      { x: [0.2, 0.8], delta: 10 },
      { x: [0.6, 0.8], delta: 14 },
    ],
    {
      bounds: [
        { min: 0, max: 1 },
        { min: 0, max: 1 },
      ],
    },
  );
  approx(m2.predict([0.2, 0.8]), 10, 1e-6, "2-point interp p1");
  approx(m2.predict([0.6, 0.8]), 14, 1e-6, "2-point interp p2");
  approx(m2.predict([0.4, 0.8]), 12, 1e-5, "2-point midpoint");
  approx(m2.predict([0.4, 0.1]), 12, 1e-5, "2-point zero orthogonal slope");
  assert.ok(
    m2.maxAbsTrainingError < 1e-5,
    `2-point maxAbsTrainingError=${m2.maxAbsTrainingError}`,
  );

  // >d samples on nonlinear 2D discrepancy with both Multiquadric & TPS kernels
  const trueDelta = (x0, x1) =>
    0.5 * x0 * x0 - 0.3 * x1 * x1 + 0.4 * Math.sin(x0 + x1) + 1.2;
  const trainPts = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [0.5, 0.5],
    [0.25, 0.75],
    [0.75, 0.25],
    [0.2, 0.2],
    [0.8, 0.8],
  ].map(([x0, x1]) => ({ x: [x0, x1], delta: trueDelta(x0, x1) }));

  for (const kernel of ["multiquadric", "tps"]) {
    const surr = fitDiscrepancySurrogate(trainPts, {
      kernel,
      bounds: [
        { min: 0, max: 1 },
        { min: 0, max: 1 },
      ],
    });
    assert.equal(surr.kernel, kernel);
    assert.ok(
      surr.maxAbsTrainingError < 1e-4,
      `${kernel} training error too high: ${surr.maxAbsTrainingError}`,
    );
    const predMid = surr.predict([0.4, 0.6]);
    const trueMid = trueDelta(0.4, 0.6);
    approx(predMid, trueMid, 0.05, `${kernel} out-of-sample accuracy`);
  }
}

// ---------------------------------------------------------------------------
// Test 1: Analytical biased L0 vs true nonlinear L2 benchmark
// ---------------------------------------------------------------------------
{
  // True L2 optimum at (x1*, x2*) = (2.4, 1.7) with f_L2* = 5.0
  // L0 has ~20% nonlinear curvature error + linear drift shifting apparent L0 optimum to (1.6, 2.5),
  // where true f_L2(1.6, 2.5) ≈ 7.0454 (>40% worse than true optimum!).
  const trueOpt = { x1: 2.4, x2: 1.7 };
  const l0OnlyOpt = { x1: 1.6, x2: 2.5 };

  const evalL0 = ({ x1, x2 }) =>
    1.8 * (x1 - 1.6) ** 2 + 1.6 * (x2 - 2.5) ** 2 + 5.0;

  const evalL2 = async ({ x1, x2 }) =>
    1.5 * (x1 - 2.4) ** 2 +
    2.0 * (x2 - 1.7) ** 2 +
    0.4 * (x1 - 2.4) * (x2 - 1.7) +
    0.15 * (x1 - 2.4) ** 4 +
    5.0;

  const l2AtL0Opt = await evalL2(l0OnlyOpt);
  const trueL2Min = await evalL2(trueOpt);
  assert.ok(l2AtL0Opt > trueL2Min + 2.0, "Benchmark L0 optimum must be biased");

  const result = await runMultiFidelityOptimization({
    designInputs: [
      { id: "x1", min: 0.0, max: 4.0, initial: 1.6 },
      { id: "x2", min: 0.0, max: 4.0, initial: 2.5 },
    ],
    evaluateL0: evalL0,
    evaluateL2: evalL2,
    maxL2Evaluations: 15,
    initialAnchorPoints: 2,
    tolX: 1e-3,
    tolF: 1e-6,
  });

  const errX1 = Math.abs(result.bestInputs.x1 - trueOpt.x1);
  const errX2 = Math.abs(result.bestInputs.x2 - trueOpt.x2);
  const errObj = Math.abs(result.bestL2Value - trueL2Min);

  assert.ok(
    errX1 < 1e-2 && errX2 < 1e-2,
    `Expected convergence within 1e-2 of (${trueOpt.x1}, ${trueOpt.x2}), got (${result.bestInputs.x1.toFixed(5)}, ${result.bestInputs.x2.toFixed(5)})`,
  );
  assert.ok(
    errObj < 1e-2,
    `Expected L2 objective within 1e-2 of ${trueL2Min}, got ${result.bestL2Value}`,
  );
  assert.ok(
    result.bestL2Value < l2AtL0Opt - 2.0,
    `Multi-fidelity (${result.bestL2Value}) must dramatically beat L0-only optimum (${l2AtL0Opt})`,
  );
  assert.ok(
    result.l2Evaluations <= 15,
    `Expected <= 15 L2 evaluations, used ${result.l2Evaluations}`,
  );
  assert.ok(
    result.l0Evaluations > 200,
    `Expected > 200 L0 evaluations, ran ${result.l0Evaluations}`,
  );
  assert.ok(
    result.speedupFactor > 15,
    `Expected speedupFactor > 15, got ${result.speedupFactor}`,
  );
  approx(
    result.discrepancyAtOptimum,
    result.bestL2Value - result.bestL0Value,
    1e-12,
    "discrepancyAtOptimum consistency",
  );
  approx(result.initialL2Value, l2AtL0Opt, 1e-12, "initialL2Value");
  assert.ok(result.surrogateSummary.maxAbsTrainingError < 1e-3);
  assert.ok(result.history.length === result.l2Evaluations);

  console.log(
    `[Test 1 PASS] 2D nonlinear benchmark: best=(${result.bestInputs.x1.toFixed(4)}, ${result.bestInputs.x2.toFixed(4)}) vs true=(2.4, 1.7), L2=${result.bestL2Value.toFixed(5)} (L0-only L2=${l2AtL0Opt.toFixed(3)}), L2 evals=${result.l2Evaluations}, L0 evals=${result.l0Evaluations} (${result.speedupFactor.toFixed(1)}x)`,
  );
}

// ---------------------------------------------------------------------------
// Test 2: Constrained L0+L2 multi-fidelity optimization where L2 has a tighter
//         true constraint than L0
// ---------------------------------------------------------------------------
{
  // Minimize f(x1, x2) = x1 + 1.5*x2 (lower is better)
  // L0 thinks constraint is: x1^2 + x2^2 >= 1.0  (allows small x1, x2 -> L0 min at (1.0, 0.0) or (0.55, 0.83)?)
  // Wait: make interior constrained optimum clean:
  // Minimize f_L0(x1, x2) = (x1 - 0.2)^2 + (x2 - 0.2)^2 + 2.0
  // True L2 objective: f_L2(x1, x2) = (x1 - 0.2)^2 + (x2 - 0.2)^2 + 0.15*x1*x2 + 2.0
  // L0 constraint (optimistic): x1 + x2 >= 1.2  (margin = x1 + x2 - 1.2 >= 0)
  // L2 constraint (tighter true nonlinear buckling/thermal limit):
  //   x1 + x2 - 0.15*(x1 - 1.0)^2 >= 1.85  (margin = x1 + x2 - 0.15*(x1 - 1.0)^2 - 1.85 >= 0)
  // Notice L0-only constrained optimum is at x1 = 0.6, x2 = 0.6 (x1+x2 = 1.2),
  // which VIOLATES L2 constraint badly (margin = 1.2 - 0.024 - 1.85 = -0.674 < 0)!
  const evalL0 = ({ x1, x2 }) => ({
    objective: (x1 - 0.2) ** 2 + (x2 - 0.2) ** 2 + 2.0,
    constraints: {
      strength: x1 + x2 - 1.2,
    },
  });

  const evalL2 = async ({ x1, x2 }) => ({
    objective: (x1 - 0.2) ** 2 + (x2 - 0.2) ** 2 + 0.15 * x1 * x2 + 2.0,
    constraints: {
      strength: x1 + x2 - 0.15 * (x1 - 1.0) ** 2 - 1.85,
    },
  });

  // Verify L0-only optimum (0.6, 0.6) violates L2 constraint
  const l2AtL0ConstrainedOpt = await evalL2({ x1: 0.6, x2: 0.6 });
  assert.ok(
    l2AtL0ConstrainedOpt.constraints.strength < -0.5,
    "L0 constrained optimum must violate true L2 constraint",
  );

  // Start at a feasible conservative design (1.5, 1.5) where L2 margin = 3.0 - 0.0375 - 1.85 = +1.1125
  const result = await runMultiFidelityOptimization({
    designInputs: [
      { id: "x1", min: 0.2, max: 2.0, initial: 1.5 },
      { id: "x2", min: 0.2, max: 2.0, initial: 1.5 },
    ],
    evaluateL0: evalL0,
    evaluateL2: evalL2,
    maxL2Evaluations: 18,
    initialAnchorPoints: 2,
    tolX: 2e-3,
    tolF: 1e-5,
  });

  // Verify final design is strictly feasible on authoritative L2!
  const verifyL2 = await evalL2(result.bestInputs);
  assert.equal(result.bestFeasible, true, "Final solution must be L2-feasible");
  assert.ok(
    verifyL2.constraints.strength >= -1e-6,
    `Final L2 strength margin must be >= 0, got ${verifyL2.constraints.strength}`,
  );
  // True constrained optimum is near (0.93, 0.92), f_L2 ≈ 3.185 (vs initial f_L2(1.5, 1.5) = 5.7175!)
  assert.ok(
    result.bestL2Value < result.initialL2Value - 2.3,
    `Expected major constrained improvement from ${result.initialL2Value}, got ${result.bestL2Value}`,
  );
  assert.ok(
    result.bestL2Value < 3.25,
    `Expected near-optimal constrained L2 value < 3.25, got ${result.bestL2Value}`,
  );
  assert.equal(result.surrogateSummary.constraintSurrogateCount, 1);
  assert.ok(result.l0Evaluations > 200);

  console.log(
    `[Test 2 PASS] Constrained L0+L2: best=(${result.bestInputs.x1.toFixed(4)}, ${result.bestInputs.x2.toFixed(4)}), L2=${result.bestL2Value.toFixed(4)} (init=${result.initialL2Value.toFixed(3)}), L2 margin=${verifyL2.constraints.strength.toExponential(2)}, L2 evals=${result.l2Evaluations}`,
  );

  // 2b. Feasibility restoration: even starting at L0's L2-infeasible optimum (0.6, 0.6),
  //     the trust-region constraint surrogate restores L2 feasibility!
  const restored = await runMultiFidelityOptimization({
    designInputs: [
      { id: "x1", min: 0.2, max: 2.0, initial: 0.6 },
      { id: "x2", min: 0.2, max: 2.0, initial: 0.6 },
    ],
    evaluateL0: evalL0,
    evaluateL2: evalL2,
    maxL2Evaluations: 16,
    initialAnchorPoints: 2,
    tolX: 2e-3,
  });
  const verifyRestored = await evalL2(restored.bestInputs);
  assert.equal(
    restored.bestFeasible,
    true,
    "Restoration run must reach L2 feasibility",
  );
  assert.ok(
    verifyRestored.constraints.strength >= -1e-6,
    `Restored L2 margin must be >= 0, got ${verifyRestored.constraints.strength}`,
  );
  assert.ok(
    restored.bestL2Value < 3.3,
    `Restored L2 objective expected < 3.3, got ${restored.bestL2Value}`,
  );
}

// ---------------------------------------------------------------------------
// Test 3: End-to-end Manifold Page + ExternalComputeRegistry (`circuit.ac`
//         via `apps/canvas/external_compute.py`) with trust gate enforcement
// ---------------------------------------------------------------------------
{
  // Build a real Manifold worksheet Page for a 48V -> 12V @ 10A CCM Buck Converter:
  // - L0 worksheet analytical approximation omits capacitor ESR ripple loss and
  //   underestimates MOSFET switching crossover time (t_sw_l0 = 10 ns vs true L2 30 ns).
  // - True L2 `circuit.ac` (Python subprocess) includes full ripple RMS MOSFET + ESR
  //   conduction loss + true 30 ns switching loss:
  //     p_total_loss(f_sw) = I^2*R_ds + (dI^2/12)*(R_ds + R_esr) + 0.5*V_in*I*t_sw*f_sw
  //   Exact analytical L2 optimum:
  //     dI = 12*(1-0.25)/(10e-6 * f_sw) = 9e5 / f_sw
  //     A = (9e5)^2 / 12 * (0.05 + 0.03) = 5.4e9
  //     B = 0.5 * 48 * 10 * 30e-9 = 7.2e-6
  //     f_sw* = (2*A / B)^(1/3) = (1.5e15)^(1/3) ≈ 114,471.4 Hz (114.47 kHz)
  //   Whereas biased L0 predicts f_sw_L0* ≈ 141,154 Hz (23% off!).
  const session = new RegionSession();
  try {
    const add = (text, y) => {
      const id = session.create({ x: 40, y });
      const res = session.write(id, text);
      assert.ok(
        res.ok,
        `session.write("${text}") failed: ${JSON.stringify(res)}`,
      );
      return id;
    };

    add("v_in = 48 V", 40);
    add("v_out = 12 V", 90);
    add("i_load = 10 A", 140);
    add("l_ind = 10 uH", 190);
    add("c_out = 100 uF", 240);
    add("r_ds = 50 mOhm", 290);
    add("r_esr = 30 mOhm", 340);
    add("t_sw_l0 = 10 ns", 390);
    add("f_sw = 220 kHz", 440);
    add("duty = v_out / v_in", 490);
    add("i_ripple_l0 = (v_out * (1 - duty)) / (l_ind * f_sw)", 540);
    // Deliberately simplified L0 power loss (omits r_esr ripple loss & uses biased t_sw_l0)
    add(
      "p_loss_l0 = (i_load^2 + i_ripple_l0^2 / 12) * r_ds + 0.5 * v_in * i_load * t_sw_l0 * f_sw",
      590,
    );
    add("v_ripple_l0 = i_ripple_l0 * r_esr", 640);
    add("v_ripple_l0 <= 0.35 V", 690);

    const page = session.state;

    // Register real Python subprocess adapters from apps/canvas/external_compute.py
    const bridge = createSubprocessPythonExecutor({
      workerScriptPath: WORKER_SCRIPT,
    });
    const registrations = await bridge.createAdapterRegistrations({
      allowExecution: true,
    });

    let externalExecCount = 0;
    const registry = new ExternalComputeRegistry();
    for (const reg of registrations) {
      if (reg.spec.id === "circuit.ac") {
        registry.register({
          ...reg,
          executor: async (ctx) => {
            externalExecCount++;
            return reg.executor(ctx);
          },
        });
      } else {
        registry.register(reg);
      }
    }

    const basePageRequest = {
      page,
      objective: "p_loss_l0",
      designInputs: [
        { id: "f_sw", min: 50_000, max: 300_000, initial: 220_000 },
      ],
      l2Adapter: {
        registry,
        adapterId: "circuit.ac",
        adapterVersion: "1.0.0",
        inputMap: {
          v_in: "v_in",
          v_out: "v_out",
          i_load: "i_load",
          f_sw: "f_sw",
          l_ind: "l_ind",
          c_out: "c_out",
          r_ds: "r_ds",
          r_esr: "r_esr",
        },
        outputPort: "p_total_loss",
        options: { topology: "buck", t_sw: 30e-9 },
        constraints: [
          {
            outputPort: "v_ripple",
            relation: "<=",
            bound: 0.35,
            label: "Output voltage ripple <= 0.35 V",
          },
        ],
      },
      maxL2Evaluations: 12,
      initialAnchorPoints: 2,
      tolX: 1e-3,
    };

    // 3a. Trust boundary: allowExecution omitted or false MUST be rejected with ZERO executions!
    await assert.rejects(
      () => runMultiFidelityOptimization(basePageRequest),
      /Explicit execution approval required/i,
    );
    await assert.rejects(
      () =>
        runMultiFidelityOptimization({
          ...basePageRequest,
          l2Adapter: { ...basePageRequest.l2Adapter, allowExecution: false },
        }),
      /Explicit execution approval required/i,
    );
    assert.equal(
      externalExecCount,
      0,
      "External L2 executor MUST NEVER run when allowExecution !== true",
    );

    // 3b. Run real Page + ExternalComputeRegistry (circuit.ac Python subprocess) optimization!
    const pageResult = await runMultiFidelityOptimization({
      ...basePageRequest,
      l2Adapter: { ...basePageRequest.l2Adapter, allowExecution: true },
    });

    const exactTrueFsw = Math.cbrt((2 * 5.4e9) / 7.2e-6); // ~114,471.4 Hz
    const exactTrueLoss =
      10 * 10 * 0.05 +
      5.4e9 / (exactTrueFsw * exactTrueFsw) +
      7.2e-6 * exactTrueFsw; // ~6.2363 W

    // Check convergence to true L2 optimum (within 1.5% in frequency and 0.005 W in loss!)
    const freqRelErr =
      Math.abs(pageResult.bestInputs.f_sw - exactTrueFsw) / exactTrueFsw;
    assert.ok(
      freqRelErr < 0.015,
      `Expected f_sw within 1.5% of ${exactTrueFsw.toFixed(1)} Hz, got ${pageResult.bestInputs.f_sw.toFixed(1)} Hz (err=${(freqRelErr * 100).toFixed(2)}%)`,
    );
    approx(
      pageResult.bestL2Value,
      exactTrueLoss,
      0.005,
      "Page + circuit.ac true L2 min power loss [W]",
    );
    assert.equal(
      pageResult.bestFeasible,
      true,
      "Final buck design must be L2-feasible",
    );
    assert.ok(
      pageResult.bestL2Value < pageResult.initialL2Value - 0.4,
      `Expected substantial improvement from initial ${pageResult.initialL2Value.toFixed(3)} W -> ${pageResult.bestL2Value.toFixed(3)} W`,
    );
    assert.ok(
      pageResult.l2Evaluations <= 12,
      `Expected <= 12 L2 subprocess calls, got ${pageResult.l2Evaluations}`,
    );
    assert.ok(
      pageResult.l0Evaluations > 200,
      `Expected > 200 compiled-DAG L0 evals, got ${pageResult.l0Evaluations}`,
    );
    assert.ok(
      Array.isArray(pageResult.receipts) &&
        pageResult.receipts.length === pageResult.l2Evaluations,
      "Expected one content-addressed receipt per L2 evaluation",
    );
    assert.ok(
      pageResult.receipts.every(
        (r) =>
          r.status === "ok" &&
          r.physicalValidity === "not-assessed" &&
          r.requestKey.length === 64,
      ),
      "All L2 receipts must be valid, content-addressed, and honest about physicalValidity",
    );

    console.log(
      `[Test 3 PASS] Page + ExternalComputeRegistry (circuit.ac): best f_sw=${(pageResult.bestInputs.f_sw / 1e3).toFixed(2)} kHz (exact=${(exactTrueFsw / 1e3).toFixed(2)} kHz), L2 loss=${pageResult.bestL2Value.toFixed(4)} W (init=${pageResult.initialL2Value.toFixed(4)} W), L2 evals=${pageResult.l2Evaluations}, L0 evals=${pageResult.l0Evaluations} (${pageResult.speedupFactor.toFixed(1)}x)`,
    );
  } finally {
    session.dispose?.();
  }
}

console.log("check-multi-fidelity: all assertions passed.");
