import { expect } from "@playwright/test";
import { archive } from "../src/regions/artifacts.ts";
import { RegionSession } from "../src/regions/document.ts";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [x, a, result, check] = [
    "x = 3 m",
    "a = 2*x",
    "span = a+x",
    "span <= 7 m",
  ].map((line, index) => {
    const id = session.create({ x: 150, y: 120 + index * 105 });
    expect(session.write(id, line).ok).toBe(true);
    return id;
  });
  session.setScene((scene) => ({
    ...scene,
    groups: [
      {
        id: "drivers",
        name: "Drivers",
        members: [x, a],
        layout: "stack",
        collapsed: true,
      },
      {
        id: "results",
        name: "Outputs",
        members: [result, check],
        layout: "stack",
      },
    ],
  }));
  const storage = archive(session.native());
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, { storage });
  const row = (id) => page.locator(`[data-region-id="${id}"] .er-math-line`);
  await expect(row(result)).toBeVisible();
  await expect(row(x)).toBeHidden();
  const before = (await readWorkspace(page)).page;
  await page.locator(`[data-region-id="${result}"] button.er-result`).click();
  const inspector = page.getByLabel("Result inspector", { exact: true });
  const camera = () =>
    page
      .locator(".er-canvas")
      .evaluate((element) => [
        element.scrollLeft,
        element.scrollTop,
        element.querySelector(".er-world").style.transform,
      ]);
  const lens = page.getByRole("dialog", { name: "Relationship lens" });
  const card = (id) => lens.locator(`[data-lens-id="${id}"]`);
  const button = (name) => lens.getByRole("button", { name, exact: true });
  await expect(inspector).toBeVisible();
  const original = await camera();
  await inspector.getByRole("button", { name: "Relationship lens" }).click();
  await expect(lens).toBeVisible();
  await expect(card(x)).toHaveCount(1);
  await expect(card(x)).toContainText("Shared");
  await expect(card(x)).toContainText("Drivers");
  await expect(card(result)).toContainText("Outputs");
  await expect(card(result)).toHaveAttribute("aria-current", "true");
  await expect(card(check)).toHaveAttribute("data-alert", "true");
  await expect(card(x)).not.toHaveCSS("transition-duration", "0s");
  await button("Downstream").click();
  await expect(card(a)).toHaveCount(0);
  await expect(card(check)).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await button("Upstream").click();
  await expect(card(check)).toHaveCount(0);
  await expect(card(x)).toHaveCSS("transition-duration", "0s");
  await expect(card(x)).toHaveCSS("animation-name", "none");
  await card(x).click();
  await expect(card(x)).toHaveAttribute("aria-current", "true");
  await expect(button("Both")).toHaveAttribute("aria-pressed", "true");
  await button("Back").click();
  await expect(button("Upstream")).toBeFocused();
  await expect(button("Upstream")).toHaveAttribute("aria-pressed", "true");
  await expect(card(result)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await expect(lens).toBeHidden();
  await expect(row(x)).toBeHidden();
  await expect(row(result)).toBeVisible();
  expect(await camera()).toEqual(original);
  await expect(page.locator(`[data-region-id="${result}"]`)).toHaveClass(
    /is-selected/,
  );
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page
    .getByRole("button", { name: "Relationship lens", exact: true })
    .click();
  await expect(card(result)).toHaveAttribute("aria-current", "true");
  await button("Close relationship lens").click();
  await expect(lens).toBeHidden();
  expect((await readWorkspace(page)).page).toEqual(before);
  expect(errors).toEqual([]);
});
