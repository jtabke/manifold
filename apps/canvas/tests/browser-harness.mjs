/** Shared browser test harness: pooled browser launch, automatic pageerror capture,
 * workspace seeding, command palette helper, double-RAF paint, and evidence directory setup.
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import {
  captureBrowserFailure,
  launchBrowser,
} from "../../../scripts/browser.mjs";

export const STORAGE_KEY = "manifold.artifact-experiment.v1";
export const EVIDENCE_DIR = new URL(
  "../../../evidence/current/canvas/",
  import.meta.url,
);

export function baseUrl(env = process.env) {
  return env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
}

export async function ensureEvidenceDir() {
  await mkdir(EVIDENCE_DIR, { recursive: true });
  return EVIDENCE_DIR;
}

export async function openCanvasBrowser(options = {}) {
  return launchBrowser(chromium, options);
}

export async function withCanvasBrowser(fn, options = {}) {
  const browser = await openCanvasBrowser(options);
  try {
    return await fn(browser);
  } catch (error) {
    await captureBrowserFailure(browser, { error });
    throw error;
  } finally {
    await browser.close();
  }
}

export async function openCanvasPage(
  browser,
  {
    viewport = { width: 1600, height: 1100 },
    timeout = 10000,
    storage,
    url = baseUrl(),
    errors = [],
  } = {},
) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  page.on("pageerror", (error) => errors.push(error.message));
  if (storage !== undefined) {
    await page.addInitScript(
      ({ key, value }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, value);
      },
      { key: STORAGE_KEY, value: storage },
    );
  }
  if (url) await page.goto(url);
  return { context, page, errors };
}

export async function runCommand(page, name) {
  await page
    .getByRole("button", { name: "Search objects and commands", exact: true })
    .click();
  const search = page.getByLabel("Search commands", { exact: true });
  await search.fill(name);
  await page.getByRole("option", { name, exact: true }).click();
}

export async function paint(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

/** Read a Playwright Download (or Promise<Download>) over either local launch or pooled connect(). */
export async function readDownload(download, encoding) {
  const resolved = await download;
  const stream = await resolved.createReadStream();
  if (!stream) throw Error("Download failed: " + (await resolved.failure()));
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  return encoding ? buffer.toString(encoding) : buffer;
}
