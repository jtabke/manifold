/** Plots from Python, code review and editing, and exploring a slow model. */
import { expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";

const folder = mkdtempSync(join(tmpdir(), "manifold-python-review-"));
const pack = join(folder, "pack.py");
writeFileSync(
  pack,
  `"""Pack."""
def evaluate(current: "A" = 60, cooling: "W/K [2, 20]" = 6) -> {"peak": "°C <= 60"}:
    heat = current**2 * 0.01
    time = list(range(30))
    return {
        "peak": 25 + heat / cooling,
        "warm-up": {"time (min)": time, "pack": [25 + heat / cooling * t / 29 for t in time]},
        "map": [[x + y for x in range(6)] for y in range(4)],
        "parts": {"name": ["cell", "case"], "count": [20, 1]},
    }
`,
);
writeFileSync(
  join(folder, "slow.py"),
  `"""Slow."""
import time
def evaluate(load: "[10, 60]" = 30, depth: "[20, 80]" = 50, wait: "[0, 9]" = 0, progress=None) -> {"stress": "<= 90", "mass": "<= 12"}:
    for i in range(10):
        time.sleep(0.004 + (wait > 8) * 0.6)
        progress((i + 1) / 10)
    return {"stress": 100 * load / depth, "mass": 0.2 * depth}
`,
);
writeFileSync(
  join(folder, "hybrid.py"),
  `"""Hybrid."""
import time
def evaluate(load: "[10, 60]" = 30, depth: "[20, 80]" = 50) -> {"stress": "<= 90"}:
    time.sleep(0.045)
    return {"stress": 100 * load / depth + 2.5}
def evaluate_fast(load: "[10, 60]" = 30, depth: "[20, 80]" = 50) -> {"stress": "<= 90"}:
    return {"stress": 100 * load / depth}
`,
);
const server = spawn(
  process.env.PYTHON || "python3",
  ["server.py", "--port", "0", "--models", folder],
  {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    stdio: ["ignore", "pipe", "ignore"],
  },
);
try {
  const url = await new Promise((resolve, reject) => {
    server.once("close", () => reject(Error("The canvas server stopped.")));
    createInterface({ input: server.stdout }).on("line", (line) => {
      const found = /Manifold canvas: (\S+)/.exec(line);
      if (found) resolve(found[1]);
    });
  });
  const shots = process.env.MANIFOLD_PYTHON_SHOTS;
  await withCanvasBrowser(async (browser) => {
    const start = async (name) => {
      const opened = await openCanvasPage(browser, {
        viewport: { width: 1600, height: 1000 },
        url,
      });
      const { page } = opened;
      await page.getByRole("button", { name: "Insert", exact: true }).click();
      await page.getByRole("button", { name: "Python model…" }).click();
      await page.locator(".sap-item", { hasText: name }).click();
      const block = page.locator("[data-python-model]");
      return { ...opened, block, says: block.locator("[data-python-say]") };
    };
    const edit = async (page, name, text) => {
      const row = page
        .locator('.er-region[data-kind="quantity"]')
        .filter({ hasText: name })
        .first();
      await row.locator(".er-math, math").first().dblclick();
      const editor = page.locator(".er-region.is-editing textarea");
      await editor.fill(text);
      await editor.press("Escape");
    };

    {
      const { page, errors, block, says } = await start("Pack");
      const peak = block.locator('[data-python-port="peak"]');
      // The person can read the code before it runs.
      await block.locator("[data-python-code-toggle]").click();
      await expect(block.locator("[data-python-code]")).toContainText(
        "heat = current**2 * 0.01",
      );
      await expect(block.locator('[data-line="added"]')).toHaveCount(0);
      await block.locator("[data-python-code-toggle]").click();
      await block.locator("[data-python-run]").click();
      await expect(says).toContainText("Live.");
      await expect(peak.locator("b")).toHaveText("31 °C");

      // What is not a number is shown: lines, a map and a table.
      const warm = block.locator('[data-python-shown="warm-up"]');
      await expect(warm.locator("svg path")).toHaveCount(1);
      await expect(
        block.locator('[data-python-shown="map"] canvas'),
      ).toHaveCount(1);
      await expect(
        block.locator('[data-python-shown="parts"] tbody tr'),
      ).toHaveCount(2);
      // It follows the inputs, and becomes ordinary canvas data on request.
      const before = await warm.locator("svg").textContent();
      await edit(page, "current", "current = 90 A");
      await expect(peak.locator("b")).toHaveText("38.5 °C");
      await expect
        .poll(() => warm.locator("svg").textContent())
        .not.toBe(before);
      await warm.getByRole("button", { name: "Add to canvas" }).click();
      await expect(
        page.locator(".er-region", { hasText: "time (min)" }),
      ).not.toHaveCount(0);

      // Changed code is shown as a change, invalidates stale green checks, and shows "was" after Run.
      writeFileSync(pack, readFileSync(pack, "utf8").replace("0.01", "0.02"));
      await expect(says).toContainText("pack.py changed");
      await expect(block.locator('[data-line="removed"]')).toContainText(
        "0.01",
      );
      await expect(block.locator('[data-line="added"]')).toContainText("0.02");
      // Stale results and green checks must disappear until the new code is run.
      await expect(peak.locator("b")).toHaveText("–");
      await expect(
        page.locator('.er-region[data-kind="constraint"][data-pass="true"]'),
      ).toHaveCount(0);
      if (shots) await page.screenshot({ path: `${shots}/review-diff.png` });
      await block.locator("[data-python-run]").click();
      await expect(peak.locator("b")).toHaveText("52 °C");
      await expect(peak).toContainText("was 38.5 °C");

      // Editing here refuses broken code, then saves, approves and runs.
      await block.locator("[data-python-code-toggle]").click();
      await block.locator("[data-python-edit]").click();
      const code = block.getByRole("textbox", { name: "Edit pack.py" });
      const text = await code.inputValue();
      await code.fill("def evaluate(:");
      await block.getByRole("button", { name: "Save and run" }).click();
      await expect(block.getByRole("alert")).toContainText("Not saved");
      expect(readFileSync(pack, "utf8")).toBe(text);
      await code.fill(text.replace("0.02", "0.03"));
      await block.getByRole("button", { name: "Save and run" }).click();
      await expect(peak.locator("b")).toHaveText("65.5 °C");
      expect(readFileSync(pack, "utf8")).toContain("0.03");
      expect(errors).toEqual([]);
    }

    {
      const { page, errors, block, says } = await start("Slow");
      const stress = block.locator('[data-python-port="stress"] b');
      await block.locator("[data-python-run]").click();
      await expect(says).toContainText("Reruns when an input changes");
      await expect(stress).toHaveText("60");

      // The approximation answers at once, says so, and a real run confirms it.
      await block.locator("[data-python-fit]").click();
      await expect(says).toContainText("Learning the model");
      await expect(says).toContainText("Confirmed by a real run", {
        timeout: 40000,
      });
      // Values already on the canvas stay exactly what the real run gave.
      await expect(stress).toHaveText("60");
      await expect(block.locator("progress")).toHaveCount(0);
      const slider = page.getByRole("slider", { name: "Vary load" });
      await page
        .locator('.er-region[data-kind="quantity"]')
        .filter({ hasText: "load" })
        .first()
        .locator("math")
        .first()
        .click();
      await page.getByRole("button", { name: "Vary", exact: true }).click();
      const track = await slider.boundingBox();
      const y = track.y + track.height / 2;
      await page.mouse.move(track.x + track.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(track.x + track.width * 0.65, y, { steps: 8 });
      await expect(says).toContainText("Approximate, usually within");
      await expect(page.locator("[data-system-health]")).toContainText("≈");
      await expect(block.locator("progress")).toHaveCount(0);
      const value = async (port) =>
        parseFloat(
          await block.locator(`[data-python-port="${port}"] b`).innerText(),
        );
      const load = await value("load");
      expect(load).toBeGreaterThan(31);
      expect(Math.abs((await value("stress")) - 2 * load)).toBeLessThan(4);
      if (shots) await page.screenshot({ path: `${shots}/review-fit.png` });
      await page.mouse.up();
      await page.keyboard.press("Escape");

      // A long run reports its progress and can be stopped.
      await edit(page, "wait", "wait = 9");
      await expect(says).toContainText(/Running for \d+ s/, { timeout: 8000 });
      await expect(block.locator("progress")).toHaveCount(1);
      await block.locator("[data-python-stop]").click();
      await expect(says).toContainText("Stopped.");
      await edit(page, "wait", "wait = 1");
      await expect(says).toContainText("Confirmed by a real run");
      await expect(stress).toHaveText("60");
      expect(errors).toEqual([]);
    }

    // Reloading a fresh canvas restores Slow's persisted surrogate from .manifold-cache/fits/.
    {
      const { errors, block, says } = await start("Slow");
      await block.locator("[data-python-run]").click();
      await expect(says).toContainText("Confirmed by a real run", {
        timeout: 15000,
      });
      await expect(block.locator("[data-python-fit]")).toHaveCount(0);
      expect(errors).toEqual([]);
    }

    // Paired evaluate_fast enables immediate live exploration on slow models and reports discrepancy.
    {
      const { page, errors, block, says } = await start("Hybrid");
      const stress = block.locator('[data-python-port="stress"] b');
      await block.locator("[data-python-run]").click();
      await expect(says).toContainText("Confirmed by a real run", {
        timeout: 15000,
      });
      await expect(stress).toHaveText("62.5");
      await expect(block.locator("[data-python-fidelity-gap]")).toContainText(
        "stress -2.5",
      );

      const slider = page.getByRole("slider", { name: "Vary load" });
      await page
        .locator('.er-region[data-kind="quantity"]')
        .filter({ hasText: "load" })
        .first()
        .locator("math")
        .first()
        .click();
      await page.getByRole("button", { name: "Vary", exact: true }).click();
      const track = await slider.boundingBox();
      const y = track.y + track.height / 2;
      await page.mouse.move(track.x + track.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(track.x + track.width * 0.7, y, { steps: 6 });
      await expect(says).toContainText("Fast model evaluate_fast() (≈)");
      await expect(page.locator("[data-system-health]")).toContainText("≈");
      await page.mouse.up();
      await page.keyboard.press("Escape");
      await expect(says).toContainText("Confirmed by a real run", {
        timeout: 15000,
      });
      expect(errors).toEqual([]);
    }
  });
  console.log(
    "Python review: plots, data, code changes, editing, approximation, progress and stop pass.",
  );
} finally {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
