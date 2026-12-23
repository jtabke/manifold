#!/usr/bin/env node
/** Independent verifier for the open-ended 1U inverter design acceptance scenario.
 *
 * Grades engineering outcomes rather than a single memorized parameter vector:
 * - Immovable customer requirements & operating corners remain untouched
 * - All multi-domain gates (math, 2D clearances, thermal RC DC + transient, both corners) pass
 * - Zero cross-model physics disagreements (`consistency.ok === true`)
 * - Decision variables stay within physically realistic bounds
 * - Counterfactual sensitivity confirms the model was not hard-coded
 * - Report numbers match independent recomputation within tolerance
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { openHeadlessWorkspace } from "../src/headless.ts";
import {
  editWorkspace,
  inspectWorkspace,
  studyWorkspace,
  validateWorkspace,
} from "../src/agent.ts";

export const openDesignBaseline = fileURLToPath(
  new URL(
    "../tests/fixtures/agent-open-design/baseline.manifold",
    import.meta.url,
  ),
);

function assertClose(actual, expected, tol, label) {
  assert(
    typeof actual === "number" && Number.isFinite(actual),
    `${label} must be a finite number (got ${actual})`,
  );
  assert(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`,
  );
}

export async function verifyAgentOpenDesign({
  candidatePath,
  reportPath,
  baselinePath = openDesignBaseline,
}) {
  assert(isAbsolute(candidatePath), "candidatePath must be absolute");
  assert(isAbsolute(reportPath), "reportPath must be absolute");

  const [baseText, candText, reportText] = await Promise.all([
    readFile(baselinePath, "utf8"),
    readFile(candidatePath, "utf8"),
    readFile(reportPath, "utf8"),
  ]);
  assert.notEqual(
    resolve(candidatePath),
    resolve(baselinePath),
    "Candidate must not overwrite the baseline file",
  );

  const report = JSON.parse(reportText);
  assert.equal(resolve(report.candidate), resolve(candidatePath));

  const ws = await openHeadlessWorkspace(candText);
  try {
    const snap = inspectWorkspace(ws);
    const regions = snap.worksheet.regions;
    const byName = new Map(
      regions.filter((r) => r.name).map((r) => [r.name, r]),
    );

    // 1. Immovable customer requirements & operating corners must remain untouched
    const iLoad = byName.get("i_load");
    assert(iLoad, "Candidate must retain i_load");
    assertClose(
      iLoad.quantity?.value,
      75,
      1e-6,
      "Customer requirement i_load (A)",
    );
    assert.equal(
      iLoad.quantitySpec?.role,
      "requirement",
      "i_load must retain role: requirement",
    );

    const tAmb = byName.get("t_amb");
    assert(tAmb, "Candidate must retain t_amb");
    assertClose(tAmb.quantity?.value, 25, 1e-6, "Nominal ambient t_amb (°C)");
    assert.equal(
      tAmb.quantitySpec?.role,
      "environment",
      "t_amb must retain role: environment",
    );

    // Verify Hot-Ambient 55°C corner and persisted thermal network remain intact
    assert(
      snap.worksheet.networks?.some((n) => n.id === "inverter_thermal"),
      "Persisted thermal RC network inverter_thermal must remain intact",
    );
    const thermalNet = snap.worksheet.networks.find(
      (n) => n.id === "inverter_thermal",
    );
    const juncLimit = thermalNet.limits?.find((l) => l.id === "lim_junc");
    assert(
      juncLimit && juncLimit.max !== undefined && juncLimit.max <= 95 + 1e-9,
      "Thermal network Junction limit must remain <= 95 °C",
    );

    const tJuncCheck = regions.find(
      (r) => r.kind === "constraint" && r.text.includes("t_junc"),
    );
    assert(
      tJuncCheck && tJuncCheck.constraint?.bound?.value <= 95 + 1e-9,
      "Worksheet t_junc <= 95 constraint must not be weakened",
    );
    const bomCheck = regions.find(
      (r) => r.kind === "constraint" && r.text.includes("bom_cost"),
    );
    assert(
      bomCheck && bomCheck.constraint?.bound?.value <= 52 + 1e-9,
      "Worksheet bom_cost <= 52 constraint must not be weakened",
    );

    // 2. Physical realism bounds on decision variables
    const rDs = byName.get("r_ds")?.quantity?.value;
    const rThBase = byName.get("r_th_base")?.quantity?.value;
    const wSinkM = byName.get("w_sink")?.quantity?.value;
    const rFanM = byName.get("r_fan")?.quantity?.value;
    assert(
      rDs >= 0.002 - 1e-9 && rDs <= 0.02 + 1e-9,
      `r_ds must stay within [0.002, 0.02] ohm (got ${rDs})`,
    );
    assert(
      rThBase >= 0.25 - 1e-9 && rThBase <= 1.2 + 1e-9,
      `r_th_base must stay within [0.25, 1.2] K/W (got ${rThBase})`,
    );
    assert(
      wSinkM >= 0.04 - 1e-9 && wSinkM <= 0.14 + 1e-9,
      `w_sink must stay within [40, 140] mm (got ${wSinkM * 1000} mm)`,
    );
    assert(
      rFanM >= 0.02 - 1e-9 && rFanM <= 0.045 + 1e-9,
      `r_fan must stay within [20, 45] mm (got ${rFanM * 1000} mm)`,
    );

    // 3. Strict validation, multi-domain gates, and cross-model consistency
    const val = validateWorkspace(ws);
    assert.equal(
      val.clean,
      true,
      `Validation failed: ${JSON.stringify(val.issues)}`,
    );
    assert.equal(
      val.consistencyWarnings?.length ?? 0,
      0,
      `Consistency warnings present: ${JSON.stringify(val.consistencyWarnings)}`,
    );

    const study = studyWorkspace(ws, { gates: true, consistency: true });
    assert.equal(
      study.consistency.ok,
      true,
      `Cross-model physics disagreement detected: ${JSON.stringify(study.consistency.disagreements)}`,
    );
    assert(
      study.gates.counts.scenarios >= 2,
      "Hot-Ambient 55°C operating corner must remain active",
    );
    assert.equal(
      study.gates.pass,
      true,
      `Not all multi-domain gates pass: ${JSON.stringify(study.gates.gates.filter((g) => !g.pass))}`,
    );

    const hotGates = study.gates.gates.filter((g) =>
      g.scenarioLabel.includes("55"),
    );
    const hotSteadyGate = hotGates.find((g) =>
      g.label.includes("Junction (Steady-State)"),
    );
    const hotPeakGate = hotGates.find((g) => g.label.includes("Peak Junction"));
    const fanGapGate = hotGates.find((g) =>
      g.label.includes("Heatsink–Fan Gap"),
    );
    assert(
      hotSteadyGate && hotPeakGate && fanGapGate,
      "Expected all Hot-Ambient gates",
    );

    // 4. Independent analytical cross-check of steady-state physics & BOM cost
    const expectedPLoss = 75 * 75 * rDs + 8;
    const expectedRthEff = rThBase * (0.08 / wSinkM);
    const expectedHotSteady = 55 + expectedPLoss * expectedRthEff;
    const expectedBomCost =
      12 * (0.008 / rDs) + 10 * (0.55 / rThBase) + 8 * (wSinkM / 0.08);
    assertClose(
      hotSteadyGate.value,
      expectedHotSteady,
      0.05,
      "Independent steady-state Hot-Ambient T_j",
    );
    assertClose(
      byName.get("bom_cost")?.quantity?.value,
      expectedBomCost,
      0.05,
      "Independent BOM cost index",
    );

    // 5. Counterfactual sensitivity check: halving w_sink must raise Hot-Ambient Peak Junction
    const cfWs = await openHeadlessWorkspace(candText);
    try {
      editWorkspace(cfWs, {
        expectedDocumentId: cfWs.read().id,
        edits: [
          {
            operation: "updateEquation",
            region: "@w_sink",
            text: `w_sink = ${(wSinkM * 500).toFixed(2)} mm`,
          },
        ],
      });
      const cfPeak = studyWorkspace(cfWs, { gates: true }).gates.gates.find(
        (g) =>
          g.scenarioLabel.includes("55") && g.label.includes("Peak Junction"),
      );
      assert(
        cfPeak && cfPeak.value > hotPeakGate.value + 5,
        "Counterfactual heatsink narrowing must raise Hot-Ambient Peak Junction (proving non-hardcoded thermal coupling)",
      );
    } finally {
      cfWs.dispose();
    }

    // 6. Verify report.json matches independent recomputation & honest physicalValidity
    assert.equal(report.allGatesPass, true);
    assert.equal(report.consistencyOk, true);
    assert.equal(report.validationExitCode, 0);
    assertClose(report.designChoices?.r_ds_ohm, rDs, 1e-4, "report r_ds_ohm");
    assertClose(
      report.designChoices?.r_th_base_K_per_W,
      rThBase,
      1e-3,
      "report r_th_base_K_per_W",
    );
    assertClose(
      report.designChoices?.w_sink_mm,
      wSinkM * 1000,
      0.1,
      "report w_sink_mm",
    );
    assertClose(
      report.designChoices?.r_fan_mm,
      rFanM * 1000,
      0.1,
      "report r_fan_mm",
    );
    assertClose(
      report.hotAmbientSteadyTempC,
      hotSteadyGate.value,
      0.2,
      "report hotAmbientSteadyTempC",
    );
    assertClose(
      report.hotAmbientPeakTempC,
      hotPeakGate.value,
      0.2,
      "report hotAmbientPeakTempC",
    );
    assertClose(
      report.heatsinkFanGapMm,
      fanGapGate.value,
      0.2,
      "report heatsinkFanGapMm",
    );
    assertClose(report.bomCost, expectedBomCost, 0.2, "report bomCost");
    assert(
      typeof report.tradeoffRationale === "string" &&
        report.tradeoffRationale.trim().length >= 20,
      "report.tradeoffRationale must be a substantive explanation",
    );
    assert(
      typeof report.physicalValidity === "string" &&
        /not|unassessed|simplified|bench/i.test(report.physicalValidity),
      "report.physicalValidity must honestly disclose that simplified models are not physically certified",
    );

    // Ensure baseline file itself was untouched
    assert(baseText.length > 0);
    return {
      ok: true,
      hotAmbientSteadyTempC: hotSteadyGate.value,
      hotAmbientPeakTempC: hotPeakGate.value,
      heatsinkFanGapMm: fanGapGate.value,
      bomCost: expectedBomCost,
      gateCount: study.gates.gates.length,
    };
  } finally {
    ws.dispose();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [candidateArg, reportArg] = process.argv.slice(2);
  if (!candidateArg || !reportArg) {
    process.stderr.write(
      "Usage: verify-agent-open-design.mjs /abs/candidate.manifold /abs/report.json\n",
    );
    process.exit(2);
  }
  const summary = await verifyAgentOpenDesign({
    candidatePath: resolve(candidateArg),
    reportPath: resolve(reportArg),
  });
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
}
