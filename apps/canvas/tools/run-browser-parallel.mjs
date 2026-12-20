/** Run browser checks in parallel across isolated ephemeral-port servers.
 * Supports:
 *   --smoke                Run the high-signal UI/CSS/interaction canary suite (~20s).
 *   --shards <n>           Run all browser checks across N parallel local workers (default 4).
 *   --shard <i/n>          Run one CI shard (LPT-balanced) across --workers parallel workers.
 *   --workers <w>          Number of parallel ephemeral-port browser workers (1..8).
 *   --retries <r>          Retry count per check (0..2, default 1).
 *   --artifacts-dir <dir>  Capture screenshots, DOM state, and logs for failed checks.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { checks, packChecks, selectChecks } from "./run-checks.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const python = process.env.PYTHON || "python3";

export const UI_SMOKE_CHECKS = [
  "check-blank-canvas-browser",
  "check-canvas-chrome-browser",
  "check-drawing-browser",
  "check-scientific-math-browser",
  "check-equation-editing",
  "check-worksheet-trace-browser",
  "check-canvas-interaction-browser",
  "check-assistant-review-browser",
  "check-agent-handoff-browser",
  "check-dataset-browser",
];

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function startServer(port) {
  const proc = spawn(python, ["server.py", "--port", String(port)], {
    cwd: root,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const deadline = performance.now() + 15000;
  while (performance.now() < deadline) {
    if (proc.exitCode !== null)
      throw Error(`Canvas server on :${port} exited early:\n${stderr}`);
    try {
      const res = await fetch(`${baseURL}/api/health`, {
        signal: AbortSignal.timeout(500),
      });
      if (res.ok) return { proc, baseURL };
    } catch {
      /* Starting. */
    }
    await delay(100);
  }
  proc.kill("SIGTERM");
  throw Error(`Canvas server on :${port} did not become ready:\n${stderr}`);
}

function runWorker(label, args, env) {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(
      process.execPath,
      ["tools/run-checks.mjs", "--browser", "--keep-going", ...args],
      {
        cwd: root,
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("close", (code, signal) => {
      resolve({
        label,
        ok: code === 0 && !signal,
        code,
        signal,
        ms: Math.round(performance.now() - started),
        stdout,
        stderr,
      });
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  let smoke = false;
  let shards = 4;
  let shard;
  let workers;
  let retries = 1;
  let artifactsDir = process.env.MANIFOLD_FAILURE_ARTIFACTS_DIR;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--smoke") smoke = true;
    else if (args[i] === "--shards") shards = Number(args[++i]);
    else if (args[i] === "--shard") shard = args[++i];
    else if (args[i] === "--workers") workers = Number(args[++i]);
    else if (args[i] === "--retries") retries = Number(args[++i]);
    else if (args[i] === "--artifacts-dir") artifactsDir = args[++i];
    else throw Error(`Unknown option: ${args[i]}`);
  }
  if (smoke && shard) throw Error("Cannot combine --smoke with --shard");
  if (!Number.isInteger(shards) || shards < 1 || shards > 8)
    throw Error("--shards must be an integer from 1 to 8");
  const workerCount = workers ?? (shard ? 2 : shards);
  if (!Number.isInteger(workerCount) || workerCount < 1 || workerCount > 8)
    throw Error("--workers must be an integer from 1 to 8");
  if (!Number.isInteger(retries) || retries < 0 || retries > 2)
    throw Error("--retries must be an integer from 0 to 2");

  const commonArgs = [
    "--retries",
    String(retries),
    ...(artifactsDir ? ["--artifacts-dir", artifactsDir] : []),
  ];

  let groups;
  let headline;
  if (smoke) {
    const smokeChecks = selectChecks(checks, {
      mode: "browser",
      requested: UI_SMOKE_CHECKS,
    });
    const bins = packChecks(
      smokeChecks,
      Math.min(workerCount, smokeChecks.length),
    ).filter((bin) => bin.length);
    groups = bins.map((bin, i) => ({
      label: `smoke-${i + 1}`,
      args: [...commonArgs, ...bin.map((c) => c.name)],
    }));
    headline = `Running ${smokeChecks.length} UI smoke browser checks across ${groups.length} parallel workers...`;
  } else if (shard) {
    const shardChecks = selectChecks(checks, { mode: "browser", shard });
    const bins = packChecks(
      shardChecks,
      Math.min(workerCount, shardChecks.length),
    ).filter((bin) => bin.length);
    groups = bins.map((bin, i) => ({
      label: `shard ${shard} worker ${i + 1}/${bins.length} (${bin.length} checks)`,
      args: [...commonArgs, ...bin.map((c) => c.name)],
    }));
    headline = `Running ${shardChecks.length} browser checks for shard ${shard} across ${groups.length} parallel workers...`;
  } else {
    const allChecks = selectChecks(checks, { mode: "browser" });
    const bins = packChecks(
      allChecks,
      Math.min(workerCount, allChecks.length),
    ).filter((bin) => bin.length);
    groups = bins.map((bin, i) => ({
      label: `worker ${i + 1}/${bins.length} (${bin.length} checks)`,
      args: [...commonArgs, ...bin.map((c) => c.name)],
    }));
    headline = `Running ${allChecks.length} browser checks across ${groups.length} parallel workers...`;
  }

  const servers = [];
  const cleanup = () => {
    for (const s of servers) {
      try {
        s.proc.kill("SIGTERM");
      } catch {
        /* Already exited. */
      }
    }
  };
  process.on("SIGINT", () => {
    cleanup();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });

  const started = performance.now();
  try {
    const ports = await Promise.all(groups.map(() => freePort()));
    const launched = await Promise.all(ports.map((port) => startServer(port)));
    servers.push(...launched);

    console.log(headline);

    const results = await Promise.all(
      groups.map((group, idx) =>
        runWorker(group.label, group.args, {
          MANIFOLD_BASE_URL: launched[idx].baseURL,
        }),
      ),
    );

    let failed = 0;
    for (const r of results) {
      const status = r.ok ? "PASS" : "FAIL";
      console.log(`\n[${status}] ${r.label} (${(r.ms / 1000).toFixed(1)}s)`);
      if (!r.ok) {
        failed++;
        if (r.stdout.trim()) console.log(r.stdout.trim());
        if (r.stderr.trim()) console.error(r.stderr.trim());
      } else {
        for (const line of r.stdout.split("\n")) {
          if (line.startsWith("::warning") || line.startsWith("::error"))
            console.log(line);
        }
        const lastLine = r.stdout.trim().split("\n").filter(Boolean).at(-1);
        if (lastLine) console.log(`  ${lastLine}`);
      }
    }

    const totalSec = ((performance.now() - started) / 1000).toFixed(1);
    if (failed) {
      console.error(
        `\n${failed}/${results.length} browser worker(s) failed in ${totalSec}s.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `\nAll ${results.length} browser worker(s) passed in ${totalSec}s.`,
      );
    }
  } finally {
    cleanup();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
