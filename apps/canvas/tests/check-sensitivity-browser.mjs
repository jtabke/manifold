import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const ids = ["drive=1", "gain=1", "extra=1", "total=drive+gain+extra"].map(
    (text, i) => {
      const id = session.create({ x: 50, y: 50 + i * 78 });
      expect(session.write(id, text).ok).toBe(true);
      return id;
    },
  );
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 880 },
  });
  const trial = page.locator(".focus-trial");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) => trial.getByLabel(name, { exact: true });
  const state = async () => (await readWorkspace(page)).page;
  const original = await state();
  await click("Focus workspace");
  await click("Explore");
  await click("Explore drive");
  await field("Trial output").selectOption(ids[3]);
  await click("Target");
  await field("Output target").fill("4.5");
  await click("Together");
  await field("Goal for total").selectOption("atLeast");
  await click("Compare assumptions");
  await trial.locator(".sp-setup summary").click();
  await field("Also try selected inputs together").check();
  await trial.locator(".sp-setup summary").click();
  const rows = trial.locator(".sr-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute("data-matched", "true");
  await expect(rows.nth(1)).toHaveAttribute("data-matched", "false");
  await expect(rows.nth(2)).toHaveAttribute("data-matched", "false");
  await field("Target total").fill("9");
  await expect(rows).toHaveCount(0);
  await expect(rows.first()).toHaveAttribute("data-matched", "false");
  await field("Target total").fill("4.5");
  await expect(rows.first()).toHaveAttribute("data-matched", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await rows.first().locator("summary").first().click();
  await expect(trial.locator(".sr-detail")).toBeVisible();
  expect(
    await trial
      .locator(".ft-content")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true);
  await click("Try comparison gain + extra");
  await expect(trial.locator(".ft-axis")).toHaveCount(3);
  expect(await state()).toEqual(original);
  await click("Back to trial");
  await expect(rows).toHaveCount(3);
  await rows.first().locator("summary").first().click();
  await click("Unlock comparison gain + extra");
  await expect(trial.locator(".jt-axis[data-free=true]")).toHaveCount(3);
  await expect(trial.locator(".jr-option").first()).toHaveAttribute(
    "data-matched",
    "true",
  );
  await click("Try joint option 1");
  await click("Accept design");
  await expect.poll(state).not.toEqual(original);
  await page.setViewportSize({ width: 1280, height: 880 });
  await click("Undo");
  await expect.poll(state).toEqual(original);
  expect(errors).toEqual([]);
});
console.log(
  "Grouped assumption comparison, stale readings, mobile preview, range restoration, unlock and one-step Undo pass.",
);
