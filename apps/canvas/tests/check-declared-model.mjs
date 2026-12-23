/** Python models get the worksheet's own checks: parity, failure handling,
 * approval, repeatability, budgets and the CLI contract. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkspaceFromDsl } from "manifold-canvas/headless";
import { studyWorkspace } from "manifold-canvas/agent";
import {
  checkDeclaredModel,
  parseModelDeclaration,
} from "../src/regions/declaredModel.ts";
import { openPythonModel } from "../tools/python-model.mjs";

const example = fileURLToPath(
  new URL("../../../docs/examples/python-inverter/", import.meta.url),
);
const python = process.env.PYTHON || "python3";
const dir = mkdtempSync(join(tmpdir(), "manifold-declared-model-"));
const near = (a, b, tol, message) =>
  assert(Math.abs(a - b) <= tol, `${message ?? ""} ${a} vs ${b}`);
const declare = (overrides = {}) =>
  parseModelDeclaration({
    manifoldModel: 1,
    name: "Test",
    python: { file: "model.py" },
    inputs: { x: { value: 2, role: "uncertain" } },
    gates: [{ output: "y", max: 10 }],
    ...overrides,
  });
const checkPython = async (source, declaration, options) => {
  const file = join(dir, "model.py");
  writeFileSync(file, source);
  const running = await openPythonModel({
    file,
    functionName: "evaluate",
    python,
  });
  try {
    return await checkDeclaredModel(
      declaration,
      (calls) => running.evaluate(calls),
      options,
    );
  } finally {
    running.close();
  }
};

try {
  // 1. Parity: one model in both forms gives one answer.
  {
    const declaration = parseModelDeclaration(
      JSON.parse(readFileSync(join(example, "inverter.model.json"), "utf8")),
    );
    const running = await openPythonModel({
      file: join(example, declaration.file),
      functionName: declaration.function,
      python,
    });
    let inPython;
    try {
      assert.equal(running.tracks, true);
      inPython = await checkDeclaredModel(
        declaration,
        (calls) => running.evaluate(calls),
        { yieldSigmaPct: 3, yieldSamples: 400, yieldSeed: 7, limit: 64 },
      );
    } finally {
      running.close();
    }
    const ws = createWorkspaceFromDsl(`
workspace "Same inverter"
input i_load = 65 @role(requirement)
input t_amb = 25 @role(environment)
input r_ds = 0.0079 @role(decision) @bounds(0.003, 0.02)
input r_th_base = 0.54 @role(decision) @bounds(0.25, 1.2)
input w_sink = 84 @role(decision) @bounds(40, 140)
input r_fan = 31 @role(decision) @bounds(15, 45)
input c_th = 45 @role(uncertain) @bounds(30, 60)
eq p_loss = i_load^2 * r_ds + 8
eq r_th = r_th_base * (80 / w_sink) * (30 / r_fan)
eq t_junction = t_amb + p_loss * r_th
eq t_peak = t_amb + 1.8 * p_loss * r_th * (1 - exp(-90 / (r_th * c_th)))
eq fan_gap = 90 - w_sink / 2 - r_fan
eq bom_cost = 12 * 0.008 / r_ds + 10 * 0.55 / r_th_base + 8 * w_sink / 80
check t_junction <= 95
check t_peak <= 95
check fan_gap >= 10
check bom_cost <= 36
corner hot "Hot ambient" {
  t_amb = 58
}
`);
    try {
      const distributions = [
        "i_load",
        "r_ds",
        "r_th_base",
        "w_sink",
        "r_fan",
        "c_th",
      ].map((name) => ({ input: `@${name}`, sigmaPct: 3 }));
      const sheet = studyWorkspace(ws, {
        gates: true,
        critique: true,
        flip: { limit: 64 },
        yield: { distributions, samples: 400, seed: 7 },
      });
      const outputOf = (label) => label.split(" ")[0];
      const gateKey = (g) =>
        `${g.label.startsWith("Surge") ? "t_peak" : outputOf(g.label)}@${g.scenarioLabel}`;
      const python = new Map(inPython.gates.gates.map((g) => [gateKey(g), g]));
      assert.equal(sheet.gates.gates.length, 8);
      for (const g of sheet.gates.gates) {
        const other = python.get(gateKey(g));
        near(other.value, g.value, 1e-9 * Math.abs(g.value), gateKey(g));
        near(other.relMargin, g.relMargin, 1e-9, gateKey(g));
        assert.equal(other.pass, g.pass);
      }
      const asked = (critique) => critique.findings.map((f) => f.kind).sort();
      assert.deepEqual(asked(inPython.critique), asked(sheet.critique));
      assert.equal(
        inPython.critique.checkedDecisions,
        sheet.critique.checkedDecisions,
      );
      const flips = (flip) =>
        Object.fromEntries(
          flip.assumptions.map((a) => [a.name, a.up?.delta ?? a.down.delta]),
        );
      const [a, b] = [flips(inPython.flip), flips(sheet.flip)];
      assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
      for (const name of Object.keys(a))
        near(a[name], b[name], 1e-3 * Math.abs(b[name]), `flip ${name}`);
      assert.equal(inPython.yield.passCount, sheet.yield.passCount);
    } finally {
      ws.dispose();
    }
    assert(inPython.tracked.hot.p_loss > 40);
    assert(inPython.notRun.some((r) => r.check === "open loops"));
  }

  // 2. A function without `track`, and one that prints, still work.
  {
    const r = await checkPython(
      `print("loading")\ndef evaluate(x):\n    print("noise")\n    return {"y": 4 * x["x"]}\n`,
      declare(),
    );
    assert.equal(r.pass, true);
    const y = r.flip.assumptions.find((a) => a.name === "y");
    near(y.up.delta, 2, 1e-3, "An untracked output can still be wrong");
    near(r.flip.assumptions.find((a) => a.name === "x").up.value, 2.5, 1e-3);
  }

  // 3. No usable number is unresolved, never a pass.
  for (const [body, why] of [
    ["raise ValueError('did not converge')", /ValueError: did not converge/],
    ["return {'other': 1}", /did not return a finite "y"/],
    ["return {'y': float('nan')}", /did not return a finite "y"/],
    ["return {'y': 'cold'}", /y is str, not a number|could not convert/],
    ["return {'y': True}", /bool/],
    ["return 4", /returned int, not a dict/],
  ]) {
    const r = await checkPython(`def evaluate(x):\n    ${body}\n`, declare(), {
      minYieldPct: 1,
      yieldSigmaPct: 1,
      yieldSamples: 10,
    });
    assert.equal(r.pass, false);
    assert.equal(r.gates.gates[0].unresolved, true);
    assert.match(r.gates.gates[0].message, why);
    assert.equal(r.flip.decision, "unresolved");
    assert.equal(r.yield.yieldPct, 0);
  }

  // 4. Hidden state fails the check even though every gate passes.
  {
    const r = await checkPython(
      `n = 0\ndef evaluate(x):\n    global n\n    n += 1\n    return {"y": x["x"] + n * 1e-6}\n`,
      declare(),
    );
    assert.equal(r.gates.pass, true);
    assert.equal(r.repeatable, false);
    assert.equal(r.pass, false);
    assert.equal(r.critique.findings[0].kind, "not-repeatable");
  }

  // 5. A small budget reports what it left out.
  {
    const r = await checkPython(
      `def evaluate(x):\n    return {"y": x["x"]}\n`,
      declare(),
      { maxEvaluations: 5 },
    );
    assert.equal(r.flip, undefined);
    assert(
      r.notRun.some(
        (n) => n.check === "flip" && /5 evaluations/.test(n.reason),
      ),
    );
  }

  // 6. Process failures are errors, with the model's own message.
  const open = (source, options = {}) => {
    const file = join(dir, "model.py");
    writeFileSync(file, source);
    return openPythonModel({
      file,
      functionName: "evaluate",
      python,
      ...options,
    });
  };
  await assert.rejects(open("import nope_not_here\n"), /nope_not_here/);
  await assert.rejects(open("x = 1\n"), /no function 'evaluate'/);
  await assert.rejects(open("def evaluate():\n    pass\n"), /must take/);
  await assert.rejects(
    open("def evaluate(x):\n    pass\n", { python: "no-such-python" }),
    /Could not start no-such-python/,
  );
  for (const [body, options, message] of [
    ["import time; time.sleep(30)", { timeoutMs: 300 }, /within 300 ms/],
    ["import os; os._exit(7)", {}, /ended \(exit 7\)/],
  ]) {
    const running = await open(`def evaluate(x):\n    ${body}\n`, options);
    try {
      await assert.rejects(
        running.evaluate([{ inputs: { x: 1 }, factors: {} }]),
        message,
      );
    } finally {
      running.close();
    }
  }

  // 7. Declarations are validated before anything runs.
  for (const [bad, message] of [
    [{ manifoldModel: 2 }, /manifoldModel/],
    [{ surprise: 1 }, /Unknown field "surprise"/],
    [{ python: { file: "model.sh" } }, /\.py/],
    [{ python: { file: "model.py", command: "ls" } }, /Unknown field/],
    [{ inputs: {} }, /1–128 inputs/],
    [{ inputs: { "a b": 1 } }, /must be a name/],
    [{ inputs: { x: { value: "2" } } }, /finite number/],
    [{ inputs: { x: { value: 2, role: "boss" } } }, /role must be/],
    [{ inputs: { x: { value: 2, range: [3, 1] } } }, /low below high/],
    [{ gates: [] }, /gates, outputs or both/],
    [{ gates: [{ output: "y" }] }, /max or min/],
    [
      {
        gates: [
          { output: "y", max: 1 },
          { output: "y", max: 2 },
        ],
      },
      /once/,
    ],
    [{ corners: { hot: { inputs: { z: 1 } } } }, /not a declared input/],
    [{ corners: { original: { inputs: { x: 1 } } } }, /design itself/],
  ])
    assert.throws(() => declare(bad), message);

  // 8. CLI: describes without approval, runs with it, and exits on the verdict.
  {
    const cli = fileURLToPath(
      new URL("../tools/manifold.mjs", import.meta.url),
    );
    const run = (...args) =>
      spawnSync(process.execPath, [cli, "check-model", ...args], {
        encoding: "utf8",
      });
    const marker = join(dir, "ran");
    writeFileSync(
      join(dir, "model.py"),
      `open(${JSON.stringify(marker)}, "a").close()\ndef evaluate(x):\n    return {"y": x["x"]}\n`,
    );
    const declaration = join(dir, "test.model.json");
    const write = (max) =>
      writeFileSync(
        declaration,
        JSON.stringify({
          manifoldModel: 1,
          python: { file: "model.py" },
          inputs: { x: 2 },
          gates: [{ output: "y", max }],
        }),
      );
    write(10);
    const described = run(declaration);
    assert.equal(described.status, 0, described.stderr);
    assert.equal(JSON.parse(described.stdout).executed, false);
    assert.throws(() => readFileSync(marker), "Nothing ran without approval");

    const report = join(dir, "report.md");
    const ran = run(
      declaration,
      "--allow-execution",
      "--python",
      python,
      "--report",
      report,
    );
    assert.equal(ran.status, 0, ran.stderr);
    const result = JSON.parse(ran.stdout);
    assert.equal(result.pass, true);
    assert.match(result.source.sha256, /^[0-9a-f]{64}$/);
    readFileSync(marker);
    assert.match(readFileSync(report, "utf8"), /What would flip this/);
    write(1);
    assert.equal(run(declaration, "--allow-execution").status, 3);
    assert.equal(
      run(declaration, "--allow-execution", "--max-evaluations", "0").status,
      2,
    );
    write("ten");
    assert.equal(run(declaration, "--allow-execution").status, 2);
    write(10);
    writeFileSync(join(dir, "model.py"), "import nope_not_here\n");
    const broken = run(declaration, "--allow-execution");
    assert.equal(broken.status, 4);
    assert.match(broken.stderr, /nope_not_here/);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Declared model checks passed (worksheet parity, tracking, unresolved results, repeatability, budgets, process failures, validation, CLI).",
);
