import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const ids = ["x = 3 m", "a = 2*x", "b = a + x", "b <= 9 m"].map((line, i) => {
    const id = session.create({ x: 120, y: 110 + 90 * i });
    expect(session.write(id, line).ok).toBe(true);
    return id;
  });
  // The second line of this external plot also crosses the new boundary.
  const plot = session.addPlot(ids[2], ids[0], [ids[1]]);
  session.move(plot, { x: 620, y: 110 });
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 800 },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const row = (id) => page.locator(`[data-region-id="${id}"]`);
  const current = async () => (await readWorkspace(page)).page;
  const card = page.getByLabel("Model Length calculation", { exact: true });
  const result = card.getByRole("button", {
    name: "Inspect model output b",
    exact: true,
  });
  for (const id of ids) await row(id).click({ modifiers: ["Shift"] });
  await button("Fold into model").click();
  const review = page.getByRole("dialog", { name: "Review model interface" });
  await expect(review.getByLabel("Start folded")).toBeChecked();
  await review.getByLabel("Model name").fill("Length calculation");
  await button("Create model").click();
  await expect(card).toHaveAttribute("data-folded", "true");
  await expect(result).toContainText("9 m");
  await expect(card).toContainText("1 check passed");
  for (const id of ids) await expect(row(id)).toBeHidden();
  await expect
    .poll(async () => (await current()).models?.[0]?.outputs)
    .toEqual([ids[2], ids[0], ids[1]]);
  // Undo the model creation from its own tab. The removed model cannot
  // survive in either pane or break restoration of the parent canvas.
  await button("Open Length calculation in new tab").click();
  await expect(row(ids[0])).toBeVisible();
  await button("Compare tabs").click();
  await expect(
    page.getByRole("region", { name: "Comparison canvas" }),
  ).toBeVisible();
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(
    page.getByRole("tab", { name: "Length calculation" }),
  ).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("region", { name: "Comparison canvas" }),
  ).toHaveCount(0);
  await expect(card).toBeHidden();
  for (const id of ids) await expect(row(id)).toBeVisible();
  await button("Redo").click();
  await expect(card).toHaveAttribute("data-folded", "true");
  await expect
    .poll(async () => (await current()).models?.[0]?.presentation?.folded)
    .toBe(true);
  await page.reload();
  await expect(card).toHaveAttribute("data-folded", "true");
  await button("Vary x").press("ArrowRight");
  await expect(result).not.toContainText("9 m");
  await expect(card).toContainText("Failed");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(result).toContainText("9 m");
  await button("Expand model Length calculation").click();
  await expect(card).toHaveAttribute("data-detail", "interface");
  await card.getByLabel("Detail for Length calculation").selectOption("detail");
  await expect(card.getByLabel("Model calculation preview")).toBeVisible();
  await button("Fold model Length calculation").click();
  await expect(card).toHaveAttribute("data-folded", "true");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(card).toHaveAttribute("data-detail", "detail");
  await button("Redo").click();
  await result.click();
  await expect(page.getByLabel("Model quantity trace")).toContainText("a");
  await page.getByText("Go to definition", { exact: false }).click();
  await expect(row(ids[2])).toBeVisible();
  await expect(page.locator("main.er-app")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await row(ids[2]).locator(".er-math-line").dblclick();
  const writer = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  await expect(writer).toHaveValue("b = a + x");
  await writer.fill("b = a + 2*x");
  await writer.press("Escape");
  await button("Back through models").click();
  await expect(result).toContainText("12 m");
  await expect(card).toHaveAttribute("data-folded", "true");
  await card.getByRole("button", { name: /Failed/ }).click();
  await expect(row(ids[3])).toBeVisible();
  await button("Back through models").click();
  await expect(card).toHaveAttribute("data-folded", "true");
  await expect(page.locator("main.er-app")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.locator(`[data-plot-id="${plot}"]`).focus();
  await button("Edit source").click();
  await expect(writer).toHaveValue("b = a + 2*x");
  await writer.fill("b = 3*a");
  await writer.press("Escape");
  await button("Back through models").click();
  await expect(result).toContainText("18 m");
  await expect(card).toHaveAttribute("data-folded", "true");
  await button("Enter model Length calculation").click();
  await expect(row(ids[3])).toBeVisible();
  await expect(page.locator("main.er-app")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await row(ids[3]).locator(".er-math-line").dblclick();
  await writer.fill("b <= missing");
  await writer.press("Escape");
  await button("Back through models").click();
  await expect(card.getByRole("button", { name: /Unresolved/ })).toContainText(
    "missing",
  );
  await expect(card).not.toContainText("check passed");
  expect(errors).toEqual([]);
  console.log(
    "Worksheet model folding: selection, port defaults, live edits, checks, detail, navigation, persistence and Undo pass.",
  );
});
