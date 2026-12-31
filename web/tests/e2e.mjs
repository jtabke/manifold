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
  assert.ok(compareText.includes("6.698 Mg"), compareText);
  assert.ok(compareText.includes("7.213 Mg"), compareText);
  await page.click("#btn-close-compare");

  // 5. Lens shortcut (Z) cycles Schematic -> Margin -> Provenance -> Time -> Schematic
  const activeLens = () =>
    page.evaluate(() => document.querySelector("#lens-group .seg-btn.active")?.getAttribute("data-lens"));
  await page.keyboard.press("z");
  assert.equal(await activeLens(), "margin");
  await page.keyboard.press("z");
  assert.equal(await activeLens(), "provenance");
  await page.keyboard.press("z");
  assert.equal(await activeLens(), "time");
  await page.keyboard.press("z");
  assert.equal(await activeLens(), "schematic");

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

  // 8. 3-plane toggle pills (Base=0 | Ink=1 | Live=2) with progressive disclosure
  const planesHiddenByDefault = await page.evaluate(
    () => document.getElementById("plane-pills")?.classList.contains("hidden"),
  );
  assert.equal(planesHiddenByDefault, true, "Plane pills should be hidden when no media/ink is active");
  await page.keyboard.press("i");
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
  await page.keyboard.press("v");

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

  // 10. Unified 3-Tab Explore Drawer (Frontier | 2D Map | Stress) + preview cleanup on Escape
  await page.click("#btn-explore");
  await page.waitForFunction(
    () => !document.getElementById("pareto-popover")?.classList.contains("hidden"),
  );
  const exploreTabs = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#pareto-popover .explore-tabs [data-tab]")).map((el) => ({
      tab: el.getAttribute("data-tab"),
      text: el.textContent?.trim(),
    })),
  );
  assert.deepEqual(exploreTabs, [
    { tab: "pareto", text: "Frontier" },
    { tab: "map2d", text: "2D Map" },
    { tab: "stress", text: "Stress" },
    { tab: "calibrate", text: "Calibrate" },
  ]);

  // 10a. 2D Map tab: non-zero canvas, symbol-first axis labels, per-unit P_out (~10 kW, not 40 kW), live margin click
  await page.click('#pareto-popover .explore-tabs [data-tab="map2d"]');
  await page.waitForSelector("#map2d-canvas");
  const map2dInfo = await page.evaluate(() => {
    const canvas = document.getElementById("map2d-canvas");
    const rect = canvas?.getBoundingClientRect();
    const xOpts = Array.from(document.querySelectorAll("#map2d-x option")).map((o) => o.textContent?.trim() ?? "");
    const yOpts = Array.from(document.querySelectorAll("#map2d-y option")).map((o) => o.textContent?.trim() ?? "");
    return {
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
      bitmapW: canvas?.width ?? 0,
      bitmapH: canvas?.height ?? 0,
      xOpts,
      yOpts,
    };
  });
  assert.ok(
    map2dInfo.width > 0 && map2dInfo.height > 0,
    `Expected non-zero 2D Map canvas rect, got ${map2dInfo.width}x${map2dInfo.height}`,
  );
  assert.ok(map2dInfo.bitmapW > 0 && map2dInfo.bitmapH > 0, "Expected non-zero 2D Map canvas bitmap dimensions");
  assert.ok(
    map2dInfo.xOpts.some((t) => t.startsWith("P_out · ")),
    `Expected symbol-first 'P_out · ...' option in X select, got: ${map2dInfo.xOpts.join(", ")}`,
  );
  assert.ok(
    map2dInfo.yOpts.some((t) => t.startsWith("T_rad · ")),
    `Expected symbol-first 'T_rad · ...' option in Y select, got: ${map2dInfo.yOpts.join(", ")}`,
  );
  const pOutOptVal = await page.evaluate(() => {
    const opt = Array.from(document.querySelectorAll("#map2d-x option")).find((o) =>
      o.textContent?.trim().startsWith("P_out · "),
    );
    return opt?.getAttribute("value") ?? null;
  });
  assert.ok(pOutOptVal, "Expected P_out option value in #map2d-x");
  if ((await page.locator("#map2d-x").inputValue()) !== pOutOptVal) {
    await page.selectOption("#map2d-x", pOutOptVal);
  }
  const initialMapReadout = (await page.textContent("#map2d-readout"))?.trim() ?? "";
  const pOutMatch = initialMapReadout.match(/P_out=(\d+(?:\.\d+)?)\s*kW/);
  assert.ok(pOutMatch, `Expected per-unit P_out in kW in initial readout, got: ${initialMapReadout}`);
  const pOutKw = Number(pOutMatch[1]);
  assert.ok(
    pOutKw >= 5 && pOutKw <= 20,
    `Expected per-unit P_out in ~10 kW range (not double-scaled 40 kW), got ${pOutKw} kW`,
  );

  // Click inside the 2D canvas and verify readout updates with live margin + enables Adopt
  const mapBox = await page.locator("#map2d-canvas").boundingBox();
  assert.ok(mapBox && mapBox.width > 0 && mapBox.height > 0);
  await page.mouse.click(mapBox.x + mapBox.width * 0.3, mapBox.y + mapBox.height * 0.35);
  const clickedMapReadout = (await page.textContent("#map2d-readout"))?.trim() ?? "";
  assert.notEqual(clickedMapReadout, initialMapReadout, "Clicking 2D Map canvas should update .map2d-readout");
  assert.match(clickedMapReadout, /[+-]?\d+%/, `Expected live margin % in readout, got: ${clickedMapReadout}`);
  const mapAdoptEnabled = await page.evaluate(() => !document.getElementById("map2d-adopt")?.hasAttribute("disabled"));
  assert.equal(mapAdoptEnabled, true, "Clicking 2D Map canvas should enable Adopt as Case");

  // 10b. Stress tab: >= 2 ranked failure scenarios with WCCA / N-1 / SPOF badges + hover preview
  await page.click('#pareto-popover .explore-tabs [data-tab="stress"]');
  await page.waitForSelector(".stress-list .stress-card");
  const stressInfo = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".stress-list .stress-card")).map((c, idx) => ({
      idx,
      badge: c.querySelector(".stress-badge")?.textContent?.trim() ?? "",
      hasFail: Boolean(c.querySelector(".pareto-gates.fail")),
    })),
  );
  assert.ok(stressInfo.length >= 2, `Expected >= 2 ranked stress scenarios, got ${stressInfo.length}`);
  const validBadges = new Set(["WCCA", "N-1", "SPOF", "EXTREME"]);
  const foundBadges = new Set(stressInfo.map((s) => s.badge));
  assert.ok(
    stressInfo.every((s) => validBadges.has(s.badge)),
    `Unexpected stress badges: ${Array.from(foundBadges).join(", ")}`,
  );
  assert.ok(
    foundBadges.has("WCCA") || foundBadges.has("N-1") || foundBadges.has("SPOF"),
    `Expected WCCA / N-1 / SPOF badges, got: ${Array.from(foundBadges).join(", ")}`,
  );

  // Hover a failing stress scenario to preview it on the canvas and verify HUD reflects the preview
  const failingIdx = stressInfo.findIndex((s) => s.hasFail);
  assert.ok(failingIdx >= 0, "Expected at least one failing stress scenario to preview");
  await page.locator(`.stress-list .stress-card[data-sidx="${failingIdx}"]`).hover();
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent !== "2/2 gates",
  );
  assert.notEqual(
    await page.textContent("#status-gates"),
    "2/2 gates",
    "Hovering failing stress scenario should preview gate drop",
  );

  // Press Escape to close Explore -> #pareto-popover hidden AND status-gates cleanly restored to 2/2 gates
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => document.getElementById("pareto-popover")?.classList.contains("hidden"),
  );
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "2/2 gates",
  );

  // 11. Right-click empty canvas opens contextual menu -> "+ New Card here" -> Undo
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

  // 12. Archive roundtrip inside browser WASM
  const roundtripOk = await page.evaluate(() => {
    const { engine } = window.__MANIFOLD__;
    const bytes = engine.saveArchive();
    const revBefore = engine.revision();
    engine.loadArchive(bytes);
    return engine.revision() === revBefore && Object.keys(engine.document().cards).length === 4;
  });
  assert.equal(roundtripOk, true);

  // 13. Guided Multi-Knob Back-Solve on failing case (336h Night + Reactor-Out) + Escape cancel
  await page.click('button[data-case-id="night-n1"]');
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "1/2 gates",
  );
  const revBeforeBackSolve = await page.evaluate(() => window.__MANIFOLD__.engine.revision());
  await page.mouse.click(640, 680, { button: "right" });
  await page.waitForFunction(
    () => !document.getElementById("context-menu")?.classList.contains("hidden"),
  );
  await page.click('#context-menu button:has-text("Back-Solve All Failing Gates")');
  await page.waitForFunction(
    () =>
      !document.getElementById("toast")?.classList.contains("hidden") &&
      (document.getElementById("toast")?.textContent ?? "").includes("Back-Solve Preview:"),
  );
  const backSolveToast = await page.textContent("#toast");
  assert.ok(
    backSolveToast?.includes("Back-Solve Preview:") && backSolveToast.includes("→"),
    `Expected Back-Solve preview toast with adjustment arrow, got: ${backSolveToast}`,
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => (document.getElementById("toast")?.textContent ?? "").includes("Back-Solve preview cancelled"),
  );
  assert.equal(
    await page.textContent("#status-gates"),
    "1/2 gates",
    "Cancelling Back-Solve preview with Escape must restore 1/2 gates cleanly",
  );
  const revAfterBackSolveCancel = await page.evaluate(() => window.__MANIFOLD__.engine.revision());
  assert.equal(revAfterBackSolveCancel, revBeforeBackSolve, "Back-Solve preview + Escape must not mutate revision");

  // 14. Pinned Live FeasibleMap2D View Card from Explore -> 2D Map
  await page.click('button[data-case-id="nominal"]');
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "2/2 gates",
  );
  await page.click("#btn-explore");
  await page.waitForFunction(
    () => !document.getElementById("pareto-popover")?.classList.contains("hidden"),
  );
  await page.click('#pareto-popover .explore-tabs [data-tab="map2d"]');
  await page.waitForSelector(".map2d-pin-btn");
  await page.click(".map2d-pin-btn");
  const hasPinnedMap2D = await page.evaluate(() =>
    Object.values(window.__MANIFOLD__.engine.document().cards).some(
      (c) => c.visual?.type === "view" && c.visual.viewKind?.kind === "feasibleMap2D",
    ),
  );
  assert.equal(hasPinnedMap2D, true, "Pinning 2D Map should add a live feasibleMap2D view card");
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => document.getElementById("pareto-popover")?.classList.contains("hidden"),
  );

  // 15. Live Flow & Budget Sankey View Card via Command Palette
  await page.click("#btn-cmd");
  await page.waitForFunction(
    () => !document.getElementById("spawn-palette")?.classList.contains("hidden"),
  );
  await page.fill("#spawn-input", "Sankey");
  await page.click('#palette-results .palette-item:has-text("Sankey")');
  const hasSankeyCard = await page.evaluate(() =>
    Object.values(window.__MANIFOLD__.engine.document().cards).some(
      (c) => c.visual?.type === "view" && c.visual.viewKind?.kind === "blueprint2D",
    ),
  );
  assert.equal(hasSankeyCard, true, "Command Palette 'Sankey' action should add a live blueprint2D view card");

  // 16. Synchronized Sequence Waveform Strip (28-Day Cycle)
  await page.click('button[data-case-id="lunar-cycle"]');
  await page.waitForFunction(
    () => !document.getElementById("sequence-bar")?.classList.contains("hidden"),
  );
  const seqWaveRect = await page.evaluate(() => {
    const r = document.getElementById("seq-waveform")?.getBoundingClientRect();
    return { width: r?.width ?? 0, height: r?.height ?? 0 };
  });
  assert.ok(
    seqWaveRect.width > 100 && seqWaveRect.height >= 40,
    `Expected non-zero #seq-waveform rect (>100x>=40), got ${seqWaveRect.width}x${seqWaveRect.height}`,
  );
  const fourthStepBtn = page.locator("#sequence-bar .seq-step-btn").nth(3);
  assert.ok(
    ((await fourthStepBtn.textContent()) ?? "").includes("Eclipse N-1 Fault"),
    "Expected 4th sequence step button to be 'Eclipse N-1 Fault'",
  );
  await fourthStepBtn.click();
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "1/2 gates",
  );
  await page.click('button[data-case-id="nominal"]');
  await page.waitForFunction(
    () => document.getElementById("sequence-bar")?.classList.contains("hidden"),
  );
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "2/2 gates",
  );

  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join("; ")}`);

  console.log("web/tests/e2e.mjs: ok (Chromium + WASM Lunar Base + Explore 3-Tab, View Cards, Sequence Waveform & Back-Solve verified)");
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
