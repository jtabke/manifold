import { launchBrowser } from "../../../scripts/browser.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import {
  readWorkspace,
  runCheckedPlotRequest,
  revealRegionActions,
  startWriting,
} from "./browser-workspace.mjs";

import { pointerBurst } from "./browser-pointer-frames.mjs";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await launchBrowser(chromium);
try {
  await test("Vary keeps the calculation and response legible on a laptop", async () => {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    try {
      await page.goto(base);
      await startWriting(page);
      const editor = page.getByLabel("Write an engineering region", {
        exact: true,
      });
      for (const text of ["P = F*v", "F = 20 N", "v = 3 m/s", "P <= 75 W"]) {
        await editor.fill(text);
        await editor.press("Enter");
      }
      await editor.press("Escape");
      await page
        .getByRole("button", { name: "Edit P", exact: true })
        .first()
        .click();
      await page
        .locator('[data-command-id="response.plot"]:visible')
        .first()
        .click();
      await page
        .getByRole("button", { name: "P against F", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Edit F", exact: true })
        .last()
        .click();
      await page
        .locator('[data-command-id="quantity.vary"]:visible')
        .first()
        .click();
      const panel = page.getByLabel("Explore F", { exact: true });
      const field = panel.getByLabel("Exploration value F", { exact: true });
      await field.fill("30");
      await field.press("Enter");
      await expect(panel).toContainText("90 W");
      await expect(page.locator(".er-selection-tools")).toHaveCount(0);
      await expect
        .poll(() =>
          panel.evaluate((el) => {
            const a = el.getBoundingClientRect();
            return [
              ...document.querySelectorAll(
                ".er-region math,.er-result,.er-condition,[data-plot-id]",
              ),
            ]
              .filter((item) => {
                const b = item.getBoundingClientRect();
                return (
                  a.left < b.right &&
                  b.left < a.right &&
                  a.top < b.bottom &&
                  b.top < a.bottom
                );
              })
              .map((item) => item.textContent);
          }),
        )
        .toEqual([]);
    } finally {
      await page.close();
    }
  });

  await test("inline worksheet handles nudge in authored units without opening Vary", async () => {
    const context = await browser.newContext({
      viewport: { width: 1500, height: 1100 },
    });
    try {
      const page = await context.newPage();
      await page.goto(base);
      await startWriting(page);
      const editor = page.getByLabel("Write an engineering region", {
        exact: true,
      });
      for (const text of [
        "x := 250 mm",
        "r = x / (1 mm)",
        "z := 0 mm",
        "rz = 1 mm / (z + 0.01 mm)",
        "eff := 0.55",
        "offset := -2 mm",
      ]) {
        await editor.fill(text);
        await editor.press("Enter");
      }
      await editor.press("Escape");
      const baseline = await readWorkspace(page);
      const x = baseline.page.regions.find((r) => r.text === "x := 250 mm").id;
      const row = page.locator(`[data-region-id="${x}"]`);
      const handle = row.getByRole("button", { name: "Adjust x", exact: true });
      const result = page.locator('[data-result-for="r"]');
      await expect(result).toHaveText("= 250");
      await expect(handle).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Adjust r", exact: true }),
      ).toHaveCount(0);
      const start = async (control = handle) => {
        await control.scrollIntoViewIfNeeded();
        const { x, y, width, height } = await control.boundingBox();
        const at = {
          x: Math.round(x + width / 2),
          y: Math.round(y + height / 2),
        };
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        return (dx) => page.mouse.move(at.x + dx, at.y);
      };
      const unchanged = async () =>
        assert.equal(
          (await readWorkspace(page)).document.id,
          baseline.document.id,
        );
      const move = await start();
      await move(4);
      await expect(result).toHaveText("= 250");
      await move(5);
      await expect(result).toHaveText("Preview= 252");
      await page.keyboard.down("Shift");
      await move(6);
      await expect(result).toHaveText("Preview= 250.2");
      await unchanged();
      await page.mouse.up();
      await page.keyboard.up("Shift");
      await expect(result).toHaveText("= 250.2");
      await expect(page.getByLabel("Explore x", { exact: true })).toHaveCount(
        0,
      );
      await expect(editor).toHaveCount(0);
      await page.getByLabel("Undo", { exact: true }).click();
      await expect(result).toHaveText("= 250");
      await expect
        .poll(async () => (await readWorkspace(page)).page)
        .toEqual(baseline.page);

      const afterUndo = (await readWorkspace(page)).document.id;
      const returnToStart = await start();
      await returnToStart(11);
      await expect(result).toHaveText("Preview= 254");
      await returnToStart(0);
      await page.mouse.up();
      await expect(result).toHaveText("= 250");
      assert.equal((await readWorkspace(page)).document.id, afterUndo);

      const cancel = await start();
      await cancel(-6);
      await expect(result).toHaveText("Preview= 248");
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await expect(result).toHaveText("= 250");
      assert.equal((await readWorkspace(page)).document.id, afterUndo);

      await handle.click();
      await expect(editor).toHaveValue("x := 250 mm");
      assert.equal(
        await editor.evaluate((input) =>
          input.value.slice(input.selectionStart, input.selectionEnd),
        ),
        "250",
      );
      await editor.press("Escape");
      await handle.press("Enter");
      await expect(editor).toHaveValue("x := 250 mm");
      await editor.press("Escape");

      // The equation text is still a separate source-selection target.
      const first = await row
        .getByRole("button", { name: "Edit x", exact: true })
        .boundingBox();
      const last = await row
        .getByRole("button", { name: "Edit value 250", exact: true })
        .boundingBox();
      await page.mouse.move(first.x + 1, first.y + first.height / 2);
      await page.mouse.down();
      await page.mouse.move(last.x + last.width - 1, last.y + last.height / 2, {
        steps: 5,
      });
      await expect(
        row.locator('[data-source-selected="true"]').first(),
      ).toBeVisible();
      await page.mouse.up();
      await expect(editor).toHaveValue("x := 250 mm");
      await editor.press("Escape");
      assert.equal((await readWorkspace(page)).document.id, afterUndo);

      const zero = page.getByRole("button", { name: "Adjust z", exact: true });
      const reciprocal = page.locator('[data-result-for="rz"]');
      await zero.press("ArrowLeft");
      await expect(reciprocal).toHaveText("= 100");
      assert.equal((await readWorkspace(page)).document.id, afterUndo);
      await zero.press("ArrowRight");
      await expect(reciprocal).toHaveText("= 50");

      const adjustEff = await start(
        page.getByRole("button", { name: "Adjust eff", exact: true }),
      );
      await adjustEff(20);
      const eff = (await readWorkspace(page)).page.regions.find(
        (r) => r.text === "eff := 0.55",
      );
      const effRow = page.locator(`[data-region-id="${eff.id}"]`);
      await expect(effRow.locator("math")).toContainText("0.57");
      await adjustEff(40);
      await page.mouse.up();
      await expect
        .poll(
          async () =>
            (await readWorkspace(page)).page.regions.find(
              (r) => r.id === eff.id,
            ).text,
        )
        .toBe("eff := 0.59");

      await page
        .getByRole("button", { name: "Adjust offset", exact: true })
        .click();
      await expect(editor).toHaveValue("offset := -2 mm");
      assert.equal(
        await editor.evaluate((input) =>
          input.value.slice(input.selectionStart, input.selectionEnd),
        ),
        "-2",
      );
    } finally {
      await context.close();
    }
  });
  for (const kind of ["number", "artifact"]) {
    await test(`${kind} exploration owns input until completion or cancellation`, async () => {
      const context = await browser.newContext({
        viewport: { width: 1500, height: 1100 },
      });
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(base);
        await startWriting(page);
        const editor = page.getByLabel("Write an engineering region", {
          exact: true,
        });
        for (const text of ["P = F*v", "F := 20 N", "v := 3 m/s", "R = 1/v"]) {
          await editor.fill(text);
          await editor.press("Enter");
        }
        await editor.press("Escape");
        const initial = (await readWorkspace(page)).page;
        const power = initial.regions.find(
          (region) => region.text === "P = F*v",
        );
        const speed = initial.regions.find(
          (region) => region.text === "v := 3 m/s",
        );
        await page
          .locator(`[data-region-id="${power.id}"]`)
          .click({ position: { x: 400, y: 25 } });
        await revealRegionActions(page);
        await runCheckedPlotRequest(page, "Plot P versus F from 5 to 50 N");
        const artifact = page.getByLabel("Python response artifact", {
          exact: true,
        });
        await expect(artifact).toHaveAttribute("data-status", "current");
        const control =
          kind === "number"
            ? page
                .locator(`[data-region-id="${speed.id}"] .er-scrubbable`)
                .first()
            : artifact.getByRole("slider", {
                name: "Vary artifact input",
                exact: true,
              });
        const surface =
          kind === "number"
            ? page.locator(`[data-region-id="${speed.id}"] math`)
            : control;
        const result = page.locator('[data-result-for="P"]');
        const baseline = (await readWorkspace(page)).page;
        const unchanged = async () =>
          assert.deepEqual((await readWorkspace(page)).page, baseline);
        const restored = async () => {
          await expect(result).toContainText("60 W");
          await unchanged();
          await expect(editor).toHaveCount(0);
        };
        const ensureNumber = async () => {
          if (
            kind !== "number" ||
            (await page.getByLabel("Explore v", { exact: true }).count())
          )
            return;
          await page
            .locator(`[data-region-id="${speed.id}"]`)
            .click({ position: { x: 400, y: 25 } });
          await revealRegionActions(page);
          await page
            .getByRole("toolbar", { name: "Quantity v actions", exact: true })
            .locator('[data-command-id="quantity.vary"]')
            .click();
        };
        const acceptNumber = async () => {
          if (kind === "number")
            await page
              .getByLabel("Explore v", { exact: true })
              .getByRole("button", { name: "Accept value", exact: true })
              .click();
        };
        const start = async () => {
          await ensureNumber();
          await control.scrollIntoViewIfNeeded();
          await control.focus();
          const box = await (
            kind === "artifact" ? control.locator("circle").first() : control
          ).boundingBox();
          const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          await control.evaluate((node) => {
            node.addEventListener(
              "pointerdown",
              (event) => {
                node.dataset.testPointer = String(event.pointerId);
              },
              { once: true },
            );
          });
          await page.mouse.move(at.x, at.y);
          await page.mouse.down();
          await expect(control).toHaveAttribute("data-test-pointer", /^\d+$/);
          const pointer = Number(
            await control.getAttribute("data-test-pointer"),
          );
          return { ...at, pointer };
        };
        const foreign = async (type, at) =>
          control.dispatchEvent(type, {
            pointerId: at.pointer + 100,
            pointerType: "pen",
            button: 0,
            buttons: 1,
            clientX: at.x + 100,
            clientY: at.y,
            bubbles: true,
          });
        const move = async (at) => {
          await page.mouse.move(at.x + 45, at.y, { steps: 5 });
          await expect(result).not.toContainText("60 W");
          await unchanged();
        };
        const undo = async () => {
          await page.getByLabel("Undo", { exact: true }).click();
          await restored();
          await expect(artifact).toHaveAttribute("data-status", "current");
        };

        const burst = await start();
        const offsets = Array.from({ length: 40 }, (_, i) => ({ dx: i + 11 }));
        const expectedPower = (dx, unitsPerPixel, tick) =>
          kind === "number"
            ? (3 + Math.trunc(dx / 5) * 0.02) * 20
            : Math.round((20 + dx * unitsPerPixel) / tick) * tick * 3;
        const [unitsPerPixel, tick] =
          kind === "number"
            ? []
            : await surface.evaluate((node) => {
                const svg = node.ownerSVGElement;
                const width = svg.viewBox.baseVal.width;
                return [
                  (width * 45) /
                    (svg.getBoundingClientRect().width * (width - 92)),
                  10 ** Math.ceil(Math.log10(45 / (width - 92))),
                ];
              });
        expect(await pointerBurst(surface, burst, offsets)).toEqual({
          requested: 1,
          ran: 1,
        });
        await expect(result).toContainText(
          `${expectedPower(50, unitsPerPixel, tick).toFixed(1).replace(/\.0$/, "")} W`,
        );
        await unchanged();
        expect(
          await pointerBurst(surface, burst, offsets, {
            type: "pointerup",
            dx: 60,
          }),
        ).toEqual({ requested: 1, ran: 0 });
        await page.mouse.up();
        await expect(result).toContainText(
          `${expectedPower(60, unitsPerPixel, tick).toFixed(1).replace(/\.0$/, "")} W`,
        );
        if (kind === "number") await unchanged();
        await acceptNumber();
        await expect
          .poll(async () => (await readWorkspace(page)).page)
          .not.toEqual(baseline);
        await undo();

        const pending = await start();
        expect(
          await pointerBurst(surface, pending, offsets, {
            type: "pointercancel",
            dx: 60,
          }),
        ).toEqual({ requested: 1, ran: 0 });
        await page.mouse.up();
        await restored();

        const at = await start();
        await foreign("pointermove", at);
        await restored();
        await move(at);
        assert.equal(
          await surface.evaluate(
            (node, pointer) => node.hasPointerCapture(pointer),
            at.pointer,
          ),
          true,
        );
        const preview = await result.textContent();
        for (const type of [
          "pointermove",
          "pointerup",
          "pointercancel",
          "lostpointercapture",
          "pointerdown",
        ])
          await foreign(type, at);
        // A key-up without this control's matching key-down cannot accept a pointer preview.
        await control.dispatchEvent("keyup", {
          key: "ArrowRight",
          bubbles: true,
        });
        await expect(result).toHaveText(preview);
        await unchanged();
        await page.mouse.up();
        await acceptNumber();
        await expect
          .poll(async () => (await readWorkspace(page)).page)
          .not.toEqual(baseline);
        await expect(editor).toHaveCount(0);
        await undo();

        for (const reason of [
          "pointercancel",
          "capture-loss",
          "window-blur",
          "page-hidden",
          "element-blur",
          "Escape",
        ]) {
          const at = await start();
          await move(at);
          if (reason === "pointercancel")
            await surface.dispatchEvent("pointercancel", {
              pointerId: at.pointer,
              bubbles: true,
            });
          else if (reason === "capture-loss")
            await surface.evaluate(
              (node, pointer) => node.releasePointerCapture(pointer),
              at.pointer,
            );
          else if (reason === "window-blur")
            await page.evaluate(() => window.dispatchEvent(new Event("blur")));
          else if (reason === "page-hidden")
            await page.evaluate(() => {
              Object.defineProperty(document, "hidden", {
                configurable: true,
                value: true,
              });
              document.dispatchEvent(new Event("visibilitychange"));
              delete document.hidden;
            });
          else if (reason === "element-blur")
            await surface.evaluate((node) => node.blur());
          else await page.keyboard.press("Escape");
          await page.mouse.up();
          await restored();
        }

        for (const reason of ["element-blur", "Escape"]) {
          await ensureNumber();
          await control.focus();
          await page.keyboard.down("ArrowRight");
          await expect(result).not.toContainText("60 W");
          await unchanged();
          if (reason === "element-blur")
            await surface.evaluate((node) => node.blur());
          else await page.keyboard.press("Escape");
          await surface.dispatchEvent("keyup", {
            key: "ArrowRight",
            bubbles: true,
          });
          await page.keyboard.up("ArrowRight");
          await restored();
        }
        await ensureNumber();
        await control.focus();
        await page.keyboard.down("ArrowRight");
        await control.dispatchEvent("keyup", {
          key: "ArrowLeft",
          bubbles: true,
        });
        await foreign("pointerdown", { pointer: 1, x: 100, y: 100 });
        await unchanged();
        await page.keyboard.up("ArrowRight");
        await acceptNumber();
        await expect
          .poll(async () => (await readWorkspace(page)).page)
          .not.toEqual(baseline);
        await undo();
        if (kind === "number") {
          await ensureNumber();
          await control.focus();
          await page.keyboard.down("ArrowRight");
          await expect(result).toContainText("60.4 W");
          await page.keyboard.press("Tab");
          await surface.dispatchEvent("keyup", {
            key: "ArrowRight",
            bubbles: true,
          });
          await page.keyboard.up("ArrowRight");
          await restored();
          assert.equal(
            await page.evaluate(
              () =>
                document.activeElement !== document.body &&
                document.activeElement?.isConnected,
            ),
            true,
          );

          // Independent key cycles must retain numeric identity even though focus stays on the row.
          await ensureNumber();
          await control.focus();
          await page.keyboard.press("ArrowRight");
          await expect(result).toContainText("60.4 W");
          await page.keyboard.press("ArrowRight");
          await expect(result).toContainText("60.8 W");
          await page.keyboard.press("Enter");
          await expect(editor).toHaveValue("v := 3 m/s");
          await editor.press("Escape");
          await restored();

          const limits = async (step) => {
            await ensureNumber();
            const controls = page.getByLabel("Explore v", { exact: true });
            await controls
              .getByLabel("Exploration minimum", { exact: true })
              .fill("-10");
            await controls
              .getByLabel("Exploration maximum", { exact: true })
              .fill("10");
            await controls
              .getByLabel("Exploration step", { exact: true })
              .fill(String(step));
          };
          await limits(1);
          const invalid = await start();
          expect(
            await pointerBurst(surface, invalid, offsets, {
              type: "pointerup",
              dx: -15,
            }),
          ).toEqual({ requested: 1, ran: 0 });
          await page.mouse.up();
          const invalidControls = page.getByLabel("Explore v", { exact: true });
          await expect(
            invalidControls.getByRole("button", {
              name: "Accept value",
              exact: true,
            }),
          ).toBeDisabled();
          await expect(invalidControls).toContainText("undefined");
          await unchanged();
          await invalidControls
            .getByRole("button", { name: "Cancel", exact: true })
            .click();
          await restored();

          await limits(1);
          const signed = await start();
          const leaf = await control.elementHandle();
          for (const [dx, watts] of [
            [26, 160],
            [-41, -100],
            [6, 80],
          ]) {
            await page.mouse.move(signed.x + dx, signed.y, { steps: 4 });
            await expect(result).toContainText(`${watts} W`);
            await expect(surface).toBeFocused();
            assert.equal(
              await surface.evaluate(
                (node, pointer) => node.hasPointerCapture(pointer),
                signed.pointer,
              ),
              true,
            );
            await unchanged();
          }
          assert.equal(
            await leaf.evaluate((node) => node.isConnected),
            false,
            "fixture must replace the original number leaf",
          );
          await page.mouse.up();
          await acceptNumber();
          await expect(result).toContainText("80 W");
          await undo();

          await limits(4);
          await control.focus();
          await page.keyboard.down("ArrowLeft");
          await expect(result).toContainText("-20 W");
          await expect(surface).toBeFocused();
          await page.keyboard.down("ArrowLeft");
          await expect(result).toContainText("-100 W");
          await page.keyboard.down("ArrowRight");
          await expect(result).toContainText("-20 W");
          await page.keyboard.up("ArrowLeft");
          await unchanged();
          await page.keyboard.up("ArrowRight");
          await acceptNumber();
          await undo();

          // An accepted scene edit invalidates held input even though the math row survives.
          const stale = await start();
          await move(stale);
          await artifact
            .getByRole("button", { name: "Remove artifact", exact: true })
            .evaluate((node) => node.click());
          await expect(result).toContainText("60 W");
          assert.equal(
            await surface.evaluate(
              (node, pointer) => node.hasPointerCapture(pointer),
              stale.pointer,
            ),
            false,
          );
          await page.mouse.up();
          await restored();
        }
        if (kind === "artifact") {
          const removedAt = await start();
          await move(removedAt);
          await artifact
            .getByRole("button", { name: "Remove artifact", exact: true })
            .evaluate((node) => node.click());
          await page.mouse.up();
          await expect(artifact).toHaveCount(0);
          await restored();
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
} finally {
  await browser.close();
}
