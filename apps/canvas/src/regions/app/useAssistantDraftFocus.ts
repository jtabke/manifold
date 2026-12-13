import { useEffectEvent, useLayoutEffect, useMemo, useState } from "react";
import { assistantFocusObjects } from "../assistantFocus";
import type { Point, RegionSession } from "../document";

// The companion validates this same limit before forwarding a request.
const limit = 256;

export function useAssistantDraftFocus(
  session: RegionSession,
  selection: string[],
  anchor: Point & { focus?: string[] },
  hasDraft: boolean,
) {
  const document = session.document;
  const objects = useMemo(
    () => assistantFocusObjects(session),
    [session, document, session.state],
  );
  const catalog = useMemo(
    () => new Map(objects.map((item) => [item.id, item])),
    [objects],
  );
  // An empty list is an explicit worksheet-wide question. Undefined follows
  // the live selection until the first keystroke or attachment.
  const [fixed, setFixed] = useState<{ ids: string[]; explicit: boolean }>();
  const attached = fixed?.ids ?? selection;
  const name = (id: string) =>
    catalog.get(id)?.label ??
    document.items.get(id)?.label ??
    "Unavailable object";
  const available = (id: string) => catalog.has(id) || !!document.items.get(id);
  const warning =
    attached.length > limit
      ? "Choose up to 256 objects for a request."
      : attached.some((id) => !available(id))
        ? "Remove unavailable objects before sending."
        : "";
  const pin = (ids: string[]) =>
    setFixed({ ids: [...new Set(ids)], explicit: true });
  const add = (id: string) => pin([...attached, id]);
  const remove = (id: string) => pin(attached.filter((key) => key !== id));
  const different =
    selection.length !== attached.length ||
    selection.some((id) => !attached.includes(id));
  const invoke = useEffectEvent((targets: string[]) => {
    pin(hasDraft ? [...attached, ...targets] : targets);
  });
  useLayoutEffect(() => {
    if (anchor.focus) invoke(anchor.focus);
  }, [anchor]);
  useLayoutEffect(() => {
    if (hasDraft && !fixed) setFixed({ ids: selection, explicit: false });
    else if (!hasDraft && fixed && !fixed.explicit) setFixed(undefined);
  }, [hasDraft, selection, fixed]);
  return {
    objects,
    attached,
    name,
    add,
    remove,
    pin,
    warning,
    different,
    available,
    limit,
    lookup: (id: string) => catalog.get(id),
    primary: attached.length === 1 ? catalog.get(attached[0]) : undefined,
    release: () => setFixed(undefined),
  };
}
