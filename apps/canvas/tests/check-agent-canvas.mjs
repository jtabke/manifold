/** File agents share the live canvas's operations, queries, DSL missions and
 * approved external execution. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
  ciCheckWorkspace,
  editWorkspace,
  exportWorkspaceDsl,
  inspectWorkspace,
} from "manifold-canvas/agent";
import {
  canvasAgentCapabilities,
  editCanvasWorkspace,
  inspectCanvasWorkspace,
} from "manifold-canvas/agent-canvas";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { definitions } from "../src/regions/assistantCanvasSchemas.ts";
import { buildPageFromDsl } from "../src/regions/systemDsl.ts";

const example = (name) =>
  fileURLToPath(
    new URL(`../../../docs/examples/${name}.manifold`, import.meta.url),
  );
const using = async (workspace, run) => {
  const ws = await workspace;
  try {
    return await run(ws);
  } finally {
    ws.dispose();
  }
};
const edit = (ws, ...edits) =>
  editCanvasWorkspace(ws, { expectedDocumentId: ws.read().id, edits });
const canvas = (ws, request) => inspectCanvasWorkspace(ws, request).canvas;
const regions = (ws) => inspectWorkspace(ws).worksheet.regions;
const rejects = (run, code, message) =>
  assert.throws(run, (e) => {
    assert.equal(e.code, code, e.message);
    if (message) assert.match(e.message, message);
    return true;
  });
const ohm = `
workspace "Ohm"
input supply = 12 V @role(decision) @bounds(5, 20)
input load = 8 ohm
eq power = supply^2 / load
check power <= 24 W
`;

// 1. Every live operation is available on files or names its alternative.
{
  const file = new Set(
    agentCapabilities().editSchema.properties.edits.items.oneOf.map(
      (o) => o.properties.operation.const,
    ),
  );
  const { operations, liveOnly } = canvasAgentCapabilities({
    topic: "canvas",
  }).details;
  for (const name of Object.keys(definitions))
    assert(
      file.has(name) ||
        operations.includes(name) ||
        Object.hasOwn(liveOnly, name),
      `${name} has no file interface`,
    );
  for (const name of operations) {
    const { schema } = canvasAgentCapabilities({ operation: name });
    assert.equal(schema.properties.operation.const, name);
    assert.equal(schema.additionalProperties, false);
  }
  const compact = canvasAgentCapabilities({ compact: true });
  assert(compact.canvasOperations.includes("placeObjects"));
  assert(compact.topics.some((t) => t.name === "canvas"));
  const [guide] = canvasAgentCapabilities({ topic: "canvas" }).details.guidance;
  assert(canvasAgentCapabilities({ topic: `canvas.${guide}` }).details);
  rejects(
    () => canvasAgentCapabilities({ topic: "canvas.nope" }),
    "INVALID_INPUT",
  );
  rejects(
    () => canvasAgentCapabilities({ operation: "nope" }),
    "INVALID_INPUT",
  );
}

// 2. Worksheet and canvas operations share one atomic batch, aliases and symbols.
await using(createWorkspaceFromDsl(ohm), (ws) => {
  const { aliases } = edit(
    ws,
    {
      operation: "createEquation",
      as: "current",
      text: "current = supply / load",
    },
    {
      operation: "placeObjects",
      placements: [
        { id: "$current", at: { x: 700, y: 90 } },
        { id: "@supply", at: { x: 10, y: 20 } },
      ],
    },
    { operation: "setResultDisplayUnit", region: "@current", unit: "mA" },
    {
      operation: "saveScenario",
      name: "Low line",
      inputs: [{ region: "@supply", text: "supply = 9 V" }],
    },
    {
      operation: "createPlot",
      as: "plot",
      input: "@supply",
      output: "@power",
    },
    {
      operation: "setPlotMathFolded",
      plot: "$plot",
      folded: true,
    },
    {
      operation: "createDrawing",
      as: "box",
      at: { x: 0, y: 0 },
      mark: {
        kind: "rectangle",
        color: "#38bdf8",
        width: 2,
        points: [
          { x: 0, y: 0, pressure: 1 },
          { x: 40, y: 30, pressure: 1 },
        ],
        text: "",
        start: null,
        end: null,
      },
    },
  );
  const seen = canvas(ws);
  const at = (id) => seen.objects.find((o) => o.id === id).at;
  assert.deepEqual(at(aliases.current), { x: 700, y: 90 });
  assert(seen.scenarios.some((s) => s.label === "Low line"));
  assert(aliases.box);
  assert.equal(
    regions(ws).find((r) => r.id === aliases.current).displayUnit,
    "mA",
  );

  // Deletion is inspectable first, and refuses to strand dependents.
  const supply = regions(ws).find((r) => r.name === "supply").id;
  assert.equal(canvas(ws, { deletionIds: [supply] }).deletion.canDelete, false);
  rejects(
    () => edit(ws, { operation: "deleteObjects", ids: [supply] }),
    "INVALID_INPUT",
  );
  edit(ws, { operation: "deletePlot", plot: aliases.plot });
  edit(ws, { operation: "deleteObjects", ids: [aliases.current] });
  assert(!regions(ws).some((r) => r.name === "current"));

  // A failure anywhere leaves the document untouched.
  const before = ws.read().id;
  rejects(
    () =>
      edit(
        ws,
        { operation: "createNote", text: "Draft" },
        {
          operation: "placeObjects",
          placements: [{ id: "missing", at: { x: 0, y: 0 } }],
        },
      ),
    "INVALID_INPUT",
  );
  assert.equal(ws.read().id, before);
  for (const [bad, code] of [
    [{ operation: "placeObjects", placements: [] }, "INVALID_INPUT"],
    [{ operation: "tidyCanvas", force: true }, "INVALID_INPUT"],
    [{ operation: "setResultDisplayUnit", region: "@nope", unit: "W" }],
    [{ operation: "extractIndexedCsv" }, "UNSUPPORTED_CONTENT"],
    [{ operation: "runShell", command: "ls" }, "INVALID_INPUT"],
  ])
    rejects(() => edit(ws, bad), code ?? "INVALID_INPUT");
  rejects(
    () =>
      editCanvasWorkspace(ws, {
        expectedDocumentId: "stale",
        edits: [{ operation: "tidyCanvas" }],
      }),
    "STALE_DOCUMENT",
  );
  // The worksheet-only entry point keeps its contract.
  rejects(
    () =>
      editWorkspace(ws, {
        expectedDocumentId: ws.read().id,
        edits: [{ operation: "tidyCanvas" }],
      }),
    "INVALID_INPUT",
    /Unknown edit operation/,
  );
  rejects(() => canvas(ws, { unknownQuery: 1 }), "INVALID_INPUT");
  rejects(() => canvas(ws, { indexedCsv: {} }), "INVALID_INPUT", /MCP/);
});

// 3. Live agents resolve @symbol in canvas operations too.
{
  const { session, symbols } = buildPageFromDsl(ohm);
  const assistant = createCanvasAssistant(session);
  try {
    assistant.begin("symbols");
    const proposal = assistant.tool("symbols", "prepare_edit", {
      explanation: "Move by symbol",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "placeObjects",
            placements: [{ id: "@supply", at: { x: 321, y: 123 } }],
          },
        ],
      },
    });
    assistant.apply(proposal.id);
    assert.deepEqual(session.state.layout[symbols.supply], { x: 321, y: 123 });
    assistant.end("symbols");
  } finally {
    session.dispose();
  }
}

// 4. DSL carries missions, and says what it cannot carry.
await using(
  openHeadlessWorkspace(
    readFileSync(example("evtol-multi-architecture"), "utf8"),
  ),
  async (ws) => {
    const first = exportWorkspaceDsl(ws);
    assert.deepEqual(first.omitted, []);
    await using(createWorkspaceFromDsl(first.dsl), (rebuilt) => {
      const [a, b] = [ws, rebuilt].map((w) => ciCheckWorkspace(w).gates);
      assert.equal(b.gates.length, 6);
      assert.deepEqual(
        b.gates.map((g) => [g.label, g.pass]),
        a.gates.map((g) => [g.label, g.pass]),
      );
      a.gates.forEach((g, i) =>
        assert(Math.abs(g.value - b.gates[i].value) < 1e-3 * Math.abs(g.value)),
      );
      const block = (dsl) => dsl.slice(dsl.indexOf("\nmission "));
      assert.equal(block(exportWorkspaceDsl(rebuilt).dsl), block(first.dsl));
    });
    // Patching text changes the mission in place.
    const views = () => inspectWorkspace(ws).worksheet.liveViews;
    const id = views().find((v) => v.view.panels[0].kind === "mission").id;
    const patch = first.dsl
      .slice(first.dsl.indexOf("\nmission "))
      .replace("min_soc 15", "min_soc 50");
    ws.applyDslPatch(patch, ws.read().id);
    assert.equal(
      views().find((v) => v.id === id).view.panels[0].mission.minSocPct,
      50,
    );
    assert.equal(ciCheckWorkspace(ws).pass, false);
  },
);
const mission = (body) => `
input m_g = 10 kg
mission flight "Flight" {
${body}
}`;
await using(
  createWorkspaceFromDsl(
    mission(
      `energy hybrid\nmass @m_g\nmass 12\nfuel 3\nsegment "a 1" "Climb" climb duration 30 power 900 power_scale 1.2 cooling 2\nsegment b "Go" cruise distance 1000 speed 20 drop 1`,
    ),
  ),
  (ws) => {
    const { dsl } = exportWorkspaceDsl(ws);
    assert.match(dsl, /mass @m_g\n {2}mass 12/);
    assert.match(
      dsl,
      /segment "a 1" "Climb" climb duration 30 power 900 power_scale 1.2 cooling 2/,
    );
  },
);
for (const [body, message] of [
  ['segment a "A" hover duration 1', /requires "energy/],
  ["energy battery", /at least one segment/],
  ["energy steam", /battery, fuel or hybrid/],
  ['energy fuel\nsegment a "A" swim', /Expected: segment/],
  ['energy fuel\nsegment a "A" hover duration x', /finite number/],
  ["energy fuel\nmin_soc @m_g", /takes a number/],
  ["energy fuel\nhover_power 4", /worksheet reference/],
  ["energy fuel\nwarp 4", /Unexpected statement/],
  ['energy fuel\nmass @nope\nsegment a "A" hover duration 1', /nope/],
])
  assert.throws(() => createWorkspaceFromDsl(mission(body)), message);
await using(createWorkspaceFromDsl(ohm), (ws) => {
  edit(ws, { operation: "createPlot", input: "@supply", output: "@power" });
  assert.deepEqual(
    exportWorkspaceDsl(ws).omitted.map((o) => [o.kind, o.count]),
    [["plot", 1]],
  );
});

// 5. External nodes: listed freely, run only with approval, in dependency order.
const chain = `
workspace "Chain"
input altitude = 1000 m
input height = 0.02 m
input width = 0.02 m
input tip = 10 N
input modulus = 70e9 Pa
eq air_temp = 1 K
eq air_pressure = 1 Pa
eq air_density = 1 kg/m^3
external late "Later" {
  adapter "atmosphere.isa" version "1.0.0"
  in altitude = @reach
  out pressure -> @air_pressure
}
eq reach = air_density * (1000 m) / (1 kg/m^3)
external early "Earlier" {
  adapter "atmosphere.isa" version "1.0.0"
  in altitude = @altitude
  out density -> @air_density
}
`;
await using(createWorkspaceFromDsl(chain), async (ws) => {
  const value = (name) => regions(ws).find((r) => r.name === name).quantity;
  assert.deepEqual(
    ws.externalNodes().map((n) => n.state),
    ["unresolved", "uncomputed"],
    "The later node waits for the earlier one",
  );
  const before = ws.read().id;
  await assert.rejects(ws.runExternalNodes({}), {
    code: "OPERATION_REJECTED",
  });
  await assert.rejects(
    ws.runExternalNodes({ allowExecution: true, nodes: ["nope"] }),
    { code: "INVALID_INPUT" },
  );
  assert.equal(ws.read().id, before);

  const { runs } = await ws.runExternalNodes({ allowExecution: true });
  assert.deepEqual(
    runs.map((r) => r.status),
    ["ok", "ok"],
  );
  assert("density" in runs[0].outputs);
  assert(Math.abs(value("air_density").value - 1.112) < 0.01);
  assert(value("air_pressure").value > 80_000);
  assert(ws.externalNodes().every((n) => n.state === "current"));
  const again = await ws.runExternalNodes({ allowExecution: true });
  assert(again.runs.every((r) => r.status === "current"));
  edit(ws, {
    operation: "updateEquation",
    region: "@altitude",
    text: "altitude = 5000 m",
  });
  assert(ws.externalNodes().some((n) => n.state === "stale"));
  assert(
    exportWorkspaceDsl(ws).omitted.some((o) => o.kind === "external-receipt"),
  );
});

// 6. CLI contract.
{
  const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "manifold-agent-canvas-"));
  const file = (name) => join(dir, name);
  const run = (...args) =>
    JSON.parse(execFileSync(process.execPath, [cli, ...args]).toString());
  try {
    writeFileSync(file("chain.msys"), chain);
    run("dsl", "--from-dsl", file("chain.msys"), "--output", file("a.json"));
    const listed = run("canvas", file("a.json"));
    writeFileSync(file("query.json"), JSON.stringify({ limit: 2 }));
    assert.equal(
      run("canvas", file("a.json"), "--request", file("query.json")).canvas
        .objects.length,
      2,
    );
    writeFileSync(
      file("edit.json"),
      JSON.stringify({
        expectedDocumentId: listed.documentId,
        edits: [
          {
            operation: "placeObjects",
            placements: [{ id: "@tip", at: { x: 5, y: 6 } }],
          },
        ],
      }),
    );
    run(
      "edit",
      file("a.json"),
      "--changes",
      file("edit.json"),
      "--output",
      file("b.json"),
    );
    assert.equal(run("external", file("b.json")).nodes.length, 2);
    const refused = spawnSync(process.execPath, [
      cli,
      "external",
      file("b.json"),
      "--output",
      file("no.json"),
    ]);
    assert.equal(refused.status, 2);
    run(
      "external",
      file("b.json"),
      "--allow-execution",
      "--output",
      file("c.json"),
    );
    assert(
      run("external", file("c.json")).nodes.every((n) => n.state === "current"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(
  "Agent canvas checks passed (operation parity, atomic mixed batches, symbols, inspection, DSL missions and omissions, approved external runs, CLI).",
);
