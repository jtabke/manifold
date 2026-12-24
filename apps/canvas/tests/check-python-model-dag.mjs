/** Composable multi-block Python DAG: scalar + structured waveform chaining,
 * namespaced duplicate instances, rewiring, live solver, compiled kernel and agent parity. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHeadlessWorkspace } from "manifold-canvas/headless";
import {
  canvasAgentCapabilities,
  editCanvasWorkspace,
  inspectCanvasWorkspace,
} from "manifold-canvas/agent-canvas";
import { evaluateCatalogSynthesizer } from "../src/regions/catalogSynthesizer.ts";
import { compileDagKernel } from "../src/regions/compiledKernel.ts";
import { parseModelDeclaration } from "../src/regions/declaredModel.ts";
import { RegionSession } from "../src/regions/document.ts";
import {
  executeExternalNodes,
  inspectExternalNodes,
} from "../src/regions/externalNodeRun.ts";
import { batched, setLiveModelHost } from "../src/regions/liveModels.ts";
import {
  addPythonModel,
  inspectPythonModels,
  nextPythonPrefix,
  rebindPythonModel,
  runPythonModelNode,
} from "../src/regions/pythonModel.ts";
import { verifyPythonAgainstCsv } from "../src/regions/pythonBenchVerify.ts";
import { runUnifiedStudy } from "../src/regions/unifiedStudy.ts";
import { project } from "../src/regions/worksheetProjection.ts";
import {
  describePythonFile,
  pythonModelFolder,
} from "../tools/python-model.mjs";
import { openLiveModels } from "../tools/python-model-live.mjs";

const example = fileURLToPath(
  new URL("../../../docs/examples/darpa-pod/", import.meta.url),
);
const describe = async (name) =>
  parseModelDeclaration(
    (await describePythonFile(`${example}${name}.py`)).evaluate,
  );
const powerDecl = await describe("power_budget");
const thermalDecl = await describe("thermal_network");
const opticsDecl = await describe("optics_defocus");

assert.deepEqual(powerDecl.dataOutputs, ["duty_profile"]);
assert.deepEqual(thermalDecl.dataInputs, ["duty_profile"]);
assert.deepEqual(thermalDecl.dataOutputs, ["temp_trace"]);

const valueOf = (session, id) => {
  const p = project(session.state);
  return p.solved.values.get(p.statements.get(id).name)?.value;
};

// 1. Stored topological execution with scalar + structured waveform handoff,
//    plus namespaced duplicate instances and port rewiring.
const folder = pythonModelFolder(example);
try {
  const session = new RegionSession();
  const power = addPythonModel(session, {
    model: "power_budget",
    declaration: powerDecl,
  });
  const thermal = addPythonModel(session, {
    model: "thermal_network",
    declaration: thermalDecl,
  });
  const optics = addPythonModel(session, {
    model: "optics_defocus",
    declaration: opticsDecl,
  });

  // Auto-wiring connects scalar p_heat, t_optics AND data port duty_profile.
  assert.equal(thermal.inputs.p_heat, power.outputs.p_heat);
  assert.equal(thermal.dataBindings?.duty_profile?.region, power.view);
  assert.equal(thermal.dataBindings?.duty_profile?.port, "duty_profile");
  assert.equal(optics.inputs.t_optics, thermal.outputs.t_optics);

  // A second instance with prefix + explicit binding coexists cleanly without collisions.
  const autoPrefix = nextPythonPrefix(session.state, opticsDecl);
  assert.ok(autoPrefix);
  const aux = addPythonModel(session, {
    model: "optics_defocus",
    declaration: opticsDecl,
    prefix: "aux",
    bindings: { t_optics: thermal.outputs.t_peak },
  });
  assert.equal(aux.inputs.t_optics, thermal.outputs.t_peak);
  assert.notEqual(aux.outputs.spot_rms_um, optics.outputs.spot_rms_um);

  // Stored topological run evaluates power -> thermal (using duty_profile handle) -> optics + aux.
  const runStored = async () => {
    const result = await executeExternalNodes(
      session.state,
      inspectExternalNodes(session.state),
      async (request, outputs) => {
        const { model, file, function: fn } = request.options;
        const loaded = await folder.model({ model, file, function: fn });
        return runPythonModelNode(
          request,
          loaded.sha256,
          loaded.evaluate,
          outputs,
        );
      },
      {
        skipCurrent: true,
        digestOf: async (_id, _v, options) =>
          (
            await folder.model({
              model: options.model,
              file: options.file,
              function: options.function,
            })
          ).sha256,
      },
    );
    if (result.views.size) session.recordExternalResults(result.views);
    return result;
  };
  await runStored();
  const peakStored = valueOf(session, thermal.outputs.t_peak);
  const spotStored = valueOf(session, optics.outputs.spot_rms_um);
  const auxSpotStored = valueOf(session, aux.outputs.spot_rms_um);
  assert(
    peakStored > 273.15 + 50,
    `Expected warm peak from duty waveform, got ${peakStored}`,
  );
  // Aux optics wired to t_peak (> t_optics) must have larger defocus spot than primary optics.
  assert(auxSpotStored > spotStored);

  // Changing upstream duty invalidates thermal (via duty_profile handle) and optics downstream.
  session.write(power.inputs.duty, "duty = 0.8");
  assert.equal(valueOf(session, thermal.outputs.t_peak), undefined);
  assert.equal(valueOf(session, optics.outputs.spot_rms_um), undefined);
  await runStored();
  assert(valueOf(session, thermal.outputs.t_peak) > peakStored);
  assert(valueOf(session, optics.outputs.spot_rms_um) > spotStored);
  session.undo();

  // Rebinding rejects unit mismatches and cycles, and preserves Undo.
  assert.throws(
    () =>
      rebindPythonModel(session, {
        region: aux.view,
        bindings: { t_optics: power.inputs.p_peak },
      }),
    /units do not match/,
  );
  assert.throws(
    () =>
      rebindPythonModel(session, {
        region: optics.view,
        bindings: { t_optics: optics.outputs.defocus_um },
      }),
    /units do not match|cycle/,
  );
  rebindPythonModel(session, {
    region: aux.view,
    bindings: { t_optics: thermal.outputs.t_optics },
  });
  assert.equal(
    inspectPythonModels(session.state).find((b) => b.region === aux.view)
      .inputBindings.t_optics.region,
    thermal.outputs.t_optics,
  );
  session.undo();
  assert.equal(
    inspectPythonModels(session.state).find((b) => b.region === aux.view)
      .inputBindings.t_optics.region,
    thermal.outputs.t_peak,
  );
} finally {
  await folder.close();
}

// 2. Live chained execution: batched waves, compiled Float64 kernel, and solver repair
//    through the full 3-block scalar + waveform DAG.
const live = openLiveModels(example);
try {
  setLiveModelHost(live.host);
  const session = new RegionSession();
  const power = addPythonModel(session, {
    model: "power_budget",
    declaration: powerDecl,
  });
  const thermal = addPythonModel(session, {
    model: "thermal_network",
    declaration: thermalDecl,
  });
  const optics = addPythonModel(session, {
    model: "optics_defocus",
    declaration: opticsDecl,
  });

  // Live evaluation propagates duty_profile -> thermal -> optics with zero stored receipts.
  const nominalSpot = batched(() =>
    valueOf(session, optics.outputs.spot_rms_um),
  );
  assert(
    Number.isFinite(nominalSpot) && nominalSpot > 0 && nominalSpot < 15e-6,
  );

  // Compiled DAG kernel runs through the entire 3-block chain with structured data handoff.
  const kernel = compileDagKernel(
    session.state,
    [thermal.outputs.t_peak, optics.outputs.spot_rms_um],
    [...thermal.checks, ...optics.checks],
    new Set([power.inputs.duty, thermal.inputs.r_sink]),
  );
  assert.ok(kernel, "Expected compiled DAG kernel over chained Python blocks");
  batched(() =>
    kernel.evaluate({
      [power.inputs.duty]: 0.45,
      [thermal.inputs.r_sink]: 0.65,
    }),
  );
  const basePeak = kernel.valueOf(thermal.outputs.t_peak);
  const baseSpot = kernel.valueOf(optics.outputs.spot_rms_um);
  batched(() =>
    kernel.evaluate({
      [power.inputs.duty]: 0.85,
      [thermal.inputs.r_sink]: 1.3,
    }),
  );
  assert(kernel.valueOf(thermal.outputs.t_peak) > basePeak);
  assert(kernel.valueOf(optics.outputs.spot_rms_um) > baseSpot);

  // Push thermal/optical load past the 15 um spot limit and let the joint solver repair it
  // by adjusting upstream/downstream decision variables through the 3-block Python chain.
  session.write(thermal.inputs.t_amb, "t_amb = 55 degC");
  session.write(optics.inputs.focal_length, "focal_length = 95 mm");
  session.write(optics.inputs.cte_ppm, "cte_ppm = 24");
  const failingSpot = batched(() =>
    valueOf(session, optics.outputs.spot_rms_um),
  );
  assert(
    failingSpot > 15e-6,
    `Expected failing spot > 15 um, got ${failingSpot}`,
  );

  const { solve } = batched(() =>
    runUnifiedStudy(session.state, { solve: true }),
  );
  assert.equal(
    solve.solved,
    true,
    "Joint solver should repair 3-block Python DAG",
  );
  assert(solve.changes.length > 0, "Expected solver to propose input changes");
  session.assignInputs(
    Object.fromEntries(solve.changes.map((c) => [c.id, c.solvedValue])),
  );
  const verified = batched(() =>
    runUnifiedStudy(session.state, { gates: true }),
  );
  assert.equal(verified.gates.pass, true);

  // Physics DRC: breaching a validity regime (paraxial f/# < 1.4) marks downstream
  // checks out-of-regime and prevents a clean pass, even when the algebraic limit passes.
  session.write(optics.inputs.f_number, "f_number = 1.0");
  const outOfRegime = batched(() =>
    runUnifiedStudy(session.state, { gates: true }),
  );
  assert.equal(outOfRegime.gates.pass, false);
  const flagged = outOfRegime.gates.gates.find((g) => g.outOfRegime);
  assert.ok(flagged, "Expected outOfRegime flag on gate");
  assert.match(flagged.outOfRegime, /paraxial/);
  session.undo();

  // Discrete OTS Catalog × 3-block Python DAG across operating corners + validity regimes.
  // Restore clean nominal inputs and add Hot peak corner, then sweep heatsinks.csv x housings.csv.
  session.write(thermal.inputs.t_amb, "t_amb = 25 degC");
  session.write(optics.inputs.focal_length, "focal_length = 50 mm");
  session.write(optics.inputs.cte_ppm, "cte_ppm = 12");
  session.write(power.inputs.duty, "duty = 0.45");
  session.write(power.inputs.p_peak, "p_peak = 65 W");
  session.branch({ inherit: true });
  session.write(thermal.inputs.t_amb, "t_amb = 50 degC");
  session.write(power.inputs.duty, "duty = 0.65");
  session.switchContext("original");
  const heatsinksId = session.importData(
    "heatsinks.csv",
    readFileSync(`${example}heatsinks.csv`, "utf8"),
    { x: 0, y: 1200 },
  );
  const housingsId = session.importData(
    "housings.csv",
    readFileSync(`${example}housings.csv`, "utf8"),
    { x: 400, y: 1200 },
  );
  const bom = evaluateCatalogSynthesizer(session.state, {
    objectiveId: optics.outputs.spot_rms_um,
    objectiveMode: "min",
    secondaryId: thermal.outputs.t_peak,
    secondaryMode: "min",
    catalogs: [
      {
        datasetId: heatsinksId,
        labelColumn: "Part",
        columnBindings: {
          r_sink: thermal.inputs.r_sink,
          c_th: thermal.inputs.c_th,
        },
      },
      {
        datasetId: housingsId,
        labelColumn: "Part",
        columnBindings: {
          cte_ppm: optics.inputs.cte_ppm,
          f_number: optics.inputs.f_number,
        },
      },
    ],
    optimizeContinuous: false,
  });
  assert.equal(bom.totalCombos, 16);
  assert(
    bom.feasibleCount > 0 && bom.feasibleCount < 16,
    `Expected some feasible and some infeasible BOM combos, got ${bom.feasibleCount}/16`,
  );
  // Compact heatsink fails Hot peak thermal check across every housing.
  for (const r of bom.rows.filter((x) => x.label.startsWith("HS-Compact-Al"))) {
    assert.equal(r.pass, false, `Expected ${r.label} to fail Hot peak`);
  }
  // Fast f/1.1 housing breaches the paraxial validity regime and MUST be rejected.
  const fastLensRows = bom.rows.filter((x) =>
    x.label.includes("Ti6Al4V-Fast-f1.1"),
  );
  assert.equal(fastLensRows.length, 4);
  for (const r of fastLensRows) {
    assert.equal(r.pass, false, `Expected ${r.label} to fail paraxial regime`);
    assert.match(r.outOfRegime ?? "", /paraxial/);
  }
  // Skived heatsink + Titanium housing passes all corners & validity regimes.
  const skivedTi = bom.rows.find(
    (x) => x.label === "HS-Skived-CuAl + Ti6Al4V-f2.0",
  );
  assert.ok(skivedTi, "Expected HS-Skived-CuAl + Ti6Al4V-f2.0 row");
  assert.equal(skivedTi.pass, true);
  assert.equal(skivedTi.outOfRegime, undefined);
  session.deleteRegions([heatsinksId, housingsId]);

  // Bench CSV verification: run optics_defocus against bench_optics.csv in one batch.
  const benchCsv = readFileSync(`${example}bench_optics.csv`, "utf8");
  const csvId = session.importData("bench_optics.csv", benchCsv, {
    x: 0,
    y: 900,
  });
  const opticsSpec = session.state.regions.find((r) => r.id === optics.view)
    .liveView.panels[0].external;
  const opticsFolder = pythonModelFolder(example);
  try {
    const loaded = await opticsFolder.model({
      model: "optics_defocus",
      file: "optics_defocus.py",
      function: "evaluate",
    });
    const bench = await verifyPythonAgainstCsv(
      session.state,
      opticsSpec,
      csvId,
      loaded.evaluate,
    );
    assert.equal(bench.rowsEvaluated, 5);
    assert.equal(bench.outputs.length, 1);
    assert.equal(bench.outputs[0].output, "spot_rms_um");
    assert(Number.isFinite(bench.outputs[0].rmse) && bench.outputs[0].rmse < 3);
    assert.equal(bench.regimeBreaches, 0);
  } finally {
    await opticsFolder.close();
  }
} finally {
  setLiveModelHost(undefined);
  await live.close();
}

// 3. Agent parity: capabilities, addPythonModel with prefix/bindings/dataBindings,
//    rebindPythonModel, and inspectCanvasWorkspace({ pythonModels: true }).
{
  const schema = canvasAgentCapabilities({ operation: "addPythonModel" });
  const props = schema.schema?.properties ?? schema.properties;
  assert.ok(props.prefix);
  assert.ok(props.bindings);
  assert.ok(props.dataBindings);
  const rebindSchema = canvasAgentCapabilities({
    operation: "rebindPythonModel",
  });
  assert.deepEqual(rebindSchema.required, ["region"]);

  const ws = createHeadlessWorkspace();
  const res = editCanvasWorkspace(ws, {
    expectedDocumentId: ws.read().id,
    edits: [
      {
        operation: "addPythonModel",
        model: "power_budget",
        declaration: (await describePythonFile(`${example}power_budget.py`))
          .evaluate,
        as: "pwr",
      },
      {
        operation: "addPythonModel",
        model: "thermal_network",
        declaration: (await describePythonFile(`${example}thermal_network.py`))
          .evaluate,
        dataBindings: {
          duty_profile: { region: "$pwr", port: "duty_profile" },
        },
        as: "thm",
      },
      {
        operation: "addPythonModel",
        model: "optics_defocus",
        declaration: (await describePythonFile(`${example}optics_defocus.py`))
          .evaluate,
        prefix: "cam1",
        bindings: { t_optics: "@t_optics" },
        as: "opt1",
      },
      {
        operation: "rebindPythonModel",
        region: "$opt1",
        bindings: { t_optics: "@t_peak" },
      },
      {
        operation: "setQuantitySpec",
        region: "@cam1_cte_ppm",
        quantity: {
          provenance: "datasheet",
          sourceNote: "Al 6061-T6 ASM Handbook",
        },
      },
    ],
  });
  assert.ok(res.documentId);
  const inspected = inspectCanvasWorkspace(ws, { pythonModels: true }).canvas
    .pythonModels;
  assert.equal(inspected.length, 3);
  const thm = inspected.find((b) => b.model === "thermal_network");
  const opt1 = inspected.find((b) => b.prefix === "cam1");
  assert.equal(thm.dataBindings.duty_profile.port, "duty_profile");
  assert.equal(opt1.inputBindings.t_optics.name, "t_peak");
  assert.equal(opt1.inputBindings.cte_ppm.provenance, "datasheet");
  assert.equal(
    opt1.inputBindings.cte_ppm.sourceNote,
    "Al 6061-T6 ASM Handbook",
  );
}

console.log(
  "Python model DAG: chained scalar + waveform data ports, namespaced instances, rewiring, live solver and agent parity pass.",
);
