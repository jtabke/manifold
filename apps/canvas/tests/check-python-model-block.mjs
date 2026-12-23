/** Python models as canvas blocks: creation, units, corners, honest results and Undo. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHeadlessWorkspace } from "manifold-canvas/headless";
import { studyWorkspace } from "manifold-canvas/agent";
import {
  canvasAgentCapabilities,
  editCanvasWorkspace,
} from "manifold-canvas/agent-canvas";
import {
  checkDeclaredModel,
  parseModelDeclaration,
} from "../src/regions/declaredModel.ts";
import { RegionSession } from "../src/regions/document.ts";
import {
  executeExternalNodes,
  inspectExternalNodes,
} from "../src/regions/externalNodeRun.ts";
import {
  addPythonModel,
  modelFromCanvas,
  runPythonModelNode,
} from "../src/regions/pythonModel.ts";
import { project } from "../src/regions/worksheetProjection.ts";
import { modelDigest, pythonModelFolder } from "../tools/python-model.mjs";

const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const example = fileURLToPath(
  new URL("../../../docs/examples/python-inverter/", import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), "manifold-python-block-"));
const folder = join(dir, "models");
cpSync(example, folder, { recursive: true });
const raw = JSON.parse(readFileSync(join(folder, "inverter.model.json")));
const declaration = parseModelDeclaration(raw);
const models = pythonModelFolder(folder);
const near = (a, b) => assert(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const valueOf = (session, id) => {
  const p = project(session.state);
  return p.solved.values.get(p.statements.get(id).name)?.value;
};
const run = async (session, withLastEdit = false) => {
  const model = await models.model({ ...raw.python, model: "inverter" });
  const result = await executeExternalNodes(
    session.state,
    inspectExternalNodes(session.state),
    (request, outputs) =>
      runPythonModelNode(request, model.sha256, model.evaluate, outputs),
    { skipCurrent: true, digestOf: async () => model.sha256 },
  );
  if (result.views.size)
    session.recordExternalResults(result.views, withLastEdit);
  return result;
};

try {
  {
    const session = new RegionSession();
    const added = addPythonModel(session, { model: "inverter", declaration });
    assert.equal(Object.keys(added.inputs).length, 7);
    assert.equal(added.checks.length, 4);
    assert.deepEqual(added.corners, ["Hot ambient"]);
    const view = () =>
      session.state.regions.find((r) => r.id === added.view).liveView.panels[0]
        .external;

    // Nothing has run: no number may appear, least of all the placeholder zero.
    assert.equal(valueOf(session, added.outputs.t_junction), undefined);
    for (const id of added.checks)
      assert.equal(project(session.state).solved.constraints.has(id), false);

    // The first result follows an edit that created objects. That edit must survive.
    await run(session, true);
    near(
      valueOf(session, added.outputs.t_junction),
      273.15 + 45.59341013824886,
    );
    near(valueOf(session, added.outputs.fan_gap), 0.017);
    assert.equal(inspectExternalNodes(session.state)[0].state, "current");
    session.undo();
    assert.equal(inspectExternalNodes(session.state)[0].state, "uncomputed");
    session.redo();
    assert.equal(inspectExternalNodes(session.state)[0].state, "current");

    // An edit makes the result stale, and its new result joins the same Undo step.
    session.write(added.inputs.i_load, "i_load = 80 A");
    assert.equal(valueOf(session, added.outputs.t_junction), undefined);
    await run(session, true);
    const hotter = valueOf(session, added.outputs.t_junction);
    assert(hotter > 273.15 + 50);
    session.undo();
    near(valueOf(session, added.inputs.i_load), 65);
    near(
      valueOf(session, added.outputs.t_junction),
      273.15 + 45.59341013824886,
    );
    session.redo();
    near(valueOf(session, added.outputs.t_junction), hotter);
    session.undo();

    // Checks on the block match the same checks on the file alone.
    const model = await models.model({ ...raw.python, model: "inverter" });
    const alone = await checkDeclaredModel(declaration, model.evaluate);
    const block = await checkDeclaredModel(
      modelFromCanvas(session.state, view(), "Inverter"),
      model.evaluate,
    );
    const flips = (check) =>
      check.flip.assumptions.map((a) => [a.name, a.up?.changePct?.toFixed(2)]);
    assert.deepEqual(flips(block), flips(alone));

    // A second block connects to inputs that already exist, and names clashes.
    const next = structuredClone(raw);
    next.name = "Second";
    next.gates = [{ output: "noise", max: 60 }];
    delete next.corners;
    const second = addPythonModel(session, {
      model: "second",
      declaration: parseModelDeclaration(next),
    });
    assert.equal(second.inputs.i_load, added.inputs.i_load);
    const count = session.state.regions.length;
    assert.throws(
      () => addPythonModel(session, { model: "inverter", declaration }),
      /already has "t_junction"/,
    );
    next.inputs.i_load.unit = "mm";
    next.gates[0].output = "other";
    assert.throws(
      () =>
        addPythonModel(session, {
          model: "third",
          declaration: parseModelDeclaration(next),
        }),
      /already has "i_load" with other units/,
    );
    assert.throws(
      () => addPythonModel(session, { model: "../up", declaration }),
      /models folder/,
    );
    assert.equal(session.state.regions.length, count);
  }

  {
    // Agents add the same block to a file, but cannot run it.
    const ws = createHeadlessWorkspace();
    const schema = canvasAgentCapabilities({ operation: "addPythonModel" });
    assert.deepEqual(schema.required, ["model", "declaration"]);
    assert.match(
      JSON.stringify(canvasAgentCapabilities({ topic: "canvas.pythonModel" })),
      /cannot run it or approve it/,
    );
    const edit = (declared) =>
      editCanvasWorkspace(ws, {
        expectedDocumentId: ws.read().id,
        edits: [
          {
            operation: "addPythonModel",
            model: "inverter",
            declaration: declared,
          },
        ],
      });
    assert.throws(() => edit({ manifoldModel: 1 }), /python must be an object/);
    edit(raw);
    const gates = studyWorkspace(ws, { gates: true }).gates;
    assert.equal(gates.pass, false);
    assert(gates.gates.every((g) => g.unresolved));
    const file = join(dir, "block.manifold");
    writeFileSync(file, ws.export());

    const manifold = (...args) =>
      spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
    const out = join(dir, "ran.manifold");
    const refused = manifold(
      "external",
      file,
      "--allow-execution",
      "--output",
      out,
    );
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr + refused.stdout, /--models FOLDER/);
    const ran = manifold(
      "external",
      file,
      "--models",
      folder,
      "--allow-execution",
      "--output",
      out,
    );
    assert.equal(ran.status, 0, ran.stderr + ran.stdout);
    const checked = manifold("ci-check", out);
    assert.equal(checked.status, 0, checked.stderr + checked.stdout);
  }

  {
    // The canvas server and the CLI must agree on what counts as the same code.
    writeFileSync(join(folder, "helper.py"), "K = 1\n");
    const python = spawnSync(
      process.env.PYTHON || "python3",
      [
        "-c",
        "import sys; from pathlib import Path; from python_models import PythonModels; print(PythonModels(Path(sys.argv[1])).list()['models'][0]['sha256'])",
        folder,
      ],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        encoding: "utf8",
      },
    );
    assert.equal(
      await modelDigest(join(folder, "inverter.py"), "evaluate"),
      python.stdout.trim(),
      python.stderr,
    );
  }
  console.log(
    "Python blocks: creation, units, corners, honest results, one-step Undo, shared inputs, agent and CLI use pass.",
  );
} finally {
  await models.close();
  rmSync(dir, { recursive: true, force: true });
}
