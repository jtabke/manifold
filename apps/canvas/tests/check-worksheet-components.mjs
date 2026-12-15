import assert from "node:assert/strict";
import { modelBoundary } from "../src/regions/models.ts";
import { engineeringValue } from "../src/regions/systemExploration.ts";
import { modelPort } from "@manifold/foundation";
import { project, RegionSession } from "../src/regions/document.ts";
import { responseQuantity } from "../src/regions/responsePlot.ts";
import { archive } from "../src/regions/artifacts.ts";
import { stageWorkspaceFile } from "../src/regions/app/workspaceFiles.ts";
import {
  applyModelConnection,
  insertModel,
  instantiateModel,
  modelReference,
  publishModel,
  reviewModelConnection,
  setModelInput,
} from "../src/regions/modelCommands.ts";
import {
  discoverWorksheetComponents,
  insertWorksheetComponent,
  worksheetComponent,
} from "../src/regions/worksheetComponents.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { suggestWorksheetSpace } from "../src/regions/designExplorerSetup.ts";
import { designSpaceOptions } from "../src/regions/designSpaceInputs.ts";
import { evaluateDesignSpace } from "../src/regions/designSpace.ts";
import { evaluateAdaptiveDesign } from "../src/regions/adaptiveDesign.ts";
import { keepProblemDesign } from "../src/regions/designSpaceEdits.ts";

const at = { x: 30, y: 50 };
function model(s, label, definitions, inputs, outputs) {
  const def = publishModel(s, label, {
    rows: Object.entries(definitions).map(([id, text]) => ({
      id,
      text,
      mathVersion: 3,
    })),
    inputs,
    outputs,
  });
  return instantiateModel(s, modelReference(s.document, def), at);
}
function wire(s, consumer, input, producer, output) {
  applyModelConnection(
    s,
    reviewModelConnection(
      s,
      consumer,
      input,
      modelReference(s.document, producer, modelPort(output)),
    ),
  );
}
function write(s, text, id = s.create()) {
  const r = s.write(id, text);
  assert.ok(r.ok, r.error);
  return id;
}
function place(s, instance, prefix, bindings) {
  return insertWorksheetComponent(s, {
    instance,
    revision: worksheetComponent(s, instance).revision,
    prefix,
    bindings,
  });
}
const value = (s, id) => responseQuantity(project(s.state), id)?.value;

// Four independently authored parts. Shaft power and heat trace back to a
// single electrical source. The system objective is assembled on the worksheet.
{
  const s = new RegionSession();
  const drive = model(
    s,
    "Drive",
    {
      supply: "voltage = 24 V",
      amps: "current = 5 A",
      power: "electric = voltage * current",
    },
    ["supply", "amps"],
    ["power"],
  );
  const shaft = model(
    s,
    "Motor",
    {
      power: "powerIn = 1 W",
      eff: "efficiency = 0.8",
      out: "shaft = powerIn * efficiency",
    },
    ["power", "eff"],
    ["out"],
  );
  const heat = model(
    s,
    "Cooling",
    {
      power: "powerIn = 1 W",
      loss: "fraction = 0.2",
      out: "heat = powerIn * fraction",
    },
    ["power", "loss"],
    ["out"],
  );
  const system = model(
    s,
    "Package",
    {
      shaft: "workRate = 1 W",
      heat: "thermal = 1 W",
      sum: "budget = workRate + thermal",
    },
    ["shaft", "heat"],
    ["sum"],
  );
  wire(s, shaft, "power", drive, "power");
  wire(s, heat, "power", drive, "power");
  wire(s, system, "shaft", shaft, "out");
  wire(s, system, "heat", heat, "out");
  assert.equal(discoverWorksheetComponents(s).items.length, 4);
  const before = s.state;
  const placed = place(s, system, "pack");
  assert.equal(placed.upstream.length, 3);
  const options = designSpaceOptions(s.state);
  assert.equal(
    suggestWorksheetSpace(s.state, options).objective.id,
    placed.outputs.sum,
  );
  assert.equal(
    options.outputs.find((o) => o.id === placed.inputs.shaft).model.role,
    "input",
  );
  assert.equal(
    options.outputs.find((o) => o.id === placed.outputs.sum).model.id,
    placed.id,
  );
  const upstream = (id) => placed.upstream.find((m) => m.instance === id);
  const watts = upstream(drive).outputs.power;
  const current = upstream(drive).inputs.amps;
  assert.equal(
    suggestWorksheetSpace(s.state, options, current).objective.id,
    placed.outputs.sum,
  );
  assert.equal(value(s, placed.outputs.sum), 120);
  for (const branch of [shaft, heat])
    assert.deepEqual(
      Object.values(s.state.links[upstream(branch).inputs.power]),
      [watts],
    );
  assert.equal(s.state.models.length, 4);
  assert.equal(
    engineeringValue(s.state, upstream(drive).inputs.supply),
    "24 V",
  );
  assert.ok(s.state.models.every((m) => m.presentation.folded));
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  assert.equal(value(s, placed.outputs.sum), 120);
  setModelInput(s, drive, "amps", 20);
  assert.equal(
    value(s, placed.outputs.sum),
    120,
    "a later source edit never changes the study",
  );
  write(s, "drive_current = 10 A", current);
  assert.equal(value(s, placed.outputs.sum), 240);
  const chart = s.addPlot(placed.outputs.sum, current);
  assert.ok(!s.state.models.some((m) => m.members.includes(chart)));
  assert.ok(s.state.plots[0].at);
  for (const m of s.state.models) {
    const boundary = modelBoundary(s.state, m.members);
    assert.ok(boundary.requiredInputs.every((key) => m.inputs.includes(key)));
    assert.ok(boundary.requiredOutputs.every((key) => m.outputs.includes(key)));
  }
  const boundary = modelBoundary(
    s.state,
    s.state.models.find((m) => m.id === upstream(drive).id).members,
  );
  assert.ok(boundary.requiredInputs.includes(current));
  assert.ok(!boundary.requiredOutputs.includes(current));
  const cap = write(s, "cooling_heat <= 36 W");
  const problem = saveEngineeringProblem(s, {
    name: "Shaft power with cooling",
    space: {
      variables: [{ id: current, low: 5, high: 10, steps: 3 }],
      objective: { id: upstream(shaft).outputs.out, mode: "max" },
      objectives: [{ id: upstream(heat).outputs.out, mode: "min" }],
      requirements: [cap],
      cases: [],
    },
  });
  const { space } = s.state.problems[0];
  const grid = evaluateDesignSpace(s.state, space);
  assert.deepEqual(
    grid.points.map((p) => [p.value, p.pass]),
    [
      [96, true],
      [144, true],
      [192, false],
    ],
  );
  const samples = evaluateAdaptiveDesign(s.state, space, 24);
  assert.ok(samples.points.length >= 20);
  assert.ok(
    samples.points.every(
      (p) => Math.abs(p.value - p.inputs[current] * 24 * 0.8) < 1e-8,
    ),
  );
  const candidate = keepProblemDesign(
    s,
    problem,
    { [current]: 7.5 },
    "Cooling limit",
  );
  s.switchContext(candidate);
  assert.equal(value(s, placed.outputs.sum), 180);
  const opened = await stageWorkspaceFile(archive(s.native()));
  assert.equal(value(opened, placed.outputs.sum), 180);
  assert.deepEqual(opened.state.models, s.state.models);
  assert.equal(
    opened.state.models.find((m) => m.id === upstream(drive).id).componentOrigin
      .rows.amps,
    current,
  );
  opened.switchContext("original");
  assert.equal(value(opened, placed.outputs.sum), 240);
  opened.dispose();
  s.dispose();
}

// A pump consumes a worksheet result in compatible units. Manual changes and
// saved scenarios cross the boundary. Renaming never silently retargets links.
{
  const s = new RegionSession();
  const pressure = write(s, "inlet = 0.2 MPa");
  const head = write(s, "rise = inlet / 2");
  const mass = write(s, "mass = 4 kg");
  const pump = model(
    s,
    "Pump",
    {
      pressure: "drop = 1000 Pa",
      flow: "flow = 0.01 m^3/s",
      out: "power = drop * flow",
    },
    ["pressure", "flow"],
    ["out"],
  );
  const spec = worksheetComponent(s, pump);
  const opts = spec.inputs
    .find((i) => i.id === "pressure")
    .choices.map((c) => c.id);
  assert.deepEqual(opts, [pressure, head]);
  const before = s.document;
  assert.throws(
    () => place(s, pump, "feed", { pressure: mass }),
    /compatible units/,
  );
  assert.throws(() => place(s, pump, "feed", { bogus: head }), /Unknown/);
  assert.throws(
    () => insertWorksheetComponent(s, { ...spec, at: { x: Infinity, y: 0 } }),
    /coordinates/,
  );
  assert.equal(s.document, before);
  const alternative = s.saveScenario("High inlet", [
    { region: pressure, text: "inlet = 0.3 MPa" },
  ]);
  const feed = place(s, pump, "feed", { pressure: head });
  assert.equal(value(s, feed.outputs.out), 1000);
  s.switchContext(alternative);
  assert.equal(value(s, feed.outputs.out), 1500);
  s.switchContext("original");
  assert.throws(() => place(s, pump, "feed"), /already in use/);
  write(s, "newRise = inlet / 2", head);
  write(s, "rise = 50 Pa");
  assert.equal(s.state.links[feed.inputs.pressure].newRise, head);
  assert.equal(value(s, feed.outputs.out), 1000);
  s.dispose();
}

// A structural support can replace a pre-connected branch without copying
// that branch. A result with the same units can be reused by another assembly.
{
  const s = new RegionSession();
  const spring = insertModel(s, "spring", at),
    lever = insertModel(s, "scale", at);
  wire(s, lever, "load", spring, "force");
  const load = write(s, "load = 100 N");
  const support = place(s, lever, "support", { load });
  assert.equal(support.upstream.length, 0);
  const section = model(
    s,
    "Section",
    {
      area: "area = 2 m^2",
      input: "load = 5 N",
      stress: "stress = load / area",
    },
    ["input", "area"],
    ["stress"],
  );
  const plate = place(s, section, "plate", { input: support.outputs.force });
  assert.equal(value(s, plate.outputs.stress), 100);
  write(s, "load = 250 N", load);
  assert.equal(value(s, plate.outputs.stress), 250);
  const unresolved = write(s, "future = rear_F + 5 N");
  assert.throws(() => place(s, spring, "rear"), /already in use/);
  assert.ok(project(s.state).errors.has(unresolved));
  s.dispose();
}
console.log(
  "Worksheet assembly, shared inputs, scenarios, multi-objective exploration and candidate replay pass.",
);
