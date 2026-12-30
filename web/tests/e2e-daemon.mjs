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
const daemonUrl = `http://127.0.0.1:${daemonPort}`;
const pageUrl = `http://127.0.0.1:${vitePort}/?daemon=${encodeURIComponent(daemonUrl)}`;

const daemon = spawn(manifoldBin, ["serve", wsFile, "--port", String(daemonPort)], {
  cwd: repoRoot,
  stdio: ["ignore", "pipe", "pipe"],
});

const viteBin = path.resolve(webDir, "node_modules/.bin/vite");
const vite = spawn(viteBin, ["--port", String(vitePort), "--host", "127.0.0.1"], {
  cwd: webDir,
  stdio: ["ignore", "pipe", "pipe"],
});

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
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
    waitForHttp(`${daemonUrl}/api/state`),
    waitForHttp(`http://127.0.0.1:${vitePort}/`),
  ]);

  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
    (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto(pageUrl, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean(window.__MANIFOLD__));

  // 2. Verify Chromium synced the empty workspace from `manifoldd` (doc.id === "live-sync-test")
  await page.waitForFunction(
    () => window.__MANIFOLD__.engine.document().id === "live-sync-test",
    { timeout: 10000 },
  );
  const initialCards = await page.evaluate(
    () => Object.keys(window.__MANIFOLD__.engine.document().cards).length,
  );
  assert.equal(initialCards, 0, "Expected fresh daemon workspace to start with 0 cards");

  // 3. External agent submits a Proposal over HTTP to `manifoldd`
  const proposalRes = await fetch(`${daemonUrl}/api/proposals`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
              { id: "base", kind: "base", visible: true, locked: false, opacity: 1 },
              { id: "ink", kind: "ink", visible: true, locked: false, opacity: 1 },
              { id: "live", kind: "live", visible: true, locked: false, opacity: 1 },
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
    }),
  });
  assert.equal(proposalRes.status, 200);
  const proposal = await proposalRes.json();
  assert.equal(proposal.canApply, true);

  // 4. Chromium receives live WebSocket proposal and displays `#proposal-bar`
  await page.waitForFunction(
    () => !document.getElementById("proposal-bar")?.classList.contains("hidden"),
    { timeout: 10000 },
  );
  const summaryText = await page.textContent("#proposal-summary");
  assert.ok(summaryText.includes("Add Kilopower Reactor card"), summaryText);

  // Human-owned trust boundary: card is NOT applied before clicking Apply
  const beforeApplyCount = await page.evaluate(
    () => Object.keys(window.__MANIFOLD__.engine.document().cards).length,
  );
  assert.equal(beforeApplyCount, 0, "Proposal must not mutate workspace before human Apply");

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

  // Verify persistence on disk via `manifold inspect`
  const inspectOut = JSON.parse(
    execFileSync(manifoldBin, ["inspect", wsFile], { encoding: "utf8" }),
  );
  const persistedCards = Object.values(inspectOut.document.cards);
  assert.equal(persistedCards.length, 1);
  assert.equal(persistedCards[0].name, "Kilopower Reactor");

  // 6. Submit a second proposal and verify human Dismiss leaves workspace untouched
  const dismissRes = await fetch(`${daemonUrl}/api/proposals`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
              { id: "base", kind: "base", visible: true, locked: false, opacity: 1 },
              { id: "ink", kind: "ink", visible: true, locked: false, opacity: 1 },
              { id: "live", kind: "live", visible: true, locked: false, opacity: 1 },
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
  const afterDismissCount = await page.evaluate(
    () => Object.keys(window.__MANIFOLD__.engine.document().cards).length,
  );
  assert.equal(afterDismissCount, 1, "Dismissed proposal must not modify workspace");
  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join("; ")}`);

  console.log("web/tests/e2e-daemon.mjs: ok (manifoldd + WebSocket Proposal Diff + Chromium Apply/Dismiss verified)");
} finally {
  if (browser) await browser.close();
  daemon.kill("SIGTERM");
  vite.kill("SIGTERM");
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
