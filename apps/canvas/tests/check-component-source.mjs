import assert from "node:assert/strict";
import * as f from "@manifold/foundation";
import { calculate, same } from "../src/notebook/math.ts";
import { scientificQuantity } from "../src/notebook/scientific.ts";
import { RegionSession } from "../src/regions/document.ts";
import { canvasSchemas } from "../src/regions/canvasSchemas.ts";
import {
  applyModelConnection,
  applyInstanceUpdate,
  insertModel,
  instantiateModel,
  modelReference,
  publishModel,
  reviewInstanceUpdate,
  reviewModelCsv,
  reviewModelConnection,
  setModelInput,
} from "../src/regions/modelCommands.ts";
import {
  componentSource,
  prefixComponentRows,
} from "../src/regions/componentSource.ts";

const session = new RegionSession();
const at = { x: 0, y: 0 };

function compare(source, prefix) {
  const rows = prefixComponentRows(source, prefix);
  const solved = calculate(rows);
  assert.deepEqual([...solved.errors], []);
  for (const { id } of source.outputs) {
    const result = f.project(
      session.document,
      modelReference(session.document, source.instance, f.modelPort(id)),
      canvasSchemas,
      session.foundation.resources(),
    );
    assert.equal(result.status, "resolved", result.reason);
    const scalar = result.projection.value;
    const expected = scientificQuantity(scalar.value, scalar.unit);
    const observed = solved.values.get(solved.statements.get(id).name);
    assert(same(observed.dimension, expected.dimension));
    assert.equal(observed.value, expected.value);
  }
  return rows;
}

const spring = insertModel(session, "spring", at);
setModelInput(session, spring, "stiffness", 17);
compare(componentSource(session, spring), "Left");
const scale = insertModel(session, "scale", at);
const connect = (instance) =>
  applyModelConnection(
    session,
    reviewModelConnection(
      session,
      scale,
      "load",
      modelReference(session.document, instance, f.modelPort("force")),
    ),
  );
connect(spring);
const snapshot = componentSource(session, scale);
compare(snapshot, "Gear");
setModelInput(session, spring, "displacement", 3);
const load = (source) =>
  source.inputs.find((input) => input.id === "load").value;
assert.equal(load(snapshot), 34);
assert.equal(load(componentSource(session, scale)), 51);

const source = {
  rows: [
    { id: "current", text: "A = 3 A", mathVersion: 3 },
    { id: "peak", text: "peak = max(A + 1 A, 2 A)", mathVersion: 3 },
    { id: "gain", text: "x = 4" },
    { id: "force", text: "F = (2x + 1e-3) * (1 N)" },
    { id: "period", text: "interval = 20 ms", mathVersion: 2 },
  ],
  inputs: ["current", "gain", "period"],
  outputs: ["peak", "force", "period"],
};
const definition = publishModel(session, "Actuator", source);
const actuator = instantiateModel(
  session,
  modelReference(session.document, definition),
  at,
);
setModelInput(session, actuator, "current", 9);
const captured = componentSource(session, actuator);
const rows = compare(captured, "e3");
assert.equal(rows[1].text, "e3_peak = max(e3_A + 1 A, 2 A)");
assert.equal(rows[3].text, "e3_F = (2 e3_x + 1e-3) * (1 N)");
assert.equal(rows[4].text, "e3_interval = 20 ms");
assert.throws(() => prefixComponentRows(captured, "bad-name"), /prefix/);

const csv = session.importData("gain.csv", "gain\n7\n", at);
applyModelConnection(
  session,
  reviewModelCsv(session, actuator, "gain", csv, 0, 0, "1"),
);
const measured = componentSource(session, actuator);
assert.equal(compare(measured, "Measured")[2].text, "Measured_x = 7");

connect(actuator);
publishModel(
  session,
  "Changed units",
  {
    ...source,
    rows: source.rows.map((row) =>
      row.id === "force" ? { ...row, text: "F = 5 m" } : row,
    ),
  },
  definition,
);
assert.deepEqual(
  componentSource(session, actuator),
  measured,
  "Use the pinned definition.",
);
applyInstanceUpdate(session, reviewInstanceUpdate(session, actuator));
assert.throws(() => componentSource(session, scale), /Cannot resolve Load/);
console.log(
  "Worksheet components preserve projected values, units, pinned source and variable identity.",
);
