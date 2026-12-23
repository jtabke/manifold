/** Internal: lets canvas-level agent modules reuse the owner's RegionSession.
 * Not exported from the package; callers never receive a session. */
import type { RegionSession } from "./regions/document.ts";

const sessions = new WeakMap<object, RegionSession>();

export function registerSession<T extends object>(
  owner: T,
  session: RegionSession,
): T {
  sessions.set(owner, session);
  return owner;
}
export function sessionOf(owner: object): RegionSession {
  const session = sessions.get(owner);
  if (!session) throw Error("Expected a headless workspace or its editor.");
  return session;
}
