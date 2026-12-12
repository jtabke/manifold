/** Shared Playwright browser selection and optional runner-owned server pooling.
 * Use managed Chromium by default, or an explicitly selected local executable.
 * An invalid override fails launch; it never silently falls back to another browser.
 */
export function browserOptions(env = process.env) {
  return env.MANIFOLD_BROWSER_EXECUTABLE
    ? { executablePath: env.MANIFOLD_BROWSER_EXECUTABLE }
    : { channel: "chromium" };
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
