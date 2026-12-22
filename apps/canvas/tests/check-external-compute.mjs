import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { same } from "../src/notebook/math.ts";
import { scientificQuantity } from "../src/notebook/scientific.ts";
import {
  EXTERNAL_COMPUTE_PROTOCOL_VERSION,
  ExternalComputeRegistry,
  MAX_EXTERNAL_VECTOR_LENGTH,
  computeRequestKey,
  createLocalBuiltinAdapters,
  createSubprocessPythonExecutor,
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
  assert.equal(registrations.length, 4);

  const pyRegistry = new ExternalComputeRegistry();
  for (const reg of registrations) {
    pyRegistry.register(reg);
  }

  const pyCaps = await pyRegistry.inspectCapabilities();
  assert.deepEqual(
    pyCaps.adapters.map((a) => a.spec.id),
    ["atmosphere.isa", "materials.beam", "ode.rk45", "root.brent"],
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
}

console.log("check-external-compute: all assertions passed");
