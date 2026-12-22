import assert from "node:assert/strict";
import { inspectLiveView } from "../src/regions/assistantLiveViews.ts";
import { canvasRelations } from "../src/regions/canvasRelations.ts";
import { evaluateCatalogSynthesizer } from "../src/regions/catalogSynthesizer.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { evaluateExternalNodeStatus } from "../src/regions/externalCompute.ts";
import { evaluateMissionProfile } from "../src/regions/missionProfile.ts";
import { evaluateBlueprint } from "../src/regions/parametricBlueprint.ts";
import { solveSizingClosure } from "../src/regions/sizingClosure.ts";
import {
  SystemDslError,
  applyDslPatch,
  buildPageFromDsl,
  exportPageToDsl,
  parseSystemDsl,
  resolveSymbolReference,
  resolveSymbolReferenceStrict,
} from "../src/regions/systemDsl.ts";
import {
  computeTemplateRevision,
  instantiateScopedSubsystem,
  listScopedInstances,
  rewriteTemplateEquation,
  syncScopedInstances,
} from "../src/regions/scopedInstances.ts";

// ============================================================================
// 1. PARSER DIAGNOSTICS, LINE NUMBERS & STRICT VALIDATION
// ============================================================================
{
  const expectDslError = (source, expectedLine, expectedPattern, label) => {
    let caught;
    try {
      parseSystemDsl(source);
    } catch (err) {
      caught = err;
    }
    assert(
      caught instanceof SystemDslError,
      `${label}: expected SystemDslError, got ${caught}`,
    );
    assert.equal(
      caught.line,
      expectedLine,
      `${label}: expected line ${expectedLine}, got ${caught.line} (${caught.message})`,
    );
    assert(
      expectedPattern.test(caught.message),
      `${label}: message "${caught.message}" did not match ${expectedPattern}`,
    );
  };

  expectDslError(
    `workspace "Demo"\ninput x = 5 m\nunknown_kw y = 10 m`,
    3,
    /Unrecognized DSL directive/,
    "unknown directive",
  );
  expectDslError(
    `workspace "Demo"\nnote "unterminated string`,
    2,
    /Unterminated string/,
    "unterminated string",
  );
  expectDslError(
    `workspace "Demo"\ncheck p = 15 W`,
    2,
    /inequality/,
    "check with equals",
  );
  expectDslError(
    `workspace "Demo"\neq a = 5 +\ninput b = 2 m`,
    2,
    /Invalid math expression/,
    "broken math syntax",
  );
  expectDslError(
    `workspace "Demo"\nsubsystem thermal "Thermal" {\n  input r_th = 2 K/W`,
    2,
    /Unclosed subsystem/,
    "unclosed subsystem block",
  );
  expectDslError(
    `workspace "Demo"\ninput x = 5 m\n}`,
    3,
    /Unexpected closing brace/,
    "stray closing brace",
  );
  expectDslError(
    `workspace "One"\nworkspace "Two"`,
    2,
    /Duplicate "workspace"/,
    "duplicate workspace header",
  );
  expectDslError(
    `workspace "Demo"\nclosure c1 {\n  guess a -> target b tol 5\n}`,
    3,
    /tolerance/,
    "invalid closure tolerance",
  );

  // Size bound (> 1 MiB) rejected
  const huge = "input a = 1 m\n".repeat(90000);
  assert.throws(() => parseSystemDsl(huge), /1 MiB/);

  // Inline `// unit: mm` comment annotation and `@unit(mm)` both parse cleanly
  const parsedUnits = parseSystemDsl(`
    # comment line
    input l_span = 1.25 m // unit: mm
    eq l_double = 2 * l_span @unit(cm)
  `);
  assert.equal(parsedUnits.statements[0].displayUnit, "mm");
  assert.equal(parsedUnits.statements[1].displayUnit, "cm");
}

// ============================================================================
// 2. FULL BIDIRECTIONAL ROUND-TRIP: DSL -> SESSION -> DSL -> SESSION
// ============================================================================
{
  const sourceDsl = `
workspace "Power Inverter Trade"

note "Operating envelope assumptions"

input v_bus = 48 V
input i_load = 25 A
input r_ds = 0.02 ohm
input t_amb = 25 °C
input m_base = 1.2 kg
input m_guess = 1.5 kg
eq p_cond = i_load^2 * r_ds @unit(W)
eq m_total = m_base + 0.25 * m_guess @unit(kg)
check p_cond <= 15 W

subsystem thermal "Thermal Path" folded {
  input r_th = 2.5 K/W
  eq t_j = t_amb + p_cond * r_th
  check t_j <= 125 °C
  variant natural "Natural Convection" {
    r_th = 3.2 K/W
  }
  variant forced "Forced Air" {
    r_th = 1.4 K/W
  }
}

corner hot "Hot Ambient" {
  t_amb = 58 °C
}

closure mass_loop {
  guess m_guess -> target m_total tol 1e-4 max 20 damping 0.65
}
`;

  const built1 = buildPageFromDsl(sourceDsl);
  assert.equal(
    built1.warnings.length,
    0,
    `Unexpected warnings: ${built1.warnings.join("; ")}`,
  );

  const page1 = built1.session.state;
  assert.equal(page1.title, "Power Inverter Trade");
  assert.equal(page1.models?.length, 1);
  assert.equal(page1.models[0].id, "thermal");
  assert.equal(page1.models[0].name, "Thermal Path");
  assert.equal(page1.models[0].presentation?.folded, true);
  assert.equal(page1.models[0].variants?.length, 2);
  assert.equal(page1.contexts.length, 2); // original + Hot Ambient
  assert.equal(page1.closures?.length, 1);

  const proj1 = project(page1, "original");
  assert.equal(proj1.errors.size, 0);
  // p_cond = 25^2 * 0.02 = 12.5 W
  assert(Math.abs(proj1.solved.values.get("p_cond").value - 12.5) < 1e-9);
  // t_j = 25 °C (298.15 K) + 12.5 W * 2.5 K/W = 56.25 °C (329.4 K)
  assert(
    Math.abs(proj1.solved.values.get("t_j").value - (273.15 + 56.25)) < 1e-6,
  );

  // Verify corner context evaluation (t_amb = 58 °C -> t_j = 58 + 31.25 = 89.25 °C)
  const hotCtx1 = page1.contexts.find((c) => c.label === "Hot Ambient");
  assert(hotCtx1, "Expected Hot Ambient corner context");
  const proj1Hot = project(page1, hotCtx1.id);
  assert(
    Math.abs(proj1Hot.solved.values.get("t_j").value - (273.15 + 89.25)) < 1e-6,
  );

  // Verify sizing closure converges identically: m_total = 1.2 + 0.25 * m_guess => m* = 1.6 kg
  const closure1 = solveSizingClosure(page1, {
    inputId: page1.closures[0].inputId,
    targetId: page1.closures[0].targetId,
    tolerance: page1.closures[0].tolerance,
  });
  assert.equal(closure1.converged, true);
  assert(Math.abs(closure1.value - 1.6) < 1e-4);

  // Export canonical DSL -> rebuild into a fresh session -> re-export
  const exported1 = exportPageToDsl(page1);
  const built2 = buildPageFromDsl(exported1);
  assert.equal(built2.warnings.length, 0);
  const page2 = built2.session.state;
  const exported2 = exportPageToDsl(page2);

  // Canonical determinism: byte-for-byte identical across independent builds!
  assert.equal(
    exported1,
    exported2,
    "Exported DSL must be deterministic and idempotent",
  );

  // Also test includeIds & includeLayout export + parse cleanly
  const exportedWithMeta = exportPageToDsl(page1, {
    includeIds: true,
    includeLayout: true,
  });
  assert(exportedWithMeta.includes("@id("));
  assert(exportedWithMeta.includes("@at("));
  const parsedMeta = parseSystemDsl(exportedWithMeta);
  assert.equal(parsedMeta.title, "Power Inverter Trade");

  // Compare all evaluated quantities, constraints, corners, variants, closures across round-trip
  const proj2 = project(page2, "original");
  assert.equal(proj2.errors.size, 0);
  for (const [sym, q1] of proj1.solved.values) {
    const q2 = proj2.solved.values.get(sym);
    assert(q2, `Missing quantity "${sym}" after round-trip`);
    assert(
      Math.abs(q1.value - q2.value) < 1e-9,
      `Quantity "${sym}" mismatch: ${q1.value} vs ${q2.value}`,
    );
    assert.deepEqual(q1.dimension, q2.dimension);
    assert.equal(!!q1.absolute, !!q2.absolute);
  }
  const checks1 = [...proj1.solved.constraints.values()].map((c) => c.pass);
  const checks2 = [...proj2.solved.constraints.values()].map((c) => c.pass);
  assert.deepEqual(checks1, checks2);

  const hotCtx2 = page2.contexts.find((c) => c.label === "Hot Ambient");
  assert(hotCtx2);
  const proj2Hot = project(page2, hotCtx2.id);
  assert(
    Math.abs(
      proj1Hot.solved.values.get("t_j").value -
        proj2Hot.solved.values.get("t_j").value,
    ) < 1e-9,
  );

  // Switch variant on round-tripped session -> forced air (r_th = 1.4 K/W -> t_j = 25 + 17.5 = 42.5 °C)
  built2.session.switchModelVariant("thermal", "forced");
  const proj2Forced = project(built2.session.state, "original");
  assert(
    Math.abs(proj2Forced.solved.values.get("t_j").value - (273.15 + 42.5)) <
      1e-6,
  );
  const exportedForced = exportPageToDsl(built2.session.state);
  assert(
    exportedForced.includes('variant forced "Forced Air" active {'),
    "Active variant matching current equations should export with `active`",
  );
  const built3 = buildPageFromDsl(exportedForced);
  assert.equal(built3.session.state.models[0].activeVariant, "forced");
  assert(
    Math.abs(
      project(built3.session.state, "original").solved.values.get("t_j").value -
        (273.15 + 42.5),
    ) < 1e-6,
  );

  // Verify non-overlapping layout coordinates on top-level regions
  const topCoords = page1.regions
    .filter((r) => !page1.models[0].members.includes(r.id))
    .map((r) => page1.layout[r.id]);
  for (let i = 0; i < topCoords.length; i++) {
    for (let j = i + 1; j < topCoords.length; j++) {
      const sameSpot =
        Math.abs(topCoords[i].x - topCoords[j].x) < 10 &&
        Math.abs(topCoords[i].y - topCoords[j].y) < 10;
      assert.equal(sameSpot, false, "Top-level regions must not overlap");
    }
  }
}

// ============================================================================
// 3. TARGETED SEMANTIC PATCHING (`applyDslPatch`) PRESERVING IDS & PLOTS
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
workspace "Inverter Patch Test"
input i_load = 20 A
input r_ds = 0.02 ohm
input t_amb = 25 °C
eq p_cond = i_load^2 * r_ds @unit(W)
check p_cond <= 15 W

subsystem thermal "Thermal Path" {
  input r_th = 2.5 K/W
  eq t_j = t_amb + p_cond * r_th
  variant natural "Natural" {
    r_th = 3.2 K/W
  }
  variant forced "Forced" {
    r_th = 1.4 K/W
  }
}

corner hot "Hot Ambient" {
  t_amb = 55 °C
}
`);

  // Add a plot + custom layout position to prove applyDslPatch never destroys them
  const plotId = session.addPlot(symbols.p_cond, symbols.i_load);
  session.move(symbols.i_load, { x: 123, y: 234 });
  const beforeRegionIds = {
    i_load: symbols.i_load,
    r_ds: symbols.r_ds,
    p_cond: symbols.p_cond,
    r_th: symbols["thermal.r_th"],
    t_j: symbols["thermal.t_j"],
  };

  // Apply a targeted semantic patch: update i_load, keep r_ds unchanged, add a new equation,
  // switch thermal active variant to forced, and update the Hot Ambient corner to 65 °C!
  const patchResult = applyDslPatch(
    session,
    `
input i_load = 25 A
input r_ds = 0.02 ohm
eq p_margin = 15 W - p_cond @unit(W)

subsystem thermal "Thermal Path" {
  variant natural "Natural" {
    r_th = 3.2 K/W
  }
  variant forced "Forced" active {
    r_th = 1.4 K/W
  }
}

corner hot "Hot Ambient" {
  t_amb = 65 °C
}

corner cold "Cold Ambient" {
  t_amb = -10 °C
}
`,
  );

  assert(patchResult.updated.includes("i_load"));
  assert(patchResult.added.includes("p_margin"));
  assert(patchResult.updated.includes("corner:hot"));
  assert(patchResult.added.includes("corner:cold"));
  assert(patchResult.unchanged >= 1);

  // Existing IDs, custom layout, and plot are 100% preserved!
  assert.equal(
    resolveSymbolReference(session.state, "@i_load"),
    beforeRegionIds.i_load,
  );
  assert.equal(
    resolveSymbolReference(session.state, "thermal.t_j"),
    beforeRegionIds.t_j,
  );
  assert.deepEqual(session.state.layout[beforeRegionIds.i_load], {
    x: 123,
    y: 234,
  });
  assert.equal(session.state.plots.length, 1);
  assert.equal(session.state.plots[0].id, plotId);

  // Verify updated physics: p_cond = 25^2 * 0.02 = 12.5 W, p_margin = 2.5 W, forced r_th = 1.4 -> t_j = 42.5 °C
  const pAfter = project(session.state, "original");
  assert(Math.abs(pAfter.solved.values.get("p_cond").value - 12.5) < 1e-9);
  assert(Math.abs(pAfter.solved.values.get("p_margin").value - 2.5) < 1e-9);
  assert.equal(session.state.models[0].activeVariant, "forced");
  assert(
    Math.abs(pAfter.solved.values.get("t_j").value - (273.15 + 42.5)) < 1e-6,
  );

  // Existing Hot Ambient corner updated its t_amb override to 65 °C while preserving its
  // frozen pre-patch scenario baseline (i_load=20 A -> p_cond=8 W, r_th=2.5 K/W -> t_j=85 °C)
  const hotCtx = session.state.contexts.find((c) => c.label === "Hot Ambient");
  const pHot = project(session.state, hotCtx.id);
  assert(
    Math.abs(pHot.solved.values.get("t_amb").value - (273.15 + 65)) < 1e-6,
  );
  assert(Math.abs(pHot.solved.values.get("t_j").value - (273.15 + 85)) < 1e-6);

  // Newly added Cold Ambient corner snapshots the updated baseline (p_cond=12.5 W, r_th=1.4 K/W -> t_j=7.5 °C)
  const coldCtx = session.state.contexts.find(
    (c) => c.label === "Cold Ambient",
  );
  assert(coldCtx);
  const pCold = project(session.state, coldCtx.id);
  assert(
    Math.abs(pCold.solved.values.get("t_j").value - (273.15 + 7.5)) < 1e-6,
  );

  // Undo reverts the entire patch atomically!
  session.undo();
  const pUndone = project(session.state, "original");
  assert(Math.abs(pUndone.solved.values.get("p_cond").value - 8.0) < 1e-9);
  assert.equal(resolveSymbolReference(session.state, "p_margin"), null);
}

// ============================================================================
// 4. SEMANTIC SYMBOL RESOLUTION (`resolveSymbolReference` & `Strict`)
// ============================================================================
{
  const { session, symbols } = buildPageFromDsl(`
input v_bus = 48 V
subsystem thermal "Thermal Path" {
  input r_th = 2.5 K/W
  eq t_j = 25 °C + 10 W * r_th
}
`);
  const page = session.state;
  assert.equal(resolveSymbolReference(page, "@v_bus"), symbols.v_bus);
  assert.equal(resolveSymbolReference(page, "v_bus"), symbols.v_bus);
  assert.equal(resolveSymbolReference(page, symbols.v_bus), symbols.v_bus);
  assert.equal(resolveSymbolReference(page, "@t_j"), symbols["thermal.t_j"]);
  assert.equal(
    resolveSymbolReference(page, "thermal.t_j"),
    symbols["thermal.t_j"],
  );
  assert.equal(
    resolveSymbolReference(page, "@thermal.t_j"),
    symbols["thermal.t_j"],
  );
  assert.equal(resolveSymbolReference(page, "nonexistent"), null);
  assert.throws(
    () => resolveSymbolReferenceStrict(page, "nonexistent"),
    /Unresolved symbol reference/,
  );
}

// ============================================================================
// 5. DEFINITION-LINKED SCOPED SUBSYSTEM INSTANCING & LIVE TEMPLATE SYNC
// ============================================================================
{
  // First verify AST-safe rewriter preserves °C, K/W, [lb], constants, and functions
  const map = new Map([
    ["t_amb", "pod1_t_amb"],
    ["p_loss", "pod1_p_loss"],
    ["r_th", "pod1_r_th"],
    ["t_j", "pod1_t_j"],
    ["mass", "pod1_mass"],
    ["area", "pod1_area"],
  ]);
  assert.equal(
    rewriteTemplateEquation("t_amb = 25 °C", map, 3),
    "pod1_t_amb = 25 °C",
  );
  assert.equal(
    rewriteTemplateEquation(
      "t_j = t_amb + p_loss * r_th + 0 °C - 0 °C",
      map,
      3,
    ),
    "pod1_t_j = pod1_t_amb + pod1_p_loss * pod1_r_th + 0 °C - 0 °C",
  );
  assert.equal(
    rewriteTemplateEquation("mass = 2.5 [lb] + 0 kg", map, 3),
    "pod1_mass = 2.5 [lb] + 0 kg",
  );
  assert.equal(
    rewriteTemplateEquation("area = sqrt(pi * 2 m^2)", map, 3),
    "pod1_area = sqrt(pi * 2 m^2)",
  );

  // Build a multi-pod quadrotor/eVTOL propulsion worksheet with 4 distinct shaft loads + shared ambient
  const session = new RegionSession();
  const addRow = (text, at) => {
    const id = session.create(at);
    const res = session.write(id, text);
    assert.equal(res.ok, true, res.error);
    return id;
  };
  const tAmbId = addRow("t_amb_sys = 30 °C", { x: 40, y: 40 });
  const load1 = addRow("p_load_1 = 4.0 kW", { x: 40, y: 110 });
  const load2 = addRow("p_load_2 = 5.0 kW", { x: 40, y: 180 });
  const load3 = addRow("p_load_3 = 6.0 kW", { x: 40, y: 250 });
  const load4 = addRow("p_load_4 = 7.0 kW", { x: 40, y: 320 });

  const motorTemplateV1 = {
    id: "propulsion-pod",
    name: "Motor Thermal Pod",
    description: "Electric motor drive loss & steady winding temperature",
    inputs: [
      { symbol: "p_shaft", defaultText: "p_shaft = 5 kW", displayUnit: "kW" },
      { symbol: "eta", defaultText: "eta = 0.90" },
      { symbol: "r_th", defaultText: "r_th = 0.08 K/W" },
      { symbol: "t_amb", defaultText: "t_amb = 25 °C" },
    ],
    equations: [
      {
        symbol: "p_loss",
        text: "p_loss = p_shaft * (1 - eta) / eta",
        displayUnit: "W",
      },
      {
        symbol: "t_wind",
        text: "t_wind = t_amb + p_loss * r_th",
      },
    ],
    outputs: ["t_wind", "p_loss"],
    variants: [
      {
        id: "air-cooled",
        name: "Air-Cooled",
        description: "Baseline forced-air stator cooling",
        equations: {
          t_wind: "t_wind = t_amb + p_loss * r_th",
        },
      },
      {
        id: "liquid-cooled",
        name: "Liquid Jacket",
        description: "Stator cooling jacket (0.55x thermal resistance)",
        equations: {
          t_wind: "t_wind = t_amb + p_loss * (0.55 * r_th)",
        },
      },
    ],
  };

  const pod1 = instantiateScopedSubsystem(session, motorTemplateV1, {
    prefix: "pod1",
    name: "Front-Left Pod",
    bindings: { p_shaft: load1, t_amb: tAmbId },
    at: { x: 520, y: 40 },
  });
  const pod2 = instantiateScopedSubsystem(session, motorTemplateV1, {
    prefix: "pod2",
    name: "Front-Right Pod",
    bindings: { p_shaft: load2, t_amb: tAmbId },
    at: { x: 960, y: 40 },
  });
  const pod3 = instantiateScopedSubsystem(session, motorTemplateV1, {
    prefix: "pod3",
    name: "Rear-Left Pod",
    bindings: { p_shaft: load3, t_amb: tAmbId },
    at: { x: 520, y: 360 },
  });
  const pod4 = instantiateScopedSubsystem(session, motorTemplateV1, {
    prefix: "pod4",
    name: "Rear-Right Pod",
    bindings: { p_shaft: load4, t_amb: tAmbId },
    at: { x: 960, y: 360 },
  });

  // Verify scoped symbol resolution works for `pod1.t_wind` and detects ambiguity for bare `t_wind`
  assert.equal(
    resolveSymbolReference(session.state, "pod1.t_wind"),
    pod1.outputs.t_wind,
  );
  assert.equal(
    resolveSymbolReference(session.state, "pod4.p_loss"),
    pod4.outputs.p_loss,
  );
  assert.equal(resolveSymbolReference(session.state, "t_wind"), null);
  assert.throws(
    () => resolveSymbolReferenceStrict(session.state, "t_wind"),
    /Ambiguous symbol reference "t_wind" matches 4 regions/,
  );

  // User customizes pod3's local input `eta` (0.90 -> 0.94) and switches pod2 to `liquid-cooled`!
  assert.equal(session.write(pod3.inputs.eta, "pod3_eta = 0.94").ok, true);
  session.switchModelVariant(pod2.modelId, "liquid-cooled");

  // Inspect initial status: all 4 in sync with V1!
  const beforeList = listScopedInstances(session.state, motorTemplateV1);
  assert.equal(beforeList.length, 4);
  for (const info of beforeList) {
    assert.equal(info.inSync, true, `${info.prefix} should be in sync with V1`);
    assert.equal(info.drifted, false);
    assert.equal(
      info.definitionRevision,
      computeTemplateRevision(motorTemplateV1),
    );
    assert.equal(info.bindings.t_amb, tAmbId);
  }
  assert.equal(
    beforeList.find((i) => i.prefix === "pod1").bindings.p_shaft,
    load1,
  );
  assert.equal(
    beforeList.find((i) => i.prefix === "pod2").bindings.p_shaft,
    load2,
  );
  assert.equal(
    beforeList.find((i) => i.prefix === "pod3").bindings.p_shaft,
    load3,
  );
  assert.equal(
    beforeList.find((i) => i.prefix === "pod4").bindings.p_shaft,
    load4,
  );

  // Now evolve template V1 -> V2:
  // 1) Add 120 W constant core/inverter iron loss to `p_loss`
  // 2) Update liquid-cooled variant factor from 0.55x to 0.45x
  // 3) Add a brand-new derived equation `t_margin = 155 °C - t_wind` and expose it as output!
  const motorTemplateV2 = {
    ...motorTemplateV1,
    equations: [
      {
        symbol: "p_loss",
        text: "p_loss = p_shaft * (1 - eta) / eta + 120 W",
        displayUnit: "W",
      },
      {
        symbol: "t_wind",
        text: "t_wind = t_amb + p_loss * r_th",
      },
      {
        symbol: "t_margin",
        text: "t_margin = 155 °C - t_wind",
      },
    ],
    outputs: ["t_wind", "p_loss", "t_margin"],
    variants: [
      {
        id: "air-cooled",
        name: "Air-Cooled",
        description: "Baseline forced-air stator cooling",
        equations: {
          t_wind: "t_wind = t_amb + p_loss * r_th",
        },
      },
      {
        id: "liquid-cooled",
        name: "Liquid Jacket",
        description:
          "Upgraded dual-pass cooling jacket (0.45x thermal resistance)",
        equations: {
          t_wind: "t_wind = t_amb + p_loss * (0.45 * r_th)",
        },
      },
    ],
  };

  // Before syncing, listScopedInstances detects all 4 instances have drifted from V2
  const driftedList = listScopedInstances(session.state, motorTemplateV2);
  assert.equal(driftedList.length, 4);
  for (const info of driftedList) {
    assert.equal(info.drifted, true);
    assert.equal(info.inSync, false);
    assert(info.localDrift.includes("p_loss"));
    assert(info.localDrift.includes("t_margin"));
  }

  // Propagate V2 across all 4 instances simultaneously!
  const syncRes = syncScopedInstances(session, motorTemplateV2);
  assert.equal(syncRes.synced.length, 4);
  assert.equal(syncRes.skipped.length, 0);
  assert(syncRes.updatedRegions >= 9); // 4 p_loss + 4 new t_margin + 1 pod2 liquid t_wind

  const pSynced = project(session.state, "original");
  assert.equal(pSynced.errors.size, 0);

  // Verify exact updated physics on ALL 4 instances while preserving unique bindings,
  // pod3's user-overridden eta=0.94, and pod2's liquid-cooled variant!
  // pod1: p_shaft=4000W, eta=0.90 -> p_loss = 4000*(0.1/0.9) + 120 = 564.444... W
  //       t_wind = 30°C + 564.444*0.08 = 75.1556°C, t_margin = 155 - 75.1556 = 79.8444 K
  const pod1Loss = 4000 * (0.1 / 0.9) + 120;
  const pod1TempC = 30 + pod1Loss * 0.08;
  assert(
    Math.abs(pSynced.solved.values.get("pod1_p_loss").value - pod1Loss) < 1e-6,
  );
  assert(
    Math.abs(
      pSynced.solved.values.get("pod1_t_wind").value - (273.15 + pod1TempC),
    ) < 1e-6,
  );
  assert(
    Math.abs(
      pSynced.solved.values.get("pod1_t_margin").value - (155 - pod1TempC),
    ) < 1e-6,
  );

  // pod2: p_shaft=5000W, eta=0.90, LIQUID-COOLED (updated 0.45x factor!)
  const pod2Loss = 5000 * (0.1 / 0.9) + 120;
  const pod2TempC = 30 + pod2Loss * (0.45 * 0.08);
  assert(
    Math.abs(pSynced.solved.values.get("pod2_p_loss").value - pod2Loss) < 1e-6,
  );
  assert(
    Math.abs(
      pSynced.solved.values.get("pod2_t_wind").value - (273.15 + pod2TempC),
    ) < 1e-6,
  );
  assert.equal(
    session.state.models.find((m) => m.id === pod2.modelId).activeVariant,
    "liquid-cooled",
  );

  // pod3: p_shaft=6000W, USER-OVERRIDDEN eta=0.94 preserved!
  const pod3Loss = 6000 * (0.06 / 0.94) + 120;
  const pod3TempC = 30 + pod3Loss * 0.08;
  assert(Math.abs(pSynced.solved.values.get("pod3_eta").value - 0.94) < 1e-9);
  assert(
    Math.abs(pSynced.solved.values.get("pod3_p_loss").value - pod3Loss) < 1e-6,
  );
  assert(
    Math.abs(
      pSynced.solved.values.get("pod3_t_wind").value - (273.15 + pod3TempC),
    ) < 1e-6,
  );

  // pod4: p_shaft=7000W, eta=0.90
  const pod4Loss = 7000 * (0.1 / 0.9) + 120;
  const pod4TempC = 30 + pod4Loss * 0.08;
  assert(
    Math.abs(pSynced.solved.values.get("pod4_p_loss").value - pod4Loss) < 1e-6,
  );
  assert(
    Math.abs(
      pSynced.solved.values.get("pod4_t_wind").value - (273.15 + pod4TempC),
    ) < 1e-6,
  );

  // External port bindings are still live! Change p_load_4 from 7 kW -> 9 kW and verify pod4 reacts!
  assert.equal(session.write(load4, "p_load_4 = 9.0 kW").ok, true);
  const pAfterLoadBump = project(session.state, "original");
  const pod4LossBumped = 9000 * (0.1 / 0.9) + 120;
  assert(
    Math.abs(
      pAfterLoadBump.solved.values.get("pod4_p_loss").value - pod4LossBumped,
    ) < 1e-6,
  );

  // Re-inspecting shows all 4 instances are now cleanly in sync with V2
  const syncedList = listScopedInstances(session.state, motorTemplateV2);
  assert.equal(syncedList.length, 4);
  for (const info of syncedList) {
    assert.equal(info.inSync, true, `${info.prefix} should be in sync with V2`);
    assert.equal(info.drifted, false);
    assert.equal(
      info.definitionRevision,
      computeTemplateRevision(motorTemplateV2),
    );
    assert(
      info.outputs.t_margin,
      `${info.prefix} should expose new output t_margin`,
    );
  }

  // Second sync is a clean no-op
  const noopSync = syncScopedInstances(session, motorTemplateV2);
  assert.equal(noopSync.synced.length, 0);
  assert.equal(noopSync.skipped.length, 4);
  assert.equal(noopSync.updatedRegions, 0);

  // Undo reverts load bump, then reverts the entire 4-pod sync atomically!
  session.undo();
  session.undo();
  const pReverted = project(session.state, "original");
  assert(
    Math.abs(
      pReverted.solved.values.get("pod1_p_loss").value - 4000 * (0.1 / 0.9),
    ) < 1e-6,
  );
  assert.equal(pReverted.solved.values.has("pod1_t_margin"), false);
}

// ============================================================================
// 6. MULTI-DOMAIN PARSER DIAGNOSTICS (`catalog`, `blueprint`, `ode`, `bom`)
// ============================================================================
{
  const expectDslError = (source, expectedLine, expectedPattern, label) => {
    let caught;
    try {
      parseSystemDsl(source);
    } catch (err) {
      caught = err;
    }
    assert(
      caught instanceof SystemDslError,
      `${label}: expected SystemDslError, got ${caught}`,
    );
    assert.equal(
      caught.line,
      expectedLine,
      `${label}: expected line ${expectedLine}, got ${caught.line} (${caught.message})`,
    );
    assert(
      expectedPattern.test(caught.message),
      `${label}: message "${caught.message}" did not match ${expectedPattern}`,
    );
  };

  expectDslError(
    `catalog bad "Bad CSV" {\n  row "a,1"\n}`,
    2,
    /headers/,
    "catalog row without headers",
  );
  expectDslError(
    `catalog unclosed "Unclosed" {\n  csv """\n    a,b\n    1,2\n}`,
    2,
    /Unclosed csv/,
    "unclosed triple-quoted CSV",
  );
  expectDslError(
    `blueprint bp "Bad Preset" {\n  preset spaceship\n}`,
    2,
    /Invalid blueprint preset/,
    "invalid blueprint preset",
  );
  expectDslError(
    `blueprint bp "Bad Poly" {\n  polygon p1 "Tri" x 0 y 0 points [(0, 0), (10, 0)]\n}`,
    2,
    /3 to 64 vertices/,
    "polygon with < 3 vertices",
  );
  expectDslError(
    `blueprint bp "Missing Env" {\n  rect r1 "Box" x 0 y 0 width 10 height 10\n  clearance c1 "Fit" r1 <-> envelope min 2\n}`,
    3,
    /no envelope is defined/,
    "clearance targeting missing envelope",
  );
  expectDslError(
    `ode th "Bad ODE" {\n  state t1 "T1" unit "°C" init 25\n  phase p1 "P1" duration 10 {\n    rate t1 1 clamp 100..50\n  }\n}`,
    4,
    /cannot exceed/,
    "ode inverted clamp range",
  );
  expectDslError(
    `ode th "Unknown State" {\n  state t1 "T1" unit "°C" init 25\n  phase p1 "P1" duration 10 {\n    couple t1 += 0.1 * ghost\n  }\n}`,
    4,
    /unknown source state "ghost"/,
    "ode coupling unknown source state",
  );
  expectDslError(
    `ode th "Bad Export" {\n  state t1 "T1" unit "°C" init 25\n  phase p1 "P1" duration 10 {\n    rate t1 1\n  }\n  export t1.median -> @x\n}`,
    6,
    /Invalid export metric/,
    "ode invalid export metric",
  );
  expectDslError(
    `bom b1 "Missing Obj" {\n  use motors { "mass" -> @m }\n}`,
    1,
    /requires an "objective/,
    "bom missing objective",
  );
  expectDslError(
    `bom b1 "Bad Max" {\n  objective min @cost\n  use motors { "mass" -> @m }\n  max_combos 99999\n}`,
    4,
    /<= 10000/,
    "bom max_combos out of range",
  );
}

// ============================================================================
// 7. LOSSLESS ROUND-TRIP: 2D CAD `blueprint` (ROTATED RECT + POLYGON + ENVELOPE + PRESETS)
// ============================================================================
{
  const bpDsl = `
workspace "2D CAD Packaging Round-Trip"

input w_mod = 40 mm
input h_mod = 30 mm
input rot_deg = 15
input r_fan = 12 mm
input gap_min = 4 mm
input b_beam = 80 mm
input h_beam = 120 mm
input sf_beam = 2.4
input a_disk = 1.6 m^2
input b_wing = 2.8 m
input m_gross = 18 kg
input m_pay = 4 kg

blueprint pkg "Module Packaging" {
  preset parametric
  unit "mm" scale 1000
  envelope width 130 height 100 "Chassis"
  rect mod "Power Module" x -22 y 0 width @w_mod height @h_mod rot @rot_deg role part color "#38bdf8" drag width @w_mod
  circle fan "Blower" x -22 y 34 radius @r_fan role keepout color "#10b981"
  polygon baffle "Polygon Baffle" x 36 y 0 rot 10 points [(-10, -15), (10, -10), (10, 10), (-10, 15)] role obstacle color "#f59e0b"
  clearance clr-mod-baffle "Module to Baffle" mod <-> baffle min 5
  clearance clr-mod-env "Module in Chassis" mod <-> envelope min @gap_min
}

blueprint spar "Main Spar" {
  preset beam-section
  width @b_beam
  height @h_beam
  safety_factor @sf_beam
  wall_fraction 0.12
}

blueprint airframe "Quad Airframe" {
  preset aircraft-top
  disk_area @a_disk
  wingspan @b_wing
  gross_mass @m_gross
  payload_mass @m_pay
  rotors 4
  fuselage_width 0.35
  fuselage_length 1.2
  box_width 2.9
  box_length 1.8
  min_clearance 0.05
}
`;

  const built1 = buildPageFromDsl(bpDsl);
  assert.equal(built1.warnings.length, 0, built1.warnings.join("; "));
  const page1 = built1.session.state;

  const findBpPanel = (page, panelId) => {
    for (const r of page.regions) {
      const p = r.liveView?.panels.find(
        (panel) => panel.kind === "blueprint" && panel.id === panelId,
      );
      if (p && p.kind === "blueprint") return p.blueprint;
    }
    return null;
  };

  const pkgSpec1 = findBpPanel(page1, "pkg");
  const sparSpec1 = findBpPanel(page1, "spar");
  const airSpec1 = findBpPanel(page1, "airframe");
  assert(pkgSpec1 && sparSpec1 && airSpec1, "Expected all 3 blueprint panels");

  const pkgEval1 = evaluateBlueprint(page1, pkgSpec1);
  const sparEval1 = evaluateBlueprint(page1, sparSpec1);
  const airEval1 = evaluateBlueprint(page1, airSpec1);
  assert.equal(pkgEval1.pass, true, "Parametric blueprint should pass");
  assert.equal(pkgEval1.parametric.shapes.length, 3);
  assert.equal(pkgEval1.parametric.clearances.length, 2);
  assert(pkgEval1.parametric.clearances[0].gap > 5);
  assert(pkgEval1.parametric.clearances[1].gap > 4);

  const exported1 = exportPageToDsl(page1);
  assert(
    !/region-[0-9a-f]{8}-/i.test(exported1),
    "Exported DSL must use @symbols, not opaque UUIDs",
  );
  assert(exported1.includes("width @w_mod height @h_mod rot @rot_deg"));
  assert(exported1.includes("drag width @w_mod"));
  assert(
    exported1.includes("points [(-10, -15), (10, -10), (10, 10), (-10, 15)]"),
  );
  assert(exported1.includes("mod <-> envelope min @gap_min"));

  const built2 = buildPageFromDsl(exported1);
  assert.equal(built2.warnings.length, 0, built2.warnings.join("; "));
  const page2 = built2.session.state;
  const exported2 = exportPageToDsl(page2);
  assert.equal(
    exported1,
    exported2,
    "Blueprint DSL export must be byte-for-byte deterministic",
  );

  const pkgEval2 = evaluateBlueprint(page2, findBpPanel(page2, "pkg"));
  const sparEval2 = evaluateBlueprint(page2, findBpPanel(page2, "spar"));
  const airEval2 = evaluateBlueprint(page2, findBpPanel(page2, "airframe"));

  assert.equal(pkgEval2.pass, pkgEval1.pass);
  for (let i = 0; i < pkgEval1.parametric.clearances.length; i++) {
    const c1 = pkgEval1.parametric.clearances[i];
    const c2 = pkgEval2.parametric.clearances[i];
    assert.equal(c2.id, c1.id);
    assert.equal(c2.pass, c1.pass);
    assert(Math.abs(c2.gap - c1.gap) < 1e-9);
    assert(Math.abs(c2.minGap - c1.minGap) < 1e-9);
  }
  assert(
    Math.abs(
      sparEval2.beam.momentOfInertiaMm4 - sparEval1.beam.momentOfInertiaMm4,
    ) < 1e-9,
  );
  assert(
    Math.abs(airEval2.aircraft.rotorGapM - airEval1.aircraft.rotorGapM) < 1e-9,
  );
}

// ============================================================================
// 8. LOSSLESS ROUND-TRIP: COUPLED 2-STATE `ode` WITH `couple`, `clamp`, AND `export`
// ============================================================================
{
  const odeDsl = `
workspace "Coupled Thermal ODE Round-Trip"

input q_boost = 2.4
input k_couple = 0.025
input t_boost = 50
input t_peak_die = 40
eq t_margin = 130 - t_peak_die
check t_peak_die <= 130

ode thermal_sim "Coupled Thermal Transient" {
  state tdie "Die Temp" unit "°C" init 35 min 0 max 130 color "#f59e0b"
  state tcase "Case Temp" unit "°C" init 28 min 0 max 95 color "#38bdf8"

  phase boost "Peak Pulse" duration @t_boost {
    rate tdie @q_boost scale 1.1 decay 0.03 eq 25 step 2 clamp 20..125
    couple tdie += -0.015 * tcase
    rate tcase 0.1 decay 0.02 eq 25 clamp 20..100
    couple tcase += @k_couple * tdie
    couple tcase += -0.00005 * tcase^2
  }

  phase cooldown "Passive Cooldown" duration 80 {
    rate tdie 0 decay 0.05 eq 25 clamp 20..125
    couple tdie += 0.01 * tcase
    rate tcase 0 decay 0.03 eq 25 clamp 20..100
    couple tcase += 0.015 * tdie
  }

  export tdie.max -> @t_peak_die
}
`;

  const built1 = buildPageFromDsl(odeDsl);
  assert.equal(built1.warnings.length, 0, built1.warnings.join("; "));
  const page1 = built1.session.state;

  const findOdeSpec = (page) => {
    for (const r of page.regions) {
      const p = r.liveView?.panels.find(
        (panel) =>
          panel.kind === "mission" && panel.mission.mode === "state-space",
      );
      if (p && p.kind === "mission") return p.mission;
    }
    return null;
  };

  const odeSpec1 = findOdeSpec(page1);
  assert(odeSpec1, "Expected state-space ODE panel");
  const eval1 = evaluateMissionProfile(page1, odeSpec1);
  assert.equal(eval1.mode, "state-space");
  assert.equal(eval1.stateSpace.states.length, 2);
  assert.equal(eval1.stateSpace.phases.length, 2);
  assert.equal(eval1.exportValues.length, 1);

  const die1 = eval1.stateSpace.states.find((s) => s.id === "tdie");
  const case1 = eval1.stateSpace.states.find((s) => s.id === "tcase");
  assert(die1.max > 70 && die1.max <= 125, `Unexpected die peak: ${die1.max}`);
  assert(case1.max > 35, `Coupled case temp should rise, got ${case1.max}`);

  // Verify live ODE export feedback into worksheet projection!
  const proj1 = project(page1, "original");
  const fedPeak1 = proj1.solved.values.get("t_peak_die").value;
  assert(
    Math.abs(fedPeak1 - die1.max) < 1e-6,
    `ODE export feedback should feed t_peak_die=${die1.max}, got ${fedPeak1}`,
  );
  assert(
    Math.abs(proj1.solved.values.get("t_margin").value - (130 - die1.max)) <
      1e-6,
  );

  // Round-trip: export -> rebuild -> re-export -> evaluate
  const exported1 = exportPageToDsl(page1);
  assert(
    !/region-[0-9a-f]{8}-/i.test(exported1),
    "Exported ODE DSL must use @symbols, not opaque UUIDs",
  );
  assert(exported1.includes("export tdie.max -> @t_peak_die"));
  assert(exported1.includes("couple tcase += @k_couple * tdie"));
  assert(exported1.includes("couple tcase += -0.00005 * tcase^2"));
  assert(exported1.includes("clamp 20..125"));

  const built2 = buildPageFromDsl(exported1);
  assert.equal(built2.warnings.length, 0, built2.warnings.join("; "));
  const page2 = built2.session.state;
  const exported2 = exportPageToDsl(page2);
  assert.equal(
    exported1,
    exported2,
    "ODE DSL export must be byte-for-byte deterministic",
  );

  const eval2 = evaluateMissionProfile(page2, findOdeSpec(page2));
  assert.equal(eval2.pass, eval1.pass);
  for (let i = 0; i < eval1.stateSpace.states.length; i++) {
    const s1 = eval1.stateSpace.states[i];
    const s2 = eval2.stateSpace.states[i];
    assert.equal(s2.id, s1.id);
    assert.equal(s2.pass, s1.pass);
    assert(Math.abs(s2.min - s1.min) < 1e-9);
    assert(Math.abs(s2.max - s1.max) < 1e-9);
    assert(Math.abs(s2.end - s1.end) < 1e-9);
    assert(Math.abs(s2.delta - s1.delta) < 1e-9);
  }
  const proj2 = project(page2, "original");
  assert(
    Math.abs(proj2.solved.values.get("t_peak_die").value - fedPeak1) < 1e-9,
  );
}

// ============================================================================
// 9. LOSSLESS ROUND-TRIP: MULTI-CATALOG `catalog` + `bom` SYNTHESIZER
// ============================================================================
{
  const bomDsl = `
workspace "Multi-Catalog BOM Round-Trip"

input m_motor = 0.5 kg
input p_motor = 400 W
input c_motor = 100
input m_batt = 0.8 kg
input e_batt = 120 Wh
input c_batt = 110
input w_fin = 50 mm

eq mass_total = m_motor + m_batt + 0.004 (kg/mm) * w_fin @unit(kg)
eq cost_total = c_motor + c_batt + 0.4 * (w_fin / (1 mm))
eq t_endurance = e_batt / p_motor @unit(min)
eq t_rise = 0.08 * (p_motor / (1 W)) * (50 mm / w_fin)

check mass_total <= 1.8 kg
check t_endurance >= 18 min
check t_rise <= 38

catalog motors "Drive Motors" {
  csv """
    model,mass_kg,power_w,cost_usd
    M100,0.42,320,85
    M200,0.58,410,115
    M300,0.75,540,160
  """
}

catalog batteries "Battery Packs" {
  headers "pack", "mass_kg", "energy_wh", "cost_usd"
  row "B120", "0.65", "110", "95"
  row "B180", "0.92", "175", "145"
  row "B240", "1.25", "240", "210"
}

bom propulsion_bom "Propulsion BOM Synthesizer" {
  objective min @cost_total
  secondary min @mass_total
  use motors label "model" { "mass_kg" -> @m_motor, "power_w" -> @p_motor, "cost_usd" -> @c_motor }
  use batteries label "pack" {
    "mass_kg" -> @m_batt
    "energy_wh" -> @e_batt
    "cost_usd" -> @c_batt
  }
  continuous @w_fin
  require @mass_total, @t_endurance, @t_rise
  max_combos 500
  live_constraints true
  optimize_continuous true
}
`;

  const built1 = buildPageFromDsl(bomDsl);
  assert.equal(built1.warnings.length, 0, built1.warnings.join("; "));
  const page1 = built1.session.state;

  const findBomSpec = (page) => {
    for (const r of page.regions) {
      const p = r.liveView?.panels.find(
        (panel) => panel.kind === "synthesizer",
      );
      if (p && p.kind === "synthesizer") return p.synthesizer;
    }
    return null;
  };

  const bomSpec1 = findBomSpec(page1);
  assert(bomSpec1, "Expected synthesizer BOM panel");
  const eval1 = evaluateCatalogSynthesizer(page1, bomSpec1);
  assert.equal(eval1.totalCombos, 9);
  assert(eval1.feasibleCount > 0, "Expected feasible BOM combinations");
  assert(eval1.paretoCount > 0, "Expected Pareto-optimal BOM combinations");
  assert(eval1.best && eval1.best.pass, "Expected passing best BOM");

  // Export -> rebuild -> re-export -> evaluate
  const exported1 = exportPageToDsl(page1);
  assert(
    !/region-[0-9a-f]{8}-/i.test(exported1),
    "Exported BOM DSL must use catalog slugs and @symbols, not opaque UUIDs",
  );
  assert(exported1.includes('catalog drive_motors "Drive Motors"'));
  assert(exported1.includes('catalog battery_packs "Battery Packs"'));
  assert(exported1.includes('use drive_motors label "model"'));
  assert(exported1.includes("objective min @cost_total"));
  assert(exported1.includes("require @mass_total, @t_endurance, @t_rise"));

  const built2 = buildPageFromDsl(exported1);
  assert.equal(built2.warnings.length, 0, built2.warnings.join("; "));
  const page2 = built2.session.state;
  const exported2 = exportPageToDsl(page2);
  assert.equal(
    exported1,
    exported2,
    "Catalog + BOM DSL export must be byte-for-byte deterministic",
  );

  const eval2 = evaluateCatalogSynthesizer(page2, findBomSpec(page2));
  assert.equal(eval2.totalCombos, eval1.totalCombos);
  assert.equal(eval2.feasibleCount, eval1.feasibleCount);
  assert.equal(eval2.paretoCount, eval1.paretoCount);
  assert.equal(eval2.best.label, eval1.best.label);
  assert(Math.abs(eval2.best.objective - eval1.best.objective) < 1e-9);
  assert(Math.abs(eval2.best.secondary - eval1.best.secondary) < 1e-9);
  assert.equal(eval2.rows.length, eval1.rows.length);
  for (let i = 0; i < eval1.rows.length; i++) {
    assert.equal(eval2.rows[i].label, eval1.rows[i].label);
    assert.equal(eval2.rows[i].pass, eval1.rows[i].pass);
    assert.equal(eval2.rows[i].pareto, eval1.rows[i].pareto);
    assert(Math.abs(eval2.rows[i].objective - eval1.rows[i].objective) < 1e-9);
  }
}

// ============================================================================
// 10. `applyDslPatch` FOR BLUEPRINT, ODE, CATALOG & BOM WITH ATOMIC UNDO
// ============================================================================
{
  const baseDsl = `
workspace "Multi-Domain Patch Test"

input w_box = 40 mm
input h_box = 30 mm
input m_part = 0.5 kg
input c_part = 100
eq total_cost = c_part + 20 * (m_part / (1 kg))
check m_part <= 1.0 kg

catalog parts "Parts Catalog" {
  csv """
    sku,mass_kg,cost_usd
    P1,0.8,90
    P2,0.4,130
  """
}

blueprint layout "Enclosure Layout" {
  preset parametric
  unit "mm" scale 1000
  envelope width 100 height 80 "Box"
  rect unit "Unit" x 0 y 0 width @w_box height @h_box role part
  clearance fit "Wall Clearance" unit <-> envelope min 10
}

ode transient "Thermal Step" {
  state temp "Temp" unit "°C" init 25 max 100
  phase run "Active" duration 20 {
    rate temp 2.0 decay 0.01 eq 25
  }
}

bom part_bom "Part Selection" {
  objective min @total_cost
  use parts label "sku" { "mass_kg" -> @m_part, "cost_usd" -> @c_part }
}
`;

  const { session, symbols } = buildPageFromDsl(baseDsl);
  const plotId = session.addPlot(symbols.total_cost, symbols.m_part);

  const getPanel = (page, kind) => {
    for (const r of page.regions) {
      const p = r.liveView?.panels.find((panel) => panel.kind === kind);
      if (p) return { regionId: r.id, panel: p };
    }
    return null;
  };

  const bpBefore = getPanel(session.state, "blueprint");
  const odeBefore = getPanel(session.state, "mission");
  const bomBefore = getPanel(session.state, "synthesizer");

  const bpEvalBefore = evaluateBlueprint(
    session.state,
    bpBefore.panel.blueprint,
  );
  const odeEvalBefore = evaluateMissionProfile(
    session.state,
    odeBefore.panel.mission,
  );
  const bomEvalBefore = evaluateCatalogSynthesizer(
    session.state,
    bomBefore.panel.synthesizer,
  );
  assert.equal(bpEvalBefore.pass, true); // wall gap = 25 mm >= 10 mm
  const peakTempBefore = odeEvalBefore.stateSpace.states[0].max;
  assert.equal(bomEvalBefore.best.label, "P1");
  assert.equal(bomEvalBefore.totalCombos, 2);

  // Patch blueprint clearance min 10 -> 30 (fails 25 mm wall gap),
  // ODE phase duration 20 -> 60 (higher peak temp),
  // and Parts Catalog adding cheaper/lighter P3 (auto-remaps BOM synthesizer)!
  const patchRes = applyDslPatch(
    session,
    `
catalog parts "Parts Catalog" {
  csv """
    sku,mass_kg,cost_usd
    P1,0.8,90
    P2,0.4,130
    P3,0.3,60
  """
}

blueprint layout "Enclosure Layout" {
  preset parametric
  unit "mm" scale 1000
  envelope width 100 height 80 "Box"
  rect unit "Unit" x 0 y 0 width @w_box height @h_box role part
  clearance fit "Wall Clearance" unit <-> envelope min 30
}

ode transient "Thermal Step" {
  state temp "Temp" unit "°C" init 25 max 100
  phase run "Active" duration 60 {
    rate temp 2.0 decay 0.01 eq 25
  }
}
`,
  );

  assert(patchRes.updated.includes("catalog:parts"));
  assert(patchRes.updated.includes("blueprint:layout"));
  assert(patchRes.updated.includes("ode:transient"));

  // Existing liveView region IDs and plot are preserved!
  const bpAfter = getPanel(session.state, "blueprint");
  const odeAfter = getPanel(session.state, "mission");
  const bomAfter = getPanel(session.state, "synthesizer");
  assert.equal(bpAfter.regionId, bpBefore.regionId);
  assert.equal(odeAfter.regionId, odeBefore.regionId);
  assert.equal(bomAfter.regionId, bomBefore.regionId);
  assert.equal(session.state.plots.length, 1);
  assert.equal(session.state.plots[0].id, plotId);

  // Physics updated cleanly!
  const bpEvalAfter = evaluateBlueprint(session.state, bpAfter.panel.blueprint);
  const odeEvalAfter = evaluateMissionProfile(
    session.state,
    odeAfter.panel.mission,
  );
  const bomEvalAfter = evaluateCatalogSynthesizer(
    session.state,
    bomAfter.panel.synthesizer,
  );
  assert.equal(bpEvalAfter.pass, false); // 25 mm < 30 mm min gap
  assert(
    odeEvalAfter.stateSpace.states[0].max > peakTempBefore + 20,
    "Longer phase duration should raise peak temp",
  );
  assert.equal(bomEvalAfter.totalCombos, 3);
  assert.equal(bomEvalAfter.best.label, "P3");

  // Single atomic Undo reverts blueprint clearance, ODE duration, and catalog + BOM remapping!
  session.undo();
  const bpUndone = getPanel(session.state, "blueprint");
  const odeUndone = getPanel(session.state, "mission");
  const bomUndone = getPanel(session.state, "synthesizer");
  const bpEvalUndone = evaluateBlueprint(
    session.state,
    bpUndone.panel.blueprint,
  );
  const odeEvalUndone = evaluateMissionProfile(
    session.state,
    odeUndone.panel.mission,
  );
  const bomEvalUndone = evaluateCatalogSynthesizer(
    session.state,
    bomUndone.panel.synthesizer,
  );
  assert.equal(bpEvalUndone.pass, true);
  assert(
    Math.abs(odeEvalUndone.stateSpace.states[0].max - peakTempBefore) < 1e-9,
  );
  assert.equal(bomEvalUndone.totalCombos, 2);
  assert.equal(bomEvalUndone.best.label, "P1");
}

// ============================================================================
// 11. LOSSLESS ROUND-TRIP & PATCHING: REACTIVE `external` COMPUTE NODE BLOCK
// ============================================================================
{
  const expectDslError = (source, expectedLine, expectedPattern, label) => {
    let caught;
    try {
      parseSystemDsl(source);
    } catch (err) {
      caught = err;
    }
    assert(
      caught instanceof SystemDslError,
      `${label}: expected SystemDslError, got ${caught}`,
    );
    assert.equal(
      caught.line,
      expectedLine,
      `${label}: expected line ${expectedLine}, got ${caught.line} (${caught.message})`,
    );
    assert(
      expectedPattern.test(caught.message),
      `${label}: message "${caught.message}" did not match ${expectedPattern}`,
    );
  };

  // Strict line-numbered parser diagnostics for `external` blocks
  expectDslError(
    `external isa "ISA" {\n  in altitude = @h\n}`,
    1,
    /requires an 'adapter/,
    "external missing adapter",
  );
  expectDslError(
    `external isa "ISA" {\n  adapter "atmosphere.isa" version "1.0.0"\n  adapter "other" version "1.0.0"\n}`,
    3,
    /Duplicate "adapter"/,
    "external duplicate adapter",
  );
  expectDslError(
    `external isa "ISA" {\n  adapter "atmosphere.isa" version "1.0.0"\n  in altitude = @h\n  in altitude = @h2\n}`,
    4,
    /Duplicate input port/,
    "external duplicate input port",
  );
  expectDslError(
    `external isa "ISA" {\n  adapter "atmosphere.isa" version "1.0.0"\n  out density = @rho\n}`,
    3,
    /Invalid external output binding/,
    "external output using = instead of ->",
  );
  expectDslError(
    `external isa "ISA" {\n  adapter "atmosphere.isa" version "1.0.0"\n  opt fluid = not_json\n}`,
    3,
    /Invalid JSON value/,
    "external invalid JSON option",
  );
  expectDslError(
    `external isa "ISA" {\n  adapter "atmosphere.isa" version "1.0.0"\n`,
    1,
    /Unclosed external block/,
    "external unclosed block",
  );

  // Lossless round-trip: build -> verify uncomputed (never auto-executes!) -> export -> rebuild -> re-export
  const extDsl = `
workspace "ISA Atmosphere External Node"

input h_cruise = 11000 m
input rho_air = 1.225 kg/m^3
input p_air = 101325 Pa
input v_tas = 220 m/s
eq q_dyn = 0.5 * rho_air * v_tas^2 @unit(Pa)
check q_dyn <= 35000 Pa

external isa_node "ISA Atmosphere" {
  adapter "atmosphere.isa" version "1.0.0"
  in altitude = @h_cruise
  out density -> @rho_air
  out pressure -> @p_air
  opt fluid = "Air"
  opt tol = 0.0001
}
`;

  const built1 = buildPageFromDsl(extDsl);
  assert.equal(built1.warnings.length, 0, built1.warnings.join("; "));
  const page1 = built1.session.state;

  const findExternalPanel = (page) => {
    for (const r of page.regions) {
      const p = r.liveView?.panels.find((panel) => panel.kind === "external");
      if (p && p.kind === "external") return { regionId: r.id, panel: p };
    }
    return null;
  };

  const ext1 = findExternalPanel(page1);
  assert(ext1, "Expected external LivePanel");
  assert.equal(ext1.panel.id, "isa_node");
  assert.equal(ext1.panel.external.adapterId, "atmosphere.isa");
  assert.equal(ext1.panel.external.adapterVersion, "1.0.0");
  assert.equal(ext1.panel.external.cachedReceipt, undefined);
  assert.deepEqual(ext1.panel.external.options, {
    fluid: "Air",
    tol: 0.0001,
  });

  // Trust boundary: MUST start as uncomputed (never auto-executes on build!)
  const status1 = evaluateExternalNodeStatus(page1, ext1.panel.external);
  assert.equal(status1.state, "uncomputed");
  assert.equal(status1.resolvedInputs.altitude, 11000);

  // Verify agent-facing LiveView inspection & directional canvasRelations dataflow
  const inspected = inspectLiveView(
    page1,
    ext1.regionId,
    "isa_node",
    undefined,
    0,
    20,
  );
  assert.equal(inspected.external.adapterId, "atmosphere.isa");
  assert.equal(inspected.external.status, "uncomputed");
  assert.equal(inspected.external.executionRequiresHumanApproval, true);
  assert.equal(inspected.external.inputBindings.altitude.symbol, "h_cruise");
  assert.equal(inspected.external.outputBindings.density.symbol, "rho_air");
  assert.equal(inspected.external.outputBindings.pressure.symbol, "p_air");

  const rels = canvasRelations(page1)(ext1.regionId);
  assert(
    rels.some((r) => r.id === built1.symbols.h_cruise && r.role === "source"),
    "External node input binding should appear as upstream source",
  );
  assert(
    rels.some((r) => r.id === built1.symbols.rho_air && r.role === "dependent"),
    "External node output binding should appear as downstream dependent",
  );
  assert(
    rels.some((r) => r.id === built1.symbols.q_dyn && r.role === "dependent"),
    "Downstream equation consuming bound output should appear as dependent",
  );

  // Export uses @sym names (zero UUIDs) and is byte-for-byte deterministic
  const exported1 = exportPageToDsl(page1);
  assert(
    !/region-[0-9a-f]{8}-/i.test(exported1),
    "Exported external DSL must use @symbols, not opaque UUIDs",
  );
  assert(exported1.includes('external isa_node "ISA Atmosphere" {'));
  assert(exported1.includes('adapter "atmosphere.isa" version "1.0.0"'));
  assert(exported1.includes("in altitude = @h_cruise"));
  assert(exported1.includes("out density -> @rho_air"));
  assert(exported1.includes("out pressure -> @p_air"));
  assert(exported1.includes('opt fluid = "Air"'));
  assert(exported1.includes("opt tol = 0.0001"));

  const built2 = buildPageFromDsl(exported1);
  assert.equal(built2.warnings.length, 0, built2.warnings.join("; "));
  const exported2 = exportPageToDsl(built2.session.state);
  assert.equal(
    exported1,
    exported2,
    "External DSL export must be byte-for-byte deterministic",
  );

  // Patching preserves regionId and cachedReceipt when declarative spec is unchanged,
  // clears receipt and updates cleanly when options/version change, and Undo reverts atomically!
  const session = built1.session;
  const lvBefore = session.state.regions.find(
    (r) => r.id === ext1.regionId,
  ).liveView;
  session.setLiveView(ext1.regionId, {
    ...lvBefore,
    panels: [
      {
        ...ext1.panel,
        external: {
          ...ext1.panel.external,
          cachedReceipt: {
            requestKey: status1.currentKey,
            adapterDigest: "a".repeat(64),
            outputs: { density: 0.363918, pressure: 22632.06 },
            executedAt: "2026-01-01T00:00:00.000Z",
            elapsedMs: 0.4,
          },
        },
      },
    ],
  });

  // Unchanged external block patch preserves cachedReceipt
  const noopPatch = applyDslPatch(
    session,
    `
external isa_node "ISA Atmosphere" {
  adapter "atmosphere.isa" version "1.0.0"
  in altitude = @h_cruise
  out density -> @rho_air
  out pressure -> @p_air
  opt fluid = "Air"
  opt tol = 0.0001
}
`,
  );
  assert.equal(noopPatch.updated.length, 0);
  assert.equal(noopPatch.unchanged, 1);
  assert(
    findExternalPanel(session.state).panel.external.cachedReceipt,
    "Unchanged external patch should preserve cachedReceipt",
  );

  // Updating option updates in-place (same LiveView regionId) and clears stale receipt
  const updatePatch = applyDslPatch(
    session,
    `
external isa_node "ISA Atmosphere" {
  adapter "atmosphere.isa" version "1.1.0"
  in altitude = @h_cruise
  out density -> @rho_air
  out pressure -> @p_air
  opt fluid = "DryAir"
}
`,
  );
  assert(updatePatch.updated.includes("external:isa_node"));
  const extUpdated = findExternalPanel(session.state);
  assert.equal(extUpdated.regionId, ext1.regionId);
  assert.equal(extUpdated.panel.external.adapterVersion, "1.1.0");
  assert.deepEqual(extUpdated.panel.external.options, { fluid: "DryAir" });
  assert.equal(extUpdated.panel.external.cachedReceipt, undefined);
  assert.equal(
    evaluateExternalNodeStatus(session.state, extUpdated.panel.external).state,
    "uncomputed",
  );

  // Undo restores previous version + cachedReceipt atomically
  session.undo();
  const extUndone = findExternalPanel(session.state);
  assert.equal(extUndone.panel.external.adapterVersion, "1.0.0");
  assert.equal(
    evaluateExternalNodeStatus(session.state, extUndone.panel.external).state,
    "current",
  );
}

console.log("system-dsl and scoped-instances checks passed");
