import { expect } from "@playwright/test";
import { startCompanion } from "../../assistant/src/server.mjs";
import {
  baseUrl,
  openCanvasPage,
  withCanvasBrowser,
} from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { saveInvestigation } from "../src/regions/savedInvestigations.ts";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, resistance, current, power, limit] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "power <= 24 W",
  ].map((text, i) => {
    const id = session.create({ x: 55, y: 50 + i * 78 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const plot = session.addPlot(power, supply);
  session.move(plot, { x: 500, y: 60 });
  const space = {
    variables: [{ id: supply, low: 10, high: 20, steps: 2 }],
    objective: { id: power, mode: "max" },
    requirements: [limit],
    cases: [{ name: "Low resistance", inputs: { [resistance]: 5 } }],
  };
  setDesignSpace(session, plot, space);
  const model = session.createModelFromPlot(plot, {
    name: "Heater power",
    at: { x: 250, y: 65 },
  });
  const savedSearch = {
    plot,
    output: power,
    from: "original",
    caseIndex: 0,
    samples: 16,
    seed: 17,
    corners: true,
    target: { mode: "atMost", value: 18, unit: "W" },
    ranges: [{ input: supply, low: -1, high: 1, unit: "V" }],
    inputs: [{ input: supply, low: 10.5, high: 16, unit: "V" }],
  };
  const investigationId = saveInvestigation(session, {
    name: "Heater supply",
    ids: ["original"],
    request: savedSearch,
  });
  // The case at position 1 now names a different condition. A saved
  // request for the old case must never run on the new one silently.
  setDesignSpace(session, plot, {
    ...space,
    cases: [{ name: "Retired load", inputs: { [resistance]: 7 } }],
  });
  saveInvestigation(session, {
    name: "Earlier conditions",
    ids: ["original"],
    request: { ...savedSearch, caseIndex: 1 },
  });
  setDesignSpace(session, plot, space);
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  let active,
    target,
    jointTarget,
    jointSensitivity,
    jointBoundary,
    boundaryPoint,
    shelf,
    robustnessRows,
    robustSearch,
    discovery,
    rejected = false;
  const companion = await startCompanion({
    port: 0,
    origins: [new URL(baseUrl()).origin],
    createSession: async (call) => ({
      configureCanvas(settings) {
        return settings;
      },
      subscribe() {},
      async abort() {},
      dispose() {},
      async prompt(text) {
        if (text.startsWith("Inspect live")) {
          const attention = (await call("inspect_canvas", {}, undefined))
            .attention;
          active = attention.exploration;
          target = attention.trialTarget;
          jointTarget = attention.jointTarget;
          jointSensitivity = attention.jointSensitivity;
          jointBoundary = attention.jointBoundary;
          boundaryPoint = attention.boundaryPoint;
          shelf = attention.candidateShelf;
          const studies = {
            "Inspect live robustness": "robustness",
            "Inspect live optimization": "robustSearch",
            "Inspect live assumptions": "assumptionDiscovery",
          };
          const study = Object.entries(studies).find(([prefix]) =>
            text.startsWith(prefix),
          )?.[1];
          if (study) {
            const { focus, ...exploration } = active ?? {};
            const replay = await call(
              "inspect_canvas",
              {
                ...(active && { exploration }),
                candidates: {
                  ids: shelf.scenarioIds,
                  [study]: shelf[study],
                },
              },
              undefined,
            );
            const result = replay.candidates[study];
            if (study === "robustness") robustnessRows = result.rows;
            if (study === "robustSearch") robustSearch = result;
            if (study === "assumptionDiscovery") discovery = result;
          }
          return;
        }
        if (text.startsWith("Invalid range")) {
          try {
            await call(
              "inspect_canvas",
              { exploration: { input: supply, low: 20, high: 12 } },
              undefined,
            );
          } catch {
            rejected = true;
          }
          return;
        }
        await call(
          "inspect_canvas",
          {
            exploration: {
              input: supply,
              output: power,
              low: 12,
              high: 20,
              step: 0.5,
              ...(text.startsWith("Compare points")
                ? { value: 15, reference: 14 }
                : {}),
              ...(text.startsWith("Compare designs")
                ? {
                    value: 15,
                    reference: 16,
                    others: [{ input: resistance, value: 10, reference: 8 }],
                  }
                : {}),
              unit: "V",
            },
          },
          undefined,
        );
      },
    }),
  });
  try {
    const { page, errors } = await openCanvasPage(browser, {
      url: null,
      storage,
      viewport: { width: 1280, height: 900 },
    });
    await page.route("**/api/assistant/configuration", (route) =>
      route.fulfill({
        json: {
          defaultProvider: "test",
          defaultModel: "test",
          providers: [
            {
              id: "test",
              name: "Test",
              configured: true,
              models: [{ id: "test", name: "Test" }],
            },
          ],
        },
      }),
    );
    await page.route("**/api/assistant/connect", (route) =>
      route.fulfill({ json: { url: companion.url } }),
    );
    await page.goto(baseUrl());
    const button = (name) => page.getByRole("button", { name, exact: true });
    const panel = page.locator(".canvas-assistant");
    const card = page.locator('[data-model-id="' + model + '"]:visible');
    const input = panel.getByRole("textbox", {
      name: "Ask about or edit the canvas",
    });
    const send = async (text) => {
      await input.fill(text);
      await input.press("Enter");
    };
    const start = button("Explore supply · 12–20 V");
    const vary = page.getByRole("complementary", { name: "Explore supply" });
    const slider = vary.getByRole("slider", { name: "Vary supply" });
    await button("Ask agent about Heater power").click();
    const before = await readWorkspace(page);
    await button("Explore a range").click();
    await expect(input).toHaveValue(/interactive exploration/);
    await send("Invalid range");
    await expect.poll(() => rejected).toBe(true);
    await expect(start).toHaveCount(0);
    await send("Explore 12 to 20 V");
    await expect(start).toBeEnabled();
    await expect(
      panel.getByRole("region", { name: "Exploration of supply" }),
    ).toContainText("18 W → 50 W");
    await expect(vary).toHaveCount(0);
    await start.click();
    await expect(vary).toBeVisible();
    await expect(slider).toHaveAttribute("min", "12");
    await expect(slider).toHaveAttribute("max", "20");
    await expect(vary.getByLabel("Exploration step")).toHaveValue("0.5");
    await slider.press("ArrowRight");
    await expect(vary.getByLabel("Exploration value supply")).toHaveValue(
      "12.5",
    );
    await vary.getByLabel("Exploration value supply").fill("16");
    await vary.getByLabel("Exploration value supply").press("Enter");
    await expect(card).toContainText("32 W");
    await expect(vary).toContainText("Fail");
    const domain = card.locator(".mx-chart svg text");
    await expect(domain.filter({ hasText: /^20$/ })).toHaveCount(1);
    await expect(vary).toBeInViewport({ ratio: 1 });
    await expect(card).toHaveAttribute("data-folded", "true");
    expect((await readWorkspace(page)).document.id).toBe(before.document.id);
    await send("Inspect live");
    await expect
      .poll(() => active)
      .toEqual({
        input: supply,
        unit: "V",
        value: 16,
        low: 12,
        high: 20,
        step: 0.5,
      });
    await vary.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(card).toContainText("18 W");
    await expect(domain.filter({ hasText: /^19.8$/ })).toHaveCount(1);
    expect((await readWorkspace(page)).document.id).toBe(before.document.id);
    await start.click();
    await slider.press("ArrowRight");
    await vary.getByRole("button", { name: "Accept value" }).click();
    await expect(vary).toHaveCount(0);
    await start.click();
    await expect(panel.getByRole("alert")).toContainText("worksheet changed");
    await expect(vary).toHaveCount(0);
    await button("Undo").click();
    await expect(card).toContainText("18 W");
    await button("Hide chat").click();
    await button("Focus workspace").click();
    await button("Explore").click();
    await button("Explore supply").click();
    await vary.getByLabel("Trial output").selectOption(power);
    await button("Set reference").click();
    await vary.getByLabel("Exploration value supply").fill("16");
    await vary.getByLabel("Exploration value supply").press("Enter");
    active = undefined;
    await button("Candidates").click();
    await button("Use Original as reference").click();
    await page
      .getByRole("region", { name: "Candidate shelf" })
      .getByRole("button", { name: "Checks", exact: true })
      .click();
    await button("Trade space").click();
    await button("Stress test · 2 cases").click();
    await button("Investigate power <= 24 W").click();
    await button("Ask about trial").click();
    await expect(input).toHaveValue(/supply = 16 V.*12 V.*18 W.*32 W/);
    await expect(input).toHaveValue(/passes 0 of 2 study cases/);
    await expect(button("Expand trial")).toBeVisible();
    await expect(vary.locator(".ft-actions")).toBeHidden();
    await send("Inspect live");
    await expect
      .poll(() => active)
      .toMatchObject({
        input: supply,
        output: power,
        focus: true,
        value: 16,
        reference: 12,
        unit: "V",
      });
    expect(shelf).toMatchObject({
      open: true,
      scenarioIds: ["original"],
      selected: "trial",
      tradeSpace: {
        scope: { plot, caseIndex: "all" },
        check: limit,
        x: supply,
        y: power,
        xMode: "min",
        yMode: "max",
        selected: "trial",
      },
      referenceId: "original",
      filter: "constraint",
      query: "",
    });
    await button("Ask about this check").click();
    await expect(input).toHaveValue(
      /Investigate power <= 24 W for Trial.*Low resistance/,
    );
    await input.fill("");
    // Replay the live trial and the saved design with the same deviations.
    // Nominal power reaches 18 W at 12 V, the center of Original's range.
    await button("Robustness").click();
    const robustness = page.getByRole("region", {
      name: "Candidate robustness",
    });
    const setting = (name) => robustness.getByLabel(name, { exact: true });
    await setting("Robustness case").selectOption("0");
    await setting("Robustness output").selectOption(power);
    await setting("Robustness goal").selectOption("atMost");
    await setting("Robustness target").fill("18");
    await setting("Add uncertain input").selectOption(supply);
    await setting("supply lower deviation").fill("-1");
    await setting("supply upper deviation").fill("1");
    await setting("Draws").fill("16");
    await setting("Seed").fill("42");
    await robustness.getByRole("checkbox", { name: /Test extremes/ }).check();
    await expect(button("Inspect robustness of Original")).toContainText(
      "8/16",
    );
    await expect(button("Inspect robustness of Trial")).toContainText("0/16");
    await button("Ask about robustness").click();
    await expect(input).toHaveValue(/Trial.*robustness.*measure first/);
    await send("Inspect live robustness");
    await expect
      .poll(() => shelf?.robustness)
      .toEqual({
        plot,
        output: power,
        caseIndex: 0,
        seed: 42,
        corners: true,
        samples: 16,
        ranges: [{ input: supply, unit: "V", low: -1, high: 1 }],
        target: { mode: "atMost", value: 18, unit: "W" },
      });
    await expect
      .poll(() => robustnessRows)
      .toMatchObject([
        { id: "trial", passed: 0, failed: 16 },
        {
          id: "original",
          passed: 8,
          failed: 8,
          corners: { passed: 1, failed: 1 },
        },
      ]);
    const request = shelf.robustness;
    await robustness
      .getByRole("button", { name: "Optimize design", exact: true })
      .click();
    const optimizer = robustness.getByRole("region", {
      name: "Robust optimization",
    });
    const design = (name) => optimizer.getByLabel(name, { exact: true });
    await design("Add design input").selectOption(supply);
    await design("supply design minimum").fill("10.5");
    await design("supply design maximum").fill("16");
    await optimizer
      .getByRole("button", { name: "Search designs", exact: true })
      .click();
    await expect(
      optimizer.getByRole("button", {
        name: "Try optimized design 1",
        exact: true,
      }),
    ).toBeVisible();
    await send("Inspect live optimization");
    await expect
      .poll(() => shelf?.robustSearch)
      .toEqual({
        ...request,
        from: "trial",
        inputs: [{ input: supply, low: 10.5, high: 16, unit: "V" }],
      });
    // The trial's supply reaches 17 V at its upper endpoint. A replay
    // starting at Original (12 V) would report a different baseline.
    await expect
      .poll(() => robustSearch?.baseline.worst)
      .toBeCloseTo(17 ** 2 / 8, 8);
    expect(robustSearch.options[0]).toMatchObject({
      matched: true,
      passed: 16,
      corners: { passed: 2, failed: 0 },
      values: [{ input: supply }],
    });
    const proposed = robustSearch.options[0].values[0].value;
    expect(proposed).toBeGreaterThanOrEqual(10.5);
    expect(proposed).toBeLessThanOrEqual(11);
    expect(robustSearch.options[0].worst).toBeCloseTo(
      (proposed + 1) ** 2 / 8,
      8,
    );
    expect(active.value).toBe(16);
    // The in-range design already passes. Its upper endpoint first
    // exceeds 18 W when the ±1 V deviations grow beyond ±1.5 V.
    const searchRequest = shelf.robustSearch;
    const beforeDiscovery = await readWorkspace(page);
    await button("Explore assumptions").click();
    await button("Check assumptions").click();
    // A live trial has no stable scenario ID for replay in a future session.
    await expect(button("Ask about assumptions")).toBeVisible();
    await expect(button("Save investigation")).toBeDisabled();
    await button("Ask about assumptions").click();
    await expect(input).toHaveValue(/assumption/i);
    await send("Inspect live assumptions");
    await expect
      .poll(() => shelf?.assumptionDiscovery)
      .toEqual({
        ...searchRequest,
        expansion: 0.1,
      });
    expect(shelf.robustSearch).toBeUndefined();
    await expect.poll(() => discovery?.reference.matched).toBe(true);
    expect(discovery.reference.values).toEqual(robustSearch.options[0].values);
    expect(discovery.reference.exploration).toMatchObject({
      input: supply,
      value: proposed,
      unit: "V",
    });
    expect(discovery.alternatives.items).toEqual([]);
    expect(discovery.measurements.items).toHaveLength(1);
    const [measurement] = discovery.measurements.items;
    expect(measurement).toMatchObject({ input: supply, matched: false });
    expect(measurement.scale).toBeGreaterThan(1.5);
    expect(measurement.scale).toBeLessThan(1.55);
    expect(measurement.high).toBe(measurement.scale);
    expect(measurement.low).toBe(-measurement.scale);
    expect(active.value).toBe(16);
    expect((await readWorkspace(page)).page).toEqual(beforeDiscovery.page);
    await button("Back to optimization").click();
    shelf = undefined;
    await send("Inspect live");
    await expect.poll(() => shelf?.robustSearch).toEqual(searchRequest);
    expect(shelf.assumptionDiscovery).toBeUndefined();
    await button("Robustness").click();
    await button("Candidates").click();
    await button("Hide chat").click();
    await button("Expand trial").click();
    await expect(vary.getByLabel("Trial output")).toHaveValue(power);
    const pull = vary.getByRole("slider", {
      name: "Pull power by varying supply",
    });
    await pull.press("ArrowUp");
    const requested = Number(await pull.getAttribute("aria-valuenow"));
    await button("Ask about trial").click();
    await send("Inspect live pull");
    await expect.poll(() => target?.output).toBe(power);
    expect(target.target).toBeCloseTo(requested, 9);
    expect(target.inputs).toEqual([
      expect.objectContaining({ input: supply, unit: "V" }),
    ]);
    expect(active.value ** 2 / 8).toBeCloseTo(requested, 8);
    await button("Hide chat").click();
    await button("Expand trial").click();
    await vary.getByLabel("Exploration value supply").fill("16");
    await vary.getByLabel("Exploration value supply").press("Enter");
    await button("Target").click();
    await vary.getByLabel("Output target", { exact: true }).fill("18");
    await button("Ask about output target").click();
    await expect(input).toHaveValue(/18 W/);
    await send("Inspect live");
    await expect
      .poll(() => target)
      .toMatchObject({
        output: power,
        target: 18,
        unit: "W",
        inputs: expect.arrayContaining([
          expect.objectContaining({ input: supply, unit: "V" }),
        ]),
      });
    await button("Hide chat").click();
    await button("Expand trial").click();
    await button("Together").click();
    await vary.getByLabel("Add outcome").selectOption(current);
    await vary.getByLabel("Target current", { exact: true }).fill("1.5");
    const currentGoal = vary.getByLabel("Target current", { exact: true });
    await currentGoal.fill("1.2");
    await button("Find compromises").click();
    await button("Ask about output target").click();
    await expect(input).toHaveValue(/tradeoffs enabled/);
    await send("Inspect live");
    await expect
      .poll(() => jointTarget)
      .toMatchObject({
        tradeoffs: true,
        goals: [
          { output: power, target: 18 },
          { output: current, target: 1.2 },
        ],
        inputs: [{ input: supply }],
      });
    await button("Hide chat").click();
    await button("Expand trial").click();
    await currentGoal.fill("1.5");
    await vary.getByLabel("Unlock another input").selectOption(resistance);
    await button("Ask about output target").click();
    await expect(input).toHaveValue(
      /power = 18 W and current = 1.5 A together/,
    );
    await send("Inspect live");
    await expect
      .poll(() => jointTarget)
      .toMatchObject({
        goals: [
          { output: power, target: 18, unit: "W" },
          { output: current, target: 1.5, unit: "A" },
        ],
        inputs: [{ input: supply }, { input: resistance }],
      });
    expect(target).toBeUndefined();
    expect(jointTarget.tradeoffs).toBeUndefined();
    await button("Hide chat").click();
    await button("Expand trial").click();
    await button("Limits").click();
    await vary
      .getByLabel("Boundary input", { exact: true })
      .selectOption(supply);
    await vary.getByLabel("Boundary samples", { exact: true }).fill("5");
    await vary
      .getByLabel("Boundary metric", { exact: true })
      .selectOption(resistance);
    const chart = vary.getByRole("slider", { name: "Trace supply" });
    await chart.press("Home");
    await button("Ask about output target").click();
    await expect(input).toHaveValue(/Trace the limits for supply near/);
    await send("Inspect live");
    await expect
      .poll(() => jointBoundary)
      .toMatchObject({
        axis: supply,
        samples: 5,
        inputs: [{ input: supply }, { input: resistance }],
      });
    expect(boundaryPoint).toMatchObject({
      metric: resistance,
      value: jointBoundary.inputs[0].low,
    });
    await button("Hide chat").click();
    await button("Expand trial").click();
    await button("Options").click();
    // The assistant gets the same case subset even with the shelf closed.
    await vary
      .getByLabel("Goal for power", { exact: true })
      .selectOption("atMost");
    await vary.getByLabel("Solve for", { exact: true }).selectOption(plot);
    await vary.locator(".jt-study summary").click();
    await vary.getByLabel("Solve for Nominal", { exact: true }).uncheck();
    await button("Ask about output target").click();
    await expect(input).toHaveValue(
      /power ≤ 18 W.*every selected case .*Low resistance/,
    );
    await send("Inspect live");
    await expect
      .poll(() => jointTarget)
      .toMatchObject({
        study: { plot, cases: [1] },
        goals: [
          { output: power, mode: "atMost", target: 18 },
          { output: current, target: 1.5 },
        ],
      });
    await button("Hide chat").click();
    await button("Expand trial").click();
    expect(jointBoundary).toBeUndefined();
    expect(boundaryPoint).toBeUndefined();
    await button("Lock resistance").click();
    await button("Compare assumptions").click();
    await vary.locator(".sp-setup summary").click();
    await vary.getByLabel("resistance comparison minimum").fill("4");
    await expect(vary.locator(".sr-row")).toContainText("Fixed in every case");
    await button("Ask about output target").click();
    await expect(input).toHaveValue(/Compare the selected assumptions/);
    await send("Inspect live");
    await expect
      .poll(() => jointSensitivity)
      .toMatchObject({
        inputs: [{ input: supply }],
        study: { plot, cases: [1] },
        groups: [[{ input: resistance, low: 4 }]],
      });
    await button("Hide chat").click();
    await button("Expand trial").click();
    await button("Return to trial").click();
    await vary.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(card).toContainText("18 W");
    await button("Ask agent about Heater power").click();
    await send("Compare points");
    const offered = panel
      .getByRole("region", { name: "Exploration of supply" })
      .last();
    await expect(offered).toContainText("Trial 15 V");
    await expect(offered).toContainText("Reference 14 V");
    await offered
      .getByRole("button", { name: "Explore supply · 12–20 V" })
      .click();
    await expect(vary.getByLabel("Exploration value supply")).toHaveValue("15");
    await expect(vary.getByLabel("Trial output")).toHaveValue(power);
    await button("Recall 14 V").click();
    await expect(vary.getByLabel("Exploration value supply")).toHaveValue("14");
    await vary.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(card).toContainText("18 W");
    await send("Compare designs");
    await expect(offered).toContainText("resistance · 10");
    await offered
      .getByRole("button", { name: "Explore supply · 12–20 V" })
      .click();
    await expect(vary.locator(".tv-readings")).toContainText("32 W");
    await expect(card).toContainText("22.5 W");
    active = undefined;
    await button("Ask about trial").click();
    await expect(input).toHaveValue(
      /supply = 15 V.*resistance = 10.*16 V.*resistance = 8.*32 W.*22.5 W/,
    );
    await send("Inspect live");
    await expect
      .poll(() => active)
      .toMatchObject({
        input: supply,
        value: 15,
        reference: 16,
        output: power,
        others: [{ input: resistance, value: 10, reference: 8 }],
      });
    await button("Hide chat").click();
    await button("Expand trial").click();
    await button("Recall design").click();
    await expect(card).toContainText("32 W");
    await vary.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(card).toContainText("18 W");
    // Reopening a persisted optimization from the shelf should give chat
    // the same ID and settings without resurrecting an earlier trial.
    await button("Candidates").click();
    await button("Investigations").click();
    await button("View investigation Earlier conditions").click();
    await expect(
      page.getByRole("region", { name: "Saved investigations" }),
    ).toContainText("Retired load");
    await expect(button("Run investigation Earlier conditions")).toBeDisabled();
    await expect(button("Optimize design")).toBeDisabled();
    await button("View investigation Heater supply").click();
    await button("Run investigation Heater supply").click();
    await button("Ask about robust optimization").click();
    shelf = undefined;
    robustSearch = undefined;
    await send("Inspect live optimization");
    await expect
      .poll(() => shelf)
      .toMatchObject({
        investigationId,
        scenarioIds: ["original"],
        selected: "original",
        robustSearch: savedSearch,
      });
    await expect
      .poll(() => robustSearch?.baseline.worst)
      .toBeCloseTo(13 ** 2 / 8, 8);
    expect(active).toBeUndefined();
    expect(robustSearch.options[0].matched).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await companion.close();
  }
});
console.log(
  "Agent range card, explicit Vary, live folded response, preview inspection, cancellation, acceptance, stale refusal and Undo passed.",
);
