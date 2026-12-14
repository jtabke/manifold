import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { bindLiveWorkspace } from "../src/headless.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { drawings } from "../src/regions/drawing.ts";
import { assistantObjectReference } from "../src/regions/assistantReferences.ts";

const session = new RegionSession(
  undefined,
  () => [],
  undefined,
  [],
  false,
  undefined,
  { artifactExecutor: null },
);
const workspace = bindLiveWorkspace(session);
const assistant = createCanvasAssistant(session);
try {
  const model = workspace.createModel("spring", workspace.read().id);
  const x = workspace.createEquation("x := 2 mm", workspace.read().id);
  const force = workspace.createEquation(
    "F = (10 N/mm)*x",
    workspace.read().id,
  );
  const initial = workspace.read();
  const original = workspace.export();
  assistant.begin("one");
  assert.throws(() => assistant.begin("two"), /already running/);
  const review = assistant.tool("one", "capabilities", {}).canvas.editReview;
  assert.match(review, /prepare_edit.*pending/);
  assert.match(review, /review\.changedIds.*review\.effectIds.*impact/);
  assert.match(
    review,
    /diff\.regions.*diff\.models.*diff\.canvas.*validation\.issues/,
  );
  assert.match(review, /Only the user can apply or dismiss/);
  const inspected = assistant.tool("one", "inspect_workspace", {});
  assert.equal(inspected.documentId, initial.id);
  const displacementReference = inspected.references.find(
    (reference) => reference.id === model && reference.input === "displacement",
  );
  assert.deepEqual(
    displacementReference,
    assistantObjectReference(model, "Spring → Displacement", "displacement"),
  );
  assert(
    inspected.references.some(
      (reference) => reference.id === x && reference.label === "x",
    ),
  );
  assert(Object.isFrozen(inspected.references));
  assert(Object.isFrozen(displacementReference));
  assert.equal(
    assistantObjectReference("object /?#", "Label", "input /?#").href,
    "manifold:object/object%20%2F%3F%23?input=input%20%2F%3F%23",
  );
  assert.equal(
    inspected.models[0].inputs.find((i) => i.id === "displacement").unit,
    "mm",
  );
  assert.throws(
    () => assistant.tool("other", "inspect_workspace", {}),
    /no longer active/,
  );
  for (const tool of ["apply", "compute", "bash", "export"])
    assert.throws(() => assistant.tool("one", tool, {}), /Unsupported/);
  const proposal = assistant.tool("one", "prepare_edit", {
    explanation: "Use 3 mm and revise the independent worksheet input.",
    batch: {
      expectedDocumentId: initial.id,
      edits: [
        { operation: "setModelInput", model, input: "displacement", value: 3 },
        { operation: "updateEquation", region: x, text: "x := 4 mm" },
        { operation: "createNote", text: "Assume a linear spring" },
      ],
    },
  });
  assert.equal(workspace.read(), initial);
  assert.equal(
    workspace.export(),
    original,
    "preparing neither accepts nor saves changes",
  );
  assert.equal(proposal.status, "pending");
  const inputChange = proposal.diff.regions.find((entry) => entry.id === x);
  assert.equal(inputChange.before.text, "x := 2 mm");
  assert.equal(inputChange.after.text, "x := 4 mm");
  assert.equal(proposal.diff.models[0].id, model);
  for (const tool of ["apply_proposal", "dismiss"])
    assert.throws(
      () => assistant.tool("one", tool, { id: proposal.id }),
      /Unsupported assistant tool/,
    );
  assert.throws(
    () =>
      assistant.tool("one", "prepare_edit", {
        explanation: "Skip review",
        batch: {
          expectedDocumentId: initial.id,
          edits: [{ operation: "createNote", text: "Must not publish" }],
        },
        apply: true,
      }),
    /Expected an explanation/,
  );
  assert.equal(assistant.proposals().length, 1);
  assert.equal(assistant.proposals()[0].status, "pending");
  assert.deepEqual(
    assistant.tool("one", "inspect_workspace", {}),
    inspected,
    "the highlighted review leaves the inspected document unchanged",
  );
  assert.equal(
    proposal.diff.models[0].after.inputs.find((i) => i.id === "displacement")
      .binding.value,
    3,
  );
  const created = proposal.diff.regions.find((r) => !r.before).id;
  assert.deepEqual(
    new Set(proposal.review.changedIds),
    new Set([x, model, created]),
  );
  assert.deepEqual(proposal.review.effectIds, [force]);
  assert.deepEqual(proposal.impact, []);
  assert(Object.isFrozen(proposal.review.effectIds));
  assert(proposal.validation.admitted);
  assistant.end("one");
  assert.throws(
    () => assistant.tool("one", "prepare_edit", {}),
    /no longer active/,
  );
  assistant.apply(proposal.id);
  assert.equal(workspace.read().sequence, initial.sequence + 1);
  assert.equal(
    workspace.describeModel(model).inputs.find((i) => i.id === "displacement")
      .binding.value,
    3,
  );
  assert(
    workspace.worksheet().regions.some((r) => r.id === created),
    "apply retains the reviewed creation identity",
  );
  assert.equal(
    workspace.worksheet().regions.find((r) => r.kind === "equation").quantity
      .value,
    40,
  );
  assert.equal(assistant.proposals()[0].status, "applied");
  assert.throws(() => assistant.apply(proposal.id), /already resolved/);
  workspace.undo(workspace.read().id);
  assert.equal(
    workspace.worksheet().regions.length,
    2,
    "one Undo removes the entire accepted proposal",
  );
  assert.equal(
    workspace.describeModel(model).inputs.find((i) => i.id === "displacement")
      .binding,
    null,
  );
  workspace.redo(workspace.read().id);
  assert(workspace.worksheet().regions.some((r) => r.id === created));

  assistant.begin("two");
  const accepted = assistant.tool("two", "inspect_workspace", {});
  assert.equal(accepted.documentId, workspace.read().id);
  assert.equal(
    accepted.worksheet.regions.find((entry) => entry.id === x).text,
    inputChange.after.text,
  );
  const payload = {
    explanation: "Update x",
    batch: {
      expectedDocumentId: workspace.read().id,
      edits: [{ operation: "updateEquation", region: x, text: "x := 9 mm" }],
    },
  };
  const stale = assistant.tool("two", "prepare_edit", payload);
  // Changing caller-owned arguments after review cannot change accepted commands.
  payload.batch.edits[0].text = "x := 100 mm";
  workspace.updateEquation(x, "x := 5 mm", workspace.read().id);
  const newer = workspace.read();
  assert.equal(
    assistant.proposals().find((p) => p.id === stale.id).status,
    "stale",
  );
  assert.throws(() => assistant.apply(stale.id), /stale/);
  assert.equal(workspace.read(), newer);
  assistant.dismiss(stale.id);
  assert.throws(() => assistant.apply(stale.id), /resolved/);

  const invalid = {
    explanation: "Invalid atomic batch",
    batch: {
      expectedDocumentId: workspace.read().id,
      edits: [
        { operation: "createNote", text: "Must not leak" },
        { operation: "setModelInput", model, input: "missing", value: 3 },
      ],
    },
  };
  assert.throws(() => assistant.tool("two", "prepare_edit", invalid));
  assert.equal(workspace.read(), newer, "invalid staging publishes nothing");
  assert.throws(() =>
    assistant.tool("two", "prepare_edit", {
      explanation: "stale",
      batch: {
        expectedDocumentId: initial.id,
        edits: [{ operation: "createNote", text: "no" }],
      },
    }),
  );
  const immutable = assistant.tool("two", "prepare_edit", {
    explanation: "New note",
    batch: {
      expectedDocumentId: workspace.read().id,
      edits: [{ operation: "createNote", text: "Exact reviewed note" }],
    },
  });
  assert(Object.isFrozen(immutable.diff));
  assistant.close();
  assert.throws(() => assistant.apply(immutable.id), /closed/);
  assert.throws(() => assistant.tool("two", "inspect_workspace", {}), /closed/);
  assert.equal(
    workspace.read(),
    newer,
    "closing the assistant preserves the live owner",
  );
  workspace.createNote("Human continues", workspace.read().id);
  const beforePrepare = workspace.read();
  assert.throws(() => session.prepare(async () => {}), /synchronous/);
  assert.equal(workspace.read(), beforePrepare);
  const canvasAssistant = createCanvasAssistant(session);
  try {
    canvasAssistant.begin("canvas");
    const page = canvasAssistant.tool("canvas", "inspect_canvas", { limit: 1 });
    assert.deepEqual(
      page.references.map((reference) => reference.id),
      page.objects.map((object) => object.id),
    );
    assert.equal(page.objects.length, 1);
    assert.equal(page.pagination.hasMore, true);
    assert.throws(() =>
      canvasAssistant.tool("canvas", "inspect_canvas", { limit: 101 }),
    );
    assert.throws(() =>
      canvasAssistant.tool("canvas", "inspect_canvas", {
        script: "not permitted",
      }),
    );
    const baseline = session.document;
    const output = workspace
      .worksheet()
      .regions.find((region) => region.text.startsWith("F =")).id;
    const mark = {
      kind: "rectangle",
      color: "#8b5cf6",
      width: 2,
      points: [
        { x: 0, y: 0, pressure: 1 },
        { x: 100, y: 60, pressure: 1 },
      ],
      text: "",
      start: null,
      end: null,
    };
    const proposal = canvasAssistant.tool("canvas", "prepare_edit", {
      explanation:
        "Draw a diagram, organize its members and add a response plot.",
      batch: {
        expectedDocumentId: baseline.id,
        edits: [
          {
            operation: "createDrawing",
            mark,
            at: { x: 600, y: 200 },
            as: "box",
          },
          {
            operation: "createDrawing",
            mark: { ...mark, kind: "text", text: "Spring diagram" },
            at: { x: 600, y: 300 },
            as: "label",
          },
          {
            operation: "createDrawing",
            mark: {
              ...mark,
              kind: "connector",
              start: { drawing: "$box", u: 0, v: 0.5 },
              end: { drawing: "$box", u: 1, v: 0.5 },
            },
            at: { x: 600, y: 200 },
            as: "wire",
          },
          {
            operation: "placeObjects",
            placements: [{ id: "$box", at: { x: 650, y: 200 } }],
          },
          {
            operation: "groupObjects",
            name: "Diagram",
            layout: "stack",
            members: ["$box", "$label", "$wire"],
          },
          {
            operation: "createAnalysis",
            model,
            input: "displacement",
            output: "force",
            low: 0,
            high: 5,
            points: 9,
            at: { x: 1100, y: 200 },
          },
          {
            operation: "createPlot",
            input: x,
            output,
            at: { x: 800, y: 200 },
            as: "response",
          },
        ],
      },
    });
    assert.equal(session.document, baseline);
    assert.equal(drawings(session.document).length, 0);
    assert.equal(proposal.diff.canvas.drawings.length, 3);
    assert.equal(proposal.diff.canvas.plots.length, 1);
    assert.equal(proposal.diff.canvas.analyses.length, 1);
    assert(proposal.diff.canvas.scene);
    const drawingId = proposal.diff.canvas.drawings.find(
      (change) => change.after.mark.kind === "rectangle",
    ).id;
    const plotId = proposal.diff.canvas.plots[0].id;
    mark.points[1].x = 999;
    canvasAssistant.apply(proposal.id);
    assert.equal(
      drawings(session.document).find((entry) => entry.id === drawingId).mark
        .points[1].x,
      100,
    );
    assert.equal(
      drawings(session.document).find((entry) => entry.id === drawingId).view.x,
      650,
    );
    const analysisId = canvasAssistant.tool("canvas", "inspect_canvas", {})
      .analyses[0].id;
    assert.equal(
      canvasAssistant.tool("canvas", "inspect_plot", { id: analysisId }).status,
      "ready",
    );
    assert.equal(session.scene.groups[0].members.length, 3);
    const connector = drawings(session.document).find(
      (entry) => entry.mark.kind === "connector",
    );
    assert.equal(connector.mark.start.target.item, drawingId);
    const plot = canvasAssistant.tool("canvas", "inspect_plot", { id: plotId });
    assert.equal(plot.status, "derived-not-checked");
    assert.equal(plot.points.length, 81);
    assert(Math.abs(plot.points[40].y - 50) < 1e-8);
    session.undo();
    assert.equal(drawings(session.document).length, 0);
    assert.equal(session.scene.groups.length, 0);
    assert.equal(session.state.plots.length, 0);
    session.redo();
    assert.equal(drawings(session.document).length, 3);
    const unchanged = session.document;
    for (const edits of [
      [
        {
          operation: "placeObjects",
          placements: [{ id: "unknown", at: { x: 0, y: 0 } }],
        },
      ],
      [
        {
          operation: "createDrawing",
          mark: { ...mark, color: "url(http://bad)" },
          at: { x: 0, y: 0 },
        },
      ],
      [
        { operation: "createNote", text: "Must not leak" },
        { operation: "ungroupObjects", group: "missing" },
      ],
    ])
      assert.throws(() =>
        canvasAssistant.tool("canvas", "prepare_edit", {
          explanation: "Reject invalid canvas edits",
          batch: { expectedDocumentId: unchanged.id, edits },
        }),
      );
    assert.equal(session.document, unchanged);
    const edit = canvasAssistant.tool("canvas", "prepare_edit", {
      explanation: "Revise and remove a drawing",
      batch: {
        expectedDocumentId: unchanged.id,
        edits: [
          { operation: "ungroupObjects", group: session.scene.groups[0].id },
          { operation: "updateDrawing", drawing: drawingId, mark },
          { operation: "deleteDrawing", drawing: drawingId },
        ],
      },
    });
    canvasAssistant.apply(edit.id);
    assert.equal(drawings(session.document).length, 2);
    assert.equal(
      drawings(session.document).find(
        (entry) => entry.mark.kind === "connector",
      ).mark.start,
      null,
    );
    // Explicit fixture computation is separate from assistant tools; reads must preserve its currency.
    await session.compute(session.document.views.get(analysisId).reference)
      .completion;
    const analysis = canvasAssistant.tool("canvas", "inspect_plot", {
      id: analysisId,
    });
    assert.equal(analysis.status, "current");
    assert.equal(analysis.receipt.outcome.output.body.points.length, 9);
    canvasAssistant.end("canvas");
    assert.equal(canvasAssistant.active("canvas"), false);
    assert.throws(
      () => canvasAssistant.tool("canvas", "inspect_canvas", {}),
      /no longer active/,
    );
  } finally {
    canvasAssistant.close();
  }
  const restricted = createCanvasAssistant(session);
  try {
    const baseline = session.native();
    const baselinePage = session.state;
    for (const requestId of [undefined, null, "", "x".repeat(101)]) {
      assert.throws(() => restricted.begin(requestId), /request ID/);
      assert.equal(restricted.active(requestId), false);
      for (const tool of ["inspect_workspace", "prepare_edit"])
        assert.throws(
          () => restricted.tool(requestId, tool, {}),
          /no longer active/,
          "unsolicited tools cannot acquire authority while the chat is idle",
        );
    }
    restricted.begin("read-only", "read-only");
    assert.equal(
      restricted.tool("read-only", "inspect_workspace", {}).documentId,
      session.document.id,
    );
    assert.throws(
      () => restricted.tool("read-only", "prepare_edit", {}),
      /Read-only/,
      "an untrusted companion cannot create a proposal in read-only mode",
    );
    assert.throws(
      () => restricted.setPermissions("reviewed-edits"),
      /Finish the current read-only request/,
      "a running read-only request cannot be promoted to edit access",
    );
    assert.equal(restricted.proposals().length, 0);
    assert.deepEqual(session.native(), baseline);
    restricted.end("read-only");
    restricted.begin("review", "reviewed-edits");
    const pending = restricted.tool("review", "prepare_edit", {
      explanation: "A note requiring explicit review",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [{ operation: "createNote", text: "Pending restricted note" }],
      },
    });
    restricted.end("review");
    restricted.setPermissions("read-only");
    assert.equal(restricted.proposals()[0].status, "dismissed");
    assert.throws(() => restricted.apply(pending.id), /Read-only/);
    assert.deepEqual(session.native(), baseline);
    restricted.setPermissions("reviewed-edits");
    assert.throws(
      () => restricted.apply(pending.id),
      /stale or already resolved/,
      "restoring edit access never revives a proposal revoked by read-only",
    );
    assert.deepEqual(session.native(), baseline);
    const note = (text, expectedDocumentId = session.document.id) => ({
      explanation: "Add a note",
      batch: { expectedDocumentId, edits: [{ operation: "createNote", text }] },
    });
    restricted.begin("before-grant", "reviewed-edits");
    assert.throws(
      () => restricted.setPermissions("direct-edits"),
      /Finish the current request/,
    );
    const held = restricted.tool(
      "before-grant",
      "prepare_edit",
      note("Older staged note"),
    );
    assert.equal(held.status, "pending");
    restricted.end("before-grant");
    restricted.setPermissions("direct-edits");
    assert.equal(
      restricted.proposals().at(-1).status,
      "pending",
      "a grant does not publish old proposals",
    );
    assert.deepEqual(session.native(), baseline);
    restricted.begin("direct");
    assert.throws(
      () =>
        restricted.tool(
          "direct",
          "prepare_edit",
          note("Wrong document", "stale"),
        ),
      /Canvas changed/,
    );
    const applied = restricted.tool(
      "direct",
      "prepare_edit",
      note("Direct note"),
    );
    assert.equal(applied.status, "applied");
    assert.equal(applied.appliedDocumentId, session.document.id);
    assert.ok(session.state.regions.some((r) => r.text === "Direct note"));
    assert.ok(
      !session.state.regions.some((r) => r.text === "Older staged note"),
    );
    restricted.setPermissions("reviewed-edits");
    assert.equal(
      restricted.tool("direct", "prepare_edit", note("After downgrade")).status,
      "pending",
    );
    assert.ok(!session.state.regions.some((r) => r.text === "After downgrade"));
    restricted.end("direct");
    assert.throws(
      () => restricted.tool("direct", "prepare_edit", note("Late edit")),
      /no longer active/,
    );
    session.undo();
    assert.deepEqual(
      session.state,
      baselinePage,
      "one Undo restores the pre-grant worksheet",
    );
  } finally {
    restricted.close();
  }
  const measurements = new RegionSession();
  const reviewer = createCanvasAssistant(measurements);
  try {
    const at = { x: 700, y: 150 };
    measurements.importData("bench.csv", "force [N],label\n20,A\n24,B", at);
    const power = measurements.create();
    measurements.write(power, "P = force*speed");
    measurements.write(measurements.create(), "speed = 3 m/s");
    reviewer.begin("source");
    const run = (tool, args = {}) => reviewer.tool("source", tool, args);
    const commands =
      run("capabilities").editSchema.properties.edits.items.oneOf;
    assert(
      commands.some(
        (c) => c.properties.operation.const === "defineMeasurement",
      ),
    );
    const baseline = run("inspect_canvas");
    const [{ id: dataset, rowCount }] = baseline.datasets;
    assert.equal(rowCount, 2);
    const source = run("inspect_canvas", {
      measurement: { dataset, row: 2 },
    }).measurement;
    assert.deepEqual(source.cells, [{ column: "force [N]", raw: "24" }]);
    assert.throws(() =>
      run("inspect_canvas", { measurement: { dataset, row: 0 } }),
    );
    const edit = {
      operation: "defineMeasurement",
      dataset,
      row: source.row,
      column: source.cells[0].column,
      name: "force",
      unit: "N",
      at: { x: 120, y: 300 },
    };
    const prepare = (...edits) =>
      run("prepare_edit", {
        explanation: "Use the force measured on row 2.",
        batch: { expectedDocumentId: baseline.documentId, edits },
      });
    for (const invalid of [
      { column: "unknown" },
      { column: "label" },
      { row: 3 },
      { row: "2" },
      { unit: "2*N" },
      { name: "speed" },
      { dataset: power },
      { raw: "99" },
    ]) {
      assert.throws(() =>
        prepare(
          { operation: "createNote", text: "rollback" },
          { ...edit, ...invalid },
        ),
      );
      assert.equal(measurements.document.id, baseline.documentId);
    }
    const proposal = prepare(edit);
    assert.equal(measurements.document.id, baseline.documentId);
    reviewer.apply(proposal.id);
    const added = run("inspect_canvas").objects.find((o) => o.measurement);
    assert.deepEqual(added.measurement, {
      dataset,
      row: 2,
      column: "force [N]",
      raw: "24",
      unit: "N",
    });
    assert.equal(
      run("inspect_workspace").worksheet.regions.find((r) => r.id === power)
        .quantity.value,
      72,
    );
    measurements.undo();
    assert.deepEqual(run("inspect_canvas").objects, baseline.objects);
    reviewer.end("source");
  } finally {
    reviewer.close();
    measurements.dispose();
  }
  console.log(
    "Canvas assistant: live inspection, staged drawing/connector/group/layout/plot/analysis edits, derived and checked plot reads, no implicit execution, exact commands, atomic Apply/Undo/Redo, stale/dismissed/duplicate rejection, cancellation authority and enforced read-only proposal/application revocation pass.",
  );
} finally {
  assistant.close();
  workspace.dispose();
  session.dispose();
}
