import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { completions } from "../src/regions/worksheetAuthoring.ts";
import { project } from "../src/regions/worksheetProjection.ts";

const session = new RegionSession();
function add(text) {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
}
const input = add("length_a = 3 m"),
  result = add("length_b = 2*length_a");
add("time_s = 5 s");
add("unavailable = missing");
add("3 m + 1 m");
const assistant = createCanvasAssistant(session);
assistant.begin("draft");
const call = (name, args = {}) => assistant.tool("draft", name, args);
const preview = (text, options = {}) =>
  call("inspect_canvas", { authoring: { text, ...options } }).authoring;
try {
  const original = session.document;
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties.authoring;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ["text"]);
  assert.match(
    call("capabilities").canvas.authoring,
    /inspect_canvas.*completion/,
  );
  assert.equal(
    preview("length_b = length_a / 2", { id: result }).result,
    "1.5 m",
  );
  assert.equal(
    preview("length_a = length_b + 1 m", { id: input }).result,
    undefined,
  );
  assert.deepEqual(preview("x = 2 + * 3").location, { start: 8, end: 9 });
  assert.equal(preview("length_b <= 5 m").pass, false);
  assert.equal(preview("length_b >= 5 m").pass, true);
  assert.equal(preview("a = 1 m + 1 s").result, undefined);
  assert.match(preview("a = 1 m + 1 s").error, /units/i);
  const draft = preview("a = leng + 1 m", { caret: 8 });
  assert.deepEqual(draft.location, { start: 4, end: 8 });
  assert.deepEqual(
    draft.completion.items.map((item) => [item.id, item.value]),
    [
      [input, "3 m"],
      [result, "6 m"],
    ],
  );
  assert.equal(preview("a = leng", { id: result }).completion.items.length, 1);
  assert.equal(preview("a = unav").completion.items.length, 0);
  assert.equal(preview("a = length_a + ti").completion.items.length, 0);
  assert.equal(
    preview("a = length_a * ti").completion.items[0].insert,
    "time_s",
  );
  const units = preview("a = length_a + 1 ").completion;
  assert.equal(units.expectedUnit, "m");
  assert.ok(units.items.some((item) => item.name === "mm"));
  assert.ok(!units.items.some((item) => item.name === "kg"));
  assert.equal(preview("length_a < 4 ").completion.expectedUnit, "m");
  assert.equal(preview("a = 1e3 M").completion.items[0].insert, "MPa");
  assert.equal(preview("a = 1e3 m").completion, undefined);
  assert.equal(
    preview("a = 1 l").completion.items.find((item) => item.name === "lb")
      .insert,
    "[lb]",
  );
  assert.equal(preview("A note about length").completion, undefined);
  const p = project(session.state);
  const custom = completions(
    session.state,
    p,
    [
      {
        members: [input],
        calculation: { descriptions: { [input]: "Beam width" } },
      },
    ],
    result,
    "a = beam",
    8,
  );
  assert.equal(custom.items[0].description, "Beam width");
  for (const options of [
    { id: "unknown" },
    { caret: -1 },
    { caret: 10 },
    { caret: 2.2 },
    { apply: true },
  ])
    assert.throws(() => preview("x = 1", options));
  assert.throws(() => preview(""));
  assert.throws(() => preview("a".repeat(1201)));
  assert.equal(session.document, original);
  assert.equal(project(session.state).solved.values.get("length_b").value, 6);
} finally {
  assistant.end("draft");
  session.dispose();
}
