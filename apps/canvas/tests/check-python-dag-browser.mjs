/** Multi-block Python DAG in the browser: chaining power -> thermal (waveform data)
 * -> optics, live dragging through all three blocks, duplicate auto-prefixing and Wire UI. */
import { expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";

const folder = mkdtempSync(join(tmpdir(), "manifold-python-dag-browser-"));
cpSync(
  fileURLToPath(new URL("../../../docs/examples/darpa-pod/", import.meta.url)),
  folder,
  { recursive: true },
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
  await withCanvasBrowser(async (browser) => {
    const { page, errors } = await openCanvasPage(browser, {
      viewport: { width: 1600, height: 1000 },
      url,
    });
    const insertModel = async (label) => {
      await page.getByRole("button", { name: "Insert", exact: true }).click();
      await page.getByRole("button", { name: "Python model…" }).click();
      await page
        .getByRole("option", { name: new RegExp(label) })
        .or(page.locator(".sap-item", { hasText: label }))
        .first()
        .click();
    };

    await insertModel("Pod power budget");
    await insertModel("Transient thermal network");
    await insertModel("Thermo-elastic optical defocus");

    const power = page.locator('[data-python-model="power_budget"]');
    const thermal = page.locator('[data-python-model="thermal_network"]');
    const optics = page.locator('[data-python-model="optics_defocus"]');

    // Data port duty_profile is auto-wired from power_budget to thermal_network.
    await expect(
      thermal.locator('[data-python-data-in="duty_profile"]'),
    ).toContainText("Pod power budget");

    // Approve and run all three blocks in order; downstream results come alive.
    await power.locator("[data-python-run]").click();
    await expect(power.locator("[data-python-say]")).toContainText("Live.");
    await thermal.locator("[data-python-run]").click();
    await expect(thermal.locator("[data-python-say]")).toContainText("Live.");
    await optics.locator("[data-python-run]").click();
    await expect(optics.locator("[data-python-say]")).toContainText("Live.");

    const spotBefore = parseFloat(
      await optics.locator('[data-python-port="spot_rms_um"] b').innerText(),
    );
    expect(spotBefore).toBeGreaterThan(0);
    expect(spotBefore).toBeLessThan(15);

    // Editing upstream duty updates all 3 blocks (including waveform -> thermal -> optics) live.
    const dutyRow = page
      .locator('.er-region[data-kind="quantity"]')
      .filter({ hasText: "0.45" })
      .first();
    await dutyRow.locator(".er-math, math").first().dblclick();
    const editor = page.locator(".er-region.is-editing textarea");
    await editor.fill("duty = 0.85");
    await editor.press("Escape");
    await expect
      .poll(async () =>
        parseFloat(
          await optics
            .locator('[data-python-port="spot_rms_um"] b')
            .innerText(),
        ),
      )
      .toBeGreaterThan(spotBefore);

    // Inserting a second copy of optics_defocus auto-prefixes cleanly and can be wired in the UI.
    await insertModel("Thermo-elastic optical defocus");
    const opticsCards = page.locator('[data-python-model="optics_defocus"]');
    await expect(opticsCards).toHaveCount(2);
    const second = opticsCards.nth(1);
    await second.locator("[data-python-wire-toggle]").click();
    await second
      .getByLabel("Source for t_optics")
      .selectOption({ label: "t_peak" });
    await expect(second.locator('[data-python-port="t_optics"]')).toContainText(
      "t_optics ← t_peak",
    );

    // Physics validity regime: nominal f_number=2 is valid; f_number=1 breaches paraxial regime.
    const primary = opticsCards.first();
    await expect(primary.locator('[data-python-regime="ok"]')).toContainText(
      "linear_cte",
    );
    await primary.locator('[data-python-port="f_number"] button').click();
    const fNumRow = page.locator(
      '.er-region[data-kind="quantity"].is-selected',
    );
    await fNumRow.locator(".er-math, math").first().dblclick();
    await editor.fill("f_number = 1.0");
    await editor.press("Escape");
    await expect(
      primary.locator('[data-python-regime="breached"]'),
    ).toContainText("paraxial");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(primary.locator('[data-python-regime="ok"]')).toBeVisible();

    // Bench CSV comparison runs the approved model across measured test points.
    const benchCsv = readFileSync(join(folder, "bench_optics.csv"), "utf8");
    await page.getByLabel("Import CSV file").setInputFiles({
      name: "bench_optics.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(benchCsv),
    });
    await primary.locator("[data-python-bench-toggle]").click();
    await primary.locator("[data-python-bench-run]").click();
    await expect(primary.locator("[data-python-bench-results]")).toContainText(
      "5 bench rows",
    );
    await expect(primary.locator("[data-python-bench-results]")).toContainText(
      "RMSE",
    );
    expect(errors).toEqual([]);
  });
  console.log(
    "Python DAG browser: 3-block scalar + waveform chaining, live updates, duplicate auto-prefixing and Wire UI pass.",
  );

  // Opening a Git-native project folder (--project) auto-loads manifold.msys and its Python blocks.
  const projectServer = spawn(
    process.env.PYTHON || "python3",
    ["server.py", "--port", "0", "--project", folder],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  try {
    const projectUrl = await new Promise((resolve, reject) => {
      projectServer.once("close", () =>
        reject(Error("The project canvas server stopped.")),
      );
      createInterface({ input: projectServer.stdout }).on("line", (line) => {
        const found = /Manifold canvas: (\S+)/.exec(line);
        if (found) resolve(found[1]);
      });
    });
    await withCanvasBrowser(async (browser) => {
      const { page, errors } = await openCanvasPage(browser, {
        viewport: { width: 1600, height: 1000 },
        url: projectUrl,
      });
      await expect(
        page.locator('[data-python-model="power_budget"]'),
      ).toBeVisible();
      await expect(
        page.locator('[data-python-model="thermal_network"]'),
      ).toBeVisible();
      await expect(
        page.locator('[data-python-model="optics_defocus"]'),
      ).toBeVisible();
      await expect(
        page
          .locator('[data-python-model="thermal_network"]')
          .locator('[data-python-data-in="duty_profile"]'),
      ).toContainText("Pod power budget");
      // All three auto-loaded Python blocks are placed cleanly without overlapping each other.
      const boxes = await Promise.all([
        page.locator('[data-python-model="power_budget"]').boundingBox(),
        page.locator('[data-python-model="thermal_network"]').boundingBox(),
        page.locator('[data-python-model="optics_defocus"]').boundingBox(),
      ]);
      for (let i = 0; i < boxes.length; i++) {
        expect(boxes[i]).not.toBeNull();
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const overlapX =
            Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const overlapY =
            Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          expect(overlapX > 0 && overlapY > 0).toBe(false);
        }
      }
      expect(errors).toEqual([]);
    });
  } finally {
    projectServer.kill();
  }
} finally {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
