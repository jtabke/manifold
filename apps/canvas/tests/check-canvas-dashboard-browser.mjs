import { expect } from "@playwright/test";
import { openCanvasPage, withCanvasBrowser } from "./browser-harness.mjs";
import { readWorkspace } from "./browser-workspace.mjs";
import { legacyWorkspace } from "./legacy-workspace-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";
import { MEMORY_STORAGE } from "../src/regions/workspaceMemory.ts";

await withCanvasBrowser(async (browser) => {
  const session = new RegionSession();
  const empty = await openCanvasPage(browser, {
    storage: legacyWorkspace(session.state, []),
  });
  await empty.page.getByRole("button", { name: "New dashboard" }).click();
  await expect(
    empty.page.getByText("Start with a worksheet model"),
  ).toBeVisible();
  await expect(empty.page.getByLabel("Add model to dashboard")).toHaveCount(0);
  expect(empty.errors).toEqual([]);
  await empty.context.close();
  const [x, y, z, check, width, area] = [
    "x = 3 m",
    "y = 2*x",
    "z = 3*y",
    "z <= 18 m",
    "width = 2 m",
    "area = width*width",
  ].map((text, i) => {
    const id = session.create({ x: 110, y: 80 + i * 70 });
    expect(session.write(id, text).ok).toBe(true);
    return id;
  });
  const create = (name, members, inputs, outputs, i) => {
    const id = "model-" + name.toLowerCase();
    session.createWorksheetModel(
      { name, id, members, inputs, outputs, presentation: { folded: true } },
      { x: 110 + i * 410, y: 90 },
    );
    return id;
  };
  const drive = create("Drive", [x, y], [x], [y], 0);
  const receiver = create(
    "Receiver",
    [z, check, width, area],
    [y, width],
    [z, area],
    1,
  );
  const panel = create("Panel", [width, area], [width], [area], 0);
  const storage = legacyWorkspace(session.state, []);
  session.dispose();
  const { page, errors } = await openCanvasPage(browser, {
    storage,
    viewport: { width: 1340, height: 840 },
  });
  const dashboard = page.getByRole("region", { name: "Model dashboard" });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const card = (id) => dashboard.locator(`[data-dashboard-model="${id}"]`);
  const state = async () => (await readWorkspace(page)).page;
  const memory = () =>
    page.evaluate((key) => {
      const tabs = JSON.parse(localStorage.getItem(key) || "null")?.tabs;
      return tabs?.items.find((t) => t.id === tabs.active)?.dashboard;
    }, MEMORY_STORAGE);
  const ids = () =>
    dashboard
      .locator("[data-dashboard-model]")
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.dashboardModel));
  const before = await state();
  await button("New dashboard").click();
  await expect(dashboard).toBeVisible();
  expect(await ids()).toEqual([drive, receiver]);
  await expect(card(receiver)).toContainText("18 m");
  const tile = await card(receiver).boundingBox();
  const exterior = await card(receiver)
    .locator("[data-dashboard]")
    .boundingBox();
  expect(exterior.width).toBeGreaterThanOrEqual(tile.width - 2);
  await dashboard
    .getByRole("button", { name: "Connections", exact: true })
    .click();
  const links = dashboard.getByRole("region", {
    name: "Dashboard connections",
  });
  await expect(links).toContainText("y = 6 m");
  await expect(links).toContainText("z = 3*y");
  await links.getByRole("button", { name: "Receiver" }).click();
  await expect(card(receiver)).toBeFocused();
  expect(await state()).toEqual(before);
  await card(drive)
    .getByRole("button", { name: "Vary x", exact: true })
    .press("ArrowRight");
  await expect(card(receiver)).toContainText("Failed");
  await expect(links).not.toContainText("y = 6 m");
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(card(receiver)).toContainText("18 m");
  await expect(links).toContainText("y = 6 m");
  await dashboard.getByLabel("Add model to dashboard").selectOption(panel);
  await expect(card(panel)).toBeVisible();
  await button("Arrange").click();
  await button("Move Panel earlier").click();
  expect(await ids()).toEqual([drive, panel, receiver]);
  await button("Remove Drive from dashboard").click();
  await expect(card(drive)).toHaveCount(0);
  await expect(links).toContainText("No direct worksheet connections");
  await button("Done").click();
  await expect.poll(memory).toEqual([panel, receiver]);
  expect(await state()).toEqual(before);
  await page.reload();
  await expect(dashboard).toBeVisible();
  expect(await ids()).toEqual([panel, receiver]);
  await page.setViewportSize({ width: 390, height: 850 });
  await expect
    .poll(
      async () =>
        (await card(receiver).boundingBox()).y >
        (await card(panel).boundingBox()).y,
    )
    .toBe(true);
  expect(
    await dashboard.evaluate(
      (node) => node.scrollWidth <= node.clientWidth + 1,
    ),
  ).toBe(true);
  await card(panel)
    .getByRole("button", { name: "Enter model Panel", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Panel", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(`[data-region-id="${area}"]`)).toBeVisible();
  await button("Close canvas tab Panel").click();
  await expect(dashboard).toBeVisible();
  await button("Arrange").click();
  await button("Remove Receiver from dashboard").click();
  await button("Remove Panel from dashboard").click();
  await expect(dashboard).toContainText("Choose models to watch together");
  expect(await state()).toEqual(before);
  expect(errors).toEqual([]);
});
