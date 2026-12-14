import assert from "node:assert/strict";
import { heater } from "./visualization-fixture.mjs";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { semanticKey } from "../src/regions/document.ts";
import { worksheetDeletionReferences } from "../src/regions/deletionReferences.ts";
import { scenarioSeries } from "../src/regions/scenarioSeries.ts";
import {
  assistantFocusObjects,
  assistantFocusStarters,
} from "../src/regions/assistantFocus.ts";

const { session: s, id, dataset, power, resistance } = heater();
const extra = s.create();
s.write(extra, "reserve = 4 V");
const mcp = createMcpCanvas(
  s,
  { read: () => ({}), settle: async () => {}, finish: () => true },
  { inspect: () => ({}) },
  { scope: "edit" },
);
const a = createCanvasAssistant(s);
try {
  const before = s.state;
  const call = (tool, args = {}) => mcp.call(crypto.randomUUID(), tool, args);
  const read = async (source, options = {}) =>
    (await call("inspect_canvas", { investigation: source, ...options }))
      .investigation;
  const batch = (...edits) => ({ expectedDocumentId: s.document.id, edits });
  const edit = (...edits) =>
    call("edit_canvas", {
      operationId: crypto.randomUUID(),
      expectedSessionId: mcp.state().sessionId,
      batch: batch(...edits),
    });
  const set = (source, study) => ({
    operation: "setInvestigation",
    source,
    study,
  });
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema;
  assert.deepEqual(
    schema,
    canvasTools(() => {}).find((t) => t.name === "inspect_canvas").parameters,
  );
  assert.equal(schema.properties.investigation.type, "string");
  const cap = await call("capabilities");
  const op = cap.editSchema.properties.edits.items.oneOf.find(
    (e) => e.properties.operation.const === "setInvestigation",
  );
  assert.equal(op.properties.study.anyOf.length, 3);
  assert.match(cap.canvas.investigations.workflow, /saveScenario/);
  const { suggested } = await read(id);
  const surface = { ...suggested.surface, point: [16, 8] };
  const instruments = {
    ...suggested.instruments,
    sliders: [
      ...suggested.instruments.sliders,
      { source: extra, low: 0, high: 10 },
    ],
  };
  const study = { surface, instruments };
  const csv = { ...(await read(dataset)).suggested, selectedRows: [2, 4] };
  await assert.rejects(read(power));
  for (const invalid of [
    set(id, {}),
    set(id, csv),
    set(dataset, study),
    set(power, null),
    set(id, { ...study, script: "run" }),
    set(id, {
      surface,
      instruments: { ...instruments, inputs: { [resistance]: 5 } },
    }),
  ]) {
    await assert.rejects(edit(set(dataset, csv), invalid));
    assert.equal(s.state, before);
  }
  a.begin("view", "read-only");
  assert.throws(
    () =>
      a.tool("view", "prepare_edit", {
        explanation: "Pin data.",
        batch: batch(set(dataset, csv)),
      }),
    /Read-only/,
  );
  a.end("view");
  await edit(set(dataset, csv), set(id, study));
  assert.equal(semanticKey(s.state), semanticKey(before));
  const found = await read(id);
  assert.deepEqual(found.surface.selected, {
    x: 16,
    y: 8,
    value: 32,
    pass: false,
  });
  assert.equal(found.instruments.items[1].label, "32 W");
  assert.equal(found.instruments.items.at(-1).label, "Fail");
  assert.deepEqual(found.study, study);
  assert.equal(found.keepInputs.length, 2);
  const data = await read(dataset, { offset: 1, limit: 1 });
  assert.equal(data.csv.selected.items[0].row, 4);
  assert.deepEqual(data.plots, [id]);
  for (const key of [id, dataset]) {
    const focus = assistantFocusObjects(s).find((f) => f.id === key);
    assert.equal(
      assistantFocusStarters(focus, true)[0].label,
      "Explain this selection",
    );
  }
  assert.ok(
    worksheetDeletionReferences(s.state, [], new Set([extra])).some(
      (b) => b.id === id,
    ),
  );
  const saved = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(saved.plots[0].study, study);
  const bad = structuredClone(saved);
  bad.plots[0].study.instruments.sliders.at(-1).source = "missing";
  assert.throws(() => validateWorkspaceData(bad, []));
  await edit({
    operation: "saveScenario",
    name: "From probe",
    inputs: found.keepInputs,
  });
  assert.equal(s.state.active, "original");
  assert.equal(
    scenarioSeries(s.state, s.state.plots[0])[0].values.at(-1).value,
    32,
  );
  s.undo();
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  assert.deepEqual((await read(id)).study, study);
  await edit(set(id, null), set(dataset, null));
  assert.equal((await read(id)).study, null);
  assert.equal((await read(dataset)).study, null);
} finally {
  a.close();
  mcp.close();
  s.dispose();
}
console.log(
  "Investigation discovery, scoped reads, MCP atomic edits, shared inputs, selection focus, deletion guards and native round-trip pass.",
);
