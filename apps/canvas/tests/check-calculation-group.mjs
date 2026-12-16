import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { arrangeCalculation } from "../src/regions/calculationGroup.ts";

const session = new RegionSession();
const agent = createCanvasAssistant(session);
try {
  const add = (text) => {
    const id = session.create();
    assert(session.write(id, text).ok);
    return id;
  };
  const power = add("P = F*v"),
    force = add("F = mass*a"),
    mass = add("mass = weight*2"),
    weight = add("weight = 5 kg"),
    speed = add("v = 3 m/s"),
    acceleration = add("a = 2 m/s^2"),
    note = add("Test conditions");
  const members = [power, mass, speed, weight, acceleration];
  agent.begin("test");
  const tool = (name, args = {}) => agent.tool("test", name, args);
  const capabilities = tool("capabilities");
  assert.match(capabilities.canvas.calculationGroups, /arrangeCalculation/);
  assert(
    capabilities.editSchema.properties.edits.items.oneOf.some(
      (c) => c.properties.operation.const === "arrangeCalculation",
    ),
  );
  assert.match(capabilities.canvas.calculationGroups, /setCalculationGroup/);
  const operation = capabilities.editSchema.properties.edits.items.oneOf.find(
    (c) => c.properties.operation.const === "setCalculationGroup",
  );
  assert.equal(operation.properties.name.maxLength, 80);
  assert(!operation.required.includes("name"));
  const schema = operation.properties.calculation;
  assert.deepEqual(schema.required, ["sections", "descriptions"]);
  assert.equal(
    schema.properties.sections.items.properties.collapsed.type,
    "boolean",
  );
  assert.equal(
    schema.properties.descriptions.additionalProperties.maxLength,
    240,
  );
  const propose = (ids) =>
    tool("prepare_edit", {
      explanation: "Stack selected equations in dependency order.",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [{ operation: "arrangeCalculation", members: ids }],
      },
    });
  const baseline = session.document;
  const before = session.state;
  for (const ids of [
    [power],
    [power, power],
    [power, note],
    [power, "unknown"],
  ])
    assert.throws(() => propose(ids));
  const proposal = propose(members);
  assert(proposal.diff.canvas.scene);
  assert.equal(session.document, baseline);
  agent.apply(proposal.id);
  const [group] = tool("inspect_canvas").scene.groups;
  assert.equal(group.layout, "stack");
  assert.equal(group.auto, true);
  assert.deepEqual(group.members, [weight, speed, acceleration, mass, power]);
  const layout = session.state.layout;
  assert.equal(layout[force], before.layout[force]);
  assert.deepEqual(session.state.regions, before.regions);
  for (const [i, id] of group.members.entries()) {
    assert.equal(layout[id].x, layout[power].x);
    if (i) assert(layout[id].y > layout[group.members[i - 1]].y);
  }
  assert.throws(() => propose([mass, power]), /complete group/);
  const configure = (calculation, id = group.id, name) =>
    tool("prepare_edit", {
      explanation: "Label the result and collapse known values.",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "setCalculationGroup",
            group: id,
            calculation,
            ...(name !== undefined && { name }),
          },
        ],
      },
    });
  assert.deepEqual(
    group.calculation.sections.flatMap((s) => s.members),
    group.members,
  );
  const sections = [
    {
      id: "known",
      name: "Given",
      members: [weight, speed, acceleration],
      collapsed: true,
    },
    { id: "result", name: "Result", members: [mass, power] },
  ];
  const calculation = {
    sections,
    descriptions: { [power]: "Delivered power" },
  };
  const arranged = session.document;
  assert.throws(() => configure(calculation, "unknown"));
  for (const invalid of [
    { sections },
    { sections, descriptions: { [force]: "Not included" } },
    { ...calculation, sections: sections.toReversed() },
    { ...calculation, sections: [sections[0]] },
    {
      ...calculation,
      sections: [sections[0], { ...sections[1], id: "known" }],
    },
    {
      ...calculation,
      sections: [sections[0], { ...sections[1], collapsed: 1 }],
    },
  ])
    assert.throws(() => configure(invalid));
  for (const name of ["  ", "bad\ntitle", "x".repeat(81), 42, null])
    assert.throws(() => configure(calculation, group.id, name));
  const configuration = configure(calculation);
  const [review] = assistantReviewChanges(configuration);
  assert.equal(review.id, group.id);
  assert.match(review.after, /Collapsed Given/);
  assert.match(review.after, /Delivered power/);
  assert.equal(session.document, arranged);
  agent.apply(configuration.id);
  assert.equal(tool("inspect_canvas").scene.groups[0].name, group.name);
  const title = "Power estimate";
  const rename = configure(calculation, group.id, `  ${title}  `);
  const [titleReview] = assistantReviewChanges(rename);
  assert(titleReview.before.includes(group.name));
  assert(titleReview.after.includes(title));
  agent.apply(rename.id);
  assert.equal(tool("inspect_canvas").scene.groups[0].name, title);
  session.undo();
  assert.equal(tool("inspect_canvas").scene.groups[0].name, group.name);
  assert.deepEqual(
    tool("inspect_canvas").scene.groups[0].calculation,
    calculation,
  );
  assert.deepEqual(session.state.regions, before.regions);
  session.undo();
  assert.deepEqual(tool("inspect_canvas").scene.groups[0], group);
  // Re-arrange the whole stack after an expanded equation was measured.
  arrangeCalculation(session, members, {
    frames: [
      {
        id: mass,
        x: layout[mass].x,
        y: layout[mass].y,
        width: 580,
        height: 360,
      },
    ],
  });
  assert.equal(session.scene.groups.length, 1);
  assert.equal(session.scene.groups[0].id, group.id);
  assert(session.state.layout[power].y - session.state.layout[mass].y > 360);
  session.undo();
  assert.deepEqual(session.state.layout, layout);
  session.undo();
  assert.deepEqual(session.state.layout, before.layout);
  assert.deepEqual(session.scene.groups, []);
  const a = add("one = two*2"),
    b = add("two = one*3");
  assert.throws(() => arrangeCalculation(session, [a, b]), /circular/);
  assert.deepEqual(session.scene.groups, []);
} finally {
  agent.end("test");
  session.dispose();
}
