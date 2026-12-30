import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "..");
const outDir = process.argv[2] || path.resolve(webDir, "dist/lookdev");
fs.mkdirSync(outDir, { recursive: true });

const port = 4500 + Math.floor(Math.random() * 300);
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
  throw new Error(`Vite did not start on ${url}`);
}

let browser;
try {
  await waitForServer();
  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
    (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({
    viewport: { width: 1360, height: 820 },
    deviceScaleFactor: 2,
  });

  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean(window.__MANIFOLD__));
  await page.waitForTimeout(250);

  // 1. Nominal Lunar Day (Schematic)
  await page.screenshot({ path: path.join(outDir, "01-nominal.png") });

  // 2. 336h Night + Reactor-Out (N-1 failure) + Margin Lens
  await page.click('button[data-case-id="night-n1"]');
  await page.keyboard.press("z"); // Margin
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, "02-night-n1-margin.png") });

  // 3. Provenance Lens + click on Power Bus card to highlight causal impact
  await page.keyboard.press("z"); // Provenance
  await page.mouse.click(520, 260);
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, "03-provenance-impact.png") });

  // 4. Compare Matrix drawer
  await page.keyboard.press("z"); // Time
  await page.keyboard.press("z"); // Schematic
  await page.click("#btn-compare");
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, "04-compare.png") });

  console.log(`Lookdev screenshots written to ${outDir}`);
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
