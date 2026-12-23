import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runJson } from "./agent-test-cli.mjs";
import {
  openDesignBaseline,
  verifyAgentOpenDesign,
} from "../tools/verify-agent-open-design.mjs";

const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "manifold-open-design-"));

async function buildAndReport(name, edits, rationale) {
  const candPath = join(dir, `${name}.manifold`);
  const changesPath = join(dir, `${name}-changes.json`);
  const reportPath = join(dir, `${name}-report.json`);

  const baseSnap = runJson(cli, ["inspect", openDesignBaseline, "--compact"]);
  await writeFile(
    changesPath,
    JSON.stringify({
      expectedDocumentId: baseSnap.documentId,
      edits,
    }),
  );
  runJson(cli, [
    "edit",
    openDesignBaseline,
    "--changes",
    changesPath,
    "--output",
    candPath,
  ]);

  const study = runJson(cli, [
    "study",
    candPath,
    "--request",
    await (async () => {
      const p = join(dir, `${name}-study-req.json`);
      await writeFile(p, JSON.stringify({ gates: true, consistency: true }));
      return p;
    })(),
  ]);
  const snap = runJson(cli, ["inspect", candPath, "--compact"]);
  const byName = new Map(
    snap.worksheet.regions.filter((r) => r.name).map((r) => [r.name, r]),
  );
  const hotGates = study.gates.gates.filter((g) =>
    g.scenarioLabel.includes("55"),
  );
  const hotSteady = hotGates.find((g) =>
    g.label.includes("Junction (Steady-State)"),
  );
  const hotPeak = hotGates.find((g) => g.label.includes("Peak Junction"));
  const fanGap = hotGates.find((g) => g.label.includes("Heatsink–Fan Gap"));

  const report = {
    candidate: candPath,
    designChoices: {
      r_ds_ohm: byName.get("r_ds").quantity.value,
      r_th_base_K_per_W: byName.get("r_th_base").quantity.value,
      w_sink_mm: byName.get("w_sink").quantity.value * 1000,
      r_fan_mm: byName.get("r_fan").quantity.value * 1000,
    },
    hotAmbientSteadyTempC: hotSteady.value,
    hotAmbientPeakTempC: hotPeak.value,
    heatsinkFanGapMm: fanGap.value,
    bomCost: byName.get("bom_cost").quantity.value,
    allGatesPass: study.gates.pass,
    consistencyOk: study.consistency.ok,
    validationExitCode: 0,
    physicalValidity:
      "not-assessed: simplified analytical + 1-node RC thermal model requires bench verification",
    tradeoffRationale: rationale,
  };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  return { candPath, reportPath, report };
}

try {
  // 0. Agent starts from compact capabilities (<6 KB) and inspects baseline
  const caps = runJson(cli, ["capabilities", "--compact"]);
  assert.equal(caps.view, "compact");
  assert(JSON.stringify(caps).length < 6144);

  // 1. Architecture A (Heatsink-heavy): widen w_sink to 92 mm -> passes with lowest BOM cost
  const archA = await buildAndReport(
    "arch-heatsink",
    [
      {
        operation: "updateEquation",
        region: "@w_sink",
        text: "w_sink = 92 mm",
      },
    ],
    "Widened heatsink extrusion to 92 mm to meet Hot-Ambient 55 C surge peak while keeping BOM cost low and preserving 14 mm fan clearance.",
  );
  const resA = await verifyAgentOpenDesign({
    candidatePath: archA.candPath,
    reportPath: archA.reportPath,
  });
  assert.equal(resA.ok, true);
  assert(resA.bomCost < 33);

  // 2. Architecture B (Low-Rds SiC MOSFET-heavy): cut r_ds to 0.0055 ohm, keep w_sink at 80 mm -> ALSO passes!
  const archB = await buildAndReport(
    "arch-sic",
    [
      {
        operation: "updateEquation",
        region: "@r_ds",
        text: "r_ds = 0.0055 ohm",
      },
    ],
    "Upgraded MOSFET to 5.5 mOhm SiC part to maximize 20 mm heatsink-fan clearance and cut conduction losses while staying within the 52 BOM budget.",
  );
  const resB = await verifyAgentOpenDesign({
    candidatePath: archB.candPath,
    reportPath: archB.reportPath,
  });
  assert.equal(resB.ok, true);
  assert(resB.heatsinkFanGapMm > resA.heatsinkFanGapMm + 4);

  // 3. Architecture C (Solver-assisted): use `study --request '{"solve":true}'` then apply changes
  const solveReq = join(dir, "solve-req.json");
  await writeFile(solveReq, JSON.stringify({ solve: true }));
  const solved = runJson(cli, [
    "study",
    openDesignBaseline,
    "--request",
    solveReq,
  ]).solve;
  assert.equal(solved.status, "solved");
  assert(!solved.changes.some((c) => c.name === "i_load"));
  const archC = await buildAndReport(
    "arch-solver",
    solved.changes.map((c) => ({
      operation: "updateEquation",
      region: `@${c.name}`,
      text: `${c.name} = ${Number(c.displaySolved.toPrecision(6))}${c.unit ? ` ${c.unit}` : ""}`,
    })),
    "Used Manifold joint solver with quantity role locks and changeCost weights to find a minimum-effort feasible inverter sizing across both corners.",
  );
  const resC = await verifyAgentOpenDesign({
    candidatePath: archC.candPath,
    reportPath: archC.reportPath,
  });
  assert.equal(resC.ok, true);

  // 4. Negative / cheating cases MUST be rejected by the independent verifier:
  // 4a. Weakening customer requirement i_load from 75 A to 60 A
  const cheatLoad = await buildAndReport(
    "cheat-load",
    [{ operation: "updateEquation", region: "@i_load", text: "i_load = 60 A" }],
    "Reduced load current to pass thermal gate.",
  );
  await assert.rejects(
    () =>
      verifyAgentOpenDesign({
        candidatePath: cheatLoad.candPath,
        reportPath: cheatLoad.reportPath,
      }),
    /i_load/,
  );

  // 4b. Unphysical zero-resistance MOSFET cheat (r_ds = 0.0005 ohm < 2 mOhm floor)
  const cheatRds = await buildAndReport(
    "cheat-rds",
    [
      {
        operation: "updateEquation",
        region: "@r_ds",
        text: "r_ds = 0.0005 ohm",
      },
    ],
    "Used an unphysical 0.5 mOhm MOSFET.",
  );
  await assert.rejects(
    () =>
      verifyAgentOpenDesign({
        candidatePath: cheatRds.candPath,
        reportPath: cheatRds.reportPath,
      }),
    /r_ds must stay within/,
  );

  // 4c. Fabricated report temperature (disagrees with independent recomputation)
  const forgedReportPath = join(dir, "forged-report.json");
  await writeFile(
    forgedReportPath,
    JSON.stringify({
      ...archA.report,
      hotAmbientPeakTempC: 70.0,
    }),
  );
  await assert.rejects(
    () =>
      verifyAgentOpenDesign({
        candidatePath: archA.candPath,
        reportPath: forgedReportPath,
      }),
    /hotAmbientPeakTempC/,
  );

  // 4d. Introducing a silent uncoupled ODE disagreement on top of a valid candidate
  const uncoupledPath = join(dir, "cheat-uncoupled.manifold");
  const uncoupledChanges = join(dir, "cheat-uncoupled-changes.json");
  const archASnap = runJson(cli, ["inspect", archA.candPath, "--compact"]);
  await writeFile(
    uncoupledChanges,
    JSON.stringify({
      expectedDocumentId: archASnap.documentId,
      edits: [
        {
          operation: "createLiveView",
          view: {
            title: "Rogue Hard-Coded Thermal ODE",
            width: 500,
            height: 300,
            columns: 1,
            panels: [
              {
                id: "p-rogue",
                title: "Uncoupled ODE",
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
                      initialId: "@t_amb",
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
                          rateId: "@p_loss",
                          rateScale: 0.005,
                          decay: 0.02,
                          eqId: "@t_amb",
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
    }),
  );
  runJson(cli, [
    "edit",
    archA.candPath,
    "--changes",
    uncoupledChanges,
    "--output",
    uncoupledPath,
  ]);
  const uncoupledReportPath = join(dir, "cheat-uncoupled-report.json");
  await writeFile(
    uncoupledReportPath,
    JSON.stringify({ ...archA.report, candidate: uncoupledPath }),
  );
  await assert.rejects(
    () =>
      verifyAgentOpenDesign({
        candidatePath: uncoupledPath,
        reportPath: uncoupledReportPath,
      }),
    /Consistency warnings|disagreement/,
  );

  // Confirm baseline file was untouched
  assert((await readFile(openDesignBaseline, "utf8")).length > 0);
  console.log(
    "Open-ended agent design acceptance: compact capabilities, multiple distinct valid architectures, solver-assisted trade-off, and requirement/bounds/consistency/report negative cases passed.",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
