/** Bounded, local-only durable Pi session store keyed by workspace or Intent Pin ID.
 * Never stores API keys, tokens, or credentials (those remain memory-only in ModelRuntime). */
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { CanvasSettingsError } from "./canvas-settings.mjs";

const SESSION_KEY_PATTERN = /^[A-Za-z0-9:_-]{1,120}$/;

export function defaultSessionDir() {
  return join(homedir(), ".manifold", "assistant-sessions");
}

/** Validate an optional sessionKey; returns undefined when omitted, throws CanvasSettingsError when invalid. */
export function sanitizeSessionKey(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !SESSION_KEY_PATTERN.test(value)) {
    throw new CanvasSettingsError(
      "Invalid assistant session key; expected 1–120 alphanumeric, colon, hyphen, or underscore characters",
    );
  }
  return value;
}

/** Deterministic, path-traversal-proof filename under sessionDir for a validated sessionKey. */
export function sessionFilePath(sessionKey, sessionDir = defaultSessionDir()) {
  const safe = sanitizeSessionKey(sessionKey);
  if (!safe) return undefined;
  const hash = createHash("sha256").update(safe).digest("hex").slice(0, 32);
  return join(sessionDir, `${hash}.jsonl`);
}

/** Open a durable Pi SessionManager when sessionKey is given, or an in-memory session otherwise. */
export function openDurableSessionManager(
  sessionKey,
  { cwd = process.cwd(), sessionDir = defaultSessionDir() } = {},
) {
  const safe = sanitizeSessionKey(sessionKey);
  if (!safe) return SessionManager.inMemory(cwd);
  mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  const filePath = sessionFilePath(safe, sessionDir);
  return SessionManager.open(filePath);
}
