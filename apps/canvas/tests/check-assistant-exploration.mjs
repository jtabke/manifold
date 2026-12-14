import assert from "node:assert/strict";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { RegionSession } from "../src/regions/document.ts";
import {
  activeExploration,
  explorationRange,
} from "../src/regions/assistantExploration.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
try {
  const [supply, resistance, current, power, check, width, thermal, gap] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
    "width = 3 mm",
    "thermal = 25 degC",
    "ratio = 1 V / (supply - 16 V)",
    "area = width * width",
    "delta = thermal - 10 degC",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const plot = session.addPlot(power, supply);
  session.createModelFromPlot(plot, { name: "Heater" });
  const doc = session.document;
  assistant.begin("sweep", "read-only");
  const inspect = (exploration) =>
    assistant.tool("sweep", "inspect_canvas", { exploration }).exploration;
  assert.match(
    assistant.tool("sweep", "capabilities", {}).canvas.exploration,
    /inspect_canvas.*trial\.rows.*attention\.workspaceStyle/,
  );
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties.exploration;
  assert.deepEqual(schema.required, ["input", "low", "high"]);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.value.type, "number");
  assert.equal(schema.properties.reference.type, "number");
  const tools = canvasTools(() => {}, { permissions: "read-only" });
  assert.deepEqual(
    tools.find((t) => t.name === "inspect_canvas").parameters.properties
      .exploration,
    schema,
  );
  const request = { input: supply, low: 12, high: 20, unit: "V", step: 0.5 };
  const preview = inspect(request);
  assert.equal(preview.documentId, doc.id);
  assert.equal(preview.current, 12);
  assert.equal(preview.unit, "V");
  assert.equal(preview.response.output, power);
  assert.equal(preview.response.unit, "W");
  assert.equal(preview.response.points.length, 81);
  assert.deepEqual(preview.response.points[0], {
    x: 12,
    y: 18,
    limit: 24,
    pass: true,
  });
  assert.deepEqual(preview.response.points.at(-1), {
    x: 20,
    y: 50,
    limit: 24,
    pass: false,
  });
  assert.equal(
    inspect({ ...request, output: current }).response.points.at(-1).y,
    2.5,
  );
  const discontinuous = inspect({ ...request, output: gap }).response.points;
  assert.equal(discontinuous[40].x, 16);
  assert.equal(discontinuous[40].y, undefined);
  assert.equal(discontinuous[80].y, 0.25);
  // A held reference may predate a change to the slider bounds. The trial
  // itself must lie in range, and can fall between the 81 sampled points.
  const focused = { ...request, value: 16, reference: 10, output: power };
  const { trial } = inspect(focused);
  assert.equal(trial.value, 16);
  assert.equal(trial.reference, 10);
  assert.deepEqual(
    trial.rows.map((r) => r.id),
    [current, power, check, gap],
  );
  const effect = (id) => trial.rows.find((r) => r.id === id);
  assert.equal(effect(power).current.value, "18 W");
  assert.equal(effect(power).trial.value, "32 W");
  assert.equal(effect(power).reference.value, "12.5 W");
  assert.deepEqual(effect(check).trial, {
    value: "32 W",
    pass: false,
    margin: "8 W over",
  });
  assert.equal(effect(check).reference.pass, true);
  assert.equal(effect(check).current.margin, "6 W margin");
  assert.equal(effect(gap).trial.value, "Unresolved");
  assert.match(effect(gap).trial.error, /zero/i);
  const offGrid = inspect({ ...request, value: 12.04 }).trial;
  assert.equal(
    offGrid.rows.find((r) => r.id === current).trial.value,
    "1.505 A",
  );
  assert.ok(!("reference" in offGrid.rows[0]));
  assert.equal(inspect({ ...request, reference: 0 }).trial.value, 12);
  const portion = assistant.tool("sweep", "inspect_canvas", {
    exploration: focused,
    offset: 1,
    limit: 2,
  }).exploration.trial;
  assert.deepEqual(portion.rows, trial.rows.slice(1, 3));
  assert.deepEqual(portion.pagination, {
    offset: 1,
    limit: 2,
    total: 4,
    hasMore: true,
  });
  const mm = inspect({ input: width, low: 4, high: 9, step: 0.1, unit: "mm" });
  assert.equal(mm.start, 4);
  assert.equal(mm.current, 3);
  const scaled = explorationRange(session.state, mm);
  assert.equal(scaled.range.low, 0.004);
  assert.equal(scaled.range.step, 0.0001);
  assert.deepEqual(
    activeExploration(session.state, width, 0.007, scaled.range),
    { input: width, unit: "mm", low: 4, high: 9, value: 7, step: 0.1 },
  );
  const widthTrial = activeExploration(
    session.state,
    width,
    0.007,
    scaled.range,
    { reference: 0.003 },
  );
  assert.equal(widthTrial.focus, true);
  assert.equal(widthTrial.reference, 3);
  assert.equal(
    inspect({
      input: width,
      low: 4,
      high: 9,
      value: 7,
      reference: 3,
      unit: "mm",
    }).trial.rows[0].trial.value,
    "0.000049 m²",
  );
  const temp = inspect({
    input: thermal,
    low: 20,
    high: 50,
    step: 1,
    unit: "°C",
  });
  assert.equal(explorationRange(session.state, temp).range.low, 293.15);
  const tempTrial = activeExploration(
    session.state,
    thermal,
    302.15,
    explorationRange(session.state, temp).range,
    { output: temp.response.output, reference: 283.15 },
  );
  assert.equal(tempTrial.value, 29);
  assert.equal(tempTrial.reference, 10);
  assert.equal(tempTrial.output, temp.response.output);
  const { focus, ...tempRange } = tempTrial;
  assert.ok(focus);
  assert.equal(inspect(tempRange).trial.rows[0].trial.value, "19 K");
  for (const override of [
    { value: NaN },
    { value: "14" },
    { value: 11.9 },
    { value: 20.1 },
    { reference: "12" },
    { reference: Infinity },
    { reference: null },
    { focus: true },
    { input: "gone" },
    { input: power },
    { input: check },
    { low: "12" },
    { low: NaN },
    { high: Infinity },
    { high: 11 },
    { high: 12 },
    { step: 0 },
    { step: "1" },
    { step: -1 },
    { step: 12 },
    { step: 1e-80 },
    { output: resistance },
    { output: "missing" },
    { unit: "mV" },
    { accept: true },
    { run: true },
  ]) {
    assert.throws(() => inspect({ ...request, ...override }));
  }
  assert.equal(session.document, doc);
  assistant.end("sweep");
  const mcp = createMcpCanvas(
    session,
    { read: () => ({}) },
    {
      inspect: () => ({
        workspaceStyle: "focus",
        exploration: activeExploration(
          session.state,
          supply,
          16,
          explorationRange(session.state, request).range,
          { output: power, reference: 10 },
        ),
      }),
    },
    { scope: "read" },
  );
  try {
    const read = (exploration) =>
      mcp.call("read", "inspect_canvas", { exploration });
    assert.deepEqual((await read(request)).exploration, preview);
    const { attention } = await mcp.call("focus", "inspect_canvas", {});
    assert.equal(attention.workspaceStyle, "focus");
    const { focus: active, ...view } = attention.exploration;
    assert.equal(active, true);
    assert.deepEqual(view, focused);
    assert.deepEqual((await read(view)).exploration.trial, trial);
    await assert.rejects(read({ ...request, value: 21 }));
    await assert.rejects(read({ ...request, reference: "10 V" }));
    await assert.rejects(read({ ...request, high: 10 }));
    await assert.rejects(read({ ...request, apply: true }));
    assert.equal(session.document, doc);
  } finally {
    mcp.close();
  }
} finally {
  assistant.close();
  session.dispose();
}
console.log(
  "Agent exploration samples and Focus trials verified through built-in and MCP reads, including exact values, references, units, check margins, pagination and no mutations.",
);
