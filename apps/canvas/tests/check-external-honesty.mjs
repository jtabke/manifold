/** Missing, stale and substituted external results must never read as a pass. */
import assert from "node:assert/strict";
import { createWorkspaceFromDsl } from "manifold-canvas/headless";
import {
  ciCheckWorkspace,
  editWorkspace,
  inspectWorkspace,
  studyWorkspace,
  validateWorkspace,
} from "manifold-canvas/agent";
import { compileDagKernel } from "../src/regions/compiledKernel.ts";
import { withExternalReceipt } from "../src/regions/externalComputeNode.ts";
import { sessionOf } from "../src/headlessSessions.ts";
import { createUnifiedEvaluator } from "../src/regions/unifiedSystem.ts";
import {
  sweep,
  worksheetProjection,
} from "../src/regions/worksheetProjection.ts";

const RHO_1000 = 1.1116;
const using = async (source, run) => {
  const ws = createWorkspaceFromDsl(source);
  try {
    return await run(ws);
  } finally {
    ws.dispose();
  }
};
const near = (a, b, tol, message) =>
  assert(Math.abs(a - b) <= tol, `${message ?? ""} ${a} vs ${b}`);
const page = (ws) => sessionOf(ws).state;
const idOf = (ws, name) =>
  inspectWorkspace(ws).worksheet.regions.find((r) => r.name === name).id;
const set = (ws, name, text) =>
  editWorkspace(ws, {
    expectedDocumentId: ws.read().id,
    edits: [{ operation: "updateEquation", region: `@${name}`, text }],
  });
const run = (ws) => ws.runExternalNodes({ allowExecution: true });

// The placeholder is optimistic, and in the second form is itself a formula.
const lift = (placeholder, extra = "") => `
workspace "Lift"
input altitude = 1000 m @role(environment)
input vol = 1 m^3 @role(decision) @bounds(0.5 m^3, 3 m^3)
eq rho = ${placeholder}
eq load = rho * vol
check load >= 1.0 kg
external isa "ISA" {
  adapter "atmosphere.isa" version "1.0.0"
  in altitude = @altitude
  out density -> @rho
}
${extra}`;

for (const placeholder of [
  "1.225 kg/m^3",
  "1.225 kg/m^3 * exp(-altitude / (9000 m))",
])
  await using(lift(placeholder), async (ws) => {
    const ids = {
      altitude: idOf(ws, "altitude"),
      vol: idOf(ws, "vol"),
      load: idOf(ws, "load"),
    };
    const gate = (inputs) =>
      createUnifiedEvaluator(page(ws)).evaluate(inputs).gates[0];
    const mustNotPass = (why) => {
      const { gates } = studyWorkspace(ws, { gates: true });
      assert.equal(gates.pass, false, why);
      assert.equal(gates.gates.length, 1, "The gate stays visible");
      assert.equal(gates.gates[0].unresolved, true, why);
      const ci = ciCheckWorkspace(ws, { minYieldPct: 1 });
      assert.equal(ci.pass, false, why);
      assert.equal(ci.yield.yieldPct, 0, why);
      assert.equal(validateWorkspace(ws).clean, false);
      assert(
        ci.critique.findings.some((f) => f.kind === "external-result-missing"),
      );
    };
    mustNotPass("Never run");
    await run(ws);
    near(gate().value, RHO_1000, 1e-3, "Uses the result, not the placeholder");
    near(gate({ [ids.vol]: 2 }).value, 2 * RHO_1000, 1e-3, "Other inputs move");
    assert.equal(gate({ [ids.altitude]: 5000 }).unresolved, true);

    // Both evaluators agree: compiled kernel and reference solver.
    const kernel = compileDagKernel(
      page(ws),
      [ids.load],
      [],
      new Set([ids.vol, ids.altitude]),
    );
    assert(kernel, "An external value compiles whatever its placeholder says");
    assert.equal(kernel.evaluate({ [ids.vol]: 2 }).diverged, false);
    near(kernel.valueOf(ids.load), 2 * RHO_1000, 1e-3);
    assert.equal(kernel.evaluate({ [ids.altitude]: 5000 }).diverged, true);
    assert(
      Number.isNaN(
        kernel.gradient({}, ids.load, [ids.altitude]).partials[ids.altitude],
      ),
    );
    const solve = worksheetProjection.studySolver(page(ws), [ids.load]);
    near(solve().values.get("load").value, RHO_1000, 1e-3);
    const metres = (value) => ({ value, dimension: [0, 1, 0, 0] });
    assert.equal(solve({ altitude: metres(5000) }).values.has("load"), false);
    near(
      solve({ altitude: metres(1000) }).values.get("load").value,
      RHO_1000,
      1e-3,
    );

    // Curves over the tool's own input have no invented points.
    const line = (input, low, high) =>
      sweep(page(ws), { input, outputs: [ids.load], low, high })[0].points;
    assert(line(ids.altitude, 0, 5000).every((p) => p.y === undefined));
    near(line(ids.vol, 1, 2)[80].y, 2 * RHO_1000, 1e-3);

    // A solver may not treat the tool's input as free.
    assert.throws(
      () =>
        studyWorkspace(ws, {
          solve: { inputs: ["@altitude"], allowNonDecisionInputs: true },
        }),
      /feeds an external tool/,
    );
    set(ws, "altitude", "altitude = 5000 m");
    mustNotPass("Stale: the true load is 0.736 kg");
    set(ws, "altitude", "altitude = 1000 m");
    near(gate().value, RHO_1000, 1e-3, "The earlier result applies again");
  });

// Each corner needs, and keeps, its own result.
await using(
  lift("1.225 kg/m^3", 'corner high "High" {\n  altitude = 5000 m\n}'),
  async (ws) => {
    const { runs } = await run(ws);
    assert.deepEqual(
      runs.map((r) => r.status),
      ["ok", "ok"],
    );
    const { gates } = studyWorkspace(ws, { gates: true }).gates;
    near(gates.find((g) => g.scenarioLabel === "Original").value, 1.1116, 1e-3);
    const high = gates.find((g) => g.scenarioLabel === "High");
    near(high.value, 0.7361, 1e-3);
    assert.equal(high.pass, false);
    assert.equal(ws.externalNodes()[0].state, "current");
    const again = await run(ws);
    assert(again.runs.every((r) => r.status === "current"));
    set(ws, "altitude", "altitude = 2000 m");
    const [node] = ws.externalNodes();
    assert.equal(node.state, "stale");
    assert.deepEqual(
      node.corners.map((c) => c.state),
      ["stale", "current"],
    );
  },
);

// Panels that read a missing result are unresolved, not drawn from defaults.
await using(
  `
workspace "Mission"
input altitude = 1000 m
input mass = 10 kg
eq rho = 1.2 kg/m^3
eq p_hover = 1000 W * (1.2 kg/m^3) / rho
external isa "ISA" {
  adapter "atmosphere.isa" version "1.0.0"
  in altitude = @altitude
  out density -> @rho
}
mission flight "Flight" {
  energy battery
  mass @mass
  capacity 5000
  hover_power @p_hover
  segment a "Hover" hover duration 60
}`,
  async (ws) => {
    const before = studyWorkspace(ws, { gates: true }).gates;
    assert.equal(before.pass, false);
    assert.deepEqual(
      before.gates.map((g) => [g.domain, g.unresolved]),
      [["transient", true]],
    );
    await run(ws);
    const after = studyWorkspace(ws, { gates: true }).gates;
    assert.equal(after.gates.length, 3);
    assert(after.gates.every((g) => !g.unresolved));
  },
);

// Results from a different tool build are not kept as history.
{
  const receipt = (requestKey, adapterDigest) => ({
    requestKey,
    adapterDigest,
    outputs: { y: 1 },
    executedAt: "2026-01-01T00:00:00.000Z",
  });
  let spec = {
    adapterId: "a",
    adapterVersion: "1",
    inputBindings: {},
    outputBindings: {},
  };
  for (const [k, d] of [
    ["k1", "old"],
    ["k2", "new"],
    ["k3", "new"],
  ])
    spec = withExternalReceipt(spec, receipt(k, d));
  assert.equal(spec.cachedReceipt.requestKey, "k3");
  assert.deepEqual(
    spec.otherReceipts.map((r) => r.requestKey),
    ["k2"],
  );
}

// A stand-in implementation is recorded and questioned.
await using(
  `
workspace "Box"
input len = 0.1 m
input wid = 0.05 m
input hgt = 0.02 m
input dens = 2700 kg/m^3
eq m_box = 1 kg
check m_box <= 1 kg
external box "Box solid" {
  adapter "cad.solid" version "1.0.0"
  in length = @len
  in width = @wid
  in height = @hgt
  in density = @dens
  out mass -> @m_box
}`,
  async (ws) => {
    const { runs } = await run(ws);
    assert.equal(runs[0].status, "ok", runs[0].diagnostics.join());
    assert(runs[0].backend);
    const [node] = ws.externalNodes();
    assert.equal(node.backend, runs[0].backend);
    const flagged = studyWorkspace(ws, {
      critique: true,
    }).critique.findings.some((f) => f.kind === "substituted-tool");
    assert.equal(flagged, !!runs[0].substituted);
    assert.equal(
      !!runs[0].substituted,
      !runs[0].backend.startsWith("cadquery"),
    );
  },
);
console.log(
  "External honesty checks passed (missing, stale, formula placeholder, trials, curves, corners, missions, tool builds, substitutes).",
);
