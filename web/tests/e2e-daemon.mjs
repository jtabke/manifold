import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webDir, "..");
const manifoldBin = path.resolve(repoRoot, "target/debug/manifold");
assert.ok(fs.existsSync(manifoldBin), `Build manifold CLI first: ${manifoldBin}`);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "manifold-v2-e2e-"));
const wsFile = path.join(tmpDir, "workspace.manifold");

// 1. Initialize a clean `.manifold` workspace via the native Rust CLI
execFileSync(manifoldBin, ["init", wsFile, "--id", "live-sync-test"], { stdio: "pipe" });

const daemonPort = 7800 + Math.floor(Math.random() * 400);
const vitePort = 4700 + Math.floor(Math.random() * 400);
const daemonToken = "e2e-test-session-token-256bit";
const daemonUrl = `http://127.0.0.1:${daemonPort}`;
const pageUrl = `http://127.0.0.1:${vitePort}/?daemon=${encodeURIComponent(daemonUrl)}&token=${encodeURIComponent(daemonToken)}`;

const daemon = spawn(
  manifoldBin,
  ["serve", wsFile, "--port", String(daemonPort), "--token", daemonToken],
  { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
);

const viteBin = path.resolve(webDir, "node_modules/.bin/vite");
const vite = spawn(viteBin, ["--port", String(vitePort), "--host", "127.0.0.1"], {
  cwd: webDir,
  stdio: ["ignore", "pipe", "pipe"],
});

async function waitForHttp(url, headers = {}, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

let browser;
try {
  await Promise.all([
    waitForHttp(`${daemonUrl}/api/state`, { Authorization: `Bearer ${daemonToken}` }),
    waitForHttp(`http://127.0.0.1:${vitePort}/`),
  ]);

  // Security check: unauthenticated requests MUST be rejected with 401
  const unauthRes = await fetch(`${daemonUrl}/api/state`);
  assert.equal(unauthRes.status, 401, "Expected 401 Unauthorized without Bearer token");

  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
    (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto(pageUrl, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean(window.__MANIFOLD__));

  // 2. Verify Chromium synced the empty workspace from `manifoldd`
  await page.waitForFunction(
    () => window.__MANIFOLD__.engine.document().id === "live-sync-test",
    { timeout: 10000 },
  );
  assert.equal(
    await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length),
    0,
  );

  // 3. External agent submits a live Proposal via `manifold mcp --daemon ... --token ...`!
  const mcpReq = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: "prepare_edit",
      arguments: {
        batch: {
          expectedRevision: 0,
          summary: "Add Kilopower Reactor card",
          commands: [
            {
              op: "addCard",
              card: {
                id: "",
                name: "Kilopower Reactor",
                revision: 0,
                bounds: { x: 160, y: 140, width: 280, height: 140 },
                planes: [
                  { visible: true, opacity: 1 },
                  { visible: true, opacity: 1 },
                  { visible: true, opacity: 1 },
                ],
                tags: ["power"],
                muted: false,
                count: 1,
                model: {
                  tabs: [
                    {
                      id: "default",
                      name: "Default",
                      fidelity: { kind: "equations" },
                      lines: ["P_elec = 12 kW", "P_elec >= 10 kW"],
                    },
                  ],
                  activeTab: "default",
                  symbols: {},
                  iterative: false,
                },
                markup: [],
                metadata: {},
              },
            },
          ],
        },
      },
    },
  });
  const mcpStdout = execFileSync(
    manifoldBin,
    ["mcp", wsFile, "--daemon", daemonUrl, "--token", daemonToken],
    { input: `${mcpReq}\n`, encoding: "utf8" },
  );
  const mcpResp = JSON.parse(mcpStdout.trim());
  assert.equal(mcpResp.result.isError, false, `MCP prepare_edit failed: ${mcpStdout}`);
  const staged = JSON.parse(mcpResp.result.content[0].text);
  assert.equal(staged.stagedInDaemon, true, "Expected MCP prepare_edit to stage proposal in manifoldd");

  // 4. Chromium receives live WebSocket proposal and displays rich diff in `#proposal-bar`
  await page.waitForFunction(
    () => !document.getElementById("proposal-bar")?.classList.contains("hidden"),
    { timeout: 10000 },
  );
  const summaryText = await page.textContent("#proposal-summary");
  assert.ok(summaryText.includes("Add Kilopower Reactor card"), summaryText);
  assert.ok(summaryText.includes("+1 card"), `Expected rich diff '+1 card' in: ${summaryText}`);
  const hunksText = await page.textContent("#proposal-hunks");
  assert.ok(hunksText.includes("Open Full Diff in Audit Ledger"), `Expected Audit Ledger CTA in proposal hunks, got: ${hunksText}`);

  // Human-owned trust boundary: 0 cards before clicking Apply
  assert.equal(
    await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length),
    0,
  );

  // 5. Human clicks Apply -> browser syncs live & disk workspace updates
  await page.click("#btn-apply-proposal");
  await page.waitForFunction(
    () => Object.keys(window.__MANIFOLD__.engine.document().cards).length === 1,
    { timeout: 10000 },
  );
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "1/1 gates",
    { timeout: 10000 },
  );

  // 6. Bidirectional sync: Human spawns a card in browser (`Shift+A`) -> persists to manifoldd + disk!
  await page.keyboard.press("Shift+A");
  await page.fill("#spawn-input", "Battery 400 kWh");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => Object.keys(window.__MANIFOLD__.engine.document().cards).length === 2,
    { timeout: 10000 },
  );
  // Wait briefly for POST /api/dispatch to persist to disk
  await new Promise((r) => setTimeout(r, 300));
  const inspectOut = JSON.parse(
    execFileSync(manifoldBin, ["inspect", wsFile], { encoding: "utf8" }),
  );
  assert.equal(
    Object.keys(inspectOut.document.cards).length,
    2,
    "Expected human browser edit to sync bidirectionally to manifoldd and persist on disk",
  );

  // 7. Submit a second proposal and verify human Dismiss leaves workspace untouched
  const dismissRes = await fetch(`${daemonUrl}/api/proposals`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${daemonToken}`,
    },
    body: JSON.stringify({
      expectedRevision: inspectOut.document.revision,
      summary: "Rejected speculative card",
      commands: [
        {
          op: "addCard",
          card: {
            id: "",
            name: "Speculative",
            revision: 0,
            bounds: { x: 480, y: 140, width: 240, height: 120 },
            planes: [
              { visible: true, opacity: 1 },
              { visible: true, opacity: 1 },
              { visible: true, opacity: 1 },
            ],
            tags: [],
            muted: false,
            count: 1,
            markup: [],
            metadata: {},
          },
        },
      ],
    }),
  });
  assert.equal(dismissRes.status, 200);
  await page.waitForFunction(
    () => !document.getElementById("proposal-bar")?.classList.contains("hidden"),
    { timeout: 10000 },
  );
  await page.click("#btn-dismiss-proposal");
  await page.waitForFunction(
    () => document.getElementById("proposal-bar")?.classList.contains("hidden"),
    { timeout: 10000 },
  );
  assert.equal(
    await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length),
    2,
  );
  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join("; ")}`);

  console.log(
    "web/tests/e2e-daemon.mjs: ok (Bearer auth + live MCP->manifoldd->Chromium Proposal Diff + bidirectional browser->disk sync verified)",
  );
} finally {
  if (browser) await browser.close();
  daemon.kill("SIGTERM");
  vite.kill("SIGTERM");
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
