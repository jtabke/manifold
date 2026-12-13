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
    /inspect_canvas/,
  );
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties.exploration;
  assert.deepEqual(schema.required, ["input", "low", "high"]);
  assert.equal(schema.additionalProperties, false);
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
  const temp = inspect({
    input: thermal,
    low: 20,
    high: 50,
    step: 1,
    unit: "°C",
  });
  assert.equal(explorationRange(session.state, temp).range.low, 293.15);
  for (const override of [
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
    { inspect: () => ({}) },
    { scope: "read" },
  );
  try {
    const read = (exploration) =>
      mcp.call("read", "inspect_canvas", { exploration });
    assert.deepEqual((await read(request)).exploration, preview);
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
  "Agent exploration samples verified through built-in and MCP reads, with units, limits, validation and no mutations.",
);
