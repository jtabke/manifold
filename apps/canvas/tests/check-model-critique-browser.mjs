/** The unified solver shows model critique and flip analysis beside its solution. */
import { expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";

await withCanvasBrowser(async (browser) => {
  for (const [name, question] of [
    ["inverter-unified-solve", /passes with .*% margin/],
    ["thermal-enclosure-2d-ode", /passes with .*% margin/],
    ["evtol-multi-architecture", null],
  ]) {
    const { page, errors } = await openCanvasPage(browser, {
      viewport: { width: 1600, height: 1000 },
    });
    await page
      .getByLabel("Open workspace file", { exact: true })
      .setInputFiles(
        fileURLToPath(
          new URL(`../../../docs/examples/${name}.manifold`, import.meta.url),
        ),
      );
    const health = page.locator("[data-system-health]");
    await expect(health).toBeVisible();
    const shots = process.env.MANIFOLD_CRITIQUE_SHOTS;
    if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
    await health.click();
    const banner = page.locator("[data-model-critique]");
    if (question) {
      await expect(banner).toContainText(question);
      await expect(banner).toHaveAttribute("role", "note");
    } else {
      await expect(page.locator(".js-banner").first()).toBeVisible();
      await expect(banner).toHaveCount(0);
    }
    const flip = page.locator("[data-decision-flip]");
    await flip.locator("[data-decision-flip-run]").click();
    await expect(flip).toContainText("One assumption at a time");
    await expect(flip.locator(".js-var-row")).toHaveCount(5);
    if (question) await expect(flip).toContainText("p_loss (modelled)");
    if (shots) await page.screenshot({ path: `${shots}/${name}-solver.png` });
    expect(errors).toEqual([]);
    await page.close();
  }
});
console.log("Model critique browser checks passed.");
