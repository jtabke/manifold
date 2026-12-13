import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [x, a, b, limit, d, e] = [
    "x = 3 m",
    "a = 2*x",
    "b = a + x",
    "b <= 9 m",
    "d = 2 m",
    "span = 3*d",
  ].map((line, i) => {
    const id = session.create({ x: 110, y: 85 + i * 75 });
    expect(session.write(id, line).ok).toBe(true);
    return id;
  });
  const plot = session.addPlot(b, x);
  session.move(plot, { x: 475, y: 85 });
  const model = "model-span";
  session.createWorksheetModel(
    {
      id: model,
      name: "Span",
      members: [d, e],
      inputs: [d],
      outputs: [e],
      presentation: { folded: true },
    },
    { x: 110, y: 405 },
  );
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1500, height: 950 },
  });
  const panel = page.getByRole("tabpanel", { name: "Inspector", exact: true });
  const trigger = (name) => page.getByRole("button", { name, exact: true });
  const action = (name) => panel.getByRole("button", { name, exact: true });
  const select = (id) =>
    page.locator(`[data-region-id="${id}"] .er-math-line`).click();
  const inspecting = (id) =>
    expect(panel.locator("[data-inspecting]")).toHaveAttribute(
      "data-inspecting",
      id,
    );
  await expect(page.getByLabel("Model Span", { exact: true })).toBeVisible();
  await expect(panel).toBeHidden();
  const before = (await readWorkspace(page)).page;
  await trigger("View").click();
  await page.getByRole("checkbox", { name: "Inspector", exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(panel).toBeVisible();
  await select(b);
  await inspecting(b);
  await expect(panel).toContainText("9 m");
  await expect(panel).toContainText("b = a + x");
  await expect(panel.getByRole("region", { name: "Checks" })).toContainText(
    "met",
  );
  await action("Trace a from inspector").click();
  await expect(trigger("Close value trace")).toBeVisible();
  await trigger("Close value trace").click();
  await select(x);
  await inspecting(x);
  await expect(panel.getByRole("region", { name: "Used by" })).toContainText(
    "6 m",
  );
  expect((await readWorkspace(page)).page).toEqual(before);
  await action("Edit source").click();
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await expect(writer).toHaveValue("x = 3 m");
  await writer.fill("x = 4 m");
  await writer.press("Escape");
  await select(b);
  await expect(panel).toContainText("12 m");
  await expect(panel).toContainText("not met");
  await trigger("Undo").click();
  await expect(panel).toContainText("9 m");
  await page.locator(`[data-plot-id="${plot}"]`).focus();
  await inspecting(plot);
  await action("Fold math").click();
  await expect(page.locator(`[data-region-id="${a}"]`)).toBeHidden();
  await expect(panel).toContainText("9 m");
  await action("Show math").click();
  await expect(page.locator(`[data-region-id="${a}"]`)).toBeVisible();
  await page
    .getByLabel("Model Span", { exact: true })
    .getByRole("heading", { name: "Span" })
    .click();
  await inspecting(model);
  await expect(panel.getByRole("region", { name: "Outputs" })).toContainText(
    "6 m",
  );
  await action("Open in tab").click();
  await expect(
    page.getByRole("tab", { name: "Span", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(`[data-region-id="${d}"]`)).toBeVisible();
  await trigger("Close canvas tab Span").click();
  await inspecting(model);
  await action("Expand model").click();
  await expect(action("Fold model")).toBeVisible();
  await action("Enter model").click();
  await expect(page.locator(`[data-region-id="${d}"]`)).toBeVisible();
  await select(e);
  await inspecting(e);
  await action("Pin").click();
  await expect(page.getByLabel("Pinned worksheet results")).toContainText(
    "6 m",
  );
  await page.getByRole("tab", { name: "Inspector", exact: true }).click();
  await trigger("Close Inspector panel").click();
  await expect(panel).toBeHidden();
  expect(errors).toEqual([]);
});
