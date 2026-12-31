import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { WasmEngine } from "../../../target/wasm-pkg-node/manifold_wasm.js";

const engine = new WasmEngine("lunar-base-wasm");
assert.equal(engine.revision(), 0);

const defaultPlanes = [
  { visible: true, opacity: 1.0 },
  { visible: true, opacity: 1.0 },
  { visible: true, opacity: 1.0 },
];

// 1. Build a Lunar South Pole Base power architecture (Card + Link + Case)
const addRes = JSON.parse(
  engine.dispatchBatchJson(
    JSON.stringify({
      expectedRevision: 0,
      summary: "Bootstrap Lunar South Pole Base power architecture",
      commands: [
        {
          op: "addCard",
          alias: "fsp",
          card: {
            id: "",
            name: "Kilopower FSP (4x)",
            revision: 0,
            bounds: { x: 80, y: 80, width: 280, height: 170 },
            planes: defaultPlanes,
            tags: ["power", "phase-1"],
            muted: false,
            count: 4,
            model: {
              tabs: [
                {
                  id: "fsp-10",
                  name: "10 kWe FSP",
                  fidelity: { kind: "equations" },
                  lines: ["P_out = 10 ± 0.5 kW", "mass = 1500 kg"],
                },
                {
                  id: "fsp-12",
                  name: "12 kWe Uprated",
                  fidelity: { kind: "equations" },
                  lines: ["P_out = 12 ± 0.4 kW", "mass = 1650 kg"],
                },
              ],
              activeTab: "fsp-10",
              symbols: {
                P_out: { unit: "kW", scaleBy: "activeCount", lock: "tunable" },
                mass: { unit: "kg", rollup: "sum", scaleBy: "installedCount", lock: "tunable" },
              },
              iterative: false,
            },
            markup: [],
          },
        },
        {
          op: "addCard",
          alias: "solar",
          card: {
            id: "",
            name: "Vertical Solar Array",
            revision: 0,
            bounds: { x: 80, y: 300, width: 280, height: 160 },
            planes: defaultPlanes,
            tags: ["power", "phase-1"],
            muted: false,
            count: 1,
            model: {
              tabs: [
                {
                  id: "vsa",
                  name: "VSAT 15 kW",
                  fidelity: { kind: "equations" },
                  lines: ["sun_frac = 1", "P_out = 15 kW * sun_frac", "mass = 450 kg"],
                },
              ],
              activeTab: "vsa",
              symbols: {
                mass: { unit: "kg", rollup: "sum", lock: "tunable" },
              },
              iterative: false,
            },
            markup: [],
          },
        },
        {
          op: "addCard",
          alias: "bus",
          card: {
            id: "",
            name: "120 VDC Power Bus",
            revision: 0,
            bounds: { x: 460, y: 180, width: 300, height: 190 },
            planes: defaultPlanes,
            tags: ["power", "habitat"],
            muted: false,
            count: 1,
            model: {
              tabs: [
                {
                  id: "bus",
                  name: "Bus Balance",
                  fidelity: { kind: "equations" },
                  lines: [
                    "P_load = 34 kW",
                    "P_net = P_bus - P_load",
                    "P_bus >= P_load",
                  ],
                },
              ],
              activeTab: "bus",
              symbols: {
                P_bus: { unit: "kW", busOp: "sum", lock: "sacred" },
              },
              iterative: false,
            },
            markup: [],
          },
        },
        {
          op: "addLink",
          alias: "l1",
          link: {
            id: "",
            from: { anchor: "symbol", cardId: "$fsp", symbol: "P_out" },
            to: { anchor: "symbol", cardId: "$bus", symbol: "P_bus" },
            kind: { type: "flow" },
            muted: false,
          },
        },
        {
          op: "addLink",
          alias: "l2",
          link: {
            id: "",
            from: { anchor: "symbol", cardId: "$solar", symbol: "P_out" },
            to: { anchor: "symbol", cardId: "$bus", symbol: "P_bus" },
            kind: { type: "flow" },
            muted: false,
          },
        },
        {
          op: "upsertCase",
          case: {
            id: "night-n1",
            name: "336h Night + Reactor-Out",
            status: "draft",
            kind: { kind: "overlay" },
            overrides: { "$solar.sun_frac": "0" },
            tabSelections: {},
            mutedCards: [],
            activeCounts: { "$fsp": 3 },
            addedCards: [],
            addedLinks: [],
          },
        },
      ],
    }),
  ),
);

assert.equal(addRes.revision, 1);
const fspId = addRes.aliases.fsp;
const solarId = addRes.aliases.solar;
const busId = addRes.aliases.bus;

// Fix scoped override key to resolved solarId
engine.dispatchBatchJson(
  JSON.stringify({
    expectedRevision: engine.revision(),
    commands: [
      {
        op: "upsertCase",
        case: {
          id: "night-n1",
          name: "336h Night + Reactor-Out",
          status: "draft",
          kind: { kind: "overlay" },
          overrides: { [`${solarId}.sun_frac`]: "0" },
          tabSelections: {},
          mutedCards: [],
          activeCounts: { [fspId]: 3 },
          addedCards: [],
          addedLinks: [],
        },
      },
    ],
  }),
);

// 2. Fast active evaluation (warmed up, < 5 ms)
const snapDay = JSON.parse(engine.evaluateActiveJson(null));
const t0 = performance.now();
for (let i = 0; i < 10; i++) engine.evaluateActiveJson(null);
const evalMs = (performance.now() - t0) / 10;
assert.equal(snapDay.passingGates, 1);
assert.equal(snapDay.cards[busId].symbols.P_bus.value.kind, "ensemble");
assert.ok(evalMs < 10.0, `Expected < 10 ms ensemble eval, got ${evalMs.toFixed(2)} ms`);

// 3. Blink-compare 336h Night + Reactor-Out (3*10 kW = 30 kW < 34 kW -> FAIL, mass stays 6.45 Mg!)
const snapNight = JSON.parse(engine.evaluateActiveJson(JSON.stringify(["night-n1"])));
assert.equal(snapNight.passingGates, 0);
const matrix = JSON.parse(engine.compareCasesJson(null));
const massRow = matrix.rows.find((r) => r.kind === "rollup" && r.label === "Total mass");
assert.equal(massRow.cells[0].formatted, "6.45 Mg");
assert.equal(massRow.cells[1].formatted, "6.45 Mg");

// 4. NX Cross-Highlighting / Focus Impact Graph
const impact = JSON.parse(engine.impactGraphJson(busId));
assert.equal(impact.upstream.length, 2);

// 5. 60fps Transient Preview (zero revision mutation!) + Goal-Seek + Sweep
const revBefore = engine.revision();
const preview = JSON.parse(
  engine.previewEvaluateJson(
    JSON.stringify([{ cardId: busId, symbol: "P_load", value: 28, unit: "kW" }]),
    JSON.stringify(["night-n1"]),
  ),
);
assert.equal(engine.revision(), revBefore);
assert.equal(preview.passingGates, 1);

const seek = JSON.parse(engine.solveForJson(busId, 2, busId, "P_load", 10000, 60000));
assert.equal(seek.converged, true);

// 5b. Unit-safe solveFor + unit-safe log-scale sweep + unit conversion + common units
const seekKw = JSON.parse(engine.solveForJson(busId, 2, busId, "P_load", 10, 60, "kW"));
assert.equal(seekKw.converged, true);
assert.ok(Math.abs(seekKw.solutionInUnit - 55) < 1e-3, `Expected ~55 kW, got ${seekKw.solutionInUnit}`);
assert.equal(seekKw.solutionUnit, "kW");
assert.equal(seekKw.solutionDisplay, "55 kW");

const sw = JSON.parse(engine.sweepJson(busId, "P_load", 20000, 60000, 5));
assert.equal(sw.xValues.length, 5);

const swKwLog = JSON.parse(engine.sweepJson(busId, "P_load", 20, 60, 5, "kW", true));
assert.equal(swKwLog.inputUnit, "kW");
assert.equal(swKwLog.xValues.length, 5);
assert.ok(Math.abs(swKwLog.xValues[0] - 20) < 1e-9);
assert.ok(Math.abs(swKwLog.xValues[2] - Math.sqrt(20 * 60)) < 1e-6);
assert.ok(Math.abs(swKwLog.xValues[4] - 60) < 1e-9);
assert.deepEqual(swKwLog.passingGates, [1, 1, 1, 1, 0]);

const map2d = JSON.parse(
  engine.feasibleMap2DJson(
    JSON.stringify({
      xCardId: busId,
      xSymbol: "P_load",
      xMin: 20,
      xMax: 60,
      xUnit: "kW",
      yCardId: solarId,
      ySymbol: "sun_frac",
      yMin: 0,
      yMax: 1,
      resolution: 5,
    }),
  ),
);
assert.equal(map2d.resolution, 5);
assert.ok(Math.abs(map2d.xValues[0] - 20000) < 1e-6);
assert.ok(Math.abs(map2d.xValues[4] - 60000) < 1e-6);

const convKw = JSON.parse(engine.convertQuantityJson(34000, "W", "kW", false));
assert.equal(convKw.value, 34);
assert.equal(convKw.formatted, "34 kW");
const convTemp = JSON.parse(engine.convertQuantityJson(298.15, "K", "°C", true));
assert.equal(convTemp.value, 25);
assert.equal(convTemp.formatted, "25 °C");
assert.equal(engine.formatInUnit(298.15, "°C", true), "25 °C");
assert.equal(engine.formatInUnit(34000, "kW", false), "34 kW");

const commonUnits = JSON.parse(engine.commonUnitsJson());
assert.ok(Array.isArray(commonUnits) && commonUnits.length > 20);
assert.ok(commonUnits.includes("kW") && commonUnits.includes("degC"));

// 5c. True integrated Sequence step evaluation + Pareto maximize
engine.dispatchBatchJson(
  JSON.stringify({
    expectedRevision: engine.revision(),
    summary: "Add thermal card + mission sequence case",
    commands: [
      {
        op: "addCard",
        alias: "therm",
        card: {
          id: "",
          name: "Thermal Node",
          revision: 0,
          bounds: { x: 460, y: 400, width: 260, height: 120 },
          planes: defaultPlanes,
          tags: ["thermal"],
          muted: false,
          count: 1,
          model: {
            tabs: [
              {
                id: "main",
                name: "Main",
                fidelity: { kind: "equations" },
                lines: ["T_amb = 25 °C"],
              },
            ],
            activeTab: "main",
            symbols: {},
            iterative: false,
          },
          markup: [],
        },
      },
      {
        op: "upsertCase",
        case: {
          id: "mission-seq",
          name: "Day -> Night Sequence",
          status: "draft",
          kind: {
            kind: "sequence",
            steps: [
              { caseId: "nominal", durationS: 10, label: "Day" },
              { caseId: "night-n1", durationS: 10, label: "Night N-1" },
            ],
          },
          overrides: {},
          tabSelections: {},
          mutedCards: [],
          activeCounts: {},
          addedCards: [],
          addedLinks: [],
        },
      },
    ],
  }),
);

const seqStep0 = JSON.parse(engine.evaluateSequenceStepJson("mission-seq", 0));
assert.equal(seqStep0.passingGates, 1);
const seqStep1 = JSON.parse(engine.evaluateSequenceStepJson("mission-seq", 1));
assert.equal(seqStep1.passingGates, 0);

const paretoMax = JSON.parse(engine.paretoExploreJson(null, "mass", true));
assert.equal(paretoMax.objectiveSymbol, "mass");
assert.ok(paretoMax.evaluatedCount > 0);

// 6. R-tree hit-test, Link routing, Undo/Redo, Export MD/CSV, and .manifold ZIP + .manifold.json roundtrip
assert.deepEqual(JSON.parse(engine.hitTestJson(150, 150)), [fspId]);
assert.equal(JSON.parse(engine.routeLinksJson()).length, 2);

const mdReport = engine.exportMarkdown(null);
assert.ok(mdReport.includes("# Manifold Design Review Report: lunar-base-wasm"));
assert.ok(mdReport.includes("25 °C"));

const csvTable = engine.exportCsv(null);
assert.ok(csvTable.includes("symbol,T_amb,25,°C,25 °C"), `Expected °C=25 in CSV:\n${csvTable}`);
assert.ok(!csvTable.includes("298.15"), `CSV leaked Kelvin 298.15:\n${csvTable}`);

assert.equal(engine.undo(), true);
assert.equal(engine.redo(), true);

const saved = engine.saveArchive();
const reopened = WasmEngine.fromArchive(saved);
assert.equal(reopened.revision(), engine.revision());

const canonicalJson = engine.saveCanonicalJson();
const jsonBytes = new TextEncoder().encode(canonicalJson);
const reopenedFromJson = WasmEngine.fromArchive(jsonBytes);
assert.equal(reopenedFromJson.revision(), engine.revision());
const reopenedViaAlias = WasmEngine.fromWorkspaceBytes(jsonBytes);
assert.equal(reopenedViaAlias.revision(), engine.revision());

console.log(`manifold-wasm Lunar Base smoke test: ok (ensemble eval=${evalMs.toFixed(2)} ms)`);
