import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { discoverCombinations } from "../src/regions/candidateCombinations.ts";
import {
  candidateInteractionMap,
  prepareInteractionSampler,
} from "../src/regions/candidateInteractions.ts";
import { crossoverPoint } from "../src/regions/candidateCrossover.ts";
import {
  saveInvestigation,
  resolveInvestigation,
} from "../src/regions/savedInvestigations.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";

for (const count of [3, 4, 6]) {
  const session = new RegionSession();
  const names = Array.from({ length: count }, (_, i) => "level" + i);
  const [sign, score, check, ...variables] = [
    "factor=1",
    "score=factor*(" + names.join("+") + "-" + (count - 0.5) + ")",
    "score<=0",
    ...names.map((n) => n + "=0"),
  ].map((t) => {
    const id = session.create();
    assert.ok(session.write(id, t).ok, t);
    return id;
  });
  const plot = saveEngineeringProblem(session, {
    name: "Assembly",
    space: {
      variables: variables.map((id) => ({ id, low: 0, high: 1, steps: 2 })),
      objective: { id: score, mode: "max" },
      requirements: [check],
      cases: [],
    },
  });
  const other = session.saveScenario("Reverse", [
    { region: sign, text: "factor=-1" },
  ]);
  const page = session.state;
  const ids = [page.active, other];
  const common = {
    plot,
    caseIndex: 0,
    pair: ids,
    output: score,
    mode: "max",
    target: 0,
  };
  const scan = discoverCombinations(page, ids, common);
  assert.deepEqual(scan, discoverCombinations(page, ids, common));
  assert.ok(!Object.isFrozen(ids));
  assert.equal(scan.inputs, count);
  assert.equal(scan.evaluations <= 10000, true);
  assert.ok(scan.findings.some((f) => f.kind === "check"));
  assert.ok(scan.findings.some((f) => f.kind === "target"));
  const found = scan.findings.find((f) => f.kind === "lead");
  assert.equal(found.verifiedSubsets, 2 ** count - 1);
  assert.equal(found.changes.length, count);
  assert.equal(found.baseline.leader, 1);
  assert.equal(found.combined.leader, 0);
  assert.ok(found.without.every((p) => p.leader === 1));
  const { request, x, y } = found;
  const map = candidateInteractionMap(page, ids, request);
  assert.equal(
    map.points[map.ys.indexOf(y) * map.xs.length + map.xs.indexOf(x)].leader,
    0,
  );
  const exact = crossoverPoint(page, other, request, x, undefined, y);
  for (const change of found.changes)
    assert.equal(exact[change.input], change.to);
  assert.equal(session.state, page);
  const save = (request) =>
    saveInvestigation(session, { name: "Interacting losses", request, ids });
  assert.throws(() =>
    save({ ...request, held: [{ ...request.held[0], input: request.input }] }),
  );
  assert.throws(() =>
    save({ ...request, held: [{ ...request.held[0], unit: "m" }] }),
  );
  assert.equal(session.state, page);
  save(request);
  const opened = (
    await decodeWorkspace(archive(session.native(session.capture())))
  ).page;
  const saved = resolveInvestigation(
    opened,
    opened.problems[0].investigations[0],
  );
  assert.deepEqual(candidateInteractionMap(opened, ids, saved.request), map);
  // A non-monotone equation can switch for a single input, switch back for
  // every pair, and switch again for the full set. Deletion alone is insufficient.
  if (count === 3) {
    assert.ok(
      session.write(
        score,
        "score=factor*(level0-0.5)*(level1-0.5)*(level2-0.5)",
      ).ok,
    );
    const q = session.state;
    const newScan = discoverCombinations(q, ids, common);
    const sampler = prepareInteractionSampler(q, ids, common);
    for (const f of newScan.findings.filter((f) => f.kind === "lead")) {
      for (const change of f.changes)
        assert.equal(
          sampler.sample({ [change.input]: change.to }).leader,
          f.baseline.leader,
        );
    }
    assert.equal(
      newScan.findings.some((f) => f.kind === "lead"),
      false,
    );
  }
  session.dispose();
}
console.log(
  "Three to six inputs, subset proofs, non-monotonicity, exact map replay and saved interaction settings pass.",
);
