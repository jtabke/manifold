/** Shared Playwright browser selection, optional runner-owned server pooling,
 * and best-effort failure screenshot/DOM diagnostics for CI debugging.
 * Use managed Chromium by default, or an explicitly selected local executable.
 * An invalid override fails launch; it never silently falls back to another browser.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

export function browserOptions(env = process.env) {
  return env.MANIFOLD_BROWSER_EXECUTABLE
    ? { executablePath: env.MANIFOLD_BROWSER_EXECUTABLE }
    : { channel: "chromium" };
}

/** Capture best-effort screenshots and page metadata for open pages when a browser test fails. */
export async function captureBrowserFailure(
  browser,
  { env = process.env, label, error } = {},
) {
  const dir = env.MANIFOLD_FAILURE_ARTIFACTS_DIR;
  if (!dir || typeof browser?.contexts !== "function") return;
  const raw =
    label || env.MANIFOLD_CHECK_NAME || basename(process.argv[1] || "browser");
  const safe = raw.replace(/[^a-zA-Z0-9._-]+/g, "_");
  try {
    await mkdir(dir, { recursive: true });
    const pages = browser
      .contexts()
      .flatMap((ctx) => ctx.pages())
      .filter((page) => !page.isClosed());
    await Promise.all(
      pages.map(async (page, idx) => {
        const prefix = join(dir, `${safe}-page-${idx + 1}`);
        try {
          await page.screenshot({ path: `${prefix}.png`, timeout: 4000 });
        } catch {
          /* Best-effort screenshot capture. */
        }
        try {
          const info = await page.evaluate(() => {
            const active = document.activeElement;
            return {
              url: location.href,
              viewport: {
                width: window.innerWidth,
                height: window.innerHeight,
              },
              activeElement: active
                ? {
                    tag: active.tagName,
                    className: active.className,
                    ariaLabel: active.getAttribute("aria-label"),
                  }
                : null,
              message:
                document.querySelector(".er-message")?.textContent?.trim() ||
                null,
            };
          });
          await writeFile(
            `${prefix}.json`,
            JSON.stringify(
              {
                ...info,
                error: error ? String(error.message || error) : undefined,
              },
              null,
              2,
            ) + "\n",
          );
        } catch {
          /* Best-effort page diagnostic dump. */
        }
      }),
    );
  } catch {
    /* Failure capture must never mask the test error. */
  }
}

/** Reuse a runner-owned Playwright BrowserServer when MANIFOLD_BROWSER_WS_ENDPOINT is set,
 * otherwise launch a standalone headless Chromium process. Calling browser.close() on a
 * connected handle closes only that test's client connection and contexts.
 */
export async function launchBrowser(
  chromium,
  { env = process.env, ...overrides } = {},
) {
  if (env.MANIFOLD_BROWSER_WS_ENDPOINT && Object.keys(overrides).length === 0) {
    return chromium.connect(env.MANIFOLD_BROWSER_WS_ENDPOINT);
  }
  return chromium.launch({
    ...browserOptions(env),
    headless: true,
    ...overrides,
  });
}
