import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [supply, , , power] = [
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
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1280, height: 900 },
  });
  const trial = page.locator(".focus-trial");
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true });
  const action = (name) => button(name, trial).click();
  const start = async () => {
    await button("Explore").click();
    await button("Explore supply").click();
    await expect(trial).toBeVisible();
  };
  const value = trial.getByLabel("Exploration value supply");
  const set = async (n) => {
    await value.fill(String(n));
    await value.press("Enter");
  };
  const state = async () => (await readWorkspace(page)).page;
  const original = await state();
  const focus = button("Focus workspace");
  await expect(focus).toHaveAttribute("aria-pressed", "false");
  await focus.click();
  await page.reload();
  await expect(focus).toHaveAttribute("aria-pressed", "true");
  const shelf = page.getByRole("region", { name: "Candidate shelf" });
  const table = shelf.getByRole("table", { name: "Candidate comparison" });
  const row = (name) =>
    table
      .locator("tbody tr")
      .filter({ has: page.getByRole("rowheader", { name, exact: true }) });
  const open = (name) => button("Explore candidate " + name, shelf).click();
  const save = async (name) => {
    await action("Save candidate");
    const draft = trial.getByLabel("Candidate name");
    await draft.fill(name);
    await draft.press("Enter");
  };
  await start();
  await set(16);
  await save("Peak");
  await expect(row("power").locator("td")).toHaveText(["32 W", "18 W", "32 W"]);
  await expect(value).toHaveValue("16");
  await expect.poll(async () => (await state()).contexts.length).toBe(2);
  expect((await state()).active).toBe("original");
  expect((await state()).regions).toEqual(original.regions);
  await button("Undo").click();
  await expect(button("Explore candidate Peak", shelf)).toHaveCount(0);
  await expect(value).toHaveValue("16");
  await button("Redo").click();
  await expect(button("Explore candidate Peak", shelf)).toBeVisible();
  await save("peak");
  await expect(trial.getByRole("alert")).toContainText("different name");
  await action("Cancel naming candidate");
  await action("Add input");
  await action("Add resistance");
  const resistance = trial.getByLabel("Exploration value resistance");
  await resistance.fill("10");
  await resistance.press("Enter");
  await action("Vary supply in trial");
  await set(15);
  await action("Set reference");
  await save("Efficient");
  await set(14);
  await action("Table");
  await expect(row("power").locator("td")).toHaveText([
    "19.6 W",
    "18 W",
    "22.5 W",
    "32 W",
  ]);
  await button("Use Peak as reference", shelf).click();
  await expect(trial.locator(".tv-readings")).toContainText("32 W");
  await expect(trial.locator(".tv-readings")).toContainText("19.6 W");
  await expect(value).toHaveValue("14");
  await button("Use Efficient as reference", shelf).click();
  await open("Peak");
  await expect(value).toHaveValue("16");
  await expect(trial.locator(".tv-held")).toContainText("resistance = 8");
  await set(13);
  await save("Peak variant");
  await action("Back to trial");
  await expect(value).toHaveValue("14");
  await expect(
    trial.getByRole("table", { name: "Trial samples" }),
  ).toBeVisible();
  await expect(trial.locator(".tv-readings")).toContainText("22.5 W");
  await expect(row("power").locator("td")).toHaveText([
    "19.6 W",
    "18 W",
    "21.125 W",
    "22.5 W",
    "32 W",
  ]);
  await button("Choose candidates", shelf).click();
  await shelf.getByLabel("Peak", { exact: true }).uncheck();
  await button("Done", shelf).click();
  await expect(row("power").locator("td")).toHaveCount(4);
  await button("Checks", shelf).click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await button("All", shelf).click();
  await shelf.getByLabel("Filter candidate rows").fill("resist");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(row("resistance")).toBeVisible();
  await action("Cancel");
  await expect.poll(async () => (await state()).contexts.length).toBe(4);
  const saved = await state();
  expect(saved.active).toBe("original");
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Candidates").click();
  await expect(row("power").locator("td")).toHaveText([
    "18 W",
    "21.125 W",
    "22.5 W",
    "32 W",
  ]);
  await open("Efficient");
  await expect(shelf).toHaveCount(0);
  await expect(trial).toBeVisible();
  await trial.getByLabel("Trial output").selectOption(power);
  await expect(trial.locator(".tv-readings")).toContainText("22.5 W");
  await action("Cancel");
  expect(await state()).toEqual(saved);
  expect(errors).toEqual([]);
});
console.log(
  "Named trial capture, Undo, comparison, filters, reversible branches and mobile reopen pass.",
);
