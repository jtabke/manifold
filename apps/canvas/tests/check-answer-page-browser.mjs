/** Reading an answer, trying changes on it, keeping one, and seeing the working. */
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createHeadlessWorkspace } from "manifold-canvas/headless";
import { editCanvasWorkspace } from "manifold-canvas/agent-canvas";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";

const { edits } = JSON.parse(
  readFileSync(
    new URL(
      "../../../docs/examples/weather-station.edits.json",
      import.meta.url,
    ),
  ),
);
const ws = createHeadlessWorkspace();
editCanvasWorkspace(ws, { expectedDocumentId: ws.read().id, edits });
const shots = process.env.MANIFOLD_ANSWER_SHOTS;

await withCanvasBrowser(async (browser) => {
  const { page, errors } = await openCanvasPage(browser, {
    viewport: { width: 1440, height: 900 },
  });
  // An empty page asks for the question, and gets out of the way of writing.
  const question = page.getByLabel("What are you trying to decide?");
  await expect(question).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Work it out" }),
  ).toBeDisabled();
  if (shots) await page.screenshot({ path: `${shots}/start.png` });

  await page.getByLabel("Open workspace file", { exact: true }).setInputFiles({
    name: "station.manifold",
    mimeType: "application/json",
    buffer: Buffer.from(ws.export()),
  });
  const answer = page.locator("[data-answer-view]");
  const headline = answer.getByRole("heading", { level: 1 });
  await expect(headline).toHaveText(
    "Fit an 80 W solar panel and a 35 Ah lead-acid battery.",
  );
  await expect(answer).toContainText("Works under these assumptions");
  // No tool of the canvas competes with it.
  await expect(page.locator(".drawing-toolbar-host")).toBeHidden();
  await expect(page.locator(".canvas-tabs")).toBeHidden();
  if (shots) await page.screenshot({ path: `${shots}/answer.png` });

  // Trying an option changes the words, the verdict and nothing else.
  const trying = answer.locator(".an-trial");
  await answer.getByRole("radio", { name: /^60 W/ }).click();
  await expect(headline).toContainText("Fit a 60 W solar panel");
  await expect(answer).toHaveAttribute("data-answer-state", "fails");
  await expect(answer).toContainText("Does not meet “Recharges in a week”");
  await expect(answer).toContainText("Solar panel 80 W would work.");
  await expect(trying).toContainText("solar panel 60 W");
  await answer.getByRole("button", { name: "Put back" }).click();
  await expect(headline).toContainText("an 80 W");
  await expect(trying).toHaveCount(0);

  // A slider says where the answer stops working, and rows hold still under it.
  const sun = answer.getByRole("slider", { name: "Winter sun" });
  await expect(sun).toHaveAttribute(
    "aria-valuetext",
    /^0\.75 h\. Stops working below 0\.6\d+ h\.$/,
  );
  const places = () =>
    answer
      .locator(".an-slider, h2, .an-checks li")
      .evaluateAll((all) =>
        all.map((e) => Math.round(e.getBoundingClientRect().top)).join(),
      );
  await sun.scrollIntoViewIfNeeded();
  const before = await places();
  const track = await sun.boundingBox();
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.3, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(track.x + track.width * (0.3 - i * 0.02), y);
    expect(await places()).toBe(before);
  }
  await page.mouse.up();
  await expect(answer).toHaveAttribute("data-answer-state", "fails");
  await expect(sun).toHaveAttribute("aria-valuetext", /Would work from/);
  if (shots) await page.screenshot({ path: `${shots}/trying.png` });

  // The keyboard works too, and keeping is one step that Undo takes back.
  await sun.focus();
  await page.keyboard.press("End");
  await expect(answer).toHaveAttribute("data-answer-state", "works");
  await answer.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(trying).toHaveCount(0);
  await expect(sun).toHaveAttribute("aria-valuetext", /^2 h/);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(sun).toHaveAttribute("aria-valuetext", /^0\.75 h/);

  // Any number leads to its place in the working, and back.
  await headline.getByRole("button", { name: "35 Ah" }).click();
  await expect(answer).toHaveCount(0);
  await expect(page.locator(".drawing-toolbar-host")).toBeVisible();
  await expect(
    page.locator(".er-region", { hasText: "battery" }).first(),
  ).toBeInViewport();
  if (shots) await page.screenshot({ path: `${shots}/working.png` });
  await page.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(headline).toBeVisible();

  // It stays readable on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await answer.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(0);
  if (shots) await page.screenshot({ path: `${shots}/phone.png` });
  expect(errors).toEqual([]);
});
console.log(
  "Answer page: reading, options, sliders, keep and Undo, working and phone layout pass.",
);
