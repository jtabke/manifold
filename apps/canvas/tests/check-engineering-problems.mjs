import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import {
  designProblem,
  exploreDesigns,
} from "../src/regions/designExplorer.ts";
import {
  evaluateDesignSpace,
  evaluateProblemBaseline,
  validateDesignSpace,
} from "../src/regions/designSpace.ts";
import {
  designGridIssue,
  validateProblemDefinition,
} from "../src/regions/designSpaceInputs.ts";
import {
  saveEngineeringProblem,
  removeEngineeringProblem,
} from "../src/regions/engineeringProblems.ts";
import {
  saveInvestigation,
  removeInvestigation,
  savedInvestigations,
} from "../src/regions/savedInvestigations.ts";
import {
  keepProblemDesign,
  resolveDesignStress,
} from "../src/regions/designSpaceEdits.ts";
import { DeletionBlocked } from "../src/regions/deletionReferences.ts";

const s = new RegionSession();
try {
  const [x, bias, cap, cost, output, check] = [
    "x = 2 m",
    "bias = 1 m",
    "cap = 5 m",
    "cost = 2*x",
    "total = x + bias",
    "total <= cap",
  ].map((text) => {
    const id = s.create();
    assert.ok(s.write(id, text).ok);
    return id;
  });
  const space = {
    variables: [{ id: x, low: 1, high: 3, steps: 3 }],
    objective: { id: output, mode: "max" },
    objectives: [{ id: cost, mode: "target", target: 3 }],
    requirements: [check],
    cases: [{ name: "Offset", inputs: { [bias]: 3 } }],
    constants: [cap],
    selected: 1,
    reference: 0,
    selection: [0, 1],
    focus: { view: "linked", caseIndex: 0 },
  };
  const settings = {
    name: "  Beam length  ",
    space,
    limits: { [output]: 3, [cost]: 1 },
  };
  const before = s.state;
  const id = saveEngineeringProblem(s, settings);
  const saved = s.state.problems[0];
  assert.equal(saved.name, "Beam length");
  assert.equal(saved.id, id);
  assert.deepEqual(saved.limits, settings.limits);
  assert.equal(space.dimensions, undefined);
  assert.ok(saved.space.dimensions[output]);
  assert.equal(s.state.plots.length, 0);
  assert(s.document.items.get("problem:" + id));
  assert(Object.isFrozen(saved.space.variables));
  const root = s.document;
  assert.equal(saveEngineeringProblem(s, { ...settings, id }), id);
  assert.equal(s.document, root);
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  assert.equal(s.state.problems[0].id, id);
  const reopen = async () => (await decodeWorkspace(archive(s.native()))).page;
  const restored = await reopen();
  assert.deepEqual(restored.problems, [saved]);
  const problem = restored.problems[0];
  const matches = exploreDesigns(
    designProblem(restored, problem.space),
    evaluateDesignSpace(restored, problem.space),
    { limits: problem.limits },
  );
  assert.deepEqual(matches.ranked, [1]);
  assert.equal(matches.passesAll, 2);
  const host = s.addPlot(output, x);
  s.deletePlot(host);
  assert.deepEqual(s.state.problems, [saved]);

  // Every direct problem binding survives a bulk deletion attempt. Derived
  // inputs stay covered by the worksheet's ordinary dependency guards.
  assert.throws(
    () => s.deleteRegions([x, bias, cap, cost, output, check]),
    (e) => {
      assert(e instanceof DeletionBlocked);
      const problem = e.blockers.find((b) => b.kind === "Engineering problem");
      assert.equal(problem.id, id);
      assert.deepEqual(
        new Set(problem.sources.map((v) => v.id)),
        new Set([x, bias, cap, cost, output, check]),
      );
      return true;
    },
  );
  const unchanged = s.document;
  for (const patch of [
    { name: " " },
    { name: "bEAm LENGTH" },
    { id: "problem-unknown" },
    { limits: { [x]: 3 } },
    { limits: { [cost]: -1 } },
    { limits: { [output]: Infinity } },
    { limits: null },
    { space: { ...space, objective: { id: "wrong", mode: "min" } } },
    { investigations: [] },
    { unknown: 1 },
  ])
    assert.throws(() =>
      saveEngineeringProblem(s, { ...settings, name: "Other", ...patch }),
    );
  assert.throws(() => removeEngineeringProblem(s, "unknown"));
  assert.throws(() =>
    s.atomic((staged) => {
      saveEngineeringProblem(staged, { ...settings, name: "Temporary" });
      removeEngineeringProblem(staged, "unknown");
    }),
  );
  assert.equal(s.document, unchanged);
  for (const problems of [
    {},
    [null],
    [saved, saved],
    [saved, { ...saved, id: "problem-other" }],
    [{ ...saved, id: x }],
    [{ ...saved, limits: { [output]: "3" } }],
    [{ ...saved, space: { ...space, dimensions: {} } }],
    [{ ...saved, space: { ...saved.space, requirements: ["wrong"] } }],
    [{ ...saved, investigations: [] }],
  ])
    assert.throws(() => validateWorkspaceData({ ...restored, problems }, []));

  // Broken equations and incompatible dimensions can be repaired after
  // reopening. An existing bound is never reinterpreted as a different unit.
  s.write(output, "");
  const unresolved = await reopen();
  assert.equal(
    unresolved.regions.some((r) => r.id === output),
    true,
  );
  assert.deepEqual(unresolved.problems, [saved]);
  assert.throws(() => designProblem(unresolved, saved.space));
  s.undo();
  assert.ok(s.write(output, "total = x^2").ok);
  const changed = await reopen();
  assert.throws(() => designProblem(changed, saved.space), /dimensions/);
  assert.throws(() => saveEngineeringProblem(s, saved), /dimensions/);
  s.undo();

  // Defining a study, reopening it and scoring one real design never require
  // enumerating a grid. Grid consumers still enforce the same preview budget.
  const large = {
    ...space,
    variables: [{ id: x, low: 1, high: 3, steps: 10_001 }],
  };
  validateProblemDefinition(s.state, large);
  const warning = designGridIssue(large);
  assert.match(warning, /20002/);
  assert.throws(() => evaluateDesignSpace(s.state, large), {
    message: warning,
  });
  assert.throws(() => validateDesignSpace(s.state, large, true), {
    message: warning,
  });
  assert.equal(designGridIssue(space), undefined);
  const collapsed = {
    ...space,
    variables: [{ id: x, low: 1, high: 1 + Number.EPSILON, steps: 3 }],
  };
  // A rounded-away implicit grid step does not invalidate the real input.
  assert.match(designGridIssue(collapsed), /precision/);
  assert.throws(() => evaluateDesignSpace(s.state, collapsed), {
    message: designGridIssue(collapsed),
  });
  assert.deepEqual(evaluateProblemBaseline(s.state, collapsed).scores, [3, 1]);
  const huge = {
    ...space,
    cases: [],
    variables: [
      { id: x, low: 1, high: 3, steps: 1_000_000_000 },
      { id: bias, low: 0, high: 2, steps: 1_000_000_000 },
    ],
  };
  const hugeId = saveEngineeringProblem(s, {
    name: "Large design",
    space: huge,
  });
  const roundTrip = await reopen();
  const savedHuge = roundTrip.problems.find((p) => p.id === hugeId);
  assert.deepEqual(savedHuge.space.variables, huge.variables);
  assert.equal(designProblem(roundTrip, savedHuge.space).variables.length, 2);
  assert.deepEqual(
    evaluateProblemBaseline(roundTrip, savedHuge.space).scores,
    [3, 1],
  );
  assert.throws(() => evaluateDesignSpace(roundTrip, savedHuge.space), {
    message: designGridIssue(huge),
  });
  const invalid = (patch) =>
    validateProblemDefinition(s.state, { ...huge, ...patch });
  assert.throws(() => invalid({ selected: 2 ** 53 }), /point/);
  assert.throws(
    () => invalid({ variables: [{ ...huge.variables[0], steps: 2 ** 53 }] }),
    /samples/,
  );
  assert.throws(
    () =>
      invalid({ variables: [{ ...space.variables[0], samples: [1, 3, 3] }] }),
    /precision/,
  );
  assert.throws(() => invalid({ cases: Array(10_000).fill({}) }), /per design/);
  removeEngineeringProblem(s, hugeId);

  // Investigations are owned by the problem and edited separately.
  const investigation = saveInvestigation(s, {
    name: "Check bias",
    ids: [s.state.active],
    request: {
      plot: id,
      caseIndex: "all",
      output,
      ranges: [{ input: x, low: -0.1, high: 0.1 }],
      samples: 4,
      seed: 22,
    },
  });
  const entry = savedInvestigations(s.state)[0];
  assert.equal(entry.id, investigation);
  const second = saveEngineeringProblem(s, { ...settings, name: "Second" });
  assert.notEqual(second, id);
  assert.equal(
    saveEngineeringProblem(s, { id, name: "Renamed", space, limits: {} }),
    id,
  );
  assert.equal(s.state.problems[0].limits, undefined);
  assert.equal(s.state.problems[0].name, "Renamed");
  assert.deepEqual(savedInvestigations(await reopen()), [entry]);
  removeInvestigation(s, investigation);
  assert.equal(s.state.problems[0].investigations, undefined);
  s.undo();
  removeEngineeringProblem(s, id);
  assert.deepEqual(savedInvestigations(s.state), []);
  assert.equal(s.state.problems[0].id, second);
  s.undo();
  assert.deepEqual(savedInvestigations(s.state), [entry]);
  s.redo();
  removeEngineeringProblem(s, second);
  assert.equal(s.state.problems, undefined);
  assert.equal((await reopen()).problems, undefined);
  s.deleteRegions([x, bias, cap, cost, output, check]);
  assert.equal(s.state.regions.length, 0);
} finally {
  s.dispose();
}
{
  const s = new RegionSession();
  const [x, offset, area, check] = [
    "width = 100 cm",
    "offset = 2 m",
    "area = width^2",
    "area <= 1 m^2",
  ].map((text) => {
    const id = s.create();
    assert.ok(s.write(id, text).ok);
    return id;
  });
  const settings = {
    name: "Area",
    space: {
      variables: [{ id: x, low: 0.25, high: 1.5, steps: 4 }],
      objective: { id: area, mode: "max" },
      requirements: [check],
      cases: [],
    },
    // A preference above the allowed area should never block keeping a
    // checked design meeting the actual worksheet requirements.
    limits: { [area]: 2 },
  };
  const stress = resolveDesignStress(
    {
      ranges: [
        { input: "width", low: -5, high: 5 },
        { input: offset, low: -1, high: 1 },
      ],
      samples: 4,
      seed: 22,
      corners: true,
    },
    (id) => (id === "width" ? x : id),
  );
  const id = saveEngineeringProblem(s, { ...settings, stress });
  const problem = s.state.problems[0];
  assert.deepEqual(
    problem.stress.ranges.map((r) => r.unit),
    ["cm", "m"],
  );
  assert.equal(stress.ranges[0].unit, undefined);
  s.undo();
  assert.equal(s.state.problems, undefined);
  s.redo();
  const restored = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(restored.problems, [problem]);
  // The second input has no other connection to this problem.
  assert.throws(() => s.deleteRegions([offset]), DeletionBlocked);
  const [range] = problem.stress.ranges;
  for (const patch of [
    { seed: null },
    { samples: "4" },
    { corners: 0 },
    { unknown: true },
    { ranges: stress.ranges },
    { ranges: [range, range] },
    { ranges: [{ ...range, input: "missing" }] },
    { ranges: [{ ...range, high: -1 }] },
  ])
    assert.throws(() =>
      validateWorkspaceData(
        {
          ...restored,
          problems: [{ ...problem, stress: { ...problem.stress, ...patch } }],
        },
        [],
      ),
    );
  const keep = (value, flag) =>
    keepProblemDesign(s, id, { [x]: value }, "Test", flag);
  const before = s.document;
  assert.throws(() => keep(1, true), /passes/);
  assert.throws(() => keep(0.85, "false"), /boolean/);
  assert.equal(s.document, before);
  assert.ok(keep(1));
  s.undo();
  assert.ok(keep(0.85, true));
  s.undo();
  assert.ok(s.write(offset, "offset = 200 cm").ok);
  assert.deepEqual((await decodeWorkspace(archive(s.native()))).page.problems, [
    problem,
  ]);
  assert.throws(() => keep(0.85, true), /authored unit/);
  s.undo();
  saveEngineeringProblem(s, { id, ...settings });
  assert.equal(s.state.problems[0].stress, undefined);
  assert.throws(() => keep(0.85, true), /save stress settings/);
  s.undo();
  assert.deepEqual(s.state.problems, [problem]);
  s.dispose();
}
console.log(
  "Named engineering problems survive native round trips and Undo with independent settings, limits, stress tests, dimensions and deletion guards.",
);
