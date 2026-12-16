import assert from "node:assert/strict";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { RegionSession } from "../src/regions/document.ts";

const session = new RegionSession();
const [x, a, b, result, limit, other] = [
  "x = 3 m",
  "a = 2*x",
  "b = x+x",
  "total = a+b+x",
  "total <= 9 m",
  "other = 4*x",
].map((line) => {
  const id = session.create();
  assert.ok(session.write(id, line).ok);
  return id;
});
const plot = session.addPlot(result, x);
session.setScene((scene) => ({
  ...scene,
  groups: [
    {
      id: "group-inputs",
      name: "Drivers",
      layout: "stack",
      members: [x, a],
      collapsed: true,
    },
  ],
}));
const assistant = createCanvasAssistant(session);
assistant.begin("lens");
const call = (name, args = {}) => assistant.tool("lens", name, args);
const lens = (id, direction = "both", options = {}) =>
  call("inspect_canvas", { xray: { id, direction }, ...options }).xray;
try {
  const schema = mcpTools.find((tool) => tool.name === "inspect_canvas")
    .inputSchema.properties.xray;
  assert.deepEqual(schema.properties.direction.enum, [
    "upstream",
    "both",
    "downstream",
  ]);
  assert.match(call("capabilities").canvas.xray, /relationship lens/);
  const original = session.document;
  const upstream = lens(result, "upstream");
  assert.deepEqual(new Set(upstream.sources), new Set([a, b, x]));
  assert.equal(upstream.rows.length, 3);
  const shared = upstream.rows.find((row) => row.id === x);
  assert.equal(shared.level, -2);
  assert.equal(shared.shared, true);
  assert.deepEqual(shared.group, { id: "group-inputs", name: "Drivers" });
  assert.deepEqual(upstream.rows.find((row) => row.id === b).sources, [x]);
  const downstream = lens(result, "downstream");
  assert.deepEqual(downstream.sources, []);
  assert.deepEqual(
    downstream.rows.map((row) => row.id),
    [limit, plot],
  );
  assert.equal(downstream.rows[0].pass, false);
  assert.deepEqual(downstream.rows[1].sources, [result]);
  const both = lens(result);
  assert.equal(both.rows.length, 5);
  assert.ok(!both.rows.some((row) => row.id === other));
  assert.deepEqual(
    new Set(both.rows.find((row) => row.id === plot).sources),
    new Set([x, result]),
  );
  const page = lens(result, "both", { offset: 1, limit: 2 });
  assert.deepEqual(page.rows, both.rows.slice(1, 3));
  assert.equal(page.pagination.hasMore, true);
  assert.ok(lens(shared.id).rows.some((row) => row.id === other));
  assert.throws(() => lens(result, "either"));
  assert.throws(() => lens("missing"));
  assert.throws(() => lens(plot));
  assert.equal(session.document, original);
  session.write(a, "a = total");
  const cycle = lens(result);
  assert.ok(cycle.error);
  assert.equal(cycle.rows.filter((row) => row.id === a).length, 1);
  assert.ok(!cycle.rows.some((row) => row.id === result));
  console.log(
    "Relationship lens: paged graph, folded group, diamond, direction, sibling isolation, cycle and validation passed.",
  );
} finally {
  assistant.end("lens");
  assistant.close();
  session.dispose();
}
