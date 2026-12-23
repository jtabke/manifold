import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createHeadlessWorkspace,
  openHeadlessWorkspace,
} from "manifold-canvas/headless";
import {
  editWorkspace,
  inspectWorkspace,
  studyWorkspace,
  summarizeWorksheet,
} from "manifold-canvas/agent";
import { RegionSession } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { analyzeCausalLevers } from "../src/regions/causalLevers.ts";
import {
  analyzeBreakthroughRadar,
  synthesizeTopologies,
} from "../src/regions/breakthroughRadar.ts";
import { solveJointSystem } from "../src/regions/jointSolver.ts";
import { buildPageFromDsl, exportPageToDsl } from "../src/regions/systemDsl.ts";
import { solveReliableDesign } from "../src/regions/uncertaintyEngine.ts";

// ============================================================================
// 1. QuantitySpec persistence, Undo/Redo, validation, and System DSL round-trip
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "Quantity Roles DSL"
input i_load = 65 A @role(requirement)
input t_amb = 25 @role(environment)
input w_sink = 80 mm @role(decision) @bounds(40 mm, 160 mm) @cost(0.5)
input k_mat = 205 @role(constant)
input r_tol = 0.01 @role(uncertain) @bounds(0.008, *)
eq p_loss = i_load^2 * r_tol
check p_loss <= 60
`);
  try {
    const page = session.state;
    const byId = new Map(page.regions.map((r) => [r.id, r]));
    assert.equal(byId.get(symbols.i_load)?.quantity?.role, "requirement");
    assert.equal(byId.get(symbols.t_amb)?.quantity?.role, "environment");
    assert.equal(byId.get(symbols.w_sink)?.quantity?.role, "decision");
    assert(Math.abs(byId.get(symbols.w_sink).quantity.low - 0.04) < 1e-12);
    assert(Math.abs(byId.get(symbols.w_sink).quantity.high - 0.16) < 1e-12);
    assert.equal(byId.get(symbols.w_sink)?.quantity?.changeCost, 0.5);
    assert.equal(byId.get(symbols.k_mat)?.quantity?.role, "constant");
    assert.equal(byId.get(symbols.r_tol)?.quantity?.role, "uncertain");
    assert.equal(byId.get(symbols.r_tol)?.quantity?.low, 0.008);
    assert.equal(byId.get(symbols.r_tol)?.quantity?.high, undefined);

    // Export to DSL and rebuild -> lossless round-trip
    const exported = exportPageToDsl(page);
    assert(exported.includes("@role(requirement)"));
    assert(exported.includes("@role(environment)"));
    assert(exported.includes("@role(decision) @bounds(0.04, 0.16) @cost(0.5)"));
    assert(exported.includes("@role(uncertain) @bounds(0.008, *)"));

    const rebuilt = buildPageFromDsl(exported);
    try {
      const rById = new Map(
        rebuilt.session.state.regions.map((r) => [r.id, r]),
      );
      assert.deepEqual(
        rById.get(rebuilt.symbols.w_sink)?.quantity,
        byId.get(symbols.w_sink)?.quantity,
      );
      assert.deepEqual(
        rById.get(rebuilt.symbols.i_load)?.quantity,
        byId.get(symbols.i_load)?.quantity,
      );
      assert.deepEqual(
        rById.get(rebuilt.symbols.r_tol)?.quantity,
        byId.get(symbols.r_tol)?.quantity,
      );
    } finally {
      rebuilt.session.dispose();
    }

    // Undo / Redo on RegionSession.setQuantitySpec
    session.setQuantitySpec(symbols.w_sink, { changeCost: 2.5 });
    assert.equal(
      session.state.regions.find((r) => r.id === symbols.w_sink)?.quantity
        ?.changeCost,
      2.5,
    );
    assert.equal(
      session.state.regions.find((r) => r.id === symbols.w_sink)?.quantity
        ?.role,
      "decision",
      "Partial quantity patch must preserve unspecified fields",
    );
    session.undo();
    assert.equal(
      session.state.regions.find((r) => r.id === symbols.w_sink)?.quantity
        ?.changeCost,
      0.5,
    );
    session.redo();
    assert.equal(
      session.state.regions.find((r) => r.id === symbols.w_sink)?.quantity
        ?.changeCost,
      2.5,
    );
    // Clearing individual fields and full spec
    session.setQuantitySpec(symbols.w_sink, null);
    assert.equal(
      session.state.regions.find((r) => r.id === symbols.w_sink)?.quantity,
      undefined,
    );
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 2. Agent, Headless, and Canvas MCP Parity + Invalid Request Rejection
// ============================================================================
{
  const ws = createHeadlessWorkspace();
  try {
    let docId = ws.read().id;
    const created = editWorkspace(ws, {
      expectedDocumentId: docId,
      edits: [
        { operation: "createEquation", text: "i_load = 65 A", as: "load" },
        { operation: "createEquation", text: "r_ds = 0.008 ohm", as: "rds" },
        { operation: "createNote", text: "Design note", as: "note" },
        {
          operation: "setQuantitySpec",
          region: "$load",
          quantity: { role: "requirement" },
        },
        {
          operation: "setQuantitySpec",
          region: "$rds",
          quantity: { role: "decision", low: 0.002, high: 0.02, changeCost: 3 },
        },
      ],
    });
    const loadId = created.aliases.load;
    const rdsId = created.aliases.rds;
    const noteId = created.aliases.note;

    // Inspection parity (full + compact)
    const full = inspectWorkspace(ws);
    const fullLoad = full.worksheet.regions.find((r) => r.id === loadId);
    const fullRds = full.worksheet.regions.find((r) => r.id === rdsId);
    assert.deepEqual(fullLoad?.quantitySpec, { role: "requirement" });
    assert.deepEqual(fullRds?.quantitySpec, {
      role: "decision",
      low: 0.002,
      high: 0.02,
      changeCost: 3,
    });

    const compact = summarizeWorksheet(ws);
    assert.deepEqual(
      compact.regions.find((r) => r.id === rdsId)?.quantitySpec,
      { role: "decision", low: 0.002, high: 0.02, changeCost: 3 },
    );

    // Save + reload persistence round-trip
    const saved = ws.export();
    const reopened = await openHeadlessWorkspace(saved);
    try {
      const reopenedRds = inspectWorkspace(reopened).worksheet.regions.find(
        (r) => r.id === rdsId,
      );
      assert.deepEqual(reopenedRds?.quantitySpec, {
        role: "decision",
        low: 0.002,
        high: 0.02,
        changeCost: 3,
      });
    } finally {
      reopened.dispose();
    }

    // Invalid requests must be rejected cleanly
    docId = ws.read().id;
    assert.throws(
      () =>
        editWorkspace(ws, {
          expectedDocumentId: docId,
          edits: [
            {
              operation: "setQuantitySpec",
              region: loadId,
              quantity: { role: "bogus" },
            },
          ],
        }),
      /Invalid quantity role/,
    );
    assert.throws(
      () =>
        editWorkspace(ws, {
          expectedDocumentId: docId,
          edits: [
            {
              operation: "setQuantitySpec",
              region: rdsId,
              quantity: { low: 0.05, high: 0.01 },
            },
          ],
        }),
      /cannot exceed/,
    );
    assert.throws(
      () =>
        editWorkspace(ws, {
          expectedDocumentId: docId,
          edits: [
            {
              operation: "setQuantitySpec",
              region: rdsId,
              quantity: { changeCost: 0 },
            },
          ],
        }),
      /changeCost/,
    );
    assert.throws(
      () =>
        editWorkspace(ws, {
          expectedDocumentId: docId,
          edits: [
            {
              operation: "setQuantitySpec",
              region: noteId,
              quantity: { role: "constant" },
            },
          ],
        }),
      /scalar quantity or equation/,
    );
  } finally {
    ws.dispose();
  }

  // Live Canvas Assistant prepare_edit + apply parity
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  try {
    assistant.begin("qty-roles");
    const proposal = assistant.tool("qty-roles", "prepare_edit", {
      explanation: "Tag f_req as a requirement",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          { operation: "createEquation", text: "f_req = 100 N", as: "f" },
          {
            operation: "setQuantitySpec",
            region: "$f",
            quantity: { role: "requirement" },
          },
        ],
      },
    });
    assistant.apply(proposal.id);
    const fRegion = session.state.regions.find((r) =>
      r.text.includes("f_req = 100 N"),
    );
    assert.equal(fRegion?.quantity?.role, "requirement");
    assistant.end("qty-roles");
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 3. Role Enforcement, Bounds, and changeCost Weighting Across Solvers
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "Role & Cost Enforcement"
input job_load = 100 @role(requirement)
input cheap_x = 2 @role(decision) @bounds(1, 20) @cost(1)
input pricey_y = 2 @role(decision) @bounds(1, 20) @cost(80)
eq capacity = 10 * cheap_x + 10 * pricey_y
check capacity >= job_load
`);
  try {
    const res = solveJointSystem(session.state);
    assert.equal(res.status, "solved");
    assert.equal(res.solved, true);
    // job_load must never be adjusted and must appear in excludedInputs
    assert.equal(res.inputs[symbols.job_load], undefined);
    assert(
      res.excludedInputs.some(
        (e) => e.id === symbols.job_load && e.role === "requirement",
      ),
    );
    // Because cheap_x has cost 1 vs pricey_y cost 80, cheap_x must do almost all the work
    const dx = Math.abs(res.inputs[symbols.cheap_x] - 2);
    const dy = Math.abs(res.inputs[symbols.pricey_y] - 2);
    assert(
      dx > dy * 5,
      `Expected cheap_x (cost 1) to move much more than pricey_y (cost 80): dx=${dx}, dy=${dy}`,
    );

    // Explicit inputIds targeting a requirement must reject by default
    assert.throws(
      () =>
        solveJointSystem(session.state, {
          inputIds: [symbols.job_load],
        }),
      /because its role is "requirement"/,
    );
    // Opt-in override allows explicitly varying it when intended
    const overrideRes = solveJointSystem(session.state, {
      inputIds: [symbols.job_load],
      allowNonDecisionInputs: true,
    });
    assert.equal(overrideRes.status, "solved");

    // Causal levers must exclude requirement inputs
    const checkId = session.state.regions.find((r) =>
      r.text.includes("capacity >= job_load"),
    ).id;
    const levers = analyzeCausalLevers(session.state, { target: checkId });
    assert(
      !levers.levers.some((l) => l.id === symbols.job_load),
      "Causal levers must not propose requirement inputs as adjustable levers",
    );

    // RBDO must respect requirement role and never adjust job_load
    const rbdo = solveReliableDesign(session.state, {
      uncertainties: [{ id: "@cheap_x", distribution: "normal", sigma: 0.1 }],
      targetYieldPct: 95,
      mcSamples: 100,
    });
    assert.equal(rbdo.inputs[symbols.job_load], undefined);

    // Breakthrough radar & topology synthesis must respect requirement role
    const radar = analyzeBreakthroughRadar(session.state, {
      objective: "@capacity",
      objectiveMode: "min",
    });
    assert.equal(radar.optimalInputs[symbols.job_load], undefined);

    const topo = synthesizeTopologies(session.state, {
      objective: "@capacity",
      objectiveMode: "min",
      slots: [
        {
          id: "mode",
          name: "Mode",
          options: [
            { id: "a", label: "Baseline" },
            { id: "b", label: "Low-cost", overrides: { "@cheap_x": 4 } },
          ],
        },
      ],
    });
    assert.equal(topo.candidates[0].optimalInputs[symbols.job_load], undefined);
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 4. Flagship Inverter Demo Regression: i_load stays fixed at 65 A
// ============================================================================
{
  const inverterPath = fileURLToPath(
    new URL(
      "../../../docs/examples/inverter-unified-solve.manifold",
      import.meta.url,
    ),
  );
  const ws = await openHeadlessWorkspace(readFileSync(inverterPath, "utf8"));
  try {
    const res = studyWorkspace(ws, { solve: true }).solve;
    assert.equal(res.solved, true);
    assert(
      res.excludedInputs.some(
        (e) => e.name === "i_load" && e.role === "requirement",
      ),
      "Inverter demo must hold i_load fixed as a requirement",
    );
    assert(
      res.excludedInputs.some(
        (e) => e.name === "t_amb" && e.role === "environment",
      ),
      "Inverter demo must hold t_amb fixed as environment",
    );
    assert(
      !res.changes.some((c) => c.name === "i_load"),
      "Joint solver must not modify i_load on the flagship inverter demo",
    );
  } finally {
    ws.dispose();
  }
}

// ============================================================================
// 5. Global Multistart Escapes Non-Convex 1D Local Trap (x = 1 -> x = 2.5)
//    and Local-Only Failure Reports "no-solution-found", NOT "proven-infeasible"
// ============================================================================
{
  // Construct a smooth non-convex 1D problem with a strict local minimum at x = 1
  // (where residual > 0 and gradient ≈ 0), a barrier around x = 1.75, and a true
  // feasible basin centered at x = 2.5 (where residual = 0 <= 0.02).
  const { session, symbols } = buildPageFromDsl(`
workspace "Non-Convex 1D Trap"
input x = 1 @role(decision) @bounds(0.5, 3.5)
eq barrier = min((x - 1)^2 + 0.2, (x - 2.5)^2)
check barrier <= 0.02
`);
  try {
    // Pure local search from x = 1 gets trapped in the local minimum near x = 1.
    // Crucially, it MUST report "no-solution-found", NEVER "proven-infeasible"!
    const localOnly = solveJointSystem(session.state, {
      multistart: false,
    });
    assert.equal(
      localOnly.status,
      "no-solution-found",
      `Local search stuck in a non-convex trap must report "no-solution-found", got "${localOnly.status}"`,
    );
    assert.equal(localOnly.solved, false);
    assert.equal(localOnly.infeasibilityProof, undefined);
    assert.equal(localOnly.searchSummary.startsAttempted, 1);

    // Default global multistart must escape the trap and find x ≈ 2.5!
    const globalRes = solveJointSystem(session.state);
    assert.equal(
      globalRes.status,
      "solved",
      `Global multistart must find the feasible basin at x = 2.5, got "${globalRes.status}"`,
    );
    assert.equal(globalRes.solved, true);
    const xSol = globalRes.inputs[symbols.x];
    assert(
      Math.abs(xSol - 2.5) < 0.25,
      `Expected multistart solution near x = 2.5, got ${xSol}`,
    );
    assert(globalRes.searchSummary.screeningEvaluations > 0);
  } finally {
    session.dispose();
  }
}

// ============================================================================
// 6. Certified "proven-infeasible" vs. Uncertified "no-solution-found"
// ============================================================================
{
  // 6a. Algebraic contradiction provable by rounded interval contraction
  const { session } = buildPageFromDsl(`
workspace "Certified Algebraic Wall"
input x = 3 @role(decision) @bounds(1, 5)
input y = 3 @role(decision) @bounds(1, 5)
eq total = x + y
check total >= 9
check total <= 5
`);
  try {
    const res = solveJointSystem(session.state);
    assert.equal(res.status, "proven-infeasible");
    assert.equal(res.solved, false);
    assert.equal(res.infeasibilityProof?.method, "interval-contractor");
  } finally {
    session.dispose();
  }

  // 6b. Zero-DOF lock: all upstream variables are requirements/constants and gate fails
  const { session: zeroDof } = buildPageFromDsl(`
workspace "Zero-DOF Wall"
input load = 100 @role(requirement)
input limit = 50 @role(constant)
eq margin = limit - load
check margin >= 0
`);
  try {
    const res = solveJointSystem(zeroDof.state);
    assert.equal(res.status, "proven-infeasible");
    assert.equal(res.solved, false);
    assert.equal(res.infeasibilityProof?.method, "zero-dof");
  } finally {
    zeroDof.dispose();
  }

  // 6c. Transcendental constraint (sin unsupported by interval contractor) ->
  // must report honest "no-solution-found", NOT unverified "proven-infeasible"
  const { session: trig } = buildPageFromDsl(`
workspace "Uncertified Transcendental Wall"
input x = 1 @role(decision) @bounds(0, 6)
eq y = sin(x)
check y >= 2
`);
  try {
    const res = solveJointSystem(trig.state);
    assert.equal(res.status, "no-solution-found");
    assert.equal(res.solved, false);
    assert.equal(res.infeasibilityProof, undefined);
  } finally {
    trig.dispose();
  }
}

console.log(
  "Quantity roles, bounds, changeCost, global multistart, and certified vs unproven infeasibility checks passed.",
);
