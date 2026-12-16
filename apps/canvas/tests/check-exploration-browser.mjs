import { launchBrowser } from "../../../scripts/browser.mjs";
import { project, RegionSession } from "../src/regions/document.ts";
import { documentKey } from "../src/regions/workspaceMemory.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { captureEvidence } from "./browser-evidence.mjs";
import {
  readWorkspace,
  runCheckedPlotRequest,
  revealRegionActions,
  startWriting,
} from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";
import { holdPointer, pointerBurst } from "./browser-pointer-frames.mjs";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const browser = await launchBrowser(chromium);
const errors = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  let samplingRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/artifact-sample")
      samplingRequests++;
  });
  await page.goto(base);
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await startWriting(page);
  for (const text of ["P = F*v", "F = 20 N", "v = 3 m/s", "P <= 75 W"]) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const saved = () => readWorkspace(page);
  const initial = (await saved()).page;
  const forceId = initial.regions.find((r) => r.text === "F = 20 N").id;
  const powerId = initial.regions.find((r) => r.text === "P = F*v").id;
  const power = page.locator(`[data-region-id="${powerId}"]`);
  await power.click({ position: { x: 400, y: 25 } });
  await revealRegionActions(page);
  await runCheckedPlotRequest(page, "Plot P versus F from 5 to 50 N");
  const artifact = page.getByLabel("Python response artifact", { exact: true });
  await expect(artifact).toHaveAttribute("data-status", "current");
  const readPoints = artifact.getByRole("button", {
    name: "Read plot samples with the arrow keys",
  });
  await readPoints.press("Home");
  await expect(artifact.locator(".er-plot-probe-values")).toContainText(
    "F 5 N",
  );
  await expect(artifact.locator(".er-plot-probe-values")).toContainText(
    "P 15 W",
  );
  await expect(artifact.locator(".er-probe-axis-x text")).toHaveText("5");
  await expect(artifact.locator(".er-probe-axis-y text")).toHaveText("15");
  const baseline = (await saved()).page;
  const baselineComparison = (await saved()).artifacts[0].comparing;
  const open = async () => {
    await page
      .locator(`[data-region-id="${forceId}"]`)
      .click({ position: { x: 400, y: 25 } });
    await revealRegionActions(page);
    await page
      .getByRole("toolbar", { name: "Quantity F actions", exact: true })
      .locator('[data-command-id="quantity.vary"]')
      .click();
    await expect(page.getByLabel("Explore F", { exact: true })).toBeVisible();
  };
  const controls = page.getByLabel("Explore F", { exact: true });
  const value = controls.getByLabel("Exploration value F", { exact: true });
  const change = async (n) => {
    await value.fill(String(n));
    await value.press("Enter");
  };
  await open();
  await controls.getByLabel("Exploration step", { exact: true }).fill("2");
  const slider = controls.getByRole("slider", { name: "Vary F", exact: true });
  await slider.focus();
  await slider.press("ArrowRight");
  await expect(page.locator('[data-result-for="P"]')).toContainText("66 W");
  expect((await saved()).page).toEqual(baseline);
  await change(30);
  await expect(page.locator('[data-result-for="P"]')).toContainText("90 W");
  const peek = controls.getByRole("button", {
    name: "Hold to compare with baseline",
  });
  const result = page.locator('[data-result-for="P"]');
  await peek.hover();
  await page.mouse.down();
  await expect(peek).toHaveAttribute("aria-pressed", "true");
  await expect(result).toContainText("60 W");
  await expect(
    controls.getByRole("button", { name: "Accept value" }),
  ).toBeDisabled();
  await expect(value).toHaveValue("30");
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(result).toContainText("90 W");
  await peek.focus();
  await page.keyboard.down("Space");
  await expect(result).toContainText("60 W");
  await page.keyboard.press("Escape");
  await page.keyboard.up("Space");
  await expect(result).toContainText("90 W");
  await page.keyboard.down("Enter");
  await expect(result).toContainText("60 W");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.up("Enter");
  await expect(result).toContainText("90 W");
  await expect(controls.getByLabel("Exploration effects")).toContainText(
    "60 W → 90 W",
  );
  await expect(controls.getByLabel("Exploration effects")).toContainText(
    "Pass → Fail",
  );
  await expect(controls.getByLabel("Exploration effects")).toContainText(
    "15 W beyond limit",
  );
  await expect(artifact.locator(".er-artifact-status")).toContainText(
    "Preview",
  );
  expect((await saved()).page).toEqual(baseline);
  await controls.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(controls).toHaveCount(0);
  await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
  expect((await saved()).page).toEqual(baseline);

  await open();
  await value.fill("30");
  await controls
    .getByRole("button", { name: "Keep as alternative", exact: true })
    .click();
  await expect(controls).toHaveCount(0);
  await expect(page.locator('[data-result-for="P"]')).toContainText("90 W");
  const alternative = await saved();
  expect(alternative.page.contexts).toHaveLength(2);
  expect(alternative.page.active).not.toBe("original");
  expect(alternative.page.regions.find((r) => r.id === forceId).text).toBe(
    "F = 20 N",
  );
  expect(alternative.artifacts[0].compareContext).toBe("original");
  expect(alternative.artifacts[0].comparing).toBe(true);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
  expect((await saved()).page).toEqual(baseline);
  expect((await saved()).artifacts[0].comparing).toBe(baselineComparison);

  await open();
  await controls.getByLabel("Exploration maximum", { exact: true }).fill("25");
  await expect(controls).toBeVisible();
  await change(30);
  await expect(value).toHaveValue("25");
  await expect(page.locator('[data-result-for="P"]')).toContainText("75 W");
  await controls
    .getByRole("button", { name: "Accept value", exact: true })
    .click();
  expect((await saved()).page.contexts).toHaveLength(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
  expect((await saved()).page).toEqual(baseline);

  // Invalid range fields remain a blocker even after another value edit.
  await open();
  await controls.getByLabel("Exploration minimum", { exact: true }).fill("40");
  await change(30);
  await expect(
    controls.getByRole("button", { name: "Accept value", exact: true }),
  ).toBeDisabled();
  await controls.getByLabel("Exploration minimum", { exact: true }).fill("7");
  await expect(
    controls.getByRole("button", { name: "Accept value", exact: true }),
  ).toBeEnabled();
  const speedId = initial.regions.find((r) => r.text === "v = 3 m/s").id;
  await page
    .locator(`[data-region-id="${speedId}"] .er-scrubbable`)
    .first()
    .press("ArrowRight");
  const speedControls = page.getByLabel("Explore v", { exact: true });
  await expect(speedControls).toBeVisible();
  await expect(page.locator('[data-result-for="P"]')).toContainText("60.4 W");
  await speedControls
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  expect((await saved()).page).toEqual(baseline);

  // The plotted operating point can open the same bound exploration controls.
  await expect(artifact).toHaveAttribute("data-status", "current");
  await artifact
    .getByRole("slider", { name: "Vary artifact input", exact: true })
    .press("Enter");
  await artifact
    .getByRole("button", { name: "Explore value", exact: true })
    .click();
  await expect(controls).toBeVisible();
  await change(28);
  await expect(page.locator('[data-result-for="P"]')).toContainText("84 W");
  await captureEvidence(page, {
    path: new URL("../screenshots/continuous-exploration.png", import.meta.url)
      .pathname,
    animations: "disabled",
  });
  await value.press("Escape");
  await expect(controls).toHaveCount(0);
  await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
  expect((await saved()).page).toEqual(baseline);

  await open();
  await change(30);
  const beforeReload = samplingRequests;
  await page.reload();
  await expect(artifact).toHaveAttribute("data-status", "current");
  await artifact.hover();
  expect(samplingRequests).toBe(beforeReload);
  await expect(controls).toHaveCount(0);
  await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
  expect((await saved()).page).toEqual(baseline);

  // A continuous native range burst produces one frame proposal and keeps the
  // exact last native value when release happens before the next frame.
  await open();
  const startRange = async () => {
    const box = await slider.boundingBox();
    return holdPointer(page, slider, {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
  };
  const rangeBurst = Array.from({ length: 36 }, (_, i) => ({
    dx: i,
    value: 21 + i / 5,
  }));
  const nativeRange = await startRange();
  await page.mouse.move(nativeRange.x + 25, nativeRange.y);
  await page.mouse.up();
  await expect.poll(() => value.inputValue()).not.toBe("20");
  await expect
    .poll(async () => Number(await value.inputValue()))
    .toBeCloseTo(Number(await slider.inputValue()), 5);
  expect((await saved()).page).toEqual(baseline);
  await controls.getByRole("button", { name: "Cancel", exact: true }).click();
  await open();
  const dragRange = await startRange();
  expect(await pointerBurst(slider, dragRange, rangeBurst)).toEqual({
    requested: 1,
    ran: 1,
  });
  await expect(value).toHaveValue("28");
  expect((await saved()).page).toEqual(baseline);
  expect(
    await pointerBurst(slider, dragRange, rangeBurst, {
      type: "pointerup",
      dx: 40,
      value: 31,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await page.mouse.up();
  await expect(value).toHaveValue("31");
  expect((await saved()).page).toEqual(baseline);
  await controls
    .getByRole("button", { name: "Accept value", exact: true })
    .click();
  await expect(page.locator('[data-result-for="P"]')).toContainText("93 W");
  await page.getByLabel("Undo", { exact: true }).click();
  expect((await saved()).page).toEqual(baseline);
  await open();
  const pending = await startRange();
  expect(
    await pointerBurst(slider, pending, rangeBurst, {
      type: "pointercancel",
      dx: 40,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await page.mouse.up();
  await expect(controls).toHaveCount(0);
  expect((await saved()).page).toEqual(baseline);

  // Undefined downstream results cannot be accepted or preserved as alternatives.
  await startWriting(page);
  await editor.fill("R = 1/F");
  await editor.press("Enter");
  await editor.press("Escape");
  await open();
  await controls.getByLabel("Exploration minimum", { exact: true }).fill("0");
  await change(0);
  await expect(
    controls.getByRole("button", { name: "Accept value", exact: true }),
  ).toBeDisabled();
  await expect(
    controls.getByRole("button", { name: "Keep as alternative", exact: true }),
  ).toBeDisabled();
  await expect(controls).toContainText("undefined");
  await controls.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator('[data-result-for="P"]')).toContainText("60 W");
  const oldRange = (await saved()).artifacts[0];
  await page.locator(`[data-region-id="${forceId}"] .er-math-line`).dblclick();
  await editor.fill("F = 100 N");
  await editor.press("Escape");
  await expect(page.locator('[data-result-for="P"]')).toContainText("300 W");
  await expect(artifact).toHaveAttribute("data-status", "ready");
  await expect(artifact.locator(".er-artifact-status")).toContainText(
    "Retained samples are stale here",
  );
  expect(samplingRequests).toBe(beforeReload);
  await artifact
    .getByRole("button", { name: "Run Python", exact: true })
    .click();
  await expect(artifact).toHaveAttribute("data-status", "current");
  await expect(artifact).toContainText(
    "The design point is outside the sampled range",
  );
  const livePoint = artifact.getByRole("slider", {
    name: "Vary artifact input",
    exact: true,
  });
  await expect(livePoint).toHaveAttribute("aria-valuetext", "100 N");
  expect(Number(await livePoint.getAttribute("aria-valuemax"))).toBeGreaterThan(
    100,
  );
  // Shrinking/expanding the visible axis during a drag must not remap it.
  await livePoint.scrollIntoViewIfNeeded();
  const box = await livePoint.locator("circle").first().boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 65, y);
  await expect(livePoint).not.toHaveAttribute("aria-valuetext", "100 N");
  const atSamePosition = await livePoint.getAttribute("aria-valuetext");
  await page.mouse.move(x + 75, y);
  await expect(livePoint).not.toHaveAttribute("aria-valuetext", atSamePosition);
  await page.mouse.move(x - 65, y);
  await expect(livePoint).toHaveAttribute("aria-valuetext", atSamePosition);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(livePoint).toHaveAttribute("aria-valuetext", "100 N");
  const range = (await saved()).artifacts[0];
  expect([range.low, range.high]).toEqual([oldRange.low, oldRange.high]);
  const workspaceBaseline = (await saved()).page;
  await page.goto(`${base}/?editors=1`);
  await page
    .getByRole("button", { name: "Add workspace view", exact: true })
    .click();
  const workspacePoint = page.getByRole("slider", {
    name: "Vary workspace input",
    exact: true,
  });
  await expect(workspacePoint).toHaveAttribute("aria-valuetext", "100 N");
  const startWorkspace = async () => {
    await workspacePoint.scrollIntoViewIfNeeded();
    const box = await workspacePoint.locator("circle").first().boundingBox();
    return holdPointer(page, workspacePoint, {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
  };
  const workspaceDrag = await startWorkspace();
  const unitsPerPixel = await workspacePoint.evaluate(
    (node) =>
      (600 *
        (Number(node.getAttribute("aria-valuemax")) -
          Number(node.getAttribute("aria-valuemin")))) /
      (480 * node.ownerSVGElement.getBoundingClientRect().width),
  );
  const workspaceMoves = Array.from({ length: 30 }, (_, i) => ({ dx: -i - 5 }));
  const design = () =>
    workspacePoint.getAttribute("aria-valuenow").then(Number);
  expect(
    await pointerBurst(workspacePoint, workspaceDrag, workspaceMoves),
  ).toEqual({ requested: 1, ran: 1 });
  await expect.poll(design).toBeCloseTo(100 - 34 * unitsPerPixel, 4);
  expect((await saved()).page).toEqual(workspaceBaseline);
  expect(
    await pointerBurst(workspacePoint, workspaceDrag, workspaceMoves, {
      type: "pointerup",
      dx: -60,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await page.mouse.up();
  // The accepted revision can make the receipt stale, but the authored force
  // still reflects the release coordinate, not the last preview frame.
  await expect
    .poll(
      async () => project((await saved()).page).solved.values.get("F").value,
    )
    .toBeCloseTo(100 - 60 * unitsPerPixel, 4);
  await page.getByLabel("Undo", { exact: true }).click();
  expect((await saved()).page).toEqual(workspaceBaseline);
  const workspacePending = await startWorkspace();
  expect(
    await pointerBurst(workspacePoint, workspacePending, workspaceMoves, {
      type: "lostpointercapture",
      dx: -60,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await page.mouse.up();
  await expect(workspacePoint).toHaveAttribute("aria-valuetext", "100 N");
  expect((await saved()).page).toEqual(workspaceBaseline);
  expect(errors).toEqual([]);
  await context.close();
  const fixture = new RegionSession();
  const add = (text) => {
    const id = fixture.create();
    expect(fixture.write(id, text).ok).toBe(true);
    return id;
  };
  const input = add("F = 20 N"),
    available = add("A = 5 m/s*F"),
    required = add("R = 2 m/s*F"),
    output = add("M = A-R");
  fixture.makeModel(
    {
      id: "model-first",
      name: "Available",
      members: [input, available],
      inputs: [input],
      outputs: [available],
    },
    { x: 150, y: 100 },
  );
  fixture.makeModel(
    {
      id: "model-second",
      name: "Required",
      members: [required, output],
      inputs: [input, available],
      outputs: [output],
    },
    { x: 750, y: 120 },
  );
  fixture.addPlot(output, input);
  const systemBaseline = fixture.state;
  const { low, high } = systemBaseline.plots[0];
  const systemPage = await browser.newPage({
    viewport: { width: 1500, height: 1000 },
  });
  systemPage.on("pageerror", (error) => errors.push(error.message));
  await systemPage.addInitScript(
    ({ archive, memory }) => {
      localStorage.setItem("manifold.artifact-experiment.v1", archive);
      localStorage.setItem("manifold.canvas-attention.v1", memory);
    },
    {
      archive: legacyWorkspace(systemBaseline, []),
      memory: JSON.stringify({
        version: 1,
        document: documentKey(systemBaseline),
        camera: { x: 0, y: 0, zoom: 1 },
        system: {
          open: true,
          investigating: true,
          inspectionVersion: 2,
          response: "compact",
          anchor: "model-first",
          input,
          output,
        },
      }),
    },
  );
  fixture.dispose();
  await systemPage.goto(base);
  const balance = systemPage.getByRole("img", {
    name: "Available and required energy response",
  });
  await balance.scrollIntoViewIfNeeded();
  const balanceReadout = systemPage.locator(".sx-balance-curve");
  const boxBalance = await balance.boundingBox();
  const startBalance = () =>
    holdPointer(systemPage, balance, {
      x: boxBalance.x + (302.5 / 560) * boxBalance.width,
      y: boxBalance.y + boxBalance.height / 2,
    });
  const balanceDrag = await startBalance();
  const quarter = ((475 / 560) * boxBalance.width) / 4;
  const balanceMoves = Array.from({ length: 32 }, (_, i) => ({
    dx: (-quarter * (i + 1)) / 32,
  }));
  const systemInput = async () =>
    project((await readWorkspace(systemPage)).page).solved.values.get("F")
      .value;
  expect(await pointerBurst(balance, balanceDrag, balanceMoves)).toEqual({
    requested: 1,
    ran: 1,
  });
  await expect
    .poll(async () =>
      Number(await balanceReadout.getAttribute("data-input-value")),
    )
    .toBeCloseTo(low + (high - low) / 4, 4);
  expect(await systemInput()).toBe(20);
  expect(
    await pointerBurst(balance, balanceDrag, balanceMoves, {
      type: "pointerup",
      dx: quarter,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await systemPage.mouse.up();
  await expect.poll(systemInput).toBeCloseTo(high - (high - low) / 4, 4);
  await systemPage.getByLabel("Undo", { exact: true }).click();
  await expect.poll(systemInput).toBe(20);
  const balancePending = await startBalance();
  expect(
    await pointerBurst(balance, balancePending, balanceMoves, {
      type: "pointercancel",
      dx: quarter,
    }),
  ).toEqual({ requested: 1, ran: 0 });
  await systemPage.mouse.up();
  await expect(balanceReadout).toHaveAttribute("data-input-value", "20");
  expect(await systemInput()).toBe(20);
  expect(errors).toEqual([]);
  await systemPage.close();
  console.log(
    "Continuous exploration: live results/requirements/plot, explicit step/bounds, cancel, accept/Undo, atomic alternative, plot entry and undefined-result recovery pass.",
  );
} finally {
  await browser.close();
}
