/** Git-native project folder workflow: lossless .msys round-trip with data_in +
 * @provenance/@source, CLI project ci-check, PR margin diff, and --project server mode. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createWorkspaceFromDsl } from "manifold-canvas/headless";
import { inspectCanvasWorkspace } from "manifold-canvas/agent-canvas";
import { RegionSession } from "../src/regions/document.ts";
import { inspectPythonModels } from "../src/regions/pythonModel.ts";
import {
  applyDslPatch,
  exportPageToDsl,
  parseSystemDsl,
} from "../src/regions/systemDsl.ts";

const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const projectSrc = fileURLToPath(
  new URL("../../../docs/examples/darpa-pod/", import.meta.url),
);

// 1. Lossless .msys round-trip: data_in wiring + @provenance + @source survive without UUIDs.
{
  const source = readFileSync(join(projectSrc, "manifold.msys"), "utf8");
  const parsed = parseSystemDsl(source);
  assert.equal(parsed.externals.length, 3);
  const thermalAst = parsed.externals.find((e) => e.id === "thermal_network");
  assert.equal(thermalAst.dataInputs?.length, 1);
  assert.equal(thermalAst.dataInputs[0].port, "duty_profile");
  assert.equal(thermalAst.dataInputs[0].upstreamId, "power_budget");

  const session = new RegionSession();
  applyDslPatch(session, source);
  const blocks = inspectPythonModels(session.state);
  assert.equal(blocks.length, 3);
  const power = blocks.find((b) => b.model === "power_budget");
  const thermal = blocks.find((b) => b.model === "thermal_network");
  assert.equal(thermal.dataBindings.duty_profile.region, power.region);
  assert.equal(thermal.dataBindings.duty_profile.port, "duty_profile");
  assert.equal(power.inputBindings.p_peak.provenance, "datasheet");
  assert.equal(power.inputBindings.p_peak.sourceNote, "Payload ICD Table 3");

  // Re-exporting produces clean data_in + @provenance/@source with zero region UUIDs.
  const exported = exportPageToDsl(session.state);
  assert.match(exported, /data_in duty_profile = power_budget\.duty_profile/);
  assert.match(exported, /@provenance\(datasheet\)/);
  assert.match(exported, /@source\("Payload ICD Table 3"\)/);
  assert.doesNotMatch(exported, /opt dataBindings =/);

  // Rebuilding from exported text preserves exact wiring.
  const ws2 = createWorkspaceFromDsl(exported);
  const blocks2 = inspectCanvasWorkspace(ws2, { pythonModels: true }).canvas
    .pythonModels;
  assert.equal(blocks2.length, 3);
  const thm2 = blocks2.find((b) => b.model === "thermal_network");
  const pwr2 = blocks2.find((b) => b.model === "power_budget");
  assert.equal(thm2.dataBindings.duty_profile.region, pwr2.region);
}

// 2. CLI ci-check on a project folder auto-discovers manifold.msys and Python models,
//    and CLI diff reports exact gate margin deltas and regressions.
const tmp = mkdtempSync(join(tmpdir(), "manifold-project-"));
try {
  const dirA = join(tmp, "base");
  const dirB = join(tmp, "candidate");
  cpSync(projectSrc, dirA, { recursive: true });
  cpSync(projectSrc, dirB, { recursive: true });

  const ci = spawnSync(
    process.execPath,
    [cli, "ci-check", dirA, "--allow-execution"],
    { encoding: "utf8" },
  );
  assert.equal(ci.status, 0, ci.stderr || ci.stdout);
  const ciData = JSON.parse(ci.stdout);
  assert.equal(ciData.pass, true);
  assert.equal(ciData.gates.gates.length, 6); // 3 checks x 2 corners (Original + Hot peak)

  // Degrade heatsink in candidate -> Hot peak thermal margin drops & fails.
  const msysB = readFileSync(join(dirB, "manifold.msys"), "utf8").replace(
    "input r_sink = 0.55 K/W",
    "input r_sink = 1.1 K/W",
  );
  writeFileSync(join(dirB, "manifold.msys"), msysB, "utf8");

  const diff = spawnSync(
    process.execPath,
    [cli, "diff", dirA, dirB, "--allow-execution"],
    { encoding: "utf8" },
  );
  assert.equal(diff.status, 0, diff.stderr || diff.stdout);
  const diffData = JSON.parse(diff.stdout);
  assert.equal(diffData.gates.beforePass, true);
  assert.equal(diffData.gates.afterPass, false);
  assert(diffData.gates.regressions > 0);
  const hotThermal = diffData.gates.deltas.find(
    (d) => d.scenario === "Hot peak" && d.label.includes("t_peak"),
  );
  assert.ok(hotThermal);
  assert.equal(hotThermal.beforePass, true);
  assert.equal(hotThermal.afterPass, false);
  assert(hotThermal.marginDelta < 0);

  // 3. Server --project mode wires /api/project, /api/dsl-sync/status and /api/python-models together.
  const server = spawn(
    process.env.PYTHON || "python3",
    ["server.py", "--port", "0", "--project", dirA],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  try {
    const url = await new Promise((resolve, reject) => {
      server.once("close", () => reject(Error("Server exited early")));
      createInterface({ input: server.stdout }).on("line", (line) => {
        const m = /Manifold canvas: (\S+)/.exec(line);
        if (m) resolve(m[1]);
      });
    });
    const proj = await (await fetch(`${url}/api/project`)).json();
    assert.equal(proj.enabled, true);
    assert.equal(proj.hasDsl, true);
    assert.equal(proj.dslFile, "manifold.msys");
    assert.match(proj.dsl, /data_in duty_profile/);
    const dslStatus = await (await fetch(`${url}/api/dsl-sync/status`)).json();
    assert.equal(dslStatus.enabled, true);
    assert.equal(dslStatus.exists, true);
    const models = await (await fetch(`${url}/api/python-models`)).json();
    assert.equal(models.models.length, 3);
  } finally {
    server.kill();
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(
  "Git-native project folder: lossless .msys data_in/@provenance round-trip, CLI project ci-check, PR margin diff and --project server mode pass.",
);
