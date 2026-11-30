import { browserOptions } from "../../../scripts/browser.mjs";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { readWorkspace, startWriting } from "./browser-workspace.mjs";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await chromium.launch({ ...browserOptions(), headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1870, height: 1080 },
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base);
  await startWriting(page);
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  for (const text of ["P = force*speed", "force := 20 N", "speed := 3 m/s"]) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  await page.getByLabel("Import CSV file").setInputFiles({
    name: "measurements.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("force [N],speed [m/s]\n20,3\n24,4"),
  });
  for (const name of ["Select column force [N]", "Select column speed [m/s]"])
    await page.getByRole("button", { name, exact: true }).click();
  const baseline = (await readWorkspace(page)).page;
  const link = page.getByRole("button", { name: "Link force", exact: true });
  const data = page.getByLabel("Drag selected columns to equation");
  const equation = page.locator('[data-kind="equation"] math');
  const center = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    return {
      clientX: Math.round(box.x + box.width / 2),
      clientY: Math.round(box.y + box.height / 2),
    };
  };
  const pointer = (pointerId, at) => ({
    pointerId,
    pointerType: "pen",
    button: 0,
    buttons: 1,
    bubbles: true,
    ...at,
  });
  const event = async (type, pointerId, at) =>
    page.evaluate(
      ({ type, init }) => window.dispatchEvent(new PointerEvent(type, init)),
      {
        type,
        init: pointer(pointerId, at),
      },
    );
  const betweenFrames = (from, to, terminal) =>
    page.evaluate(
      ({ from, to, terminal }) => {
        const frames = new Map(),
          hits = [],
          request = window.requestAnimationFrame,
          cancel = window.cancelAnimationFrame,
          hit = document.elementFromPoint;
        let frame = 0;
        window.requestAnimationFrame = (callback) => {
          frames.set(--frame, callback);
          return frame;
        };
        window.cancelAnimationFrame = (id) => {
          if (id < 0) frames.delete(id);
          else cancel(id);
        };
        document.elementFromPoint = (x, y) => {
          hits.push([x, y]);
          return hit.call(document, x, y);
        };
        const dispatch = (type, at) =>
          window.dispatchEvent(
            new PointerEvent(type, {
              pointerId: 41,
              cancelable: true,
              ...at,
            }),
          );
        try {
          for (let i = 1; i <= 24; i++) {
            const t = i / 24;
            dispatch("pointermove", {
              clientX: from.clientX * (1 - t) + to.clientX * t,
              clientY: from.clientY * (1 - t) + to.clientY * t,
            });
          }
          const beforeFrame = hits.splice(0);
          if (terminal === "Escape") {
            document.activeElement.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Escape",
                bubbles: true,
                cancelable: true,
              }),
            );
          } else if (terminal) {
            dispatch(terminal, from);
          }
          for (const cb of [...frames.values()]) cb(performance.now());
          return { beforeFrame, hits };
        } finally {
          window.requestAnimationFrame = request;
          window.cancelAnimationFrame = cancel;
          document.elementFromPoint = hit;
        }
      },
      { from, to, terminal },
    );
  for (const [handle, preview, dialog, competitor] of [
    [data, ".er-data-drag", "Connect dataset to model", link],
    [link, ".er-link-drag", "Review connection", link],
  ]) {
    const from = await center(handle),
      to = await center(equation);
    await handle.dispatchEvent("pointerdown", pointer(41, from));
    await event("pointermove", 42, to);
    await expect(page.locator(preview)).toHaveCount(0);
    assert.deepEqual(await betweenFrames(from, to), {
      beforeFrame: [],
      hits: [[to.clientX, to.clientY]],
    });
    await expect(page.locator(preview)).toBeVisible();
    const shown = await page.locator(`${preview} path`).getAttribute("d");
    await event("pointermove", 42, from);
    await expect(page.locator(`${preview} path`)).toHaveAttribute("d", shown);
    await event("pointercancel", 42, to);
    await event("pointerup", 42, to);
    await expect(page.locator(preview)).toBeVisible();
    // A second pointer must not replace this gesture or start the other kind.
    await competitor.dispatchEvent(
      "pointerdown",
      pointer(42, await center(competitor)),
    );
    await event("pointerup", 41, to);
    await expect(page.locator(preview)).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: dialog, exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    assert.deepEqual((await readWorkspace(page)).page, baseline);

    // No frame has run yet. Release must use its own hit, not the queued preview.
    await handle.dispatchEvent(
      "pointerdown",
      pointer(41, await center(handle)),
    );
    assert.deepEqual(await betweenFrames(to, from, "pointerup"), {
      beforeFrame: [],
      hits: [[to.clientX, to.clientY]],
    });
    await expect(page.locator(preview)).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: dialog, exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    assert.deepEqual((await readWorkspace(page)).page, baseline);

    // Owner cancellation and window blur are terminal and never publish work.
    for (const reason of ["pointercancel", "blur"]) {
      await handle.dispatchEvent(
        "pointerdown",
        pointer(41, await center(handle)),
      );
      await event("pointermove", 41, to);
      await expect(page.locator(preview)).toBeVisible();
      if (reason === "blur")
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      else await event(reason, 41, to);
      await event("pointerup", 41, to);
      await expect(page.locator(preview)).toHaveCount(0);
      await expect(
        page.getByRole("dialog", { name: dialog, exact: true }),
      ).toHaveCount(0);
      assert.deepEqual((await readWorkspace(page)).page, baseline);
    }
    // Escape also clears the dataset selection; exercise it after the drags.
    await handle.dispatchEvent(
      "pointerdown",
      pointer(41, await center(handle)),
    );
    assert.deepEqual(await betweenFrames(from, to, "Escape"), {
      beforeFrame: [],
      hits: [],
    });
    await event("pointerup", 41, to);
    await expect(page.locator(preview)).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: dialog, exact: true }),
    ).toHaveCount(0);
    assert.deepEqual((await readWorkspace(page)).page, baseline);
  }
  assert.deepEqual(errors, []);
  console.log(
    "Connection gestures: one hit per preview frame, exact release before a frame, pointer ownership, cancellation, blur and unchanged authored work pass.",
  );
} finally {
  await browser.close();
}
