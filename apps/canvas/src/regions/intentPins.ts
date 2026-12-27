/** Resumable spatial Intent Pins persisted per document in browser storage (keeps .manifold clean). */
import type { Point } from "./document.ts";

export const MAX_INTENT_PINS = 24;

export type IntentPin = Readonly<{
  id: string;
  label: string;
  intent: string;
  at: Readonly<Point>;
  focusIds: readonly string[];
  derivationId?: string;
  updatedAt: number;
}>;

const STORAGE_PREFIX = "manifold.intent-pins.v1:";

function isValidPin(value: unknown): value is IntentPin {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const at = v.at as Record<string, unknown> | undefined;
  return (
    typeof v.id === "string" &&
    v.id.length >= 1 &&
    v.id.length <= 120 &&
    typeof v.label === "string" &&
    v.label.length >= 1 &&
    v.label.length <= 160 &&
    typeof v.intent === "string" &&
    v.intent.length <= 2000 &&
    !!at &&
    typeof at.x === "number" &&
    Number.isFinite(at.x) &&
    typeof at.y === "number" &&
    Number.isFinite(at.y) &&
    Array.isArray(v.focusIds) &&
    v.focusIds.every((id) => typeof id === "string") &&
    typeof v.updatedAt === "number" &&
    Number.isFinite(v.updatedAt) &&
    (v.derivationId === undefined || typeof v.derivationId === "string")
  );
}

export function intentPinsKey(documentId: string) {
  return STORAGE_PREFIX + documentId;
}

export function readIntentPins(documentId: string): IntentPin[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(intentPinsKey(documentId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidPin).slice(0, MAX_INTENT_PINS);
  } catch {
    return [];
  }
}

export function writeIntentPins(
  documentId: string,
  pins: readonly IntentPin[],
): IntentPin[] {
  const valid = pins.filter(isValidPin).slice(0, MAX_INTENT_PINS);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(intentPinsKey(documentId), JSON.stringify(valid));
    } catch {
      // Storage quota or private-mode failures must never block canvas work.
    }
  }
  return valid;
}

export function upsertIntentPin(
  documentId: string,
  pin: Omit<IntentPin, "id" | "updatedAt"> & { id?: string },
): IntentPin[] {
  const existing = readIntentPins(documentId);
  const id = pin.id ?? `pin-${crypto.randomUUID().slice(0, 8)}`;
  const next: IntentPin = {
    id,
    label: pin.label.trim().slice(0, 160) || "Intent",
    intent: pin.intent.slice(0, 2000),
    at: { x: Math.round(pin.at.x), y: Math.round(pin.at.y) },
    focusIds: [...new Set(pin.focusIds)],
    ...(pin.derivationId ? { derivationId: pin.derivationId } : {}),
    updatedAt: Date.now(),
  };
  const filtered = existing.filter((p) => p.id !== id);
  return writeIntentPins(documentId, [next, ...filtered]);
}

export function deleteIntentPin(
  documentId: string,
  pinId: string,
): IntentPin[] {
  const existing = readIntentPins(documentId);
  return writeIntentPins(
    documentId,
    existing.filter((p) => p.id !== pinId),
  );
}
