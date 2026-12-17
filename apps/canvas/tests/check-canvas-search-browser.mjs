import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [width, height, area, check] = [
    "width = 30 cm",
    "height = 4 m",
    "area = width*height",
    "area <= 1.5 m^2",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 60 + 86 * i });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const open = () =>
    openCanvasPage(browser, {
      storage: legacyWorkspace(session.state, []),
      viewport: { width: 1480, height: 980 },
    });
  const { page, errors } = await open();
  const read = async () => (await readWorkspace(page)).page;
  const original = await read();
  const region = (id) => page.locator(`[data-region-id="${id}"]`).first();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const pane = page.getByRole("region", { name: "Live design", exact: true });
  await region(area).click({ position: { x: 3, y: 3 } });
  await click("Plot search");
  const plots = page.locator(".cs-search");
  const first = plots.first();
  const score = first.locator(".cs-readout strong");
  const waitFor = async (locator) => {
    await expect(locator).toBeVisible({ timeout: 10000 });
  };
  await waitFor(score);
  await expect(pane).toHaveCount(0);
  await expect(score).not.toHaveText("—");
  await waitFor(field("Drag goal"));
  const snapshot = await read();
  const base = await score.innerText();
  await region(check).click({ position: { x: 3, y: 3 } });
  await click("Seek margin");
  await expect(field("Seek sample by")).toHaveValue(check);
  await waitFor(first.locator(".csf-wall-check"));
  await waitFor(first.locator(".csf-wall-focus"));
  await click("Close goals and checks");
  await click("Goals and checks");
  await expect(field("Seek sample by")).toHaveValue(check);
  const margin = field("Seek by sampled margin");
  await margin.press("Home");
  await expect(first.locator(".cs-measured")).toContainText("failed");
  await margin.press("End");
  await expect(first.locator(".cs-measured")).toContainText("margin");
  await field("Seek sample by").selectOption(area);
  await field("Seek by sampled score").press("End");
  await expect(score).toHaveAttribute("data-match", "false");
  await click("Set limit");
  await expect(field("Score limit")).not.toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(field("Seek sample by")).toHaveCount(0);
  await click("Reset search");
  await expect(score).toHaveText(base);
  await expect.poll(read).toEqual(snapshot);
  await click("Pin design");
  await field("Horizontal variable").selectOption(height);
  await expect(field("Vertical variable")).toHaveValue(width);
  await field("Horizontal variable").selectOption(width);
  await field("Design field").press("ArrowRight");
  await expect(score).not.toHaveText(base);
  await field("Score limit").fill("500000");
  await expect(score).toHaveAttribute("data-match", "false");
  await waitFor(first.getByRole("group", { name: "Suggested levers" }));
  await expect(
    first.getByRole("button", { name: "Ask why this misses" }),
  ).toBeVisible();
  await click("Drivers");
  await field("Value of width").fill("32");
  await field("Value of width").press("Enter");
  await click("Auto-size height");
  await waitFor(field("Probe curve"));
  await click("Auto-size height");
  await click("Edit range for width");
  await field("Max width").fill("1");
  await click("Create branch");
  await expect(first.getByRole("alert")).toContainText("increasing bounds");
  await field("Max width").fill("40");
  await field("Min width").fill("31");
  await click("Create branch");
  await expect(first.getByRole("alert")).toContainText("pinned value");
  await click("Close drivers");
  await waitFor(field("Design field"));
  await expect.poll(read).toEqual(snapshot);
  await click("Link canvas");
  const trial = region(area).locator(".cs-trial");
  await waitFor(trial);
  const initialTrial = await trial.innerText();
  const input = region(width).locator(".er-scrubbable").first();
  await input.hover();
  const box = await input.boundingBox();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 36, box.y + box.height / 2, {
    steps: 5,
  });
  await expect(trial).not.toHaveText(initialTrial);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(trial).toHaveText(initialTrial);
  await expect(first).toHaveAttribute("data-linked", "source");
  await trial.getByLabel("Unlink canvas").click();
  await expect(trial).toHaveCount(0);
  await expect.poll(read).toEqual(snapshot);
  await click("Save search");
  await expect
    .poll(async () => (await read()).problems[0].discoveries.length)
    .toBe(2);
  const saved = await read();
  const firstPlot = saved.regions.find((r) => r.liveView);
  const entry = saved.problems[0].discoveries[1];
  expect(firstPlot.liveView.panels[0].entry).toBe(entry.id);
  expect(entry.live.inputs[width]).toBeCloseTo(0.32);
  expect(entry.live.limits[area]).toBe(500000);
  await click("Branch");
  await expect(plots).toHaveCount(2);
  await expect(pane).toHaveCount(0);
  const fork = await read();
  const child = fork.problems.at(-1).discoveries[0];
  expect(child.view.parent).toEqual({
    problem: saved.problems[0].id,
    entry: entry.id,
    live: entry.live,
  });
  expect(fork.regions.filter((r) => !r.liveView)).toEqual(original.regions);
  await waitFor(plots.last().getByLabel("Overlay reference matches"));
  await waitFor(page.locator(".cs-lineage-edge"));
  await expect(first).toBeInViewport({ ratio: 0.98 });
  await expect(plots.last()).toBeInViewport({ ratio: 0.98 });
  const other = plots.last();
  await other.getByLabel("Horizontal variable").selectOption(height);
  const titles = page.locator(".lv-head strong[role=button]");
  const secondView = region(fork.regions.filter((r) => r.liveView).at(-1).id);
  await field("Document title").focus();
  await page.mouse.move(4, 4);
  await expect(first.locator(".cs-branch")).toHaveCSS("opacity", "0");
  await titles.first().hover();
  await expect(first.locator(".cs-branch")).toHaveCSS("opacity", "1");
  await expect(secondView).toHaveAttribute("data-study-role", "peer");
  await expect(region(width)).toHaveAttribute("data-study-role", "source");
  await titles.first().click();
  await titles.last().click({ modifiers: ["Shift"] });
  await click("Compare probes");
  await expect(first).toHaveAttribute("data-linked", "source");
  await first.getByLabel("Design field").press("ArrowLeft");
  const reading = other.locator(".cs-linked-reading strong");
  await expect(reading).toContainText("Miss");
  await expect(other.locator(".csf-linked")).toBeVisible();
  await expect(other.locator(".cs-linked-reading")).toContainText("Δ 0");
  const remote = await score.innerText();
  await expect(reading).toContainText(remote.trim());
  await expect(other.locator(".cs-score")).not.toHaveText(remote);
  await other.getByLabel("Use linked coordinates").click();
  await expect(other.locator(".cs-score")).toHaveText(remote);
  for (const plot of [first, other]) {
    await plot.getByLabel("Drivers", { exact: true }).click();
    await plot.getByLabel("Auto-size height").click();
    await plot.getByLabel("Close drivers").click();
    await waitFor(plot.getByLabel("Probe curve"));
  }
  await waitFor(other.locator(".cs-curve-linked"));
  await page.keyboard.press("Escape");
  await expect(reading).toHaveCount(0);
  await titles.first().dblclick();
  await waitFor(field("View title"));
  await field("View title").press("Escape");
  await expect(field("View title")).toHaveCount(0);
  await waitFor(first.getByLabel("Probe curve"));
  await expect.poll(read).toEqual(fork);
  await click("Undo");
  await expect.poll(read).toEqual(saved);
  await click("Undo");
  await expect.poll(read).toEqual(snapshot);
  await click("Undo");
  await expect.poll(read).toEqual(original);
  await region(area).click({ position: { x: 3, y: 3 } });
  await click("Live design for selection");
  await pane.getByLabel("Goal limit", { exact: true }).fill("2");
  await click("Place on canvas");
  await expect(pane).toHaveCount(0);
  await expect(field("Score limit")).toHaveValue("2");
  await click("Undo");
  // Zero-setup search directly from a constraint row + branch delta pills & ghost envelope.
  await region(check).click({ position: { x: 3, y: 3 } });
  await click("Plot search");
  await waitFor(plots.first().locator(".csf-wall-check"));
  await plots.first().getByLabel("Score limit").fill("0.9");
  await waitFor(plots.first().getByRole("group", { name: "Suggested levers" }));
  await plots.first().locator(".cs-lever[data-match='true']").first().click();
  await expect(plots.first().locator(".cs-readout strong")).toHaveAttribute(
    "data-match",
    "true",
  );
  await plots.first().getByLabel("Drivers", { exact: true }).click();
  await plots.first().getByLabel("Edit range for width").click();
  await field("Max width").fill("60");
  await click("Create branch");
  await expect(plots).toHaveCount(2);
  await waitFor(plots.last().locator(".cs-delta-pill").first());
  await waitFor(plots.last().locator(".csf-envelope").first());
  await waitFor(page.locator(".cs-lineage-edge").first());
  // Cross-axis linking: put height on Auto in plot 2 so displayed axes differ, then Compare probes.
  await plots.last().getByLabel("Drivers", { exact: true }).click();
  await plots.last().getByLabel("Auto-size height").click();
  await plots.last().getByLabel("Close drivers").click();
  await waitFor(plots.last().getByLabel("Probe curve"));
  const freshTitles = page.locator(".lv-head strong[role=button]");
  await freshTitles.first().click();
  // Object-aware selection bar replaces generic Duplicate/Delete for search spaces.
  await waitFor(
    page.getByRole("button", { name: "Branch selected search", exact: true }),
  );
  await waitFor(
    page.getByRole("button", { name: "Edit search drivers", exact: true }),
  );
  await waitFor(page.locator(".cs-gesture-hint"));
  await freshTitles.last().click({ modifiers: ["Shift"] });
  // Shift-selecting two spaces auto-links probes and pins the delta redline bridge.
  await expect(plots.first()).toHaveAttribute("data-linked", "source");
  await waitFor(page.locator('[data-canvas-redline][data-pinned="true"]'));
  await click("Compare probes");
  await waitFor(plots.last().locator(".cs-linked-reading"));
  await waitFor(plots.last().locator(".cs-curve-linked"));
  // Unified CAD Target Rail (single Drag goal slider on 2D maps) + Gradient Compass + Clickable wall clearance + Radial Pie + Modal T scrub.
  await waitFor(plots.first().getByRole("slider", { name: "Drag goal" }));
  await expect(plots.first().locator(".cs-goal")).toHaveCount(0);
  await waitFor(plots.first().locator(".csf-compass"));
  await plots.first().getByLabel("Design field").focus();
  await waitFor(plots.first().locator(".csf-clearance-tag"));
  await plots.first().locator(".csf-clearance-tag").click();
  await waitFor(field("Seek sample by"));
  await page.keyboard.press("Escape");
  await plots.first().locator(".cs-plot").click({ button: "right" });
  await waitFor(page.locator(".cs-pie"));
  await expect(page.locator(".cs-pie-item")).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(page.locator(".cs-pie")).toHaveCount(0);
  await plots.first().getByLabel("Design field").focus();
  await page.keyboard.press("t");
  await waitFor(plots.first().locator(".cs-modal-hud"));
  await page.keyboard.type("0.85");
  await page.keyboard.press("Enter");
  await expect(plots.first().locator(".cs-modal-hud")).toHaveCount(0);
  await expect(plots.first().getByLabel("Score limit")).toHaveValue("0.85");
  // Factorio Tactical Lenses (Heat, Flow, Concepts) + RTS Tactical Minimap.
  await page.getByRole("button", { name: /Heat/ }).click();
  await expect(page.locator(".er-paper")).toHaveAttribute(
    "data-canvas-lens",
    "heat",
  );
  await page.getByRole("button", { name: /Flow/ }).click();
  await expect(page.locator(".er-paper")).toHaveAttribute(
    "data-canvas-lens",
    "flow",
  );
  await page.getByRole("button", { name: /Concepts/ }).click();
  await expect(page.locator(".er-paper")).toHaveAttribute(
    "data-canvas-lens",
    "concepts",
  );
  await waitFor(plots.first().locator(".cs-concept-meter"));
  await page.getByRole("button", { name: "Toggle tactical minimap" }).click();
  await waitFor(page.locator("[data-tactical-minimap]"));
  await page.locator('[data-lens-id="design"]').click();
  // Canvas-native Tornado (case margins + ±5% uncertainty audit), Pareto frontier, Swaps, Refine, and Multi-Var Optimize.
  await plots
    .first()
    .getByRole("button", { name: "Tornado", exact: true })
    .click();
  await waitFor(
    plots
      .first()
      .getByRole("region", { name: "Margin budget and sensitivity tornado" }),
  );
  await plots.first().getByRole("button", { name: "±5%", exact: true }).click();
  await waitFor(plots.first().getByRole("status", { name: "Tolerance audit" }));
  await plots
    .first()
    .getByRole("button", { name: "Pareto", exact: true })
    .click();
  await waitFor(
    plots.first().getByRole("region", { name: "Pareto tradeoff frontier" }),
  );
  await plots
    .first()
    .getByRole("button", {
      name: "Find multi-variable Pareto frontier",
      exact: true,
    })
    .click();
  await waitFor(
    plots.first().getByRole("group", { name: "Frontier knee concepts" }),
  );
  await plots
    .first()
    .getByRole("button", { name: "Swaps", exact: true })
    .click();
  await waitFor(
    plots
      .first()
      .getByRole("region", { name: "Architecture and component swaps" }),
  );
  await plots
    .first()
    .getByRole("button", { name: "Add hardware option", exact: true })
    .click();
  await plots
    .first()
    .getByLabel("Hardware option name")
    .fill("High-margin option");
  await plots
    .first()
    .getByRole("button", { name: "Evaluate option", exact: true })
    .click();
  await expect(plots.first()).toContainText("High-margin option");
  await plots.first().getByRole("button", { name: "Map", exact: true }).click();
  await plots
    .first()
    .getByRole("button", { name: "Refine map grid", exact: true })
    .click();
  await plots
    .first()
    .getByRole("button", { name: "Optimize all variables", exact: true })
    .click();
  await waitFor(plots.first().locator(".cs-opt-banner"));
  expect(errors).toEqual([]);
  session.dispose();
});
