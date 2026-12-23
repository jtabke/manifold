/** Yield honesty across corners, structural model critique, and the two flagship
 * examples whose missing physics motivated both. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openHeadlessWorkspace } from "manifold-canvas/headless";
import {
  agentCapabilities,
  ciCheckWorkspace,
  editWorkspace,
  studyWorkspace,
} from "manifold-canvas/agent";
import {
  editCanvasWorkspace,
  inspectCanvasWorkspace,
} from "manifold-canvas/agent-canvas";
import { RegionSession } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { analyzeModelCritique } from "../src/regions/modelCritique.ts";
import { populateStarterWorkbench } from "../src/regions/starterWorkbenches.ts";
import { buildPageFromDsl } from "../src/regions/systemDsl.ts";
import { createUnifiedEvaluator } from "../src/regions/unifiedSystem.ts";
import { runUnifiedStudy } from "../src/regions/unifiedStudy.ts";

const example = (name) =>
  readFileSync(
    new URL(`../../../docs/examples/${name}.manifold`, import.meta.url),
    "utf8",
  );
const withDsl = (source, run) => {
  const { session, symbols } = buildPageFromDsl(source);
  try {
    return run(session.state, symbols, session);
  } finally {
    session.dispose();
  }
};
const critiqueOf = (page, options) => analyzeModelCritique(page, options);
const kinds = (report) => report.findings.map((f) => f.kind);
const near = (a, b, tol, message) =>
  assert(Math.abs(a - b) <= tol, `${message}: ${a} vs ${b}`);
const edit = (ws, edits) =>
  editWorkspace(ws, { expectedDocumentId: ws.read().id, edits });

// 1. A trial or scattered input must not replace a corner's own value.
withDsl(
  `
workspace "Corner yield"
input t_amb = 25 @role(environment)
input rise = 36.9 @role(decision) @bounds(10, 60)
eq t_junc = t_amb + rise
check t_junc <= 95
corner hot "Hot" {
  t_amb = 58
}
`,
  (page, symbols) => {
    const evaluator = createUnifiedEvaluator(page, { allScenarios: true });
    const at = (summary, label) =>
      summary.gates.find((g) => g.scenarioLabel === label).value;
    const moved = evaluator.evaluate({ [symbols.t_amb]: 20 });
    near(at(moved, "Original"), 56.9, 1e-9, "Original follows the trial");
    near(at(moved, "Hot"), 94.9, 1e-9, "Hot keeps its own ambient");
    near(
      at(
        evaluator.evaluate(
          {},
          { [page.contexts[1].id]: { [symbols.t_amb]: 60 } },
        ),
        "Hot",
      ),
      96.9,
      1e-9,
      "An explicit corner input applies to that corner",
    );

    const hot = (y) => y.gates.find((g) => g.scenarioLabel === "Hot");
    const auto = runUnifiedStudy(page, {
      yield: { sigmaPct: 3, samples: 2000, seed: 1 },
    }).yield;
    assert.deepEqual(auto.variedInputs, [symbols.rise]);
    assert.equal(auto.heldFixed[0].name, "t_amb");
    near(hot(auto).meanValue, 94.9, 0.2, "Hot yield is centered on Hot");
    assert(
      auto.yieldPct > 40 && auto.yieldPct < 70,
      `0.1 K margin must be close to a coin flip, got ${auto.yieldPct}%`,
    );

    // Scatter requested on the corner input is centered on each corner's value.
    for (const [spec, sigma] of [
      [{ sigmaAbs: 2 }, 2],
      [{ sigmaPct: 10 }, 5.8],
    ]) {
      const y = runUnifiedStudy(page, {
        yield: {
          samples: 4000,
          seed: 1,
          distributions: [{ input: "@t_amb", ...spec }],
        },
      }).yield;
      near(hot(y).meanValue, 94.9, 0.4, "Hot scatter center");
      near(hot(y).stdMargin, sigma, 0.1 * sigma, "Hot scatter width");
    }
    // An absolute range has no corner-relative meaning, so Hot stays at 58.
    const range = runUnifiedStudy(page, {
      yield: {
        samples: 100,
        distributions: [{ input: "@t_amb", low: 10, high: 30 }],
      },
    }).yield;
    near(hot(range).stdMargin, 0, 1e-9, "Range leaves the corner fixed");

    for (const bad of [
      { sigmaPct: 3, distributions: [{ input: "@rise", sigmaPct: 1 }] },
      { sigmaPct: 0 },
      { samples: 100 },
    ])
      assert.throws(() => runUnifiedStudy(page, { yield: bad }));
  },
);

// 2. Decisions: free, opposed and inert.
const beam = (extra) => `
workspace "Beam"
input width = 20 mm @role(decision) @bounds(5 mm, 50 mm)
input color = 3 @role(decision) @bounds(1, 9)
eq stress = (400 N) / (width * (10 mm))
check stress <= 4 MPa
${extra}`;
withDsl(beam(""), (page, symbols) => {
  const report = critiqueOf(page);
  assert.equal(report.ok, false);
  assert.equal(report.checkedDecisions, 2);
  const free = report.findings.find((f) => f.kind === "one-sided-decision");
  assert.equal(free.target, symbols.width);
  assert.match(free.summary, /^Increasing width/);
  assert.equal(
    report.findings.find((f) => f.kind === "inert-decision").target,
    symbols.color,
  );
});
withDsl(beam("eq area = width * (10 mm)\ncheck area <= 400 mm^2"), (page) => {
  assert(
    !kinds(critiqueOf(page)).includes("one-sided-decision"),
    "An opposing limit is a real trade-off",
  );
});
withDsl(beam("eq area = width * (10 mm)"), (page, symbols) => {
  assert(kinds(critiqueOf(page)).includes("one-sided-decision"));
  assert(
    !kinds(
      critiqueOf(page, { objective: { id: symbols.area, mode: "min" } }),
    ).includes("one-sided-decision"),
    "An opposing objective is a real trade-off",
  );
});

// 3. Bounds, margins, corners and missing roles.
withDsl(
  `
workspace "Ranges"
input a = 10 @role(decision) @bounds(1, 10)
input k = 7 @role(uncertain) @bounds(1, 5)
input spare = 1
eq y = a * 1
eq z = k * 1
check y >= 9.95
check y <= 20
check z <= 100
corner same "Same" {
  spare = 2
}
corner own "Own" {
  a = 12
}
`,
  (page) => {
    const found = kinds(critiqueOf(page));
    for (const kind of [
      "at-bound",
      "outside-bounds",
      "inert-corner",
      "corner-specific-decision",
      "thin-margin",
    ])
      assert(found.includes(kind), `${kind} missing from ${found}`);
    assert(!kinds(critiqueOf(page, { thinMargin: 0 })).includes("thin-margin"));
    assert.throws(() => critiqueOf(page, { thinMargin: 2 }));
  },
);
withDsl(
  `
workspace "No roles"
input a = 1
eq y = a * 1
check y <= 20
`,
  (page) => {
    const report = critiqueOf(page);
    assert.deepEqual(kinds(report), ["roles-missing"]);
    assert.equal(report.ok, true, "Information alone is not a warning");
  },
);

// 4. Open loop appears without a closure and clears with one.
const drone = (closure) => `
workspace "Drone"
input m_gross = 10 kg
input payload = 5 kg
eq battery = 0.2 * m_gross
eq m_total = payload + battery
eq thrust = m_gross * (9.81 m/s^2)
check thrust <= 80 N
${closure}`;
withDsl(drone(""), (page, symbols) => {
  const loop = critiqueOf(page).findings.find((f) => f.kind === "open-loop");
  assert.equal(loop.target, symbols.m_total);
  // The same page, evaluated at its typed mass, wrongly fails.
  assert.equal(createUnifiedEvaluator(page).evaluate().pass, false);
});
withDsl(
  drone("closure mass {\n  guess m_gross -> target m_total\n}"),
  (page, symbols) => {
    assert(!kinds(critiqueOf(page)).includes("open-loop"));
    const gate = createUnifiedEvaluator(page).evaluate().gates[0];
    near(gate.value, 6.25 * 9.81, 0.05, "Default gates use the closed mass");
    const solve = runUnifiedStudy(page, { solve: true }).solve;
    assert(
      !solve.changes.some((c) => c.id === symbols.m_gross),
      "A solver must not choose a value the closure computes",
    );
  },
);

// 5. Inverter example: fan size has a thermal cost, and CI reports true yield.
{
  const ws = await openHeadlessWorkspace(example("inverter-unified-solve"));
  try {
    const study = studyWorkspace(ws, { critique: true, solve: true });
    assert.equal(study.solve.status, "solved");
    const critique = studyWorkspace(ws, { critique: true }).critique;
    assert.deepEqual(critique.findings, []);
    // The critique attached to a solve describes the proposed design.
    const solved = studyWorkspace(ws, { solve: true });
    assert(kinds(solved.critique).includes("thin-margin"));
    assert.equal(
      studyWorkspace(ws, { solve: true, critique: false }).critique,
      undefined,
    );

    edit(
      ws,
      solved.solve.changes.map((c) => ({
        operation: "updateEquation",
        region: c.id,
        text: `${c.name} = ${c.displaySolved} ${c.unit}`,
      })),
    );
    const ci = ciCheckWorkspace(ws, {
      minYieldPct: 95,
      yieldSigmaPct: 3,
      yieldSamples: 1000,
      yieldSeed: 1,
    });
    assert.equal(ci.gates.pass, true, "Nominal gates pass at the solution");
    assert.equal(ci.pass, false, "A coin-flip design must not pass yield");
    assert(ci.yield.yieldPct < 75, `Yield ${ci.yield.yieldPct}%`);
    assert.match(ci.markdown, /Held fixed in yield:\*\* t_amb/);
    assert.match(ci.markdown, /### Model Critique/);
    assert.equal(
      ciCheckWorkspace(ws).pass,
      true,
      "Critique findings do not fail CI",
    );

    const peak = () =>
      studyWorkspace(ws, { gates: true }).gates.gates.find(
        (g) =>
          g.label.startsWith("Peak Junction") &&
          g.scenarioLabel.startsWith("Hot"),
      ).value;
    const before = peak();
    edit(ws, [
      {
        operation: "updateEquation",
        region: "@r_fan",
        text: "r_fan = 15 mm",
      },
    ]);
    assert(peak() > before + 20, "A smaller fan must run hotter");
  } finally {
    ws.dispose();
  }
}

// 6. eVTOL example and starter: battery mass feeds gross mass and the mission.
{
  const ws = await openHeadlessWorkspace(example("evtol-multi-architecture"));
  try {
    assert.equal(ciCheckWorkspace(ws).pass, true);
    assert(
      !kinds(studyWorkspace(ws, { critique: true }).critique).includes(
        "open-loop",
      ),
    );
    edit(ws, [
      {
        operation: "updateEquation",
        region: "@energy_e_spec",
        text: "energy_e_spec = 60 Wh/kg",
      },
    ]);
    const heavy = studyWorkspace(ws, {
      gates: true,
      closures: { loops: [{ input: "@hover_gross_mass", target: "@m_gross" }] },
    });
    assert(heavy.closures.variables[0].value > 145);
    assert.equal(
      heavy.gates.pass,
      false,
      "A poor battery must make the mission harder",
    );
    edit(ws, [
      {
        operation: "updateEquation",
        region: "@energy_e_spec",
        text: "energy_e_spec = 180 Wh/kg",
      },
    ]);
    const { flip } = studyWorkspace(ws, { flip: { limit: 64 } });
    assert(
      !flip.assumptions.some((a) => a.name === "hover_t_hover" && a.down),
      "A shorter hover must not fail the mission",
    );
  } finally {
    ws.dispose();
  }
  const session = new RegionSession();
  try {
    populateStarterWorkbench(session, "evtol-trade");
    assert.equal(session.state.closures.length, 1);
    assert.equal(createUnifiedEvaluator(session.state).evaluate().pass, true);
    assert(!kinds(critiqueOf(session.state)).includes("open-loop"));
  } finally {
    session.dispose();
  }
}

// A frozen alternative keeps its own design; a corner follows it. A solver may not
// claim a fix that the committed document would not have.
{
  const ws = await openHeadlessWorkspace(example("inverter-unified-solve"));
  try {
    const hot = () =>
      studyWorkspace(ws, { gates: true }).gates.gates.find(
        (g) =>
          g.scenarioLabel === "Frozen" && g.label.startsWith("Peak Junction"),
      );
    const canvasEdit = (...edits) =>
      editCanvasWorkspace(ws, { expectedDocumentId: ws.read().id, edits });
    canvasEdit({
      operation: "saveScenario",
      name: "Frozen",
      inputs: [{ region: "@t_amb", text: "t_amb = 58" }],
    });
    const frozen = studyWorkspace(ws, { solve: true });
    assert.equal(frozen.solve.solved, false);
    assert(
      frozen.critique.findings.some(
        (f) => f.kind === "corner-specific-decision" && f.label === "Frozen",
      ),
    );
    const { scenarios } = inspectCanvasWorkspace(ws).canvas;
    const { id } = scenarios.find((s) => s.label === "Frozen");
    assert.throws(() =>
      canvasEdit({ operation: "inheritScenario", scenario: "original" }),
    );
    canvasEdit({ operation: "inheritScenario", scenario: id });
    const { solve } = studyWorkspace(ws, { solve: true });
    assert.equal(solve.solved, true);
    edit(
      ws,
      solve.changes.map((c) => ({
        operation: "updateEquation",
        region: c.id,
        text: `${c.name} = ${c.displaySolved} ${c.unit}`,
      })),
    );
    assert.equal(hot().pass, true, "The committed fix reaches the corner");
  } finally {
    ws.dispose();
  }
}

// The enclosure's temperature curve uses the worksheet's own thermal path.
{
  const ws = await openHeadlessWorkspace(example("thermal-enclosure-2d-ode"));
  try {
    const peak = () =>
      studyWorkspace(ws, { gates: true }).gates.gates.find((g) =>
        g.label.startsWith("Peak Junction"),
      ).value;
    const before = peak();
    edit(ws, [
      {
        operation: "updateEquation",
        region: "@w_sink",
        text: "w_sink = 160 mm",
      },
    ]);
    assert(peak() < before - 10, "A wider heatsink must run cooler");
  } finally {
    ws.dispose();
  }
}

// 7. Agent discovery, live-canvas parity and rejection of invalid requests.
{
  const caps = agentCapabilities({ topic: "study" });
  assert.match(JSON.stringify(caps), /critique/);
  const ws = await openHeadlessWorkspace(example("inverter-unified-solve"));
  try {
    for (const critique of [{ unknown: 1 }, { thinMargin: -1 }, "yes"])
      assert.throws(
        () => studyWorkspace(ws, { critique }),
        (e) => e.code === "INVALID_INPUT",
      );
  } finally {
    ws.dispose();
  }
  withDsl(beam(""), (_page, _symbols, session) => {
    const assistant = createCanvasAssistant(session);
    assistant.begin("critique");
    const { jointSolve } = assistant.tool("critique", "inspect_canvas", {
      jointSolve: {},
    });
    assert(kinds(jointSolve.critique).includes("one-sided-decision"));
    assistant.end("critique");
  });
}

console.log(
  "Model critique checks passed (corner-honest yield, closed-loop gates, missing trade-offs, open loops, corners, bounds, margins, examples, and agent parity).",
);
