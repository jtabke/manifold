import assert from "node:assert/strict";
import { bindLiveWorkspace } from "../src/headless.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { proposalImpact } from "../src/regions/proposalImpact.ts";
import { RegionSession } from "../src/regions/document.ts";

const session = new RegionSession();
const workspace = bindLiveWorkspace(session);
const assistant = createCanvasAssistant(session);
try {
  const model = workspace.createModel("spring", workspace.read().id);
  const equation = (text) =>
    workspace.createEquation(text, workspace.read().id);
  const x = equation("x := 2 mm");
  const f = equation("F = (10 N/mm)*x");
  const check = equation("F <= 30 N");
  const current = session.document;
  assistant.begin("review");
  const propose = (...edits) =>
    assistant.tool("review", "prepare_edit", {
      explanation: "Review the spring",
      batch: { expectedDocumentId: current.id, edits },
    });
  const preview = propose(
    {
      operation: "createNote",
      text: "Assume a linear spring",
      at: { x: 300, y: 400 },
    },
    { operation: "setModelInput", model, input: "displacement", value: 3 },
  );
  const changes = assistantReviewChanges(preview);
  assert.equal(changes.length, 2);
  const [spring, note] = changes;
  assert.equal(spring.id, model);
  assert.equal(spring.input, "displacement");
  assert.equal(spring.before, "Displacement 2 mm");
  assert.equal(spring.after, "Displacement 3 mm");
  assert.equal(note.before, null);
  assert.equal(note.after, "Assume a linear spring");
  assert.deepEqual(note.at, { x: 300, y: 400 });
  const change = propose({
    operation: "updateEquation",
    region: x,
    text: "x := 4 mm",
  });
  assert.deepEqual(
    assistantReviewChanges(change).map((c) => [c.id, c.before, c.after]),
    [
      [x, "x := 2 mm", "x := 4 mm"],
      [f, "20 N", "40 N"],
      [check, "Passes", "Fails"],
    ],
  );
  const plotAt = { x: 570, y: 200 },
    markAt = { x: 420, y: 380 };
  const create = propose(
    { operation: "createPlot", input: x, output: f, at: plotAt, as: "curve" },
    { operation: "setPlotMathFolded", plot: "$curve", folded: true },
    {
      operation: "createDrawing",
      at: markAt,
      mark: {
        kind: "rectangle",
        color: "#3366aa",
        width: 2,
        points: [
          { x: 0, y: 0, pressure: 1 },
          { x: 50, y: 60, pressure: 1 },
        ],
        text: "",
        start: null,
        end: null,
      },
    },
  );
  const additions = assistantReviewChanges(create, (id) =>
    new Map([
      [x, "x"],
      [f, "F"],
    ]).get(id),
  );
  assert.equal(additions.length, 2);
  const plot = additions.find((c) => c.kind === "plot");
  const drawing = additions.find((c) => c.kind === "drawing");
  assert.equal(plot.label, "F vs x");
  assert.equal(plot.before, null);
  assert.match(plot.after, /Math folded/);
  assert.deepEqual(plot.at, plotAt);
  assert.equal(drawing.id, create.diff.canvas.drawings[0].id);
  assert.deepEqual(drawing.at, markAt);
  assert.equal(session.document, current);
  assistant.end("review");
  assistant.apply(create.id);
  assistant.begin("review2");
  const proposeNext = (...edits) =>
    assistant.tool("review2", "prepare_edit", {
      explanation: "Review the diagram",
      batch: { expectedDocumentId: session.document.id, edits },
    });
  const [remove] = assistantReviewChanges(
    proposeNext({ operation: "deleteDrawing", drawing: drawing.id }),
  );
  assert.equal(remove.id, drawing.id);
  assert.equal(remove.after, null);
  assert.deepEqual(remove.previousAt, markAt);
  const [move] = assistantReviewChanges(
    proposeNext({
      operation: "placeObjects",
      placements: [
        {
          id: create.diff.canvas.drawings[0].after.view,
          at: { x: 630, y: 170 },
        },
      ],
    }),
  );
  assert.equal(move.id, drawing.id);
  assert.equal(move.before, "(420, 380)");
  assert.equal(move.after, "(630, 170)");
  const folded = proposeNext({
    operation: "createModelFromPlot",
    plot: plot.id,
    name: "Force response",
    at: { x: 370, y: 160 },
  });
  const card = assistantReviewChanges(folded).find((c) => c.kind === "model");
  assert.equal(card.id, folded.diff.canvas.worksheetModels[0].id);
  assert.equal(card.label, "Force response");
  assert.match(card.after, /Folded.*response/);
  assert.deepEqual(card.at, { x: 370, y: 160 });
  assistant.end("review2");
  assistant.apply(folded.id);
  const offset = equation("offset = 3 mm");
  const gain = equation("gain = 12 N/mm");
  const other = equation("load = gain*(offset - 3 mm)");
  const otherPlot = session.addPlot(other, offset);
  session.setPlotMathFolded(otherPlot, true);
  session.setResultDisplayUnit(f, "kg*m/s^2");
  assistant.begin("impact");
  const accepted = session.document;
  const impact = (...edits) => {
    const proposal = assistant.tool("impact", "prepare_edit", {
      explanation: "Review folded plots",
      batch: { expectedDocumentId: accepted.id, edits },
    });
    const candidate = assistant.preview(proposal.id);
    const rows = proposalImpact(session.state, candidate, proposal.diff);
    assert.deepEqual(proposal.impact, rows);
    const existing = new Set(assistantReviewChanges(proposal).map((c) => c.id));
    assert.ok(rows.every((row) => row.effect && !existing.has(row.id)));
    assert.equal(session.document, accepted);
    return rows;
  };
  const adjust = { operation: "updateEquation", region: x, text: "x := 4 mm" };
  const effects = impact(adjust);
  assert.deepEqual(
    effects.map((c) => [c.id, c.kind, c.label]),
    [
      [plot.id, "plot", "F vs x"],
      [card.id, "worksheet model", "Force response"],
    ],
  );
  for (const effect of effects) {
    assert.equal(effect.before, "F 20 kg*m/s^2 · 1 check met");
    assert.equal(effect.after, "F 40 kg*m/s^2 · 1 failed");
  }
  assert.deepEqual(
    impact({
      operation: "updateEquation",
      region: offset,
      text: "offset = 4 mm",
    }).map((c) => c.id),
    [otherPlot],
  );
  assert.ok(
    !impact(adjust, {
      operation: "setPlotMathFolded",
      plot: plot.id,
      folded: false,
    }).some((c) => c.id === plot.id),
  );
  // Both responses are zero at the active offset, but the slope changes.
  const [slope] = impact({
    operation: "updateEquation",
    region: gain,
    text: "gain = 17 N/mm",
  });
  assert.equal(slope.id, otherPlot);
  assert.equal(slope.before, "gain = 12 N/mm");
  assert.equal(slope.after, "gain = 17 N/mm");
  const [brokenCheck] = impact({
    operation: "updateEquation",
    region: check,
    text: "F <= missing_limit",
  });
  assert.equal(brokenCheck.id, plot.id);
  assert.match(brokenCheck.after, /1 unresolved/);
  assistant.end("impact");
  // A long design history must not hide Keep for a compatible proposal.
  for (let i = 1; i <= 16; i++) session.saveScenario("Design " + i, []);
  assistant.begin("many");
  const proposal = assistant.tool("many", "prepare_edit", {
    explanation: "Keep a larger displacement as a separate design",
    batch: { expectedDocumentId: session.document.id, edits: [adjust] },
  });
  assert.equal(proposal.canSaveScenario, true);
  const saved = assistant.keepScenario(proposal.id, "Longer");
  assert.equal(session.state.contexts.at(-1).id, saved);
  assert.equal(session.state.active, "original");
  assistant.end("many");
} finally {
  assistant.close();
  workspace.dispose();
  session.dispose();
}
console.log(
  "Canvas review projects immutable proposals, unit-aware impacts through folded plots and models, unresolved checks, drawings and placements.",
);
