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
const outDir = path.resolve(repoRoot, "docs/images");
const manifoldBin = path.resolve(repoRoot, "target/debug/manifold");
const viteBin = path.resolve(webDir, "node_modules/.bin/vite");

const scratchRoot =
  process.env.CAPTURE_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "manifold-readme-media-"));
fs.mkdirSync(scratchRoot, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

const onlyMedia = process.env.ONLY_MEDIA
  ? new Set(process.env.ONLY_MEDIA.split(",").map((s) => s.trim()).filter(Boolean))
  : null;
const shouldCapture = (name) => !onlyMedia || onlyMedia.has(name);

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHttp(url, headers = {}, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return;
    } catch {
      /* waiting */
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class FrameRecorder {
  constructor(name) {
    this.name = name;
    this.dir = path.join(scratchRoot, name);
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.count = 0;
  }

  framePath(idx) {
    return path.join(this.dir, `frame_${String(idx).padStart(4, "0")}.png`);
  }

  async snap(page, holdFrames = 1) {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const first = this.framePath(this.count++);
    await page.screenshot({ path: first });
    for (let i = 1; i < holdFrames; i++) {
      fs.copyFileSync(first, this.framePath(this.count++));
    }
    return first;
  }

  async snapLive(page, frames, stepMs = 33) {
    let last = null;
    for (let i = 0; i < frames; i++) {
      if (i > 0 && stepMs > 0) {
        await sleep(stepMs);
      }
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      last = this.framePath(this.count++);
      await page.screenshot({ path: last });
    }
    return last;
  }

  encodeGif(outputPath, maxColors = 128) {
    const palettePath = path.join(this.dir, "palette.png");
    const inputPattern = path.join(this.dir, "frame_%04d.png");
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-framerate",
        String(FPS),
        "-i",
        inputPattern,
        "-vf",
        `palettegen=max_colors=${maxColors}:stats_mode=diff`,
        palettePath,
      ],
      { stdio: "pipe" },
    );
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-framerate",
        String(FPS),
        "-i",
        inputPattern,
        "-i",
        palettePath,
        "-lavfi",
        "paletteuse=dither=none:diff_mode=rectangle",
        outputPath,
      ],
      { stdio: "pipe" },
    );
    const size = fs.statSync(outputPath).size;
    // If over 3.20 MB, re-encode with tighter palette (min 64 colors)
    if (size > 3_200_000 && maxColors > 64) {
      return this.encodeGif(outputPath, Math.max(64, Math.floor(maxColors * 0.75)));
    }
    return { size, frames: this.count, maxColors };
  }
}

async function ensureFontsReady(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled([
      document.fonts.load('600 13px "Inter Variable"'),
      document.fonts.load('500 11px "Inter Variable"'),
      document.fonts.load('600 12px "JetBrains Mono Variable"'),
      document.fonts.load('400 12px "JetBrains Mono Variable"'),
    ]);
    await document.fonts.ready;
    window.__MANIFOLD__?.refreshFromEngine();
  });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

async function getCardScreenRect(page, cardId) {
  return page.evaluate((id) => {
    const doc = window.__MANIFOLD__.engine.document();
    const card = doc.cards[id];
    if (!card) return null;
    // Inspect camera indirectly via canvas fit or compute from DOM/canvas
    // We can read hitRegions or zoom; let's probe via a tiny helper if needed,
    // or click via known bounds when zoomed. Wait: let's check if we can get screen coords
    // by reading the zoom button + bounding box of all cards!
    const allCards = Object.values(doc.cards);
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const c of allCards) {
      minX = Math.min(minX, c.bounds.x);
      minY = Math.min(minY, c.bounds.y);
      maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
      maxY = Math.max(maxY, c.bounds.y + c.bounds.height);
    }
    return { card: card.bounds, worldBounds: { minX, minY, maxX, maxY } };
  }, cardId);
}

/**
 * Clicks a card by world coordinates assuming fitCameraToCards() was called.
 */
async function computeScreenPosAfterFit(page, worldX, worldY) {
  return page.evaluate(
    ({ wx, wy }) => {
      const zoomText = document.getElementById("btn-zoom")?.textContent || "100%";
      const zoom = parseFloat(zoomText) / 100 || 1;
      const doc = window.__MANIFOLD__.engine.document();
      const cards = Object.values(doc.cards);
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const c of cards) {
        minX = Math.min(minX, c.bounds.x);
        minY = Math.min(minY, c.bounds.y);
        maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
        maxY = Math.max(maxY, c.bounds.y + c.bounds.height);
      }
      const canvas = document.getElementById("canvas");
      const cx = canvas.clientWidth / 2 - ((minX + maxX) / 2) * zoom;
      const cy = canvas.clientHeight / 2 - ((minY + maxY) / 2) * zoom;
      return { x: cx + wx * zoom, y: cy + wy * zoom, zoom };
    },
    { wx: worldX, wy: worldY },
  );
}

const vitePort = 4800 + Math.floor(Math.random() * 200);
const viteUrl = `http://127.0.0.1:${vitePort}/`;
const vite = spawn(viteBin, ["--port", String(vitePort), "--host", "127.0.0.1"], {
  cwd: webDir,
  stdio: ["ignore", "pipe", "pipe"],
});

let browser;
const report = {};

try {
  await waitForHttp(viteUrl);
  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
    (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  browser = await chromium.launch({ headless: true, executablePath });

  // =========================================================================
  // 1. docs/images/hero-canvas.png (1280x720 @ 2x HiDPI)
  // =========================================================================
  if (shouldCapture("hero-canvas.png")) {
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 2,
    });
    await page.goto(viteUrl, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__MANIFOLD__));
    await ensureFontsReady(page);

    // Load Actuator Drive (6 Cards) — fills ~75% of canvas cleanly with live ± uncertainties,
    // inline CSV catalog, and real engineering tension (2/3 gates: thermal FAIL, inverter & gearbox PASS)
    await page.click("#btn-menu");
    await page.click("#btn-actuator");
    await page.waitForFunction(
      () => document.getElementById("doc-name")?.textContent === "actuator-drive",
    );
    await page.keyboard.press("f");
    await page.waitForTimeout(150);

    // Select thermal card by clicking its header (y + 14, NOT the tab strip at y + 40!)
    // and open live sweep plot so the dashed 125°C gate line is visible
    const thermalRect = await getCardScreenRect(page, "thermal");
    const pos = await computeScreenPosAfterFit(
      page,
      thermalRect.card.x + thermalRect.card.width * 0.5,
      thermalRect.card.y + 14,
    );
    await page.mouse.click(pos.x, pos.y);
    await page.keyboard.press("p");
    await page.waitForTimeout(150);
    // Deselect card so floating selection bar doesn't clutter the hero screenshot, then fit all
    await page.mouse.click(20, 620);
    await page.keyboard.press("f");
    await page.waitForTimeout(200);

    const heroPath = path.join(outDir, "hero-canvas.png");
    await page.screenshot({ path: heroPath });
    report["hero-canvas.png"] = {
      size: fs.statSync(heroPath).size,
      resolution: `${WIDTH * 2}x${HEIGHT * 2} (2x HiDPI of ${WIDTH}x${HEIGHT})`,
    };
    await page.close();
  }

  // =========================================================================
  // 2. docs/images/semantic-zoom-organize.gif (1280x720, 30 fps)
  // =========================================================================
  if (shouldCapture("semantic-zoom-organize.gif")) {
    const rec = new FrameRecorder("semantic-zoom-organize");
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
    });
    await page.goto(viteUrl, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__MANIFOLD__));
    await ensureFontsReady(page);

    // Load Full Outpost (22 Cards)
    await page.click("#btn-menu");
    await page.click("#btn-outpost");
    await page.waitForFunction(
      () => Object.keys(window.__MANIFOLD__.engine.document().cards).length === 22,
    );
    await page.waitForTimeout(200);

    // Scramble several cards so the graph looks visibly messy before Organize
    await page.evaluate(() => {
      const eng = window.__MANIFOLD__.engine;
      const doc = eng.document();
      const ids = Object.keys(doc.cards).sort();
      const offsets = [
        [240, 290],
        [-180, 340],
        [320, -180],
        [-260, 210],
        [190, 260],
        [-310, -150],
        [280, -240],
        [-210, 270],
        [350, 160],
        [-290, -220],
        [170, -260],
        [-160, 310],
      ];
      const moves = [];
      for (let i = 0; i < offsets.length && i < ids.length; i++) {
        const c = doc.cards[ids[i]];
        const [dx, dy] = offsets[i];
        moves.push({
          cardId: c.id,
          x: c.bounds.x + dx,
          y: c.bounds.y + dy,
        });
      }
      eng.dispatch({
        expectedRevision: eng.revision(),
        summary: "Scramble layout for organize demo",
        commands: [{ op: "moveCards", moves }],
      });
      window.__MANIFOLD__.refreshFromEngine();
    });
    await page.keyboard.press("f");
    await page.waitForTimeout(150);
    await rec.snap(page, 21); // Hold visibly scrambled graph (~0.70s)

    // Click Organize -> Sugiyama snaps all 22 cards into clean left-to-right flow with 220ms eased glide
    await page.click("#btn-organize");
    await rec.snapLive(page, 10); // Capture smooth 220ms camera glide
    await rec.snap(page, 24); // Hold organized view (~0.80s)

    // Compute world center of organized outpost for smooth semantic zoom LOD 0 -> LOD 1 -> LOD 2
    const zoomInfo = await page.evaluate(() => {
      const doc = window.__MANIFOLD__.engine.document();
      const cards = Object.values(doc.cards);
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const c of cards) {
        minX = Math.min(minX, c.bounds.x);
        minY = Math.min(minY, c.bounds.y);
        maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
        maxY = Math.max(maxY, c.bounds.y + c.bounds.height);
      }
      const startZoom = parseFloat(document.getElementById("btn-zoom")?.textContent || "50") / 100 || 0.5;
      return {
        cx: (minX + maxX) / 2,
        cy: (minY + maxY) / 2,
        startZoom,
      };
    });

    const zHigh = Math.max(zoomInfo.startZoom, 0.72);
    const zLow = 0.24;

    // Show crisp LOD 0 detail briefly (~0.70s) before the continuous zoom-out
    await page.evaluate(
      ({ z, cx, cy }) => window.__MANIFOLD__.setZoom(z, { x: cx, y: cy }),
      { z: zHigh, cx: zoomInfo.cx, cy: zoomInfo.cy },
    );
    await rec.snap(page, 21);

    // Smooth 36-frame cubic-eased continuous zoom from LOD 0 -> LOD 1 -> LOD 2 (~1.20s)
    for (let i = 1; i <= 36; i++) {
      const ease = easeInOutCubic(i / 36);
      const z = zHigh * Math.pow(zLow / zHigh, ease);
      await page.evaluate(
        ({ z, cx, cy }) => window.__MANIFOLD__.setZoom(z, { x: cx, y: cy }),
        { z, cx: zoomInfo.cx, cy: zoomInfo.cy },
      );
      await rec.snap(page, 1);
    }
    await rec.snap(page, 45); // Hold LOD 2 subsystem blocks cleanly (~1.50s)

    const gifPath = path.join(outDir, "semantic-zoom-organize.gif");
    report["semantic-zoom-organize.gif"] = rec.encodeGif(gifPath, 128);
    await page.close();
  }

  // =========================================================================
  // 3. docs/images/live-cases-and-pareto.gif (1280x720, 30 fps)
  // =========================================================================
  if (shouldCapture("live-cases-and-pareto.gif")) {
    const rec = new FrameRecorder("live-cases-and-pareto");
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
    });
    await page.goto(viteUrl, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__MANIFOLD__));
    await ensureFontsReady(page);
    await page.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "2/2 gates",
    );
    await page.waitForTimeout(150);

    // 1. Nominal Lunar Day (2/2 gates PASS, ~0.70s)
    await rec.snap(page, 21);

    // 2. 336h Night + Reactor-Out (1/2 gates FAIL, ~0.90s with live gate-flip ripple)
    await page.click('button[data-case-id="night-n1"]');
    await page.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "1/2 gates",
    );
    await rec.snapLive(page, 12);
    await rec.snap(page, 15);

    // 3. Open 4-Tab Explore Drawer — Tab 1: Frontier (~1.00s with hover preview)
    await page.click("#btn-explore");
    await page.waitForFunction(
      () => !document.getElementById("pareto-popover")?.classList.contains("hidden"),
    );
    await page.waitForTimeout(120);
    await rec.snap(page, 14);

    const cardIndices = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("#pareto-popover .pareto-card")).map((el) =>
        Number(el.getAttribute("data-idx")),
      );
    });
    assert.ok(cardIndices.length >= 2, `Expected multi-point Pareto frontier, got ${cardIndices.length}`);

    // Briefly preview a passing frontier candidate
    const highMarginIdx = cardIndices[cardIndices.length - 1];
    await page.hover(`#pareto-popover .pareto-card[data-idx="${highMarginIdx}"]`);
    await page.waitForTimeout(80);
    await rec.snap(page, 16);

    // 4. Tab 2: 2D Map (~0.70s hold + ~1.07s smooth 32-frame continuous crosshair drag + ~0.60s hold)
    await page.click('#pareto-popover .explore-tabs [data-tab="map2d"]');
    await page.waitForSelector("#map2d-canvas");
    await page.waitForTimeout(120);
    await rec.snap(page, 21);

    // Drag diagonally from deep-red infeasible corner across the 0% iso-contour into the green feasible island
    const mapBox = await page.locator("#map2d-canvas").boundingBox();
    assert.ok(mapBox, "Expected #map2d-canvas bounding box");
    const toClient = (tx, ty) => ({
      x: mapBox.x + ((34 + tx * 254) / 296) * mapBox.width,
      y: mapBox.y + ((8 + (1 - ty) * 140) / 170) * mapBox.height,
    });
    const pStart = toClient(0.22, 0.28);
    const pEnd = toClient(0.72, 0.86);

    await page.mouse.move(pStart.x, pStart.y);
    await page.mouse.down();
    const dragSteps = 31;
    for (let i = 0; i <= dragSteps; i++) {
      const ease = easeInOutCubic(i / dragSteps);
      await page.mouse.move(
        pStart.x + (pEnd.x - pStart.x) * ease,
        pStart.y + (pEnd.y - pStart.y) * ease,
      );
      await rec.snap(page, 1);
    }
    await page.mouse.up();
    await rec.snap(page, 18);

    // 5. Tab 3: Stress (~1.20s) — hover top adversarial corners watching canvas highlight failure
    await page.click('#pareto-popover .explore-tabs [data-tab="stress"]');
    await page.waitForSelector("#pareto-popover .stress-card");
    await page.waitForTimeout(100);
    await rec.snap(page, 6);

    await page.hover('#pareto-popover .stress-card[data-sidx="0"]');
    await page.waitForTimeout(80);
    await rec.snap(page, 15);

    const hasExtreme = (await page.locator('#pareto-popover .stress-card[data-sidx="2"]').count()) > 0;
    if (hasExtreme) {
      await page.hover('#pareto-popover .stress-card[data-sidx="2"]');
      await page.waitForTimeout(80);
      await rec.snap(page, 15);
    }

    // 6. Switch back to Frontier & adopt High-Margin passing candidate -> clean 2/2 gates PASS (~1.10s)
    await page.click('#pareto-popover .explore-tabs [data-tab="pareto"]');
    await page.waitForSelector(`#pareto-popover .pareto-card[data-idx="${highMarginIdx}"]`);
    await page.hover(`#pareto-popover .pareto-card[data-idx="${highMarginIdx}"]`);
    await page.waitForTimeout(80);
    await rec.snap(page, 8);

    await page.click("#pareto-adopt");
    await page.waitForFunction(
      () => document.getElementById("pareto-popover")?.classList.contains("hidden"),
    );
    await page.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "2/2 gates",
    );
    await page.keyboard.press("f");
    await rec.snapLive(page, 12);
    await rec.snap(page, 21);

    const gifPath = path.join(outDir, "live-cases-and-pareto.gif");
    report["live-cases-and-pareto.gif"] = rec.encodeGif(gifPath, 128);
    await page.close();
  }

  // =========================================================================
  // 4. docs/images/malleable-primitives-live.gif (1280x720, 30 fps)
  // =========================================================================
  if (shouldCapture("malleable-primitives-live.gif")) {
    const rec = new FrameRecorder("malleable-primitives-live");
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
    });
    await page.goto(viteUrl, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__MANIFOLD__));
    await ensureFontsReady(page);

    // Load Actuator Drive (6 Cards)
    await page.click("#btn-menu");
    await page.click("#btn-actuator");
    await page.waitForFunction(
      () => document.getElementById("doc-name")?.textContent === "actuator-drive",
    );
    await page.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "2/3 gates",
    );
    await page.keyboard.press("f");
    await page.waitForTimeout(150);

    // Select thermal card by clicking its header (y + 14) and open live sweep plot (P)
    const thermalRect = await getCardScreenRect(page, "thermal");
    const thermalHeader = await computeScreenPosAfterFit(
      page,
      thermalRect.card.x + thermalRect.card.width * 0.5,
      thermalRect.card.y + 14,
    );
    await page.mouse.click(thermalHeader.x, thermalHeader.y);
    await page.keyboard.press("p");
    await page.waitForTimeout(120);
    // Deselect so floating selection bar doesn't overlap, then fit all
    await page.mouse.click(20, 620);
    await page.keyboard.press("f");
    await page.waitForTimeout(150);

    // Hold baseline STD-FET FAIL with sweep plot open & Bottleneck Radar glowing (~0.80s)
    await rec.snap(page, 24);

    // Click Bottleneck Radar chip -> smooth 220ms camera glide straight to the failing thermal gate
    const hasBottleneck = await page.evaluate(
      () => !document.getElementById("status-bottleneck")?.classList.contains("hidden"),
    );
    if (hasBottleneck) {
      await page.click("#status-bottleneck");
      await rec.snapLive(page, 10);
      await rec.snap(page, 12);
      await page.keyboard.press("f");
      await rec.snapLive(page, 10);
    }

    // Switch Case -> PRO-GaN Upgrade (PASS: 3/3 gates, ~0.80s)
    await page.click('button[data-case-id="pro-gan"]');
    await page.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "3/3 gates",
    );
    await rec.snapLive(page, 10);
    await rec.snap(page, 14);

    // Switch Case -> ULTRA-SiC Peak (PASS: 3/3 gates, ~0.70s)
    await page.click('button[data-case-id="ultra-sic"]');
    await page.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "3/3 gates",
    );
    await rec.snapLive(page, 8);
    await rec.snap(page, 13);

    // Switch back to STD-FET (Baseline, ~0.50s) and smoothly drag-scrub the sweep plot on thermal card
    await page.click('button[data-case-id="nominal"]');
    await page.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "2/3 gates",
    );
    await rec.snap(page, 15);

    // Compute exact screen location of the sweep plot area at bottom of `thermal` card
    // Thermal card has 5 equation lines + header (~186px) + plot height (~88px) -> plot center is near y + 225
    const plotLeft = await computeScreenPosAfterFit(
      page,
      thermalRect.card.x + 28,
      thermalRect.card.y + 225,
    );
    const plotRight = await computeScreenPosAfterFit(
      page,
      thermalRect.card.x + thermalRect.card.width - 20,
      thermalRect.card.y + 225,
    );

    // Smooth 36-frame continuous R_th drag-scrub from right (high R_th / FAIL) to left (low R_th / PASS) (~1.20s)
    const steps = 35;
    await page.mouse.move(plotRight.x, plotRight.y);
    await page.mouse.down();
    for (let i = 0; i <= steps; i++) {
      const ease = easeInOutCubic(i / steps);
      const mx = plotRight.x + (plotLeft.x - plotRight.x) * ease;
      await page.mouse.move(mx, plotRight.y);
      await rec.snap(page, 1);
    }
    // Hold PASS (~1.00s) with live fiber-optic signal rail animation
    await rec.snapLive(page, 12);
    await page.mouse.up();
    await page.waitForTimeout(80);
    await rec.snap(page, 18);

    const gifPath = path.join(outDir, "malleable-primitives-live.gif");
    report["malleable-primitives-live.gif"] = rec.encodeGif(gifPath, 128);
    await page.close();
  }

  // =========================================================================
  // 5. docs/images/agent-coengineering-live.gif (1280x720, 30 fps)
  // =========================================================================
  if (shouldCapture("agent-coengineering-live.gif")) {
    assert.ok(fs.existsSync(manifoldBin), `Build manifold CLI first: ${manifoldBin}`);
    const rec = new FrameRecorder("agent-coengineering-live");

    // Step A: Export Lunar Base in `night-n1` (1/2 gates FAIL) as a real `.manifold` archive
    const seedPage = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    await seedPage.goto(viteUrl, { waitUntil: "networkidle" });
    await seedPage.waitForFunction(() => Boolean(window.__MANIFOLD__));
    await seedPage.click('button[data-case-id="night-n1"]');
    await seedPage.waitForFunction(
      () => document.getElementById("status-gates")?.textContent === "1/2 gates",
    );
    const { archiveBytes, fspCard, rev } = await seedPage.evaluate(() => {
      const eng = window.__MANIFOLD__.engine;
      const doc = eng.document();
      return {
        archiveBytes: Array.from(eng.saveArchive()),
        fspCard: doc.cards.fsp,
        rev: eng.revision(),
      };
    });
    await seedPage.close();

    const wsFile = path.join(scratchRoot, "lunar-coeng.manifold");
    fs.writeFileSync(wsFile, Buffer.from(archiveBytes));

    // Step B: Launch real `manifold serve` (`manifoldd`) on that `.manifold` workspace
    const daemonPort = 7900 + Math.floor(Math.random() * 200);
    const daemonToken = "readme-capture-session-token";
    const daemonUrl = `http://127.0.0.1:${daemonPort}`;
    const daemon = spawn(
      manifoldBin,
      ["serve", wsFile, "--port", String(daemonPort), "--token", daemonToken],
      { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
    );

    try {
      await waitForHttp(`${daemonUrl}/api/state`, { Authorization: `Bearer ${daemonToken}` });

      const page = await browser.newPage({
        viewport: { width: WIDTH, height: HEIGHT },
        deviceScaleFactor: 1,
      });
      const coengUrl = `${viteUrl}?daemon=${encodeURIComponent(daemonUrl)}&token=${encodeURIComponent(daemonToken)}`;
      await page.goto(coengUrl, { waitUntil: "networkidle" });
      await page.waitForFunction(() => Boolean(window.__MANIFOLD__));
      await ensureFontsReady(page);
      await page.waitForFunction(
        () => !document.getElementById("daemon-beacon")?.classList.contains("hidden"),
        { timeout: 10000 },
      );
      await page.waitForFunction(
        () => document.getElementById("status-gates")?.textContent === "1/2 gates",
        { timeout: 10000 },
      );
      await page.keyboard.press("f");
      await page.waitForTimeout(180);

      // Hold failing night-n1 baseline with Live daemon beacon (~0.80s)
      await rec.snap(page, 24);

      // Step C: External MCP agent submits a live Proposal via `manifold mcp` -> `prepare_edit`
      const mcpReq = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "prepare_edit",
          arguments: {
            batch: {
              expectedRevision: rev,
              summary: "Uprate Kilopower FSP to 12 kWe for 336h Night N-1 margin",
              commands: [
                {
                  op: "setActiveTab",
                  cardId: "fsp",
                  tabId: "fsp-12",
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

      // Wait for Proposal Diff rail to open on the right and auto-pan canvas unobstructed (~1.10s)
      await page.waitForFunction(
        () => !document.getElementById("proposal-bar")?.classList.contains("hidden"),
        { timeout: 10000 },
      );
      await page.waitForTimeout(180);
      await rec.snap(page, 33);

      // Click Preview -> capture 24 live frames so signal rails + FAIL -> PASS preview animate smoothly (~0.80s + brief hold)
      await page.click("#btn-preview-proposal");
      await page.waitForFunction(
        () => document.getElementById("btn-preview-proposal")?.textContent === "Exit Preview",
        { timeout: 10000 },
      );
      await rec.snapLive(page, 24);
      await rec.snap(page, 12);

      // Click Apply -> human accepts proposal, capture 24 live frames + hold (~1.20s on 2/2 gates PASS)
      await page.click("#btn-apply-proposal");
      await page.waitForFunction(
        () => document.getElementById("proposal-bar")?.classList.contains("hidden"),
        { timeout: 10000 },
      );
      await page.waitForFunction(
        () => document.getElementById("status-gates")?.textContent === "2/2 gates",
        { timeout: 10000 },
      );
      await page.keyboard.press("f");
      await rec.snapLive(page, 24);
      await rec.snap(page, 18);

      const gifPath = path.join(outDir, "agent-coengineering-live.gif");
      report["agent-coengineering-live.gif"] = rec.encodeGif(gifPath, 128);
      await page.close();
    } finally {
      daemon.kill("SIGTERM");
    }
  }

  console.log("Captured README media:");
  for (const [name, info] of Object.entries(report)) {
    const kb = (info.size / 1024).toFixed(1);
    console.log(`  - ${name}: ${kb} KB`, info);
  }
} finally {
  if (browser) await browser.close();
  vite.kill("SIGTERM");
}
