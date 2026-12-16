import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { createDrawing, deleteDrawings } from "../src/regions/drawing.ts";
import {
  arrangeCalculation,
  setCalculationGroup,
} from "../src/regions/calculationGroup.ts";
import {
  duplicateCalculations,
  detachMember,
} from "../src/regions/canvasScene.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { readScene } from "../src/regions/sceneRecords.ts";

const session = new RegionSession();
const agent = createCanvasAssistant(session);
try {
  const add = (text) => {
    const id = session.create();
    assert(session.write(id, text).ok);
    return id;
  };
  const x = add("x = 2 m"),
    y = add("y = 3 m"),
    area = add("area = x*y"),
    note = add("Measured in lab");
  const plot = session.addPlot(area, x);
  const table = session.importData("dimensions.csv", "length,width\n2,3", {
    x: 40,
    y: 80,
  });
  const drawing = createDrawing(session, {
    kind: "rectangle",
    color: "#374151",
    width: 3,
    points: [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 120, y: 80, pressure: 0.5 },
    ],
    text: "",
    start: null,
    end: null,
  });
  arrangeCalculation(session, [x, y, area]);
  agent.begin("test");
  const tool = (name, args = {}) => agent.tool("test", name, args);
  assert.match(tool("capabilities").canvas.calculationNarrative, /citation/);
  const inspect = () => tool("inspect_canvas");
  const [group] = inspect().scene.groups;
  const block = {
    kind: "conclusion",
    row: area,
    text: "Area {{1}} for width {{2}}.",
    values: [area, x],
    target: plot,
  };
  const narrative = [
    block,
    {
      kind: "assumption",
      row: x,
      text: "Nominal dimensions.",
      target: inspect().drawings[0].id,
    },
    { kind: "citation", row: y, text: "Lab report, fig. 2", target: note },
  ];
  narrative.push({
    kind: "explanation",
    row: x,
    text: "Measured dimensions",
    target: table,
  });
  const prepare = (narrative) =>
    tool("prepare_edit", {
      explanation: "Document the design.",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "setCalculationGroup",
            group: group.id,
            calculation: { ...group.calculation, narrative, important: [area] },
          },
        ],
      },
    });
  const before = session.document;
  for (const invalid of [
    { target: "missing" },
    { target: inspect().drawings[0].view },
    { values: [x, note] },
    { kind: "link" },
    { row: note },
    { text: "{{2}}" },
    { text: "{{3}} {{2}}" },
    { values: [x, plot] },
    { values: null },
    { extra: true },
    { text: " " },
    { text: "a".repeat(801) },
  ])
    assert.throws(() => prepare([{ ...block, ...invalid }]));
  assert.throws(() => prepare(Array(9).fill(block)));
  const proposal = prepare(narrative);
  assert.equal(before, session.document);
  agent.apply(proposal.id);
  assert.deepEqual(inspect().scene.groups[0].calculation.narrative, narrative);
  setCalculationGroup(session, group.id, {
    ...group.calculation,
    descriptions: { [x]: "Width" },
  });
  const current = () => session.scene.groups[0].calculation;
  assert.deepEqual(current().important, [area]);
  assert.deepEqual(current().narrative, narrative);
  const [copy] = duplicateCalculations(
    session.scene.groups,
    new Map([
      [area, "copy-area"],
      [x, "copy-x"],
      [y, "copy-y"],
    ]),
  );
  assert.deepEqual(copy.calculation.narrative[0], {
    ...block,
    row: "copy-area",
    values: ["copy-area", "copy-x"],
  });
  const [partial] = detachMember(session.scene.groups, x);
  assert.deepEqual(partial.calculation.narrative[0], {
    ...block,
    text: "Area {{1}} for width —.",
    values: [area],
  });
  session.setScene({
    ...session.scene,
    viewpoints: [
      {
        id: "viewpoint-saved",
        name: "Saved",
        camera: { x: 0, y: 0, zoom: 1 },
        positions: session.state.layout,
        groups: session.scene.groups,
        tools: [],
      },
    ],
  });
  const decoded = await decodeWorkspace(archive(session.native()));
  assert.deepEqual(readScene(decoded.document), session.scene);
  for (const [remove, i] of [
    [() => session.deletePlot(plot), 0],
    [() => deleteDrawings(session, [drawing]), 1],
    [() => session.deleteRegions([note]), 2],
    [() => session.deleteRegions([table]), 3],
  ]) {
    remove();
    assert(!current().narrative[i].target);
    assert(
      !session.scene.viewpoints[0].groups[0].calculation.narrative[i].target,
    );
    session.undo();
    assert.deepEqual(current().narrative, narrative);
  }
  setCalculationGroup(session, group.id, {
    ...group.calculation,
    narrative: [],
  });
  assert.deepEqual(current().narrative, []);
} finally {
  agent.end("test");
  session.dispose();
}
