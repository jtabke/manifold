import assert from "node:assert/strict";
import { heater } from "./visualization-fixture.mjs";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { semanticKey } from "../src/regions/document.ts";
import {
  instrumentReferences,
  inspectInstruments,
  instrumentLayer,
  validateInstruments,
} from "../src/regions/instruments.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";

const { session, id, power, resistance, current } = heater();
const assistant = createCanvasAssistant(session);
try {
  const original = session.state,
    plot = original.plots[0],
    input = plot.input;
  const constraint = original.regions.find(
    (r) => r.text === "power <= 24 W",
  ).id;
  assistant.begin("instrument");
  const call = (name, args = {}) => assistant.tool("instrument", name, args);
  const inspect = (options = {}) =>
    call("inspect_canvas", { investigation: id, ...options }).investigation;
  const request = (instruments) =>
    call("prepare_edit", {
      explanation: "Link component layers to heater power and current.",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          { operation: "setInvestigation", source: id, study: { instruments } },
        ],
      },
    });
  assert.match(
    call("capabilities").canvas.investigations.instruments,
    /domain.*range/,
  );
  const first = inspect().suggested.instruments;
  const read = (v) => inspectInstruments(original, plot, v);
  assert.equal(read(first).items[0].label, "power");
  assert.equal(read(first).items[1].label, "18 W");
  assert.equal(read(first).items.at(-2).label, "50 W");
  assert.equal(read(first).items.at(-1).label, "Pass");
  const scale = { source: power, domain: [0, 64], range: [100, 0] };
  const rect = {
    kind: "rect",
    x: 0,
    y: 0,
    width: scale,
    height: 20,
    color: { source: current, domain: [0, 4], range: ["#000000", "#ffffff"] },
  };
  const custom = {
    ...first,
    marks: [rect, ...first.marks],
    inputs: { [input]: 16 },
  };
  assert.deepEqual(
    new Set(instrumentReferences(custom)),
    new Set([input, current, power, constraint]),
  );
  for (const mark of [
    { kind: "script", x: 1, y: 1 },
    { ...rect, kind: ["rect"] },
    { ...rect, onClick: "run" },
    { ...rect, color: "url(#gradient)" },
    { ...rect, width: -1 },
    { ...rect, width: { ...scale, source: "absent" } },
    { ...rect, width: { ...scale, domain: [1, 1] } },
    { ...rect, width: { ...scale, range: [0, -100] } },
    { ...rect, color: { source: power, pass: "#001122", fail: "#333333" } },
    { kind: "text", x: 1, y: 1, source: "missing" },
    { kind: "circle", x: 1, y: 1 },
    { kind: "text", x: 1, y: 2, showName: true, label: "abc" },
    { kind: "text", x: 1, y: 2, source: constraint, reference: 8 },
  ])
    assert.throws(() => request({ ...first, marks: [mark] }));
  for (const patch of [
    { marks: [] },
    { inputs: { [power]: 1 } },
    { inputs: [] },
    { sliders: [...first.sliders, ...first.sliders] },
    { sliders: [{ source: input, low: 2, high: 1 }] },
  ])
    assert.throws(() => request({ ...first, ...patch }));
  assert.equal(session.state, original);
  assistant.apply(request(custom).id);
  const saved = session.state;
  assert.equal(semanticKey(saved), semanticKey(original));
  const result = inspect({ limit: 1 });
  assert.deepEqual(result.study.instruments, custom);
  assert.equal(result.instruments.items[0].width, 50);
  assert.equal(result.instruments.items[0].color, "#808080");
  assert.equal(result.instruments.pagination.hasMore, true);
  assert.equal(
    inspect({ offset: 2, limit: 1 }).instruments.items[0].label,
    "32 W",
  );
  assert.equal(inspect().instruments.items.at(-1).label, "Fail");
  assert.equal(
    read({ ...custom, inputs: { [input]: 30 } }).sliders[0].outside,
    true,
  );
  assert.equal(read({ ...custom, inputs: { [input]: 30 } }).items[0].width, 0);
  const invalid = read({ ...custom, inputs: { [resistance]: 0 } });
  assert.equal(invalid.items[0], null);
  assert.equal(invalid.items[2].label, "Unavailable");
  const dial = instrumentLayer(original, plot, power, "Dial", first.width, 0);
  const v = { ...first, ...dial };
  validateInstruments(original, plot, v);
  const angle = (values) =>
    values.items.find((m) => m.angle !== undefined).angle;
  assert.ok(angle(read(v)) < angle(read({ ...v, inputs: { [input]: 16 } })));
  const reopened = (await decodeWorkspace(archive(session.native()))).page;
  assert.deepEqual(reopened.plots[0].study.instruments, custom);
  const bad = structuredClone(reopened);
  bad.plots[0].study.instruments.marks[0].style = "unsupported";
  assert.throws(() => validateWorkspaceData(bad, []));
  session.undo();
  assert.deepEqual(session.state, original);
  session.redo();
  assert.deepEqual(session.state, saved);
  assert.ok(session.write(power, "power = 0.5 * supply * current").ok);
  assert.equal(inspect().instruments.items[2].label, "16 W");
  assert.equal(inspect().instruments.items.at(-1).label, "Pass");
} finally {
  session.dispose();
}
console.log(
  "Live instrument scales, readouts, slider previews, constraint colors, native validation, agent review, Undo and recalculation pass.",
);
