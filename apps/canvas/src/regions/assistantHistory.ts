import { MAX_ASSISTANT_SCREENSHOTS } from "./assistantScreenshots";
import type { AssistantTurn } from "./assistantTimeline";
import { workspaceStorage } from "./workspaceStorage";

const MAX_TURNS = 24;
const MAX_STORED_LENGTH = 256 * 1024;
const MAX_PROMPT_LENGTH = 10_000;
const MAX_ANSWER_LENGTH = 24_000;

export function assistantHistoryKey(document: string, sessionKey?: string) {
  const base = `${workspaceStorage("manifold.assistant-history.v1")}:${document}`;
  return sessionKey && sessionKey !== document ? `${base}:${sessionKey}` : base;
}

function historyStore(): Storage | undefined {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Fallback to sessionStorage
  }
  try {
    if (typeof sessionStorage !== "undefined") return sessionStorage;
  } catch {
    return undefined;
  }
  return undefined;
}

/** Restore only a readable transcript, not a Pi session or canvas authority. */
export function readAssistantHistory(key: string): AssistantTurn[] {
  try {
    const store = historyStore();
    const stored =
      store?.getItem(key) ??
      (typeof sessionStorage !== "undefined"
        ? sessionStorage.getItem(key)
        : null);
    if (!stored || stored.length > MAX_STORED_LENGTH) return [];
    const rows: unknown = JSON.parse(stored);
    if (!Array.isArray(rows)) return [];
    return rows.slice(-MAX_TURNS).flatMap((row, index): AssistantTurn[] => {
      if (!row || typeof row !== "object") return [];
      const { prompt, answer, phase, screenshots } = row as Record<
        string,
        unknown
      >;
      if (
        typeof prompt !== "string" ||
        prompt.length > MAX_PROMPT_LENGTH ||
        typeof answer !== "string" ||
        answer.length > MAX_ANSWER_LENGTH ||
        typeof screenshots !== "number" ||
        !Number.isInteger(screenshots) ||
        screenshots < 0 ||
        screenshots > MAX_ASSISTANT_SCREENSHOTS
      )
        return [];
      if (
        phase !== "complete" &&
        phase !== "failed" &&
        phase !== "stopped" &&
        phase !== "disconnected"
      )
        return [];
      return [
        {
          id: `restored-${index}`,
          prompt,
          answer,
          phase,
          restored: { screenshots },
          images: [],
          selection: [],
          references: [],
          startedAt: 0,
          endedAt: 0,
          tools: [],
        },
      ];
    });
  } catch {
    return [];
  }
}

export function saveAssistantHistory(
  key: string,
  turns: readonly AssistantTurn[],
) {
  if (!turns.length) return;
  const rows: string[] = [];
  let length = 2; // JSON array brackets
  for (const turn of turns.slice(-MAX_TURNS).reverse()) {
    const notice = "\n\n[Long response shortened in restored chat.]";
    const row = JSON.stringify({
      prompt: turn.prompt.slice(0, MAX_PROMPT_LENGTH),
      answer:
        turn.answer.length <= MAX_ANSWER_LENGTH
          ? turn.answer
          : turn.answer.slice(0, MAX_ANSWER_LENGTH - notice.length) + notice,
      phase: turn.endedAt === undefined ? "disconnected" : turn.phase,
      screenshots: turn.restored?.screenshots ?? turn.images.length,
    });
    if (length + row.length + 1 > MAX_STORED_LENGTH) break;
    length += row.length + 1;
    rows.push(row);
  }
  try {
    historyStore()?.setItem(key, `[${rows.reverse().join(",")}]`);
  } catch {
    // Missing or full browser storage must not stop a chat.
  }
}

export function clearAssistantHistory(key: string) {
  try {
    historyStore()?.removeItem(key);
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(key);
  } catch {
    // Storage may be disabled.
  }
}
