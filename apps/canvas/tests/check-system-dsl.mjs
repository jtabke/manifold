import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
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

console.log("system-dsl and scoped-instances checks passed");
