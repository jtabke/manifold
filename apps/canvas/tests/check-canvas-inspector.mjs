import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { canvasXray } from "../src/regions/canvasXray.ts";
import { project } from "../src/regions/worksheetProjection.ts";
import { RegionSession } from "../src/regions/document.ts";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";

const session = new RegionSession();
const add = (text) => {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
};
const x = add("x = 3 m"),
  a = add("a = 2*x"),
  b = add("b = a + x"),
  limit = add("b <= 9 m"),
  note = add("Study notes");
const plot = session.addPlot(b, x);
const assistant = createCanvasAssistant(session);
assistant.begin("details");
const call = (name, args = {}) => assistant.tool("details", name, args);
const inspect = (id, options = {}) =>
  call("inspect_canvas", { inspector: { id }, ...options }).inspector;
const xray = (id, options = {}) =>
  call("inspect_canvas", { xray: { id }, ...options }).xray;
const prepare = (...edits) =>
  call("prepare_edit", {
    explanation: "Edit the original input and fold the source behind the plot.",
    batch: { expectedDocumentId: session.document.id, edits },
  });
try {
  const schemas = mcpTools.find((tool) => tool.name === "inspect_canvas")
    .inputSchema.properties;
  for (const schema of [schemas.inspector, schemas.xray]) {
    assert.deepEqual(schema.required, ["id"]);
    assert.equal(schema.additionalProperties, false);
  }
  assert.match(call("capabilities").canvas.xray, /inspect_canvas.*xray\.rows/);
  assert.match(call("capabilities").canvas.inspector, /inspect_canvas/);
  const original = session.document;
  assert.equal(inspect(x).source.value, "3 m");
  assert.deepEqual(
    inspect(x).related.map((item) => item.id),
    [a, b],
  );
  assert.equal(inspect(a).kind, "equation");
  assert.equal(inspect(limit).source.pass, true);
  const panel = inspect(b);
  assert.deepEqual(
    panel.related.map((item) => [item.id, item.relation]),
    [
      [a, "input"],
      [x, "input"],
      [limit, "check"],
      [plot, "consumer"],
    ],
  );
  assert.match(
    call("capabilities").canvas.inspector,
    /governing inputs.*margin/,
  );
  assert.equal(panel.source.value, "9 m");
  assert.equal(panel.source.text, "b = a + x");
  assert.equal(panel.source.quantity.value, 9);
  assert.equal(panel.related[0].direct, true);
  assert.equal(panel.related[1].governing, true);
  assert.equal(panel.related[1].explorable, true);
  assert.equal(panel.related[2].margin.quantity.value, 0);
  assert.equal(inspect(a).related.find((r) => r.id === limit).direct, false);
  assert.equal(inspect(b, { limit: 1 }).pagination.hasMore, true);
  assert.deepEqual(
    inspect(b, { offset: 1, limit: 1 }).related,
    panel.related.slice(1, 2),
  );
  assert.deepEqual(
    inspect(plot).related.map((item) => item.id),
    [x, b, limit],
  );
  const trace = xray(plot);
  assert.equal(trace.id, plot);
  assert.equal(trace.context, session.state.active);
  assert.equal(trace.rows.find((row) => row.id === a).role, "equation");
  assert.equal(trace.rows.find((row) => row.id === a).direct, false);
  assert.equal(trace.rows.find((row) => row.id === limit).pass, true);
  assert.equal(xray(x).rows.find((row) => row.id === plot).role, "plot");
  const portion = xray(plot, { offset: 1, limit: 2 });
  assert.deepEqual(portion.rows, trace.rows.slice(1, 3));
  assert.deepEqual(portion.pagination, {
    offset: 1,
    limit: 2,
    total: trace.rows.length,
    hasMore: true,
  });
  assert.equal(
    xray(plot, { offset: trace.rows.length }).pagination.hasMore,
    false,
  );
  assert.throws(() => xray(x, { limit: 101 }));
  for (const inspector of [
    null,
    {},
    { id: "" },
    { id: note },
    { id: "nonexistent" },
    { id: 123 },
    { id: x, edit: "untrusted" },
  ]) {
    assert.throws(() => call("inspect_canvas", { inspector }));
    assert.throws(() => call("inspect_canvas", { xray: inspector }));
  }
  assert.equal(session.document, original);
  const proposal = prepare(
    { operation: "updateEquation", region: x, text: "x = 4 m" },
    { operation: "setPlotMathFolded", plot, folded: true },
  );
  assert.equal(inspect(plot).folded, false);
  assert.deepEqual(xray(plot), trace);
  assistant.apply(proposal.id);
  assert.equal(inspect(plot).folded, true);
  const folded = xray(plot);
  assert.equal(folded.rows.find((row) => row.id === a).value, "8 m");
  assert.equal(folded.rows.find((row) => row.id === limit).pass, false);
  assert.equal(inspect(b).source.value, "12 m");
  assert.equal(inspect(limit).source.margin.quantity.value, -3);
  assert.equal(
    inspect(plot).related.find((item) => item.id === limit).pass,
    false,
  );
  session.undo();
  assert.deepEqual(inspect(b), panel);
  assert.deepEqual(xray(plot), trace);
  const modelProposal = prepare({
    operation: "createWorksheetModel",
    name: "Span",
    members: [x, a, b, limit, plot],
    inputs: [x],
    outputs: [b],
    folded: true,
  });
  assistant.apply(modelProposal.id);
  const model = session.state.models[0].id;
  assert.equal(inspect(model).folded, true);
  assert.equal(xray(model).rows.find((row) => row.id === b).role, "output");
  assert.deepEqual(
    inspect(model).related.map((item) => item.id),
    [x, b, limit],
  );
  assert.equal(inspect(model).related[1].value, "9 m");
  session.undo();
  assert.throws(() => inspect(model));
  assert.throws(() => xray(model));
  session.write(a, "a = missing*x");
  assert.equal(inspect(b).source.value, "Unavailable");
  assert.equal(inspect(limit).source.pass, null);
  assert.equal(inspect(limit).source.margin, null);
  assert.equal(xray(limit).pass, null);
  session.undo();
  const y = add("y = b / 2");
  const driver = inspect(y).related.find((r) => r.id === x);
  assert.equal(driver.direct, false);
  assert.equal(driver.governing, true);
  assert.equal(
    inspect(add("y > 4.5 m")).source.margin.text,
    "At excluded boundary",
  );
  assert.equal(inspect(add("y >= 5 m")).source.margin.quantity.value, -0.5);
  assert.equal(inspect(add("y < 4.50001 m")).source.pass, true);
  add("temp = 35 degC");
  assert.equal(
    inspect(add("temp <= 40 degC")).source.margin.text,
    "5 K margin",
  );

  console.log(
    "Inspector and X-ray support agent discovery, paged links, live folded plots and models, unresolved checks, validation, preview and Undo.",
  );
} finally {
  assistant.end("details");
  assistant.close();
  session.dispose();
}

{
  const s = new RegionSession();
  const add = (text) => {
    const id = s.create();
    assert.ok(s.write(id, text).ok);
    return id;
  };
  const look = (id) => canvasXray(s.state, project(s.state), id);
  try {
    const density = add("density = 210 Wh/kg");
    const doubled = add("doubled = 2*density");
    assert.equal(look(density).value, "210 Wh/kg");
    assert.equal(
      look(doubled).rows.find((r) => r.id === density).value,
      "210 Wh/kg",
    );
    const width = add("width = 3 m"),
      height = add("height = 7 m"),
      scale = add("scale = 2"),
      span = add("span = scale*width"),
      extent = add("extent = span + width"),
      cap = add("extent <= 9 m"),
      fit = add("span < height"),
      unrelated = add("depth = 2*height");
    s.setResultDisplayUnit(span, "cm");
    const plot = s.addPlot(extent, width);
    s.setPlotMathFolded(plot, true);
    s.setInvestigation(plot, {
      space: {
        variables: [{ id: width, low: 2, high: 4, steps: 3 }],
        requirements: [fit, cap],
        objective: { id: extent, mode: "max" },
        cases: [],
        selected: 2,
      },
    });
    const original = s.document;
    const chart = look(plot);
    const find = (row) => chart.rows.find((r) => r.id === row);
    assert.equal(find(width).role, "input");
    assert.equal(find(width).direct, true);
    assert.equal(find(scale).direct, false);
    assert.equal(find(span).role, "equation");
    assert.equal(find(span).value, "600 cm");
    assert.equal(find(extent).role, "output");
    // The selected study point fails. X-ray reads the active worksheet.
    assert.equal(find(fit).pass, true);
    assert.equal(find(cap).pass, true);
    assert.equal(find(height).role, "input");
    assert.equal(find(unrelated), undefined);
    assert.equal(new Set(chart.rows.map((r) => r.id)).size, chart.rows.length);
    const affected = look(scale).rows;
    assert.equal(affected.find((r) => r.id === span).direct, true);
    assert.equal(affected.find((r) => r.id === extent).role, "consumer");
    assert.equal(affected.find((r) => r.id === cap).direct, false);
    assert.equal(affected.find((r) => r.id === plot).role, "plot");
    assert.equal(affected.find((r) => r.id === plot).direct, false);
    assert.ok(!affected.some((r) => r.id === width || r.id === height));
    assert.equal(look(fit).rows.find((r) => r.id === scale).role, "input");
    assert.equal(look("missing"), undefined);
    assert.equal(s.document, original);
    s.createWorksheetModel({
      id: "model-geometry",
      name: "Geometry",
      members: [width, scale, span, extent, cap, fit, plot],
      inputs: [width, scale, height],
      outputs: [extent],
      presentation: { folded: true },
    });
    const model = look("model-geometry");
    assert.equal(model.kind, "model");
    assert.equal(model.rows.find((r) => r.id === extent).role, "output");
    assert.equal(model.rows.find((r) => r.id === cap).pass, true);
    assert.ok(!model.rows.some((r) => r.id === unrelated));
    s.undo();
    s.write(span, "span = extent");
    const cycle = look(span);
    assert.ok(cycle.error);
    assert.ok(!cycle.rows.some((r) => r.id === span));
    assert.equal(cycle.rows.find((r) => r.id === cap).pass, null);
    s.undo();
    const duplicate = add("scale = 42");
    const broken = look(extent);
    assert.ok(broken.error);
    assert.ok(!broken.rows.some((r) => r.id === scale || r.id === duplicate));
  } finally {
    s.dispose();
  }
}
