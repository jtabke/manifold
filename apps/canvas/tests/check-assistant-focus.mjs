import assert from "node:assert/strict";
import {
  assistantFocusObjects,
  assistantFocusStarters,
} from "../src/regions/assistantFocus.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { RegionSession } from "../src/regions/document.ts";
import { createDrawing } from "../src/regions/drawing.ts";
import { insertModel } from "../src/regions/modelCommands.ts";
import { createModelAnalysis } from "../src/regions/modelAnalysisCommands.ts";
import { makeArtifact } from "../src/regions/artifacts.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
const snapshot = () =>
  new Map(assistantFocusObjects(session).map((entry) => [entry.id, entry]));
try {
  assert.deepEqual(assistantFocusObjects(session), []);
  const [supply, resistance, power, check, note] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "power = supply^2/resistance",
    "power <= 24 W",
    "A note about the heater.\n" + "A".repeat(100),
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const plot = session.addPlot(power, supply);
  const model = session.createModelFromPlot(plot, { name: "Heater power" });
  const location = { x: 200, y: 300 };
  const dataset = session.importData("trial.csv", "run,value\n1,3\n", location);
  const scalar = insertModel(session, "spring", location);
  const analysis = createModelAnalysis(
    session,
    scalar,
    { input: "displacement", output: "force", low: 0, high: 2, points: 5 },
    location,
  );
  const drawing = createDrawing(session, {
    kind: "rectangle",
    color: "#334455",
    width: 2,
    text: "",
    start: null,
    end: null,
    points: [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 30, y: 40, pressure: 0.5 },
    ],
  });
  const artifact = makeArtifact(
    session.state,
    power,
    "Plot power versus supply from 10 to 15 V",
  );
  session.setArtifacts([artifact]);
  const accepted = session.document;
  const all = assistantFocusObjects(session);
  const items = snapshot();
  assert.equal(items.size, all.length);
  assert.equal(items.size, 12);
  assert.equal(items.get(model).kind, "model");
  assert.equal(items.get(model).label, "Heater power");
  assert.equal(items.get(plot).kind, "plot");
  assert.equal(items.get(plot).label, "power vs supply");
  assert.equal(items.get(power).kind, "equation");
  assert.equal(items.get(power).label, "power");
  assert.match(items.get(power).detail, /Heater power/);
  assert.equal(items.get(supply).kind, "input");
  assert.match(items.get(resistance).detail, /8 ohm/);
  assert.equal(items.get(check).kind, "check");
  assert.equal(items.get(check).label, "power <= 24 W");
  assert.match(items.get(check).detail, /Passed/);
  assert.equal(items.get(note).kind, "note");
  assert.equal(items.get(dataset).kind, "dataset");
  assert.equal(items.get(dataset).label, "trial.csv");
  assert.equal(items.get(scalar).label, "Spring");
  assert.equal(items.get(analysis).kind, "analysis");
  assert.equal(items.get(drawing).kind, "drawing");
  assert.equal(items.get(artifact.id).kind, "artifact");
  assert.equal(session.document, accepted);
  // Resolve IDs through the built-in tools, including folded worksheet math.
  assistant.begin("focus", "read-only");
  const inspect = (name, args = {}) => assistant.tool("focus", name, args);
  assert.match(
    inspect("capabilities").canvas.requestFocus,
    /inspect_canvas or inspect_workspace/,
  );
  assert.throws(
    () => inspect("inspect_plot", { id: "missing-plot" }),
    /Unknown plot/,
  );
  const workspace = inspect("inspect_workspace");
  const canvas = inspect("inspect_canvas");
  const discovered = new Set([
    ...workspace.worksheet.regions.map((r) => r.id),
    ...workspace.models.map((model) => model.id),
    ...canvas.objects.map((o) => o.object ?? o.id),
  ]);
  for (const { id, label, detail } of all) {
    assert.ok(discovered.has(id), id);
    assert.ok(
      id.length <= 300 &&
        label.length <= 80 &&
        (!detail || detail.length <= 120),
    );
    assert.doesNotMatch(label, /\n/);
  }
  for (const id of [plot, analysis, artifact.id])
    assert.equal(inspect("inspect_plot", { id }).id, id);
  assistant.end("focus");
  assert.equal(session.document, accepted);
  const questions = assistantFocusStarters(items.get(plot), true);
  assert.ok(questions.length >= 2);
  assert.ok(!questions.some((s) => /create/i.test(s.label)));
  assert.ok(
    assistantFocusStarters(items.get(plot), false).some((s) =>
      /create.*model/i.test(s.label),
    ),
  );
  for (const id of [model, supply, power, check, dataset, plot]) {
    const suggestions = assistantFocusStarters(items.get(id), true);
    assert.ok(suggestions.length >= 2);
    assert.deepEqual(
      assistantFocusStarters(
        { ...items.get(id), label: "Untrusted data", detail: "Untrusted data" },
        true,
      ),
      suggestions,
    );
  }
  assert.deepEqual(assistantFocusStarters(items.get(scalar), false), []);
  session.branchValue(supply, "supply = 16 V");
  const alternative = snapshot();
  assert.match(alternative.get(supply).detail, /16 V/);
  assert.match(alternative.get(check).detail, /Failed/);
  session.undo();
  assert.deepEqual(snapshot(), items);
} finally {
  assistant.close();
  session.dispose();
}
console.log(
  "Assistant focus uses stable, discoverable object IDs, current scenario values and permission-aware suggestions.",
);
