import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  assimilateBenchTelemetry,
  detectModelDiscrepancy,
} from "../src/regions/bayesianAssimilation.ts";
import {
  createSeededRng,
  sampleStandardNormal,
} from "../src/regions/solverMath.ts";

function addRegions(session, lines) {
  return lines.map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok, `Failed to write: ${text}`);
    return id;
  });
}

// ---------------------------------------------------------------------------
// Test 1: Exact Conjugate Gaussian Benchmark (y = theta * x)
// ---------------------------------------------------------------------------
{
  const s = new RegionSession();
  try {
    const [xId, thetaId, yId] = addRegions(s, [
      "x = 1",
      "theta = 2.5",
      "y = theta * x",
    ]);

    const mu0 = 2.5;
    const sigma0 = 1.2;
    const sigmaObs = 0.4;
    const points = [
      { x: 1.0, y: 3.95 },
      { x: 2.0, y: 8.2 },
      { x: 3.0, y: 11.8 },
      { x: 4.0, y: 16.35 },
      { x: 5.0, y: 19.9 },
      { x: 6.0, y: 24.1 },
    ];

    // Closed-form conjugate Gaussian posterior:
    //   sigma_post^(-2) = sigma0^(-2) + sum(x_k^2 / sigma_obs^2)
    //   mu_post         = sigma_post^2 * (mu0 / sigma0^2 + sum(x_k * y_k / sigma_obs^2))
    const precPrior = 1 / (sigma0 * sigma0);
    const precData = points.reduce(
      (acc, p) => acc + (p.x * p.x) / (sigmaObs * sigmaObs),
      0,
    );
    const exactVar = 1 / (precPrior + precData);
    const exactSigma = Math.sqrt(exactVar);
    const exactMean =
      exactVar *
      (mu0 * precPrior +
        points.reduce(
          (acc, p) => acc + (p.x * p.y) / (sigmaObs * sigmaObs),
          0,
        ));

    const res = assimilateBenchTelemetry(s.state, {
      outputId: "@y",
      parameters: [{ id: "@theta", priorMean: mu0, priorSigma: sigma0 }],
      observations: points.map((p) => ({
        inputs: { "@x": p.x },
        observed: p.y,
        measurementSigma: sigmaObs,
      })),
    });

    assert.equal(res.converged, true);
    assert.equal(res.observationCount, points.length);
    assert.equal(res.outputId, yId);
    assert.equal(res.outputName, "y");
    assert.equal(res.posteriors.length, 1);

    const post = res.posteriors[0];
    assert.equal(post.id, thetaId);
    assert.equal(post.name, "theta");
    assert.ok(
      Math.abs(post.posteriorMean - exactMean) < 1e-6,
      `Expected posteriorMean ${exactMean}, got ${post.posteriorMean}`,
    );
    assert.ok(
      Math.abs(post.posteriorSigma - exactSigma) < 1e-6,
      `Expected posteriorSigma ${exactSigma}, got ${post.posteriorSigma}`,
    );
    assert.ok(
      Math.abs(res.covarianceMatrix[0][0] - exactVar) < 1e-6,
      `Expected covariance ${exactVar}, got ${res.covarianceMatrix[0][0]}`,
    );
    assert.ok(
      Math.abs(post.credibleInterval95[0] - (exactMean - 1.96 * exactSigma)) <
        1e-6,
    );
    assert.ok(
      Math.abs(post.credibleInterval95[1] - (exactMean + 1.96 * exactSigma)) <
        1e-6,
    );
    assert.ok(
      Math.abs(post.uncertaintyReductionPct - (1 - exactSigma / sigma0) * 100) <
        1e-6,
    );
    assert.ok(
      Math.abs(post.shiftInPriorSigmas - (exactMean - mu0) / sigma0) < 1e-6,
    );
    assert.ok(res.posteriorRmse < res.priorRmse);
    assert.ok(res.rmseReductionPct > 90);

    // Also verify heteroscedastic per-observation measurementSigma exact match
    const heteroPoints = [
      { x: 1.5, y: 6.1, sigma: 0.2 },
      { x: 3.0, y: 12.6, sigma: 0.8 },
      { x: 4.5, y: 17.8, sigma: 0.3 },
      { x: 6.0, y: 24.4, sigma: 0.5 },
    ];
    const hPrecData = heteroPoints.reduce(
      (acc, p) => acc + (p.x * p.x) / (p.sigma * p.sigma),
      0,
    );
    const hVar = 1 / (precPrior + hPrecData);
    const hSigma = Math.sqrt(hVar);
    const hMean =
      hVar *
      (mu0 * precPrior +
        heteroPoints.reduce(
          (acc, p) => acc + (p.x * p.y) / (p.sigma * p.sigma),
          0,
        ));
    const hRes = assimilateBenchTelemetry(s.state, {
      outputId: yId,
      parameters: [{ id: thetaId, priorSigma: sigma0 }],
      observations: heteroPoints.map((p) => ({
        inputs: { [xId]: p.x },
        observed: p.y,
        measurementSigma: p.sigma,
      })),
    });
    assert.ok(Math.abs(hRes.posteriors[0].posteriorMean - hMean) < 1e-6);
    assert.ok(Math.abs(hRes.posteriors[0].posteriorSigma - hSigma) < 1e-6);
  } finally {
    s.dispose();
  }
}

// ---------------------------------------------------------------------------
// Test 2: Nonlinear Thermal Recovery from Bench CSV
// ---------------------------------------------------------------------------
{
  const s = new RegionSession();
  try {
    addRegions(s, [
      "I = 10 A",
      "P_aux = 8 W",
      "T_amb = 25 degC",
      "r_th = 3.0 K/W",
      "r_ds = 15 mOhm",
      "P_loss = I^2 * r_ds + P_aux",
      "T_j = T_amb + P_loss * r_th",
    ]);

    const trueRth = 2.2; // K/W
    const trueRds = 0.011; // 11 mOhm = 0.011 Ohm
    const tAmbC = 25;
    const sigmaObs = 0.4; // K
    const rng = createSeededRng(202604);

    const csvRows = ["I_A,P_aux_W,T_j_C"];
    for (let i = 0; i < 24; i++) {
      const current = 2 + i * 1.0; // 2..25 A
      const pAux = 4 + (i % 4) * 4; // 4, 8, 12, 16 W
      const tTrueC = tAmbC + (current * current * trueRds + pAux) * trueRth;
      const tMeasC = tTrueC + sigmaObs * sampleStandardNormal(rng);
      csvRows.push(
        `${current.toFixed(2)},${pAux.toFixed(2)},${tMeasC.toFixed(4)}`,
      );
    }

    const datasetId = s.importData("bench_thermal.csv", csvRows.join("\n"), {
      x: 420,
      y: 120,
    });

    const res = assimilateBenchTelemetry(s.state, {
      outputId: "@T_j",
      parameters: [
        { id: "@r_th", priorSigma: 1.0, low: 0.2, high: 10 },
        { id: "@r_ds", priorSigma: 0.005, low: 0.001, high: 0.1 },
      ],
      dataset: {
        datasetId,
        inputColumns: { "@I": "I_A", "@P_aux": "P_aux_W" },
        outputColumn: "T_j_C",
        outputUnit: "degC",
        measurementSigma: sigmaObs,
      },
    });

    assert.equal(res.converged, true);
    assert.equal(res.observationCount, 24);
    assert.equal(res.posteriors.length, 2);

    const postRth = res.posteriors.find((p) => p.name === "r_th");
    const postRds = res.posteriors.find((p) => p.name === "r_ds");
    assert.ok(postRth && postRds);

    // Both parameters recovered within 1 posterior sigma of ground truth
    assert.ok(
      Math.abs(postRth.posteriorMean - trueRth) <= postRth.posteriorSigma,
      `r_th posterior ${postRth.posteriorMean} +/- ${postRth.posteriorSigma} did not recover true ${trueRth} within 1σ`,
    );
    assert.ok(
      Math.abs(postRds.posteriorMean - trueRds) <= postRds.posteriorSigma,
      `r_ds posterior ${postRds.posteriorMean} +/- ${postRds.posteriorSigma} did not recover true ${trueRds} within 1σ`,
    );

    // RMSE reduced by > 5x
    assert.ok(
      res.priorRmse / res.posteriorRmse > 5,
      `Expected >5x RMSE reduction, got ${res.priorRmse} -> ${res.posteriorRmse}`,
    );
    assert.ok(res.rmseReductionPct > 80);

    // Parameter uncertainty shrunk by > 60% for both parameters
    assert.ok(
      postRth.uncertaintyReductionPct > 60,
      `Expected r_th uncertainty reduction >60%, got ${postRth.uncertaintyReductionPct}%`,
    );
    assert.ok(
      postRds.uncertaintyReductionPct > 60,
      `Expected r_ds uncertainty reduction >60%, got ${postRds.uncertaintyReductionPct}%`,
    );

    // Covariance matrix is symmetric positive definite
    assert.ok(
      Math.abs(res.covarianceMatrix[0][1] - res.covarianceMatrix[1][0]) < 1e-15,
    );
    const det =
      res.covarianceMatrix[0][0] * res.covarianceMatrix[1][1] -
      res.covarianceMatrix[0][1] * res.covarianceMatrix[1][0];
    assert.ok(det > 0, `Expected positive definite covariance, det=${det}`);

    // Clean model + white noise should NOT trigger false structural discrepancy
    assert.equal(res.discrepancy.structuralErrorDetected, false);
  } finally {
    s.dispose();
  }
}

// ---------------------------------------------------------------------------
// Test 3: Missing-Physics Discrepancy Detection (Thermal Runaway Feedback)
// ---------------------------------------------------------------------------
{
  const s = new RegionSession();
  try {
    addRegions(s, [
      "I = 10 A",
      "P_aux = 5 W",
      "T_amb = 25 degC",
      "r_th = 3.0 K/W",
      "r_ds = 15 mOhm",
      "P_loss = I^2 * r_ds + P_aux",
      "T_j = T_amb + P_loss * r_th",
    ]);

    const trueRth = 2.2;
    const trueRds = 0.011;
    const tAmbK = 298.15;
    const pAux = 5.0;
    const sigmaObs = 0.4;
    const rng = createSeededRng(1337);

    // Unmodeled temperature-dependent thermal runaway term: + 0.004 * I^2 * (T_j - T_amb)
    const observations = [];
    for (let i = 0; i < 24; i++) {
      const current = 4 + i * 0.9; // 4..24.7 A
      const deltaT = (current * current * trueRds + pAux) * trueRth;
      const runaway = 0.004 * current * current * deltaT;
      const tObsK =
        tAmbK + deltaT + runaway + sigmaObs * sampleStandardNormal(rng);
      observations.push({
        inputs: { "@I": current },
        observed: tObsK,
        measurementSigma: sigmaObs,
      });
    }

    const res = assimilateBenchTelemetry(s.state, {
      outputId: "@T_j",
      parameters: [
        { id: "@r_th", priorSigma: 1.0, low: 0.2, high: 10 },
        { id: "@r_ds", priorSigma: 0.005, low: 0.001, high: 0.2 },
      ],
      observations,
    });

    assert.equal(res.converged, true);
    assert.equal(res.discrepancy.structuralErrorDetected, true);
    assert.ok(res.discrepancy.findings.length > 0);

    const top = res.discrepancy.findings[0];
    assert.equal(top.significant, true);
    assert.equal(top.mechanism, "state_feedback_quadratic");
    assert.ok(
      top.formulaHint.includes("I^2") && top.formulaHint.includes("T_j"),
      `Expected top finding to identify I^2 * T_j feedback, got "${top.formulaHint}"`,
    );
    assert.ok(
      top.rSquared > 0.85,
      `Expected R^2 > 0.85 for missing thermal runaway physics, got ${top.rSquared}`,
    );
    assert.ok(Math.abs(top.tStatistic) >= 3.0);
    assert.ok(res.discrepancy.explainedVariancePct > 85);
    assert.ok(res.discrepancy.summary.includes("Structural model discrepancy"));
  } finally {
    s.dispose();
  }
}

// ---------------------------------------------------------------------------
// Test 4: White Noise Null Control (No False Alarms)
// ---------------------------------------------------------------------------
{
  const s = new RegionSession();
  try {
    addRegions(s, [
      "I = 10 A",
      "P_aux = 6 W",
      "T_amb = 25 degC",
      "r_th = 2.2 K/W",
      "r_ds = 11 mOhm",
      "P_loss = I^2 * r_ds + P_aux",
      "T_j = T_amb + P_loss * r_th",
    ]);

    const trueRth = 2.2;
    const trueRds = 0.011;
    const tAmbK = 298.15;
    const sigmaObs = 0.5;

    for (const seed of [101, 202, 303, 404, 505]) {
      const rng = createSeededRng(seed);
      const observations = [];
      for (let i = 0; i < 25; i++) {
        const current = 2 + i * 0.9;
        const pAux = 4 + (i % 5) * 3;
        const tObsK =
          tAmbK +
          (current * current * trueRds + pAux) * trueRth +
          sigmaObs * sampleStandardNormal(rng);
        observations.push({
          inputs: { "@I": current, "@P_aux": pAux },
          observed: tObsK,
          measurementSigma: sigmaObs,
        });
      }

      const res = assimilateBenchTelemetry(s.state, {
        outputId: "@T_j",
        parameters: [
          { id: "@r_th", priorSigma: 1.0 },
          { id: "@r_ds", priorSigma: 0.005 },
        ],
        observations,
      });

      assert.equal(res.converged, true);
      assert.equal(
        res.discrepancy.structuralErrorDetected,
        false,
        `False positive structural error on pure white noise (seed=${seed}): ${res.discrepancy.summary}`,
      );
      assert.ok(res.discrepancy.findings.every((f) => !f.significant));
    }

    // Direct detectModelDiscrepancy call on pure zero-mean Gaussian noise
    const rngDirect = createSeededRng(999);
    const n = 30;
    const inputs = Array.from({ length: n }, (_, k) => ({ u: 1 + k }));
    const predicted = inputs.map((x) => 10 + 2 * x.u);
    const residuals = Array.from(
      { length: n },
      () => 0.5 * sampleStandardNormal(rngDirect),
    );
    const directReport = detectModelDiscrepancy({
      residuals,
      predicted,
      inputs,
      inputMeta: [{ id: "u", name: "u" }],
      outputName: "y",
      measurementSigmas: new Array(n).fill(0.5),
    });
    assert.equal(directReport.structuralErrorDetected, false);
  } finally {
    s.dispose();
  }
}

// ---------------------------------------------------------------------------
// Test 5: Validation Guardrails & Bounded MAP
// ---------------------------------------------------------------------------
{
  const s = new RegionSession();
  try {
    const [xId, kId, yId] = addRegions(s, ["x = 1", "k = 2", "y = k * x"]);

    // Reject invalid priorSigma
    assert.throws(() =>
      assimilateBenchTelemetry(s.state, {
        outputId: yId,
        parameters: [{ id: kId, priorSigma: 0 }],
        observations: [
          { inputs: { [xId]: 2 }, observed: 4, measurementSigma: 0.1 },
        ],
      }),
    );

    // Reject derived equation as parameter
    assert.throws(() =>
      assimilateBenchTelemetry(s.state, {
        outputId: yId,
        parameters: [{ id: yId, priorSigma: 1 }],
        observations: [
          { inputs: { [xId]: 2 }, observed: 4, measurementSigma: 0.1 },
        ],
      }),
    );

    // Reject empty observations
    assert.throws(() =>
      assimilateBenchTelemetry(s.state, {
        outputId: yId,
        parameters: [{ id: kId, priorSigma: 1 }],
        observations: [],
      }),
    );

    // Reject conflicting observation input & parameter
    assert.throws(() =>
      assimilateBenchTelemetry(s.state, {
        outputId: yId,
        parameters: [{ id: kId, priorSigma: 1 }],
        observations: [
          { inputs: { [kId]: 3 }, observed: 4, measurementSigma: 0.1 },
        ],
      }),
    );

    // Verify bounds clamping
    const bounded = assimilateBenchTelemetry(s.state, {
      outputId: yId,
      parameters: [{ id: kId, priorSigma: 5, low: 0.5, high: 3.0 }],
      observations: [
        { inputs: { [xId]: 1 }, observed: 10, measurementSigma: 0.1 },
        { inputs: { [xId]: 2 }, observed: 20, measurementSigma: 0.1 },
      ],
    });
    assert.equal(bounded.converged, true);
    assert.equal(bounded.posteriors[0].posteriorMean, 3.0);
  } finally {
    s.dispose();
  }
}

console.log(
  "Bayesian assimilation (conjugate benchmark, nonlinear CSV thermal recovery, missing-physics detection, white-noise null control, and guardrails) passed.",
);
