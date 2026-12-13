import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowDownLeft,
  Box,
  ChartSpline,
  Check,
  CircleCheck,
  FileText,
  PenTool,
  Search,
  Shapes,
  SlidersHorizontal,
  SquareFunction,
  Table2,
  X,
} from "lucide-react";
import type { AssistantFocusObject } from "../assistantFocus";
import "../styles/assistantFocusPicker.css";

const icons: Record<string, typeof Box> = {
  model: Box,
  "scalar model": Box,
  plot: ChartSpline,
  check: CircleCheck,
  equation: SquareFunction,
  input: SlidersHorizontal,
  note: FileText,
  drawing: PenTool,
  dataset: Table2,
};

const batchSize = 48;

export function AssistantFocusPicker({
  objects,
  attached,
  add,
  close,
}: {
  objects: readonly AssistantFocusObject[];
  attached: readonly string[];
  add: (id: string) => void;
  close: () => void;
}) {
  const listId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<string>();
  const [limit, setLimit] = useState(batchSize);
  const selected = new Set(attached);
  const needle = query.trim().toLowerCase();
  const terms = needle.split(/\s+/);
  // A typed input name should win over a plot or equation mentioning it.
  const rank = ({ label, id }: AssistantFocusObject) => {
    const title = label.toLowerCase();
    if (title === needle || id.toLowerCase() === needle) return 0;
    if (title.startsWith(needle)) return 1;
    return title.includes(needle) ? 2 : 3;
  };
  const matches = needle
    ? objects
        .filter(({ label, kind, detail, id }) => {
          const text = [kind, label, detail, id].join(" ").toLowerCase();
          return terms.every((term) => text.includes(term));
        })
        .sort((a, b) => rank(a) - rank(b))
    : objects;
  const choices = matches.filter((item) => !selected.has(item.id));
  const index = Math.max(
    0,
    choices.findIndex((item) => item.id === highlight),
  );
  const active = choices[index];
  const activeIndex = active ? matches.indexOf(active) : -1;
  const dismiss = () => {
    const composer = menu.current
      ?.closest(".assistant-composer-surface")
      ?.querySelector("textarea");
    close();
    requestAnimationFrame(() => composer?.focus({ preventScroll: true }));
  };
  const onOutside = useEffectEvent(close);

  // The dock and floating chat both clip overflowing children. A top-layer
  // popover keeps the search accessible above the composer and mobile keyboard.
  useLayoutEffect(() => {
    const node = menu.current!;
    const anchor = node.closest(".assistant-composer-surface")!;
    const viewport = window.visualViewport;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 8,
        top = (viewport?.offsetTop ?? 0) + 8;
      const width = (viewport?.width ?? innerWidth) - 16,
        height = (viewport?.height ?? innerHeight) - 16;
      const w = Math.min(width, 420, Math.max(280, rect.width));
      const bottom = Math.min(top + height, Math.max(top + 190, rect.top - 7));
      node.style.width = w + "px";
      node.style.left =
        Math.max(left, Math.min(rect.right - w, left + width - w)) + "px";
      node.style.maxHeight = Math.min(bottom - top, 344) + "px";
      node.style.bottom = innerHeight - bottom + "px";
    };
    const outside = (e: Event) => {
      const target = e.target;
      if (
        target instanceof Element &&
        !node.contains(target) &&
        !target.closest("[data-assistant-picker-trigger]")
      )
        onOutside();
    };
    node.showPopover();
    place();
    search.current?.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(anchor);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      resize.disconnect();
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      if (node.matches(":popover-open")) node.hidePopover();
    };
  }, []);

  useLayoutEffect(() => {
    document
      .getElementById(`${listId}-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [listId, activeIndex, query]);

  return (
    <div
      className="assistant-focus-picker"
      ref={menu}
      popover="manual"
      data-canvas-controls=""
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          dismiss();
        } else if (e.target === search.current) {
          if (e.key === "Enter") {
            e.preventDefault();
            if (active) add(active.id);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const n = choices.length;
            if (n)
              setHighlight(
                choices[(index + (e.key === "ArrowUp" ? -1 : 1) + n) % n].id,
              );
          }
        }
      }}
    >
      <div className="assistant-focus-search">
        <Search size={16} aria-hidden="true" />
        <input
          ref={search}
          role="combobox"
          aria-label="Search canvas objects"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={
            active ? `${listId}-${activeIndex}` : undefined
          }
          placeholder="Find by name or type…"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlight(undefined);
            setLimit(batchSize);
          }}
        />
        <button
          type="button"
          aria-label="Close context picker"
          onClick={dismiss}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label="Canvas objects"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (
            limit < matches.length &&
            el.scrollHeight - el.scrollTop - el.clientHeight < 120
          )
            setLimit(limit + batchSize);
        }}
      >
        {matches
          .slice(0, Math.max(limit, activeIndex + 1))
          .map(({ id, label, kind, detail }, i) => {
            const Icon = icons[kind] ?? Shapes;
            const attached = selected.has(id);
            const current = activeIndex === i;
            return (
              <button
                key={id}
                id={`${listId}-${i}`}
                type="button"
                role="option"
                aria-label={`${label}, ${kind}${attached ? ", attached" : ""}`}
                aria-description={detail}
                aria-selected={current}
                aria-disabled={attached}
                tabIndex={-1}
                aria-setsize={matches.length}
                aria-posinset={i + 1}
                title={[
                  label,
                  detail,
                  attached ? "Already attached" : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => {
                  if (!attached) setHighlight(id);
                }}
                onClick={() => {
                  if (!attached) add(id);
                }}
              >
                <Icon size={15} aria-hidden="true" />
                <span>
                  <strong>{label}</strong>
                  {detail && <small>{detail}</small>}
                </span>
                <span className="assistant-focus-kind">{kind}</span>
                {attached ? (
                  <Check size={14} aria-hidden="true" />
                ) : current ? (
                  <ArrowDownLeft size={14} aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
      </div>
      {!choices.length && (
        <p role="status">
          {!objects.length
            ? "Add an object to the canvas to reference it here."
            : !matches.length
              ? "No matching canvas objects."
              : "All matches are already attached."}
        </p>
      )}
    </div>
  );
}
