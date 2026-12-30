import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "..");
const port = 4300 + Math.floor(Math.random() * 400);
const url = `http://127.0.0.1:${port}/`;

const viteBin = path.resolve(webDir, "node_modules/.bin/vite");
const server = spawn(viteBin, ["--port", String(port), "--host", "127.0.0.1"], {
  cwd: webDir,
  stdio: ["ignore", "pipe", "pipe"],
});

async function waitForServer(timeoutMs = 15000) {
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
  throw new Error(`Vite dev server did not start on ${url}`);
}

let browser;
try {
  await waitForServer();
  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
    (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean(window.__MANIFOLD__));

  // 1. Nominal Lunar Day: 2/2 gates passing
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "2/2 gates",
  );

  // 2. Switch to 336h Night + Reactor-Out -> 1/2 gates (FAIL on Power Bus)
  await page.click('button[data-case-id="night-n1"]');
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "1/2 gates",
  );

  // 3. Switch to Uprated 12kWe (Night N-1) -> 2/2 gates (PASS!)
  await page.click('button[data-case-id="uprated-night"]');
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "2/2 gates",
  );

  // 4. Open Compare drawer and verify Total mass rollup row
  await page.click("#btn-compare");
  const compareText = await page.textContent("#compare-table-wrap");
  assert.ok(compareText.includes("Total mass"), "Expected Total mass rollup in Compare Matrix");
  assert.ok(compareText.includes("6.794 Mg"), compareText);
  assert.ok(compareText.includes("7.275 Mg"), compareText);
  await page.click("#btn-close-compare");

  // 5. Lens shortcut (Z) cycles Schematic -> Margin
  await page.keyboard.press("z");
  assert.equal(await page.textContent("#btn-lens"), "Lens: Margin");

  // 6. Shift+A quick-spawn creates a new card, and Undo removes it cleanly
  const countBefore = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  await page.keyboard.press("Shift+A");
  await page.fill("#spawn-input", "Battery 500 kWh");
  await page.keyboard.press("Enter");
  const countAfter = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  assert.equal(countAfter, countBefore + 1);

  await page.click("#btn-undo");
  const countUndo = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  assert.equal(countUndo, countBefore);

  // 7. Archive roundtrip inside browser WASM
  const roundtripOk = await page.evaluate(() => {
    const { engine } = window.__MANIFOLD__;
    const bytes = engine.saveArchive();
    const revBefore = engine.revision();
    engine.loadArchive(bytes);
    return engine.revision() === revBefore && Object.keys(engine.document().cards).length === 4;
  });
  assert.equal(roundtripOk, true);
  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join("; ")}`);

  console.log("web/tests/e2e.mjs: ok (Chromium + WASM Lunar Base verified)");
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
