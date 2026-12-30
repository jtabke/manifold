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

  // 5. Lens shortcut (Z) cycles Schematic -> Margin -> Provenance -> Time -> Schematic
  await page.keyboard.press("z");
  assert.equal(await page.textContent("#btn-lens"), "Lens: Margin");
  await page.keyboard.press("z");
  assert.equal(await page.textContent("#btn-lens"), "Lens: Provenance");
  await page.keyboard.press("z");
  assert.equal(await page.textContent("#btn-lens"), "Lens: Time");
  await page.keyboard.press("z");
  assert.equal(await page.textContent("#btn-lens"), "Lens: Schematic");

  // 6. Space Blink-Compare toggles indicator without mutating revision
  const revBeforeBlink = await page.evaluate(() => window.__MANIFOLD__.engine.revision());
  await page.keyboard.down("Space");
  const blinkVisible = await page.evaluate(
    () => !document.getElementById("blink-indicator")?.classList.contains("hidden"),
  );
  assert.equal(blinkVisible, true, "Expected blink indicator visible on Space hold");
  await page.keyboard.up("Space");
  const revAfterBlink = await page.evaluate(() => window.__MANIFOLD__.engine.revision());
  assert.equal(revAfterBlink, revBeforeBlink, "Blink-Compare must not mutate revision");

  // 7. Shift+A quick-spawn creates a new card, G+X grabs strictly along X, Delete removes it, Undo restores it
  const idsBefore = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards));
  await page.keyboard.press("Shift+A");
  await page.fill("#spawn-input", "Battery 500 kWh");
  await page.keyboard.press("Enter");
  const idsAfter = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards));
  assert.equal(idsAfter.length, idsBefore.length + 1);
  const spawnedId = idsAfter.find((id) => !idsBefore.includes(id));
  assert.ok(spawnedId, "Expected a newly spawned card ID");

  const spawnedPosBefore = await page.evaluate((id) => {
    const doc = window.__MANIFOLD__.engine.document();
    return { x: doc.cards[id].bounds.x, y: doc.cards[id].bounds.y };
  }, spawnedId);
  await page.mouse.move(400, 400);
  await page.keyboard.press("g");
  await page.keyboard.press("x");
  await page.mouse.move(520, 520);
  await page.keyboard.press("Enter");
  const spawnedPosAfter = await page.evaluate((id) => {
    const doc = window.__MANIFOLD__.engine.document();
    return { x: doc.cards[id].bounds.x, y: doc.cards[id].bounds.y };
  }, spawnedId);
  assert.ok(spawnedPosAfter.x > spawnedPosBefore.x + 10, "G+X grab should move card in X");
  assert.equal(spawnedPosAfter.y, spawnedPosBefore.y, "G+X axis lock should preserve Y");

  // Delete selected card via Delete key, then Undo back
  await page.keyboard.press("Delete");
  const countAfterDelete = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  assert.equal(countAfterDelete, idsBefore.length);
  await page.click("#btn-undo");
  assert.equal(
    await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length),
    idsBefore.length + 1,
  );
  // Undo grab + spawn
  await page.click("#btn-undo");
  await page.click("#btn-undo");
  const countUndo = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  assert.equal(countUndo, idsBefore.length);

  // 8. 3-plane toggle pills (Base=0 | Ink=1 | Live=2)
  await page.click('button[data-plane="1"]');
  const inkActiveAfterToggle = await page.evaluate(
    () => document.querySelector('button[data-plane="1"]')?.classList.contains("active"),
  );
  assert.equal(inkActiveAfterToggle, false, "Ink plane pill should toggle inactive");
  await page.click('button[data-plane="1"]');
  const inkActiveRestored = await page.evaluate(
    () => document.querySelector('button[data-plane="1"]')?.classList.contains("active"),
  );
  assert.equal(inkActiveRestored, true, "Ink plane pill should toggle back active");

  // 9. New blank canvas (via File menu) -> empty state visible -> + Case -> Lunar demo reload
  await page.click("#btn-menu");
  await page.click("#btn-new");
  const blankCount = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  assert.equal(blankCount, 0, "New should open a blank canvas");
  const emptyVisible = await page.evaluate(
    () => !document.getElementById("empty-state")?.classList.contains("hidden"),
  );
  assert.equal(emptyVisible, true, "Blank canvas should show empty-state prompt");
  const casesBefore = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cases).length);
  await page.click("#btn-add-case");
  const casesAfter = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cases).length);
  assert.equal(casesAfter, casesBefore + 1, "+ Case should create a new Case");
  await page.click("#empty-load-demo");
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "2/2 gates",
  );

  // 10. Right-click empty canvas opens contextual menu -> "+ New Card here" -> Undo
  const beforeCtxCount = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  await page.mouse.click(640, 680, { button: "right" });
  await page.waitForFunction(
    () => !document.getElementById("context-menu")?.classList.contains("hidden"),
  );
  await page.click('#context-menu button:has-text("+ New Card here")');
  const afterCtxCount = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  assert.equal(afterCtxCount, beforeCtxCount + 1, "Context menu '+ New Card here' should add a Card");
  await page.click("#btn-undo");
  assert.equal(
    await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length),
    beforeCtxCount,
  );

  // 11. Archive roundtrip inside browser WASM
  const roundtripOk = await page.evaluate(() => {
    const { engine } = window.__MANIFOLD__;
    const bytes = engine.saveArchive();
    const revBefore = engine.revision();
    engine.loadArchive(bytes);
    return engine.revision() === revBefore && Object.keys(engine.document().cards).length === 4;
  });
  assert.equal(roundtripOk, true);
  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join("; ")}`);

  console.log("web/tests/e2e.mjs: ok (Chromium + WASM Lunar Base + Phase 2.6 Lego/Instrument UX verified)");
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
