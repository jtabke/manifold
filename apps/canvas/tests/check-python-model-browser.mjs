/** A person adds a Python model, approves it, changes an input and edits the code. */
import { expect } from "@playwright/test";
import { spawn } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";

const folder = mkdtempSync(join(tmpdir(), "manifold-python-browser-"));
cpSync(
  fileURLToPath(
    new URL("../../../docs/examples/python-inverter/", import.meta.url),
  ),
  folder,
  { recursive: true },
);
const folders = [folder];
const sink = `"""Sink."""
def evaluate(heat: "W" = 60, area: "cm^2 [50, 900]" = 100) -> {"surface": "°C <= 90"}:
    return {"surface": 25 + heat / (area * 1e-4) / 100}
`;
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
    const runs = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/python-models/evaluate")) runs.push(r);
    });
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.getByRole("button", { name: "Python model…" }).click();
    await page
      .getByRole("option", { name: /1U inverter in Python/ })
      .or(page.locator(".sap-item", { hasText: "1U inverter in Python" }))
      .first()
      .click();

    const block = page.locator('[data-python-model="inverter"]');
    const says = block.locator("[data-python-say]");
    const result = block.locator('[data-python-port="t_junction"] b');
    const rows = page.locator(".er-region");
    const resultRow = rows.filter({ hasText: /junction\s*=\s*[\d.]+/ });
    await expect(says).toContainText("Review the file first");
    await expect(result).toHaveText("–");
    await expect(block).toContainText("Original: not run");
    expect(runs.length).toBe(0);

    await block.locator("[data-python-run]").click();
    await expect(says).toContainText("Live.");
    await expect(result).toHaveText("45.59 °C");
    // The row beside the block shows the result, never its typed placeholder.
    await expect(resultRow).toContainText("45.59");
    await expect(block).toContainText("Hot ambient: all pass");
    const shots = process.env.MANIFOLD_PYTHON_SHOTS;
    if (shots) await page.screenshot({ path: `${shots}/python-run.png` });

    await block.locator("[data-python-flip]").click();
    await expect(block).toContainText("One assumption at a time");
    await expect(block.locator(".js-var-row").first()).toContainText("t_peak");

    // An edit reruns the model without another click; one Undo reverts both.
    const load = page
      .locator('.er-region[data-kind="quantity"]')
      .filter({ hasText: "65" })
      .first();
    await load.locator(".er-math, math").first().dblclick();
    const editor = page.locator(".er-region.is-editing textarea");
    await editor.fill("i_load = 80 A");
    await editor.press("Escape");
    await expect(says).toContainText("Live.");
    await expect(result).toHaveText("54.15 °C");
    await expect(block).toContainText(/Hot ambient: \d limits? fails?/);
    if (shots) await page.screenshot({ path: `${shots}/python-edit.png` });
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(result).toHaveText("45.59 °C");
    await expect(block.locator('[data-python-port="i_load"] b')).toHaveText(
      "65 A",
    );

    // Results follow a value while it moves, before anything is kept.
    await load.locator("math").first().click();
    await page.getByRole("button", { name: "Vary", exact: true }).click();
    const slider = page.getByRole("slider", { name: "Vary i_load" });
    const track = await slider.boundingBox();
    const middle = track.y + track.height / 2;
    await page.mouse.move(track.x + track.width / 2, middle);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * 0.8, middle, { steps: 12 });
    const moved = async (port) =>
      parseFloat(
        await block.locator(`[data-python-port="${port}"] b`).innerText(),
      );
    await expect.poll(() => moved("i_load")).toBeGreaterThan(80);
    const amps = await moved("i_load");
    const expected =
      25 + (amps ** 2 * 0.0079 + 8) * 0.54 * (80 / 84) * (30 / 31);
    expect(Math.abs((await moved("t_junction")) - expected)).toBeLessThan(0.1);
    await page.mouse.up();
    await page.keyboard.press("Escape");
    await expect(result).toHaveText("45.59 °C");

    // The solver changes inputs of the function to repair a failing design.
    await load.locator(".er-math, math").first().dblclick();
    await editor.fill("i_load = 80 A");
    await editor.press("Escape");
    const health = page.locator("[data-system-health]");
    await expect(health).toContainText("1 check fails");
    await health.click();
    await expect(page.locator(".js-banner").first()).toContainText(
      /All 8 checks pass/,
    );
    await expect(page.locator(".js-var-row").first()).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/python-solve.png` });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(result).toHaveText("45.59 °C");

    // A design map calls the function from its own background worker.
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.getByRole("button", { name: /Quick Add/ }).click();
    await page
      .getByLabel("Search blocks, cards, or type an equation")
      .fill("design space map");
    await page.keyboard.press("Enter");
    let passing = 0;
    for (let i = 0; i <= 16; i++)
      for (let j = 0; j <= 16; j++) {
        const loss = (32.5 + (65 * i) / 16) ** 2 * 0.0079 + 8;
        const r = 0.54 * (80 / 84) * (30 / 31);
        const peak =
          12.5 +
          (25 * j) / 16 +
          1.8 * loss * r * (1 - Math.exp(-90 / (r * 45)));
        if (peak <= 95) passing++;
      }
    await expect(page.getByText(`${passing} / 289 pass`).first()).toBeVisible({
      timeout: 20000,
    });
    await page.getByRole("button", { name: "Undo", exact: true }).click();

    // Changed code never runs until the person approves that version.
    const code = join(folder, "inverter.py");
    writeFileSync(
      code,
      readFileSync(code, "utf8").replace('x["r_ds"] + 8', 'x["r_ds"] + 20'),
    );
    const before = runs.length;
    await expect(says).toContainText("inverter.py changed");
    await page.waitForTimeout(500);
    expect(runs.length).toBe(before);
    await block.locator("[data-python-run]").click();
    await expect(says).toContainText("Live.");
    await expect(result).toHaveText("51.57 °C");

    // A slow model never holds up the page: it runs after an edit instead.
    writeFileSync(
      code,
      `import time\n${readFileSync(code, "utf8").replace("    p_loss = ", "    time.sleep(0.06)\n    p_loss = ")}`,
    );
    await expect(says).toContainText("inverter.py changed");
    await block.locator("[data-python-run]").click();
    await expect(says).toContainText("Reruns when an input changes");
    await expect(result).toHaveText("51.57 °C");

    // A failure is shown and leaves no result behind.
    writeFileSync(code, "def evaluate(x):\n    raise ValueError('no data')\n");
    await expect(says).toContainText("inverter.py changed");
    await block.locator("[data-python-run]").click();
    await expect(says).toContainText("ValueError: no data");

    // A person can use another folder, and drop a plain Python file on the canvas.
    const plain = mkdtempSync(join(tmpdir(), "manifold-python-plain-"));
    folders.push(plain);
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.getByRole("button", { name: "Python model…" }).click();
    const chooser = page.locator("[data-python-folder]");
    await chooser.getByRole("button", { name: "Change" }).click();
    const path = chooser.getByLabel("Folder with your Python files");
    await path.fill("/no/such/folder");
    await chooser.getByRole("button", { name: "Use folder" }).click();
    await expect(chooser.getByRole("alert")).toContainText("is not a folder");
    await path.fill(plain);
    await path.press("Enter");
    await expect(chooser).toContainText("No models yet in");
    await page.keyboard.press("Escape");
    const files = await page.evaluateHandle((text) => {
      const data = new DataTransfer();
      data.items.add(new File([text], "sink.py", { type: "text/x-python" }));
      return data;
    }, sink);
    await page.locator(".er-region").first().dispatchEvent("drop", {
      dataTransfer: files,
      clientX: 700,
      clientY: 700,
    });
    const dropped = page.locator('[data-python-model="sink"]');
    await expect(dropped).toContainText("Review the file first");
    await dropped.locator("[data-python-run]").click();
    await expect(dropped).toContainText("Live.");
    await expect(dropped.locator('[data-python-port="surface"] b')).toHaveText(
      "85 °C",
    );

    // Approval is not saved: a reload shows stored results and asks again.
    await page.reload();
    await expect(block.locator("[data-python-run]")).toBeVisible();
    expect(errors).toEqual([]);
  });
  console.log(
    "Python block: approval, live reruns, one-step Undo, changed code and failures pass.",
  );
} finally {
  server.kill();
  for (const path of folders) rmSync(path, { recursive: true, force: true });
}
