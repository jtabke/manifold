import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { json } from "@manifold/foundation";
import {
  createHeadlessWorkspace,
  createWorkspaceFromDsl,
  openHeadlessWorkspace,
  HeadlessError,
  solvePageAcausal,
  propagateUncertainty,
  solveReliableDesign,
  compileAndSolveConservationNetwork,
  analyzeBreakthroughRadar,
  synthesizeTopologies,
  fitDiscrepancySurrogate,
  runMultiFidelityOptimization,
  assimilateBenchTelemetry,
  detectModelDiscrepancy,
} from "manifold-canvas/headless";
import {
  AGENT_PROTOCOL_VERSION,
  agentCapabilities,
  ciCheckWorkspace,
  editWorkspace,
  exportWorkspaceDsl,
  inspectWorkspace,
  studyWorkspace,
} from "manifold-canvas/agent";

const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const owners = [];

const roundtrip = (value) => {
  json(value);
  assert.deepEqual(JSON.parse(JSON.stringify(value)), value);
};

const code = (expected) => (error) =>
  error instanceof HeadlessError && error.code === expected;

const SYSTEM_DSL = `
workspace "Thermal Propulsion Parity"

note "Baseline sizing and thermal envelope"

input p_loss = 60 W
input t_amb = 25 K
input m_guess = 10 kg

subsystem thermal "Thermal Path" {
  input r_th = 1.2 K/W
  eq t_j = t_amb + p_loss * r_th
  check t_j <= 115 K

  variant natural "Natural Convection" active {
    description "Passive finned sink"
    eq r_th = 1.2 K/W
  }
  variant forced "Forced Air" {
    description "Active fan cooling"
    eq r_th = 0.65 K/W
  }
}

eq m_total = 6 kg + 0.4 * m_guess
check m_total <= 15 kg

corner hot "Hot Ambient" {
  t_amb = 40 K
}

closure mass_loop "Mass Convergence" {
  guess m_guess -> target m_total tol 1e-6 max 30 damping 0.8
}
`;

const THERMAL_STAGE_TEMPLATE = {
  id: "tpl-thermal-stage",
  name: "Thermal Stage",
  description: "Single-stage thermal resistance block",
  inputs: [
    { symbol: "q_in", defaultText: "q_in = 50 W" },
    { symbol: "r_stage", defaultText: "r_stage = 0.5 K/W" },
  ],
  equations: [{ symbol: "dt_stage", text: "dt_stage = q_in * r_stage" }],
  outputs: ["dt_stage"],
  variants: [
    {
      id: "std",
      name: "Standard",
      equations: { dt_stage: "dt_stage = q_in * r_stage" },
    },
    {
      id: "enhanced",
      name: "Enhanced",
      equations: { dt_stage: "dt_stage = 0.7 * q_in * r_stage" },
    },
  ],
};

try {
  // ==========================================================================
  // 1. createWorkspaceFromDsl, study(), exportDsl(), resolveSymbol()
  // ==========================================================================
  assert.throws(() => createWorkspaceFromDsl(""), code("INVALID_INPUT"));
  assert.throws(
    () => createWorkspaceFromDsl("unknown_directive foo = 1"),
    code("INVALID_INPUT"),
  );

  const ws = createWorkspaceFromDsl(SYSTEM_DSL);
  owners.push(ws);

  const pLossId = ws.resolveSymbol("@p_loss");
  assert.ok(pLossId, "resolveSymbol resolves @p_loss");
  assert.equal(ws.resolveSymbol("p_loss"), pLossId);
  assert.equal(ws.resolveSymbol(pLossId), pLossId);
  const tjId = ws.resolveSymbol("@thermal.t_j");
  assert.ok(tjId, "resolveSymbol resolves @thermal.t_j");
  assert.equal(ws.resolveSymbol("@does_not_exist"), null);

  // Export DSL and verify round-trip + options
  const exported = exportWorkspaceDsl(ws);
  roundtrip(exported);
  assert.equal(exported.protocolVersion, AGENT_PROTOCOL_VERSION);
  assert.equal(exported.documentId, ws.read().id);
  assert(Object.isFrozen(exported));
  assert.equal(exported.dsl, ws.exportDsl());
  assert(exported.dsl.includes("subsystem thermal"));
  assert(exported.dsl.includes("guess m_guess -> target m_total"));

  const exportedWithMeta = exportWorkspaceDsl(ws, {
    includeIds: true,
    includeLayout: true,
  });
  roundtrip(exportedWithMeta);
  assert(exportedWithMeta.dsl.includes("@id("));
  assert(exportedWithMeta.dsl.includes("@at("));

  assert.throws(
    () => exportWorkspaceDsl(ws, { includeIds: "yes" }),
    code("INVALID_INPUT"),
  );
  assert.throws(
    () => exportWorkspaceDsl(ws, { unknownFlag: true }),
    code("INVALID_INPUT"),
  );

  const rebuiltFromExport = createWorkspaceFromDsl(exported.dsl);
  owners.push(rebuiltFromExport);
  assert.ok(rebuiltFromExport.resolveSymbol("@thermal.t_j"));

  // Unified study via HeadlessWorkspace & studyWorkspace across all core operations
  const defaultStudy = studyWorkspace(ws);
  roundtrip(defaultStudy);
  assert(Object.isFrozen(defaultStudy));
  assert.equal(defaultStudy.protocolVersion, AGENT_PROTOCOL_VERSION);
  assert.equal(defaultStudy.documentId, ws.read().id);
  assert.deepEqual(defaultStudy.operations, ["gates"]);
  assert(defaultStudy.gates.counts.worksheet >= 2);
  assert(defaultStudy.gates.gates.length >= 2);

  const fullStudy = studyWorkspace(ws, {
    gates: { allScenarios: true },
    levers: { target: "@thermal.t_j", limit: 4 },
    solve: { inputs: ["@p_loss", "@thermal.r_th"], allScenarios: true },
    closures: true,
    pareto: {
      inputs: [
        { id: "@p_loss", low: 30, high: 90 },
        { id: "@thermal.r_th", low: 0.5, high: 1.5 },
      ],
      objectives: [
        { id: "@thermal.t_j", mode: "min" },
        { id: "@p_loss", mode: "max" },
      ],
      budget: 24,
      seed: 7,
    },
    yield: {
      distributions: [
        { input: "@p_loss", sigmaPct: 5 },
        { input: "@thermal.r_th", low: 1.0, high: 1.3 },
      ],
      samples: 40,
      seed: 13,
    },
    variants: {
      model: "thermal",
      objective: "@thermal.t_j",
      objectiveMode: "min",
    },
  });
  roundtrip(fullStudy);
  assert.deepEqual(fullStudy.operations, [
    "gates",
    "levers",
    "solve",
    "closures",
    "pareto",
    "yield",
    "variants",
  ]);
  assert.equal(fullStudy.closures.converged, true);
  assert(
    Math.abs(fullStudy.closures.variables[0].value - 10) < 1e-4,
    `Expected mass closure fixed point 10 kg, got ${fullStudy.closures.variables[0].value}`,
  );
  assert.equal(fullStudy.pareto.evaluatedCount, 24);
  assert.equal(fullStudy.yield.samples, 40);
  assert.equal(fullStudy.variants.totalVariants, 2);
  assert.equal(fullStudy.variants.best.variantId, "forced");

  // Direct HeadlessWorkspace.study() agrees
  const directStudy = ws.study({ variants: true });
  assert.equal(directStudy.variants.totalVariants, 2);

  // Invalid study request & unknown symbol throw HeadlessError("INVALID_INPUT")
  assert.throws(
    () => studyWorkspace(ws, { bogusOp: true }),
    code("INVALID_INPUT"),
  );
  assert.throws(
    () => studyWorkspace(ws, { levers: { target: "@nonexistent" } }),
    code("INVALID_INPUT"),
  );
  assert.throws(
    () => studyWorkspace(ws, "not-an-object"),
    code("INVALID_INPUT"),
  );

  // ==========================================================================
  // 2. editWorkspace: all 8 new operations + @symbol addressing + rollback
  // ==========================================================================
  const caps = agentCapabilities();
  roundtrip(caps);
  assert(caps.commands.includes("study"));
  assert(caps.commands.includes("dsl"));
  assert(caps.commands.includes("ci-check"));
  assert(typeof caps.discovery.ciCheck === "string");
  const schemaOps = caps.editSchema.properties.edits.items.oneOf.map(
    (s) => s.properties.operation.const,
  );
  for (const op of [
    "createWorksheetModel",
    "setModelVariants",
    "switchModelVariant",
    "setSizingClosure",
    "removeSizingClosure",
    "instantiateScopedSubsystem",
    "syncScopedInstances",
    "applyDslPatch",
  ]) {
    assert(schemaOps.includes(op), `editSchema missing ${op}`);
  }
  assert(typeof caps.discovery.study === "string");
  for (const opName of [
    "acausal",
    "uncertainty",
    "rbdo",
    "radar",
    "topologies",
    "assimilate",
    "conservation",
  ]) {
    assert(
      caps.discovery.study.includes(opName),
      `capabilities.discovery.study missing "${opName}"`,
    );
  }
  assert.equal(typeof solvePageAcausal, "function");
  assert.equal(typeof propagateUncertainty, "function");
  assert.equal(typeof solveReliableDesign, "function");
  assert.equal(typeof compileAndSolveConservationNetwork, "function");
  assert.equal(typeof analyzeBreakthroughRadar, "function");
  assert.equal(typeof synthesizeTopologies, "function");
  assert.equal(typeof fitDiscrepancySurrogate, "function");
  assert.equal(typeof runMultiFidelityOptimization, "function");
  assert.equal(typeof assimilateBenchTelemetry, "function");
  assert.equal(typeof detectModelDiscrepancy, "function");
  assert(typeof caps.discovery.dsl === "string");
  assert(typeof caps.discovery.scopedInstances === "string");
  assert(typeof caps.discovery.symbolAddressing === "string");

  const editWs = createHeadlessWorkspace();
  owners.push(editWs);

  // Batch 1: create equations, group with createWorksheetModel using @symbol,
  // setModelVariants using @symbol, switchModelVariant, setSizingClosure using @symbol
  const b1 = editWorkspace(editWs, {
    expectedDocumentId: editWs.read().id,
    edits: [
      { operation: "createEquation", text: "p_in = 40 W", as: "pIn" },
      { operation: "createEquation", text: "r_sink = 1.5 K/W", as: "rSink" },
      { operation: "createEquation", text: "dt = p_in * r_sink", as: "dt" },
      {
        operation: "createWorksheetModel",
        name: "Cooling Block",
        members: ["@p_in", "@r_sink", "$dt"],
        inputs: ["@p_in", "@r_sink"],
        outputs: ["@dt"],
        folded: true,
        at: { x: 420, y: 120 },
        as: "cooler",
      },
      {
        operation: "setModelVariants",
        model: "$cooler",
        variants: [
          {
            id: "passive",
            name: "Passive",
            equations: { "@r_sink": "r_sink = 1.5 K/W" },
          },
          {
            id: "liquid",
            name: "Liquid",
            description: "Cold plate",
            equations: { "@r_sink": "r_sink = 0.4 K/W" },
          },
        ],
        activeVariant: "passive",
      },
      {
        operation: "switchModelVariant",
        model: "$cooler",
        variant: "liquid",
      },
      { operation: "createEquation", text: "w_guess = 5 kg" },
      { operation: "createEquation", text: "w_calc = 4 kg + 0.2 * w_guess" },
      {
        operation: "setSizingClosure",
        name: "Weight Loop",
        inputId: "@w_guess",
        targetId: "@w_calc",
        tolerance: 1e-5,
        maxIterations: 25,
        damping: 0.75,
        enabled: true,
        as: "weightLoop",
      },
    ],
  });
  roundtrip(b1);
  assert.ok(b1.aliases.cooler);
  assert.ok(b1.aliases.weightLoop);

  // Verify variant switch took effect: dt = 40 W * 0.4 K/W = 16 K
  const dtRegion = editWs
    .worksheet()
    .regions.find((r) => r.id === b1.aliases.dt);
  assert.equal(dtRegion.quantity.value, 16);

  // Verify closure loop runs via study()
  const closureStudy = editWs.study({ closures: true });
  assert.equal(closureStudy.closures.converged, true);
  assert(Math.abs(closureStudy.closures.variables[0].value - 5) < 1e-4);

  // Batch 2: removeSizingClosure + instantiateScopedSubsystem (two instances!)
  const b2 = editWorkspace(editWs, {
    expectedDocumentId: editWs.read().id,
    edits: [
      { operation: "removeSizingClosure", id: b1.aliases.weightLoop },
      {
        operation: "instantiateScopedSubsystem",
        template: THERMAL_STAGE_TEMPLATE,
        prefix: "st1",
        name: "Stage 1",
        bindings: { q_in: "@p_in" },
        at: { x: 100, y: 400 },
        folded: true,
        as: "stage1",
      },
      {
        operation: "instantiateScopedSubsystem",
        template: THERMAL_STAGE_TEMPLATE,
        prefix: "st2",
        name: "Stage 2",
        at: { x: 520, y: 400 },
        as: "stage2",
      },
      // Update stage 2's r_stage using $stage2.inputs.r_stage alias!
      {
        operation: "updateEquation",
        region: "$stage2.inputs.r_stage",
        text: "st2_r_stage = 0.8 K/W",
      },
    ],
  });
  roundtrip(b2);
  assert.ok(b2.aliases.stage1);
  assert.ok(b2.aliases["stage1.inputs.q_in"]);
  assert.ok(b2.aliases["stage1.outputs.dt_stage"]);
  assert.ok(b2.aliases.stage2);
  assert.ok(b2.aliases["stage2.inputs.r_stage"]);
  assert.ok(b2.aliases["stage2.outputs.dt_stage"]);

  // Verify scopedInstances() discovery & filtering
  const allInstances = editWs.scopedInstances();
  assert.equal(allInstances.length, 2);
  assert.equal(editWs.scopedInstances("tpl-thermal-stage").length, 2);
  assert.equal(editWs.scopedInstances("nonexistent-tpl").length, 0);
  const checkedSync = editWs.scopedInstances(THERMAL_STAGE_TEMPLATE);
  assert(checkedSync.every((inst) => inst.inSync === true && !inst.drifted));

  // Verify stage 1 is bound to p_in (40 W * 0.5 K/W = 20 K) and stage 2 has override (50 W * 0.8 K/W = 40 K)
  assert.equal(
    editWs
      .worksheet()
      .regions.find((r) => r.id === b2.aliases["stage1.outputs.dt_stage"])
      .quantity.value,
    20,
  );
  assert.equal(
    editWs
      .worksheet()
      .regions.find((r) => r.id === b2.aliases["stage2.outputs.dt_stage"])
      .quantity.value,
    40,
  );

  // Batch 3: syncScopedInstances with updated template physics (preserves input override & external binding!)
  const UPDATED_TEMPLATE = {
    ...THERMAL_STAGE_TEMPLATE,
    equations: [{ symbol: "dt_stage", text: "dt_stage = 2 * q_in * r_stage" }],
    variants: [
      {
        id: "std",
        name: "Standard",
        equations: { dt_stage: "dt_stage = 2 * q_in * r_stage" },
      },
      {
        id: "enhanced",
        name: "Enhanced",
        equations: { dt_stage: "dt_stage = 1.4 * q_in * r_stage" },
      },
    ],
  };
  assert(
    editWs.scopedInstances(UPDATED_TEMPLATE).every((inst) => inst.drifted),
    "Instances should report drifted before sync",
  );
  editWorkspace(editWs, {
    expectedDocumentId: editWs.read().id,
    edits: [
      {
        operation: "syncScopedInstances",
        template: UPDATED_TEMPLATE,
        preserveInputOverrides: true,
      },
    ],
  });
  assert(
    editWs.scopedInstances(UPDATED_TEMPLATE).every((inst) => inst.inSync),
    "Instances should be inSync after syncScopedInstances",
  );
  // Stage 1: 2 * 40 W * 0.5 K/W = 40 K; Stage 2: 2 * 50 W * 0.8 K/W = 80 K
  assert.equal(
    editWs
      .worksheet()
      .regions.find((r) => r.id === b2.aliases["stage1.outputs.dt_stage"])
      .quantity.value,
    40,
  );
  assert.equal(
    editWs
      .worksheet()
      .regions.find((r) => r.id === b2.aliases["stage2.outputs.dt_stage"])
      .quantity.value,
    80,
  );

  // Batch 4: applyDslPatch + follow-up @symbol & @subsystem.symbol edit in same atomic batch!
  editWorkspace(editWs, {
    expectedDocumentId: editWs.read().id,
    edits: [
      {
        operation: "applyDslPatch",
        source: `
input margin_k = 12 K
eq t_budget = dt + margin_k
`,
      },
      {
        operation: "updateEquation",
        region: "@margin_k",
        text: "margin_k = 15 K",
      },
      {
        operation: "updateEquation",
        region: "@st2.r_stage",
        text: "st2_r_stage = 0.6 K/W",
      },
    ],
  });
  const budgetId = editWs.resolveSymbol("@t_budget");
  assert.ok(budgetId);
  // dt = 16 K, margin_k = 15 K => t_budget = 31 K
  assert.equal(
    editWs.worksheet().regions.find((r) => r.id === budgetId).quantity.value,
    31,
  );
  // st2_dt_stage = 2 * 50 W * 0.6 K/W = 60 K
  assert.equal(
    editWs
      .worksheet()
      .regions.find((r) => r.id === b2.aliases["stage2.outputs.dt_stage"])
      .quantity.value,
    60,
  );

  // Single Undo reverts entire Batch 4 atomically
  editWs.undo(editWs.read().id);
  assert.equal(editWs.resolveSymbol("@t_budget"), null);
  editWs.redo(editWs.read().id);
  assert.ok(editWs.resolveSymbol("@t_budget"));

  // Ambiguous @symbol (both st1 and st2 have local symbol `dt_stage`) -> null from resolveSymbol,
  // INVALID_INPUT from editWorkspace with exact byte rollback!
  assert.equal(editWs.resolveSymbol("@dt_stage"), null);

  for (const invalidEdits of [
    // Unknown @symbol
    [
      { operation: "createNote", text: "Must roll back" },
      { operation: "updateEquation", region: "@unknown_sym", text: "a = 1" },
    ],
    // Ambiguous @symbol (`dt_stage` exists in both st1 and st2)
    [
      { operation: "createNote", text: "Must roll back" },
      {
        operation: "updateEquation",
        region: "@dt_stage",
        text: "dt_stage = 1 K",
      },
    ],
    // Invalid createWorksheetModel (empty members)
    [
      {
        operation: "createWorksheetModel",
        name: "Empty",
        members: [],
        inputs: [],
        outputs: [],
      },
    ],
    // Invalid setModelVariants (unknown key)
    [
      {
        operation: "setModelVariants",
        model: b1.aliases.cooler,
        variants: [
          {
            id: "v1",
            name: "V1",
            equations: { "@r_sink": "r_sink = 1 K/W" },
            extra: true,
          },
        ],
      },
    ],
    // Invalid setSizingClosure (tolerance out of range)
    [
      {
        operation: "setSizingClosure",
        inputId: "@w_guess",
        targetId: "@w_calc",
        tolerance: 2,
      },
    ],
    // Invalid setSizingClosure (maxIterations out of range)
    [
      {
        operation: "setSizingClosure",
        inputId: "@w_guess",
        targetId: "@w_calc",
        maxIterations: 0,
      },
    ],
    // Invalid removeSizingClosure (nonexistent)
    [{ operation: "removeSizingClosure", id: "closure-missing" }],
    // Invalid instantiateScopedSubsystem (bad template)
    [
      {
        operation: "instantiateScopedSubsystem",
        template: { id: "bad" },
        prefix: "bad",
      },
    ],
    // Invalid applyDslPatch (broken DSL syntax)
    [{ operation: "applyDslPatch", source: "bad_kw x = 1" }],
    // Invalid applyDslPatch (non-string source)
    [{ operation: "applyDslPatch", source: { rows: [] } }],
  ]) {
    const beforeRoot = editWs.read();
    const beforeBytes = editWs.export();
    assert.throws(
      () =>
        editWorkspace(editWs, {
          expectedDocumentId: beforeRoot.id,
          edits: invalidEdits,
        }),
      (err) => err instanceof HeadlessError,
      `Expected HeadlessError for ${JSON.stringify(invalidEdits)}`,
    );
    assert.equal(editWs.read(), beforeRoot);
    assert.equal(
      editWs.export(),
      beforeBytes,
      "Failed batch must roll back to exact native bytes",
    );
  }

  // Verify exact INVALID_INPUT code for unknown & ambiguous @symbol
  assert.throws(
    () =>
      editWorkspace(editWs, {
        expectedDocumentId: editWs.read().id,
        edits: [
          {
            operation: "updateEquation",
            region: "@does_not_exist",
            text: "x = 1",
          },
        ],
      }),
    code("INVALID_INPUT"),
  );
  assert.throws(
    () =>
      editWorkspace(editWs, {
        expectedDocumentId: editWs.read().id,
        edits: [
          {
            operation: "updateEquation",
            region: "@dt_stage",
            text: "dt_stage = 1 K",
          },
        ],
      }),
    code("INVALID_INPUT"),
  );

  // ==========================================================================
  // 3. CLI subprocess verification: capabilities, dsl, study, edit
  // ==========================================================================
  const dir = await mkdtemp(join(tmpdir(), "manifold-parity-"));
  const file = (name) => join(dir, name);
  const runCli = (args, expectedStatus = 0) => {
    const res = spawnSync(process.execPath, [cli, ...args], {
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(res.error, undefined);
    assert.equal(
      res.status,
      expectedStatus,
      `${args.join(" ")}\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`,
    );
    if (expectedStatus === 0) {
      assert.equal(res.stderr, "");
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.protocolVersion, 1);
      return parsed;
    }
    assert.equal(res.stdout, "");
    const parsed = JSON.parse(res.stderr);
    assert.equal(parsed.protocolVersion, 1);
    assert.ok(parsed.error.code);
    return parsed;
  };

  try {
    // CLI --help mentions study and dsl
    const help = spawnSync(process.execPath, [cli, "--help"], {
      encoding: "utf8",
    });
    assert.equal(help.status, 0);
    assert(help.stdout.includes("study FILE [--request FILE]"));
    assert(help.stdout.includes("dsl --from-dsl FILE --output FILE"));
    assert(help.stdout.includes("dsl FILE --patch FILE --output FILE"));
    assert(help.stdout.includes("ci-check FILE"));

    // CLI capabilities
    const cliCaps = runCli(["capabilities"]);
    assert(cliCaps.commands.includes("study"));
    assert(cliCaps.commands.includes("dsl"));
    assert(cliCaps.commands.includes("ci-check"));
    const cliOps = cliCaps.editSchema.properties.edits.items.oneOf.map(
      (item) => item.properties.operation.const,
    );
    assert(cliOps.includes("applyDslPatch"));
    assert(cliOps.includes("instantiateScopedSubsystem"));

    // CLI dsl --from-dsl FILE --output FILE
    await writeFile(file("system.dsl"), SYSTEM_DSL);
    const created = runCli([
      "dsl",
      "--from-dsl",
      file("system.dsl"),
      "--output",
      file("system.manifold"),
    ]);
    assert.ok(created.documentId);
    assert.equal(created.output, file("system.manifold"));

    // Refuses to overwrite existing output file (exit 5)
    assert.equal(
      runCli(
        [
          "dsl",
          "--from-dsl",
          file("system.dsl"),
          "--output",
          file("system.manifold"),
        ],
        5,
      ).error.code,
      "OUTPUT_EXISTS",
    );

    // Rejects invalid DSL on --from-dsl (exit 2) without writing output
    await writeFile(file("bad.dsl"), "not_valid_kw x = 5");
    runCli(
      [
        "dsl",
        "--from-dsl",
        file("bad.dsl"),
        "--output",
        file("should-not-exist.manifold"),
      ],
      2,
    );
    assert(!(await readdir(dir)).includes("should-not-exist.manifold"));

    // CLI dsl FILE --export [--include-ids] [--include-layout]
    const dslExport = runCli(["dsl", file("system.manifold"), "--export"]);
    assert.equal(dslExport.documentId, created.documentId);
    assert(dslExport.dsl.includes("subsystem thermal"));
    const dslExportMeta = runCli([
      "dsl",
      file("system.manifold"),
      "--export",
      "--include-ids",
      "--include-layout",
    ]);
    assert(dslExportMeta.dsl.includes("@id("));
    assert(dslExportMeta.dsl.includes("@at("));

    // CLI study FILE (default { gates: true })
    const defaultCliStudy = runCli(["study", file("system.manifold")]);
    assert.equal(defaultCliStudy.documentId, created.documentId);
    assert.deepEqual(defaultCliStudy.operations, ["gates"]);
    assert(defaultCliStudy.gates.counts.worksheet >= 2);
    assert(defaultCliStudy.gates.gates.length >= 2);

    // CLI study FILE --request FILE
    await writeFile(
      file("study-req.json"),
      JSON.stringify({
        gates: true,
        closures: true,
        variants: {
          model: "thermal",
          objective: "@thermal.t_j",
          objectiveMode: "min",
        },
        levers: { target: "@thermal.t_j" },
      }),
    );
    const reqCliStudy = runCli([
      "study",
      file("system.manifold"),
      "--request",
      file("study-req.json"),
    ]);
    assert.deepEqual(reqCliStudy.operations, [
      "gates",
      "levers",
      "closures",
      "variants",
    ]);
    assert.equal(reqCliStudy.closures.converged, true);
    assert.equal(reqCliStudy.variants.best.variantId, "forced");

    // CLI study exits 2 on invalid request / unknown symbol
    await writeFile(
      file("bad-study.json"),
      JSON.stringify({ levers: { target: "@unknown_symbol" } }),
    );
    runCli(
      ["study", file("system.manifold"), "--request", file("bad-study.json")],
      2,
    );

    // CLI study with Wave-1 engines (acausal, uncertainty, radar) on a .manifold workspace
    await writeFile(
      file("wave1-study-req.json"),
      JSON.stringify({
        uncertainty: {
          inputs: [
            { id: "@p_loss", sigmaPct: 5, distribution: "normal" },
            { id: "@thermal.r_th", sigmaPct: 4, distribution: "normal" },
          ],
          outputIds: ["@thermal.t_j"],
          allScenarios: false,
        },
        radar: {
          objective: "@thermal.t_j",
          objectiveMode: "min",
          designInputs: ["@thermal.r_th"],
          technologyParameters: ["@p_loss"],
          allScenarios: true,
        },
        acausal: {
          pinned: { "@thermal.t_j": { value: 91, unit: "K" } },
          unpin: ["@thermal.r_th"],
          computeSensitivities: true,
        },
      }),
    );
    const wave1Cli = runCli([
      "study",
      file("system.manifold"),
      "--request",
      file("wave1-study-req.json"),
    ]);
    assert.deepEqual(wave1Cli.operations, ["acausal", "uncertainty", "radar"]);
    // Uncertainty propagation check: nominal t_j = 25 + 60 * 1.2 = 97 K
    assert.equal(wave1Cli.uncertainty.outputs.length, 1);
    assert(Math.abs(wave1Cli.uncertainty.outputs[0].nominal - 97) < 1e-6);
    assert(wave1Cli.uncertainty.outputs[0].sigma > 0);
    // Breakthrough radar check
    assert.equal(wave1Cli.radar.feasible, true);
    assert(wave1Cli.radar.technologyLevers.length === 1);
    // Acausal inversion check: t_j = 25 + 60 * r_th = 91 => r_th = 66 / 60 = 1.1 K/W
    assert.equal(wave1Cli.acausal.converged, true);
    assert.equal(wave1Cli.acausal.status, "solved");
    assert(
      Math.abs(wave1Cli.acausal.values.r_th.value - 1.1) < 1e-6,
      `Expected CLI acausal r_th = 1.1 K/W, got ${wave1Cli.acausal.values.r_th.value}`,
    );
    assert(Math.abs(wave1Cli.acausal.sensitivities.r_th.t_j - 1 / 60) < 1e-5);

    // CLI dsl FILE --patch FILE --output FILE
    const beforeSystemBytes = await readFile(file("system.manifold"), "utf8");
    await writeFile(
      file("patch.dsl"),
      `
input p_loss = 45 W
input extra_margin = 5 K
`,
    );
    const patched = runCli([
      "dsl",
      file("system.manifold"),
      "--patch",
      file("patch.dsl"),
      "--output",
      file("patched.manifold"),
    ]);
    assert.equal(patched.output, file("patched.manifold"));
    assert(patched.patch.updated.length >= 1);
    assert(patched.patch.added.length >= 1);
    assert.equal(
      await readFile(file("system.manifold"), "utf8"),
      beforeSystemBytes,
      "dsl --patch never modifies the baseline file in place",
    );

    // Verify patched workspace opened cleanly with new values
    const patchedWs = await openHeadlessWorkspace(
      await readFile(file("patched.manifold"), "utf8"),
    );
    owners.push(patchedWs);
    const patchedLossId = patchedWs.resolveSymbol("@p_loss");
    assert.equal(
      patchedWs.worksheet().regions.find((r) => r.id === patchedLossId).quantity
        .value,
      45,
    );
    assert.ok(patchedWs.resolveSymbol("@extra_margin"));

    // CLI edit using @symbol semantic addressing
    await writeFile(
      file("sym-edit.json"),
      JSON.stringify({
        expectedDocumentId: patched.documentId,
        edits: [
          {
            operation: "updateEquation",
            region: "@p_loss",
            text: "p_loss = 35 W",
          },
        ],
      }),
    );
    runCli([
      "edit",
      file("patched.manifold"),
      "--changes",
      file("sym-edit.json"),
      "--output",
      file("edited.manifold"),
    ]);
    const editedWs = await openHeadlessWorkspace(
      await readFile(file("edited.manifold"), "utf8"),
    );
    owners.push(editedWs);
    assert.equal(
      editedWs
        .worksheet()
        .regions.find((r) => r.id === editedWs.resolveSymbol("@p_loss"))
        .quantity.value,
      35,
    );

    // CLI dsl invalid flag combinations exit 2
    for (const badArgs of [
      ["dsl", file("system.manifold")],
      [
        "dsl",
        file("system.manifold"),
        "--export",
        "--output",
        file("nope.manifold"),
      ],
      [
        "dsl",
        "--from-dsl",
        file("system.dsl"),
        "--export",
        "--output",
        file("nope.manifold"),
      ],
      [
        "dsl",
        "--from-dsl",
        file("system.dsl"),
        "--include-ids",
        "--output",
        file("nope.manifold"),
      ],
      ["dsl", "--from-dsl", file("system.dsl")],
      ["dsl", file("system.manifold"), "--patch", file("patch.dsl")],
      [
        "dsl",
        file("system.manifold"),
        "--from-dsl",
        file("system.dsl"),
        "--output",
        file("nope.manifold"),
      ],
    ]) {
      runCli(badArgs, 2);
    }

    // ========================================================================
    // 4. Headless CI PR Verification Gate (ciCheckWorkspace & CLI ci-check)
    // ========================================================================
    const directPass = ciCheckWorkspace(ws);
    roundtrip(directPass);
    assert(Object.isFrozen(directPass));
    assert.equal(directPass.protocolVersion, AGENT_PROTOCOL_VERSION);
    assert.equal(directPass.documentId, ws.read().id);
    assert.equal(directPass.pass, true);
    assert.equal(directPass.summary.status, "PASS");
    assert.equal(directPass.validation.clean, true);
    assert.equal(directPass.gates.pass, true);
    assert.equal(directPass.yield, null);
    assert(directPass.markdown.includes("Manifold CI Gate: **PASS**"));
    assert(
      directPass.markdown.includes(
        "| Gate | Domain | Corner | Value | Limit | Margin | Status |",
      ),
    );

    // Direct ciCheckWorkspace with tight Monte Carlo yield threshold fails cleanly
    const directYieldFail = ciCheckWorkspace(ws, {
      minYieldPct: 99,
      yieldSigmaPct: 15,
      yieldSamples: 200,
      yieldSeed: 42,
    });
    roundtrip(directYieldFail);
    assert.equal(directYieldFail.pass, false);
    assert.equal(directYieldFail.summary.status, "FAIL");
    assert.equal(directYieldFail.summary.yieldPass, false);
    assert.ok(directYieldFail.yield);
    assert.equal(directYieldFail.yield.samples, 200);
    assert(directYieldFail.yield.yieldPct < 99);
    assert(directYieldFail.markdown.includes("Monte Carlo Yield"));
    assert(directYieldFail.markdown.includes("**FAIL**"));

    // Direct ciCheckWorkspace with tight sigma passes yield threshold
    const directYieldPass = ciCheckWorkspace(ws, {
      minYieldPct: 95,
      yieldSigmaPct: 0.2,
      yieldSamples: 50,
      yieldSeed: 7,
    });
    roundtrip(directYieldPass);
    assert.equal(directYieldPass.pass, true);
    assert.equal(directYieldPass.summary.yieldPass, true);

    // Invalid options throw INVALID_INPUT
    assert.throws(
      () => ciCheckWorkspace(ws, { minYieldPct: 101 }),
      code("INVALID_INPUT"),
    );
    assert.throws(
      () => ciCheckWorkspace(ws, { yieldSigmaPct: 0 }),
      code("INVALID_INPUT"),
    );
    assert.throws(
      () => ciCheckWorkspace(ws, { yieldSamples: 5 }),
      code("INVALID_INPUT"),
    );
    assert.throws(
      () => ciCheckWorkspace(ws, { unknownOpt: true }),
      code("INVALID_INPUT"),
    );

    // Prepare passing and failing .msys files for CLI ci-check
    await writeFile(file("passing.msys"), SYSTEM_DSL);
    const FAILING_DSL = SYSTEM_DSL.replace(
      "input p_loss = 60 W",
      "input p_loss = 90 W",
    );
    await writeFile(file("failing.msys"), FAILING_DSL);
    runCli([
      "dsl",
      "--from-dsl",
      file("failing.msys"),
      "--output",
      file("failing.manifold"),
    ]);

    const runCiRaw = (args, expectedStatus) => {
      const res = spawnSync(process.execPath, [cli, ...args], {
        encoding: "utf8",
        timeout: 30000,
      });
      assert.equal(res.error, undefined);
      assert.equal(
        res.status,
        expectedStatus,
        `${args.join(" ")}\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`,
      );
      return res;
    };

    // CLI ci-check passing .manifold (exit 0)
    const ciPassManifold = runCli(["ci-check", file("system.manifold")]);
    assert.equal(ciPassManifold.pass, true);
    assert.equal(ciPassManifold.summary.status, "PASS");
    assert(ciPassManifold.gates.gates.length >= 2);
    assert(ciPassManifold.markdown.includes("**PASS**"));

    // CLI ci-check passing .msys (exit 0)
    const ciPassMsys = runCli(["ci-check", file("passing.msys")]);
    assert.equal(ciPassMsys.pass, true);
    assert.equal(ciPassMsys.summary.status, "PASS");

    // CLI ci-check failing constraint on .msys and .manifold (exit 3)
    for (const targetFile of [file("failing.msys"), file("failing.manifold")]) {
      const res = runCiRaw(["ci-check", targetFile], 3);
      assert.equal(res.stderr, "");
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.protocolVersion, 1);
      assert.equal(parsed.pass, false);
      assert.equal(parsed.summary.status, "FAIL");
      assert(parsed.summary.failedGates >= 1);
      assert(parsed.markdown.includes("**FAIL**"));
    }

    // CLI ci-check failing --min-yield 99 (exit 3)
    const yieldFailRes = runCiRaw(
      [
        "ci-check",
        file("passing.msys"),
        "--min-yield",
        "99",
        "--yield-sigma",
        "15",
        "--yield-samples",
        "200",
      ],
      3,
    );
    assert.equal(yieldFailRes.stderr, "");
    const yieldFailJson = JSON.parse(yieldFailRes.stdout);
    assert.equal(yieldFailJson.protocolVersion, 1);
    assert.equal(yieldFailJson.pass, false);
    assert.equal(yieldFailJson.summary.yieldPass, false);
    assert(yieldFailJson.yield.yieldPct < 99);
    assert(yieldFailJson.markdown.includes("Monte Carlo Yield"));

    // CLI ci-check --format markdown (exit 0 on pass, exit 3 on fail)
    const mdPassRes = runCiRaw(
      ["ci-check", file("passing.msys"), "--format", "markdown"],
      0,
    );
    assert.equal(mdPassRes.stderr, "");
    assert(mdPassRes.stdout.startsWith("## Manifold CI Gate: **PASS**"));
    assert(
      mdPassRes.stdout.includes(
        "| Gate | Domain | Corner | Value | Limit | Margin | Status |",
      ),
    );

    const mdFailRes = runCiRaw(
      ["ci-check", file("failing.msys"), "--format", "markdown"],
      3,
    );
    assert.equal(mdFailRes.stderr, "");
    assert(mdFailRes.stdout.startsWith("## Manifold CI Gate: **FAIL**"));

    // CLI ci-check --report FILE writes Markdown atomically & refuses to overwrite (exit 5)
    const reportPath = file("pr-gate-report.md");
    const reported = runCli([
      "ci-check",
      file("passing.msys"),
      "--report",
      reportPath,
    ]);
    assert.equal(reported.pass, true);
    assert.equal(reported.report, reportPath);
    const writtenReport = await readFile(reportPath, "utf8");
    assert(writtenReport.includes("## Manifold CI Gate: **PASS**"));
    assert(
      writtenReport.includes(
        "| Gate | Domain | Corner | Value | Limit | Margin | Status |",
      ),
    );

    // Refuses to overwrite existing report file (exit 5)
    assert.equal(
      runCli(["ci-check", file("passing.msys"), "--report", reportPath], 5)
        .error.code,
      "OUTPUT_EXISTS",
    );

    // Failing ci-check still writes --report FILE with exit 3
    const failReportPath = file("fail-gate-report.md");
    const failReportedRes = runCiRaw(
      ["ci-check", file("failing.msys"), "--report", failReportPath],
      3,
    );
    const failReportedJson = JSON.parse(failReportedRes.stdout);
    assert.equal(failReportedJson.report, failReportPath);
    const failReportText = await readFile(failReportPath, "utf8");
    assert(failReportText.includes("## Manifold CI Gate: **FAIL**"));

    // CLI ci-check invalid options exit 2
    for (const badCiArgs of [
      ["ci-check", file("passing.msys"), "--format", "xml"],
      ["ci-check", file("passing.msys"), "--format", "markdown", "--json"],
      ["ci-check", file("passing.msys"), "--min-yield", "105"],
      ["ci-check", file("passing.msys"), "--yield-sigma", "0"],
      ["ci-check", file("passing.msys"), "--yield-samples", "5"],
    ]) {
      runCli(badCiArgs, 2);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  // Disposed workspace rejects all new methods cleanly
  ws.dispose();
  assert.throws(() => ws.study(), code("WORKSPACE_CLOSED"));
  assert.throws(() => ws.exportDsl(), code("WORKSPACE_CLOSED"));
  assert.throws(() => ws.resolveSymbol("@p_loss"), code("WORKSPACE_CLOSED"));
  assert.throws(() => ws.scopedInstances(), code("WORKSPACE_CLOSED"));

  console.log(
    "Headless & Agent parity: DSL roundtrip, unified study, 8 new edit operations, @symbol addressing, scoped instances, rollback, and CLI study/dsl commands passed.",
  );
} finally {
  for (const owner of owners) owner.dispose();
}
