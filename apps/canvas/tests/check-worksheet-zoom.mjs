import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { RegionSession } from "../src/regions/document.ts";
import { project } from "../src/regions/worksheetProjection.ts";
import {
  worksheetZoomLinks,
  worksheetZoomLimit,
} from "../src/regions/worksheetZoom.ts";

const session = new RegionSession();
const add = (text) => {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
};
const read = (id) =>
  worksheetZoomLinks(session.state, project(session.state), id);
try {
  const x = add("x = 125 mm");
  const y = add("y = 2*x");
  const z = add("z = y + x + x");
  const check = add("x <= 10 mm");
  session.setEquationDisplay(y, { unit: "cm" });
  const assistant = createCanvasAssistant(session);
  assistant.begin("zoom");
  const call = (name, args = {}) => assistant.tool("zoom", name, args);
  const places = {
    [x]: { x: 100, y: 100 },
    [y]: { x: 300, y: 100 },
    [z]: { x: 200, y: 180 },
  };
  assert.equal(
    worksheetZoomLimit(session.state, places, () => true, x),
    164,
  );
  assert.equal(
    worksheetZoomLimit(session.state, places, (id) => id !== y, x),
    Infinity,
  );
  const before = session.document;
  assert.match(call("capabilities").canvas.xray, /inspect_canvas/);
  const upstream = read(z);
  assert.equal(upstream.direction, "Inputs");
  assert.deepEqual(
    upstream.links.map((item) => [item.id, item.value]),
    [
      [y, "25 cm"],
      [x, "125 mm"],
    ],
  );
  const downstream = read(x);
  assert.equal(downstream.direction, "Drives");
  assert.deepEqual(
    downstream.links.map((item) => item.id),
    [y, z, check],
  );
  assert.equal(downstream.links.find((item) => item.id === check).pass, false);
  for (const [id, detail] of [
    [z, upstream],
    [x, downstream],
  ]) {
    const { rows } = call("inspect_canvas", { xray: { id } }).xray;
    for (const link of detail.links) {
      const row = rows.find((r) => r.direct && r.id === link.id);
      assert.equal(row.value, link.value);
      assert.equal(row.pass, link.pass);
    }
  }
  assert.throws(() => call("inspect_canvas", { xray: { id: "unknown" } }));
  assert.equal(session.document, before);
  session.write(x, "x = 5 mm");
  assert.equal(read(x).links.find((item) => item.id === check).pass, true);
  assert.equal(read(z).links.find((item) => item.id === x).value, "5 mm");
  session.undo();
  assert.deepEqual(read(z), upstream);
  add("x = 8 mm");
  assert.equal(read(z), undefined);
} finally {
  session.dispose();
}
console.log(
  "Zoom links follow the current projection, authored units and direct inspector relationships.",
);
