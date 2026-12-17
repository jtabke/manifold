import { expect } from "@playwright/test";
import { RegionSession } from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const [a, b, out] = [
    "width=3",
    "height=4",
    "area=width*height*factor",
    "factor=1",
  ].map((text, i) => {
    const id = session.create({ x: 55, y: 60 + 100 * i });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const problem = saveEngineeringProblem(session, {
    name: "Envelope",
    space: {
      variables: [a, b].map((id) => ({ id, low: 2, high: 6, steps: 5 })),
      objective: { id: out, mode: "max" },
      requirements: [],
      cases: [],
    },
    limits: { [out]: 10 },
    stress: {
      ranges: [{ input: a, low: -0.25, high: 0.25 }],
      samples: 4,
      corners: true,
      seed: 17,
    },
  });
  const { page, errors } = await openCanvasPage(browser, {
    storage: legacyWorkspace(session.state, []),
    viewport: { width: 1470, height: 1000 },
  });
  session.dispose();
  const read = async () => (await readWorkspace(page)).page;
  const before = await read();
  const pane = page.getByRole("region", { name: "Live design", exact: true });
  const findings = pane.getByRole("region", { name: "Design discovery" });
  const click = (name) =>
    pane.getByRole("button", { name, exact: true }).click();
  const field = (name) => pane.getByLabel(name, { exact: true });
  const source = page.locator(`[data-region-id="${out}"]`).first();
  await source.click({ position: { x: 4, y: 4 } });
  await page.getByRole("button", { name: "Live design for selection" }).click();
  const related = pane.getByRole("region", { name: "Related study" });
  await expect(related).toContainText("worst score 11");
  await field("Value of width").fill("1.8");
  await field("Value of width").press("Tab");
  await expect(related).toContainText("Different bounds");
  await click("Reset live design");
  await click("Explore study");
  await expect(field("Live study")).toHaveValue(problem);
  await expect(pane.locator(".ld-outcome strong")).toContainText("11");
  await expect(findings).toContainText("What to verify · 2");
  const row = findings.locator(".lf-item").first();
  await row.locator("summary").hover();
  await expect(page.locator(".ldm-finding")).toBeVisible();
  await expect(source.locator(".ld-trial-value")).toBeVisible();
  await row.locator("summary").click();
  await expect(row).toContainText("Misses limits");
  await click("Explore point");
  await expect(pane.locator(".ld-outcome")).toContainText("Outside limits");
  await click("Restore pin");
  await expect(pane.locator(".ld-outcome")).toContainText("Meets limits");
  await click("Pause discovery");
  await expect(findings).toContainText("Paused");
  await field("Goal limit").fill("14");
  await click("Resume discovery");
  await expect(findings).toContainText("Current miss");
  await row.locator("summary").click();
  await click("Explore point");
  await expect(pane.locator(".ld-outcome")).toContainText("Meets limits");
  expect(await read()).toEqual(before);

  const value = await field("Value of width").inputValue();
  await click("Discovery notebook");
  await field("Discovery name").fill("More area");
  await click("Save discovery");
  await expect
    .poll(async () => (await read()).problems[0].discoveries?.length)
    .toBe(1);
  await expect(field("Goal limit")).toHaveValue("14");
  await click("Close live design");
  await page.reload();
  await page.getByRole("button", { name: "Open live design" }).click();
  await click("Discovery notebook");
  await expect(findings).toContainText("More area");
  await click("Rerun");
  await expect(field("Goal limit")).toHaveValue("14");
  await expect(field("Value of width")).toHaveValue(value);
  await expect(findings).toContainText("Search evidence");
  await click("Discovery notebook");
  await click("Remove More area");
  await expect.poll(read).toEqual(before);
  await click("Close live design");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect
    .poll(async () => (await read()).problems[0].discoveries?.length)
    .toBe(1);
  await page.getByRole("button", { name: "Open live design" }).click();
  await click("Other inputs · 1");
  await field("Explore factor").check();
  await field("high factor").fill("0.95");
  await click("Branch and search");
  await expect(findings).toContainText("include the worksheet value");
  await field("high factor").fill("1.25");
  await click("Branch and search");
  await expect(field("Value of factor")).toHaveValue("1");
  await expect.poll(async () => (await read()).problems?.length).toBe(2);
  const saved = (await read()).problems;
  expect(saved[1].stress).toEqual(saved[0].stress);
  expect(
    saved[1].discoveries[0].live.inputs[saved[1].space.variables[2].id],
  ).toBe(1);
  await expect(findings).toContainText("3 of 3 inputs probed");
  await page.setViewportSize({ width: 390, height: 780 });
  await expect
    .poll(() => pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    .toBe(true);
  expect(errors).toEqual([]);
  await page.close();
});
