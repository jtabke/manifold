import {
  appendFile,
  copyFile,
  readFile,
  mkdir,
  mkdtemp,
  rm,
  open,
} from "node:fs/promises";
import { fork, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createConnection } from "node:net";

const root = fileURLToPath(new URL("../", import.meta.url));
const names = [
  "check-test-runner.mjs",
  "check-headless.mjs",
  "check-headless-discovery.mjs",
  "check-headless-authoring.mjs",
  "check-agent.mjs",
  "check-canvas-assistant.mjs",
  "check-assistant-diagrams.mjs",
  "check-assistant-focus.mjs",
  "check-assistant-exploration.mjs",
  "check-assistant-exploration-browser.mjs",
  "check-focus-workspace-browser.mjs",
  "check-candidate-shelf-browser.mjs",
  "check-candidate-crossover.mjs",
  "check-candidate-interactions.mjs",
  "check-candidate-combinations.mjs",
  "check-assistant-review.mjs",
  "check-design-scenarios.mjs",
  "check-assistant-review-browser.mjs",
  "check-canvas-mcp.mjs",
  "check-json-canvas-export.mjs",
  "check-agent-cli.mjs",
  "check-design-space.mjs",
  "check-design-pareto.mjs",
  "check-design-explorer.mjs",
  "check-engineering-problems.mjs",
  "check-adaptive-design.mjs",
  "check-design-stress.mjs",
  "check-design-improvements.mjs",
  "check-design-levers.mjs",
  "check-live-design-browser.mjs",
  "check-live-design.mjs",
  "check-live-discovery.mjs",
  "check-branch-comparison.mjs",
  "check-search-analysis.mjs",
  "check-systems-engineering.mjs",
  "check-branch-assumptions.mjs",
  "check-canvas-search-browser.mjs",
  "check-saved-discovery.mjs",
  "check-live-design-source.mjs",
  "check-worksheet-zoom.mjs",
  "check-design-uncertainty.mjs",
  "check-design-refinement.mjs",
  "check-design-diagnosis.mjs",
  "check-design-point-comparison.mjs",
  "check-design-space-agent.mjs",
  "check-design-space-browser.mjs",
  "check-agent-skill.mjs",
  "check-agent-compact.mjs",
  "check-drawing.mjs",
  "check-reference-images.mjs",
  "check-system-blocks.mjs",
  "check-canvas-view-selection.mjs",
  "check-drawing-curves.mjs",
  "check-drawing-curves-browser.mjs",
  "check-drawing-scale.mjs",
  "check-drawing-dimensions.mjs",
  "check-drawing-scale-browser.mjs",
  "check-dimension-placement-browser.mjs",
  "check-drawing-regularization.mjs",
  "check-drawing-browser.mjs",
  "check-reference-images-browser.mjs",
  "check-system-blocks-browser.mjs",
  "check-drawing-scene-browser.mjs",
  "check-drawing-regularization-browser.mjs",
  "check-areas.mjs",
  "check-artifacts.mjs",
  "check-artifact-computations.mjs",
  "check-sampling-plans.mjs",
  "check-shared-sampling.mjs",
  "check-bare-expressions.mjs",
  "check-canvas-scene.mjs",
  "check-portable-scene.mjs",
  "check-canvas-document.mjs",
  "check-targeted-authoring.mjs",
  "check-foundation-models.mjs",
  "check-authored-models.mjs",
  "check-component-source.mjs",
  "check-worksheet-components.mjs",
  "check-design-architecture.mjs",
  "check-design-architecture-agent.mjs",
  "check-architecture-search.mjs",
  "check-architecture-search-agent.mjs",
  "check-system-graph.mjs",
  "check-system-synthesis.mjs",
  "check-system-understanding.mjs",
  "check-design-combinations.mjs",
  "check-design-combinations-agent.mjs",
  "check-component-agent.mjs",
  "check-model-analyses.mjs",
  "check-model-optimizations.mjs",
  "check-canvas-storage.mjs",
  "check-canvas-capacity.mjs",
  "check-storage-budget.mjs",
  "check-save-yielding.mjs",
  "check-canvas-retention.mjs",
  "check-result-snapshots.mjs",
  "check-calculation-history.mjs",
  "check-workspace-owner.mjs",
  "check-workspace-lifecycle.mjs",
  "check-commands.mjs",
  "check-calculation-group.mjs",
  "check-calculation-entry.mjs",
  "check-calculation-summary.mjs",
  "check-calculation-metadata.mjs",
  "check-calculation-narrative.mjs",
  "check-shortcut-bindings.mjs",
  "check-exploration.mjs",
  "check-worksheet-trace.mjs",
  "check-worksheet-readouts.mjs",
  "check-data-feedback.mjs",
  "check-data-sources.mjs",
  "check-indexed-csv.mjs",
  "check-indexed-analysis.mjs",
  "check-indexed-analysis-engine.mjs",
  "check-fit-solver.mjs",
  "check-indexed-fit.mjs",
  "check-indexed-fit-agent.mjs",
  "check-indexed-model.mjs",
  "check-indexed-row-engine.mjs",
  "check-indexed-row-agent.mjs",
  "check-indexed-analysis-agent.mjs",
  "check-indexed-selection.mjs",
  "check-indexed-metrics.mjs",
  "check-indexed-transforms.mjs",
  "check-indexed-bindings.mjs",
  "check-indexed-links.mjs",
  "check-indexed-csv-store.mjs",
  "check-indexed-csv-agent.mjs",
  "check-indexed-csv-browser.mjs",
  "check-dataset-model.mjs",
  "check-dataset-plot.mjs",
  "check-infinite-viewport.mjs",
  "check-frame-task.mjs",
  "check-linking.mjs",
  "check-math.mjs",
  "check-scientific-math.mjs",
  "check-scientific-v3.mjs",
  "check-math-breakthrough.mjs",
  "check-coupled-solvers.mjs",
  "check-quantity-roles-and-multistart.mjs",
  "check-system-dsl.mjs",
  "check-external-compute.mjs",
  "check-unified-study.mjs",
  "check-model-critique.mjs",
  "check-agent-canvas.mjs",
  "check-external-honesty.mjs",
  "check-decision-flip.mjs",
  "check-declared-model.mjs",
  "check-python-model-block.mjs",
  "check-python-model-live.mjs",
  "check-python-model-dag.mjs",
  "check-project-folder.mjs",
  "check-answer-page.mjs",
  "check-headless-parity.mjs",
  "check-structured-math-and-feedback.mjs",
  "check-acausal-solver.mjs",
  "check-uncertainty-engine.mjs",
  "check-conservation-ports.mjs",
  "check-conservation-dynamics-and-consistency.mjs",
  "check-breakthrough-radar.mjs",
  "check-multi-fidelity.mjs",
  "check-multi-fidelity-agent-and-pipe.mjs",
  "check-bayesian-assimilation.mjs",
  "check-scientific-math-browser.mjs",
  "check-math-typesetting-browser.mjs",
  "check-incremental-worksheet.mjs",
  "check-models.mjs",
  "check-model-folding.mjs",
  "check-model-appearance-agent.mjs",
  "check-compose-workspace.mjs",
  "check-workspace-layout.mjs",
  "check-organize-agent.mjs",
  "check-canvas-tabs.mjs",
  "check-canvas-tabs-browser.mjs",
  "check-canvas-dashboard-browser.mjs",
  "check-model-exteriors-browser.mjs",
  "check-semantic-zoom-browser.mjs",
  "check-canvas-comparison-browser.mjs",
  "check-worksheet-authoring.mjs",
  "check-canvas-inspector.mjs",
  "check-canvas-inspector-browser.mjs",
  "check-relationship-lens.mjs",
  "check-relationship-lens-browser.mjs",
  "check-plot-measurements.mjs",
  "check-plot-view.mjs",
  "check-plot-view-agent.mjs",
  "check-plot-view-browser.mjs",
  "check-live-table.mjs",
  "check-goal-seek.mjs",
  "check-joint-target.mjs",
  "check-joint-tradeoffs.mjs",
  "check-joint-sensitivity.mjs",
  "check-joint-boundary.mjs",
  "check-candidate-robustness.mjs",
  "check-robust-search.mjs",
  "check-assumption-discovery.mjs",
  "check-saved-investigations.mjs",
  "check-necessary-bounds.mjs",
  "check-sensitivity-probes.mjs",
  "check-custom-visual.mjs",
  "check-live-view.mjs",
  "check-live-view-agent.mjs",
  "check-live-view-browser.mjs",
  "check-investigation.mjs",
  "check-investigation-browser.mjs",
  "check-csv-study.mjs",
  "check-csv-study-browser.mjs",
  "check-surface-study.mjs",
  "check-instruments.mjs",
  "check-visualization-agent.mjs",
  "check-plot-tabs.mjs",
  "check-model-folding-browser.mjs",
  "check-progressive-links.mjs",
  "check-regions.mjs",
  "check-response-presentation.mjs",
  "check-plot-model.mjs",
  "check-plot-model-agent.mjs",
  "check-plot-model-browser.mjs",
  "check-model-controls-browser.mjs",
  "check-plot-math.mjs",
  "check-workspace-polish.mjs",
  "check-blank-canvas-browser.mjs",
  "check-canvas-chrome-browser.mjs",
  "check-workspace-chrome.mjs",
  "check-workspace-chrome-browser.mjs",
  "check-pointer-workflow-browser.mjs",
  "check-canvas-interaction-browser.mjs",
  "check-native-workspace-browser.mjs",
  "check-workspace-save-picker-browser.mjs",
  "check-agent-handoff-browser.mjs",
  "check-linked-workspace-browser.mjs",
  "check-canvas-assistant-browser.mjs",
  "check-assistant-rendering-browser.mjs",
  "check-assistant-settings-browser.mjs",
  "check-canvas-mcp-browser.mjs",
  "check-portable-scene-browser.mjs",
  "check-layout-gestures-browser.mjs",
  "check-overlap-browser.mjs",
  "check-shortcut-config-browser.mjs",
  "check-renderer-buffers-browser.mjs",
  "check-foundation-models-browser.mjs",
  "check-model-optimizations-browser.mjs",
  "check-canvas-storage-browser.mjs",
  "check-workspace-owner-browser.mjs",
  "check-authoring-recovery-browser.mjs",
  "check-canvas-actions-browser.mjs",
  "check-selection-png-browser.mjs",
  "check-canvas-navigation-browser.mjs",
  "check-command-consistency-browser.mjs",
  "check-python-model-browser.mjs",
  "check-calculation-group-browser.mjs",
  "check-exploration-browser.mjs",
  "check-response-presentation-browser.mjs",
  "check-exploration-input-browser.mjs",
  "check-worksheet-trace-browser.mjs",
  "check-worksheet-readouts-browser.mjs",
  "check-incremental-worksheet-browser.mjs",
  "check-equation-editing.mjs",
  "check-connection-gestures-browser.mjs",
  "check-dataset-browser.mjs",
  "check-dataset-failures-browser.mjs",
  "check-data-units-browser.mjs",
  "check-models-browser.mjs",
];
// Empirical duration weights (seconds) for LPT shard and worker bin-packing.
const checkWeights = {
  // Local unit & CLI checks (default weight: 1)
  "check-headless-parity.mjs": 8,
  "check-agent-compact.mjs": 7,
  "check-agent-cli.mjs": 5,
  "check-agent-skill.mjs": 4,
  "check-agent-canvas.mjs": 4,
  "check-declared-model.mjs": 4,
  "check-test-runner.mjs": 3,
  "check-model-critique.mjs": 3,
  "check-python-model-live.mjs": 2,
  "check-python-model-block.mjs": 2,
  "check-project-folder.mjs": 2,
  "check-agent.mjs": 2,
  // Browser checks (default weight: 5)
  "check-canvas-interaction-browser.mjs": 21,
  "check-exploration-input-browser.mjs": 20,
  "check-linked-workspace-browser.mjs": 20,
  "check-layout-gestures-browser.mjs": 19,
  "check-agent-handoff-browser.mjs": 16,
  "check-assistant-exploration-browser.mjs": 15,
  "check-python-model-browser.mjs": 15,
  "check-exploration-browser.mjs": 15,
  "check-drawing-regularization-browser.mjs": 14,
  "check-canvas-search-browser.mjs": 13,
  "check-canvas-mcp-browser.mjs": 13,
  "check-selection-png-browser.mjs": 13,
  "check-command-consistency-browser.mjs": 13,
  "check-canvas-assistant-browser.mjs": 13,
  "check-focus-workspace-browser.mjs": 12,
  "check-live-view-browser.mjs": 12,
  "check-shortcut-config-browser.mjs": 12,
  "check-design-space-browser.mjs": 12,
  "check-candidate-shelf-browser.mjs": 11,
  "check-response-presentation-browser.mjs": 10,
  "check-assistant-review-browser.mjs": 10,
  "check-models-browser.mjs": 10,
  "check-drawing-browser.mjs": 10,
  "check-assistant-settings-browser.mjs": 10,
  "check-data-units-browser.mjs": 9,
  "check-canvas-navigation-browser.mjs": 9,
};

const isolatedLocalChecks = new Set([
  "check-test-runner.mjs",
  "check-headless.mjs",
  "check-agent-cli.mjs",
  "check-saved-discovery.mjs",
  "check-agent-compact.mjs",
  "check-artifact-computations.mjs",
  "check-model-optimizations.mjs",
  "check-dataset-model.mjs",
  "check-math.mjs",
  "check-scientific-math.mjs",
  "check-scientific-v3.mjs",
  "check-agent-canvas.mjs",
  "check-declared-model.mjs",
  "check-python-model-block.mjs",
  "check-python-model-live.mjs",
  "check-project-folder.mjs",
  "check-headless-parity.mjs",
]);

export const checks = names.map((name) => {
  const mode =
    name.endsWith("-browser.mjs") || name === "check-equation-editing.mjs"
      ? "browser"
      : "local";
  // This acceptance check launches real CLI subprocesses and keeps a two-minute budget.
  const cliSequence = name === "check-agent-cli.mjs";
  return {
    name,
    mode,
    diagnostic: false,
    isolated: mode !== "local" || isolatedLocalChecks.has(name),
    weight: checkWeights[name] ?? (mode === "browser" ? 5 : 1),
    timeoutMs: mode === "browser" ? 300000 : cliSequence ? 120000 : 60000,
  };
});

/** Deterministic LPT (Longest Processing Time first) bin packing for balanced shards/workers. */
export function packChecks(files, binCount) {
  const bins = Array.from({ length: binCount }, () => ({
    load: 0,
    items: [],
  }));
  const ordered = files
    .map((check, idx) => ({
      check,
      idx,
      weight: check.weight ?? (check.mode === "browser" ? 5 : 1),
    }))
    .sort((a, b) => b.weight - a.weight || a.idx - b.idx);
  for (const entry of ordered) {
    let best = bins[0];
    for (let i = 1; i < bins.length; i++) {
      if (bins[i].load < best.load) best = bins[i];
    }
    best.items.push(entry.check);
    best.load += entry.weight;
  }
  return bins.map((bin) => bin.items);
}

export function parseShard(value) {
  if (typeof value === "object" && value !== null) {
    const { index, total } = value;
    if (
      !Number.isInteger(index) ||
      !Number.isInteger(total) ||
      total < 1 ||
      total > 16 ||
      index < 1 ||
      index > total
    )
      throw Error(
        "--shard must be <index>/<total> with 1 <= index <= total <= 16",
      );
    return { index, total };
  }
  if (typeof value !== "string" || !/^\d+\/\d+$/.test(value))
    throw Error(
      "--shard must be <index>/<total> with 1 <= index <= total <= 16",
    );
  const [index, total] = value.split("/").map(Number);
  return parseShard({ index, total });
}

export function selectChecks(
  manifest,
  { mode = "local", diagnostic = false, requested = [], shard } = {},
) {
  const selected = requested.map((name) =>
    name.endsWith(".mjs") ? name : `${name}.mjs`,
  );
  if (new Set(selected).size !== selected.length)
    throw Error("Duplicate requested check");
  if (shard !== undefined && selected.length)
    throw Error("Cannot combine --shard with explicit check names");
  const parsedShard = shard === undefined ? undefined : parseShard(shard);
  for (const name of selected) {
    const check = manifest.find((check) => check.name === name);
    if (!check) throw Error(`Unknown check: ${name}`);
    if (check.mode !== mode)
      throw Error(
        `${name} requires ${check.mode === "browser" ? "--browser" : "local mode (omit --browser)"}`,
      );
    if (check.diagnostic !== diagnostic)
      throw Error(
        `${name} ${check.diagnostic ? "requires" : "does not use"} --diagnostic`,
      );
  }
  let files = manifest.filter(
    (check) =>
      check.mode === mode &&
      check.diagnostic === diagnostic &&
      (!selected.length || selected.includes(check.name)),
  );
  if (parsedShard)
    files = packChecks(files, parsedShard.total)[parsedShard.index - 1] ?? [];
  if (!files.length) throw Error("No matching checks");
  return files;
}

function terminate(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

/** One isolated child; timeout/interruption reaps its POSIX process group as well. */
async function execute(
  check,
  { cwd, env, log, signal, timeoutMs, killGraceMs },
) {
  const started = performance.now();
  const handle = await open(log, "w");
  let child, timer, reason;
  let escalate;
  const stop = (why) => {
    reason ??= why;
    terminate(child, "SIGTERM");
    escalate ??= setTimeout(() => terminate(child, "SIGKILL"), killGraceMs);
  };
  const interrupt = () => stop("interrupted");
  try {
    const [command, ...args] = check.command ?? [
      process.execPath,
      `tests/${check.name}`,
    ];
    child = spawn(command, args, {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["ignore", handle.fd, handle.fd],
    });
    const ended = new Promise((resolve) => {
      child.once("error", (error) => resolve({ error: error.message }));
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    signal?.addEventListener("abort", interrupt, { once: true });
    if (signal?.aborted) interrupt();
    timer = setTimeout(() => stop("timeout"), timeoutMs ?? check.timeoutMs);
    const result = await ended;
    // A failed or successful leader must not leave daemon descendants behind.
    terminate(child, "SIGKILL");
    return {
      name: check.name,
      ...result,
      ...(reason ? { reason } : {}),
      passed: !reason && !result.error && result.code === 0,
      ms: Math.round(performance.now() - started),
      log,
    };
  } finally {
    clearTimeout(timer);
    clearTimeout(escalate);
    signal?.removeEventListener("abort", interrupt);
    await handle.close();
  }
}

const workerScript = fileURLToPath(
  new URL("./check-worker.mjs", import.meta.url),
);

/** Persistent worker pool slot for pure local checks; reaps its POSIX process group on timeout/abort. */
function createWorkerSlot({ cwd, env, killGraceMs }) {
  let proc = null;
  let seq = 0;
  const dispose = () => {
    if (!proc) return;
    const target = proc;
    proc = null;
    terminate(target, "SIGKILL");
  };
  const ensure = () => {
    if (proc && proc.exitCode === null && proc.connected) return proc;
    dispose();
    proc = fork(workerScript, [], {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    return proc;
  };
  const run = async (check, { log, signal, timeoutMs }) => {
    const started = performance.now();
    const id = ++seq;
    let worker;
    let timer, escalate, reason;
    const stop = (why) => {
      reason ??= why;
      if (worker) {
        terminate(worker, "SIGTERM");
        escalate ??= setTimeout(
          () => terminate(worker, "SIGKILL"),
          killGraceMs,
        );
      }
    };
    const interrupt = () => stop("interrupted");
    try {
      worker = ensure();
      const finished = new Promise((resolve) => {
        const onMessage = (msg) => {
          if (msg?.type === "done" && msg.id === id) {
            cleanup();
            resolve({ code: msg.code, ms: msg.ms });
          }
        };
        const onError = (error) => {
          cleanup();
          resolve({ error: error.message });
        };
        const onClose = (code, sig) => {
          cleanup();
          if (proc === worker) proc = null;
          resolve({ code: code ?? 1, signal: sig });
        };
        const cleanup = () => {
          worker.off("message", onMessage);
          worker.off("error", onError);
          worker.off("close", onClose);
        };
        worker.on("message", onMessage);
        worker.once("error", onError);
        worker.once("close", onClose);
      });
      signal?.addEventListener("abort", interrupt, { once: true });
      if (signal?.aborted) interrupt();
      else {
        timer = setTimeout(() => stop("timeout"), timeoutMs ?? check.timeoutMs);
        worker.send({
          type: "run",
          id,
          seq: id,
          file: resolve(cwd, `tests/${check.name}`),
          log,
        });
      }
      const result = await finished;
      if (reason || result.error || result.signal) {
        if (proc === worker) proc = null;
        terminate(worker, "SIGKILL");
        // Ensure a log file exists even if the worker was killed mid-check.
        try {
          await readFile(log, "utf8");
        } catch {
          const handle = await open(log, "w");
          await handle.close();
        }
      }
      return {
        name: check.name,
        ...result,
        ...(reason ? { reason } : {}),
        passed: !reason && !result.error && !result.signal && result.code === 0,
        ms: result.ms ?? Math.round(performance.now() - started),
        log,
      };
    } finally {
      clearTimeout(timer);
      clearTimeout(escalate);
      signal?.removeEventListener("abort", interrupt);
    }
  };
  return { run, dispose };
}

/** Bounded local parallelism retains process isolation and non-interleaved, durable failure logs. */
export async function runChecks(
  files,
  {
    cwd = root,
    env = process.env,
    jobs = 1,
    retries = 0,
    keepGoing = false,
    artifactsDir,
    timeoutMs,
    killGraceMs = 1000,
    signal,
    report = console.log,
  } = {},
) {
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 4)
    throw Error("--jobs must be an integer from 1 to 4");
  if (!Number.isInteger(retries) || retries < 0 || retries > 2)
    throw Error("--retries must be an integer from 0 to 2");
  if (
    jobs !== 1 &&
    files.some((check) => check.mode !== "local" || check.diagnostic)
  )
    throw Error("Browser and diagnostic workloads must run serially");
  if (
    timeoutMs !== undefined &&
    (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
  )
    throw Error(
      "MANIFOLD_CHECK_TIMEOUT_MS must be an integer from 1 to 2147483647",
    );
  if (!Number.isInteger(killGraceMs) || killGraceMs < 1 || killGraceMs > 1000)
    throw Error("killGraceMs must be an integer from 1 to 1000");
  const githubActions = env.GITHUB_ACTIONS === "true";
  const logDir = await mkdtemp(join(tmpdir(), "manifold-checks-"));
  if (artifactsDir) await mkdir(artifactsDir, { recursive: true });
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const results = [],
    workerErrors = [];
  const queue =
    jobs > 1 && files.some((check) => typeof check.weight === "number")
      ? [...files].sort((a, b) => (b.weight ?? 1) - (a.weight ?? 1))
      : files;
  const compileCacheDir =
    env.NODE_COMPILE_CACHE ?? join(tmpdir(), "manifold-node-compile-cache");
  let index = 0,
    failed = false;
  try {
    await Promise.all(
      Array.from({ length: Math.min(jobs, queue.length) }, async () => {
        const slot = createWorkerSlot({
          cwd,
          env: { ...env, NODE_COMPILE_CACHE: compileCacheDir },
          killGraceMs,
        });
        try {
          while (!controller.signal.aborted && index < queue.length) {
            const check = queue[index++];
            const useWorker =
              check.mode === "local" && !check.command && !check.isolated;
            let result;
            let attempt = 0;
            const maxAttempts = retries + 1;
            while (attempt < maxAttempts) {
              attempt++;
              const logName =
                attempt === 1
                  ? `${check.name}.log`
                  : `${check.name}.attempt-${attempt}.log`;
              const logPath = join(logDir, logName);
              result = useWorker
                ? await slot.run(check, {
                    log: logPath,
                    signal: controller.signal,
                    timeoutMs,
                  })
                : await execute(check, {
                    cwd,
                    env: {
                      ...env,
                      NODE_COMPILE_CACHE: compileCacheDir,
                      MANIFOLD_CHECK_NAME: check.name,
                      ...(artifactsDir
                        ? { MANIFOLD_FAILURE_ARTIFACTS_DIR: artifactsDir }
                        : {}),
                    },
                    log: logPath,
                    signal: controller.signal,
                    timeoutMs,
                    killGraceMs,
                  });
              result.attempts = attempt;
              if (
                result.passed ||
                result.error ||
                controller.signal.aborted ||
                attempt >= maxAttempts
              )
                break;
              report(
                `\n${result.name} (${result.ms} ms, attempt ${attempt}/${maxAttempts} failed; retrying)\n${await readFile(result.log, "utf8")}`,
              );
            }
            if (result.passed && attempt > 1) result.flaky = true;
            results.push(result);
            if (!result.passed) {
              failed = true;
              if (artifactsDir) {
                try {
                  await copyFile(
                    result.log,
                    join(artifactsDir, `${result.name}.log`),
                  );
                } catch {
                  /* Best-effort failure artifact copy. */
                }
              }
              if (!keepGoing) controller.abort();
            }
            const suffix = result.flaky
              ? ` [FLAKY: passed on attempt ${attempt}/${maxAttempts}]`
              : "";
            const logText = await readFile(result.log, "utf8");
            const annotation =
              githubActions && result.flaky
                ? `\n::warning file=apps/canvas/tests/${result.name},title=Flaky check::${result.name} failed on attempt 1 and passed on retry ${attempt}/${maxAttempts}`
                : githubActions &&
                    !result.passed &&
                    result.reason !== "interrupted"
                  ? `\n::error file=apps/canvas/tests/${result.name},title=Check failed::${result.name}: ${result.reason ?? result.error ?? result.signal ?? `exit ${result.code}`}`
                  : "";
            report(
              `\n${result.name} (${result.ms} ms)${suffix}\n${logText}${annotation}`,
            );
          }
        } catch (error) {
          workerErrors.push(error.message);
          failed = true;
          controller.abort();
        } finally {
          slot.dispose();
        }
      }),
    );
    if (failed || controller.signal.aborted) {
      const failedResults = results.filter((result) => !result.passed);
      const passedCount = results.length - failedResults.length;
      if (keepGoing && failedResults.length) {
        report(
          `\nSummary: ${passedCount}/${results.length} passed, ${failedResults.length} failed:\n` +
            failedResults
              .map(
                (r) =>
                  `  - ${r.name} (${r.reason ?? r.error ?? r.signal ?? `exit ${r.code}`}, ${r.ms} ms)`,
              )
              .join("\n"),
        );
      }
      const failures = failedResults
        .map(
          (result) =>
            `${result.name}: ${result.reason ?? result.error ?? result.signal ?? `exit ${result.code}`}`,
        )
        .join(", ");
      const error = Error(
        `Checks failed or interrupted (${[failures, ...workerErrors].filter(Boolean).join("; ") || "cancelled before launch"}); logs retained at ${logDir}`,
      );
      error.results = results;
      error.logDir = logDir;
      throw error;
    }
    await rm(logDir, { recursive: true, force: true });
    return results;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}

async function occupied(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(500, () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", (error) => {
      socket.destroy();
      resolve(error.code !== "ECONNREFUSED");
    });
  });
}

async function writeStepSummary({ label, results }) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath || !results?.length) return;
  const passed = results.filter((r) => r.passed).length;
  const flaky = results.filter((r) => r.flaky);
  const failed = results.filter((r) => !r.passed && r.reason !== "interrupted");
  const lines = [
    `### ${label}`,
    `- Passed: **${passed}/${results.length}**${flaky.length ? ` (${flaky.length} flaky retry)` : ""}${failed.length ? ` · Failed: **${failed.length}**` : ""}`,
  ];
  if (failed.length) {
    lines.push(
      "",
      "| Failed check | Reason | Duration |",
      "| --- | --- | ---: |",
    );
    for (const r of failed)
      lines.push(
        `| \`${r.name}\` | ${r.reason ?? r.error ?? r.signal ?? `exit ${r.code}`} | ${r.ms} ms |`,
      );
  }
  if (flaky.length) {
    lines.push(
      "",
      "| Flaky check (passed on retry) | Attempts | Duration |",
      "| --- | ---: | ---: |",
    );
    for (const r of flaky)
      lines.push(`| \`${r.name}\` | ${r.attempts} | ${r.ms} ms |`);
  }
  const slowest = results.toSorted((a, b) => b.ms - a.ms).slice(0, 5);
  lines.push(
    "",
    "<details><summary>Slowest checks</summary>",
    "",
    "| Check | Duration |",
    "| --- | ---: |",
  );
  for (const r of slowest) lines.push(`| \`${r.name}\` | ${r.ms} ms |`);
  lines.push("", "</details>", "");
  try {
    await appendFile(summaryPath, lines.join("\n") + "\n");
  } catch {
    /* Best-effort CI summary never masks test results. */
  }
}

async function main() {
  const requested = [];
  let mode = "local",
    diagnostic = false,
    jobs = 1,
    retries = 0,
    keepGoing = false,
    artifactsDir = process.env.MANIFOLD_FAILURE_ARTIFACTS_DIR,
    shard,
    list = false;
  const seen = new Set();
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith("--")) {
      requested.push(arg);
      continue;
    }
    if (seen.has(arg)) throw Error(`Duplicate option: ${arg}`);
    seen.add(arg);
    if (arg === "--browser") mode = "browser";
    else if (arg === "--diagnostic") diagnostic = true;
    else if (arg === "--list") list = true;
    else if (arg === "--keep-going") keepGoing = true;
    else if (arg === "--artifacts-dir") artifactsDir = args[++i];
    else if (arg === "--jobs") jobs = Number(args[++i]);
    else if (arg === "--retries") retries = Number(args[++i]);
    else if (arg === "--shard") shard = args[++i];
    else throw Error(`Unknown option: ${arg}`);
  }
  const files = selectChecks(checks, { mode, diagnostic, requested, shard });
  if (
    !Number.isInteger(jobs) ||
    jobs < 1 ||
    jobs > 4 ||
    (mode === "browser" && jobs !== 1)
  )
    throw Error("Use --jobs 1..4 locally; browser workloads must run serially");
  if (!Number.isInteger(retries) || retries < 0 || retries > 2)
    throw Error("--retries must be an integer from 0 to 2");
  if (list) {
    console.log(JSON.stringify(files, null, 2));
    return;
  }
  const timeoutMs =
    process.env.MANIFOLD_CHECK_TIMEOUT_MS === undefined
      ? undefined
      : Number(process.env.MANIFOLD_CHECK_TIMEOUT_MS);
  if (
    timeoutMs !== undefined &&
    (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
  )
    throw Error(
      "MANIFOLD_CHECK_TIMEOUT_MS must be an integer from 1 to 2147483647",
    );
  let server, serverEnded, browserServer, runResults;
  const controller = new AbortController();
  let interrupted;
  const onSignal = (signal) => {
    interrupted = signal;
    controller.abort();
  };
  const onInt = () => onSignal("SIGINT"),
    onTerm = () => onSignal("SIGTERM");
  process.on("SIGINT", onInt);
  process.on("SIGTERM", onTerm);
  try {
    let baseURL = process.env.MANIFOLD_BASE_URL;
    let browserWsEndpoint = process.env.MANIFOLD_BROWSER_WS_ENDPOINT;
    if (mode === "browser")
      await mkdir(
        new URL("../../../evidence/current/canvas/", import.meta.url),
        { recursive: true },
      );
    if (mode === "browser" && !diagnostic && !browserWsEndpoint) {
      const [{ chromium }, { browserOptions }] = await Promise.all([
        import("@playwright/test"),
        import("../../../scripts/browser.mjs"),
      ]);
      browserServer = await chromium.launchServer({
        ...browserOptions(),
        headless: true,
      });
      browserWsEndpoint = browserServer.wsEndpoint();
    }
    if (mode === "browser" && !baseURL) {
      if (await occupied(58312))
        throw Error(
          "Port 58312 is already owned; use an explicit MANIFOLD_BASE_URL for a server you own",
        );
      baseURL = "http://127.0.0.1:58312";
      server = spawn(
        process.env.PYTHON || "python3",
        ["server.py", "--port", "58312"],
        {
          cwd: root,
          detached: process.platform !== "win32",
          stdio: ["ignore", "inherit", "inherit"],
        },
      );
      let startupError;
      serverEnded = new Promise((resolve) => {
        server.once("error", (error) => {
          startupError = error;
          resolve();
        });
        server.once("close", resolve);
      });
      let ready = false;
      const startupDeadline = performance.now() + 15000;
      while (
        performance.now() < startupDeadline &&
        !controller.signal.aborted
      ) {
        if (startupError) throw startupError;
        if (server.exitCode !== null)
          throw Error("Canvas server exited before becoming ready");
        try {
          ready = (
            await fetch(`${baseURL}/api/health`, {
              signal: AbortSignal.timeout(500),
            })
          ).ok;
        } catch {
          /* Starting. */
        }
        if (ready) break;
        await delay(100);
      }
      if (!ready)
        throw Error("Canvas server did not become ready or was interrupted");
    }
    try {
      runResults = await runChecks(files, {
        jobs,
        retries,
        keepGoing,
        artifactsDir,
        signal: controller.signal,
        timeoutMs,
        env: {
          ...process.env,
          ...(baseURL ? { MANIFOLD_BASE_URL: baseURL } : {}),
          ...(browserWsEndpoint
            ? { MANIFOLD_BROWSER_WS_ENDPOINT: browserWsEndpoint }
            : {}),
        },
      });
    } catch (error) {
      runResults = error.results;
      throw error;
    }
    const flakyCount = runResults.filter((r) => r.flaky).length;
    console.log(
      `\n${runResults.length} ${diagnostic ? "diagnostic" : mode} checks passed${shard ? ` (shard ${shard})` : ""}${flakyCount ? ` (${flakyCount} passed on retry)` : ""}.`,
    );
  } finally {
    await writeStepSummary({
      label: `Canvas ${diagnostic ? "diagnostic" : mode} checks${shard ? ` (shard ${shard})` : ""}`,
      results: runResults,
    });
    if (browserServer) await browserServer.close();
    if (server) {
      terminate(server, "SIGTERM");
      const timer = setTimeout(() => terminate(server, "SIGKILL"), 1000);
      await serverEnded;
      terminate(server, "SIGKILL");
      clearTimeout(timer);
    }
    process.removeListener("SIGINT", onInt);
    process.removeListener("SIGTERM", onTerm);
    if (interrupted) process.exitCode = interrupted === "SIGINT" ? 130 : 143;
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode ||= 1;
  });
}
