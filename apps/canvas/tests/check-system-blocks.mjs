import assert from "node:assert/strict";
import { archive } from "../src/regions/artifacts.ts";
import {
  createHeadlessWorkspace,
  openHeadlessWorkspace,
} from "../src/headless.ts";
import {
  canvasAgentCapabilities,
  editCanvasWorkspace,
  inspectCanvasWorkspace,
} from "../src/agentCanvas.ts";
import { sessionOf } from "../src/headlessSessions.ts";
import {
  addBlockVariant,
  applySystemDesign,
  createSystemBlock,
  createSystemWire,
  deleteSystemBlocks,
  deleteSystemDesigns,
  deleteSystemWires,
  editSystemBlock,
  evaluateBlockSystem,
  evaluateDesignMatrix,
  removeBlockPort,
  saveSystemDesign,
  systemBlocks,
  systemDesigns,
  systemWires,
} from "../src/regions/systemBlocks.ts";

// 1. Progressive Block Diagram -> Live Wired Analysis -> Polymorphic Variant Swap
const ws = createHeadlessWorkspace();
const session = sessionOf(ws);

const powerId = createSystemBlock(
  session,
  {
    name: "Power Stage",
    width: 280,
    height: 190,
    ports: [
      { id: "q_out", name: "Q_heat", direction: "out", unit: "W" },
      { id: "m_out", name: "mass", direction: "out", unit: "kg" },
    ],
    variants: [
      {
        id: "mosfet-a",
        name: "MOSFET A (High Loss)",
        fidelity: "budget",
        lines: ["Q_heat = 65 W", "mass = 0.8 kg"],
      },
      {
        id: "mosfet-b",
        name: "SiC MOSFET B",
        fidelity: "equations",
        lines: [
          "I_rms = 40 A",
          "R_ds = 0.025 ohm",
          "Q_heat = I_rms^2 * R_ds",
          "mass = 0.6 kg",
        ],
      },
    ],
    activeVariant: "mosfet-a",
  },
  { x: 100, y: 120 },
);

const sinkId = createSystemBlock(
  session,
  {
    name: "Thermal Sink",
    width: 300,
    height: 190,
    ports: [
      { id: "q_in", name: "Q_heat", direction: "in", unit: "W" },
      { id: "tj_out", name: "T_j", direction: "out", unit: "K" },
      { id: "m_out", name: "mass", direction: "out", unit: "kg" },
    ],
    variants: [
      {
        id: "air",
        name: "Air Heatsink",
        fidelity: "equations",
        lines: [
          "T_amb = 58 °C",
          "R_th = 1.2 K/W",
          "T_j = T_amb + Q_heat * R_th",
          "T_j <= 125 °C",
          "mass = 0.9 kg",
        ],
      },
    ],
    activeVariant: "air",
  },
  { x: 480, y: 120 },
);

const wireId = createSystemWire(session, {
  fromBlock: powerId,
  fromPort: "q_out",
  toBlock: sinkId,
  toPort: "q_in",
});

// Evaluate baseline (65 W * 1.2 K/W + 58 C = 136 C -> FAIL!)
const ev1 = evaluateBlockSystem(session.document);
assert.equal(ev1.wires.length, 1);
assert.equal(ev1.wires[0].status, "ok");
assert.equal(ev1.wires[0].formatted, "65 W");
assert.equal(ev1.totalGates, 1);
assert.equal(ev1.passingGates, 0);

// Pin Design A (Baseline)
const designA = saveSystemDesign(session, { name: "Baseline MOSFET A" });

// Swap polymorphic variant to SiC MOSFET B (40^2 * 0.025 = 40 W -> 106 C -> PASS!)
editSystemBlock(
  session,
  systemBlocks(session.document).find((b) => b.id === powerId),
  {
    block: { activeVariant: "mosfet-b" },
  },
);
const ev2 = evaluateBlockSystem(session.document);
assert.equal(ev2.wires[0].formatted, "40 W");
assert.equal(ev2.passingGates, 1);

// Pin Design B (SiC)
const designB = saveSystemDesign(session, { name: "SiC Upgrade" });

// 2. Design Matrix evaluates both Designs side-by-side with automatic System Rollups & % vs Baseline deltas
const matrix = evaluateDesignMatrix(session.document);
assert.equal(matrix.columns.length, 2);
const idxA = matrix.columns.findIndex((c) => c.id === designA);
const idxB = matrix.columns.findIndex((c) => c.id === designB);
assert.equal(matrix.columns[idxA].passingGates, 0);
assert.equal(matrix.columns[idxB].passingGates, 1);

// Automatic System Rollup row sums compatible "mass" outputs across Power Stage + Thermal Sink
const massRollup = matrix.rows.find(
  (r) => r.kind === "rollup" && r.label === "Total mass",
);
assert.ok(massRollup, "Expected automatic Total mass rollup row");
assert.equal(massRollup.cells[idxA].formatted, "1.7 kg");
assert.equal(massRollup.cells[idxB].formatted, "1.5 kg");
assert.ok(
  massRollup.cells[1].deltaPct !== undefined &&
    massRollup.cells[1].deltaPct !== 0,
  "Expected non-zero % delta on rollup row",
);

const qRow = matrix.rows.find((r) => r.label === "Power Stage · Q_heat");
assert.ok(qRow);
assert.equal(qRow.cells[idxA].formatted, "65 W");
assert.equal(qRow.cells[idxB].formatted, "40 W");
assert.ok(
  qRow.cells[1].deltaPct !== undefined && qRow.cells[1].deltaPct !== 0,
  "Expected non-zero % delta vs baseline",
);

// 2b. Bridge to Worksheet Math, Operating Corners & Level-2 linkedRegionId fidelity
const cornerWs = createHeadlessWorkspace();
const cornerSession = sessionOf(cornerWs);
const ambId = cornerSession.create({ x: 40, y: 40 });
assert.equal(cornerSession.write(ambId, "T_amb = 25 °C").ok, true);
const hotCornerId = cornerSession.branch({ inherit: true });
assert.equal(cornerSession.write(ambId, "T_amb = 58 °C").ok, true);
cornerSession.switchContext("original"); // back to Nominal 25 °C

const cSinkId = createSystemBlock(
  cornerSession,
  {
    name: "Thermal Node",
    width: 260,
    height: 170,
    ports: [{ id: "tj", name: "T_j", direction: "out", unit: "K" }],
    variants: [
      {
        id: "linked-v1",
        name: "Linked Thermal",
        fidelity: "linked",
        linkedRegionId: ambId,
        lines: ["T_j = T_amb + 75 K", "T_j <= 125 °C"],
      },
    ],
    activeVariant: "linked-v1",
  },
  { x: 300, y: 80 },
);

// Nominal (25 C + 75 K = 100 C <= 125 C -> PASS)
const nomEval = evaluateBlockSystem(cornerSession.document, undefined, {
  page: cornerSession.state,
});
assert.equal(nomEval.passingGates, 1);
assert.ok(nomEval.blocks.get(cSinkId).boundSymbols.includes("T_amb"));
assert.equal(nomEval.blocks.get(cSinkId).linkedRegionId, ambId);

// Hot-Ambient (58 C + 75 K = 133 C > 125 C -> FAIL)
const hotEval = evaluateBlockSystem(cornerSession.document, undefined, {
  page: cornerSession.state,
  contextId: hotCornerId,
});
assert.equal(hotEval.passingGates, 0);

// Design Matrix reports multi-corner gate summaries automatically
const cornerMatrix = evaluateDesignMatrix(
  cornerSession.document,
  cornerSession.state,
);
assert.equal(cornerMatrix.columns[0].corners.length, 2);
assert.equal(cornerMatrix.columns[0].corners[0].passingGates, 1);
assert.equal(cornerMatrix.columns[0].corners[1].passingGates, 0);

// removeBlockPort atomically removes port and incident wires
const portCountBefore = systemBlocks(session.document).find(
  (b) => b.id === powerId,
).block.ports.length;
removeBlockPort(
  session,
  systemBlocks(session.document).find((b) => b.id === powerId),
  "m_out",
);
assert.equal(
  systemBlocks(session.document).find((b) => b.id === powerId).block.ports
    .length,
  portCountBefore - 1,
);
session.undo();
assert.equal(
  systemBlocks(session.document).find((b) => b.id === powerId).block.ports
    .length,
  portCountBefore,
);

// Apply Design A restores MOSFET A live
applySystemDesign(
  session,
  systemDesigns(session.document).find((d) => d.id === designA),
);
assert.equal(
  systemBlocks(session.document).find((b) => b.id === powerId).block
    .activeVariant,
  "mosfet-a",
);

// 3. Dimensional unit-mismatch detection on wires (wiring kg -> W)
const badWireId = createSystemWire(session, {
  fromBlock: powerId,
  fromPort: "m_out",
  toBlock: sinkId,
  toPort: "q_in",
});
const evBad = evaluateBlockSystem(session.document);
assert.equal(
  evBad.wires.find((w) => w.id === badWireId).status,
  "unit-mismatch",
);
deleteSystemWires(session, [badWireId]);

// 4. .manifold archive roundtrip preserves blocks, variants, wires, and designs
const saved = archive(session.native());
const reopened = await openHeadlessWorkspace(saved);
const doc = sessionOf(reopened).document;
assert.equal(systemBlocks(doc).length, 2);
assert.equal(systemWires(doc).length, 1);
assert.equal(systemDesigns(doc).length, 2);

// Cleanup + Undo
deleteSystemDesigns(session, [designA, designB]);
deleteSystemBlocks(session, [powerId]);
assert.equal(systemBlocks(session.document).length, 1);
assert.equal(systemWires(session.document).length, 0); // incident wire auto-removed
session.undo();
assert.equal(systemBlocks(session.document).length, 2);
assert.equal(systemWires(session.document).length, 1);
assert.ok(wireId);

// 5. Orthogonal canvasSystem agent parity
const topic = canvasAgentCapabilities({ topic: "canvas" });
assert.ok(topic.details.operations.includes("canvasSystem"));

const agentWs = createHeadlessWorkspace();
const res = editCanvasWorkspace(agentWs, {
  expectedDocumentId: agentWs.read().id,
  edits: [
    {
      operation: "canvasSystem",
      action: "addBlock",
      name: "Battery",
      ports: [
        { id: "p", name: "P_out", direction: "out", unit: "W" },
        { id: "m", name: "mass", direction: "out", unit: "kg" },
      ],
      variants: [
        {
          id: "liion",
          name: "Li-Ion",
          fidelity: "budget",
          lines: ["P_out = 500 W", "mass = 4.0 kg"],
        },
      ],
      at: { x: 80, y: 80 },
      as: "bat",
    },
    {
      operation: "canvasSystem",
      action: "addVariant",
      block: "$bat",
      variant: {
        id: "hybrid",
        name: "Series Hybrid",
        fidelity: "budget",
        lines: ["P_out = 500 W", "mass = 2.1 kg"],
      },
      activate: false,
    },
    {
      operation: "canvasSystem",
      action: "addBlock",
      name: "Rotor",
      ports: [{ id: "pin", name: "P_in", direction: "in", unit: "W" }],
      variants: [
        {
          id: "quad",
          name: "Quad 4x",
          fidelity: "equations",
          lines: ["P_in >= 450 W"],
        },
      ],
      at: { x: 420, y: 80 },
      as: "rotor",
    },
    {
      operation: "canvasSystem",
      action: "connectWire",
      fromBlock: "$bat",
      fromPort: "p",
      toBlock: "$rotor",
      toPort: "pin",
      as: "w1",
    },
    {
      operation: "canvasSystem",
      action: "saveDesign",
      name: "Li-Ion Baseline",
      selections: { $bat: "liion", $rotor: "quad" },
      as: "d1",
    },
    {
      operation: "canvasSystem",
      action: "saveDesign",
      name: "Hybrid Architecture",
      selections: { $bat: "hybrid", $rotor: "quad" },
      as: "d2",
    },
  ],
});
assert.ok(res.aliases.bat && res.aliases.rotor && res.aliases.w1);

const inspected = inspectCanvasWorkspace(agentWs, { blockSystem: true });
assert.equal(inspected.canvas.blockSystem.blocks.length, 2);
assert.equal(inspected.canvas.blockSystem.wires[0].status, "ok");
assert.equal(inspected.canvas.blockSystem.passingGates, 1);
assert.equal(inspected.canvas.blockSystem.designMatrix.columns.length, 2);

// Invalid action rejected
assert.throws(
  () =>
    editCanvasWorkspace(agentWs, {
      expectedDocumentId: agentWs.read().id,
      edits: [{ operation: "canvasSystem", action: "unknownAction" }],
    }),
  /action/,
);

addBlockVariant(
  sessionOf(agentWs),
  systemBlocks(sessionOf(agentWs).document)[0],
  {
    id: "v-extra",
    name: "Extra",
    fidelity: "budget",
    lines: ["P_out = 600 W"],
  },
  false,
);

console.log("check-system-blocks: ok");
