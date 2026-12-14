import assert from "node:assert/strict";
import {
  activateTab,
  closeTab,
  firstTab,
  restoreTabs,
  withCurrent,
} from "../src/regions/canvasTabs.ts";
import { RegionSession } from "../src/regions/document.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";

const s = new RegionSession();
const [x, y] = ["x = 4 m", "y = x*2"].map((text) => {
  const id = s.create();
  assert.ok(s.write(id, text).ok);
  return id;
});
const model = "model-drive";
s.createWorksheetModel({
  id: model,
  name: "Drive",
  members: [x, y],
  inputs: [x],
  outputs: [y],
  presentation: { folded: true },
});
const z = s.create();
assert.ok(s.write(z, "z = 3*y").ok);
const receiver = "model-receiver";
s.createWorksheetModel({
  id: receiver,
  name: "Receiver",
  members: [z],
  inputs: [y],
  outputs: [z],
});
const initial = firstTab();
const camera = { x: -22, y: 130, zoom: 0.85 };
const root = withCurrent(initial, {
  camera,
  selection: [model],
  history: [],
  cameras: {},
});
const detail = {
  ...root.items[0],
  id: "detail",
  name: "Drive",
  scope: model,
  selected: y,
  selection: [x, y],
};
const tabs = { ...root, compare: detail.id, items: [...root.items, detail] };
const swapped = activateTab(tabs, "detail");
assert.equal(swapped.compare, root.active);
assert.deepEqual(closeTab(swapped, detail.id), { ...root, compare: undefined });
assert.deepEqual(closeTab(root, root.active), root);
assert.throws(() => activateTab(tabs, "unknown"));
const restore = (raw) =>
  restoreTabs(
    raw,
    (id) => id === undefined || id === model,
    new Set([model, x, y]),
  );
assert.equal(restore(tabs).items[1].selected, y);
const more = Array.from({ length: 20 }, (_, i) => ({
  ...detail,
  id: "canvas-" + i,
}));
assert.equal(
  restore({ ...tabs, items: [...tabs.items, ...more] }).items.length,
  tabs.items.length + 20,
);
assert.equal(restore({ ...tabs, active: "missing" }), undefined);
assert.equal(
  restore({
    ...tabs,
    items: [...root.items, { ...detail, camera: { ...camera, zoom: 999 } }],
  }).compare,
  undefined,
);
assert.equal(
  restore({ ...tabs, items: [...root.items, { ...detail, scope: "missing" }] })
    .items.length,
  1,
);
const board = {
  ...root.items[0],
  id: "dashboard",
  name: "Dashboard",
  dashboard: [receiver, model],
};
const withBoard = { ...tabs, items: [...tabs.items, board] };
assert.equal(activateTab(withBoard, board.id).compare, undefined);
assert.deepEqual(
  restore({
    ...withBoard,
    items: [{ ...board, dashboard: [model, "missing", model] }],
    active: board.id,
  }).items[0].dashboard,
  [model],
);
const inspect = () => ({ tabs: withBoard });
const assistant = createCanvasAssistant(s, inspect);
const mcp = createMcpCanvas(
  s,
  { read: () => ({}) },
  { inspect },
  { scope: "read" },
);
assistant.begin("compare");
const read = (args) => assistant.tool("compare", "inspect_canvas", args);
try {
  const doc = s.document;
  assert.match(assistant.tool("compare", "capabilities").canvas.tabs, /tabIds/);
  assert.equal(
    mcpTools.find((t) => t.name === "inspect_canvas").inputSchema.properties
      .tabIds.maxItems,
    2,
  );
  const discovery = await mcp.call("read", "inspect_canvas", {});
  assert.equal(discovery.attention.tabs.compare, detail.id);
  const boardRequest = { tabIds: [board.id] };
  const boardRead = await mcp.call("read", "inspect_canvas", boardRequest);
  assert.deepEqual(read(boardRequest).tabViews, boardRead.tabViews);
  assert.deepEqual(boardRead.tabViews[0].dashboard, [receiver, model]);
  assert.deepEqual(boardRead.tabViews[0].objectIds, [receiver, model]);
  assert.deepEqual(boardRead.tabViews[0].connections, [
    { from: model, to: receiver, source: y, target: z },
  ]);
  assert.deepEqual(
    read({ ...boardRequest, offset: 1 }).tabViews[0].connections,
    [],
  );
  assert.throws(() => read({ ...boardRequest, dashboard: [] }));
  const request = { tabIds: [root.active, detail.id] };
  const { tabViews } = await mcp.call("read", "inspect_canvas", request);
  assert.deepEqual(read(request).tabViews, tabViews);
  assert.deepEqual(tabViews[0].camera, camera);
  assert.ok(tabViews[0].objectIds.includes(model));
  assert.ok(!tabViews[0].objectIds.includes(x));
  assert.deepEqual(tabViews[1].objectIds, [x, y]);
  assert.deepEqual(read({ ...request, limit: 1 }).tabViews[1].objectIds, [x]);
  for (const tabIds of [
    [],
    ["missing"],
    [detail.id, detail.id],
    [detail.id, root.active, "third"],
    [null],
    ["detail", 5],
    "detail",
  ]) {
    assert.throws(() => read({ tabIds }));
  }
  assert.throws(() => read({ tabIds: ["detail"], activate: true }));
  assert.equal(s.document, doc);
} finally {
  assistant.end("compare");
  assistant.close();
  mcp.close();
  s.dispose();
}
console.log(
  "Personal canvas tab navigation, restore and read-only MCP comparison passed.",
);
