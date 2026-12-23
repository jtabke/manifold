import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { same } from "../src/notebook/math.ts";
import { scientificQuantity } from "../src/notebook/scientific.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { EXTERNAL_RESULT_MISSING } from "../src/regions/worksheetProjection.ts";
import { liveViewReferences, remapLiveView } from "../src/regions/liveView.ts";
import {
  EXTERNAL_COMPUTE_PROTOCOL_VERSION,
  ExternalComputeRegistry,
  MAX_EXTERNAL_VECTOR_LENGTH,
  computeNodeInputKey,
  computeRequestKey,
  createLocalBuiltinAdapters,
  createSubprocessPythonExecutor,
  evaluateExternalNodeStatus,
} from "../src/regions/externalCompute.ts";

const WORKER_SCRIPT = fileURLToPath(
  new URL("../external_compute.py", import.meta.url),
);

const approx = (actual, expected, tol, label) => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`,
  );
};

// 1. Trust boundary: allowExecution defaults to false, executor NEVER runs.
{
  let calls = 0;
  const registry = new ExternalComputeRegistry();
  const [isaBuiltin] = createLocalBuiltinAdapters();
  registry.register({
    ...isaBuiltin,
    executor: (ctx) => {
      calls++;
      return isaBuiltin.executor(ctx);
    },
  });

  const deniedDefault = await registry.execute({
    adapterId: "atmosphere.isa",
    adapterVersion: "1.0.0",
    inputs: { altitude: scientificQuantity(0, "m") },
  });
  assert.equal(
    deniedDefault.protocolVersion,
    EXTERNAL_COMPUTE_PROTOCOL_VERSION,
  );
  assert.equal(deniedDefault.status, "rejected");
  assert.deepEqual(deniedDefault.diagnostics, [
    "Explicit execution approval required",
  ]);
  assert.equal(deniedDefault.physicalValidity, "not-assessed");
  assert.equal(deniedDefault.cached, false);
  assert.equal(calls, 0);

  const deniedExplicit = await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: scientificQuantity(0, "m") },
    },
    { allowExecution: false },
  );
  assert.equal(deniedExplicit.status, "rejected");
  assert.equal(calls, 0);

  // Agent discovery via inspectCapabilities()
  const caps = await registry.inspectCapabilities();
  assert.equal(caps.protocolVersion, 1);
  assert.equal(caps.executionRequiresOptIn, true);
  assert.equal(caps.adapters.length, 1);
  assert.equal(caps.adapters[0].spec.id, "atmosphere.isa");
  assert.equal(caps.adapters[0].adapterDigest.length, 64);
}

// 2. Strict input dimensional, range, finite, and vector-size validation BEFORE executor runs.
{
  let calls = 0;
  const registry = new ExternalComputeRegistry();
  const [isaBuiltin] = createLocalBuiltinAdapters();
  registry.register({
    ...isaBuiltin,
    executor: (ctx) => {
      calls++;
      return isaBuiltin.executor(ctx);
    },
  });

  // Unit mismatch: Pa passed to altitude [m]
  const unitMismatch = await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: scientificQuantity(1000, "Pa") },
    },
    { allowExecution: true },
  );
  assert.equal(unitMismatch.status, "rejected");
  assert.ok(unitMismatch.diagnostics.some((d) => /unit mismatch/i.test(d)));
  assert.equal(calls, 0);

  // Out-of-range altitude (100 km > 86 km)
  const outOfRange = await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: scientificQuantity(100_000, "m") },
    },
    { allowExecution: true },
  );
  assert.equal(outOfRange.status, "rejected");
  assert.ok(outOfRange.diagnostics.some((d) => /exceeds maximum/i.test(d)));
  assert.equal(calls, 0);

  // Non-finite input
  const nonFinite = await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: { value: Number.NaN, dimension: [0, 1, 0, 0] } },
    },
    { allowExecution: true },
  );
  assert.equal(nonFinite.status, "rejected");
  assert.equal(calls, 0);

  // Oversized vector rejected before executor runs
  let vecCalls = 0;
  registry.register({
    spec: {
      id: "test.vec",
      version: "1.0.0",
      label: "Vector Test",
      inputs: [{ name: "v", unit: "1", kind: "vector" }],
      outputs: [{ name: "sum", unit: "1" }],
    },
    executor: () => {
      vecCalls++;
      return { outputs: { sum: 0 } };
    },
  });
  const oversized = await registry.execute(
    {
      adapterId: "test.vec",
      adapterVersion: "1.0.0",
      inputs: { v: new Array(MAX_EXTERNAL_VECTOR_LENGTH + 1).fill(1) },
    },
    { allowExecution: true },
  );
  assert.equal(oversized.status, "rejected");
  assert.ok(oversized.diagnostics.some((d) => /exceeds limit/i.test(d)));
  assert.equal(vecCalls, 0);
}

// 3. Deterministic requestKey, unit-equivalent caching, LRU eviction, and output validation.
{
  let calls = 0;
  const registry = new ExternalComputeRegistry({ maxCacheEntries: 2 });
  const [isaBuiltin, brentBuiltin] = createLocalBuiltinAdapters();
  registry.register({
    ...isaBuiltin,
    executor: (ctx) => {
      calls++;
      return isaBuiltin.executor(ctx);
    },
  });
  registry.register(brentBuiltin);

  // 11,000 m and 11,000,000 mm produce the exact same SI Quantity and requestKey!
  const keyMeters = await computeRequestKey(
    isaBuiltin.spec,
    { altitude: scientificQuantity(11_000, "m") },
    { b: 2, a: 1 },
  );
  const keyMillis = await computeRequestKey(
    isaBuiltin.spec,
    { altitude: scientificQuantity(11_000_000, "mm") },
    { a: 1, b: 2 },
  );
  assert.equal(keyMeters.length, 64);
  assert.equal(keyMeters, keyMillis);

  const first = await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: scientificQuantity(11_000, "m") },
    },
    { allowExecution: true },
  );
  assert.equal(first.status, "ok");
  assert.equal(first.cached, false);
  assert.equal(calls, 1);
  assert.ok(Object.isFrozen(first));
  assert.ok(same(first.outputs.pressure.dimension, [1, -1, -2, 0]));
  assert.ok(same(first.outputs.density.dimension, [1, -3, 0, 0]));
  approx(first.outputs.temperature.value, 216.65, 1e-6, "TS ISA 11km T");
  approx(first.outputs.pressure.value, 22_632.06, 0.5, "TS ISA 11km P");

  // Second call with equivalent ft/mm hits deterministic cache!
  const second = await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: scientificQuantity(11_000_000, "mm") },
    },
    { allowExecution: true },
  );
  assert.equal(second.status, "ok");
  assert.equal(second.cached, true);
  assert.equal(second.requestKey, first.requestKey);
  assert.equal(calls, 1);

  // LRU eviction check (capacity = 2)
  await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: scientificQuantity(1000, "m") },
    },
    { allowExecution: true },
  );
  await registry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: { altitude: scientificQuantity(2000, "m") },
    },
    { allowExecution: true },
  );
  assert.equal(registry.cacheStats().size, 2);

  // Pure-TS Brent Colebrook check
  const brentReceipt = await registry.execute(
    {
      adapterId: "root.brent",
      adapterVersion: "1.0.0",
      inputs: {
        reynolds: scientificQuantity(1e6, "1"),
        relative_roughness: scientificQuantity(0.002, "1"),
      },
    },
    { allowExecution: true },
  );
  assert.equal(brentReceipt.status, "ok");
  assert.ok(Math.abs(brentReceipt.outputs.residual.value) < 1e-10);
  approx(
    brentReceipt.outputs.friction_factor.value,
    0.02373,
    5e-4,
    "TS Colebrook f",
  );

  // Output validation rejects NaN/wrong dimension from a misbehaving executor
  registry.register({
    spec: {
      id: "test.rogue",
      version: "1.0.0",
      label: "Rogue Output Test",
      inputs: [{ name: "x", unit: "m" }],
      outputs: [{ name: "y", unit: "Pa" }],
    },
    executor: () => ({
      outputs: { y: scientificQuantity(5, "s") }, // Wrong dimension!
    }),
  });
  const rogue = await registry.execute(
    {
      adapterId: "test.rogue",
      adapterVersion: "1.0.0",
      inputs: { x: scientificQuantity(1, "m") },
    },
    { allowExecution: true },
  );
  assert.equal(rogue.status, "error");
  assert.ok(rogue.diagnostics.some((d) => /unit mismatch/i.test(d)));
}

// 4. Timeout cancellation check
{
  let signalAborted = false;
  const registry = new ExternalComputeRegistry();
  registry.register({
    spec: {
      id: "test.slow",
      version: "1.0.0",
      label: "Slow Adapter",
      inputs: [{ name: "x", unit: "1" }],
      outputs: [{ name: "y", unit: "1" }],
      timeoutMs: 50,
    },
    executor: ({ signal }) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          signalAborted = true;
        });
        const t = setTimeout(() => resolve({ outputs: { y: 1 } }), 2000);
        t.unref?.();
      }),
  });
  const timedOut = await registry.execute(
    {
      adapterId: "test.slow",
      adapterVersion: "1.0.0",
      inputs: { x: scientificQuantity(1, "1") },
    },
    { allowExecution: true, timeoutMs: 40 },
  );
  assert.equal(timedOut.status, "timeout");
  assert.equal(signalAborted, true);
}

// 5. End-to-end subprocess bridge through apps/canvas/external_compute.py
{
  const bridge = createSubprocessPythonExecutor({
    workerScriptPath: WORKER_SCRIPT,
  });

  // Probe itself enforces opt-in trust gate!
  await assert.rejects(
    () => bridge.probeCapabilities(),
    /Explicit execution approval required/,
  );

  const registrations = await bridge.createAdapterRegistrations({
    allowExecution: true,
  });
  assert.equal(registrations.length, 9);

  const pyRegistry = new ExternalComputeRegistry();
  for (const reg of registrations) {
    pyRegistry.register(reg);
  }

  const pyCaps = await pyRegistry.inspectCapabilities();
  assert.deepEqual(
    pyCaps.adapters.map((a) => a.spec.id),
    [
      "atmosphere.isa",
      "cad.solid",
      "catalog.normalize",
      "circuit.ac",
      "fea.plate_2d",
      "materials.beam",
      "ode.rk45",
      "root.brent",
      "thermo.fluid",
    ],
  );

  // (a) atmosphere.isa via Python subprocess (passing feet -> exact SI Quantities)
  const isaRes = await pyRegistry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: {
        altitude: scientificQuantity(0, "m"),
        delta_T: scientificQuantity(0, "K"),
      },
    },
    { allowExecution: true },
  );
  assert.equal(isaRes.status, "ok", JSON.stringify(isaRes.diagnostics));
  assert.equal(isaRes.cached, false);
  assert.equal(isaRes.physicalValidity, "not-assessed");
  approx(isaRes.outputs.temperature.value, 288.15, 1e-6, "Py ISA T0");
  approx(isaRes.outputs.pressure.value, 101_325, 1e-3, "Py ISA P0");
  approx(isaRes.outputs.density.value, 1.225, 1e-5, "Py ISA rho0");
  assert.ok(same(isaRes.outputs.temperature.dimension, [0, 0, 0, 1]));
  assert.ok(same(isaRes.outputs.pressure.dimension, [1, -1, -2, 0]));
  assert.ok(same(isaRes.outputs.density.dimension, [1, -3, 0, 0]));
  assert.ok(same(isaRes.outputs.speed_of_sound.dimension, [0, 1, -1, 0]));
  assert.ok(same(isaRes.outputs.dynamic_viscosity.dimension, [1, -1, -1, 0]));

  // Cache hit on repeated Python invocation
  const isaCached = await pyRegistry.execute(
    {
      adapterId: "atmosphere.isa",
      adapterVersion: "1.0.0",
      inputs: {
        altitude: scientificQuantity(0, "ft"),
        delta_T: scientificQuantity(0, "K"),
      },
    },
    { allowExecution: true },
  );
  assert.equal(isaCached.status, "ok");
  assert.equal(isaCached.cached, true);
  assert.equal(isaCached.requestKey, isaRes.requestKey);

  // (b) root.brent (Colebrook-White) via Python subprocess
  const brentRes = await pyRegistry.execute(
    {
      adapterId: "root.brent",
      adapterVersion: "1.0.0",
      inputs: {
        reynolds: scientificQuantity(5e4, "1"),
        relative_roughness: scientificQuantity(0.00015, "1"),
      },
    },
    { allowExecution: true },
  );
  assert.equal(brentRes.status, "ok", JSON.stringify(brentRes.diagnostics));
  assert.ok(Math.abs(brentRes.outputs.residual.value) < 1e-10);
  approx(
    brentRes.outputs.friction_factor.value,
    0.02124,
    5e-4,
    "Py Colebrook f",
  );

  // (c) ode.rk45 via Python subprocess (harmonic oscillator)
  const k = (2 * Math.PI) ** 2;
  const odeRes = await pyRegistry.execute(
    {
      adapterId: "ode.rk45",
      adapterVersion: "1.0.0",
      inputs: {
        t_start: scientificQuantity(0, "s"),
        t_end: scientificQuantity(2, "s"),
        y0: [1, 0],
        params: [1, 0, k, 0, 0, 0],
        num_points: scientificQuantity(41, "1"),
      },
      options: { model: "damped_oscillator", rtol: 1e-9, atol: 1e-11 },
    },
    { allowExecution: true },
  );
  assert.equal(odeRes.status, "ok", JSON.stringify(odeRes.diagnostics));
  assert.equal(odeRes.outputs.t.length, 41);
  assert.equal(odeRes.outputs.y0_series.length, 41);
  approx(odeRes.outputs.end.value, 1.0, 1e-5, "Py RK45 end x(2s)");

  // (d) materials.beam via Python subprocess (passing mm inputs -> SI outputs!)
  const matRes = await pyRegistry.execute(
    {
      adapterId: "materials.beam",
      adapterVersion: "1.0.0",
      inputs: {
        width: scientificQuantity(20, "mm"),
        height: scientificQuantity(40, "mm"),
        length: scientificQuantity(500, "mm"),
        tip_load: scientificQuantity(500, "N"),
      },
      options: { material: "Ti-6Al-4V" },
    },
    { allowExecution: true },
  );
  assert.equal(matRes.status, "ok", JSON.stringify(matRes.diagnostics));
  approx(matRes.outputs.youngs_modulus.value, 113.8e9, 1e3, "Ti-6Al-4V E");
  assert.ok(same(matRes.outputs.youngs_modulus.dimension, [1, -1, -2, 0]));
  assert.ok(
    same(matRes.outputs.thermal_conductivity.dimension, [1, 1, -3, -1]),
  );
  assert.ok(same(matRes.outputs.specific_heat.dimension, [0, 2, -2, -1]));
  assert.ok(same(matRes.outputs.cte.dimension, [0, 0, 0, -1]));
  assert.ok(
    same(matRes.outputs.electrical_resistivity.dimension, [1, 3, -3, 0, -2]),
  );
  assert.ok(same(matRes.outputs.tip_deflection.dimension, [0, 1, 0, 0]));
  assert.ok(matRes.outputs.safety_factor.value > 10);

  // (e) thermo.fluid via Python subprocess (Air & Water @ 300K, 1 atm)
  const airRes = await pyRegistry.execute(
    {
      adapterId: "thermo.fluid",
      adapterVersion: "1.0.0",
      inputs: {
        temperature: scientificQuantity(300, "K"),
        pressure: scientificQuantity(101_325, "Pa"),
      },
      options: { fluid: "Air" },
    },
    { allowExecution: true },
  );
  assert.equal(airRes.status, "ok", JSON.stringify(airRes.diagnostics));
  approx(airRes.outputs.density.value, 1.177, 0.005, "Py thermo Air rho");
  assert.ok(same(airRes.outputs.density.dimension, [1, -3, 0, 0]));
  assert.ok(same(airRes.outputs.cp.dimension, [0, 2, -2, -1]));
  assert.ok(same(airRes.outputs.viscosity.dimension, [1, -1, -1, 0]));
  assert.ok(same(airRes.outputs.conductivity.dimension, [1, 1, -3, -1]));

  const waterRes = await pyRegistry.execute(
    {
      adapterId: "thermo.fluid",
      adapterVersion: "1.0.0",
      inputs: {
        temperature: scientificQuantity(300, "K"),
        pressure: scientificQuantity(101_325, "Pa"),
      },
      options: { fluid: "Water" },
    },
    { allowExecution: true },
  );
  assert.equal(waterRes.status, "ok", JSON.stringify(waterRes.diagnostics));
  approx(waterRes.outputs.density.value, 996.6, 1.5, "Py thermo Water rho");

  // (f) cad.solid via Python subprocess (solid box & hollow tube)
  const boxRes = await pyRegistry.execute(
    {
      adapterId: "cad.solid",
      adapterVersion: "1.0.0",
      inputs: {
        length: scientificQuantity(500, "mm"),
        width: scientificQuantity(200, "mm"),
        height: scientificQuantity(100, "mm"),
        density: scientificQuantity(2700, "kg/m^3"),
      },
      options: { shape: "box" },
    },
    { allowExecution: true },
  );
  assert.equal(boxRes.status, "ok", JSON.stringify(boxRes.diagnostics));
  const expectedMass = 2700 * 0.5 * 0.2 * 0.1;
  approx(boxRes.outputs.mass.value, expectedMass, 1e-9, "Py cad.solid box m");
  approx(
    boxRes.outputs.Ixx.value,
    (expectedMass * (0.2 ** 2 + 0.1 ** 2)) / 12,
    1e-9,
    "Py cad.solid box Ixx",
  );
  assert.ok(same(boxRes.outputs.Ixx.dimension, [1, 2, 0, 0]));

  // (g) circuit.ac via Python subprocess (CCM buck passing uH & uF!)
  const buckRes = await pyRegistry.execute(
    {
      adapterId: "circuit.ac",
      adapterVersion: "1.0.0",
      inputs: {
        v_in: scientificQuantity(24, "V"),
        v_out: scientificQuantity(12, "V"),
        i_load: scientificQuantity(5, "A"),
        f_sw: scientificQuantity(200, "kHz"),
        l_ind: scientificQuantity(22, "uH"),
        c_out: scientificQuantity(100, "uF"),
        r_ds: scientificQuantity(20, "mOhm"),
        r_esr: scientificQuantity(15, "mOhm"),
      },
      options: { topology: "buck" },
    },
    { allowExecution: true },
  );
  assert.equal(buckRes.status, "ok", JSON.stringify(buckRes.diagnostics));
  approx(buckRes.outputs.duty_cycle.value, 0.5, 1e-12, "Py buck D");
  approx(
    buckRes.outputs.i_ripple.value,
    (12 * 0.5) / (22e-6 * 200e3),
    1e-8,
    "Py buck dI",
  );
  assert.ok(buckRes.outputs.efficiency.value > 0.98);
  assert.ok(same(buckRes.outputs.z_mag.dimension, [1, 2, -3, 0, -2]));

  // (h) catalog.normalize via Python subprocess
  const catRes = await pyRegistry.execute(
    {
      adapterId: "catalog.normalize",
      adapterVersion: "1.0.0",
      inputs: {},
      options: {
        csv_text: "part,cost\nA,$10.00\nB,$20.00\nC,$15.00\n",
      },
    },
    { allowExecution: true },
  );
  assert.equal(catRes.status, "ok", JSON.stringify(catRes.diagnostics));
  approx(catRes.outputs.row_count.value, 3, 1e-12, "Py catalog rows");
  approx(catRes.outputs.median_cost.value, 15, 1e-12, "Py catalog median");
}

// 6. Reactive External Compute Panel (`kind: "external"`): validation, remapping,
//    live worksheetProjection feedback, honest staleness, and cycle guard.
{
  const session = new RegionSession();
  try {
    const add = (text, y) => {
      const id = session.create({ x: 40, y });
      const res = session.write(id, text);
      assert.ok(res.ok, `write(${text}) failed: ${JSON.stringify(res)}`);
      return id;
    };
    const rTemp = add("T_air = 300 K", 40);
    const rPress = add("P_air = 101325 Pa", 100);
    const rVel = add("v_air = 40 m/s", 160);
    const rRho = add("rho_air = 1 kg/m^3", 220);
    const rQdyn = add("q_dyn = 0.5 * rho_air * v_air^2", 280);
    const rCheck = add("q_dyn <= 900 Pa", 340);

    const baseExternalSpec = {
      adapterId: "thermo.fluid",
      adapterVersion: "1.0.0",
      inputBindings: {
        temperature: rTemp,
        pressure: rPress,
      },
      options: { fluid: "Air" },
      outputBindings: {
        density: rRho,
      },
    };

    // Uncomputed state: never auto-executes, baseline equation uses rho_air = 1
    const uncomputedStatus = evaluateExternalNodeStatus(
      session.state,
      baseExternalSpec,
    );
    assert.equal(uncomputedStatus.state, "uncomputed");
    assert.deepEqual([...uncomputedStatus.missingInputs], []);
    approx(uncomputedStatus.resolvedInputs.temperature, 300, 1e-9, "T_air SI");
    approx(uncomputedStatus.resolvedInputs.pressure, 101325, 1e-9, "P_air SI");
    const key300 = computeNodeInputKey(session.state, baseExternalSpec);
    assert.equal(key300, uncomputedStatus.currentKey);
    assert.ok(key300.startsWith("ext1-"));

    // Create live view panel (uncomputed)
    const lvId = session.createLiveView({
      title: "Fluid Properties Node",
      width: 590,
      height: 360,
      columns: 1,
      panels: [
        {
          id: "ext-thermo",
          kind: "external",
          title: "Air Properties",
          external: baseExternalSpec,
        },
      ],
    });
    const savedView = () =>
      session.state.regions.find((r) => r.id === lvId).liveView;

    // liveViewReferences includes both input & output bindings
    assert.deepEqual(
      new Set(liveViewReferences(savedView())),
      new Set([rTemp, rPress, rRho]),
    );

    // Validation rejects malformed external panel specs
    for (const badSpec of [
      { ...baseExternalSpec, adapterId: "bad id with spaces" },
      {
        ...baseExternalSpec,
        inputBindings: { temperature: "nonexistent-region" },
      },
      {
        ...baseExternalSpec,
        outputBindings: { density: lvId }, // cannot target a liveView region
      },
      {
        ...baseExternalSpec,
        cachedReceipt: {
          requestKey: key300,
          adapterDigest: "abc",
          outputs: { density: Number.NaN },
          executedAt: "2026-01-01T00:00:00Z",
        },
      },
      { ...baseExternalSpec, extraField: 123 },
    ]) {
      assert.throws(() =>
        session.setLiveView(lvId, {
          ...savedView(),
          panels: [{ id: "ext-thermo", kind: "external", external: badSpec }],
        }),
      );
    }

    // remapLiveView remaps inputBindings and outputBindings
    const remapped = remapLiveView(
      savedView(),
      new Map([
        [rTemp, "r-temp-copy"],
        [rPress, "r-press-copy"],
        [rRho, "r-rho-copy"],
      ]),
    );
    assert.deepEqual(remapped.panels[0].external.inputBindings, {
      temperature: "r-temp-copy",
      pressure: "r-press-copy",
    });
    assert.deepEqual(remapped.panels[0].external.outputBindings, {
      density: "r-rho-copy",
    });

    // Before any run, the typed 1 kg/m^3 is a placeholder and decides nothing.
    let p = project(session.state);
    for (const id of [rRho, rQdyn, rCheck])
      assert.equal(p.errors.get(id), EXTERNAL_RESULT_MISSING);

    // Inject matching cachedReceipt (Air @ 300K -> rho = 1.1766 kg/m^3)
    const specWithReceipt = {
      ...baseExternalSpec,
      cachedReceipt: {
        requestKey: key300,
        adapterDigest: "a".repeat(64),
        outputs: { density: 1.1766 },
        executedAt: "2026-01-01T00:00:00.000Z",
        elapsedMs: 1.2,
      },
    };
    session.setLiveView(lvId, {
      ...savedView(),
      panels: [
        {
          id: "ext-thermo",
          kind: "external",
          title: "Air Properties",
          external: specWithReceipt,
        },
      ],
    });

    // Reactive projection injects rho_air = 1.1766 -> q_dyn = 941.28 Pa -> check FAILS live!
    p = project(session.state);
    assert.equal(
      evaluateExternalNodeStatus(session.state, specWithReceipt, p).state,
      "current",
    );
    approx(
      p.solved.values.get("rho_air").value,
      1.1766,
      1e-9,
      "injected rho_air",
    );
    approx(
      p.solved.values.get("q_dyn").value,
      0.5 * 1.1766 * 1600,
      1e-6,
      "reactive q_dyn",
    );
    assert.equal(p.solved.constraints.get(rCheck).pass, false);

    // Honest staleness: upstream T_air changes 300 K -> 400 K
    assert.ok(session.write(rTemp, "T_air = 400 K").ok);
    p = project(session.state);
    const staleStatus = evaluateExternalNodeStatus(
      session.state,
      savedView().panels[0].external,
      p,
    );
    assert.equal(staleStatus.state, "stale");
    assert.notEqual(staleStatus.currentKey, key300);
    // A stale output has no value at all: neither the old result nor the typed
    // placeholder may stand in for it.
    for (const id of [rRho, rQdyn, rCheck])
      assert.equal(p.errors.get(id), EXTERNAL_RESULT_MISSING);
    assert.equal(p.solved.values.has("rho_air"), false);
    assert.equal(p.solved.values.has("q_dyn"), false);
    assert.equal(p.solved.constraints.has(rCheck), false);

    // Unresolved input detection when upstream region becomes invalid
    assert.ok(session.write(rTemp, "T_air = missing_symbol").ok);
    const unresolvedStatus = evaluateExternalNodeStatus(
      session.state,
      savedView().panels[0].external,
    );
    assert.equal(unresolvedStatus.state, "unresolved");
    assert.deepEqual([...unresolvedStatus.missingInputs], ["temperature"]);
    session.undo();

    // Re-executing for T_air = 400 K updates receipt -> current again!
    const key400 = computeNodeInputKey(
      session.state,
      savedView().panels[0].external,
    );
    session.setLiveView(lvId, {
      ...savedView(),
      panels: [
        {
          id: "ext-thermo",
          kind: "external",
          title: "Air Properties",
          external: {
            ...baseExternalSpec,
            cachedReceipt: {
              requestKey: key400,
              adapterDigest: "a".repeat(64),
              outputs: { density: 0.8825 },
              executedAt: "2026-01-01T00:01:00.000Z",
              elapsedMs: 1.1,
            },
          },
        },
      ],
    });
    p = project(session.state);
    assert.equal(
      evaluateExternalNodeStatus(
        session.state,
        savedView().panels[0].external,
        p,
      ).state,
      "current",
    );
    approx(
      p.solved.values.get("rho_air").value,
      0.8825,
      1e-9,
      "fresh 400K rho_air",
    );
    approx(
      p.solved.values.get("q_dyn").value,
      0.5 * 0.8825 * 1600,
      1e-6,
      "reactive 400K q_dyn",
    );
    assert.equal(p.solved.constraints.get(rCheck).pass, true);

    // Cycle guard: self-referential & ancestor output bindings are skipped cleanly
    const rBaseTemp = add("T_base = 280 K", 400);
    assert.ok(session.write(rTemp, "T_air = T_base + 20 K").ok);
    const cyclicSpecBase = {
      adapterId: "thermo.fluid",
      adapterVersion: "1.0.0",
      inputBindings: { temperature: rTemp, pressure: rPress },
      options: { fluid: "Air" },
      outputBindings: {
        density: rRho, // non-cyclic: MUST inject
        cp: rTemp, // direct self-loop: MUST skip
        viscosity: rBaseTemp, // transitive ancestor loop: MUST skip
      },
    };
    const keyCyclic = computeNodeInputKey(session.state, cyclicSpecBase);
    session.setLiveView(lvId, {
      ...savedView(),
      panels: [
        {
          id: "ext-thermo",
          kind: "external",
          title: "Air Properties (Cycle Guard)",
          external: {
            ...cyclicSpecBase,
            cachedReceipt: {
              requestKey: keyCyclic,
              adapterDigest: "b".repeat(64),
              outputs: {
                density: 1.2,
                cp: 9999,
                viscosity: 8888,
              },
              executedAt: "2026-01-01T00:02:00.000Z",
            },
          },
        },
      ],
    });
    p = project(session.state);
    approx(
      p.solved.values.get("rho_air").value,
      1.2,
      1e-9,
      "non-cyclic output injected",
    );
    approx(
      p.solved.values.get("T_air").value,
      300,
      1e-9,
      "direct cyclic output skipped",
    );
    approx(
      p.solved.values.get("T_base").value,
      280,
      1e-9,
      "ancestor cyclic output skipped",
    );
    assert.equal(
      evaluateExternalNodeStatus(
        session.state,
        savedView().panels[0].external,
        p,
      ).state,
      "current",
    );
  } finally {
    session.dispose();
  }
}

console.log("check-external-compute: all assertions passed");
