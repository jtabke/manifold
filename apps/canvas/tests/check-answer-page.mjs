/** The answer page: its rules, verdicts and ranges, checked against the arithmetic. */
import assert from "node:assert/strict";
import {
  createHeadlessWorkspace,
  openHeadlessWorkspace,
} from "manifold-canvas/headless";
import {
  editCanvasWorkspace,
  inspectCanvasWorkspace,
} from "manifold-canvas/agent-canvas";
import { sessionOf } from "../src/headlessSessions.ts";
import { answerModel, answerSpans } from "../src/regions/answerPage.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { RegionSession } from "../src/regions/document.ts";

const eq = (as, text) => ({ operation: "createEquation", as, text });
const rows = [
  eq("panel", "panel = 150 W"),
  eq("battery", "battery = 900 Wh"),
  eq("sun", "sun = 0.75 h"),
  eq("load", "load = 1.2 W"),
  eq("dark", "dark = 168 h"),
  eq("share", "share = 0.65"),
  eq("use", "use = load * 24 h"),
  eq("harvest", "harvest = panel * sun * share"),
  eq("target", "target = 1.5 * use"),
  eq("usable", "usable = battery * 0.4"),
  eq("needed", "needed = load * dark"),
  eq("recharge", "harvest >= target"),
  eq("lasts", "usable >= needed"),
];
const answer = {
  question: "Which battery and panel?",
  answer: "Use a {$panel} panel with a {$battery} battery.",
  decisions: [
    {
      region: "$panel",
      label: "Solar panel",
      options: [
        { label: "50 W", values: [{ region: "$panel", value: "50 W" }] },
        { label: "150 W", values: [{ region: "$panel", value: "150 W" }] },
      ],
    },
    { region: "$battery", label: "Battery", low: 200, high: 2000 },
  ],
  assumptions: [
    {
      region: "$sun",
      label: "Winter sun",
      basis: "estimate",
      low: 0.3,
      high: 2,
    },
    { region: "$load", label: "Load", basis: "estimate", low: 0.5, high: 3 },
    { region: "$dark", label: "Dark spell", basis: "given" },
  ],
  checks: [{ region: "$recharge", label: "Recharges in winter" }],
  cautions: ["Measure it."],
};
const near = (a, b, tolerance = 0.003) =>
  assert(Math.abs(a - b) <= tolerance * Math.abs(b), `${a} is not ${b}`);
const build = (changes = {}, extra = []) => {
  const ws = createHeadlessWorkspace();
  editCanvasWorkspace(ws, {
    expectedDocumentId: ws.read().id,
    edits: [
      ...rows,
      ...extra,
      { operation: "setAnswer", answer: { ...answer, ...changes } },
    ],
  });
  return ws;
};
const read = (ws) => inspectCanvasWorkspace(ws, { answer: true }).canvas.answer;

{
  const ws = build();
  const page = read(ws);
  // Verdicts and edges follow from the equations: harvest >= 1.5 * daily use.
  assert.deepEqual(
    page.decisions[0].options.map((o) => o.passes),
    [false, true],
  );
  const edge = (row) =>
    parseFloat(row.works[0].find((v, i) => v !== row.range[i]));
  near(edge(page.assumptions[0]), (1.5 * 1.2 * 24) / (150 * 0.65));
  near(edge(page.assumptions[1]), (150 * 0.75 * 0.65) / (1.5 * 24));
  near(edge(page.decisions[1]), (1.2 * 168) / 0.4);
  // A check nobody named still counts, after the named ones.
  assert.deepEqual(
    page.checks.map((c) => [c.label, c.state]),
    [
      ["Recharges in winter", "pass"],
      ["usable >= needed", "pass"],
    ],
  );
  // Energy reads as the author wrote it, in the working too.
  const { regions } = sessionOf(ws).state;
  assert.equal(
    regions.find((r) => r.text.startsWith("harvest =")).displayUnit,
    "Wh",
  );
  // It survives a file.
  const copy = await openHeadlessWorkspace(ws.export());
  assert.deepEqual(read(copy), page);

  // A trial moves verdicts without changing the document; keeping it is one step.
  const session = sessionOf(ws);
  const { answer: saved } = session.state;
  const model = answerModel(session.state, saved);
  const sun = saved.assumptions[0].region;
  const trial = { [sun]: 0.4 * 3600 };
  assert.deepEqual(
    model.checks(trial).map((c) => c.state),
    ["fail", "pass"],
  );
  const [span] = answerSpans(
    session.state,
    model,
    [saved.assumptions[1]],
    trial,
  );
  near(span.works[0].to, (150 * 0.4 * 0.65) / (1.5 * 24));
  session.assignInputs({ ...trial, [saved.decisions[1].region]: 700 * 3600 });
  assert.match(
    session.state.regions.find((r) => r.id === sun).text,
    /^sun := 0\.4 h$/,
  );
  session.undo();
  assert.equal(read(ws).assumptions[0].value, "0.75 h");

  // Deleting a row takes its words with it instead of leaving a broken page.
  const battery = saved.decisions[1].region;
  const needsBattery = session.state.regions.filter((r) =>
    /^usable/.test(r.text),
  );
  session.deleteRegions([...needsBattery.map((r) => r.id), battery]);
  assert.equal(session.state.answer.decisions.length, 1);
  assert.match(session.state.answer.answer, /with a … battery/);
  await openHeadlessWorkspace(ws.export());
}

// Mistakes come back in words that say what to change.
for (const [changes, message, extra] of [
  [{ answer: "Use {$recharge}." }, /is not a value/],
  [{ checks: [{ region: "$panel", label: "x" }] }, /"panel" is not a check/],
  [
    { assumptions: [{ region: "$harvest", label: "x", basis: "given" }] },
    /"harvest" must be a row with an assigned value/,
  ],
  [
    { assumptions: [{ region: "$sun", label: "x", basis: "typical" }] },
    /basis must be given, estimate, source/,
  ],
  [
    { decisions: [{ region: "$panel", label: "x", low: 5, high: 1 }] },
    /low below high/,
  ],
  [
    {
      decisions: [
        {
          region: "$panel",
          label: "x",
          options: ["5 m", "6 m"].map((value) => ({
            label: value,
            values: [{ region: "$panel", value }],
          })),
        },
      ],
    },
    /"5 m" has other units than "panel"/,
  ],
  [
    { answer: "Use {$broken}." },
    /"broken = nothing \* 2" does not compute/,
    [eq("broken", "broken = nothing * 2")],
  ],
  [{ extra: 1 }, /unknown field "extra"/],
])
  assert.throws(() => build(changes, extra), message);
assert.throws(
  () => build({}, [eq("bad", "battery * 0.4 >= needed")]),
  /Put one named value on the left/,
);

{
  // A corrected answer replaces the earlier offer; a person never sees both.
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  const propose = (text) =>
    assistant.tool("r", "prepare_edit", {
      explanation: "An answer",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          ...rows,
          { operation: "setAnswer", answer: { ...answer, answer: text } },
          { operation: "organizeWorkspace" },
        ],
      },
    });
  assistant.begin("r", "reviewed-edits");
  propose("First {$panel}.");
  propose("Second {$panel}.");
  assert.deepEqual(
    assistant.proposals().map((p) => p.status),
    ["dismissed", "pending"],
  );
  const { id } = assistant.proposals()[1];
  assert.match(assistant.preview(id).answer.answer, /^Second/);
  assert.equal(session.state.answer, undefined);
  assistant.apply(id);
  assert.match(session.state.answer.answer, /^Second/);
  // Laying out the working leaves no row without a place.
  for (const r of session.state.regions) assert(session.state.layout[r.id]);
  assistant.close();
}
console.log(
  "Answer page: verdicts, ranges, trials, one-step keep, files, deletion, clear mistakes and one offer at a time pass.",
);
