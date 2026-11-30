/** Transient assistant preferences; credentials never belong in this snapshot. */
export const ASSISTANT_PERMISSIONS = [
  "read-only",
  "reviewed-edits",
  "direct-edits",
] as const;
export type AssistantPermission = (typeof ASSISTANT_PERMISSIONS)[number];
export function isAssistantPermission(
  value: unknown,
): value is AssistantPermission {
  return ASSISTANT_PERMISSIONS.some((permission) => permission === value);
}
export const assistantPermissionLabel: Record<AssistantPermission, string> = {
  "read-only": "Read-only",
  "reviewed-edits": "Review edits",
  "direct-edits": "Edit without review",
};
export type AssistantSettings = {
  provider: string;
  model: string;
  thinking: string;
  permissions: AssistantPermission;
};
