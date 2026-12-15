import { readDownload } from "./browser-harness.mjs";
import { startWriting } from "./browser-workspace.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { launchBrowser } from "../../../scripts/browser.mjs";
import { MCP_MUTATIONS } from "../src/regions/mcpProtocol.ts";
import { openHeadlessWorkspace } from "../src/headless.ts";

const base = process.env.MANIFOLD_BASE_URL || "http://127.0.0.1:58310";
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [new URL("../../assistant/src/mcp-main.mjs", import.meta.url).pathname],
  env: { ...process.env, MANIFOLD_CANVAS_URL: base },
  stderr: "pipe",
});
const client = new Client({ name: "canvas-browser-test", version: "1" });
const browser = await launchBrowser(chromium);
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
let sessionId;
let replacementClient, replacementTransport;
page.on("pageerror", (error) => errors.push(error.message));
const raw = (name, args = {}) =>
  client.callTool({
    name,
    arguments: {
      ...(MCP_MUTATIONS.includes(name)
        ? { operationId: crypto.randomUUID(), expectedSessionId: sessionId }
        : {}),
      ...args,
    },
  });
const call = async (name, args = {}) => {
  const result = await raw(name, args);
  assert(!result.isError, result.content[0]?.text);
  return JSON.parse(result.content[0].text);
};
const errorCode = (result) => {
  assert(result.isError);
  const { error } = JSON.parse(result.content[0].text);
  assert(error.recovery);
  return error.code;
};
const connectionIndicator = page.getByRole("button", {
  name: "External agent connection",
  exact: true,
});
const connectionPanel = page.getByRole("region", {
  name: "External agent control",
  exact: true,
});
const openDetails = async () => {
  if ((await connectionIndicator.getAttribute("aria-expanded")) !== "true")
    await connectionIndicator.click();
  await expect(connectionPanel).toBeVisible();
};
const disconnect = async () => {
  await openDetails();
  await page
    .getByRole("button", { name: "Disconnect agent", exact: true })
    .click();
  await expect(connectionPanel).toHaveCount(0);
  await expect(connectionIndicator).toHaveAttribute(
    "data-status",
    "disconnected",
  );
  await openDetails();
  await expect(
    page.getByLabel("Agent permissions", { exact: true }),
  ).toBeEnabled();
};
const connect = async (scope) => {
  await page
    .getByLabel("Agent permissions", { exact: true })
    .selectOption(scope);
  const labels = {
    "read-only": "Enable read-only access",
    "proposal-only": "Enable proposals only",
    edit: "Enable edit without compute",
    "full-control": "Enable full control",
  };
  await page.getByRole("button", { name: labels[scope], exact: true }).click();
  await expect(connectionIndicator).toHaveAttribute("data-status", "connected");
  await expect(connectionPanel).toHaveCount(0);
  await expect(connectionIndicator).toHaveAttribute("aria-expanded", "false");
  await expect(connectionIndicator).toBeFocused();
  const connection = await call("connect_canvas");
  sessionId = connection.sessionId;
  assert.equal(connection.scope, scope);
  await openDetails();
  await expect(
    page.getByText(/Client-reported name:.*canvas-browser-test/),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Close agent connection details",
      exact: true,
    })
    .click();
  await expect(connectionPanel).toHaveCount(0);
  assert.equal(
    (await call("connect_canvas")).sessionId,
    sessionId,
    "Closing connection details must not revoke the active grant",
  );
};
try {
  await client.connect(transport);
  const { url } = await call("connect_canvas");
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Enable read-only access", exact: true }),
  ).toBeVisible();
  assert(!page.url().includes("token"));
  assert.equal(
    errorCode(await raw("inspect_workspace")),
    "NO_CANVAS_CONNECTED",
  );
  // Dismissing or declining a request never grants authority or leaves a blocking banner.
  await page
    .getByRole("button", {
      name: "Close agent connection details",
      exact: true,
    })
    .click();
  await expect(connectionPanel).toHaveCount(0);
  assert.equal(
    errorCode(await raw("inspect_workspace")),
    "NO_CANVAS_CONNECTED",
  );
  await openDetails();
  await expect(
    page.getByLabel("Agent permissions", { exact: true }),
  ).toHaveValue("read-only");
  await page
    .getByRole("button", { name: "Decline connection", exact: true })
    .click();
  await expect(connectionIndicator).toHaveCount(0);
  assert.equal(
    errorCode(await raw("inspect_workspace")),
    "NO_CANVAS_CONNECTED",
  );
  await page.goto(url);
  await expect(
    page.getByLabel("Agent permissions", { exact: true }),
  ).toHaveValue("read-only");
  await connect("read-only");
  const initial = await call("inspect_workspace");
  assert.equal((await call("inspect_canvas")).attention.theme, "graphite");
  for (const theme of ["Classic", "Graphite"]) {
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("button", { name: theme, exact: true }).click();
    const canvas = await call("inspect_canvas");
    assert.equal(canvas.attention.theme, theme.toLowerCase());
    assert.equal(canvas.documentId, initial.documentId);
  }
  const exportTool = (await client.listTools()).tools.find(
    ({ name }) => name === "export_workspace",
  );
  assert.deepEqual(exportTool.inputSchema.properties.format.enum, [
    "manifold",
    "json-canvas",
  ]);
  assert(exportTool.annotations.readOnlyHint);
  const emptyMap = await call("export_workspace", {
    format: "json-canvas",
    expectedDocumentId: initial.documentId,
  });
  assert.equal(emptyMap.nodeCount, 0);
  assert.equal(emptyMap.filename, "manifold-workspace.canvas");
  // The compact connection controls remain usable on phones without covering the canvas.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await connectionIndicator.boundingBox();
    assert(bounds.x >= 0 && bounds.x + bounds.width <= width);
    await openDetails();
    const details = await connectionPanel.boundingBox();
    assert(details.x >= 0 && details.x + details.width <= width);
    await connectionPanel.focus();
    await page.keyboard.press("Escape");
    await expect(connectionIndicator).toBeFocused();
    await expect(connectionPanel).toHaveCount(0);
    assert.equal(
      (await call("inspect_workspace")).documentId,
      initial.documentId,
    );
  }
  await page.setViewportSize({ width: 1440, height: 960 });
  await openDetails();
  await page.getByLabel("Document title", { exact: true }).click();
  await expect(connectionPanel).toHaveCount(0);
  assert.equal(
    (await call("inspect_workspace")).documentId,
    initial.documentId,
  );
  assert.equal(
    errorCode(await raw("edit_canvas", { batch: {} })),
    "PERMISSION_DENIED",
  );
  assert.equal(
    errorCode(
      await raw("prepare_edit", {
        explanation: "Not allowed",
        batch: {
          expectedDocumentId: initial.documentId,
          edits: [{ operation: "createNote", text: "no" }],
        },
      }),
    ),
    "PERMISSION_DENIED",
  );
  await disconnect();
  await connect("proposal-only");
  const proposed = await call("prepare_edit", {
    explanation: "A note for human review",
    batch: {
      expectedDocumentId: initial.documentId,
      edits: [{ operation: "createNote", text: "Human-approved assumption" }],
    },
  });
  assert.equal(
    errorCode(
      await raw("apply_proposal", {
        id: proposed.id,
        expectedDocumentId: initial.documentId,
      }),
    ),
    "PERMISSION_DENIED",
  );
  assert.equal(
    (await call("inspect_workspace")).documentId,
    initial.documentId,
  );
  await expect(
    page.getByLabel("1 pending agent proposal", { exact: true }),
  ).toBeVisible();
  await expect(connectionPanel).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 900 });
  const reviewBadgeBounds = await connectionIndicator.boundingBox();
  assert(
    reviewBadgeBounds.x >= 0 &&
      reviewBadgeBounds.x + reviewBadgeBounds.width <= 320,
  );
  await page.setViewportSize({ width: 1440, height: 960 });
  await openDetails();
  const review = page.getByRole("article", {
    name: "External agent proposal",
    exact: true,
  });
  await expect(review).toContainText("A note for human review");
  await review
    .getByText("Review changes and diagnostics", { exact: true })
    .click();
  await expect(review.locator("pre")).toContainText(
    "Human-approved assumption",
  );
  await review.getByRole("button", { name: "Preview on canvas" }).click();
  const spatial = page.getByRole("region", { name: "Agent edit preview" });
  await expect(spatial).toContainText("External proposal");
  await expect(spatial).toContainText("Human-approved assumption");
  await expect(connectionPanel).toHaveCount(0);
  await expect(page.locator("[data-agent-highlight]")).toContainText(
    "Human-approved assumption",
  );
  await spatial.getByRole("button", { name: "Current", exact: true }).click();
  await expect(page.locator("[data-agent-highlight]")).toHaveCount(0);
  assert.equal(
    (await call("inspect_workspace")).documentId,
    initial.documentId,
  );
  await spatial.getByRole("button", { name: "Close external preview" }).click();
  await expect(spatial).toHaveCount(0);
  await expect(review).toContainText("pending");
  await review.getByRole("button", { name: "Preview on canvas" }).click();
  await spatial
    .getByRole("button", { name: "Apply agent proposal", exact: true })
    .click();
  await expect(spatial).toHaveCount(0);
  assert.equal(
    (await call("proposal_status", { id: proposed.id })).status,
    "applied",
  );
  await expect(
    page.getByLabel("1 pending agent proposal", { exact: true }),
  ).toHaveCount(0);
  // Large reviews have no eight-marker cutoff. Disconnect while the preview
  // is still open to verify that a revoked session cannot leave ghosts.
  const acceptedId = (await call("inspect_workspace")).documentId;
  await call("prepare_edit", {
    explanation: "Ten assumptions",
    batch: {
      expectedDocumentId: acceptedId,
      edits: Array.from({ length: 10 }, (_, i) => ({
        operation: "createNote",
        text: "Assumption " + (i + 1),
        at: { x: 100 + 240 * (i % 5), y: 155 + 130 * Math.floor(i / 5) },
      })),
    },
  });
  await openDetails();
  await review
    .filter({ hasText: "Ten assumptions" })
    .getByRole("button", { name: "Preview on canvas" })
    .click();
  await expect(page.locator("[data-agent-highlight]")).toHaveCount(10);
  await expect(
    page.getByRole("button", {
      name: "Inspect proposed change to Assumption 10",
      exact: true,
    }),
  ).toBeVisible();
  await disconnect();
  await expect(spatial).toHaveCount(0);
  await expect(page.locator("[data-agent-highlight]")).toHaveCount(0);
  await connect("edit");
  const baseline = await call("inspect_workspace");
  assert.equal(baseline.documentId, acceptedId);
  const args = {
    operationId: crypto.randomUUID(),
    expectedSessionId: sessionId,
    batch: {
      expectedDocumentId: baseline.documentId,
      edits: [
        {
          operation: "createEquation",
          text: "x := 2 mm",
          as: "input",
          at: { x: 400, y: 150 },
        },
        {
          operation: "createEquation",
          text: "F = (10 N/mm)*x",
          as: "force",
          at: { x: 400, y: 220 },
        },
        { operation: "createModel", family: "spring", as: "spring" },
        {
          operation: "setModelInput",
          model: "$spring",
          input: "displacement",
          value: 3,
        },
      ],
    },
  };
  const accepted = await call("edit_canvas", args);
  await expect(page.getByLabel("Spring model", { exact: true })).toBeVisible();
  const model = (
    await call("inspect_model", { id: accepted.result.aliases.spring })
  ).model;
  assert.equal(
    errorCode(
      await raw("start_compute", {
        expectedDocumentId: accepted.documentId,
        target: model.requests[0].reference,
      }),
    ),
    "PERMISSION_DENIED",
  );
  assert(
    (
      await call("inspect_dependencies", { id: accepted.result.aliases.force })
    ).nodes.some((node) => node.id === accepted.result.aliases.input),
  );
  assert.equal(
    (await call("inspect_selection", { ids: [accepted.result.aliases.input] }))
      .objects[0].region.text,
    "x := 2 mm",
  );
  assert.equal(
    errorCode(await raw("inspect_equation", { id: "missing" })),
    "ITEM_NOT_FOUND",
  );
  const imageTool = (await client.listTools()).tools.find(
    ({ name }) => name === "look_at_canvas",
  );
  assert.deepEqual(imageTool.inputSchema.properties.background.enum, [
    "white",
    "dark",
  ]);
  assert.equal(imageTool.inputSchema.properties.ids.maxItems, 16);
  const id = accepted.result.aliases.input;
  const ids = [id, accepted.result.aliases.force];
  const objects = (await call("inspect_canvas")).objects;
  assert(ids.every((target) => objects.some((object) => object.id === target)));
  let singleHeight;
  for (const [captureArgs, expectedCorner] of [
    [{ id }, [255, 255, 255]],
    [{ id, background: "dark" }, [24, 23, 28]],
    [{ ids, background: "white" }, [255, 255, 255]],
  ]) {
    const captured = await raw("look_at_canvas", captureArgs);
    assert(!captured.isError, captured.content[0]?.text);
    const meta = JSON.parse(captured.content[0].text);
    if (captureArgs.ids) {
      assert.deepEqual(meta.targets, ids);
      assert(meta.height > singleHeight);
    } else {
      assert.equal(meta.target, id);
      singleHeight = meta.height;
    }
    const corner = await page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], {
          type: "image/jpeg",
        }),
      );
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, captured.content[1].data);
    assert(
      corner.every(
        (value, channel) => Math.abs(value - expectedCorner[channel]) < 5,
      ),
    );
  }
  for (const invalid of [
    { id, background: "blue" },
    { background: "dark" },
    { id, ids },
    { ids: [id, id] },
    { ids: [] },
    { ids: Array.from({ length: 17 }, (_, i) => `missing-${i}`) },
  ])
    assert((await raw("look_at_canvas", invalid)).isError);
  assert.equal(
    (await call("inspect_workspace")).documentId,
    accepted.documentId,
  );
  await disconnect();
  await connect("full-control");
  assert.equal(sessionId, args.expectedSessionId);
  assert.deepEqual(
    await call("edit_canvas", args),
    accepted,
    "reconnection does not duplicate accepted work",
  );
  assert.equal(
    (await call("operation_status", { operationId: args.operationId })).status,
    "accepted",
  );
  assert.equal(
    (await call("inspect_workspace", { compact: true })).models.length,
    1,
  );
  assert.equal(
    errorCode(
      await raw("edit_canvas", { ...args, expectedSessionId: "another-tab" }),
    ),
    "RECOVERY_SESSION_CHANGED",
  );
  const started = await call("start_compute", {
    expectedDocumentId: accepted.documentId,
    target: model.requests[0].reference,
  });
  await call("inspect_equation", { id: accepted.result.aliases.input });
  await expect
    .poll(
      async () => (await call("job_status", { jobId: started.jobId })).state,
    )
    .toBe("completed");
  const completion = await call("job_result", { jobId: started.jobId });
  assert.equal(completion.completion.status, "retained");
  assert.equal(completion.completion.receipt.outcome.status, "success");
  await call("cancel_compute", { jobId: started.jobId }); // Already completed is a safe no-op.
  assert((await call("inspect_canvas")).attention.viewport.width > 0);
  const image = await raw("look_at_canvas");
  assert(!image.isError, image.content[0]?.text);
  assert.equal(image.content[1].type, "image");
  const latest = await call("inspect_workspace");
  await call("undo", { expectedDocumentId: latest.documentId });
  await expect(page.getByLabel("Spring model", { exact: true })).toHaveCount(0);
  await call("redo", {
    expectedDocumentId: (await call("inspect_workspace")).documentId,
  });
  await expect(page.getByLabel("Spring model", { exact: true })).toBeVisible();
  await startWriting(page);
  await page
    .getByLabel("Write an engineering region", { exact: true })
    .fill("unaccepted draft");
  assert.equal(
    errorCode(
      await raw("edit_canvas", {
        batch: {
          expectedDocumentId: latest.documentId,
          edits: [{ operation: "createNote", text: "must be rejected" }],
        },
      }),
    ),
    "HUMAN_DRAFT_ACTIVE",
  );
  assert.equal(
    (await call("operation_status", { operationId: args.operationId })).status,
    "accepted",
  );
  assert.equal(
    errorCode(
      await raw("export_workspace", {
        format: "json-canvas",
        expectedDocumentId: (await call("inspect_workspace")).documentId,
      }),
    ),
    "HUMAN_DRAFT_ACTIVE",
  );
  await page.keyboard.press("Escape");
  const expectedDocumentId = (await call("inspect_workspace")).documentId;
  for (const [args, code] of [
    [{ format: "csv", expectedDocumentId }, "INVALID_ARGUMENTS"],
    [
      { format: "json-canvas", expectedDocumentId: initial.documentId },
      "STALE_DOCUMENT",
    ],
  ])
    assert.equal(errorCode(await raw("export_workspace", args)), code);
  const snapshot = await call("export_workspace", {
    expectedDocumentId,
  });
  assert.equal(snapshot.format, "manifold");
  const chunks = [];
  for (let index = 0; index < snapshot.chunkCount; index++)
    chunks.push(
      (await call("read_export", { snapshotId: snapshot.snapshotId, index }))
        .text,
    );
  const native = chunks.join("");
  assert.equal(new Blob([native]).size, snapshot.byteLength);
  const map = await call("export_workspace", {
    format: "json-canvas",
    expectedDocumentId,
  });
  assert.equal(map.format, "json-canvas");
  assert.equal(
    errorCode(
      await raw("read_export", { snapshotId: snapshot.snapshotId, index: 0 }),
    ),
    "SNAPSHOT_NOT_FOUND",
  );
  assert.equal(
    errorCode(
      await raw("read_export", {
        snapshotId: map.snapshotId,
        index: map.chunkCount,
      }),
    ),
    "INVALID_ARGUMENTS",
  );
  const mapChunks = [];
  for (let index = 0; index < map.chunkCount; index++)
    mapChunks.push(
      (await call("read_export", { snapshotId: map.snapshotId, index })).text,
    );
  const mapBytes = mapChunks.join("");
  assert.equal(new Blob([mapBytes]).size, map.byteLength);
  assert.equal(JSON.parse(mapBytes).nodes.length, map.nodeCount);
  await page.getByRole("button", { name: "File", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export JSON Canvas map…", exact: true })
    .click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), map.filename);
  assert.equal(await readDownload(download, "utf8"), mapBytes);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Use .manifold to save the full workspace" }),
  ).toBeVisible();
  assert.equal(
    (await call("inspect_workspace")).documentId,
    expectedDocumentId,
  );
  const restored = await openHeadlessWorkspace(native);
  try {
    assert.equal(restored.exportJsonCanvas().text, mapBytes);
    assert.equal(restored.models().length, 1);
    assert(
      restored
        .worksheet()
        .regions.some((region) => region.text === "Human-approved assumption"),
    );
  } finally {
    restored.dispose();
  }
  // Real transport, worker and IndexedDB access. The user grants file access
  // locally, then the agent works exclusively through the canvas region ID.
  const csv = [
    "time,reading",
    ...Array.from(
      { length: 50000 },
      (_, i) => i + 1 + "," + (i === 49998 ? -42 : i),
    ),
  ].join("\n");
  await page.getByLabel("Import CSV file", { exact: true }).setInputFiles({
    name: "indexed.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  const source = page.locator('[aria-label="Data source indexed.csv"]');
  await expect(source).toBeVisible();
  const discovery = await call("inspect_canvas");
  const [{ id: dataset, rowCount, digest }] = discovery.indexedDatasets;
  assert.equal(rowCount, 50000);
  const rowPage = await call("inspect_canvas", {
    indexedCsv: { dataset, columns: [1] },
    offset: 49998,
    limit: 1,
  });
  assert.deepEqual(rowPage.indexedCsv.items, [{ row: 49999, values: ["-42"] }]);
  const view = { x: 0, y: 1, start: 1, end: 50000 };
  const sampled = await call("inspect_canvas", {
    indexedCsv: { dataset, view, buckets: 1 },
  });
  assert.deepEqual(
    sampled.indexedCsv.points.find((p) => p.row === 49999),
    { row: 49999, x: 49999, y: -42 },
  );
  const analysis = {
    columns: [0, 1],
    derive: [{ name: "Double", formula: "c1 * 2" }],
    filters: [{ column: 0, op: ">=", value: 49998 }],
    group: { by: [], column: 2, op: "sum" },
  };
  const analysisPreview = await call("inspect_canvas", {
    indexedCsv: { dataset, analysis },
  });
  assert.equal(analysisPreview.indexedCsv.matched, 3);
  assert.deepEqual(analysisPreview.indexedCsv.items[0].values, [199908]);
  assert.equal(analysisPreview.documentId, discovery.documentId);
  const changed = await call("edit_canvas", {
    batch: {
      expectedDocumentId: discovery.documentId,
      edits: [
        { operation: "setIndexedCsvView", dataset, view },
        { operation: "setIndexedAnalysis", dataset, analysis },
        {
          operation: "extractIndexedCsv",
          dataset,
          start: 49999,
          count: 2,
          columns: [0, 1],
          at: { x: 450, y: 700 },
          as: "tail",
        },
      ],
    },
  });
  const plotted = await call("inspect_canvas");
  assert.deepEqual(plotted.indexedDatasets[0].view, view);
  assert.deepEqual(plotted.indexedDatasets[0].analysis, analysis);
  const contributors = await call("inspect_canvas", {
    indexedCsv: { dataset, analysis: true, membersOf: 1, columns: [2] },
    offset: 1,
    limit: 1,
  });
  assert.equal(contributors.indexedCsv.total, 3);
  assert.equal(contributors.indexedCsv.items[0].sourceRow, 49999);
  assert.deepEqual(contributors.indexedCsv.items[0].values, [-84]);
  const extracted = plotted.datasets.find(
    (d) => d.id === changed.result.aliases.tail,
  );
  assert.equal(extracted.rowCount, 2);
  assert.equal(extracted.origin.digest, digest);
  assert.equal(extracted.origin.start, 49999);
  const measurement = await call("inspect_canvas", {
    measurement: { dataset: extracted.id, row: 1 },
  });
  assert.equal(measurement.measurement.cells[1].raw, "-42");
  // A brush on an independently projected chart changes the original
  // full-source summary. The raw CSV remains available at the same IDs.
  const brush = { x: 0, y: 1, xRange: [49998, 50000], yRange: [-50, 0] };
  const linked = await call("edit_canvas", {
    batch: {
      expectedDocumentId: changed.documentId,
      edits: [
        {
          operation: "addLinkedAnalysis",
          dataset,
          analysis: {
            columns: [0, 1],
            visual: { layers: [{ mark: "point", x: 0, y: 1 }] },
          },
          as: "scatter",
        },
        {
          operation: "setIndexedSelection",
          dataset: "$scatter",
          selection: brush,
        },
      ],
    },
  });
  const scatter = linked.result.aliases.scatter;
  const filtered = await call("inspect_canvas", {
    indexedCsv: { dataset, analysis: true },
  });
  assert.equal(filtered.indexedCsv.filteredBy, scatter);
  assert.equal(filtered.indexedCsv.matched, 1);
  assert.deepEqual(filtered.indexedCsv.items[0].values, [-84]);
  assert.deepEqual(
    filtered.indexedDatasets.find((item) => item.id === scatter).links,
    {
      ids: [dataset, scatter],
      driver: scatter,
      selection: brush,
    },
  );
  const rawRecord = await call("inspect_canvas", {
    indexedCsv: { dataset, columns: [1] },
    offset: 49999,
    limit: 1,
  });
  assert.deepEqual(rawRecord.indexedCsv.items, [
    { row: 50000, values: ["49999"] },
  ]);
  // Bind the selected result, then move the brush. Both the derived value and
  // ordinary downstream equation must update without another worksheet edit.
  const bound = await call("edit_canvas", {
    batch: {
      expectedDocumentId: linked.documentId,
      edits: [
        {
          operation: "bindIndexedQuantity",
          dataset,
          name: "selectedReading",
          metric: { op: "sum", column: 2 },
          as: "reading",
        },
        {
          operation: "createEquation",
          text: "halfReading = selectedReading / 2",
          as: "half",
        },
      ],
    },
  });
  const { reading, half } = bound.result.aliases;
  const halfReading = async () =>
    (await call("inspect_equation", { id: half })).region.quantity?.value;
  await expect.poll(halfReading).toBe(-42);
  const visibleBinding = (await call("inspect_canvas")).indexedDatasets.find(
    (item) => item.id === dataset,
  ).bindings[0];
  assert.equal(visibleBinding.id, reading);
  assert.equal(visibleBinding.status, "ready");
  assert.equal(visibleBinding.result.value, -84);
  const moved = await call("edit_canvas", {
    batch: {
      expectedDocumentId: bound.documentId,
      edits: [
        {
          operation: "setIndexedSelection",
          dataset: scatter,
          selection: { row: 50000 },
        },
      ],
    },
  });
  await expect.poll(halfReading).toBe(49999);
  const returned = await call("undo", { expectedDocumentId: moved.documentId });
  await expect.poll(halfReading).toBe(-42);
  const unbound = await call("undo", {
    expectedDocumentId: returned.documentId,
  });
  await call("undo", { expectedDocumentId: unbound.documentId });
  const restoredAnalysis = await call("inspect_canvas", {
    indexedCsv: { dataset, analysis: true },
  });
  assert.equal(restoredAnalysis.indexedDatasets.length, 1);
  assert.equal(restoredAnalysis.indexedDatasets[0].links, undefined);
  assert.equal(restoredAnalysis.indexedCsv.matched, 3);
  await call("undo", { expectedDocumentId: restoredAnalysis.documentId });
  const undone = await call("inspect_canvas");
  assert.equal(undone.indexedDatasets[0].view, null);
  assert.equal(undone.indexedDatasets[0].analysis, undefined);
  assert.ok(!undone.datasets.some((d) => d.id === extracted.id));
  await call("undo", { expectedDocumentId: undone.documentId });
  await expect(source).toHaveCount(0);
  await openDetails();
  await page.getByText(/^Agent activity \(/).click();
  await expect(
    page.getByRole("region", { name: "External agent control", exact: true }),
  ).toContainText("canvas-browser-test · edit_canvas · accepted");
  assert(
    (await call("agent_activity")).activity.some(
      (entry) => entry.agent === "canvas-browser-test",
    ),
  );
  await disconnect();
  assert.equal(
    errorCode(await raw("inspect_workspace")),
    "NO_CANVAS_CONNECTED",
  );
  await expect(page.getByLabel("Spring model", { exact: true })).toBeVisible();
  // A replacement MCP process can attach to the same still-open tab without losing recovery.
  replacementTransport = new StdioClientTransport({
    command: process.execPath,
    args: [
      new URL("../../assistant/src/mcp-main.mjs", import.meta.url).pathname,
    ],
    env: { ...process.env, MANIFOLD_CANVAS_URL: base },
    stderr: "pipe",
  });
  replacementClient = new Client({ name: "replacement-agent", version: "1" });
  await replacementClient.connect(replacementTransport);
  const replacementCall = async (name, args = {}) => {
    const result = await replacementClient.callTool({ name, arguments: args });
    assert(!result.isError, result.content[0]?.text);
    return JSON.parse(result.content[0].text);
  };
  const replacementUrl = (await replacementCall("connect_canvas")).url;
  await page.goto(replacementUrl);
  await expect(
    page.getByRole("button", { name: "Enable read-only access", exact: true }),
  ).toBeVisible();
  assert(!page.url().includes("token"));
  await page
    .getByRole("button", { name: "Enable read-only access", exact: true })
    .click();
  await expect(connectionIndicator).toHaveAttribute("data-status", "connected");
  await expect(connectionPanel).toHaveCount(0);
  assert.equal((await replacementCall("connect_canvas")).sessionId, sessionId);
  assert.equal(
    (
      await replacementCall("operation_status", {
        operationId: args.operationId,
      })
    ).status,
    "accepted",
  );
  // Reload starts a new recovery lifetime; old mutation guards must mechanically reject replay.
  await page.reload();
  await page.goto(replacementUrl);
  await expect(
    page.getByLabel("Agent permissions", { exact: true }),
  ).toHaveValue("read-only");
  await page
    .getByLabel("Agent permissions", { exact: true })
    .selectOption("full-control");
  await page
    .getByRole("button", { name: "Enable full control", exact: true })
    .click();
  await expect(connectionIndicator).toHaveAttribute("data-status", "connected");
  await expect(connectionPanel).toHaveCount(0);
  assert.notEqual(
    (await replacementCall("connect_canvas")).sessionId,
    sessionId,
  );
  assert.equal(
    (
      await replacementCall("operation_status", {
        operationId: args.operationId,
      })
    ).status,
    "unknown",
  );
  assert.equal(
    errorCode(
      await replacementClient.callTool({
        name: "edit_canvas",
        arguments: args,
      }),
    ),
    "RECOVERY_SESSION_CHANGED",
  );
  assert.deepEqual(errors, []);
  console.log(
    "canvas MCP browser: four scopes, human approval, focused reads, stable recovery across reconnect, async jobs, activity, native export, shared history and draft/revocation guards passed",
  );
} finally {
  await browser.close();
  await client.close();
  await transport.close();
  await replacementClient?.close();
  await replacementTransport?.close();
}
