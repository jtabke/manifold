/** Flip analysis: exact break-even distances, stated ranges, missing physics hidden
 * by an opposing gate, corners, closures, external tools, and agent parity. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createWorkspaceFromDsl,
  openHeadlessWorkspace,
} from "manifold-canvas/headless";
import {
  agentCapabilities,
  editWorkspace,
  studyWorkspace,
} from "manifold-canvas/agent";

const using = async (workspace, run) => {
  const ws = await workspace;
  try {
    return await run(ws);
  } finally {
    ws.dispose();
  }
};
const flipOf = (ws, flip = true, rest = {}) =>
  studyWorkspace(ws, { flip, ...rest }).flip;
const named = (result, name) => result.assumptions.find((a) => a.name === name);
const near = (a, b, tol, message) =>
  assert(Math.abs(a - b) <= tol, `${message ?? ""} ${a} vs ${b}`);
const change = (ws, ...edits) =>
  editWorkspace(ws, {
    expectedDocumentId: ws.read().id,
    edits: edits.map(([region, text]) => ({
      operation: "updateEquation",
      region,
      text,
    })),
  });

// 1. Exact distances. Load is 80 of 100 N, so it can rise by exactly 25%.
await using(
  createWorkspaceFromDsl(`
workspace "Bracket"
input force = 40 N
input share = 2 @role(uncertain) @bounds(1.8, 2.2)
input grip = 3 @role(uncertain) @bounds(1, 4)
input g0 = 9.81 @role(constant)
input spare = 5
input offset = 0 N
input width = 10 mm @role(decision) @bounds(5 mm, 20 mm)
eq load = force * share + offset + 0 N * g0
eq hold = grip * (10 N)
eq area = width * (1 mm)
eq unused = spare * 2
check load <= 100 N
check hold >= 20 N
check area >= 5 mm^2
`),
  (ws) => {
    const before = ws.read().id;
    const r = flipOf(ws);
    assert.equal(ws.read().id, before, "Analysis does not edit the document");
    assert.equal(r.decision, "passes");
    assert.equal(r.design, "current");
    const force = named(r, "force");
    near(force.up.value, 50, 1e-6);
    near(force.up.changePct, 25, 1e-5);
    assert.equal(force.up.gate, "load <= 100 N");
    assert.equal(force.down, undefined);
    assert.equal(force.kind, "input");
    assert.match(
      force.summary,
      /stops passing if force is 25\.00% \(10\.00 N\) higher/,
    );
    // An equation's own result can be wrong by the same amount.
    const load = named(r, "load");
    assert.equal(load.kind, "model");
    near(load.up.delta, 20, 1e-5, "Missing load that would break it");

    // Stated ranges turn a distance into an answer.
    assert.equal(named(r, "share").verdict, "holds");
    assert.equal(named(r, "grip").verdict, "could-flip");
    near(named(r, "grip").down.value, 2, 1e-6);
    assert.equal(r.assumptions[0].name, "grip", "Plausible flips come first");
    assert.equal(r.assumptions.at(-1).name, "share", "Ruled out comes last");

    assert(!named(r, "width"), "Decisions are choices, not assumptions");
    assert(!named(r, "unused") && !named(r, "spare"), "Irrelevant to any gate");
    const reasons = Object.fromEntries(
      r.untested.map((u) => [u.name, u.reason]),
    );
    assert.match(reasons.offset, /zero; state a range/);
    assert.match(reasons.g0, /constant/);

    const ranged = flipOf(ws, {
      includeDecisions: true,
      ranges: { "@offset": [-5, 30], "@load": [70, 90] },
    });
    near(named(ranged, "offset").up.value, 20, 1e-5);
    assert.equal(named(ranged, "offset").verdict, "could-flip");
    assert.equal(named(ranged, "load").verdict, "holds");
    near(named(ranged, "width").down.value, 0.005, 2e-6);
    const cut = flipOf(ws, { limit: 1 });
    assert.equal(cut.assumptions.length, 1);
    assert.equal(cut.omitted, r.assumptions.length - 1);
    assert(
      flipOf(ws, { maxFactor: 1.1 }).insensitive.some(
        (i) => i.name === "force",
      ),
    );

    // A failing design reports what would make it pass.
    change(ws, ["@force", "force = 80 N"]);
    const failing = flipOf(ws);
    assert.equal(failing.decision, "fails");
    near(named(failing, "force").down.value, 50, 1e-5);
    assert.match(named(failing, "force").summary, /starts to pass/);

    for (const bad of [
      { maxFactor: 1 },
      { limit: 0 },
      { ranges: { "@force": [2, 1] } },
      { ranges: { "@nope": [1, 2] } },
      { unknown: true },
      "yes",
    ])
      assert.throws(
        () => flipOf(ws, bad),
        (e) => e.code === "INVALID_INPUT",
      );
  },
);

// 2. Absolute temperatures shift in kelvin; each corner moves from its own value.
await using(
  createWorkspaceFromDsl(`
workspace "Temperature"
input t_amb = 25 °C @role(environment)
input rise = 30 K
eq t_case = t_amb + rise
check t_case <= 95 °C
corner hot "Hot" {
  t_amb = 60 °C
}
`),
  (ws) => {
    const r = flipOf(ws);
    const ambient = named(r, "t_amb");
    near(ambient.up.delta, 5, 1e-5);
    assert.equal(ambient.up.changePct, null);
    assert.equal(ambient.up.scenario, "Hot");
    assert.match(ambient.assumedText, /^60/);
    near(named(r, "t_case").up.delta, 5, 1e-5);
  },
);

// 3. Closed loops amplify an error before it reaches the gate.
await using(
  createWorkspaceFromDsl(`
workspace "Loop"
input m_gross = 10 kg
input payload = 5 kg
eq battery = 0.5 * m_gross
eq m_total = payload + battery
check m_gross <= 12 kg
closure mass {
  guess m_gross -> target m_total tol 1e-9
}
`),
  (ws) => {
    const r = flipOf(ws);
    near(named(r, "payload").up.value, 6, 1e-4, "Gross mass is twice payload");
    assert(named(r, "battery"), "Mass inside the loop is an assumption");
    assert(!named(r, "m_gross"), "The loop computes its own input");
  },
);

// 4. Nothing to test, and nothing that can be tested yet.
await using(createWorkspaceFromDsl('workspace "Empty"\ninput a = 1\n'), (ws) =>
  assert.equal(flipOf(ws).decision, "no-gates"),
);
await using(
  createWorkspaceFromDsl(`
workspace "External"
input altitude = 1000 m
input vol = 1 m^3
eq rho = 1.2 kg/m^3
eq lift = rho * vol
check lift >= 1 kg
external isa "ISA" {
  adapter "atmosphere.isa" version "1.0.0"
  in altitude = @altitude
  out density -> @rho
}
`),
  async (ws) => {
    assert.equal(flipOf(ws).decision, "unresolved");
    await ws.runExternalNodes({ allowExecution: true });
    const r = flipOf(ws);
    near(named(r, "vol").down.value, 1 / 1.1116, 1e-3);
    near(named(r, "lift").down.value, 1, 1e-5);
    const why = Object.fromEntries(r.untested.map((u) => [u.name, u.reason]));
    assert.match(why.altitude, /feeds an external tool/);
    assert.match(why.rho, /set by an external tool/);
  },
);

// 5. The motivating case: a cost gate hides missing switching loss from critique,
// yet the flip finds that a third of a watt decides the solver's design.
await using(
  openHeadlessWorkspace(
    readFileSync(
      new URL(
        "../../../docs/examples/inverter-unified-solve.manifold",
        import.meta.url,
      ),
      "utf8",
    ),
  ),
  (ws) => {
    assert.deepEqual(
      studyWorkspace(ws, { critique: true }).critique.findings,
      [],
    );
    const { flip, solve } = studyWorkspace(ws, { solve: true, flip: true });
    assert.equal(flip.design, "proposal");
    assert.equal(flip.decision, "passes");
    const loss = named(flip, "p_loss");
    assert(loss.up.delta < 1, `p_loss margin ${loss.up.delta} W`);
    // Confirm by editing the real model to each side of the reported flip.
    change(
      ws,
      ...solve.changes.map((c) => [
        c.id,
        `${c.name} = ${c.displaySolved} ${c.unit}`,
      ]),
    );
    const passesWith = (extra) => {
      change(ws, ["@p_loss", `p_loss = i_load^2 * r_ds + 8 W + ${extra} W`]);
      return studyWorkspace(ws, { gates: true }).gates.pass;
    };
    assert.equal(passesWith((loss.up.delta * 0.98).toFixed(6)), true);
    assert.equal(passesWith((loss.up.delta * 1.02).toFixed(6)), false);
  },
);

assert.match(JSON.stringify(agentCapabilities({ topic: "study" })), /flip/);
console.log(
  "Decision flip checks passed (exact distances, ranges, temperatures, corners, closures, external tools, solver proposals, agent parity).",
);
