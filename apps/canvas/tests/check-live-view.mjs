import assert from "node:assert/strict";
import { heater } from "./visualization-fixture.mjs";
import { worksheetSnapshot } from "../src/headlessAuthoring.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import {
  liveViewReferences,
  viewFromSelection,
} from "../src/regions/liveView.ts";
import { liveTable } from "../src/regions/liveTable.ts";
import { deleteSelection } from "../src/regions/selectionOperations.ts";
import { semanticKey } from "../src/regions/document.ts";
import { suggestedStudy, sourceOf } from "../src/regions/investigations.ts";

const { session: s, dataset, id: plot, power, resistance } = heater();
try {
  const input = s.state.plots[0].input;
  const query = {
    source: dataset,
    model: { column: 0, input, output: power },
    derive: [{ name: "Error", formula: "c1-c2" }],
  };
  s.setInvestigation(plot, suggestedStudy(s.state, sourceOf(s.state, plot)));
  const before = semanticKey(s.state);
  const v = viewFromSelection(s.state, [power, plot, dataset]);
  assert.deepEqual(
    v.panels.map((p) => p.kind),
    ["value", "plot", "map", "table"],
  );
  v.title = "Power = 5 W";
  v.panels.push({ id: "difference", kind: "line", query, x: 0, y: 3 });
  v.selection = [{ id: dataset, row: 2 }];
  const id = s.createLiveView(v);
  const saved = () => s.state.regions.find((r) => r.id === id)?.liveView;
  assert.deepEqual(saved(), v);
  assert.equal(semanticKey(s.state), before);
  assert.equal(
    worksheetSnapshot(s).regions.find((r) => r.id === id).editable,
    false,
  );
  assert.equal(s.write(id, "hello").ok, false);
  assert.throws(() => s.enableScientificMathV3(id));
  assert.deepEqual(
    new Set(liveViewReferences(v)),
    new Set([power, plot, dataset, input]),
  );
  assert.throws(() => s.deletePlot(plot), /panel/);
  assert.throws(() => s.deleteRegions([dataset]), /depend/);
  const original = s.document;
  for (const change of [
    { panels: [...v.panels, v.panels[0]] },
    { width: NaN },
    { columns: 0 },
    { height: 1 },
    { panels: [{ id: "q", kind: "value", source: id }] },
    { selection: [{ id: dataset, row: 5 }] },
    { panels: [{ id: "a", kind: "scatter", query, x: 1, y: 4 }] },
    { extra: true },
    { panels: [{ id: "a", kind: "map", source: power }] },
    { panels: [{ id: "a", kind: "table", query, y: 1 }] },
  ]) {
    assert.throws(() => s.setLiveView(id, { ...v, ...change }));
    assert.equal(s.document, original);
  }
  s.setLiveView(id, { ...v, title: "Updated" });
  s.undo();
  assert.equal(saved().title, v.title);
  s.redo();
  assert.equal(saved().title, "Updated");
  const restored = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(restored.regions.at(-1).liveView, saved());
  const bad = structuredClone(restored);
  bad.regions.at(-1).liveView.panels[0].source = "missing";
  assert.throws(() => validateWorkspaceData(bad, []));
  assert.equal(liveTable(restored, query).rows[3].values[2], 32);
  assert.ok(s.write(resistance, "resistance = 16 ohm").ok);
  assert.equal(liveTable(s.state, query).rows[3].values[2], 16);
  s.undo();
  const [csvCopy, cardCopy] = s.duplicateRegions([dataset, id], {});
  const copy = s.state.regions.find((r) => r.id === cardCopy).liveView;
  assert.equal(copy.panels.at(-1).query.source, csvCopy);
  assert.equal(copy.selection[0].id, csvCopy);
  assert.equal(saved().selection[0].id, dataset);
  s.undo();
  s.setInvestigation(plot, null);
  s.setLiveView(id, { ...saved(), width: 850 });
  assert.ok(s.write(power, "power = missing").ok);
  assert.throws(() => liveTable(s.state, query));
  assert.ok(
    (await decodeWorkspace(archive(s.native()))).page.regions.at(-1).liveView,
  );
  s.undo();
  deleteSelection(s, [id, plot, dataset]);
  assert.equal(saved(), undefined);
  assert.equal(s.state.plots.length, 0);
  s.undo();
  assert.ok(saved());
  assert.equal(s.state.plots.length, 1);
} finally {
  s.dispose();
}
console.log(
  "Live view source identity, validation, duplication, recalculation, revision recovery and deletion pass.",
);
