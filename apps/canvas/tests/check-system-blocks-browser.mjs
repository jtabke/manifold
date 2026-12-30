import { launchBrowser } from "../../../scripts/browser.mjs";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import {
  systemBlocks,
  systemDesigns,
  systemWires,
} from "../src/regions/systemBlocks.ts";
import { readWorkspace } from "./browser-workspace.mjs";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await launchBrowser(chromium);
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base);

  const insertBtn = page.getByRole("button", { name: "Insert", exact: true });
  await expect(insertBtn).toBeVisible();

  // 1. Insert two System Blocks via Insert menu
  await insertBtn.click();
  await page.getByRole("button", { name: "System block", exact: true }).click();
  await expect(page.locator(".sb-block")).toHaveCount(1);

  await insertBtn.click();
  await page.getByRole("button", { name: "System block", exact: true }).click();
  await expect(page.locator(".sb-block")).toHaveCount(2);

  // 2. Wire Subsystem 1's P_out -> Subsystem 2's P_in (verify wiring banner appears)
  const b1 = page.locator(".sb-block").nth(0);
  const b2 = page.locator(".sb-block").nth(1);
  await b1.locator('[data-port-id="out1"]').click();
  await expect(page.locator(".sb-wiring-banner")).toBeVisible();
  await b2.locator('[data-port-id="in1"]').click();
  await expect(page.locator(".sb-wiring-banner")).toHaveCount(0);

  await expect(page.locator(".sb-wire-pill")).toHaveCount(1);
  await expect(page.locator(".sb-wire-pill").first()).toContainText("45 W");
  assert.equal(systemWires((await readWorkspace(page)).document).length, 1);

  // 3. Inline + Port editing on Subsystem 1
  await b1.getByRole("button", { name: "Edit block model" }).click();
  await b1.getByLabel("New port name").fill("Q_loss");
  await b1.getByLabel("New port direction").selectOption("out");
  await b1.getByLabel("New port unit").fill("W");
  await b1.getByRole("button", { name: "Add port" }).click();
  await expect(b1.locator(".sb-port-btn", { hasText: "Q_loss" })).toBeVisible();

  // 4. Add a polymorphic variant on Subsystem 1 -> Design Matrix appears with automatic Σ Total rollups!
  await b1.getByRole("button", { name: "Add block variant" }).click();
  await expect(b1.locator(".sb-variant-chip")).toHaveCount(3); // Baseline, Variant 2, + Variant
  await expect(page.locator("[data-design-matrix]")).toBeVisible();
  await expect(
    page.locator(".sb-rollup-row", { hasText: "Σ Total P_out" }),
  ).toBeVisible();
  await expect(
    page.locator(".sb-rollup-row", { hasText: "Σ Total mass" }),
  ).toBeVisible();

  // 5. Pin Current Design into the Design Matrix & verify persistence across reload
  await page
    .locator("[data-design-matrix]")
    .getByRole("button", { name: /Pin Current Design/ })
    .click();
  await expect
    .poll(
      async () => systemDesigns((await readWorkspace(page)).document).length,
    )
    .toBe(1);

  await page.reload();
  await expect(page.locator(".sb-block")).toHaveCount(2);
  await expect(page.locator(".sb-wire-pill")).toHaveCount(1);
  await expect(page.locator("[data-design-matrix]")).toBeVisible();
  assert.equal(systemBlocks((await readWorkspace(page)).document).length, 2);

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
  console.log("check-system-blocks-browser: ok");
} finally {
  await browser.close();
}
