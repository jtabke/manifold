import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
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
const prepare = (...edits) =>
  call("prepare_edit", {
    explanation: "Edit the original input and fold the source behind the plot.",
    batch: { expectedDocumentId: session.document.id, edits },
  });
try {
  const schema = mcpTools.find((tool) => tool.name === "inspect_canvas")
    .inputSchema.properties.inspector;
  assert.deepEqual(schema.required, ["id"]);
  assert.equal(schema.additionalProperties, false);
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
    ],
  );
  assert.equal(panel.source.value, "9 m");
  assert.equal(inspect(b, { limit: 1 }).pagination.hasMore, true);
  assert.deepEqual(
    inspect(b, { offset: 1, limit: 1 }).related,
    panel.related.slice(1, 2),
  );
  assert.deepEqual(
    inspect(plot).related.map((item) => item.id),
    [x, b, limit],
  );
  for (const inspector of [
    null,
    {},
    { id: "" },
    { id: note },
    { id: "nonexistent" },
    { id: 123 },
    { id: x, edit: "untrusted" },
  ])
    assert.throws(() => call("inspect_canvas", { inspector }));
  assert.equal(session.document, original);
  const proposal = prepare(
    { operation: "updateEquation", region: x, text: "x = 4 m" },
    { operation: "setPlotMathFolded", plot, folded: true },
  );
  assert.equal(inspect(plot).folded, false);
  assistant.apply(proposal.id);
  assert.equal(inspect(plot).folded, true);
  assert.equal(inspect(b).source.value, "12 m");
  assert.equal(
    inspect(plot).related.find((item) => item.id === limit).pass,
    false,
  );
  session.undo();
  assert.deepEqual(inspect(b), panel);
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
  assert.deepEqual(
    inspect(model).related.map((item) => item.id),
    [x, b, limit],
  );
  assert.equal(inspect(model).related[1].value, "9 m");
  session.undo();
  assert.throws(() => inspect(model));
  session.write(a, "a = missing*x");
  assert.equal(inspect(b).source.value, "Unavailable");
  assert.equal(inspect(limit).source.pass, null);
  console.log(
    "Inspector supports agent discovery, direct links, live folded plots and models, unresolved checks, validation, preview and Undo.",
  );
} finally {
  assistant.end("details");
  assistant.close();
  session.dispose();
}
