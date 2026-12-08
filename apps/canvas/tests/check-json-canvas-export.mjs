import assert from "node:assert/strict";
import { bindLiveWorkspace, openHeadlessWorkspace } from "../src/headless.ts";
import { RegionSession } from "../src/regions/document.ts";

const session = new RegionSession();
const workspace = bindLiveWorkspace(session);
const empty = JSON.parse(workspace.exportJsonCanvas().text);
assert.deepEqual(empty, { nodes: [], edges: [] });
const add = (text, at) => {
  const id = session.create(at);
  assert.equal(session.write(id, text).ok, true);
  return id;
};
try {
  session.renameDocument("Pump: A/B");
  const equation = add("x := 2 mm", { x: -80.6, y: 99.4 });
  session.setEquationDisplay(equation, { width: 245 });
  const firstNote = add("Review assumption");
  const secondNote = add("Review assumption");
  const noteText =
    "Review 💡\n~~~\n![[picture.png]]\n<img src=https://example.test/image>";
  const markdown = add(noteText);
  const child = add("Model interior");
  session.makeModel(
    {
      id: "model-child",
      name: "Child",
      members: [child],
      inputs: [],
      outputs: [],
    },
    { x: 700, y: 300 },
  );
  const csv = session.importData("private.csv", "force [N]\n90", {
    x: 800,
    y: 100,
  });
  session.quantityFromCell(csv, 0, 0, "measured", "N", { x: 800, y: 250 });
  session.reference(
    "External source",
    { url: "https://example.test/source" },
    { x: 800, y: 400 },
  );
  session.branchValue(equation, "x := 3 mm");
  assert.equal(
    workspace.worksheet().regions.find((r) => r.id === equation).text,
    "x := 3 mm",
  );
  session.create(); // The unaccepted writing cursor must not enter the projection.

  const before = workspace.read();
  const native = workspace.export();
  const exported = workspace.exportJsonCanvas();
  const { nodes, edges } = JSON.parse(exported.text);
  assert.deepEqual(exported, workspace.exportJsonCanvas());
  assert.equal(exported.byteLength, Buffer.byteLength(exported.text));
  assert.equal(exported.filename, "Pump- A-B.canvas");
  assert.equal(exported.nodeCount, 4);
  assert.equal(exported.omittedRegionCount, 4);
  assert.deepEqual(edges, []);
  assert.deepEqual(
    nodes.map((n) => n.id),
    [equation, firstNote, secondNote, markdown].map((id) => `region:${id}`),
  );
  assert.deepEqual(nodes[0], {
    id: `region:${equation}`,
    type: "text",
    x: -81,
    y: 99,
    width: 245,
    height: 56,
    text: "~~~\nx := 2 mm\n~~~",
  });
  assert(
    nodes.every(
      ({ type, x, y, width, height, text }) =>
        type === "text" &&
        [x, y, width, height].every(Number.isSafeInteger) &&
        width > 0 &&
        height > 0 &&
        typeof text === "string",
    ),
  );
  assert(
    nodes[1].y + nodes[1].height < nodes[2].y,
    "flow cards do not overlap",
  );
  assert.equal(
    nodes[3].text,
    `~~~~\n${noteText}\n~~~~`,
    "authored Markdown is literal, even if it contains a fence",
  );
  assert.equal(workspace.read(), before);
  assert.equal(workspace.export(), native);
  await assert.rejects(openHeadlessWorkspace(exported.text), {
    code: "INVALID_WORKSPACE",
  });
} finally {
  workspace.dispose();
  session.dispose();
}

const large = new RegionSession({
  title: "Size limit",
  regions: Array.from({ length: 150 }, (_, i) => ({
    id: `region-${i + 1}`,
    text: "漢".repeat(5000),
  })),
  origin: { x: 0, y: 0 },
  layout: {},
  contexts: [{ id: "original", label: "Original", base: {}, overrides: {} }],
  active: "original",
  plots: [],
});
const oversized = bindLiveWorkspace(large);
try {
  const before = oversized.read();
  assert.throws(() => oversized.exportJsonCanvas(), /2 MiB file limit/);
  assert.equal(oversized.read(), before);
  assert.equal(large.canUndo, false);
} finally {
  oversized.dispose();
  large.dispose();
}
console.log(
  "JSON Canvas export: standard nodes and edges, literal text, authored geometry, native isolation, and size limit pass.",
);
