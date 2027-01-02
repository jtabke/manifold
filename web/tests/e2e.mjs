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

  // 0. Default startup: eVTOL Quadrotor Sizing Studio (3/3 gates + Whiteboard Sketch + Spatial Concept Artboards)
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "3/3 gates",
  );
  const evtolInfo = await page.evaluate(() => {
    const doc = window.__MANIFOLD__.engine.document();
    const kinds = Object.values(doc.cards).map((c) => c.visual?.type ?? "model");
    const vol3d = window.__MANIFOLD__.engine.feasibleMap3D({ xCardId: "battery", xSymbol: "E_bat", yCardId: "airframe", ySymbol: "m_payload", zCardId: "airframe", zSymbol: "P_hover", resolution: 7 });
    return { id: doc.id, kinds, res3d: vol3d.resolution, len3d: vol3d.passingGates.length, cases: doc.cases.length };
  });
  assert.equal(evtolInfo.id, "evtol-quadrotor");
  assert.ok(evtolInfo.kinds.includes("sketch") && evtolInfo.kinds.includes("model"), `Expected whiteboard sketch & subsystem model cards, got ${JSON.stringify(evtolInfo.kinds)}`);
  assert.equal(evtolInfo.len3d, 343, `Expected 7^3=343 3D feasibility cells, got ${evtolInfo.len3d}`);
  assert.ok(evtolInfo.cases >= 4, `Expected >=4 competing concepts, got ${evtolInfo.cases}`);

  // 0b. 3-Mode Drafting Table toggle (Draft <-> Compare <-> Audit)
  await page.click("#btn-mode-board");
  const boardOn = await page.evaluate(() => document.getElementById("btn-mode-board")?.classList.contains("active"));
  assert.equal(boardOn, true, "Compare button should activate Spatial Concept Artboards");
  await page.click("#btn-mode-audit");
  await page.waitForSelector(".ledger-table");
  const auditOn = await page.evaluate(() => document.getElementById("btn-mode-audit")?.classList.contains("active"));
  assert.equal(auditOn, true, "Audit button should activate Audit Ledger + Epistemic Audit workbench");
  await page.click("#btn-mode-focus");
  const focusOn = await page.evaluate(() => document.getElementById("btn-mode-focus")?.classList.contains("active"));
  assert.equal(focusOn, true, "Draft button should return to single-concept Canvas");

  // Switch to Lunar Base preset for the remaining regression suite
  await page.click("#btn-menu");
  await page.click("#btn-demo");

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

  // 4. Open Review (Compare) split-pane workspace and verify Total mass rollup row
  await page.click("#btn-compare");
  await page.waitForSelector(".compare-table");
  const compareText = await page.textContent(".compare-table");
  assert.ok(compareText.includes("Total mass"), "Expected Total mass rollup in Compare Matrix");
  assert.ok(compareText.includes("6.698 Mg"), compareText);
  assert.ok(compareText.includes("7.213 Mg"), compareText);
  await page.click("#btn-compare");

  // 5. Margins spotlight button & shortcut (Z) toggles cleanly + instant #ui-tooltip on hover
  const marginsActive = () =>
    page.evaluate(() => document.getElementById("btn-margins")?.classList.contains("active"));
  assert.equal(await marginsActive(), false);
  await page.keyboard.press("z");
  assert.equal(await marginsActive(), true);
  await page.keyboard.press("z");
  assert.equal(await marginsActive(), false);
  await page.click("#btn-margins");
  assert.equal(await marginsActive(), true);
  await page.click("#btn-margins");
  assert.equal(await marginsActive(), false);

  await page.mouse.move(10, 10);
  await page.hover("#btn-margins");
  await page.waitForFunction(
    () => !document.getElementById("ui-tooltip")?.classList.contains("hidden"),
  );
  const tipHtml = await page.innerHTML("#ui-tooltip");
  assert.ok(tipHtml.includes("<kbd>Z</kbd>"), `Expected shortcut <kbd>Z</kbd> in #ui-tooltip, got: ${tipHtml}`);
  await page.mouse.move(10, 10);
  await page.waitForFunction(
    () => document.getElementById("ui-tooltip")?.classList.contains("hidden"),
  );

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

  // 10. Unified Split-Pane Trade & Stress Workbenches (Canvas + Budget Sizing + 2D Slice + Pareto Scrubber, Stress Lab)
  await page.click("#btn-explore");
  await page.waitForSelector(".ws-budget-concept");
  const tradePanes = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".ws-view-pick")).map((s) => s.value),
  );
  assert.ok(tradePanes.includes("canvas") && tradePanes.includes("budget") && tradePanes.includes("pareto"), `Expected Trade split panes, got ${JSON.stringify(tradePanes)}`);
  await page.waitForSelector(".ws-trade-scrub .ws-slider");

  // 10b. Stress Lab split pane: ranked stress corners + Guaranteed Bounds prover
  await page.evaluate(() => window.__MANIFOLD__.setWorkspace("stress"));
  await page.waitForSelector(".ws-stress-head");
  const stressCount = await page.locator(".ws-pane .pareto-card").count();
  assert.ok(stressCount >= 2, `Expected >= 2 ranked stress scenarios in Stress Lab, got ${stressCount}`);
  await page.click('button:has-text("Prove Bounds")');
  await page.waitForSelector('button:has-text("Cert .json")');

  // Return to Canvas preset
  await page.evaluate(() => window.__MANIFOLD__.setWorkspace("canvas"));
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

  // 14. Pinned Live FeasibleMap2D View Card via Command Palette
  await page.click('button[data-case-id="nominal"]');
  await page.waitForFunction(
    () => document.getElementById("status-gates")?.textContent === "2/2 gates",
  );
  await page.click("#btn-cmd");
  await page.waitForFunction(() => !document.getElementById("spawn-palette")?.classList.contains("hidden"));
  await page.click('#palette-results .palette-item:has-text("2D Feasible Map Card")');
  const hasPinnedMap2D = await page.evaluate(() =>
    Object.values(window.__MANIFOLD__.engine.document().cards).some(
      (c) => c.visual?.type === "view" && c.visual.viewKind?.kind === "feasibleMap2D",
    ),
  );
  assert.equal(hasPinnedMap2D, true, "Adding 2D Feasible Map Card should add a live feasibleMap2D view card");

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

  // 17. Plain 'a' Smart Spawn (`P = 120 W`, not `value = = 120 W`) + inline unit error + #status-errors pill
  const cardsBeforeSpawn = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards));
  await page.keyboard.press("a");
  await page.waitForFunction(
    () => !document.getElementById("spawn-palette")?.classList.contains("hidden"),
  );
  const prePopulatedCount = await page.locator("#palette-results .palette-item").count();
  assert.ok(prePopulatedCount >= 3, `Expected pre-populated Smart Spawn starter items, got ${prePopulatedCount}`);
  await page.fill("#spawn-input", "P = 120 W");
  await page.keyboard.press("Enter");
  const smartCardInfo = await page.evaluate((prevIds) => {
    const doc = window.__MANIFOLD__.engine.document();
    const newId = Object.keys(doc.cards).find((id) => !prevIds.includes(id));
    const card = newId ? doc.cards[newId] : null;
    const snap = window.__MANIFOLD__.engine.evaluateActive();
    return {
      newId,
      lines: card?.model?.tabs[0]?.lines ?? [],
      pFormatted: newId ? snap.cards[newId]?.symbols?.P?.formatted : null,
    };
  }, cardsBeforeSpawn);
  assert.ok(smartCardInfo.newId, "Expected Smart Spawn via plain 'a' to create a card");
  assert.deepEqual(
    smartCardInfo.lines,
    ["P = 120 W"],
    `Smart Spawn must create 'P = 120 W' (not 'value = = 120 W'), got: ${JSON.stringify(smartCardInfo.lines)}`,
  );
  assert.ok(smartCardInfo.pFormatted?.includes("120 W"), `Expected P = 120 W evaluated, got ${smartCardInfo.pFormatted}`);

  // Add incompatible-unit equation `bad = 50 kg + 10 W` via floating bar `+ Eq` -> #status-errors + inline error
  await page.click("#sel-add-line");
  await page.waitForSelector("#inline-editor-host input");
  await page.fill("#inline-editor-host input", "bad = 50 kg + 10 W");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => !document.getElementById("status-errors")?.classList.contains("hidden"),
  );
  const errState = await page.evaluate((cid) => {
    const snap = window.__MANIFOLD__.engine.evaluateActive();
    const statusEl = document.getElementById("status-errors");
    const cardErrors = Object.values(snap.cards[cid]?.errors ?? {});
    return {
      pillText: statusEl?.textContent?.trim() ?? "",
      pillTitle: statusEl?.getAttribute("title") ?? "",
      cardErrors,
    };
  }, smartCardInfo.newId);
  assert.match(errState.pillText, /^1 error$/i, `Expected #status-errors pill '1 error', got '${errState.pillText}'`);
  assert.ok(
    errState.cardErrors.some((m) => /incompatible units/i.test(m)),
    `Expected inline incompatible-units diagnostic, got: ${JSON.stringify(errState.cardErrors)}`,
  );
  assert.match(errState.pillTitle, /incompatible units/i, `Expected #status-errors tooltip to cite error, got: ${errState.pillTitle}`);

  // Verify Canvas2D painted fail-tinted inline error bar pixels inside the card
  const hasPaintedErrorPixels = await page.evaluate((cid) => {
    const canvas = document.getElementById("canvas");
    const ctx = canvas.getContext("2d");
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let redPixels = 0;
    for (let i = 0; i < img.length; i += 16) {
      const r = img[i], g = img[i + 1], b = img[i + 2];
      if (r > 130 && r - g > 35 && r - b > 35) redPixels++;
    }
    return Boolean(cid) && redPixels > 25;
  }, smartCardInfo.newId);
  assert.equal(hasPaintedErrorPixels, true, "Expected inline error bar pixels rendered on Canvas2D");

  // Clean up spawned card via Undo (add line + spawn) and verify #status-errors hides again
  await page.click("#btn-undo");
  await page.click("#btn-undo");
  await page.waitForFunction(
    () => document.getElementById("status-errors")?.classList.contains("hidden"),
  );

  // 18. Sweep Plot (P) on 120 VDC Power Bus (P_load = 31 kW) sweeps in kW (~17..45, NOT W)
  const busSweep = await page.evaluate(() => {
    const { engine } = window.__MANIFOLD__;
    const sw = engine.sweep("bus", "P_load", 17.05, 44.95, 28, "kW");
    const pNetEntry = Object.entries(sw.series).find(([k]) => k.endsWith("P_net"));
    const ys = pNetEntry?.[1]?.kind === "axisSeries" ? pNetEntry[1].values : [];
    return {
      inputUnit: sw.inputUnit,
      xFirst: sw.xValues[0],
      xLast: sw.xValues[sw.xValues.length - 1],
      yFirst: ys[0],
      yLast: ys[ys.length - 1],
    };
  });
  assert.equal(busSweep.inputUnit, "kW", `Expected sweep inputUnit 'kW', got '${busSweep.inputUnit}'`);
  assert.ok(busSweep.xFirst > 15 && busSweep.xFirst < 19, `Expected xValues[0] near 17 kW, got ${busSweep.xFirst}`);
  assert.ok(busSweep.xLast > 43 && busSweep.xLast < 47, `Expected xValues[last] near 45 kW, got ${busSweep.xLast}`);
  assert.ok(
    Math.abs(busSweep.yFirst - busSweep.yLast) > 20000,
    `Expected P_net to swing by ~28 kW across 17..45 kW (not ~28 W), got delta=${Math.abs(busSweep.yFirst - busSweep.yLast)}`,
  );
  // Also exercise UI 'p' sweep plot toggle on 120 VDC Power Bus
  await page.click("#btn-outliner");
  await page.click('#outliner-body .rail-row:has-text("120 VDC Power Bus")');
  await page.click("#btn-close-outliner");
  await page.keyboard.press("p");
  await page.keyboard.press("p");

  // 19. Canonical JSON (.manifold.json) saveCanonicalJson() + loadArchive(TextEncoder.encode(json)) roundtrip
  const canonicalRoundtrip = await page.evaluate(() => {
    const { engine } = window.__MANIFOLD__;
    const json = engine.saveCanonicalJson();
    const parsed = JSON.parse(json);
    const revBefore = engine.revision();
    const cardCountBefore = Object.keys(engine.document().cards).length;
    engine.loadArchive(new TextEncoder().encode(json));
    const snapAfter = engine.evaluateActive();
    return {
      validJson: typeof json === "string" && (parsed.document?.id ?? parsed.id) === "lunar-south-pole",
      revMatch: engine.revision() === revBefore,
      cardCountMatch: Object.keys(engine.document().cards).length === cardCountBefore,
      gates: `${snapAfter.passingGates}/${snapAfter.totalGates}`,
    };
  });
  assert.equal(canonicalRoundtrip.validJson, true, "Expected canonical JSON export with workspace id");
  assert.equal(canonicalRoundtrip.revMatch, true, "Canonical JSON reload must preserve revision");
  assert.equal(canonicalRoundtrip.cardCountMatch, true, "Canonical JSON reload must preserve all cards");
  assert.equal(canonicalRoundtrip.gates, "2/2", `Expected 2/2 gates after canonical JSON reload, got ${canonicalRoundtrip.gates}`);

  // 20. evaluateSequenceStep("lunar-cycle", 3) preserves integrated state across steps 0..3 and reports 1/2 gates
  const seqStepCheck = await page.evaluate(() => {
    const { engine } = window.__MANIFOLD__;
    // Add a transient integrator card using prev() to verify multi-step state integration across 0..3
    const baseRev = engine.revision();
    engine.dispatch({
      expectedRevision: baseRev,
      summary: "Add transient sequence integrator probe",
      commands: [{
        op: "addCard",
        card: {
          id: "seq-probe", name: "Seq Probe", revision: 0,
          bounds: { x: 40, y: 520, width: 220, height: 100 },
          planes: [{ visible: true, opacity: 1 }, { visible: true, opacity: 1 }, { visible: true, opacity: 1 }],
          tags: ["scratch"], muted: false, count: 1, markup: [], metadata: {},
          model: {
            tabs: [{ id: "t", name: "T", fidelity: { kind: "equations" }, lines: ["n_steps = prev(n_steps, 0) + 1"] }],
            activeTab: "t", symbols: {}, iterative: false,
          },
        },
      }],
    });
    const step0 = engine.evaluateSequenceStep("lunar-cycle", 0);
    const step3 = engine.evaluateSequenceStep("lunar-cycle", 3);
    engine.undo();
    return {
      step0Gates: `${step0.passingGates}/${step0.totalGates}`,
      step3Gates: `${step3.passingGates}/${step3.totalGates}`,
      step0Integrated: step0.cards["seq-probe"]?.symbols?.n_steps?.value,
      step3Integrated: step3.cards["seq-probe"]?.symbols?.n_steps?.value,
      fspPoutStep3: step3.cards["fsp"]?.symbols?.P_out?.formatted ?? "",
      busGatePass: step3.cards["bus"]?.gates?.[0]?.pass,
    };
  });
  assert.equal(seqStepCheck.step0Gates, "2/2", `Expected step 0 to pass 2/2 gates, got ${seqStepCheck.step0Gates}`);
  assert.equal(seqStepCheck.step3Gates, "1/2", `Expected step 3 (Eclipse N-1 Fault) to report 1/2 gates, got ${seqStepCheck.step3Gates}`);
  assert.equal(seqStepCheck.step0Integrated?.value, 1, `Expected step 0 integrated count = 1, got ${JSON.stringify(seqStepCheck.step0Integrated)}`);
  assert.equal(seqStepCheck.step3Integrated?.value, 4, `Expected step 3 integrated count = 4 (preserving state across steps 0..3), got ${JSON.stringify(seqStepCheck.step3Integrated)}`);
  assert.ok(seqStepCheck.fspPoutStep3.startsWith("30 kW"), `Expected FSP N-1 output 30 kW at step 3, got ${seqStepCheck.fspPoutStep3}`);
  assert.equal(seqStepCheck.busGatePass, false, "Expected Power Bus gate to fail at step 3 (Eclipse N-1 Fault)");

  // 21. Actuator Drive: T_out formatted in Nm (NOT J) and K_t = 0.115 Nm/A with zero errors
  await page.click("#btn-menu");
  await page.click("#btn-actuator");
  await page.waitForFunction(
    () => window.__MANIFOLD__.engine.document().id === "actuator-drive",
  );
  const actuatorCheck = await page.evaluate(() => {
    const snap = window.__MANIFOLD__.engine.evaluateActive();
    const totalCardErrors = Object.values(snap.cards).reduce(
      (n, ce) => n + Object.keys(ce.errors).length + (ce.status.state === "error" ? 1 : 0),
      0,
    );
    return {
      tOutFormatted: snap.cards["gearbox"]?.symbols?.T_out?.formatted ?? "",
      ktError: snap.cards["motor"]?.symbols?.K_t?.error ?? null,
      ktFormatted: snap.cards["motor"]?.symbols?.K_t?.formatted ?? "",
      totalCardErrors,
      caseErrors: Object.keys(snap.caseErrors).length,
      statusErrorsHidden: document.getElementById("status-errors")?.classList.contains("hidden"),
    };
  });
  assert.ok(
    actuatorCheck.tOutFormatted.includes("Nm") && !/\bJ\b/.test(actuatorCheck.tOutFormatted),
    `Expected Actuator Drive T_out formatted in Nm (not J), got '${actuatorCheck.tOutFormatted}'`,
  );
  assert.equal(actuatorCheck.ktError, null, `Expected K_t = 0.115 Nm/A with zero error, got: ${actuatorCheck.ktError}`);
  assert.ok(actuatorCheck.ktFormatted.length > 0, "Expected K_t to evaluate cleanly");
  assert.equal(actuatorCheck.totalCardErrors, 0, `Expected 0 card errors in Actuator Drive, got ${actuatorCheck.totalCardErrors}`);
  assert.equal(actuatorCheck.caseErrors, 0, `Expected 0 case errors in Actuator Drive, got ${actuatorCheck.caseErrors}`);
  assert.equal(actuatorCheck.statusErrorsHidden, true, "Expected #status-errors hidden in Actuator Drive");

  // 22. Fluid Unit Conversion: compatibleUnitsForValue, inline `in degF` / `in hp`, and Shift+Click Unit Switcher on T_out
  const fluidUnitCheck = await page.evaluate(() => {
    const { engine } = window.__MANIFOLD__;
    const compat = engine.compatibleUnitsForValue(212.5, "Nm", false);
    const lbfFt = compat.find((o) => o.unit === "lbf*ft");
    const baseRev = engine.revision();
    engine.dispatch({
      expectedRevision: baseRev,
      summary: "Test inline in-unit syntax",
      commands: [{
        op: "addCard",
        card: {
          id: "unit-probe", name: "Unit Probe", revision: 0,
          bounds: { x: 40, y: 520, width: 220, height: 100 },
          planes: [{ visible: true, opacity: 1 }, { visible: true, opacity: 1 }, { visible: true, opacity: 1 }],
          tags: ["scratch"], muted: false, count: 1, markup: [], metadata: {},
          model: {
            tabs: [{ id: "t", name: "T", fidelity: { kind: "equations" }, lines: ["T_room = 25 degC in degF", "P_hp = 10 kW in hp"] }],
            activeTab: "t", symbols: {}, iterative: false,
          },
        },
      }],
    });
    const probeSnap = engine.evaluateActive();
    const tRoom = probeSnap.cards["unit-probe"]?.symbols?.T_room?.formatted ?? "";
    const pHp = probeSnap.cards["unit-probe"]?.symbols?.P_hp?.formatted ?? "";
    const probeErrors = Object.keys(probeSnap.cards["unit-probe"]?.errors ?? {}).length;
    engine.undo();
    return { lbfFt, tRoom, pHp, probeErrors };
  });
  assert.ok(
    fluidUnitCheck.lbfFt && Math.abs(fluidUnitCheck.lbfFt.value - 156.73) < 0.2 && /156\.7\s+lbf[·*]ft/.test(fluidUnitCheck.lbfFt.formatted),
    `Expected compatibleUnitsForValue(212.5, "Nm", false) to include lbf*ft ~156.7, got ${JSON.stringify(fluidUnitCheck.lbfFt)}`,
  );
  assert.equal(fluidUnitCheck.probeErrors, 0, "Expected 0 errors for inline `in degF` / `in hp`");
  assert.ok(fluidUnitCheck.tRoom.includes("77") && fluidUnitCheck.tRoom.includes("°F"), `Expected 25 degC in degF -> 77 °F, got '${fluidUnitCheck.tRoom}'`);
  assert.ok(fluidUnitCheck.pHp.includes("13.4") && fluidUnitCheck.pHp.includes("hp"), `Expected 10 kW in hp -> ~13.41 hp, got '${fluidUnitCheck.pHp}'`);

  // Shift+Click on Actuator Drive's gearbox T_out valueXray opens Unit Switcher -> click lbf*ft -> updates T_out
  await page.click("#btn-view-math");
  const tOutScreen = await page.evaluate(async () => {
    const doc = window.__MANIFOLD__.engine.document();
    const card = doc.cards["gearbox"];
    const b = card.bounds;
    const tab = card.model.tabs.find((t) => t.id === card.model.activeTab) ?? card.model.tabs[0];
    const lineIdx = tab.lines.findIndex((l) => l.trim().startsWith("T_out ="));
    const curY = b.y + 40 + (card.model.tabs.length > 1 ? 24 : 0) + lineIdx * 25 + 9;
    window.__MANIFOLD__.setZoom(1, { x: b.x + b.width / 2, y: curY });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const rect = document.getElementById("canvas").getBoundingClientRect();
    return { x: rect.left + rect.width / 2 + b.width / 2 - 42, y: rect.top + rect.height / 2 };
  });
  await page.keyboard.down("Shift");
  await page.mouse.click(tOutScreen.x, tOutScreen.y);
  await page.keyboard.up("Shift");
  await page.waitForFunction(
    () => !document.getElementById("context-menu")?.classList.contains("hidden"),
  );
  const switcherHeader = await page.textContent("#context-menu .ctx-header");
  assert.ok(switcherHeader?.includes("T_out"), `Expected Unit Switcher header for T_out, got '${switcherHeader}'`);
  await page.click('#context-menu button:has-text("lbf*ft")');
  const tOutAfterSwitch = await page.evaluate(() => window.__MANIFOLD__.engine.evaluateActive().cards["gearbox"]?.symbols?.T_out?.formatted ?? "");
  assert.ok(
    /lbf[·*]ft/.test(tOutAfterSwitch) && /156\.7|157|158|159|16[0-9]/.test(tOutAfterSwitch),
    `Expected T_out updated to lbf*ft after 1-click unit switch, got '${tOutAfterSwitch}'`,
  );
  await page.click("#btn-undo");

  // 23. #btn-share compresses workspace into #doc= URL hash and round-trips on reload
  await page.click("#btn-share");
  await page.waitForFunction(
    () => !document.getElementById("toast")?.classList.contains("hidden") &&
      (document.getElementById("toast")?.textContent ?? "").includes("Copied live share link"),
  );
  const shareEncoded = await page.evaluate(async () => {
    const json = window.__MANIFOLD__.engine.saveCanonicalJson();
    const cs = new CompressionStream("gzip");
    const w = cs.writable.getWriter();
    void w.write(new TextEncoder().encode(json)).then(() => w.close());
    const gz = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    let bin = "";
    for (let i = 0; i < gz.length; i++) bin += String.fromCharCode(gz[i]);
    return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  });
  await page.goto(`${url}#doc=${shareEncoded}`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__MANIFOLD__?.engine?.document()?.id === "actuator-drive");
  const hydratedCards = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards).length);
  assert.equal(hydratedCards, 6, `Expected 6 Actuator Drive cards hydrated from #doc= share link, got ${hydratedCards}`);

  // 24. Canvas-wide freehand drawing (#ink-bar) + Sketch promotion (#sel-promote)
  const beforeSketchIds = await page.evaluate(() => Object.keys(window.__MANIFOLD__.engine.document().cards));
  await page.keyboard.press("i");
  const inkBarVisible = await page.evaluate(() => !document.getElementById("ink-bar")?.classList.contains("hidden"));
  assert.equal(inkBarVisible, true, "Ink sub-bar should appear when Draw tool (I) is active");
  await page.click('button[data-ink-color="#38bdf8"]');
  await page.mouse.move(110, 620);
  await page.mouse.down();
  await page.mouse.move(180, 590, { steps: 5 });
  await page.mouse.move(250, 640, { steps: 5 });
  await page.mouse.up();
  const sketchCard = await page.evaluate((prev) => {
    const doc = window.__MANIFOLD__.engine.document();
    const id = Object.keys(doc.cards).find((k) => !prev.includes(k));
    return id ? { id, visualType: doc.cards[id].visual?.type, hasModel: Boolean(doc.cards[id].model), marks: doc.cards[id].visual?.marks?.length ?? 0 } : null;
  }, beforeSketchIds);
  assert.ok(sketchCard && sketchCard.visualType === "sketch" && !sketchCard.hasModel && sketchCard.marks === 1, `Expected frameless Sketch card on canvas, got ${JSON.stringify(sketchCard)}`);
  await page.keyboard.press("Escape");
  const inkBarHidden = await page.evaluate(() => document.getElementById("ink-bar")?.classList.contains("hidden"));
  assert.equal(inkBarHidden, true, "Escape should exit Draw tool and hide #ink-bar");
  await page.mouse.click(180, 615);
  await page.waitForFunction(() => !document.getElementById("sel-promote")?.classList.contains("hidden"));
  await page.click("#sel-promote");
  await page.waitForFunction(() => !document.getElementById("context-menu")?.classList.contains("hidden"));
  await page.click('#context-menu button:has-text("Thermal Path")');
  const promotedHasModel = await page.evaluate((id) => Boolean(window.__MANIFOLD__.engine.document().cards[id]?.model), sketchCard.id);
  assert.equal(promotedHasModel, true, "Crystallize should attach a live ModelLayer to the Sketch card");

  // 25. Blank-Canvas Flow-State Authoring (Title -> Enter -> `+-` to `±` -> Enter -> Line 2) + Card Inspector + Case Delta Inspector
  await page.click("#btn-menu");
  await page.click("#btn-new");
  await page.mouse.dblclick(420, 320);
  await page.waitForSelector("#inline-editor-host input");
  await page.fill("#inline-editor-host input", "Reactor");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#inline-editor-host input");
  await page.type("#inline-editor-host input", "P_out = 10 +- 0.5 kW");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#inline-editor-host input");
  await page.type("#inline-editor-host input", "mass = 1500 kg");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  const authored = await page.evaluate(() => {
    const c = Object.values(window.__MANIFOLD__.engine.document().cards)[0];
    return c ? { id: c.id, name: c.name, lines: c.model?.tabs[0]?.lines ?? [] } : null;
  });
  assert.equal(authored?.name, "Reactor");
  assert.deepEqual(authored?.lines, ["P_out = 10 ± 0.5 kW", "mass = 1500 kg"]);
  await page.click("#sel-inspect");
  await page.waitForSelector("#inspector-popover");
  await page.click("#inspector-popover .insp-step-btn:has-text('+')");
  await page.click("#inspector-popover .insp-sym-row:nth-child(2) .insp-chip:nth-child(2)");
  const inspCheck = await page.evaluate((id) => {
    const c = window.__MANIFOLD__.engine.document().cards[id];
    return { count: c.count, massRollup: c.model?.symbols?.mass?.rollup ?? null };
  }, authored.id);
  assert.equal(inspCheck.count, 2, "Card Inspector Installed + should increment count to 2");
  assert.equal(inspCheck.massRollup, "sum", "Card Inspector Rollup chip should toggle mass rollup to sum");
  await page.keyboard.press("Escape");

  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join("; ")}`);

  console.log("web/tests/e2e.mjs: ok (Chromium + WASM Lunar Base, Actuator Nm, Diagnostics, Smart Spawn, Sweep kW, Canonical JSON & Sequence Integration verified)");
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
