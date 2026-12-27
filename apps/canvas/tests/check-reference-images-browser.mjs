import { launchBrowser } from "../../../scripts/browser.mjs";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import {
  canvasAssetCount,
  referenceImages,
} from "../src/regions/referenceImages.ts";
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

  const canvas = page.locator(".er-canvas");
  await expect(canvas).toBeVisible();

  // 1. Drop a real 240x180 PNG onto the canvas -> renders [data-media-id] backed by canvas-asset@1
  const dataTransfer = await page.evaluateHandle(async () => {
    const c = document.createElement("canvas");
    c.width = 240;
    c.height = 180;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#334155";
    ctx.fillRect(0, 0, 240, 180);
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(40, 40, 160, 100);
    const blob = await new Promise((resolve) => c.toBlob(resolve, "image/png"));
    const file = new File([blob], "datasheet-curve.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    return dt;
  });
  await canvas.dispatchEvent("drop", {
    dataTransfer,
    clientX: 320,
    clientY: 260,
  });

  const card = page.locator(".ref-img-card").first();
  await expect(card).toBeVisible();
  await expect
    .poll(
      async () => referenceImages((await readWorkspace(page)).document).length,
    )
    .toBe(1);
  assert.equal(canvasAssetCount((await readWorkspace(page)).document), 1);

  // 2. Click "Mark up" on the reference image and draw an attached local-space stroke
  await card.hover();
  const markupBtn = card.getByRole("button", {
    name: "Mark up reference image",
  });
  await markupBtn.click();
  await expect(card).toHaveClass(/is-marking/);

  const cardBox = await card.boundingBox();
  assert(cardBox && cardBox.width > 100 && cardBox.height > 80);
  await page.mouse.move(cardBox.x + 30, cardBox.y + 30);
  await page.mouse.down();
  await page.mouse.move(
    cardBox.x + cardBox.width - 30,
    cardBox.y + cardBox.height - 30,
    {
      steps: 8,
    },
  );
  await page.mouse.up();

  await expect(card.locator(".ref-img-markup-svg path")).toHaveCount(1);
  await expect(card.locator(".ref-img-markup-badge")).toContainText("1 markup");
  await markupBtn.click(); // exit markup mode

  // 3. Drag the reference image -> attached ink moves with the card & asset count stays 1
  const beforePos = referenceImages((await readWorkspace(page)).document)[0]
    .view;
  const grip = card.getByRole("button", { name: "Move reference image" });
  const gripBox = await grip.boundingBox();
  await page.mouse.move(
    gripBox.x + gripBox.width / 2,
    gripBox.y + gripBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    gripBox.x + gripBox.width / 2 + 120,
    gripBox.y + gripBox.height / 2 + 60,
    { steps: 8 },
  );
  await page.mouse.up();

  await expect
    .poll(
      async () =>
        referenceImages((await readWorkspace(page)).document)[0].view.x,
    )
    .toBeGreaterThan(beforePos.x + 80);
  await expect(card.locator(".ref-img-markup-svg path")).toHaveCount(1);
  assert.equal(canvasAssetCount((await readWorkspace(page)).document), 1);

  // 4. Open Transform menu on the card -> click Custom transform -> Intent Pin persists across reload
  await card.hover();
  await card.locator(".er-transform-trigger").click();
  await card.getByRole("menuitem", { name: /Custom transform/ }).click();
  await expect(page.locator("[data-intent-pin]")).toHaveCount(1);

  await page.reload();
  await expect(page.locator(".ref-img-card")).toHaveCount(1);
  await expect(page.locator(".ref-img-markup-svg path")).toHaveCount(1);
  await expect(page.locator("[data-intent-pin]")).toHaveCount(1);

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);
  console.log("check-reference-images-browser: ok");
} finally {
  await browser.close();
}
