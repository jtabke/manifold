import { browserOptions } from "../../../scripts/browser.mjs";
import { captureEvidence } from "./browser-evidence.mjs";
import {
  readWorkspace,
  revealRegionActions,
  startWriting,
} from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await chromium.launch({ ...browserOptions(), headless: true });
const errors = [];
try {
  for (const surface of ["toolbar", "context", "marking", "search"]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    let samplingRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/artifact-sample")
        samplingRequests++;
    });
    const editor = page.getByLabel("Write an engineering region", {
      exact: true,
    });
    const search = page.getByRole("textbox", {
      name: "Search commands",
      exact: true,
    });
    const saved = () => readWorkspace(page);
    await page.goto(base);
    await startWriting(page);
    for (const text of ["F = 20 N", "v = 3 m/s", "P = F*v"]) {
      await editor.fill(text);
      await editor.press("Enter");
    }
    await editor.press("Escape");
    const power = page.locator('.er-region[data-kind="equation"]').first();
    const selectEquation = async () => {
      await power.click({ position: { x: 400, y: 25 } });
      await revealRegionActions(page);
    };
    await power.click({ position: { x: 400, y: 25 } });
    await expect(
      page.getByRole("toolbar", { name: "Equation P actions", exact: true }),
    ).toBeHidden();
    if (surface === "toolbar") {
      const quick = page.getByRole("toolbar", {
        name: "Canvas selection",
        exact: true,
      });
      await expect(
        quick.locator(":scope > button[data-command-id]"),
      ).toHaveText(["Edit", "Plot", "Trace"]);
      await expect(
        quick.getByRole("button", { name: "Group", exact: true }),
      ).toHaveCount(0);
      await expect(
        quick.getByRole("button", { name: "Delete", exact: true }),
      ).toHaveCount(0);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expect
          .poll(() =>
            quick.evaluate((bar) => {
              const b = bar.getBoundingClientRect();
              const close = bar
                .querySelector('[aria-label="Clear canvas selection"]')
                .getBoundingClientRect();
              return (
                b.left >= 0 &&
                b.right <= innerWidth &&
                close.top <=
                  bar.querySelector("button").getBoundingClientRect().bottom &&
                [...document.querySelectorAll(".er-region")].every((n) => {
                  const r = n.getBoundingClientRect();
                  return (
                    b.bottom <= r.top ||
                    b.top >= r.bottom ||
                    b.right <= r.left ||
                    b.left >= r.right
                  );
                })
              );
            }),
          )
          .toBe(true);
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    const beforeActions = (await saved()).document.id;
    const disclosure = page.locator(
      ".er-region.is-selected > .er-actions > summary",
    );
    await disclosure.focus();
    await disclosure.press("Enter");
    expect((await saved()).document.id).toBe(beforeActions);
    const toolbar = page.getByRole("toolbar", {
      name: "Equation P actions",
      exact: true,
    });
    await expect(toolbar.getByRole("button")).toHaveText([
      "Edit",
      "Plot",
      "Trace",
      "",
    ]);
    const initial = (await saved()).page;
    const named = (name) =>
      initial.regions.find((r) => r.text.startsWith(`${name} =`)).id;
    const marking = page.getByRole("menu", {
      name: "Canvas actions",
      exact: true,
    });
    const openPlotCommand = async (enabled = true) => {
      if (surface === "toolbar") {
        const command = toolbar.locator('[data-command-id="response.plot"]');
        if (enabled) {
          await command.focus();
          await expect(command).toBeFocused();
        }
        return command;
      }
      if (surface === "context") {
        await power.click({ button: "right", position: { x: 400, y: 25 } });
        return page.getByRole("menuitem", {
          name: "Plot response",
          exact: true,
        });
      }
      if (surface === "marking") {
        await disclosure.focus();
        await page.keyboard.press("Shift+Space");
        await expect(marking).toBeFocused();
        return marking.getByRole("menuitem", { name: "Explore", exact: true });
      }
      await page.keyboard.press("Control+k");
      await expect(search).toBeFocused();
      await search.fill("Plot response");
      return page.getByRole("button", { name: "Plot response", exact: true });
    };
    const plotCommand = await openPlotCommand();
    await expect(plotCommand).toHaveAttribute(
      "data-command-id",
      "response.plot",
    );
    if (surface === "marking" || surface === "context")
      await expect(plotCommand).toHaveAttribute("aria-disabled", "false");
    else await expect(plotCommand).toBeEnabled();
    await plotCommand.click();
    if (surface === "marking") await expect(marking).toHaveCount(0);
    if (surface === "search") await expect(search).toHaveCount(0);
    const choices = page.getByRole("dialog", {
      name: "Choose a response to plot",
      exact: true,
    });
    const forceChoice = choices.getByRole("button", {
      name: "P against F",
      exact: true,
    });
    const speedChoice = choices.getByRole("button", {
      name: "P against v",
      exact: true,
    });
    await expect(forceChoice).toBeFocused();
    await expect(speedChoice).toBeVisible();
    expect((await saved()).page.plots).toHaveLength(0);
    if (surface === "context") {
      await page.keyboard.press("Escape");
      await expect(choices).toHaveCount(0);
      expect((await saved()).page.plots).toHaveLength(0);
      await (await openPlotCommand()).click();
    }
    await forceChoice.click();
    await expect(choices).toHaveCount(0);
    const live = page.locator("[data-plot-id]");
    await expect(live).toContainText("Live response");
    const after = await saved();
    expect(after.artifacts).toHaveLength(0);
    expect(after.page.plots).toHaveLength(1);
    await expect(live).toHaveAttribute("data-plot-id", after.page.plots[0].id);
    expect(after.page.plots[0].output).toBe(named("P"));
    expect(after.page.plots[0].input).toBe(named("F"));
    expect(after.page.regions).toEqual(initial.regions);
    await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
    await live.getByRole("img", { name: "Live response curve" }).hover();
    expect(samplingRequests).toBe(0);

    // These downstream operations are independent of how the first plot was opened.
    // Each route above still proves command identity and the exact source bindings.
    if (surface === "search") {
      await live
        .getByRole("button", { name: "Run checked calculation", exact: true })
        .click();
      const checked = page.getByLabel("Python response artifact", {
        exact: true,
      });
      await expect(checked).toHaveAttribute("data-status", "current");
      await expect(checked).toContainText("Checked samples");
      expect(samplingRequests).toBe(1);
      const checkedArtifact = (await saved()).artifacts[0];
      expect(checkedArtifact.output).toBe(named("P"));
      expect(checkedArtifact.input).toBe(named("F"));
      // Selecting a result and a term identifies each explicitly before acting.
      await page
        .getByRole("button", { name: "Inspect result P", exact: true })
        .click();
      await revealRegionActions(page);
      const resultToolbar = page.getByRole("toolbar", {
        name: "Result P actions",
        exact: true,
      });
      await expect(resultToolbar.getByRole("button")).toHaveText([
        "Inspect source",
        "Plot",
        "Compare",
        "",
      ]);
      await power
        .getByRole("button", { name: "Edit v", exact: true })
        .click({ modifiers: ["Alt"] });
      await revealRegionActions(page);
      const termToolbar = page.getByRole("toolbar", {
        name: "Term v in P actions",
        exact: true,
      });
      await expect(termToolbar).toBeVisible();
      await expect(
        termToolbar.locator('[data-command-id="definition.edit"]'),
      ).toContainText("Edit definition");
      await termToolbar.locator('[data-command-id="quantity.vary"]').click();
      const value = page
        .locator(`[data-region-id="${named("v")}"] .er-scrubbable`)
        .first();
      await expect(value).toBeFocused();
      await value.press("ArrowRight");
      await expect(page.locator('[data-result-for="P"]')).toContainText(
        "60.6 W",
      );
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");

      // Explicit plot choices and existing views use supported identity bindings.
      await selectEquation();
      await page.keyboard.press("Control+k");
      await search.fill("plot");
      await expect(
        page.getByLabel("Command context", { exact: true }),
      ).toContainText("Equation P · Canvas · Original");
      await expect(
        page.getByRole("button", { name: "Plot response", exact: true }),
      ).toHaveCount(1);
      const existing = page.getByRole("button", {
        name: "Open checked response plot (P / F)",
        exact: true,
      });
      await expect(existing).toBeVisible();
      await captureEvidence(page, {
        animations: "disabled",
        path: new URL(
          "../screenshots/shared-command-search.png",
          import.meta.url,
        ).pathname,
      });
      const beforeOpen = samplingRequests;
      await existing.click();
      await expect(checked).toHaveAttribute("data-status", "current");
      expect((await saved()).artifacts).toHaveLength(1);
      expect(samplingRequests).toBe(beforeOpen);

      await selectEquation();
      await page.keyboard.press("Control+k");
      await search.fill("plot");
      await page
        .getByRole("button", { name: "Plot response", exact: true })
        .click();
      await speedChoice.click();
      await expect.poll(async () => (await saved()).page.plots.length).toBe(2);
      expect((await saved()).page.plots[1].input).toBe(named("v"));
      expect((await saved()).page.plots[1].output).toBe(named("P"));
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect.poll(async () => (await saved()).page.plots.length).toBe(1);
      expect((await saved()).artifacts).toHaveLength(1);

      // Plot selections expose source operations; term gestures retain their intent.
      await page
        .locator("[data-view-id]")
        .first()
        .click({ button: "right", position: { x: 350, y: 40 } });
      await expect(
        page.getByRole("menu", { name: "Context actions", exact: true }),
      ).toHaveAttribute("aria-description", "Plot P against F");
      await page.keyboard.press("Escape");
      const force = page.locator(`[data-region-id="${named("F")}"]`);
      await force.click({ position: { x: 400, y: 25 } });
      await revealRegionActions(page);
      const quantityToolbar = page.getByRole("toolbar", {
        name: "Quantity F actions",
        exact: true,
      });
      await expect(quantityToolbar.getByRole("button")).toHaveText([
        "Edit value",
        "Vary",
        "Find uses",
        "",
      ]);
      await page.keyboard.press("Shift+Space");
      await expect(
        page.getByRole("menuitem", { name: "Explore", exact: true }),
      ).toHaveAttribute("data-command-id", "quantity.vary");
      await expect(
        page.getByRole("menuitem", { name: "Connect", exact: true }),
      ).toHaveAttribute("data-command-id", "quantity.connect");
      await expect(
        page.getByRole("menuitem", { name: "Inspect", exact: true }),
      ).toHaveAttribute("data-command-id", "quantity.trace");
      await page.keyboard.press("Escape");

      // Retained runs for the same definitions are distinguishable by range,
      // and each Inspect computation entry opens the correct Python source.
      await selectEquation();
      await page.keyboard.press("Control+k");
      await search.fill("Plot P versus F from 10 to 30 N");
      await page.locator('[data-command-id="response.checked-plot"]').click();
      await expect(checked).toHaveCount(2);
      await expect(checked.nth(1)).toHaveAttribute("data-status", "current");
      const [, laterRun] = (await saved()).artifacts;
      const beforeInspect = samplingRequests;
      for (const [artifact, description] of [
        [checkedArtifact, "5 to 50 · Run 1"],
        [laterRun, "10 to 30 N · Run 2"],
      ]) {
        await selectEquation();
        await page.keyboard.press("Control+k");
        await search.fill("Inspect computation");
        await page
          .getByRole("button", {
            name: `Inspect computation (P / F · ${description})`,
            exact: true,
          })
          .click();
        await expect(
          page.locator(`[data-tool-id][data-artifact-id="${artifact.id}"]`),
        ).toHaveCount(1);
      }
      expect(samplingRequests).toBe(beforeInspect);
    }

    // Each entry route must reject unresolved bindings without creating a view.
    const force = page.locator(`[data-region-id="${named("F")}"]`);
    await force.getByRole("button", { name: "Edit F", exact: true }).dblclick();
    await editor.fill("F =");
    await editor.press("Escape");
    await selectEquation();
    const artifactCount = surface === "search" ? 2 : 0;
    const blocked = await openPlotCommand(false);
    await expect(blocked).toHaveAttribute("data-command-id", "response.plot");
    if (surface === "marking") {
      await expect(blocked).toHaveAttribute("aria-disabled", "true");
      await expect(blocked).toHaveAttribute("title", /Resolve the calculation/);
      await blocked.focus();
      await expect(blocked).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(marking.getByRole("status")).toContainText(
        "Resolve the calculation",
      );
      await expect(marking).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(disclosure).toBeFocused();
    } else if (surface === "context") {
      await expect(blocked).toHaveAttribute("aria-disabled", "true");
      await expect(blocked).toHaveAttribute("title", /Resolve the calculation/);
    } else {
      await expect(blocked).toBeDisabled();
      if (surface === "search") {
        await expect(blocked).toContainText("Resolve the calculation");
        // New sampling is blocked, but existing (possibly stale) response views
        // remain navigable. Enter activates the first enabled search result.
        const beforeOpen = (await saved()).artifacts;
        const existing = page
          .getByRole("button", { name: /^Open checked response plot / })
          .first();
        await expect(existing).toHaveAttribute(
          "data-command-id",
          "response.open",
        );
        await expect(existing).toBeEnabled();
        await search.press("Enter");
        await expect(search).toHaveCount(0);
        expect((await saved()).artifacts).toEqual(beforeOpen);
      } else {
        await expect(blocked).toHaveAttribute(
          "title",
          /Resolve the calculation/,
        );
      }
    }
    expect((await saved()).artifacts).toHaveLength(artifactCount);
    expect((await saved()).page.plots).toHaveLength(1);
    await context.close();
  }
  expect(errors).toEqual([]);
  console.log(
    "Command consistency: toolbar/context/marking/search produce the same bound live plot; contextual equation, quantity, term, result and plot selection, explicit axes, existing views, Vary/Undo and unavailable bindings pass.",
  );
} finally {
  await browser.close();
}
