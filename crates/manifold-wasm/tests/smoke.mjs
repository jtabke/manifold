import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { WasmEngine } from "../../../target/wasm-pkg-node/manifold_wasm.js";

const engine = new WasmEngine("wasm-smoke-doc");
assert.equal(engine.revision(), 0);

// 1. Add Power Stage + Thermal Sink + Wire + Baseline Design in one atomic CommandBatch
const addRes = JSON.parse(
  engine.dispatchBatchJson(
    JSON.stringify({
      expectedRevision: 0,
      summary: "Bootstrap power + thermal system",
      commands: [
        {
          op: "addNode",
          alias: "power",
          node: {
            id: "",
            name: "Power Stage",
            revision: 0,
            bounds: { x: 80, y: 100, width: 280, height: 190 },
            lens: "source",
            markup: [],
            kind: {
              type: "block",
              ports: [
                { id: "q_out", name: "Q_heat", direction: "out", unit: "W" },
                { id: "m_out", name: "mass", direction: "out", unit: "kg" },
              ],
              variants: [
                {
                  id: "mosfet-a",
                  name: "MOSFET A",
                  fidelity: { kind: "budget" },
                  lines: ["Q_heat = 65 W", "mass = 0.8 kg"],
                },
                {
                  id: "mosfet-b",
                  name: "SiC MOSFET B",
                  fidelity: { kind: "equations" },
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
          },
        },
        {
          op: "addNode",
          alias: "sink",
          node: {
            id: "",
            name: "Thermal Sink",
            revision: 0,
            bounds: { x: 460, y: 100, width: 300, height: 190 },
            lens: "source",
            markup: [],
            kind: {
              type: "block",
              ports: [
                { id: "q_in", name: "Q_heat", direction: "in", unit: "W" },
                { id: "tj_out", name: "T_j", direction: "out", unit: "°C" },
                { id: "m_out", name: "mass", direction: "out", unit: "kg" },
              ],
              variants: [
                {
                  id: "air",
                  name: "Air Heatsink",
                  fidelity: { kind: "equations" },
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
          },
        },
        {
          op: "addEdge",
          alias: "w1",
          edge: {
            type: "wire",
            id: "",
            fromNode: "$power",
            fromPort: "q_out",
            toNode: "$sink",
            toPort: "q_in",
          },
        },
        {
          op: "saveDesign",
          id: "d-base",
          name: "Baseline MOSFET A",
        },
      ],
    }),
  ),
);

assert.equal(addRes.revision, 1);
const powerId = addRes.aliases.power;
const sinkId = addRes.aliases.sink;
assert.ok(powerId && sinkId);

// 2. Evaluate baseline (warmed up, < 5 ms)
const snap1 = JSON.parse(engine.evaluateJson(null));
const t0 = performance.now();
for (let i = 0; i < 10; i++) engine.evaluateJson(null);
const evalMs = (performance.now() - t0) / 10;
assert.equal(snap1.wires[0].status, "ok");
assert.equal(snap1.wires[0].formatted, "65 W");
assert.equal(snap1.totalGates, 1);
assert.equal(snap1.passingGates, 0);
assert.ok(evalMs < 5.0, `Expected < 5 ms evaluation, got ${evalMs.toFixed(2)} ms`);

// 3. Stage proposal swapping to SiC MOSFET B -> verify GateDelta (false -> true)
const doc1 = JSON.parse(engine.documentJson());
const sicKind = structuredClone(doc1.nodes[powerId].kind);
sicKind.activeVariant = "mosfet-b";

const swapBatch = JSON.stringify({
  expectedRevision: engine.revision(),
  summary: "Swap to SiC MOSFET B",
  commands: [
    {
      op: "updateNode",
      nodeId: powerId,
      patch: { kind: sicKind },
    },
    {
      op: "saveDesign",
      id: "d-sic",
      name: "SiC Upgrade",
    },
  ],
});

const proposal = JSON.parse(engine.prepareEditJson(swapBatch));
assert.equal(proposal.canApply, true);
assert.equal(proposal.gateDeltas.length, 1);
assert.equal(proposal.gateDeltas[0].beforePass, false);
assert.equal(proposal.gateDeltas[0].afterPass, true);

engine.dispatchBatchJson(swapBatch);
const snap2 = JSON.parse(engine.evaluateJson(null));
assert.equal(snap2.wires[0].formatted, "40 W");
assert.equal(snap2.passingGates, 1);

// 4. Design Matrix automatic Σ System Rollup
const massRollup = snap2.designMatrix.rows.find(
  (r) => r.kind === "rollup" && r.label === "Total mass",
);
assert.ok(massRollup, "Expected Total mass rollup");
assert.equal(massRollup.cells[0].formatted, "1.7 kg");
assert.equal(massRollup.cells[1].formatted, "1.5 kg");

// 5. Spatial R-tree hit-test & Bezier wire routing
const hits = JSON.parse(engine.hitTestJson(150, 150));
assert.deepEqual(hits, [powerId]);
const routed = JSON.parse(engine.routeWiresJson());
assert.equal(routed.length, 1);
assert.equal(routed[0].start.x, 360);
assert.equal(routed[0].end.x, 460);

// 6. Undo / Redo
assert.equal(engine.undo(), true);
const snapUndo = JSON.parse(engine.evaluateJson(null));
assert.equal(snapUndo.passingGates, 0);
assert.equal(engine.redo(), true);
const snapRedo = JSON.parse(engine.evaluateJson(null));
assert.equal(snapRedo.passingGates, 1);

// 7. .manifold v2 archive roundtrip with content-addressed asset
const hash = engine.putAsset(new Uint8Array([1, 2, 3, 4]), "application/octet-stream", "test.bin");
const archiveBytes = engine.saveArchive();
const reopened = WasmEngine.fromArchive(archiveBytes);
assert.equal(reopened.revision(), engine.revision());
assert.deepEqual(Array.from(reopened.getAsset(hash)), [1, 2, 3, 4]);
const reopenedSnap = JSON.parse(reopened.evaluateJson(null));
assert.equal(reopenedSnap.passingGates, 1);

console.log(`manifold-wasm Node smoke test: ok (eval=${evalMs.toFixed(2)} ms)`);
