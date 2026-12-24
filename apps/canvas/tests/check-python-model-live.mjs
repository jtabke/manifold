/** Approved Python functions as live parts of the worksheet: every engine must agree
 * with the function itself, and a failure must never look like a pass. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHeadlessWorkspace } from "manifold-canvas/headless";
import { editCanvasWorkspace } from "manifold-canvas/agent-canvas";
import { compileDagKernel } from "../src/regions/compiledKernel.ts";
import { parseModelDeclaration } from "../src/regions/declaredModel.ts";
import { RegionSession } from "../src/regions/document.ts";
import { evaluateExternalNodeStatus } from "../src/regions/externalComputeNode.ts";
import { batched, setLiveModelHost } from "../src/regions/liveModels.ts";
import { lineDiff } from "../src/regions/lineDiff.ts";
import {
  evaluateFit,
  fitErrorPct,
  fitRunCount,
  fitRuns,
  planFitRuns,
} from "../src/regions/modelApproximation.ts";
import { addPythonModel } from "../src/regions/pythonModel.ts";
import { studyWorkerPage } from "../src/regions/renderers/studyWorkerPage.ts";
import { runUnifiedStudy } from "../src/regions/unifiedStudy.ts";
import { project, sweep } from "../src/regions/worksheetProjection.ts";
import { openLiveModels } from "../tools/python-model-live.mjs";

const example = new URL(
  "../../../docs/examples/python-inverter/",
  import.meta.url,
);
const raw = JSON.parse(readFileSync(new URL("inverter.model.json", example)));
/** The example, restated here so results have an independent reference. */
const reference = (x) => {
  const p = x.i_load ** 2 * x.r_ds + 8;
  const r = x.r_th_base * (80 / x.w_sink) * (30 / x.r_fan);
  return {
    t_junction: x.t_amb + p * r,
    t_peak: x.t_amb + 1.8 * p * r * (1 - Math.exp(-90 / (r * x.c_th))),
    fan_gap: 90 - x.w_sink / 2 - x.r_fan,
    bom_cost: 0.096 / x.r_ds + 5.5 / x.r_th_base + 0.1 * x.w_sink,
  };
};
const near = (a, b, tolerance = 1e-9) =>
  assert(
    Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)),
    `${a} is not ${b}`,
  );
const count = { requests: 0, points: 0 };
const counted = (host) => (node) => {
  const model = host(node);
  counted.models ??= new Map();
  if (!counted.models.has(model))
    counted.models.set(model, {
      ...model,
      run(calls) {
        count.requests++;
        count.points += calls.length;
        return model.run(calls);
      },
    });
  return counted.models.get(model);
};
const reset = () => Object.assign(count, { requests: 0, points: 0 });
const valueOf = (session, id) => {
  const p = project(session.state);
  return p.solved.values.get(p.statements.get(id).name)?.value;
};
const add = (session, text) => {
  const id = session.create({ x: 0, y: 3000 + session.state.regions.length });
  assert.equal(session.write(id, text).ok, true);
  return id;
};

const dir = mkdtempSync(join(tmpdir(), "manifold-python-live-"));
const live = openLiveModels(fileURLToPath(example));
try {
  setLiveModelHost(counted(live.host));
  const session = new RegionSession();
  const block = addPythonModel(session, {
    model: "inverter",
    declaration: parseModelDeclaration(raw),
  });
  const spare = add(session, "spare = 95 degC - t_peak");
  const nominal = Object.fromEntries(
    Object.entries(raw.inputs).map(([k, v]) => [k, v.value]),
  );

  // Values, and equations that follow from them, need no stored result.
  near(
    valueOf(session, block.outputs.t_peak),
    reference(nominal).t_peak + 273.15,
  );
  near(valueOf(session, spare), 95 - reference(nominal).t_peak);
  const spec = session.state.regions.find((r) => r.id === block.view).liveView
    .panels[0].external;
  assert.equal(
    evaluateExternalNodeStatus(session.state, spec).state,
    "current",
  );

  // A plot through the function takes one request.
  reset();
  const [line] = sweep(session.state, {
    input: block.inputs.i_load,
    outputs: [spare],
    low: 40,
    high: 100,
  });
  assert.equal(count.requests, 1);
  for (const { x, y } of line.points)
    near(y, 95 - reference({ ...nominal, i_load: x }).t_peak);

  // The compiled engine agrees, and so does its slope.
  const kernel = compileDagKernel(
    session.state,
    [spare],
    block.checks,
    new Set([block.inputs.w_sink]),
  );
  assert(kernel);
  for (const w of [60, 84, 120]) {
    kernel.evaluate({ [block.inputs.w_sink]: w / 1000 });
    near(
      kernel.valueOf(spare),
      95 - reference({ ...nominal, w_sink: w }).t_peak,
    );
  }
  const slope = kernel.gradient({}, spare, [block.inputs.w_sink]).partials[
    block.inputs.w_sink
  ];
  const at = (w) => reference({ ...nominal, w_sink: w }).t_peak;
  near(slope, (-(at(84.001) - at(83.999)) / 0.002) * 1000, 1e-5);

  // The solver repairs a failing design, and the function confirms its answer.
  session.write(block.inputs.i_load, "i_load = 80 A");
  const { solve } = runUnifiedStudy(session.state, { solve: true });
  assert.equal(solve.solved, true);
  const design = { ...nominal, i_load: 80 };
  for (const change of solve.changes)
    design[change.name] =
      change.name === "w_sink" || change.name === "r_fan"
        ? change.solvedValue * 1000
        : change.solvedValue;
  assert.equal(design.i_load, 80);
  for (const t_amb of [25, 58]) {
    const r = reference({ ...design, t_amb });
    assert(r.t_junction <= 95 + 1e-6 && r.t_peak <= 95 + 1e-6);
    assert(r.fan_gap >= 10 - 1e-6 && r.bom_cost <= 36 + 1e-6);
  }

  // Scatter sends its samples together.
  reset();
  const study = runUnifiedStudy(session.state, {
    yield: { sigmaPct: 3, samples: 200 },
  }).yield;
  assert.equal(study.samples, 200);
  assert(count.requests <= 3 && count.points >= 400, JSON.stringify(count));
  session.undo();

  // Background workers get a reduced page. It must compute the same values, and with
  // no function at hand it must have none, never the typed placeholder.
  const reduced = structuredClone(studyWorkerPage(session.state));
  const costOf = (page) => {
    const p = project(page);
    return p.solved.values.get("bom_cost")?.value;
  };
  near(costOf(reduced), reference(nominal).bom_cost);
  setLiveModelHost(undefined);
  assert.equal(
    costOf(structuredClone(studyWorkerPage(session.state))),
    undefined,
  );
  setLiveModelHost(counted(live.host));

  // Other units are refused, not converted by accident.
  session.write(block.inputs.i_load, "i_load = 65 mm");
  assert.match(
    project(session.state).errors.get(block.outputs.t_peak),
    /i_load has other units than inverter expects \(A\)/,
  );
  session.undo();

  // A function that fails for some inputs leaves those checks unresolved.
  const partial = new RegionSession();
  const fragile = addPythonModel(partial, {
    model: "fragile",
    declaration: parseModelDeclaration({
      manifoldModel: 1,
      name: "Fragile",
      python: { file: "fragile.py" },
      inputs: { load: { value: 1, role: "decision", range: [0, 10] } },
      gates: [{ output: "stress", max: 100 }],
    }),
  });
  const other = add(partial, "plain = 2");
  add(partial, "plain <= 3");
  setLiveModelHost(() => ({
    version: "1",
    run: (calls) =>
      calls.map(({ inputs: { load } }) =>
        load > 5
          ? { error: "ValueError: outside the table" }
          : { outputs: { stress: 10 * load }, tracked: {} },
      ),
  }));
  const gatesAt = (load) => {
    partial.write(fragile.inputs.load, `load = ${load}`);
    return runUnifiedStudy(partial.state, { gates: true }).gates;
  };
  assert.equal(gatesAt(2).pass, true);
  const broken = gatesAt(7);
  assert.equal(broken.pass, false);
  const lost = broken.gates.find((g) => g.unresolved);
  assert.match(lost.message, /outside the table/);
  assert.equal(broken.gates.filter((g) => g.pass).length, 1);
  // The same when only a trial, not the page, reaches the bad region.
  gatesAt(2);
  const flip = runUnifiedStudy(partial.state, { flip: true }).flip;
  assert.equal(flip.decision, "passes");
  assert(partial.state.regions.some((r) => r.id === other));

  // Gathering must not change results or keep an unfinished value.
  setLiveModelHost(() => ({
    version: "2",
    run: (calls) =>
      calls.map(({ inputs: { load } }) => ({
        outputs: { stress: load },
        tracked: {},
      })),
  }));
  batched(() => project(partial.state));
  assert.equal(valueOf(partial, fragile.outputs.stress), 2);
  setLiveModelHost(undefined);
  assert.equal(valueOf(partial, fragile.outputs.stress), undefined);

  {
    // A stand-in for a slow model: exact at its runs, honest about its error, and
    // silent outside its range.
    const ranges = [
      { name: "a", low: 1, high: 5 },
      { name: "b", low: -2, high: 2 },
    ];
    const fixed = { c: 3 };
    const truth = ({ a, b, c }) => ({ y: c * a * a + Math.sin(b) * a, k: 7 });
    const runs = planFitRuns(ranges, fixed, fitRunCount(2)).map((inputs) => ({
      inputs,
      outputs: truth(inputs),
    }));
    const fit = fitRuns(ranges, fixed, runs);
    for (const r of runs)
      near(evaluateFit(fit, r.inputs).outputs.y, r.outputs.y);
    const misses = planFitRuns(ranges, fixed, 400)
      .slice(200)
      .map((x) => Math.abs(evaluateFit(fit, x).outputs.y - truth(x).y))
      .sort((p, q) => p - q);
    assert(
      misses[Math.floor(misses.length * 0.9)] <= fit.outputs.y.error,
      "the stated error is not optimistic",
    );
    assert(fitErrorPct(fit, ["y", "k"]) < 5);
    assert.equal(fitErrorPct(fit, ["other"]), 100);
    assert.match(
      evaluateFit(fit, { a: 6, b: 0, c: 3 }).error,
      /covers a from 1 to 5/,
    );
    assert.match(evaluateFit(fit, { a: 2, b: 0, c: 4 }).error, /holds c at 3/);
    // One more real run makes it exact there.
    const at = { a: 2.3, b: 0.7, c: 3 };
    const better = fitRuns(ranges, fixed, [
      ...runs,
      { inputs: at, outputs: truth(at) },
    ]);
    near(evaluateFit(better, at).outputs.y, truth(at).y);
    assert.throws(() => fitRuns(ranges, fixed, runs.slice(0, 2)), /too few/);
    // Every check that rests on it is marked.
    setLiveModelHost(() => ({
      version: "fit",
      approximate: true,
      run: (calls) =>
        calls.map(({ inputs: { load } }) => ({
          outputs: { stress: load },
          tracked: {},
        })),
    }));
    const { gates } = runUnifiedStudy(partial.state, { gates: true }).gates;
    assert.deepEqual(
      gates.map((g) => [g.label, !!g.approximate]),
      [
        ["stress <= 100", true],
        ["plain <= 3", false],
      ],
    );
    setLiveModelHost(undefined);
  }

  {
    const show = (d) =>
      d.map((l) => ({ same: " ", added: "+", removed: "-" })[l.kind] + l.text);
    assert.deepEqual(show(lineDiff("a\nb\nc\nd", "a\nx\nc\nd\ne")), [
      " a",
      "-b",
      "+x",
      " c",
      " d",
      "+e",
    ]);
    assert.deepEqual(show(lineDiff("same", "same")), [" same"]);
    const [before, after] = ["1\n1\n2\n1", "1\n2\n1\n1\n3"];
    const d = lineDiff(before, after);
    const side = (skip) =>
      d
        .filter((l) => l.kind !== skip)
        .map((l) => l.text)
        .join("\n");
    assert.equal(side("added"), before);
    assert.equal(side("removed"), after);
  }

  // The CLI solves and checks through the function, only with approval.
  const ws = createHeadlessWorkspace();
  editCanvasWorkspace(ws, {
    expectedDocumentId: ws.read().id,
    edits: [
      { operation: "addPythonModel", model: "inverter", declaration: raw },
    ],
  });
  mkdirSync(join(dir, "work"));
  const file = join(dir, "work", "inverter.manifold");
  writeFileSync(file, ws.export());
  const cli = (...args) => {
    const run = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url)),
        ...args,
      ],
      { encoding: "utf8" },
    );
    return { status: run.status, body: JSON.parse(run.stdout || run.stderr) };
  };
  const folder = fileURLToPath(example);
  assert.equal(cli("ci-check", file).status, 3);
  assert.equal(cli("ci-check", file, "--models", folder).status, 2);
  const approved = ["--models", folder, "--allow-execution"];
  const checked = cli("ci-check", file, ...approved);
  assert.equal(checked.status, 0, JSON.stringify(checked.body).slice(0, 600));
  assert(
    !checked.body.critique.findings.some(
      (f) => f.kind === "external-result-missing",
    ),
  );
  const request = join(dir, "solve.json");
  writeFileSync(request, JSON.stringify({ solve: true }));
  const solved = cli("study", file, "--request", request, ...approved);
  assert.equal(solved.body.solve.solved, true);
  console.log(
    "Live Python functions: values, plots, compiled slopes, solver, scatter, units, honest failures, approximation, code changes and CLI pass.",
  );
} finally {
  setLiveModelHost(undefined);
  await live.close();
  rmSync(dir, { recursive: true, force: true });
}
