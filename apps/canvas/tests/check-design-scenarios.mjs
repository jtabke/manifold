import assert from "node:assert/strict";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import {
  candidateDrivers,
  driverValue,
} from "../src/regions/candidateDrivers.ts";
import { previewValues } from "../src/regions/exploration.ts";

const drivers = new RegionSession();
try {
  const data = drivers.importData("measured.csv", "loss [W]\n2", {
    x: 0,
    y: 0,
  });
  drivers.quantityFromCell(data, 0, 0, "loss", "W", { x: 50, y: 100 });
  const [limit, factor, supply, , demand, check] = [
    "limit = 0.025 kW",
    "factor = 0.9",
    "supply = 12 V",
    "unused = 100 W",
    "demand = supply^2 / (8 ohm) + loss",
    "demand <= limit * factor",
  ].map((text) => {
    const id = drivers.create();
    assert.ok(drivers.write(id, text).ok);
    return id;
  });
  const saved = drivers.saveScenario("Alternate limit", [
    { region: limit, text: "limit = 30 W" },
  ]);
  const page = drivers.state;
  assert.deepEqual(candidateDrivers(page, check), [
    { id: limit, label: "limit", unit: "kW" },
    { id: factor, label: "factor", unit: "" },
    { id: supply, label: "supply", unit: "V" },
  ]);
  assert.throws(() => candidateDrivers(page, demand), /constraint/);
  assert.throws(() => candidateDrivers(page, "missing"), /constraint/);
  assert.equal(driverValue(page, limit), "0.025 kW");
  assert.equal(driverValue(page, limit, saved), "0.03 kW");
  assert.equal(driverValue(page, limit, saved, 0), "0 kW");
  assert.equal(driverValue(page, limit, saved, 40), "0.04 kW");
  assert.equal(driverValue(page, "missing"), "Unresolved");
  const trial = previewValues(page, [{ input: supply, value: 16 }]);
  assert.equal(driverValue(trial, supply), "16 V");
  assert.equal(driverValue(page, supply), "12 V");
  assert.equal(drivers.state, page);
  assert.ok(drivers.write(check, "demand <= limit * factor + missing").ok);
  assert.ok(project(drivers.state).errors.has(check));
  assert.deepEqual(
    candidateDrivers(drivers.state, check),
    candidateDrivers(page, check),
  );
} finally {
  drivers.dispose();
}

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
try {
  const [volts, resistance, power, check] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "power = supply^2 / resistance",
    "power <= 24 W",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const reference = session.document;
  assistant.begin("design");
  const call = (name, args = {}) => assistant.tool("design", name, args);
  const propose = (...edits) =>
    call("prepare_edit", {
      explanation: "Compare heater options",
      batch: { expectedDocumentId: session.document.id, edits },
    });
  const inspect = (left, right, extra) =>
    call("inspect_canvas", { compareScenarios: { left, right }, ...extra })
      .comparison;
  const capabilities = call("capabilities");
  assert.match(capabilities.canvas.designScenarios, /compareScenarios/);
  for (const op of ["saveScenario", "selectScenario", "promoteScenario"])
    assert.ok(
      capabilities.editSchema.properties.edits.items.oneOf.some(
        (e) => e.properties.operation.const === op,
      ),
    );
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties.compareScenarios;
  assert.deepEqual(schema.required, ["left", "right"]);
  assert.deepEqual(
    canvasTools(() => {}).find((t) => t.name === "inspect_canvas").parameters
      .properties.compareScenarios,
    schema,
  );
  const update = {
    operation: "updateEquation",
    region: volts,
    text: "supply = 16 V",
  };
  const incompatible = propose({ ...update, text: "supply = 16 kg" });
  assert.equal(incompatible.canSaveScenario, undefined);
  assistant.dismiss(incompatible.id);
  const candidate = propose(update);
  assert.equal(candidate.canSaveScenario, true);
  assert.equal(
    project(assistant.preview(candidate.id)).solved.values.get("power").value,
    32,
  );
  assert.equal(Object.hasOwn(candidate, "preview"), false);
  assert.equal(session.document, reference);
  assert.deepEqual(candidate.diff.margins, [
    { id: check, before: "6 W margin", after: "8 W over" },
  ]);
  assert.throws(() => assistant.keepScenario(candidate.id, "  "));
  const high = assistant.keepScenario(candidate.id, "High voltage");
  assert.equal(assistant.preview(candidate.id), undefined);
  assert.equal(session.state.active, "original");
  assert.equal(
    assistant.proposals().find((p) => p.id === candidate.id).status,
    "saved",
  );
  assert.throws(() => assistant.apply(candidate.id));
  assert.throws(() => assistant.keepScenario(candidate.id, "Duplicate"));
  assert.equal(call("inspect_canvas").scenarios.at(-1).id, high);
  const first = inspect("original", high);
  assert.equal(first.rows.find((r) => r.id === volts).left.value, "12 V");
  assert.equal(first.rows.find((r) => r.id === check).right.margin, "8 W over");
  assert.equal(
    inspect("original", high, { limit: 1 }).pagination.hasMore,
    true,
  );
  assert.throws(() => inspect(high, high));
  assert.throws(() => inspect(high, "unknown"));
  const second = {
    operation: "saveScenario",
    name: "Efficient",
    inputs: [
      { region: volts, text: "supply = 13 V" },
      { region: resistance, text: "resistance = 10 ohm" },
    ],
  };
  const saved = session.document;
  for (const invalid of [
    { name: "high VOLTAGE" },
    { name: "" },
    { inputs: [second.inputs[0], second.inputs[0]] },
    { inputs: [{ region: power, text: "power = 3 W" }] },
    { inputs: [{ region: volts, text: "supply = 15 kg" }] },
    { inputs: [{ region: volts, text: "other = 15 V" }] },
    { inputs: [{ region: volts, text: "supply = 2 V", extra: 1 }] },
  ])
    assert.throws(() => propose({ ...second, ...invalid }));
  for (const op of ["promoteScenario", "selectScenario"])
    assert.throws(() => propose({ operation: op, scenario: "missing" }));
  assert.throws(() =>
    propose({ operation: "promoteScenario", scenario: "original" }),
  );
  assert.equal(session.document, saved);
  const scenario = propose(second);
  const alternative = scenario.diff.canvas.scenarios[0].id;
  assert.match(assistantReviewChanges(scenario)[0].after, /13 V/);
  assert.equal(session.document, saved);
  assistant.apply(scenario.id);
  assert.equal(session.state.active, "original");
  const pair = inspect(high, alternative);
  assert.equal(pair.rows.find((r) => r.id === power).right.value, "16.9 W");
  const portable = await decodeWorkspace(archive(session.native()));
  assert.deepEqual(portable.page.contexts, session.state.contexts);
  const read = createMcpCanvas(
    session,
    { read: () => ({}) },
    { inspect: () => ({}) },
    { scope: "read" },
  );
  try {
    const result = await read.call("read", "inspect_canvas", {
      compareScenarios: { left: high, right: alternative },
    });
    assert.deepEqual(result.comparison, pair);
    await assert.rejects(
      read.call("read", "inspect_canvas", {
        compareScenarios: { left: high, right: alternative, apply: true },
      }),
    );
  } finally {
    read.close();
  }
  assistant.apply(propose({ operation: "selectScenario", scenario: high }).id);
  assert.equal(session.state.active, high);
  const sameDesign = propose({ operation: "promoteScenario", scenario: high });
  assert.match(
    assistantReviewChanges(sameDesign).find((c) => c.id === "original").after,
    /Replace inputs.*supply = 16 V/,
  );
  assistant.dismiss(sameDesign.id);
  const earlier = session.state;
  const promote = propose({
    operation: "promoteScenario",
    scenario: alternative,
  });
  assert.equal(session.state, earlier);
  assistant.apply(promote.id);
  assert.equal(session.state.active, "original");
  assert.equal(project(session.state).solved.values.get("power").value, 16.9);
  assert.equal(
    project(session.state, high).solved.values.get("power").value,
    32,
  );
  session.undo();
  assert.deepEqual(session.state, earlier);
  session.redo();
  const mixed = propose(update, {
    operation: "createNote",
    text: "New assumption",
  });
  assert.equal(mixed.canSaveScenario, undefined);
  assert.throws(() => assistant.keepScenario(mixed.id, "Partial"));
  const stale = propose(update);
  assert.ok(session.write(volts, "supply = 14 V").ok);
  assert.equal(assistant.preview(stale.id), undefined);
  assert.throws(() => assistant.keepScenario(stale.id, "Stale"));
  assistant.end("design");
  assistant.begin("read", "read-only");
  assert.throws(
    () =>
      assistant.tool("read", "prepare_edit", {
        batch: { expectedDocumentId: session.document.id, edits: [second] },
        explanation: "Not allowed",
      }),
    /read-only/i,
  );
} finally {
  assistant.close();
  session.dispose();
}
console.log(
  "Design options preserve Original, agent permissions, input dimensions, review, marginal effects, native roundtrip, promotion and Undo.",
);
