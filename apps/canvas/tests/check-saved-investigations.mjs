import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { studyContext } from "../src/regions/studySpace.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { candidateRobustness } from "../src/regions/candidateRobustness.ts";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { sourceOf } from "../src/regions/investigations.ts";
import { liveReport } from "../src/regions/shareStudy.ts";
import {
  discoverAssumptions,
  robustSearch,
} from "../src/regions/robustSearch.ts";
import {
  savedInvestigations,
  saveInvestigation,
  resolveInvestigation,
  removeInvestigation,
} from "../src/regions/savedInvestigations.ts";

// Reuse a named engineering problem from a clean worksheet with no plots.
// Its 12,003 grid evaluations exceed the plot budget, but a few cases fit.
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  try {
    const [size, offset, output, check] = [
      "size=3 m",
      "offset=2 m",
      "total=size+offset",
      "total<=7 m",
    ].map((text) => {
      const id = session.create();
      assert.ok(session.write(id, text).ok);
      return id;
    });
    const space = {
      variables: [{ id: size, low: 2, high: 5, steps: 4001 }],
      objective: { id: output, mode: "max" },
      requirements: [check],
      cases: [
        { name: "Heavy", inputs: { [offset]: 4 } },
        { name: "Low", inputs: { [offset]: 1 } },
      ],
    };
    const plot = saveEngineeringProblem(session, { name: "Envelope", space });
    const ids = [
      session.state.active,
      session.saveScenario("Shorter", [{ region: size, text: "size=2 m" }]),
    ];
    const request = {
      plot,
      caseIndex: 1,
      ranges: [{ input: size, low: -0.5, high: 0.5 }],
      samples: 8,
      seed: 23,
    };
    assistant.begin("problem");
    const read = (options) =>
      assistant.tool("problem", "inspect_canvas", options);
    const save = (patch) =>
      assistant.tool("problem", "prepare_edit", {
        explanation: "Compare designs under the saved problem conditions.",
        batch: {
          expectedDocumentId: session.document.id,
          edits: [
            {
              operation: "saveInvestigation",
              name: "High offset",
              ids,
              request,
              ...patch,
            },
          ],
        },
      });
    const { jointTargetInputs, candidates } = read({
      jointTargetInputs: { plot, outputs: [output] },
      candidates: {
        ids,
        robustnessInputs: { plot },
        robustness: request,
        robustSearch: {
          ...request,
          from: ids[0],
          inputs: [{ input: size, low: 2, high: 5 }],
        },
        tradeSpace: {
          x: size,
          y: output,
          xMode: "min",
          yMode: "max",
          scope: { plot, caseIndex: "all" },
        },
      },
    });
    assert.equal(jointTargetInputs.study.plot, plot);
    assert.equal(jointTargetInputs.items.find((a) => a.input === size).low, 2);
    assert.equal(candidates.studies[0].label, "Envelope");
    assert.equal(candidates.tradeSpace.cases[1].name, "Heavy");
    assert.equal(candidates.robustnessInputs.objective.output, output);
    assert.deepEqual(
      candidates.robustness.rows.map((r) => r.passed),
      [4, 8],
    );
    assert.equal(candidates.robustSearch.baseline.matched, false);
    assert.equal(candidates.robustSearch.options[0].matched, true);
    const result = read({
      jointTarget: {
        study: { plot, cases: [0, 1, 2] },
        inputs: [{ input: size, low: 2, high: 5 }],
        goals: [{ output, target: 3, mode: "atLeast" }],
      },
    }).jointTarget;
    assert.equal(result.solutions[0].matched, true);
    assert.equal(result.solutions[0].cases.length, 3);
    assert.throws(() =>
      save({ request: { ...request, plot: "problem-missing" } }),
    );
    const proposal = save();
    assert.ok(
      assistantReviewChanges(proposal).some(
        (c) => c.id === plot && c.after.includes("High offset"),
      ),
    );
    assistant.apply(proposal.id);
    const item = read({ investigations: true }).investigations.items[0];
    assert.equal(item.status, "ready");
    assert.equal(item.request.plot, plot);
    const replay = save({ id: item.id, name: "Offset comparison" });
    assert.ok(
      assistantReviewChanges(replay).some(
        (c) =>
          c.id === plot &&
          c.before.includes("High offset") &&
          c.after.includes("Offset comparison"),
      ),
    );
    assistant.apply(replay.id);
    session.undo();
    assert.equal(savedInvestigations(session.state)[0].name, "High offset");
    saveEngineeringProblem(session, {
      id: plot,
      name: "Revised",
      space: { ...space, cases: [...space.cases].reverse() },
    });
    const page = (await decodeWorkspace(archive(session.native()))).page;
    assert.deepEqual(page.plots, []);
    const saved = savedInvestigations(page)[0];
    assert.equal(saved.id, item.id);
    const resolved = resolveInvestigation(page, saved);
    assert.equal(resolved.request.caseIndex, 2);
    const work = studyContext(page, plot);
    assert.equal(work.problems[0].investigations, undefined);
    assert.deepEqual(
      candidateRobustness({ ...page, ...work }, ids, resolved.request).rows.map(
        (r) => r.passed,
      ),
      [4, 8],
    );
    removeInvestigation(session, item.id);
    assert.equal(session.state.problems[0].investigations, undefined);
    session.undo();
    assert.equal(savedInvestigations(session.state)[0].id, item.id);
  } finally {
    assistant.close();
    session.dispose();
  }
}

const s = new RegionSession();
const add = (text) => {
  const id = s.create();
  assert.ok(s.write(id, text).ok);
  return id;
};
try {
  const x = add("width=10 cm");
  const y = add("length=20 mm");
  const output = add("total=width+length");
  s.setResultDisplayUnit(output, "mm");
  const check = add("width<=12 cm");
  const plot = s.addPlot(output, x);
  const small = s.saveScenario("Smaller", [{ region: x, text: "width=9 cm" }]);
  const space = {
    variables: [{ id: x, low: 0.05, high: 0.14, steps: 4 }],
    requirements: [check],
    objective: { id: output, mode: "max" },
    cases: [
      { name: "Short", inputs: { [y]: 0.005 } },
      { name: "Long", inputs: { [y]: 0.03 } },
    ],
  };
  setDesignSpace(s, plot, space);
  const request = {
    plot,
    caseIndex: 1,
    ranges: [{ input: x, low: -1, high: 1 }],
    target: { mode: "atLeast", value: 95 },
    samples: 8,
    seed: 2027,
    corners: true,
  };
  const data = {
    name: " Both ends ",
    note: "Check before ordering",
    ids: [small, s.state.active],
    request,
  };
  const before = s.state;
  const id = saveInvestigation(s, data);
  const entry = savedInvestigations(s.state)[0];
  assert.equal(entry.id, id);
  assert.equal(entry.name, "Both ends");
  assert.equal(entry.caseName, "Short");
  assert.equal(entry.request.ranges[0].unit, "cm");
  assert.equal(entry.request.output, output);
  assert.equal(entry.request.target.unit, "mm");
  assert.equal(data.request.output, undefined);
  assert.deepEqual(s.state.plots[0].study.space, before.plots[0].study.space);
  assert.deepEqual(s.state.contexts, before.contexts);
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  const search = {
    ...request,
    caseIndex: "all",
    from: small,
    inputs: [{ input: x, low: 8, high: 10 }],
  };
  const searchId = saveInvestigation(s, {
    ...data,
    name: "All cases",
    request: search,
  });
  const discoveryId = saveInvestigation(s, {
    ...data,
    name: "Find limits",
    request: { ...search, expansion: 0.15 },
  });
  const all = savedInvestigations(s.state);
  assert.equal(all[1].request.inputs[0].unit, "cm");
  assert.deepEqual(
    all.map((v) => v.id),
    [id, searchId, discoveryId],
  );
  const decoded = await decodeWorkspace(archive(s.native()));
  const page = decoded.page;
  assert.deepEqual(savedInvestigations(page), all);
  const [a, b, c] = savedInvestigations(page).map((v) =>
    resolveInvestigation(page, v),
  );
  const compare = (page, a) => candidateRobustness(page, a.ids, a.request);
  assert.deepEqual(compare(page, a), compare(before, entry));
  assert.deepEqual(robustSearch(page, b.request), robustSearch(before, search));
  assert.deepEqual(
    discoverAssumptions(page, c.request),
    discoverAssumptions(before, { ...search, expansion: 0.15 }),
  );
  // Shared report panels are independent of the personal investigation notes.
  const report = liveReport(page, {
    title: "Live",
    columns: 1,
    width: 800,
    height: 600,
    panels: [{ id: "space", source: plot, kind: "space", span: 1 }],
  });
  assert.equal(savedInvestigations(report.page).length, 0);
  assert.deepEqual(report.page.plots[0].study.space, page.plots[0].study.space);
  assert.ok(!JSON.stringify(report).includes(data.note));

  const original = s.document;
  for (const patch of [
    { name: "  " },
    { name: "bOTH ENDS" },
    { note: 5 },
    { extra: true },
    { id: "bad" },
    { ids: [] },
    { ids: [small, small] },
    { ids: ["unknown"] },
    { ids: ["trial"] },
    ...[
      { from: "trial" },
      { from: "missing" },
      { plot: "missing" },
      { caseIndex: -1 },
      { caseIndex: 3 },
      { output: "unknown" },
      { seed: -1 },
      { samples: 100000 },
      { expansion: 0 },
      { expansion: "0.2" },
      { inputs: [{ input: x, low: 3, high: 2 }] },
      { inputs: [{ input: x, low: 2, high: 3, unit: "mm" }] },
      { target: { mode: "atMost", value: 1, unit: "m" } },
      { corners: "yes" },
      { ranges: [{ input: y, low: -1, high: 1, unit: "m" }] },
      { ranges: [{ input: x, low: -1, high: 1, more: true }] },
      { unverified: true },
    ].map((patch) => ({ request: { ...search, ...patch } })),
    { request: { ...request, expansion: 0.2 } },
    { request: { ...request, inputs: search.inputs } },
  ])
    assert.throws(() =>
      saveInvestigation(s, { ...data, name: "Invalid", ...patch }),
    );
  assert.throws(() => removeInvestigation(s, "missing"));
  assert.throws(() =>
    s.setInvestigation(plot, { space, investigations: [entry] }),
  );
  assert.equal(s.document, original);
  for (const change of [
    (x) => x.push(structuredClone(x[0])),
    (x) => (x[0].extra = true),
    (x) => (x[0].request.plot = "wrong"),
    (x) => x[0].ids.push("trial"),
    (x) => delete x[0].caseName,
    (x) => delete x[0].request.ranges[0].unit,
    (x) => (x[0].request.ranges[0].low = 1),
    (x) => (x[1].request.inputs = []),
    (x) => (x[2].request.expansion = 0),
  ]) {
    const bad = structuredClone(page);
    change(bad.plots[0].study.investigations);
    assert.throws(() => validateWorkspaceData(bad, []));
  }
  const title = saveInvestigation(s, {
    ...data,
    id,
    name: "Revised",
    note: "",
  });
  assert.equal(title, id);
  assert.equal(savedInvestigations(s.state)[0].name, "Revised");
  assert.equal(savedInvestigations(s.state).length, 3);
  s.undo();
  assert.deepEqual(savedInvestigations(s.state), all);
  removeInvestigation(s, searchId);
  assert.deepEqual(
    savedInvestigations(s.state).map((x) => x.id),
    [id, discoveryId],
  );
  s.undo();

  // Named scope follows the original case through reordering, even when
  // the entire plot setup is replaced. Never fall back to a different case.
  s.setInvestigation(plot, {
    space: { ...space, cases: [...space.cases].reverse() },
  });
  assert.deepEqual(savedInvestigations(s.state), all);
  const reordered = resolveInvestigation(s.state, entry);
  assert.equal(reordered.request.caseIndex, 2);
  assert.equal(
    compare(s.state, reordered).rows[0].baseline.value,
    compare(page, a).rows[0].baseline.value,
  );
  setDesignSpace(s, plot, { ...space, cases: [space.cases[1]] });
  assert.throws(() => resolveInvestigation(s.state, entry), /Short/);
  assert.equal(resolveInvestigation(s.state, b).request.caseIndex, "all");
  const stale = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(savedInvestigations(stale), all);
  const missing = structuredClone(stale);
  missing.contexts = missing.contexts.filter((c) => c.id !== small);
  validateWorkspaceData(missing, []);
  assert.throws(() => resolveInvestigation(missing, b), /missing/);
  s.undo();
  s.setResultDisplayUnit(output, "cm");
  assert.throws(() => resolveInvestigation(s.state, b), /threshold/);
  s.undo();
  assert.ok(s.write(x, "width=100 mm").ok);
  assert.throws(() => resolveInvestigation(s.state, b), /authored unit/);
  s.undo();

  setDesignSpace(s, plot, null);
  assert.equal(sourceOf(s.state, plot).study, undefined);
  s.setInvestigation(plot, { space });
  assert.deepEqual(savedInvestigations(s.state), all);
  s.setInvestigation(plot, null);
  const noSpace = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(savedInvestigations(noSpace), all);
  assert.throws(
    () => resolveInvestigation(noSpace, entry),
    /Restore Design Space/,
  );
  for (const item of all) removeInvestigation(s, item.id);
  assert.equal(s.state.plots[0].study, undefined);
  s.undo();
  assert.equal(savedInvestigations(s.state)[0].id, discoveryId);
} finally {
  s.dispose();
}
console.log(
  "Named investigations roundtrip, rerun, retain scopes, reject stale settings, and undo edits.",
);
