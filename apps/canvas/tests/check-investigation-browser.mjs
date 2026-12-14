import { expect } from "@playwright/test";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { heater } from "./visualization-fixture.mjs";

await withCanvasBrowser(async (browser) => {
  const { session, id, dataset } = heater();
  session.write(session.create({ x: 20, y: 980 }), "Private draft");
  session.importData("unrelated.csv", "a,b\n987,456", { x: 20, y: 1110 });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1320, height: 900 },
  });
  const plot = page.locator('[data-plot-id="' + id + '"]');
  const editor = page.getByRole("dialog", { name: "Investigation" });
  const button = (name, root = editor) =>
    root.getByRole("button", { name, exact: true });
  const read = async () => (await readWorkspace(page)).page;
  const directory = await mkdtemp(join(tmpdir(), "manifold-study-"));
  const path = join(directory, "viewer.html");
  const reader = await browser.newPage({
    viewport: { width: 1220, height: 875 },
  });
  reader.on("pageerror", (err) => errors.push(err.message));
  const requests = [];
  reader.on("request", (req) => {
    if (req.url().startsWith("http")) requests.push(req.url());
  });
  reader.setDefaultTimeout(6000);
  async function exportView() {
    await button("Share").click();
    const event = page.waitForEvent("download", { timeout: 12000 });
    await button("Download HTML").click();
    const download = await event;
    await download.saveAs(path);
    const html = await readFile(path, "utf8");
    expect(html.includes("Private draft")).toBe(false);
    expect(html.includes("unrelated.csv")).toBe(false);
    await reader.goto(pathToFileURL(path).href);
    await expect(button("Reset view", reader)).toBeVisible();
  }
  try {
    await plot.hover();
    await button("Investigate", plot).click();
    const probe = editor.getByLabel("Probe supply", { exact: true });
    await probe.press("End");
    await expect(editor.locator(".surf-result")).toHaveText("50 WFail");
    await button("Components").click();
    await expect(editor.locator(".ins-display")).toContainText("50 W");
    await editor.getByLabel("Preview supply").press("Home");
    await button("Design map").click();
    await expect(editor.locator(".surf-result")).toHaveText("8 WPass");
    await exportView();
    await expect(reader.locator(".surf-result")).toHaveText("8 WPass");
    await reader.getByLabel("Probe supply").press("End");
    await button("Components", reader).click();
    await expect(reader.locator(".ins-display")).toContainText("50 W");
    await expect(button("Edit layers", reader)).toHaveCount(0);
    await button("Reset view", reader).click();
    await expect(reader.locator(".surf-result")).toHaveText("8 WPass");
    expect((await read()).plots[0].study).toBeUndefined();
    await button("Keep as design").click();
    await editor.getByLabel("New design name").fill("Reduced");
    await button("Save investigation").click();
    await expect
      .poll(async () => (await read()).contexts.at(-1).label)
      .toBe("Reduced");
    const saved = await read();
    expect(saved.plots[0].study.surface.point).toEqual([8, 8]);
    expect(saved.active).toBe("original");
    await button("Undo", page).click();
    await expect.poll(async () => (await read()).contexts).toHaveLength(3);
    expect((await read()).plots[0].study).toBeUndefined();
    await button("Investigate", page.locator(".er-data").first()).click();
    await button("Toggle row 2").click();
    await expect(editor.locator("[data-measurement-row='2']")).toHaveAttribute(
      "data-highlighted",
      "true",
    );
    await button("Select measured row 4").click();
    await expect(
      editor.getByRole("table", { name: "Linked source rows" }),
    ).toContainText("31.8");
    await button("Edit view 1").click();
    const label = "Power </script><i>label</i>";
    await editor.getByLabel("Chart title").fill(label);
    await exportView();
    await expect(
      reader.getByText(label, { exact: true }).first(),
    ).toBeVisible();
    await expect(reader.locator("[data-measurement-row='4']")).toHaveAttribute(
      "data-highlighted",
      "true",
    );
    await button("Select measured row 1", reader).click();
    await expect(
      reader.getByRole("table", { name: "Linked source rows" }),
    ).toContainText("10");
    await button("Save and ask agent").click();
    await button("Explain this selection", page).click();
    await expect(
      page
        .locator(".canvas-assistant")
        .getByRole("textbox", { name: /Ask about/ }),
    ).toHaveValue(/saved investigation/);
    await button("Hide chat", page).click();
    await expect
      .poll(
        async () =>
          (await read()).regions.find((r) => r.id === dataset).csvStudy
            ?.selectedRows,
      )
      .toEqual([4]);
    await expect(plot.locator("[data-measurement-row='4']")).toHaveAttribute(
      "data-highlighted",
      "true",
    );
    await expect(
      page.locator(".er-data").first().locator("[data-study-row=true]"),
    ).toHaveCount(1);
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await reader.close();
    await rm(directory, { recursive: true, force: true });
  }
});
console.log(
  "Shared probes, linked measurements, atomic design saves and offline interactive reports pass.",
);
