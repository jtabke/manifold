import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  createMcpCanvas,
  DEFAULT_MAX_MCP_OPERATIONS,
} from "../src/regions/mcp.ts";
import { MCP_MUTATIONS } from "../src/regions/mcpProtocol.ts";
import { openHeadlessWorkspace } from "../src/headless.ts";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";

const makeSession = () =>
  new RegionSession(undefined, () => [], undefined, [], false, undefined, {
    artifactExecutor: null,
  });
const session = makeSession();
let editing = false;
const edits = {
  read: () => ({ editing: editing ? "draft" : undefined, draft: "" }),
  finish: () => true,
  settle: async () => {},
};
let theme = "graphite";
const canvas = {
  inspect: () => ({
    selection: [session.state.regions[0]?.id].filter(Boolean),
    theme,
    presentation: { mode: "present", density: "compact" },
  }),
  capture: async () => ({
    mimeType: "image/jpeg",
    data: "YWJj",
    width: 1,
    height: 1,
    documentId: session.document.id,
  }),
};
const owner = (scope = "full-control", agent = "Test agent") =>
  createMcpCanvas(session, edits, canvas, { scope, agent });
let mcp = owner();
const call = (name, args = {}) =>
  mcp.call(crypto.randomUUID(), name, {
    ...(MCP_MUTATIONS.includes(name)
      ? {
          operationId: crypto.randomUUID(),
          expectedSessionId: mcp.state().sessionId,
        }
      : {}),
    ...args,
  });
const code = (expected) => (error) => {
  assert.equal(error.code, expected, error.message);
  assert(error.recovery);
  return true;
};
try {
  const initial = await call("inspect_workspace");
  const args = {
    operationId: "create-spring",
    batch: {
      expectedDocumentId: initial.documentId,
      edits: [
        { operation: "createEquation", text: "x := 2 mm", as: "input" },
        { operation: "createEquation", text: "F = (10 N/mm)*x", as: "force" },
        { operation: "createModel", family: "spring", as: "spring" },
        {
          operation: "setModelInput",
          model: "$spring",
          input: "displacement",
          value: 3,
        },
      ],
    },
  };
  const accepted = await call("edit_canvas", args);
  const changedRoot = session.document;
  assert.notEqual(accepted.documentId, initial.documentId);
  assert.deepEqual(
    await call("edit_canvas", args),
    accepted,
    "exact retry returns the accepted result without applying twice",
  );
  assert.equal(session.document, changedRoot);
  await assert.rejects(
    call("edit_canvas", {
      ...args,
      batch: {
        ...args.batch,
        edits: [{ operation: "createNote", text: "different" }],
      },
    }),
    code("OPERATION_ID_CONFLICT"),
  );
  assert.equal(
    (await call("operation_status", { operationId: args.operationId })).status,
    "accepted",
  );
  assert.equal(
    (await call("operation_status", { operationId: "unknown" })).status,
    "unknown",
  );
  const journalId = mcp.state().sessionId;
  mcp.close();
  mcp = owner();
  assert.equal(mcp.state().sessionId, journalId);
  assert.deepEqual(
    await call("edit_canvas", args),
    accepted,
    "socket reconnection preserves recovery and identities",
  );
  assert.equal(session.document, changedRoot);
  const changed = await call("inspect_workspace");
  assert.equal(changed.models.length, 1);
  assert.equal(accepted.result.aliases.spring, changed.models[0].id);
  const request = changed.models[0].requests[0];
  assert(request.reference);
  assert.equal(
    (await call("inspect_workspace", { compact: true })).view,
    "compact",
  );
  const model = await call("inspect_model", {
    id: accepted.result.aliases.spring,
  });
  assert.deepEqual(model.model.requests[0].reference, request.reference);
  const equation = await call("inspect_equation", {
    id: accepted.result.aliases.input,
  });
  assert.equal(equation.region.quantity.unit, "m");
  const dependencies = await call("inspect_dependencies", {
    id: accepted.result.aliases.force,
    direction: "upstream",
  });
  assert(
    dependencies.nodes.some(
      (node) => node.id === accepted.result.aliases.input,
    ),
  );
  assert(
    (
      await call("inspect_dependencies", {
        id: accepted.result.aliases.input,
        direction: "downstream",
      })
    ).nodes.some((node) => node.id === accepted.result.aliases.force),
  );
  assert.equal(
    (await call("inspect_selection")).objects[0].region.text,
    "x := 2 mm",
  );
  await assert.rejects(
    call("inspect_equation", { id: "missing" }),
    code("ITEM_NOT_FOUND"),
  );
  await assert.rejects(
    call("inspect_model", { id: "missing" }),
    code("ITEM_NOT_FOUND"),
  );
  await assert.rejects(
    call("compute", {
      expectedDocumentId: initial.documentId,
      target: request.reference,
    }),
    code("STALE_DOCUMENT"),
  );
  const computed = await call("compute", {
    expectedDocumentId: changed.documentId,
    target: request.reference,
  });
  assert.equal(computed.completion.status, "retained");
  assert.equal(computed.completion.receipt.outcome.status, "success");
  assert((await call("validate")).admitted);
  // The export is a frozen native snapshot, not a path or a writer bypass.
  const exported = await call("export_workspace", {
    expectedDocumentId: session.document.id,
  });
  const chunk = await call("read_export", {
    snapshotId: exported.snapshotId,
    index: 0,
  });
  const restored = await openHeadlessWorkspace(chunk.text);
  try {
    assert.equal(restored.models()[0].requests[0].result.status, "current");
  } finally {
    restored.dispose();
  }
  await call("undo", { expectedDocumentId: session.document.id });
  assert.equal(
    (await call("inspect_workspace")).models.length,
    0,
    "one shared Undo reverses the whole batch",
  );
  assert.equal(
    (await call("read_export", { snapshotId: exported.snapshotId, index: 0 }))
      .text,
    chunk.text,
    "export remains immutable after edits",
  );
  await call("redo", { expectedDocumentId: session.document.id });
  assert.equal((await call("inspect_workspace")).models.length, 1);
  const before = session.document;
  await assert.rejects(
    call("edit_canvas", {
      operationId: "rejected-batch",
      batch: {
        expectedDocumentId: before.id,
        edits: [
          { operation: "createNote", text: "must not publish" },
          { operation: "not_an_operation" },
        ],
      },
    }),
    code("INVALID_EDIT"),
  );
  assert.equal(session.document, before);
  assert.equal(
    (await call("operation_status", { operationId: "rejected-batch" })).status,
    "failed",
  );
  const proposal = await call("prepare_edit", {
    explanation: "Add a note",
    batch: {
      expectedDocumentId: before.id,
      edits: [{ operation: "createNote", text: "reviewed" }],
    },
  });
  assert.equal(session.document, before);
  await call("apply_proposal", {
    expectedDocumentId: before.id,
    id: proposal.id,
  });
  assert.equal(
    (await call("proposal_status", { id: proposal.id })).status,
    "applied",
  );
  editing = true;
  await assert.rejects(
    call("undo", { expectedDocumentId: session.document.id }),
    code("HUMAN_DRAFT_ACTIVE"),
  );
  assert.equal(
    (await call("operation_status", { operationId: args.operationId })).status,
    "accepted",
    "recovery reads work during human drafts",
  );
  editing = false;
  assert.equal((await call("inspect_canvas")).attention.theme, "graphite");
  assert.equal((await call("look_at_canvas")).mimeType, "image/jpeg");
  // Enforce scopes in the owner, not only the Node adapter or tool annotations.
  const readonly = owner("read-only");
  const beforeRead = session.document;
  const inspect = mcpTools.find((t) => t.name === "inspect_canvas");
  assert.match(inspect.description, /attention\.theme/);
  assert.equal(inspect.inputSchema.properties.theme, undefined);
  const { canvas: capabilities } = await readonly.call(
    "theme",
    "capabilities",
    {},
  );
  assert.deepEqual(capabilities.theme.enum, ["graphite", "classic"]);
  assert.equal(capabilities.theme.default, "graphite");
  assert.equal(capabilities.theme.readOnly, true);
  assert.match(
    capabilities.workspaceModes,
    /attention\.presentation\.mode.*density/,
  );
  assert.deepEqual((await call("inspect_canvas")).attention.presentation, {
    mode: "present",
    density: "compact",
  });
  await assert.rejects(
    readonly.call("invalid-density", "inspect_canvas", { density: "compact" }),
    code("OPERATION_REJECTED"),
  );
  assert.match(
    capabilities.theme.description,
    /attention\.theme.*View → Theme/,
  );
  theme = "classic";
  await assert.rejects(
    readonly.call("invalid-theme", "inspect_canvas", { theme: "graphite" }),
    code("OPERATION_REJECTED"),
  );
  await assert.rejects(
    call("edit_canvas", {
      batch: {
        expectedDocumentId: beforeRead.id,
        edits: [{ operation: "setTheme", theme: "graphite" }],
      },
    }),
    code("INVALID_EDIT"),
  );
  assert.equal(
    (await readonly.call("read-theme", "inspect_canvas", {})).attention.theme,
    "classic",
  );
  assert.equal(session.document, beforeRead);
  assert.match(capabilities.xray, /dependencyRoot.*zoomBand/);
  const { xray } = await readonly.call("trace", "inspect_canvas", {
    xray: { id: accepted.result.aliases.force },
  });
  assert.equal(xray.rows[0].id, accepted.result.aliases.input);
  assert.equal(xray.rows[0].role, "input");
  await assert.rejects(
    readonly.call("invalid-trace", "inspect_canvas", {
      xray: { id: accepted.result.aliases.force, unfold: true },
    }),
    code("OPERATION_REJECTED"),
  );
  assert.equal(session.document, beforeRead);
  await assert.rejects(
    readonly.call("r", "prepare_edit", {}),
    code("PERMISSION_DENIED"),
  );
  await assert.rejects(
    readonly.call("r", "edit_canvas", args),
    code("PERMISSION_DENIED"),
  );
  assert.equal(
    (
      await readonly.call("r", "operation_status", {
        operationId: args.operationId,
      })
    ).status,
    "accepted",
  );
  readonly.close();
  const proposing = owner("proposal-only", "Proposal agent");
  const proposed = await proposing.call("p", "prepare_edit", {
    explanation: "Human reviews",
    batch: {
      expectedDocumentId: session.document.id,
      edits: [{ operation: "createNote", text: "Human-approved proposal" }],
    },
  });
  await assert.rejects(
    proposing.call("p", "apply_proposal", {
      operationId: "no-escalation",
      expectedDocumentId: session.document.id,
      id: proposed.id,
    }),
    code("PERMISSION_DENIED"),
  );
  assert.equal(session.document.id, proposed.documentId);
  proposing.approveProposal(proposed.id);
  assert.equal(
    (await proposing.call("p", "proposal_status", { id: proposed.id })).status,
    "applied",
  );
  assert(
    proposing
      .state()
      .activity.some(
        (entry) =>
          entry.status === "human-approved" && entry.agent === "Proposal agent",
      ),
  );
  proposing.close();
  const editingOwner = owner("edit");
  await assert.rejects(
    editingOwner.call("e", "start_compute", {
      operationId: "no-compute",
      expectedDocumentId: session.document.id,
      target: request.reference,
    }),
    code("PERMISSION_DENIED"),
  );
  editingOwner.close();
  // Multi-chunk Unicode archives reconstruct exactly, including astral characters.
  for (let batch = 0; batch < 3; batch++)
    await call("edit_canvas", {
      batch: {
        expectedDocumentId: session.document.id,
        edits: Array.from({ length: 10 }, (_, index) => ({
          operation: "createNote",
          text: `Note ${batch}:${index} ` + "🛠 assumption ".repeat(300),
        })),
      },
    });
  const native = await call("export_workspace", {
    expectedDocumentId: session.document.id,
  });
  assert(native.chunkCount > 1);
  const texts = [];
  for (let index = 0; index < native.chunkCount; index++)
    texts.push(
      (await call("read_export", { snapshotId: native.snapshotId, index }))
        .text,
    );
  assert.equal(new Blob([texts.join("")]).size, native.byteLength);
  const large = await openHeadlessWorkspace(texts.join(""));
  try {
    assert.equal(
      large.worksheet().regions.length,
      (await call("inspect_workspace")).worksheet.regions.length,
    );
  } finally {
    large.dispose();
  }
  await assert.rejects(
    call("read_export", { snapshotId: exported.snapshotId, index: 0 }),
    code("SNAPSHOT_NOT_FOUND"),
  );
  // A controllable executor proves nonblocking jobs, result polling, cancellation and disconnect cleanup.
  const originalCompute = session.compute;
  let cancelled = 0;
  session.compute = () => {
    let complete;
    const completion = new Promise((resolve) => {
      complete = resolve;
    });
    return {
      id: crypto.randomUUID(),
      completion,
      cancel: () => {
        cancelled++;
        complete({ status: "discarded" });
      },
    };
  };
  const jobs = [];
  for (let index = 0; index < 4; index++)
    jobs.push(
      await call("start_compute", {
        expectedDocumentId: session.document.id,
        target: request.reference,
      }),
    );
  assert.equal(
    (await call("job_status", { jobId: jobs[0].jobId })).state,
    "running",
  );
  assert.equal(
    (await call("job_result", { jobId: jobs[0].jobId })).completion,
    undefined,
  );
  assert(
    (await call("inspect_model", { id: accepted.result.aliases.spring })).model,
  );
  await assert.rejects(
    call("start_compute", {
      expectedDocumentId: session.document.id,
      target: request.reference,
    }),
    code("JOB_LIMIT"),
  );
  editing = true;
  await call("cancel_compute", { jobId: jobs[0].jobId });
  editing = false;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    (await call("job_result", { jobId: jobs[0].jobId })).completion.status,
    "discarded",
  );
  const currentSessionId = mcp.state().sessionId;
  mcp.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    cancelled,
    4,
    "disconnect cancels only jobs owned by this bridge",
  );
  session.compute = originalCompute;
  mcp = owner();
  assert.equal(mcp.state().sessionId, currentSessionId);
  assert.equal(
    (await call("job_status", { jobId: jobs[1].jobId })).state,
    "completed",
  );
  assert((await call("agent_activity")).activity.length <= 30);
  mcp.close();
  await assert.rejects(call("inspect_workspace"), code("CONNECTION_CLOSED"));
} finally {
  mcp.close();
  session.dispose();
}

// Proposal results include indirect effects that have no definition diff.
const preview = makeSession();
const reviewer = createMcpCanvas(preview, edits, canvas, {
  scope: "proposal-only",
});
try {
  const schema = mcpTools.find((t) => t.name === "prepare_edit");
  assert.match(schema.description, /review\.effectIds.*impact/);
  assert.equal(schema.inputSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.inputSchema.properties).sort(), [
    "batch",
    "explanation",
  ]);
  const add = (text) => {
    const id = preview.create();
    assert.ok(preview.write(id, text).ok);
    return id;
  };
  const x = add("x = 2 m"),
    length = add("length = 3*x"),
    check = add("length <= 8 m");
  const plot = preview.addPlot(length, x);
  const initial = preview.document;
  const request = {
    explanation: "Inspect the longer span.",
    batch: {
      expectedDocumentId: initial.id,
      edits: [{ operation: "updateEquation", region: x, text: "x = 3 m" }],
    },
  };
  await assert.rejects(
    reviewer.call("fake-impact", "prepare_edit", { ...request, impact: [] }),
    code("INVALID_EDIT"),
  );
  assert.equal(reviewer.state().proposals.length, 0);
  const result = await reviewer.call("preview", "prepare_edit", request);
  assert.equal(result.status, "pending");
  assert.deepEqual(result.review.changedIds, [x]);
  assert.deepEqual(
    new Set(result.review.effectIds),
    new Set([length, check, plot]),
  );
  assert.equal(result.impact.length, 1);
  const [effect] = result.impact;
  assert.equal(effect.id, plot);
  assert.equal(effect.kind, "plot");
  assert.equal(effect.effect, true);
  assert.match(effect.before, /6 m/);
  assert.match(effect.after, /9 m/);
  assert(Object.isFrozen(effect));
  assert.equal(preview.document, initial);
  assert.equal(
    reviewer.previewProposal(result.id).regions.find((r) => r.id === x).text,
    "x = 3 m",
  );
  assert.equal(reviewer.previewProposal("missing"), undefined);
  reviewer.dismissProposal(result.id);
  assert.equal(reviewer.previewProposal(result.id), undefined);
  assert.equal(
    (await reviewer.call("status", "proposal_status", { id: result.id }))
      .status,
    "dismissed",
  );
  assert.equal(preview.document, initial);
} finally {
  reviewer.close();
  preview.dispose();
}

assert.equal(DEFAULT_MAX_MCP_OPERATIONS, 2048);

const boundedSession = makeSession();
const bounded = createMcpCanvas(boundedSession, edits, canvas, {
  scope: "full-control",
  maxOperations: 256,
});
try {
  for (let index = 0; index < 256; index++)
    await assert.rejects(
      bounded.call("x", "undo", {
        operationId: `invalid-${index}`,
        expectedSessionId: bounded.state().sessionId,
        expectedDocumentId: "stale",
      }),
      code("STALE_DOCUMENT"),
    );
  await assert.rejects(
    bounded.call("x", "undo", {
      operationId: "over-limit",
      expectedSessionId: bounded.state().sessionId,
      expectedDocumentId: boundedSession.document.id,
    }),
    code("OPERATION_LIMIT"),
  );
  assert.equal(
    (await bounded.call("x", "operation_status", { operationId: "invalid-0" }))
      .status,
    "failed",
    "old IDs are never silently evicted",
  );
} finally {
  bounded.close();
  boundedSession.dispose();
}

// Default journal capacity accepts > 256 operations without hitting OPERATION_LIMIT.
const expandedSession = makeSession();
const expanded = createMcpCanvas(expandedSession, edits, canvas, {
  scope: "full-control",
});
try {
  for (let index = 0; index < 264; index++)
    await assert.rejects(
      expanded.call("x", "undo", {
        operationId: `default-cap-${index}`,
        expectedSessionId: expanded.state().sessionId,
        expectedDocumentId: "stale",
      }),
      code("STALE_DOCUMENT"),
    );
  assert.equal(
    (
      await expanded.call("x", "operation_status", {
        operationId: "default-cap-263",
      })
    ).status,
    "failed",
  );
} finally {
  expanded.close();
  expandedSession.dispose();
}

// Unified Study (`run_study`) and Bidirectional Declarative System DSL (`export_dsl`, `apply_dsl`) parity.
{
  const runStudyTool = mcpTools.find((t) => t.name === "run_study");
  const exportDslTool = mcpTools.find((t) => t.name === "export_dsl");
  const applyDslTool = mcpTools.find((t) => t.name === "apply_dsl");
  assert(runStudyTool, "run_study tool is discoverable in mcpTools");
  assert(exportDslTool, "export_dsl tool is discoverable in mcpTools");
  assert(applyDslTool, "apply_dsl tool is discoverable in mcpTools");
  assert.equal(runStudyTool.annotations.readOnlyHint, true);
  assert.equal(runStudyTool.annotations.destructiveHint, false);
  assert.equal(exportDslTool.annotations.readOnlyHint, true);
  assert.equal(exportDslTool.annotations.destructiveHint, false);
  assert.equal(applyDslTool.annotations.readOnlyHint, false);
  assert.equal(applyDslTool.annotations.destructiveHint, true);
  assert.equal(applyDslTool.annotations.idempotentHint, true);
  assert(MCP_MUTATIONS.includes("apply_dsl"));
  assert(!MCP_MUTATIONS.includes("run_study"));
  assert(!MCP_MUTATIONS.includes("export_dsl"));

  const dslSession = makeSession();
  const makeClient = (scope) =>
    createMcpCanvas(dslSession, edits, canvas, { scope, agent: "DSL agent" });
  const ro = makeClient("read-only");
  const prop = makeClient("proposal-only");
  const ed = makeClient("edit");
  const fc = makeClient("full-control");
  const mut = (client, name, args) =>
    client.call(crypto.randomUUID(), name, {
      operationId: crypto.randomUUID(),
      expectedSessionId: client.state().sessionId,
      ...args,
    });
  try {
    const baseDsl = [
      'workspace "Heatsink Trade"',
      "input P = 50 W",
      "input R_th = 1.6 K/W",
      "input T_amb = 25 K",
      "eq T_j = T_amb + P * R_th",
      "eq mass = (1.2 kg * (1 K/W)) / R_th",
      "check T_j <= 85 K",
    ].join("\n");

    // Scope enforcement: read-only and proposal-only cannot call apply_dsl.
    const emptyDoc = dslSession.document;
    await assert.rejects(
      mut(ro, "apply_dsl", {
        expectedDocumentId: emptyDoc.id,
        source: baseDsl,
      }),
      code("PERMISSION_DENIED"),
    );
    await assert.rejects(
      mut(prop, "apply_dsl", {
        expectedDocumentId: emptyDoc.id,
        source: baseDsl,
      }),
      code("PERMISSION_DENIED"),
    );
    assert.equal(dslSession.document, emptyDoc);

    // Seed workspace via full-control apply_dsl.
    const seeded = await mut(fc, "apply_dsl", {
      expectedDocumentId: emptyDoc.id,
      source: baseDsl,
    });
    assert.notEqual(seeded.documentId, emptyDoc.id);
    assert(seeded.added.includes("R_th"));
    assert(seeded.symbols.R_th);
    assert(seeded.symbols.T_j);
    assert(seeded.symbols.mass);

    // export_dsl works in read-only scope (plain and with IDs/layout).
    const plainExport = await ro.call("exp-1", "export_dsl", {});
    assert.equal(plainExport.documentId, dslSession.document.id);
    assert.match(plainExport.dsl, /workspace "Heatsink Trade"/);
    assert.match(plainExport.dsl, /input R_th = 1\.6 K\/W/);
    assert.match(plainExport.dsl, /check T_j <= 85 K/);
    const detailedExport = await ro.call("exp-2", "export_dsl", {
      includeIds: true,
      includeLayout: true,
    });
    assert.match(detailedExport.dsl, /@id\(/);
    assert.match(detailedExport.dsl, /@at\(/);
    await assert.rejects(
      ro.call("exp-bad", "export_dsl", { includeIds: "yes" }),
      code("INVALID_ARGUMENTS"),
    );

    // run_study works in read-only scope: default gates, solve, pareto, yield, and @symbol addressing.
    const defaultGates = await ro.call("study-default", "run_study", {});
    assert.equal(defaultGates.documentId, dslSession.document.id);
    assert.deepEqual(defaultGates.study.operations, ["gates"]);
    assert.equal(defaultGates.study.gates.pass, false);
    assert.equal(defaultGates.study.gates.violatedCount, 1);

    const multiStudy = await ro.call("study-multi", "run_study", {
      request: {
        gates: true,
        solve: {
          inputs: ["@R_th"],
          objective: "@mass",
          objectiveMode: "min",
        },
        pareto: {
          inputs: [{ id: "@R_th", low: 0.4, high: 1.5 }],
          objectives: [
            { id: "@T_j", mode: "min" },
            { id: "@mass", mode: "min" },
          ],
          budget: 48,
          seed: 7,
        },
        yield: {
          distributions: [
            { input: "@R_th", sigmaPct: 5 },
            { input: "@P", sigmaPct: 5 },
          ],
          samples: 50,
          seed: 42,
        },
      },
    });
    assert.deepEqual(multiStudy.study.operations, [
      "gates",
      "solve",
      "pareto",
      "yield",
    ]);
    assert.equal(multiStudy.study.solve.status, "solved");
    assert.equal(multiStudy.study.solve.solved, true);
    assert.equal(
      multiStudy.study.solve.afterPassCount,
      multiStudy.study.solve.totalGates,
      "constrained solve passes all gates",
    );
    assert(
      multiStudy.study.pareto.frontierCount >= 2,
      "pareto discovers multi-objective frontier",
    );
    assert(multiStudy.study.pareto.knee, "pareto identifies knee point");
    assert.equal(multiStudy.study.pareto.extremes.length, 2);
    assert.equal(multiStudy.study.yield.samples, 50);
    assert(multiStudy.study.yield.gates.length >= 1);

    // Invalid study requests reject cleanly without mutating state.
    const beforeBadStudy = dslSession.document;
    await assert.rejects(
      ro.call("study-bad-key", "run_study", { request: { unknownOp: true } }),
      code("INVALID_ARGUMENTS"),
    );
    await assert.rejects(
      ro.call("study-bad-sym", "run_study", {
        request: { solve: { inputs: ["@does_not_exist"] } },
      }),
      code("INVALID_ARGUMENTS"),
    );
    await assert.rejects(
      ro.call("study-bad-type", "run_study", { request: "not-an-object" }),
      code("INVALID_ARGUMENTS"),
    );
    assert.equal(dslSession.document, beforeBadStudy);

    // apply_dsl allowed in edit scope, supports idempotent retry and atomic single-step undo.
    const patchOpId = "dsl-patch-rth";
    const patchArgs = {
      operationId: patchOpId,
      expectedSessionId: ed.state().sessionId,
      expectedDocumentId: dslSession.document.id,
      source: 'input R_th = 1.0 K/W\nnote "Verified thermal margin"',
    };
    const patched = await ed.call("dsl-edit-1", "apply_dsl", patchArgs);
    assert.notEqual(patched.documentId, beforeBadStudy.id);
    assert(patched.updated.includes("R_th"));
    assert.equal(patched.added.length, 1);
    assert.equal(patched.symbols.R_th, seeded.symbols.R_th);
    assert.deepEqual(
      await ed.call("dsl-edit-retry", "apply_dsl", patchArgs),
      patched,
      "exact apply_dsl retry returns accepted result without re-applying",
    );
    const passingGates = await ro.call("study-pass", "run_study", {});
    assert.equal(passingGates.study.gates.pass, true);

    // Single shared undo reverses the entire apply_dsl patch atomically.
    await mut(ed, "undo", { expectedDocumentId: dslSession.document.id });
    assert.equal(
      (await ro.call("exp-after-undo", "export_dsl", {})).dsl,
      plainExport.dsl,
      "one shared Undo reverses both the equation update and added note",
    );
    assert.equal(
      (await ro.call("study-after-undo", "run_study", {})).study.gates.pass,
      false,
    );

    // Malformed DSL rejects cleanly with ZERO state mutation.
    const beforeMalformed = dslSession.document;
    await assert.rejects(
      mut(ed, "apply_dsl", {
        expectedDocumentId: beforeMalformed.id,
        source: "input R_th = 0.8 K/W\nnot_a_valid_dsl_keyword ???",
      }),
      code("INVALID_EDIT"),
    );
    assert.equal(
      dslSession.document,
      beforeMalformed,
      "malformed DSL must not mutate canvas state",
    );

    // Stale expectedDocumentId and active human draft are enforced on apply_dsl.
    await assert.rejects(
      mut(ed, "apply_dsl", {
        expectedDocumentId: "stale-doc-id",
        source: "input R_th = 0.9 K/W",
      }),
      code("STALE_DOCUMENT"),
    );
    editing = true;
    await assert.rejects(
      mut(ed, "apply_dsl", {
        expectedDocumentId: dslSession.document.id,
        source: "input R_th = 0.9 K/W",
      }),
      code("HUMAN_DRAFT_ACTIVE"),
    );
    editing = false;
    assert.equal(dslSession.document, beforeMalformed);
  } finally {
    ro.close();
    prop.close();
    ed.close();
    fc.close();
    dslSession.dispose();
  }
}

const captureSession = makeSession();
let release;
const capturing = createMcpCanvas(captureSession, edits, {
  inspect: () => ({}),
  capture: () =>
    new Promise((resolve) => {
      release = resolve;
    }),
});
try {
  const pending = capturing.call("image", "look_at_canvas", {});
  await assert.rejects(
    capturing.call("other", "inspect_workspace", {}),
    code("BUSY"),
  );
  capturing.close();
  release({
    mimeType: "image/jpeg",
    data: "YWJj",
    width: 1,
    height: 1,
    documentId: captureSession.document.id,
  });
  await assert.rejects(pending, code("CANCELLED"));
} finally {
  capturing.close();
  captureSession.dispose();
}
console.log(
  "canvas MCP: focused inspection, scopes/human approval, bounded replay-safe recovery, jobs/cancellation, attribution and chunked native export passed",
);
