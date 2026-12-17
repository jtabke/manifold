import { expect } from "@playwright/test";
import { startCompanion } from "../../assistant/src/server.mjs";
import {
  baseUrl,
  openCanvasPage,
  withCanvasBrowser,
} from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, resistance, , power, limit] = [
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
  const model = session.createModelFromPlot(plot, {
    name: "Heater power",
    at: { x: 250, y: 65 },
  });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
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
        const state = await call("inspect_workspace", {}, undefined);
        if (text.startsWith("Branch")) {
          const { liveViews } = await call("inspect_canvas", {}, undefined);
          const id = liveViews[0].id;
          const { liveView } = await call(
            "inspect_canvas",
            { liveView: { id, panel: "study" } },
            undefined,
          );
          const { live } = liveView.inspect.args.designExplorer;
          const width = state.worksheet.regions.find(
            (r) => r.name === "width",
          ).id;
          await call(
            "prepare_edit",
            {
              explanation: "Compare a wider section beside the reference.",
              batch: {
                expectedDocumentId: state.documentId,
                edits: [
                  {
                    operation: "branchSearch",
                    id,
                    panel: "study",
                    name: "Wider section",
                    live: { ...live, inputs: { ...live.inputs, [width]: 3 } },
                  },
                ],
              },
            },
            undefined,
          );
          return;
        }
        const volts = text.startsWith("Try 13") ? 13 : 16;
        await call(
          "prepare_edit",
          {
            explanation:
              "Change the supply voltage to " +
              volts +
              " V and check the resulting power against the 24 W limit.",
            batch: {
              expectedDocumentId: state.documentId,
              edits: [
                {
                  operation: "updateEquation",
                  region: supply,
                  text: "supply = " + volts + " V",
                },
              ],
            },
          },
          undefined,
        );
      },
    }),
  });
  async function connect(page) {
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
  }
  try {
    const { page, errors } = await openCanvasPage(browser, {
      url: null,
      storage,
      viewport: { width: 1280, height: 900 },
    });
    await connect(page);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const panel = page.locator(".canvas-assistant");
    const preview = page.getByRole("region", { name: "Agent edit preview" });
    const action = (name) => preview.getByRole("button", { name, exact: true });
    const card = page.locator('[data-model-id="' + model + '"]:visible');
    const marks = page.locator("[data-agent-highlight]");
    const marker = (id) =>
      page.locator(`[data-agent-highlight="${id}"]:visible`).first();
    const highlighted = marker(supply);
    const ask = async (text) => {
      const input = panel.getByRole("textbox", {
        name: "Ask about or edit the canvas",
      });
      await input.fill(text);
      await input.press("Enter");
      await expect(action("Apply edit")).toBeEnabled();
    };
    await button("Ask agent about Heater power").click();
    const before = await readWorkspace(page);
    await ask("Try 16 V");
    await expect(preview).toContainText("supply = 16 V");
    await expect(preview).toContainText("1 edit · 5 effects");
    await expect(preview).toContainText(
      "Check would fail · power <= 24 W · 32 W",
    );
    await button("Hide chat").click();
    await expect(highlighted).toBeVisible();
    await expect(marks).toHaveCount(1);
    await expect(highlighted).toHaveAttribute("data-failed", "true");
    await expect(highlighted).toContainText("+5");
    await expect(card).toHaveAttribute("data-folded", "true");
    await expect(card).toContainText("18 W");
    const curve = card.locator('[data-proposed-curve="' + power + '"]');
    await expect(curve).toHaveAttribute("stroke-dasharray", /\d/);
    await expect(
      card.locator('[data-proposed-value="' + power + '"]'),
    ).toContainText("32 W");
    await expect(preview).toContainText("6 W margin → 8 W over");
    const checks = card.getByLabel("Model checks");
    await expect(checks).toContainText("Current · 1 check passed");
    expect(
      await checks.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    ).toBe(true);
    const toggle = preview.getByRole("group", { name: "Canvas preview" });
    // Wait for the chat dock to finish closing before comparing positions.
    await expect
      .poll(async () => {
        const target = await card.boundingBox();
        return (await preview.boundingBox()).x >= target.x + target.width;
      })
      .toBe(true);
    const beforeToggle = await toggle.boundingBox();
    await action("Current").click();
    await expect(marks).toHaveCount(0);
    await expect(curve).toHaveCount(0);
    await expect(card).not.toContainText("32 W");
    const afterToggle = await toggle.boundingBox();
    expect(Math.abs(beforeToggle.x - afterToggle.x)).toBeLessThan(2);
    expect(Math.abs(beforeToggle.y - afterToggle.y)).toBeLessThan(2);
    await action("Proposed").click();
    await expect(highlighted).toBeVisible();
    await expect(curve).toBeVisible();
    await action("Review changes").click();
    await expect
      .poll(async () => {
        const a = await card.boundingBox(),
          b = await preview.boundingBox();
        return b.x >= a.x + a.width;
      })
      .toBe(true);
    await expect(preview).toContainText("32 W");
    await expect(preview).toContainText("Fails");
    await page.setViewportSize({ width: 390, height: 720 });
    await expect(action("Apply edit")).toBeInViewport({ ratio: 1 });
    const tools = await page
      .getByRole("group", { name: "Canvas tools", exact: true })
      .boundingBox();
    const restore = await button("Restore canvas assistant").boundingBox();
    expect(restore.y).toBeGreaterThanOrEqual(tools.y + tools.height);
    await action("Hide changes").click();
    await page.setViewportSize({ width: 1280, height: 900 });
    // Follow the same proposal inside its folded model. The plot definition
    // stays unchanged, but its working point responds to the new voltage.
    await button("Open calculations for Heater power").click();
    const chart = page.locator(`[data-plot-id="${plot}"]`);
    await expect(chart).toBeVisible();
    await expect(highlighted).toContainText(/12 V.* → .*16 V/);
    await expect(marker(resistance)).toHaveCount(0);
    for (const id of [power, limit, plot])
      await expect(marker(id)).toHaveAttribute("data-effect", "true");
    await expect(marker(power)).toContainText("18 W → 32 W");
    await expect(marker(limit)).toContainText("Passes → Fails");
    await expect(marker(plot)).toContainText(/18 W.* → .*32 W/);
    await action("Next change").click();
    await expect(highlighted).toHaveAttribute("data-active", "false");
    await expect(
      page
        .locator(
          '[data-agent-highlight][data-effect="true"][data-active="true"]:visible',
        )
        .first(),
    ).toBeVisible();
    await action("Previous change").click();
    await expect(highlighted).toHaveAttribute("data-active", "true");
    await button("Inspect proposed change to power").click();
    await expect(marker(power)).toHaveAttribute("data-active", "true");
    await expect(action("Locate power on canvas")).toBeVisible();
    await action("Review changes").click();
    await action("Locate power vs supply on canvas").click();
    await expect(marker(plot)).toHaveAttribute("data-active", "true");
    await expect(chart).toBeInViewport();
    await action("Current").click();
    await expect(marks).toHaveCount(0);
    await action("Proposed").click();
    await expect(marker(plot)).toHaveAttribute("data-active", "true");
    expect((await readWorkspace(page)).page).toEqual(before.page);
    await action("Review changes").click();
    await action("Locate supply on canvas").click();
    await expect(highlighted).toHaveAttribute("data-active", "true");
    await button("Back through models").click();
    await button("New dashboard").click();
    await expect
      .poll(async () => {
        const rect = await card.boundingBox(),
          marker = await highlighted.boundingBox();
        return (
          rect &&
          marker &&
          Math.abs(rect.x - marker.x) < 8 &&
          Math.abs(rect.y - marker.y) < 8
        );
      })
      .toBeTruthy();
    expect((await readWorkspace(page)).document.id).toBe(before.document.id);
    await button("Restore canvas assistant").click();
    await ask("Try 13 V instead");
    await action("Next proposal").click();
    await expect(preview).toContainText("supply = 13 V");
    await expect(preview).not.toContainText("Check would fail");
    await action("Previous proposal").click();
    await expect(preview).toContainText("supply = 16 V");
    await action("Dismiss").click();
    await expect(preview).toContainText("supply = 13 V");
    await expect(highlighted).toContainText(/12 V.* → .*13 V/);
    expect((await readWorkspace(page)).page).toEqual(before.page);
    await button("Hide chat").click();
    await action("Review changes").click();
    await expect(preview).toContainText("Passes · 21.13 W");
    await action("Apply edit").click();
    await expect(preview).toHaveCount(0);
    await expect(marks).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await readWorkspace(page)).page.regions.find((r) => r.id === supply)
            .text,
      )
      .toBe("supply = 13 V");
    // Undo invalidates a pending comparison against the newly accepted input.
    await button("Restore canvas assistant").click();
    await ask("Try 16 V again");
    await button("Hide chat").click();
    await expect(highlighted).toContainText(/13 V.* → .*16 V/);
    await button("Undo").click();
    await expect(preview).toContainText("Canvas changed");
    await expect(action("Apply edit")).toBeDisabled();
    await expect(marks).toHaveCount(0);
    await expect(curve).toHaveCount(0);
    await action("Dismiss").click();
    await expect(preview).toHaveCount(0);
    await expect(card).toContainText("18 W");
    expect((await readWorkspace(page)).page).toEqual(before.page);
    await button("Restore canvas assistant").click();
    await ask("Try 13 V again");
    await button("Hide chat").click();
    await action("Keep as alternative").click();
    await preview
      .getByRole("textbox", { name: "Alternative name" })
      .fill("Efficient heater");
    await action("Save alternative").click();
    const designs = page.getByRole("region", { name: "Compare designs" });
    await expect(designs).toBeVisible();
    await expect(designs).toContainText("21.13 W");
    await expect(designs).toContainText("2.875 W margin");
    await expect(card).toContainText("18 W");
    const saved = (await readWorkspace(page)).page;
    expect(saved.active).toBe("original");
    expect(saved.contexts.at(-1).label).toBe("Efficient heater");
    await page.reload();
    await button("Compare designs").click();
    await expect(designs).toContainText("21.13 W");
    await button("Promote to Original").click();
    await button("Confirm promotion").click();
    await expect(designs).toHaveCount(0);
    await expect(card).toContainText("21.13 W");
    await button("Undo").click();
    await expect(card).toContainText("18 W");
    expect(errors).toEqual([]);
    await reviewBranch(browser, connect);
  } finally {
    await companion.close();
  }
});
console.log(
  "Agent review follows input edits, calculated values, checks and plots across model scopes, compares pending edits, and applies only the chosen batch.",
);

async function reviewBranch(browser, connect) {
  const session = new RegionSession();
  const [width, height, area] = [
    "width = 2",
    "height = 4",
    "area = width * height",
  ].map((text, i) => {
    const id = session.create({ x: 40, y: 560 + i * 70 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const source = saveEngineeringProblem(session, {
    name: "Reference",
    space: {
      variables: [width, height].map((id) => ({
        id,
        low: 1,
        high: 5,
        steps: 3,
      })),
      objective: { id: area, mode: "max" },
      requirements: [],
      cases: [],
    },
  });
  const origin = session.createLiveView(
    {
      title: "Reference",
      width: 590,
      height: 454,
      columns: 1,
      panels: [{ id: "study", kind: "search", source }],
    },
    { x: 30, y: 36 },
  );
  const { page, errors } = await openCanvasPage(browser, {
    url: null,
    storage: legacyWorkspace(session.state, []),
    viewport: { width: 1536, height: 960 },
  });
  session.dispose();
  await connect(page);
  const read = async () => (await readWorkspace(page)).page;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const review = page.getByRole("region", { name: "Agent edit preview" });
  const action = (name) => review.getByRole("button", { name, exact: true });
  await expect(page.locator(".cs-score")).toContainText("8");
  const before = await read();
  await button("Ask assistant").click();
  const input = page.getByRole("textbox", {
    name: "Ask about or edit the canvas",
  });
  await input.fill("Branch to a wider section");
  await input.press("Enter");
  await expect(action("Apply edit")).toBeEnabled();
  await button("Hide chat").click();
  const draft = page.locator(".cs-proposed-search[data-proposed-id]");
  await expect(draft.locator(".cs-score")).toContainText("12");
  await expect(draft).toBeInViewport();
  const proposed = await draft.getAttribute("data-proposed-id");
  await expect(draft.getByLabel("Save search")).toHaveCount(0);
  await draft.getByLabel("Design field").press("ArrowRight");
  await expect(draft.locator(".cs-score")).toHaveText(/^(?!12)\d+/);
  expect(await read()).toEqual(before);
  await action("Current").click();
  await expect(draft).toHaveCount(0);
  await action("Proposed").click();
  await expect(draft.locator(".cs-score")).toContainText("12");
  await action("Apply edit").click();
  await expect(draft).toHaveCount(0);
  await expect(page.locator(".cs-search")).toHaveCount(2);
  await expect.poll(async () => (await read()).problems.length).toBe(2);
  const saved = await read();
  expect(saved.regions.at(-1).id).toBe(proposed);
  expect(saved.layout[proposed].x).toBeGreaterThan(
    saved.layout[origin].x + 590,
  );
  expect(saved.problems[1].discoveries[0].live.inputs[width]).toBe(3);
  expect(saved.problems[1].discoveries[0].view.parent.problem).toBe(source);
  await button("Undo").click();
  await expect.poll(read).toEqual(before);
  expect(errors).toEqual([]);
}
