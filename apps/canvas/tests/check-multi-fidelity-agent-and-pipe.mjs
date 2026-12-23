import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createWorkspaceFromDsl,
  openHeadlessWorkspace,
} from "manifold-canvas/headless";
import {
  agentCapabilities,
  inspectWorkspace,
  optimizeMultiFidelityWorkspace,
} from "manifold-canvas/agent";
import { scientificQuantity } from "../src/notebook/scientific.ts";
import {
  ExternalComputeRegistry,
  MAX_EXTERNAL_VECTOR_LENGTH,
  createSubprocessPythonExecutor,
} from "../src/regions/externalCompute.ts";

const cliPath = fileURLToPath(
  new URL("../tools/manifold.mjs", import.meta.url),
);
const workerPath = fileURLToPath(
  new URL("../external_compute.py", import.meta.url),
);

// ============================================================================
// 1. Capabilities + File/Field Port Validation in ExternalComputeRegistry
// ============================================================================
{
  const caps = agentCapabilities();
  assert.ok(caps.commands.includes("multi-fidelity"));
  assert.equal(MAX_EXTERNAL_VECTOR_LENGTH, 65_536);

  const registry = new ExternalComputeRegistry();
  const fakeSha = "a".repeat(64);
  registry.register({
    spec: {
      id: "test.file_field",
      version: "1.0.0",
      label: "File + Field Pipe Test",
      inputs: [
        { name: "mesh", unit: "1", kind: "file" },
        { name: "scale", unit: "1", kind: "scalar" },
      ],
      outputs: [
        { name: "result_field", unit: "K", kind: "field" },
        { name: "report_file", unit: "1", kind: "file" },
      ],
    },
    executor: ({ inputs }) => ({
      outputs: {
        result_field: {
          kind: "field",
          artifactId: fakeSha,
          shape: [10, 10],
          dtype: "float64",
          unit: "K",
          sizeBytes: 800,
          sha256: fakeSha,
          summary: {
            min: 300,
            max: 350 * inputs.scale,
            mean: 320,
            l2Norm: 3200,
            count: 100,
          },
        },
        report_file: {
          kind: "file",
          artifactId: fakeSha,
          filename: "out.vtk",
          mediaType: "text/plain",
          sizeBytes: 512,
          sha256: fakeSha,
        },
      },
    }),
  });

  const ok = await registry.execute(
    {
      adapterId: "test.file_field",
      adapterVersion: "1.0.0",
      inputs: {
        mesh: {
          kind: "file",
          artifactId: fakeSha,
          filename: "plate.stl",
          mediaType: "application/octet-stream",
          sizeBytes: 1024,
          sha256: fakeSha,
        },
        scale: {
          value: 1,
          dimension: [0, 0, 0, 0, 0, 0, 0],
        },
      },
    },
    { allowExecution: true },
  );
  assert.equal(ok.status, "ok");
  assert.equal(ok.outputs.result_field.kind, "field");
  assert.equal(ok.outputs.result_field.summary.max, 350);
  assert.equal(ok.outputs.report_file.filename, "out.vtk");

  // Reject malformed SHA-256 artifact reference
  const bad = await registry.execute(
    {
      adapterId: "test.file_field",
      adapterVersion: "1.0.0",
      inputs: {
        mesh: {
          kind: "file",
          artifactId: "../../../etc/passwd",
          filename: "evil.stl",
          mediaType: "application/octet-stream",
          sizeBytes: 10,
          sha256: "../../../etc/passwd",
        },
        scale: {
          value: 1,
          dimension: [0, 0, 0, 0, 0, 0, 0],
        },
      },
    },
    { allowExecution: true },
  );
  assert.equal(bad.status, "rejected");
}

// ============================================================================
// 2. Python Subprocess Bridge: fea.plate_2d returning Scalar + Field + VTK File
// ============================================================================
{
  const bridge = createSubprocessPythonExecutor({
    workerScriptPath: workerPath,
  });
  const regs = await bridge.createAdapterRegistrations({
    allowExecution: true,
  });
  const registry = new ExternalComputeRegistry();
  for (const r of regs) registry.register(r);

  const receipt = await registry.execute(
    {
      adapterId: "fea.plate_2d",
      adapterVersion: "1.0.0",
      inputs: {
        length: scientificQuantity(0.1, "m"),
        width: scientificQuantity(0.1, "m"),
        thickness: scientificQuantity(0.005, "m"),
        power: scientificQuantity(50, "W"),
        k: scientificQuantity(205, "W/(m*K)"),
        t_edge: scientificQuantity(298.15, "K"),
      },
      options: { nx: 13, ny: 13 },
    },
    { allowExecution: true },
  );
  assert.equal(receipt.status, "ok");
  assert.ok(receipt.outputs.t_max.value > 298.15);
  assert.equal(receipt.outputs.temperature_field.kind, "field");
  assert.deepEqual(receipt.outputs.temperature_field.shape, [13, 13]);
  assert.equal(receipt.outputs.mesh_vtk.kind, "file");
  assert.equal(receipt.outputs.mesh_vtk.filename, "plate_2d.vtk");
}

// ============================================================================
// 3. Agent & Headless Multi-Fidelity Parity + Quantity Role/Bounds Enforcement
//    L0 Analytical Plate Model + L2 Authoritative Python FEA (`fea.plate_2d`)
// ============================================================================
{
  const ws = createWorkspaceFromDsl(`
workspace "Multi-Fidelity Thermal Plate"
input power = 50 W @role(requirement)
input k_al = 205 W/(m*K) @role(constant)
input t_edge = 298.15 K @role(environment)
input plate_len = 0.1 m @role(constant)
input plate_w = 0.1 m @role(constant)
input thick = 0.004 m @role(decision) @bounds(0.002 m, 0.012 m)
eq t_peak_l0 = t_edge + power / (4 * k_al * thick)
check thick <= 0.01 m
`);
  try {
    // 3a. Trust gate: reject without allowExecution: true
    await assert.rejects(
      () =>
        optimizeMultiFidelityWorkspace(ws, {
          objective: "@t_peak_l0",
          goal: "minimize",
          designInputs: [{ id: "@thick" }],
          maxL2Evaluations: 6,
          l2Adapter: {
            adapterId: "fea.plate_2d",
            inputMap: {
              length: "@plate_len",
              width: "@plate_w",
              thickness: "@thick",
              power: "@power",
              k: "@k_al",
              t_edge: "@t_edge",
            },
            outputPort: "t_max",
            options: { nx: 11, ny: 11 },
            allowExecution: false,
          },
        }),
      /allowExecution: true/,
    );

    // 3b. Quantity role enforcement: reject attempting to optimize a requirement
    await assert.rejects(
      () =>
        optimizeMultiFidelityWorkspace(ws, {
          objective: "@t_peak_l0",
          goal: "minimize",
          designInputs: [{ id: "@power", min: 10, max: 100 }],
          maxL2Evaluations: 6,
          l2Adapter: {
            adapterId: "fea.plate_2d",
            inputMap: {
              length: "@plate_len",
              width: "@plate_w",
              thickness: "@thick",
              power: "@power",
              k: "@k_al",
              t_edge: "@t_edge",
            },
            outputPort: "t_max",
            options: { nx: 11, ny: 11 },
            allowExecution: true,
          },
        }),
      /role is "requirement"/,
    );

    // 3c. Run L0 + L2 optimization inheriting stored bounds [0.002, 0.012] from region.quantity
    //     while respecting L0 constraint `thick <= 0.01 m` -> optimum near thick = 0.01 m!
    const mf = await optimizeMultiFidelityWorkspace(ws, {
      objective: "@t_peak_l0",
      goal: "minimize",
      designInputs: [{ id: "@thick" }],
      maxL2Evaluations: 8,
      l2Adapter: {
        adapterId: "fea.plate_2d",
        inputMap: {
          length: "@plate_len",
          width: "@plate_w",
          thickness: "@thick",
          power: "@power",
          k: "@k_al",
          t_edge: "@t_edge",
        },
        outputPort: "t_max",
        options: { nx: 11, ny: 11 },
        allowExecution: true,
      },
    });
    assert.equal(mf.bestFeasible, true);
    assert.ok(
      mf.bestL2Value < mf.initialL2Value,
      `L2 peak temperature must improve (init=${mf.initialL2Value}, best=${mf.bestL2Value})`,
    );
    assert.ok(
      mf.bestInputs["@thick"] > 0.008 && mf.bestInputs["@thick"] <= 0.01005,
      `Expected optimal thickness near upper constraint 0.01 m, got ${mf.bestInputs["@thick"]}`,
    );
    assert.ok(mf.l2Evaluations <= 8);
    assert.ok(mf.speedupFactor > 1);
    assert.equal(mf.recommendedEdits.length, 1);

    // ========================================================================
    // 4. CLI `manifold.mjs multi-fidelity` End-to-End Subprocess Test
    // ========================================================================
    const tmp = mkdtempSync(join(tmpdir(), "manifold-mf-cli-"));
    try {
      const wsPath = join(tmp, "plate.manifold");
      const reqPath = join(tmp, "mf-request.json");
      const outPath = join(tmp, "plate-opt.manifold");
      writeFileSync(wsPath, ws.export());
      writeFileSync(
        reqPath,
        JSON.stringify({
          objective: "@t_peak_l0",
          goal: "minimize",
          designInputs: [{ id: "@thick" }],
          maxL2Evaluations: 6,
          l2Adapter: {
            adapterId: "fea.plate_2d",
            inputMap: {
              length: "@plate_len",
              width: "@plate_w",
              thickness: "@thick",
              power: "@power",
              k: "@k_al",
              t_edge: "@t_edge",
            },
            outputPort: "t_max",
            options: { nx: 11, ny: 11 },
          },
        }),
      );

      // Must reject without --allow-execution
      assert.throws(() => {
        execFileSync(
          process.execPath,
          [cliPath, "multi-fidelity", wsPath, "--request", reqPath],
          { encoding: "utf8", stdio: "pipe" },
        );
      });

      // Succeeds with --allow-execution and writes optimized candidate workspace
      const stdout = execFileSync(
        process.execPath,
        [
          cliPath,
          "multi-fidelity",
          wsPath,
          "--request",
          reqPath,
          "--allow-execution",
          "--output",
          outPath,
        ],
        { encoding: "utf8" },
      );
      const cliJson = JSON.parse(stdout);
      assert.equal(cliJson.bestFeasible, true);
      assert.equal(cliJson.output, outPath);
      assert.ok(cliJson.bestL2Value < cliJson.initialL2Value);

      // Reopen candidate workspace and verify `thick` was updated!
      const reopened = await openHeadlessWorkspace(
        readFileSync(outPath, "utf8"),
      );
      try {
        const thickReg = inspectWorkspace(reopened).worksheet.regions.find(
          (r) => r.name === "thick",
        );
        assert.ok(
          thickReg && thickReg.quantity.value > 0.008,
          `Candidate workspace must reflect optimized thick (got ${thickReg?.quantity?.value})`,
        );
      } finally {
        reopened.dispose();
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  } finally {
    ws.dispose();
  }
}

console.log(
  "External compute file/field ports, Python FEA bridge, and agent/CLI multi-fidelity parity checks passed.",
);
