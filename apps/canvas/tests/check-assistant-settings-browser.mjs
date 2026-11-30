import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { browserOptions } from "../../../scripts/browser.mjs";
import { startCompanion } from "../../assistant/src/server.mjs";
import { readWorkspace, readWorkspaceBytes } from "./browser-workspace.mjs";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const defaults = {
  provider: "settings-test",
  model: "engine-a",
  thinking: "low",
  permissions: "reviewed-edits",
};
let connected = defaults,
  sessions = 0,
  blocked = 0,
  release;
const requests = [],
  connections = [],
  errors = [];
const companion = await startCompanion({
  port: 0,
  origins: [new URL(base).origin],
  createSession: async (call) => {
    sessions++;
    let settings = { ...connected },
      listener;
    return {
      get canvasSettings() {
        return settings;
      },
      get model() {
        return {
          input: settings.model === "engine-a" ? ["text", "image"] : ["text"],
        };
      },
      configureCanvas(next) {
        assert.equal(next.provider, "settings-test");
        const levels =
          next.model === "engine-a"
            ? ["off", "low", "high"]
            : next.model === "engine-b"
              ? ["off"]
              : [];
        assert(levels.includes(next.thinking));
        settings = { ...next };
        return settings;
      },
      subscribe(fn) {
        listener = fn;
      },
      async prompt(text, options) {
        requests.push({
          text,
          settings: { ...settings },
          images: options?.images,
        });
        const state = await call("inspect_workspace", {}, undefined);
        const proposal = {
          explanation: "An explicit reviewed note",
          batch: {
            expectedDocumentId: state.documentId,
            edits: [
              { operation: "createNote", text: "Reviewed settings note" },
            ],
          },
        };
        let answer = `Responded with ${settings.model}/${settings.thinking}.`;
        if (text.startsWith("Read-only probe")) {
          await assert.rejects(
            call("prepare_edit", proposal, undefined),
            /read.only/i,
          );
          blocked++;
          answer = "Read-only inspection succeeded; the edit was blocked.";
        } else if (text.startsWith("Propose")) {
          await call("prepare_edit", proposal, undefined);
          answer = "A note is ready for your review.";
        } else if (text.startsWith("Apply directly")) {
          proposal.batch.edits[0].text = "Direct settings note";
          const result = await call("prepare_edit", proposal, undefined);
          assert.equal(result.status, "applied");
          assert.notEqual(result.appliedDocumentId, result.documentId);
          answer = "Applied without review.";
        } else if (text.startsWith("Make two plots")) {
          proposal.batch.edits = [
            {
              operation: "createEquation",
              text: "width_mm = 20 mm",
              as: "sweepInput",
            },
            {
              operation: "createEquation",
              text: "PM480_OD = 2*width_mm",
              as: "firstEquation",
            },
            {
              operation: "createEquation",
              text: "PCF_OD = 3*width_mm",
              as: "secondEquation",
            },
            {
              operation: "createPlot",
              input: "$sweepInput",
              output: "$firstEquation",
            },
            {
              operation: "createPlot",
              input: "$sweepInput",
              output: "$secondEquation",
            },
          ];
          assert.equal(
            (await call("prepare_edit", proposal)).status,
            "applied",
          );
          answer = "Created two plots.";
        } else if (text.startsWith("Combine the plots")) {
          const canvas = await call("inspect_canvas", {});
          const [keep, redundant] = canvas.plots;
          assert.equal(keep.input, redundant.input);
          proposal.batch.edits = [
            {
              operation: "setPlotOutputs",
              plot: keep.id,
              extraOutputs: [redundant.output],
            },
            {
              operation: "setResultDisplayUnit",
              region: keep.output,
              unit: "mm",
            },
            { operation: "deletePlot", plot: redundant.id },
          ];
          assert.equal(
            (await call("prepare_edit", proposal)).status,
            "applied",
          );
          const result = await call("inspect_plot", { id: keep.id });
          assert.deepEqual(
            result.series.map((line) => line.outputId),
            [keep.output, redundant.output],
          );
          answer = "Combined the plots.";
        } else if (text.startsWith("Hold")) {
          if (text.startsWith("Hold during reload"))
            listener({
              type: "message_update",
              assistantMessageEvent: {
                type: "text_delta",
                delta: "Partial answer before reload.",
              },
            });
          await new Promise((resolve) => {
            release = resolve;
          });
        }
        listener({
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", delta: answer },
        });
      },
      async abort() {
        release?.();
      },
      dispose() {
        release?.();
      },
    };
  },
});
const browser = await chromium.launch({ ...browserOptions(), headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1450, height: 1000 },
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/assistant/configuration", (route) =>
    route.fulfill({
      json: {
        defaultProvider: defaults.provider,
        defaultModel: defaults.model,
        providers: [
          {
            id: defaults.provider,
            name: "Configured test provider",
            configured: true,
            models: [
              {
                id: "engine-a",
                name: "Engineering Alpha",
                acceptsImages: true,
                thinkingLevels: ["off", "low", "high"],
                defaultThinking: "low",
              },
              {
                id: "engine-b",
                name: "Engineering Beta",
                acceptsImages: false,
                thinkingLevels: ["off"],
                defaultThinking: "off",
              },
            ],
          },
        ],
      },
    }),
  );
  await page.route("**/api/assistant/connect", (route) => {
    connected = route.request().postDataJSON();
    connections.push(connected);
    return route.fulfill({ json: { url: companion.url, settings: connected } });
  });
  let liveSocket;
  await page.routeWebSocket(companion.url, (socket) => {
    liveSocket = socket;
    socket.connectToServer();
  });
  await page.goto(base);
  await readWorkspace(page);
  const original = await readWorkspaceBytes(page);
  const askAssistant = page.getByRole("button", {
    name: "Ask assistant",
    exact: true,
  });
  await askAssistant.click();
  const panel = page.getByRole("dialog", {
      name: "Canvas assistant Pi · experimental",
      exact: true,
    }),
    picker = panel.getByRole("button", {
      name: "Choose assistant model and thinking",
      exact: true,
    }),
    permissions = panel.getByLabel("Assistant permissions", { exact: true }),
    input = panel.getByRole("textbox", {
      name: /^Ask about (?:or edit )?the canvas$/,
    });
  const openPicker = async () => {
    await picker.click();
    await expect(
      panel.getByRole("combobox", { name: "Search assistant models" }),
    ).toBeFocused();
  };
  const ask = async (text) => {
    await input.fill(text);
    await input.press("Enter");
    await expect(
      panel.getByRole("button", { name: "Stop request" }),
    ).toHaveCount(0);
    await expect(input).toHaveValue("");
  };
  await expect(panel).toBeVisible();
  await expect(input).toBeFocused();
  assert.equal(connections.length, 0);
  assert.equal(requests.length, 0);
  await expect(picker).toContainText("Engineering Alpha");
  await expect(picker).toContainText("Thinking Low");
  await openPicker();
  await panel
    .getByLabel("Assistant thinking", { exact: true })
    .selectOption("high");
  await panel
    .getByRole("combobox", { name: "Search assistant models" })
    .press("Escape");
  await expect(picker).toBeFocused();
  await expect(panel).toBeVisible();
  await expect(picker).toContainText("Thinking High");
  await permissions.selectOption("read-only");
  assert.equal(
    connections.length,
    0,
    "choosing settings never sends a request",
  );
  await ask("Read-only probe");
  await expect(panel.locator(".assistant-answer").last()).toContainText(
    "the edit was blocked",
  );
  assert.equal(blocked, 1);
  assert.deepEqual(connections, [
    { ...defaults, thinking: "high", permissions: "read-only" },
  ]);
  assert.deepEqual(requests[0].settings, connections[0]);
  await expect(panel.locator(".assistant-turn-settings").first()).toContainText(
    "engine-a · Thinking high · Read-only",
  );
  assert.equal(await readWorkspaceBytes(page), original);

  await openPicker();
  const search = panel.getByRole("combobox", {
    name: "Search assistant models",
  });
  await search.fill("Beta");
  await expect(
    panel
      .getByRole("listbox", { name: "Available assistant models" })
      .getByRole("option"),
  ).toHaveCount(1);
  await search.press("Enter");
  await expect(picker).toBeFocused();
  await expect(picker).toContainText("Engineering Beta");
  await expect(picker).toContainText("Thinking Off");
  await openPicker();
  await expect(
    panel.getByLabel("Assistant thinking", { exact: true }),
  ).toBeDisabled();
  await search.press("Escape");
  await permissions.selectOption("reviewed-edits");
  await ask("Propose the first note");
  await expect(panel.getByRole("article").last()).toContainText("Not applied");
  await expect(panel.locator(".assistant-turn")).toHaveCount(2);
  assert.equal(sessions, 1, "model switches retain the actual agent session");
  assert.equal(connections.length, 1, "model switches do not reconnect");
  assert.deepEqual(requests[1].settings, {
    ...defaults,
    model: "engine-b",
    thinking: "off",
  });
  assert.equal(await readWorkspaceBytes(page), original);
  await permissions.selectOption("read-only");
  await expect(
    panel.getByRole("article").last().getByText("Dismissed", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Apply edit" }),
  ).toBeDisabled();
  await permissions.selectOption("reviewed-edits");
  await expect(
    panel.getByRole("button", { name: "Apply edit" }),
  ).toBeDisabled();
  await ask("Propose a fresh note");
  await panel.getByRole("button", { name: "Apply edit" }).last().click();
  await expect(
    panel.getByRole("article").last().getByText("Applied", { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(".er-note").filter({ hasText: "Reviewed settings note" }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.locator(".er-note").filter({ hasText: "Reviewed settings note" }),
  ).toHaveCount(0);

  await input.fill("Hold this turn");
  await input.press("Enter");
  await expect(
    panel.getByRole("button", { name: "Stop request" }),
  ).toBeVisible();
  await expect(picker).toBeDisabled();
  await expect(permissions).toBeDisabled();
  await expect.poll(() => typeof release).toBe("function");
  const queue = panel.getByRole("region", { name: "Queued messages" });
  const enqueue = async (text, click = false) => {
    await input.fill(text);
    if (click)
      await panel.getByRole("button", { name: "Queue follow-up" }).click();
    else await input.press("Enter");
    await expect(input).toHaveValue("");
    await expect(queue).toContainText(text);
  };
  await enqueue("First follow-up", true);
  await enqueue("Remove this follow-up");
  await enqueue("Second follow-up");
  await input.fill("Over the queue limit");
  await expect(
    panel.getByRole("button", { name: "Queue follow-up" }),
  ).toBeDisabled();
  await input.press("Enter");
  await expect(input).toHaveValue("Over the queue limit");
  await panel.getByRole("button", { name: "Hide chat" }).click();
  await expect(panel).toBeHidden();
  const restore = page.getByRole("button", {
    name: "Restore canvas assistant",
  });
  await expect(restore).toBeFocused();
  await askAssistant.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Over the queue limit");
  await expect(queue).toContainText("First follow-up");
  await expect(queue).toContainText("Second follow-up");
  await expect(
    panel.getByRole("button", { name: "Stop request" }),
  ).toBeVisible();
  assert.equal(sessions, 1, "hiding and reopening preserve the live session");
  await input.fill("");
  await queue.getByRole("button", { name: "Remove queued message 2" }).click();
  assert.equal(
    requests.length,
    4,
    "queued messages do not reach the companion yet",
  );
  release();
  await expect(panel.locator(".assistant-turn")).toHaveCount(6);
  await expect(picker).toBeEnabled();
  await expect(queue).toHaveCount(0);
  assert.deepEqual(
    requests.slice(-2).map(({ text }) => text.split("\n", 1)[0]),
    ["First follow-up", "Second follow-up"],
  );
  assert.deepEqual(requests.at(-1).settings, requests[3].settings);
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(picker).toBeInViewport();
  await expect(permissions).toBeInViewport();
  await openPicker();
  await expect(
    panel.getByRole("dialog", { name: "Assistant model and thinking" }),
  ).toBeInViewport();
  await search.press("Escape");
  await page.setViewportSize({ width: 1450, height: 1000 });
  page.once("dialog", (dialog) => dialog.dismiss());
  await permissions.selectOption("direct-edits");
  await expect(permissions).toHaveValue("reviewed-edits");
  page.once("dialog", (dialog) => dialog.accept());
  await permissions.selectOption("direct-edits");
  await expect(permissions).toHaveValue("direct-edits");
  assert.equal(
    requests.length,
    6,
    "permission selection does not send a request",
  );
  await ask("Apply directly");
  await expect(panel.locator(".assistant-answer").last()).toContainText(
    "Applied without review",
  );
  await expect(panel.locator(".assistant-turn-settings").last()).toContainText(
    "Edit without review",
  );
  const directNote = page
    .locator(".er-note")
    .filter({ hasText: "Direct settings note" });
  await expect(directNote).toHaveCount(1);
  assert(
    (await readWorkspace(page)).page.regions.some(
      (r) => r.text === "Direct settings note",
    ),
  );
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(directNote).toHaveCount(0);
  release = undefined;
  await input.fill("Hold before a direct edit");
  await input.press("Enter");
  await expect.poll(() => typeof release).toBe("function");
  await enqueue("Apply directly after Stop");
  await enqueue("Move this message back to the composer");
  const beforeStop = requests.length;
  await panel.getByRole("button", { name: "Stop request" }).click();
  await expect(queue).toContainText("Queue paused");
  await expect(
    queue.getByRole("button", { name: "Resume queue" }),
  ).toBeVisible();
  assert.equal(
    requests.length,
    beforeStop,
    "Stop does not dispatch another turn",
  );
  await expect(directNote).toHaveCount(0);
  await queue.getByRole("button", { name: "Edit queued message 2" }).click();
  await expect(input).toHaveValue("Move this message back to the composer");
  await input.fill("");
  await queue.getByRole("button", { name: "Resume queue" }).click();
  await expect(directNote).toHaveCount(1);
  await expect(queue).toHaveCount(0);
  await expect(picker).toBeEnabled();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(directNote).toHaveCount(0);
  await permissions.selectOption("reviewed-edits");
  await ask("Propose after revoking direct access");
  await expect(panel.getByRole("article").last()).toContainText("Not applied");
  page.once("dialog", (dialog) => dialog.accept());
  await permissions.selectOption("direct-edits");
  await ask("Make two plots");
  await expect(panel.locator(".assistant-answer").last()).toContainText(
    "Created two plots",
  );
  await expect(page.locator("[data-plot-id]")).toHaveCount(2);
  const initialPlotIds = (await readWorkspace(page)).page.plots.map(
    (plot) => plot.id,
  );
  await ask("Combine the plots");
  await expect(panel.locator(".assistant-answer").last()).toContainText(
    "Combined the plots",
  );
  const kept = page.locator(`[data-plot-id="${initialPlotIds[0]}"]`);
  await expect(page.locator("[data-plot-id]")).toHaveCount(1);
  await expect(kept.locator(".er-response-line")).toHaveCount(2);
  await expect(kept).toContainText("Output (mm)");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator("[data-plot-id]")).toHaveCount(2);
  assert.equal(sessions, 1);
  const priorBytes = await readWorkspaceBytes(page);
  const draftImages = panel.getByRole("list", { name: "Screenshots to send" });
  const jpeg = await page.screenshot({ type: "jpeg", quality: 72 });
  const attach = () =>
    panel.locator('input[type="file"]').setInputFiles({
      name: "reference.jpg",
      mimeType: "image/jpeg",
      buffer: jpeg,
    });
  const requestCount = requests.length;
  await attach();
  await expect(draftImages.getByRole("img")).toHaveCount(1);
  await expect(panel.getByRole("alert")).toContainText(
    "This model does not accept screenshots",
  );
  await expect(
    panel.getByRole("button", { name: "Send request" }),
  ).toBeDisabled();
  assert.equal(requests.length, requestCount);
  await openPicker();
  await search.fill("Alpha");
  await search.press("Enter");
  await draftImages
    .getByRole("button", { name: "Remove screenshot 1" })
    .click();
  await expect(draftImages).toHaveCount(0);
  await input.evaluate(async (node) => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 40;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#3399cc";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File([blob], "clipboard.png", { type: "image/png" }),
    );
    node.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(draftImages.getByRole("img")).toHaveAttribute(
    "alt",
    /clipboard\.png/,
  );
  expect(
    await draftImages.getByRole("img").evaluate((image) => image.naturalWidth),
  ).toBe(80);
  assert.equal(
    requests.length,
    requestCount,
    "pasting does not send a screenshot",
  );
  await panel.getByRole("button", { name: "Send request" }).click();
  await expect(picker).toBeEnabled();
  await expect(draftImages).toHaveCount(0);
  await expect(
    panel
      .getByRole("list", { name: "Sent screenshots" })
      .last()
      .getByRole("img"),
  ).toHaveAttribute("alt", /clipboard\.png/);
  assert.match(requests.at(-1).text, /^Please look at the attached screenshot/);
  assert.equal(requests.at(-1).images[0].type, "image");
  assert.equal(requests.at(-1).images[0].mimeType, "image/png");

  release = undefined;
  await input.fill("Hold before screenshot follow-up");
  await input.press("Enter");
  await expect.poll(() => typeof release).toBe("function");
  await attach();
  await expect(draftImages.getByRole("img")).toHaveCount(1);
  await enqueue("Check the queued screenshot");
  await expect(queue).toContainText("1 screenshot");
  await expect(draftImages).toHaveCount(0);
  release();
  await expect
    .poll(() => requests.at(-1)?.text)
    .toMatch(/^Check the queued screenshot/);
  await expect(picker).toBeEnabled();
  await expect(queue).toHaveCount(0);
  assert.equal(requests.at(-1).images.length, 1);
  assert.equal(await readWorkspaceBytes(page), priorBytes);
  // A dropped bridge must not carry direct editing into a new Pi session.
  await expect(permissions).toHaveValue("direct-edits");
  await liveSocket.close({ code: 1011, reason: "test transport failure" });
  await expect(permissions).toHaveValue("reviewed-edits");
  await ask("Propose after reconnect");
  await expect(panel.getByRole("article").last()).toContainText("Not applied");
  assert.equal(connections.at(-1).permissions, "reviewed-edits");
  assert.equal(requests.at(-1).settings.permissions, "reviewed-edits");
  assert.equal(sessions, 2);
  assert.equal(await readWorkspaceBytes(page), priorBytes);
  const saved = JSON.stringify((await readWorkspace(page)).page);
  assert(!saved.includes("engine-a") && !saved.includes("engine-b"));

  // Reload keeps sent text only; it must not reconnect or resume work.
  page.once("dialog", (dialog) => dialog.accept());
  await permissions.selectOption("direct-edits");
  release = undefined;
  await input.fill("Hold during reload");
  await input.press("Enter");
  await expect.poll(() => typeof release).toBe("function");
  await expect(panel).toContainText("Partial answer before reload.");
  await enqueue("Unsent follow-up before reload");
  await input.fill("Unsent draft before reload");
  await attach();
  await expect(draftImages.getByRole("img")).toHaveCount(1);
  const turnsBeforeReload = requests.length;
  const canvasUrl = page.url();
  await page.reload();
  await expect(panel).toBeVisible();
  const history = panel.getByRole("region", { name: "Conversation history" });
  const interrupted = history.getByRole("region", { name: "Chat turn" }).last();
  await expect(interrupted).toContainText("Hold during reload");
  await expect(interrupted).toContainText("Disconnected");
  await expect(interrupted).toContainText("Partial answer before reload.");
  await expect(history).toContainText("Propose after reconnect");
  await expect(history).toContainText("A note is ready for your review.");
  await expect(history).toContainText("1 screenshot not restored");
  await expect(panel).toContainText("Restored chat is for reference");
  await expect(panel.getByRole("article")).toHaveCount(0);
  await expect(
    panel.getByRole("list", { name: "Sent screenshots" }),
  ).toHaveCount(0);
  await expect(draftImages).toHaveCount(0);
  await expect(permissions).toHaveValue("reviewed-edits");
  await expect(queue).toHaveCount(0);
  await expect(input).toHaveValue("");
  assert.equal(connections.length, 2);
  assert.equal(requests.length, turnsBeforeReload);
  await interrupted.getByRole("button", { name: "Edit and resend" }).click();
  await expect(input).toHaveValue("Hold during reload");
  assert.equal(requests.length, turnsBeforeReload);
  await input.fill("");
  assert.equal(await readWorkspaceBytes(page), priorBytes);

  await ask("A fresh request after reload");
  await expect
    .poll(() => requests.at(-1)?.text)
    .toMatch(/^A fresh request after reload/);
  assert.equal(sessions, 3);
  assert.equal(requests.length, turnsBeforeReload + 1);
  assert.doesNotMatch(
    requests.at(-1).text,
    /Hold during reload|Partial answer before reload|Propose after reconnect/,
  );
  assert.equal(requests.at(-1).settings.permissions, "reviewed-edits");

  const otherCanvas = new URL(canvasUrl);
  otherCanvas.searchParams.set(
    "canvas",
    "f48555af-8cf6-4c57-a63d-bd18679ae010",
  );
  await page.goto(otherCanvas.href);
  // Workspace chrome may keep the assistant open, but not the other canvas's chat.
  if (!(await panel.isVisible())) {
    await page
      .getByRole("button", { name: "Ask assistant", exact: true })
      .click();
  }
  await expect(
    panel.getByRole("region", { name: "Get started with the assistant" }),
  ).toBeVisible();
  await page.goto(canvasUrl);
  await expect(history).toContainText("Hold during reload");
  await panel.getByRole("button", { name: "Assistant settings" }).click();
  const clear = panel.getByRole("button", { name: "End & clear chat" });
  let consequence;
  page.once("dialog", (dialog) => {
    consequence = dialog.message();
    return dialog.dismiss();
  });
  await clear.click();
  assert.match(
    consequence,
    /clear its saved transcript.*Applied canvas edits stay/,
  );
  await expect(history).toContainText("Hold during reload");
  page.once("dialog", (dialog) => dialog.accept());
  await clear.click();
  await expect(panel).toHaveCount(0);
  await expect(askAssistant).toBeFocused();
  await page.reload();
  await page
    .getByRole("button", { name: "Ask assistant", exact: true })
    .click();
  await expect(
    panel.getByRole("region", { name: "Get started with the assistant" }),
  ).toBeVisible();
  assert.equal(requests.length, turnsBeforeReload + 1);
  assert.deepEqual(errors, []);
  console.log(
    "Assistant settings: discoverable searchable model/thinking picker, keyboard/focus/mobile behavior, supported thinking levels, per-turn settings and history continuity, zero-request preferences, backend read-only enforcement, proposal revocation, explicit Apply/Undo, active-turn locking and reload-safe text-only chat history pass.",
  );
} finally {
  release?.();
  await browser.close();
  await companion.close();
}
