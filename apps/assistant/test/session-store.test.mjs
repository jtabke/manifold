import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openDurableSessionManager,
  sanitizeSessionKey,
  sessionFilePath,
} from "../src/session-store.mjs";
import { startManagedCompanion } from "../src/managed.mjs";

test("session-store validates keys and rejects path traversal", () => {
  assert.equal(sanitizeSessionKey(undefined), undefined);
  assert.equal(sanitizeSessionKey(""), undefined);
  assert.equal(sanitizeSessionKey("doc-123:pin-abc_1"), "doc-123:pin-abc_1");
  assert.throws(
    () => sanitizeSessionKey("../escape"),
    /Invalid assistant session key/,
  );
  assert.throws(
    () => sanitizeSessionKey("a/b"),
    /Invalid assistant session key/,
  );
  assert.throws(
    () => sanitizeSessionKey("a.jsonl"),
    /Invalid assistant session key/,
  );
  assert.throws(
    () => sanitizeSessionKey("x".repeat(121)),
    /Invalid assistant session key/,
  );
});

test("openDurableSessionManager persists and resumes Pi session entries locally", () => {
  const dir = mkdtempSync(join(tmpdir(), "manifold-sessions-"));
  try {
    const key = "doc-alpha:pin-thermal";
    const file = sessionFilePath(key, dir);
    assert.ok(file.startsWith(dir));
    assert.ok(!file.includes("doc-alpha")); // hashed filename

    const sm1 = openDurableSessionManager(key, { cwd: dir, sessionDir: dir });
    assert.equal(sm1.isPersisted(), true);
    sm1.appendCustomEntry("manifold-test", { note: "persist-me" });
    sm1.appendMessage({
      role: "user",
      content: [{ type: "text", text: "Check thermal margin at 58C" }],
      timestamp: Date.now(),
    });
    assert.ok(existsSync(file));

    // Reopen from disk in a fresh manager instance
    const sm2 = openDurableSessionManager(key, { cwd: dir, sessionDir: dir });
    const entries = sm2.getEntries();
    assert.ok(
      entries.some(
        (e) =>
          e.type === "message" &&
          e.message?.role === "user" &&
          e.message?.content?.[0]?.text === "Check thermal margin at 58C",
      ),
      "Expected user message to survive reopening the durable session",
    );

    // Without sessionKey, stays strictly in-memory
    const mem = openDurableSessionManager(undefined, {
      cwd: dir,
      sessionDir: dir,
    });
    assert.equal(mem.isPersisted(), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("managed companion forwards valid sessionKey and rejects invalid sessionKey", async () => {
  const origin = "http://127.0.0.1:58310";
  const received = [];
  const companion = await startManagedCompanion({
    origins: [origin],
    configuration: async () => ({
      defaultProvider: "t",
      defaultModel: "m",
      providers: [],
    }),
    factory: async (_p, _m, _k, opts) => {
      received.push(opts.sessionKey);
      return async () => ({ subscribe() {}, async prompt() {}, dispose() {} });
    },
  });
  try {
    const post = (payload) => {
      const url = new URL(companion.url.replace("ws:", "http:"));
      url.pathname = "/connect";
      return fetch(url, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    };
    const okRes = await post({
      provider: "t",
      model: "m",
      sessionKey: "doc-1:pin-42",
    });
    assert.equal(okRes.status, 200);
    assert.deepEqual(received, ["doc-1:pin-42"]);

    const badRes = await post({
      provider: "t",
      model: "m",
      sessionKey: "../../etc/passwd",
    });
    assert.equal(badRes.status, 400);
  } finally {
    await companion.close();
  }
});
