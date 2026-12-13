import assert from "node:assert/strict";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { RegionSession, semanticKey } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import {
  MODEL_EXTERIORS,
  MODEL_ICONS,
  MODEL_SHAPES,
} from "../src/regions/models.ts";
import { exteriorNeedsSource } from "../src/regions/modelExteriorView.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
assistant.begin("appearance");
const call = (name, args = {}) => assistant.tool("appearance", name, args);
const inspect = () => call("inspect_canvas").worksheetModels[0];
const batch = (...edits) => ({
  expectedDocumentId: session.document.id,
  edits,
});
const propose = (...edits) =>
  call("prepare_edit", {
    explanation: "Show the response on the folded card.",
    batch: batch(...edits),
  });
const sources = (model, kind, options = {}) =>
  call("inspect_canvas", { exteriorSources: { model, kind }, ...options })
    .exteriorSources;
const operation = "setWorksheetModelAppearance";
const style = (model, fields) => ({ operation, model, ...fields });
const row = (as, text) => ({ operation: "createEquation", as, text });
try {
  const discovery = call("capabilities");
  assert.match(discovery.canvas.modelAppearance, /setWorksheetModelAppearance/);
  assert.deepEqual(
    discovery.canvas.modelExteriors.map((v) => v.kind),
    MODEL_EXTERIORS,
  );
  const schema = discovery.editSchema.properties.edits.items.oneOf.find(
    (s) => s.properties.operation.const === operation,
  );
  assert.deepEqual(schema.required, ["operation", "model"]);
  assert.deepEqual(schema.properties.icon.enum, MODEL_ICONS);
  assert.deepEqual(schema.properties.shape.enum, MODEL_SHAPES);
  const [linked, standalone] = schema.properties.exterior.oneOf;
  assert.deepEqual(linked.required, ["kind", "source"]);
  assert.deepEqual(
    linked.properties.kind.enum,
    MODEL_EXTERIORS.filter(exteriorNeedsSource),
  );
  assert.deepEqual(
    standalone.properties.kind.enum,
    MODEL_EXTERIORS.filter((kind) => !exteriorNeedsSource(kind)),
  );
  const query = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties.exteriorSources;
  assert.deepEqual(query.properties.kind.enum, linked.properties.kind.enum);
  assert.equal(query.additionalProperties, false);

  const initial = session.state;
  const pending = propose(
    row("x", "x = 3 m"),
    row("a", "a = 2*x"),
    row("y", "y = a+x"),
    row("check", "y <= 8 m"),
    { operation: "createPlot", input: "$x", output: "$y", as: "plot" },
    {
      operation: "createWorksheetModel",
      name: "Length",
      as: "length",
      members: ["$x", "$a", "$y", "$check", "$plot"],
      inputs: ["$x"],
      outputs: ["$a", "$y"],
      folded: true,
    },
    style("$length", {
      exterior: { kind: "response", source: "$plot" },
      primaryOutput: "$y",
      exploreInput: "$x",
      icon: "scale",
      shape: "frame",
    }),
    { operation: "organizeWorkspace" },
  );
  assert.equal(pending.status, "pending");
  assert.equal(session.state, initial);
  const proposed = pending.diff.canvas.worksheetModels[0].after;
  assert.equal(proposed.appearance.exterior.kind, "response");
  assistant.apply(pending.id);
  const model = inspect(),
    id = model.id;
  const [x, a, y, check, plot] = model.members;
  assert.deepEqual(model, proposed);
  assert.deepEqual(model.checks, [{ id: check, pass: false }]);
  assert.equal(model.folded, true);
  assert.equal(model.primaryOutput, y);
  assert.deepEqual(model.appearance, {
    exterior: { kind: "response", source: plot },
    sourceAvailable: true,
    primaryOutput: y,
    exploreInput: x,
    icon: "scale",
    shape: "frame",
  });
  assert.equal(session.artifacts.length, 0);
  assert.equal(session.foundation.evidence().size, 0);
  const saved = await decodeWorkspace(archive(session.native()));
  assert.deepEqual(saved.page.models, session.state.models);
  session.undo();
  assert.deepEqual(session.state, initial);
  session.redo();
  assert.deepEqual(inspect(), model);
  const accepted = session.document;
  const first = sources(id, "equation", { limit: 1 });
  assert.deepEqual(first.pagination, {
    offset: 0,
    limit: 1,
    total: 3,
    hasMore: true,
  });
  assert.equal(first.items[0].id, a);
  assert.equal(sources(id, "equation", { offset: 1, limit: 1 }).items[0].id, y);
  assert.equal(sources(id, "response").items[0].id, plot);
  assert.equal(sources(id, "artifact").items[0].id, plot);
  for (const args of [
    null,
    { model: y, kind: "response" },
    { model: id, kind: "results" },
    { model: id, kind: "response", extra: true },
    {},
  ])
    assert.throws(() => call("inspect_canvas", { exteriorSources: args }));
  const good = style(id, { exterior: { kind: "diagram" } });
  for (const invalid of [
    {},
    { model: x, icon: "clock" },
    { shape: "circle" },
    { icon: "unknown" },
    { primaryOutput: x },
    { exploreInput: y },
    { exterior: "response" },
    { exterior: { kind: "unknown" } },
    { exterior: { kind: "results", source: y } },
    { exterior: { kind: "response" } },
    { exterior: { kind: "response", source: y } },
    { exterior: { kind: "equation", source: check } },
    { exterior: { kind: "artifact", source: "$future" } },
    { exterior: { kind: "parameters", run: true } },
    { folded: false },
  ])
    assert.throws(
      () => propose(good, style(id, invalid)),
      Error,
      JSON.stringify(invalid),
    );
  assert.throws(() => propose({ operation: "deletePlot", plot }), /exterior/);
  assert.equal(session.document, accepted);
  const change = propose(good);
  assert.deepEqual(change.diff.canvas.worksheetModels[0].before, model);
  const stale = propose(style(id, { shape: "band" }));
  assistant.apply(change.id);
  assert.throws(() => assistant.apply(stale.id), /stale/);
  assert.equal(inspect().appearance.exterior.kind, "diagram");
  session.undo();
  assistant.end("appearance");
  assistant.begin("appearance", "direct-edits");
  const meaning = semanticKey(session.state);
  for (const kind of MODEL_EXTERIORS) {
    const exterior = exteriorNeedsSource(kind)
      ? { kind, source: kind === "equation" ? y : plot }
      : { kind };
    assert.equal(
      propose(style(id, { exterior, primaryOutput: null, exploreInput: null }))
        .status,
      "applied",
    );
    const updated = inspect();
    assert.equal(updated.folded, true);
    assert.equal(updated.primaryOutput, a);
    assert.equal(updated.appearance.primaryOutput, null);
    assert.equal(updated.appearance.exploreInput, null);
    assert.deepEqual(updated.appearance.exterior, exterior);
    assert.equal(semanticKey(session.state), meaning);
    session.undo();
    assert.deepEqual(inspect(), model);
  }
  assistant.end("appearance");
  const mcp = createMcpCanvas(
    session,
    { read: () => ({}) },
    { inspect: () => ({}) },
    { scope: "edit" },
  );
  try {
    const read = await mcp.call("read", "inspect_canvas", {
      exteriorSources: { model: id, kind: "response" },
    });
    assert.equal(read.exteriorSources.items[0].id, plot);
    const applied = await mcp.call("edit", "edit_canvas", {
      expectedSessionId: mcp.state().sessionId,
      operationId: "compact-card",
      batch: batch(style(id, { exterior: { kind: "parameters" } })),
    });
    assert.equal(applied.documentId, session.document.id);
    assert.equal(
      (await mcp.call("read", "inspect_canvas", {})).worksheetModels[0]
        .appearance.exterior.kind,
      "parameters",
    );
    session.undo();
    assert.deepEqual(session.state.models, saved.page.models);
  } finally {
    mcp.close();
  }
  console.log(
    "Model appearance agent schemas, source selection, aliases, guarded edits, serialization, Undo and live MCP passed.",
  );
} finally {
  assistant.close();
  session.dispose();
}
