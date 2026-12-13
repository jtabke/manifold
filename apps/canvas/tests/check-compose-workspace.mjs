import assert from "node:assert/strict";
import { composeWorkspace } from "../src/regions/composeWorkspace.ts";

const origin = { x: -150, y: 35 };
const item = (id, role, width, height = 60) =>
  Object.freeze({ id, role, x: 250, y: -10, width, height, fixed: false });
const fixed = (id, x, y, width, height) => ({
  ...item(id, "input", width, height),
  x: x + origin.x,
  y: y + origin.y,
  fixed: true,
});

function compose(items, width) {
  const options = { origin, width };
  const placements = composeWorkspace(Object.freeze(items), options);
  const positioned = items.map((box) => {
    const move = !box.fixed && box.role !== "obstacle";
    assert.equal(Object.hasOwn(placements, box.id), move);
    if (!move) return box;
    const { x, y } = placements[box.id];
    assert.ok(Number.isFinite(x) && x >= origin.x);
    assert.ok(Number.isFinite(y) && y >= origin.y);
    assert.ok(x + box.width <= origin.x + Math.max(width, box.width));
    return { ...box, x, y };
  });
  for (const a of positioned) {
    if (!Object.hasOwn(placements, a.id)) continue;
    for (const b of positioned)
      if (a !== b)
        assert.ok(
          a.x + a.width + 24 <= b.x ||
            b.x + b.width + 24 <= a.x ||
            a.y + a.height + 24 <= b.y ||
            b.y + b.height + 24 <= a.y,
          `Missing clearance between ${a.id} and ${b.id}`,
        );
  }
  assert.deepEqual(composeWorkspace(positioned, options), placements);
  return placements;
}

// Deliberately interleave roles. Keep source order within a lane.
const work = [
  item("note", "detail", 430),
  item("limit", "check", 320),
  item("force", "input", 220),
  item("plot", "response", 500, 360),
  item("speed", "input", 180),
  item("power", "result", 250),
];
const wide = compose(work, 1120);
assert.deepEqual(wide.force, origin);
assert.ok(wide.force.x < wide.plot.x && wide.plot.x < wide.power.x);
assert.equal(wide.power.y, origin.y);
assert.equal(wide.plot.y, origin.y);
assert.ok(wide.speed.y > wide.force.y);
assert.equal(wide.limit.x, wide.power.x);
assert.ok(wide.limit.y > wide.power.y);
assert.ok(wide.note.y > wide.plot.y + 360);
const medium = compose(work, 860);
assert.equal(medium.force.x, medium.power.x);
assert.ok(medium.plot.x > medium.force.x);
assert.equal(medium.plot.y, origin.y);
assert.ok(medium.limit.y < medium.plot.y + 360);
const longInputs = compose([...work, item("data", "input", 220, 700)], 860);
assert.equal(longInputs.power.x, longInputs.plot.x);
assert.ok(longInputs.limit.y < longInputs.data.y + 700);
const wideCheck = compose([...work, item("safety", "check", 440)], 860);
assert.equal(wideCheck.safety.x, wideCheck.plot.x);
assert.equal(wideCheck.plot.y, origin.y);
const narrow = compose(work, 320);
assert.ok(Object.values(narrow).every((p) => p.x === origin.x));
assert.ok(narrow.speed.y < narrow.plot.y && narrow.plot.y < narrow.power.y);
assert.ok(narrow.note.y > narrow.limit.y);

// Unsorted obstacles force successive downward jumps in the input lane alone.
const blocked = compose(
  [...work, fixed("second", 0, 200, 220, 180), fixed("first", 0, 0, 220, 130)],
  1120,
);
assert.ok(blocked.force.y >= origin.y + 380);
assert.deepEqual(blocked.plot, wide.plot);
assert.deepEqual(blocked.power, wide.power);

// Spend horizontal slack to work beside a tall drawing.
const drawing = {
  ...fixed("sketch", 0, 0, 80, 2000),
  role: "obstacle",
  fixed: false,
};
const shifted = compose([...work, drawing], 1250);
assert.equal(shifted.force.y, origin.y);
assert.ok(shifted.force.x > origin.x + 80);
assert.equal(shifted.power.y, origin.y);
assert.deepEqual(compose([drawing], 320), {});
assert.deepEqual(compose([work[0]], 980), { note: origin });
assert.deepEqual(compose([], 980), {});

console.log(
  "Workspace composition: responsive columns, order, fixed obstacles, clearance and repeatability pass.",
);
