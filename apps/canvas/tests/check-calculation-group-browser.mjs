import { launchBrowser } from "../../../scripts/browser.mjs";
import { startWriting } from "./browser-workspace.mjs";
import { chromium, expect } from "@playwright/test";

const browser = await launchBrowser(chromium);
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.setDefaultTimeout(8000);
  await page.goto(process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310");
  await startWriting(page);
  const editor = page.getByLabel("Write an engineering region", {
    exact: true,
  });
  for (const text of ["Power_out = F*v", "v = 3 m/s", "F = 20 N"]) {
    await editor.fill(text);
    await editor.press("Enter");
  }
  await editor.press("Escape");
  const rows = page.locator(".er-region[data-region-id]");
  await expect(rows).toHaveCount(3);
  const boxes = () =>
    rows.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, height } = node.getBoundingClientRect();
        return { x, y, height };
      }),
    );
  const before = await boxes();
  for (const index of [0, 1, 2])
    await rows.nth(index).click({
      position: { x: 400, y: 25 },
      modifiers: index ? ["Shift"] : [],
    });
  await expect(
    page.getByRole("toolbar", { name: "Canvas selection" }),
  ).toContainText("3 selected");
  await page
    .getByRole("toolbar", { name: "Canvas selection" })
    .getByRole("button", { name: "Arrange calculation", exact: true })
    .click();
  const grip = page.getByRole("button", { name: "Move canvas group" });
  await expect(grip).toBeVisible();
  const stacked = async () => {
    const [p, v, f] = await boxes();
    return (
      v.x === p.x && f.x === p.x && v.y + v.height < f.y && f.y + f.height < p.y
    );
  };
  await expect.poll(stacked).toBe(true);
  const relationSpread = () =>
    rows.evaluateAll((nodes) => {
      const left = nodes.map(
        (row) =>
          row
            .querySelector(".er-math-line > math > mrow > mo")
            .getBoundingClientRect().left,
      );
      return Math.max(...left) - Math.min(...left);
    });
  await expect.poll(relationSpread).toBeLessThan(1);
  const grouped = await boxes();
  const { x, y } = await grip.boundingBox();
  await page.mouse.move(x + 5, y + 5);
  await page.mouse.down();
  await page.mouse.move(x + 225, y + 105, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(async () =>
      (await boxes()).every((row, i) => row.x > grouped[i].x + 150),
    )
    .toBe(true);
  await expect.poll(stacked).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(boxes).toEqual(grouped);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(grip).toHaveCount(0);
  await expect.poll(boxes).toEqual(before);
  await expect.poll(relationSpread).toBeGreaterThan(10);
} finally {
  await browser.close();
}
