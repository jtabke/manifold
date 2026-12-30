import { DEFAULT_PLANES } from "../engine/lunarStarter.ts";
import { escapeHtml, pointInRect, type AppState } from "../state.ts";
import { shortModuleName } from "../viewport/mathFormat.ts";
import { THEME_LIST, subsystemAccent } from "../viewport/theme.ts";
import type { HudController } from "./hud.ts";

export interface ContextMenuItem {
  kind: "item";
  label: string;
  shortcut?: string;
  danger?: boolean;
  checked?: boolean;
  dotColor?: string;
  swatches?: [string, string, string];
  submenu?: ContextMenuEntry[];
  onClick?: () => void;
}

export interface ContextIconAction {
  title: string;
  svg: string;
  danger?: boolean;
  active?: boolean;
  onClick: () => void;
}

export type ContextMenuEntry =
  | ContextMenuItem
  | { kind: "header"; text: string }
  | { kind: "icons"; items: ContextIconAction[] }
  | "sep";

const ICON_PLOT = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2.5 13.5H13.5M3.5 11L6.5 7.5L9.5 9L13 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_MUTE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2.5 2.5L13.5 13.5M6.5 4.2A5.5 5.5 0 0 1 13.5 8c-.6 1.2-1.5 2.1-2.5 2.7M9.5 11.8A5.5 5.5 0 0 1 2.5 8c.6-1.2 1.5-2.1 2.5-2.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
const ICON_DUP = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" stroke="currentColor" stroke-width="1.4"/></svg>`;
const ICON_DEL = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3 4.5H13M6 4.5V3h4v1.5M5 4.5L5.5 13h5L11 4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

let activeKeyHandler: ((e: KeyboardEvent) => void) | null = null;

function detachMenuKeys(): void {
  if (activeKeyHandler) {
    window.removeEventListener("keydown", activeKeyHandler, true);
    activeKeyHandler = null;
  }
}

function buildMenuContainer(
  container: HTMLElement,
  entries: ContextMenuEntry[],
  closeMenu: () => void,
): HTMLButtonElement[] {
  const focusables: HTMLButtonElement[] = [];

  for (const entry of entries) {
    if (entry === "sep") {
      const sep = document.createElement("div");
      sep.className = "menu-sep";
      container.appendChild(sep);
      continue;
    }
    if (entry.kind === "header") {
      const hdr = document.createElement("div");
      hdr.className = "ctx-header";
      hdr.textContent = entry.text;
      container.appendChild(hdr);
      continue;
    }
    if (entry.kind === "icons") {
      const strip = document.createElement("div");
      strip.className = "ctx-icon-strip";
      for (const act of entry.items) {
        const b = document.createElement("button");
        b.className = `ctx-icon-btn${act.danger ? " danger" : ""}${act.active ? " active" : ""}`;
        b.title = act.title;
        b.innerHTML = act.svg;
        b.onclick = () => {
          closeMenu();
          act.onClick();
        };
        strip.appendChild(b);
      }
      container.appendChild(strip);
      continue;
    }

    const rowWrap = document.createElement("div");
    rowWrap.className = "ctx-row-wrap";

    const btn = document.createElement("button");
    btn.className = `menu-item${entry.danger ? " danger" : ""}`;
    const leftPrefix = entry.swatches
      ? `<span class="theme-swatch-row">${entry.swatches.map((c) => `<span class="theme-swatch-dot" style="background:${c}"></span>`).join("")}</span>`
      : entry.dotColor
        ? `<span class="case-dot" style="background:${entry.dotColor}"></span>`
        : "";
    const rightSuffix = entry.submenu
      ? `<span class="ctx-arrow">▸</span>`
      : entry.checked
        ? `<span class="ctx-check">✓</span>`
        : entry.shortcut
          ? `<span class="menu-shortcut">${escapeHtml(entry.shortcut)}</span>`
          : "";
    btn.innerHTML = `<span class="ctx-label">${leftPrefix}${escapeHtml(entry.label)}</span>${rightSuffix}`;

    if (entry.submenu) {
      const subEl = document.createElement("div");
      subEl.className = "popover context-menu ctx-submenu hidden";
      buildMenuContainer(subEl, entry.submenu, closeMenu);
      rowWrap.appendChild(btn);
      rowWrap.appendChild(subEl);

      const openSub = () => {
        container.querySelectorAll(".ctx-submenu").forEach((s) => {
          if (s !== subEl) s.classList.add("hidden");
        });
        subEl.classList.remove("hidden");
        const pr = rowWrap.getBoundingClientRect();
        const sr = subEl.getBoundingClientRect();
        const flipLeft = pr.right + sr.width + 10 > window.innerWidth;
        subEl.style.left = flipLeft ? `${-sr.width - 4}px` : `${pr.width + 4}px`;
        subEl.style.top = `${Math.min(0, window.innerHeight - pr.top - sr.height - 10)}px`;
      };
      rowWrap.onmouseenter = openSub;
      btn.onclick = (e) => {
        e.stopPropagation();
        openSub();
      };
    } else {
      btn.onmouseenter = () => {
        container.querySelectorAll(".ctx-submenu").forEach((s) => s.classList.add("hidden"));
      };
      btn.onclick = () => {
        closeMenu();
        entry.onClick?.();
      };
      rowWrap.appendChild(btn);
    }

    focusables.push(btn);
    container.appendChild(rowWrap);
  }
  return focusables;
}

export function showContextMenu(
  state: AppState,
  screenX: number,
  screenY: number,
  entries: ContextMenuEntry[],
): void {
  const menu = document.getElementById("context-menu")!;
  detachMenuKeys();
  state.closeAllPopovers();
  menu.innerHTML = "";

  const closeMenu = () => {
    menu.classList.add("hidden");
    detachMenuKeys();
  };

  const focusables = buildMenuContainer(menu, entries, closeMenu);
  menu.classList.remove("hidden");
  const rect = menu.getBoundingClientRect();
  const left = Math.min(screenX, window.innerWidth - rect.width - 10);
  const top = Math.min(screenY, window.innerHeight - rect.height - 10);
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;

  // Full keyboard navigation (↑ / ↓ / → / ← / Enter / Esc)
  let focusIdx = -1;
  const setFocus = (idx: number) => {
    focusables.forEach((b, i) => b.classList.toggle("focused", i === idx));
    focusIdx = idx;
  };
  activeKeyHandler = (e: KeyboardEvent) => {
    if (menu.classList.contains("hidden")) {
      detachMenuKeys();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
    } else if (e.key === "ArrowDown" && focusables.length > 0) {
      e.preventDefault();
      setFocus((focusIdx + 1) % focusables.length);
    } else if (e.key === "ArrowUp" && focusables.length > 0) {
      e.preventDefault();
      setFocus((focusIdx - 1 + focusables.length) % focusables.length);
    } else if (e.key === "ArrowRight" && focusIdx >= 0) {
      e.preventDefault();
      focusables[focusIdx].click();
    } else if (e.key === "ArrowLeft") {
      menu.querySelectorAll(".ctx-submenu").forEach((s) => s.classList.add("hidden"));
    } else if (e.key === "Enter" && focusIdx >= 0) {
      e.preventDefault();
      focusables[focusIdx].click();
    }
  };
  window.addEventListener("keydown", activeKeyHandler, true);
}

export function handleCanvasContextMenu(
  e: MouseEvent,
  state: AppState,
  hud: HudController,
): void {
  e.preventDefault();
  const world = state.screenToWorld(e.clientX, e.clientY);

  // 1b. Subsystem Hull hit (LOD 2 / Header right-click)
  for (let i = state.hitRegions.length - 1; i >= 0; i--) {
    const r = state.hitRegions[i];
    if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag && pointInRect(world.x, world.y, r.rect)) {
      const tag = r.subsystemTag;
      const cards = Object.values(state.doc.cards).filter((c) => c.tags[0] === tag);
      const ids = cards.map((c) => c.id);
      if (ids.length === 0) break;
      const allMuted = cards.every((c) => c.muted);
      const failingCard = cards.find((c) => state.snap.cards[c.id]?.gates.some((g) => !g.pass));
      const outgoingLinks = Object.values(state.doc.links).filter(
        (l) => ids.includes(l.from.cardId) && !ids.includes(l.to.cardId),
      );

      state.selectedCardIds.clear();
      for (const id of ids) state.selectedCardIds.add(id);
      state.selectedLinkId = null;
      state.scheduleDraw();

      const entries: ContextMenuEntry[] = [
        { kind: "header", text: `SUBSYSTEM · ${tag.toUpperCase()} (${ids.length})` },
        {
          kind: "item",
          label: "Zoom Into Subsystem",
          shortcut: "F",
          onClick: () => state.fitCameraToCards(ids),
        },
        {
          kind: "item",
          label: allMuted ? "Restore Subsystem" : "Shed / Mute Subsystem",
          shortcut: "M",
          onClick: () => {
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `${!allMuted ? "Shed" : "Restore"} ${tag.toUpperCase()}`,
              commands: ids.map((cardId) => ({ op: "setMuted" as const, cardId, muted: !allMuted })),
            });
            state.showToast(`${!allMuted ? "Shed" : "Restored"} ${tag.toUpperCase()}`);
            state.refresh();
          },
        },
        {
          kind: "item",
          label: "Organize Subsystem",
          shortcut: "Shift+L",
          onClick: () => state.organizeLayout(ids),
        },
        "sep",
      ];

      if (failingCard) {
        entries.push({
          kind: "item",
          label: `Inspect Failing (${shortModuleName(failingCard.name)})`,
          onClick: () => {
            state.selectedCardIds.clear();
            state.selectedCardIds.add(failingCard.id);
            state.impact = state.engine.impactGraph(failingCard.id);
            state.fitCameraToCards([failingCard.id]);
            hud.renderHud();
            state.scheduleDraw();
          },
        });
      }
      if (outgoingLinks.length > 0) {
        const outMuted = outgoingLinks.every((l) => l.muted);
        entries.push({
          kind: "item",
          label: outMuted ? "Restore Outgoing Flows" : `Isolate (Mute ${outgoingLinks.length} Outgoing)`,
          onClick: () => {
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `${!outMuted ? "Mute" : "Restore"} outgoing flows from ${tag.toUpperCase()}`,
              commands: outgoingLinks.map((l) => ({ op: "setLinkMuted" as const, linkId: l.id, muted: !outMuted })),
            });
            state.refresh();
          },
        });
      }
      entries.push(
        {
          kind: "item",
          label: "Fork Case from Current State",
          onClick: () => {
            const n = state.doc.cases.length + 1;
            const id = `case-${n}`;
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Fork Case ${tag.toUpperCase()} Trade`,
              commands: [
                {
                  op: "upsertCase",
                  case: {
                    id,
                    name: `${tag.toUpperCase()} Trade ${n}`,
                    status: "draft",
                    kind: { kind: "overlay" },
                    overrides: {},
                    tabSelections: {},
                    mutedCards: [],
                    activeCounts: {},
                    addedCards: [],
                    addedLinks: [],
                  },
                },
                { op: "setActiveCases", caseIds: [id] },
              ],
            });
            state.refresh();
            state.showToast(`Forked Case: ${tag.toUpperCase()} Trade ${n}`);
          },
        },
        "sep",
        {
          kind: "item",
          label: `Delete ${tag.toUpperCase()} (${ids.length} cards)`,
          danger: true,
          onClick: () => {
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Delete subsystem ${tag}`,
              commands: [{ op: "deleteCards", cardIds: ids }],
            });
            state.selectedCardIds.clear();
            state.refresh();
          },
        },
      );

      showContextMenu(state, e.clientX, e.clientY, entries);
      return;
    }
  }

  // 1. Link hit
  for (let i = state.hitRegions.length - 1; i >= 0; i--) {
    const r = state.hitRegions[i];
    if (r.kind === "link" && r.linkId && pointInRect(world.x, world.y, r.rect)) {
      const link = state.doc.links[r.linkId];
      if (!link) break;
      state.selectedLinkId = link.id;
      state.selectedCardIds.clear();
      state.scheduleDraw();
      showContextMenu(state, e.clientX, e.clientY, [
        { kind: "header", text: "LINK" },
        {
          kind: "item",
          label: link.muted ? "Unmute Link" : "Mute Link",
          shortcut: "M",
          onClick: () => {
            state.dispatch({
              expectedRevision: state.engine.revision(),
              commands: [{ op: "setLinkMuted", linkId: link.id, muted: !link.muted }],
            });
            state.refresh();
          },
        },
        "sep",
        {
          kind: "item",
          label: "Delete Link",
          shortcut: "Del",
          danger: true,
          onClick: () => {
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: "Delete link",
              commands: [{ op: "deleteLinks", linkIds: [link.id] }],
            });
            state.selectedLinkId = null;
            state.refresh();
          },
        },
      ]);
      return;
    }
  }

  // 2. Card / Multi-Card / Equation row hit
  const hits = state.engine.hitTest(world.x, world.y);
  if (hits.length > 0) {
    const cardId = hits[0];
    const card = state.doc.cards[cardId];
    if (!card) return;
    if (!state.selectedCardIds.has(cardId)) {
      state.selectedCardIds.clear();
      state.selectedCardIds.add(cardId);
      state.selectedLinkId = null;
      state.impact = state.engine.impactGraph(cardId);
      state.scheduleDraw();
    }

    const entries: ContextMenuEntry[] = [];

    // Compact 4-icon strip for universal Card verbs
    entries.push({
      kind: "icons",
      items: [
        {
          title: state.plotEnabledCards.has(cardId) ? "Hide Sweep Plot (P)" : "Toggle Sweep Plot (P)",
          svg: ICON_PLOT,
          active: state.plotEnabledCards.has(cardId),
          onClick: () => {
            if (state.plotEnabledCards.has(cardId)) state.plotEnabledCards.delete(cardId);
            else state.plotEnabledCards.add(cardId);
            state.recomputeCardPlots();
            state.scheduleDraw();
          },
        },
        {
          title: card.muted ? "Unmute Card (M)" : "Mute Card (M)",
          svg: ICON_MUTE,
          active: card.muted,
          onClick: () => {
            state.dispatch({
              expectedRevision: state.engine.revision(),
              commands: [{ op: "setMuted", cardId, muted: !card.muted }],
            });
            state.refresh();
          },
        },
        {
          title: "Duplicate Card (⌘D)",
          svg: ICON_DUP,
          onClick: () => hud.duplicateSelectedCards(),
        },
        {
          title: "Delete Card (Del)",
          svg: ICON_DEL,
          danger: true,
          onClick: () => {
            const ids = Array.from(state.selectedCardIds);
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: "Delete card(s)",
              commands: [{ op: "deleteCards", cardIds: ids }],
            });
            state.selectedCardIds.clear();
            state.impact = null;
            state.refresh();
          },
        },
      ],
    });

    // Scoped Equation Row actions if right-clicked on a line
    const lineHit = state.hitRegions.find(
      (r) =>
        r.cardId === cardId &&
        (r.kind === "line" || r.kind === "scrub") &&
        r.tabId &&
        r.lineIndex !== undefined &&
        pointInRect(world.x, world.y, r.rect),
    );
    if (lineHit && lineHit.tabId && lineHit.lineIndex !== undefined) {
      const tab = card.model?.tabs.find((t) => t.id === lineHit.tabId);
      const rawLine = tab?.lines[lineHit.lineIndex] ?? "";
      const sym = rawLine.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/)?.[1];
      if (tab) {
        entries.push({ kind: "header", text: sym ? `EQUATION · ${sym}` : "EQUATION" });
        entries.push({
          kind: "item",
          label: "Edit Equation…",
          shortcut: "2× Click",
          onClick: () => {
            hud.openTransientInput(lineHit.rect, rawLine, (val) => {
              const next = [...tab.lines];
              if (!val.trim()) next.splice(lineHit.lineIndex!, 1);
              else next[lineHit.lineIndex!] = val.trim();
              state.dispatch({
                expectedRevision: state.engine.revision(),
                summary: `Edit line on ${card.name}`,
                commands: [{ op: "patchTabLines", cardId, tabId: tab.id, lines: next }],
              });
              state.refresh();
            });
          },
        });
        if (sym && card.model) {
          const meta = card.model.symbols[sym];
          const isSacred = meta?.lock === "sacred";
          entries.push({
            kind: "item",
            label: isSacred ? `Unlock ${sym}` : `Lock ${sym} as Sacred`,
            shortcut: "🔒",
            onClick: () => {
              state.dispatch({
                expectedRevision: state.engine.revision(),
                summary: `${isSacred ? "Unlock" : "Lock"} ${sym}`,
                commands: [
                  {
                    op: "setSymbolMeta",
                    cardId,
                    symbol: sym,
                    meta: { ...(meta ?? { scaleBy: "none" }), lock: isSacred ? "tunable" : "sacred" },
                  },
                ],
              });
              state.refresh();
            },
          });
        }
        entries.push({
          kind: "item",
          label: "Delete Equation",
          danger: true,
          onClick: () => {
            const next = [...tab.lines];
            next.splice(lineHit.lineIndex!, 1);
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Delete line on ${card.name}`,
              commands: [{ op: "patchTabLines", cardId, tabId: tab.id, lines: next }],
            });
            state.refresh();
          },
        });
        entries.push("sep");
      }
    }

    // Scoped Card / Selection section (kept strictly <= 6 rows via submenus!)
    const multiCount = state.selectedCardIds.size;
    entries.push({
      kind: "header",
      text: multiCount > 1 ? `${multiCount} CARDS SELECTED` : `CARD · ${card.name}`,
    });

    const activeTabId = card.model?.activeTab ?? card.model?.tabs[0]?.id;
    const activeTab = card.model?.tabs.find((t) => t.id === activeTabId);
    if (activeTab?.fidelity.kind === "plugin") {
      entries.push({
        kind: "item",
        label: `Run Compute Plugin (${activeTab.fidelity.pluginId})`,
        onClick: () => {
          if (state.daemonBridge) {
            void state.daemonBridge.runPluginCard(cardId);
          } else {
            state.showToast("Connect to manifoldd (--plugins) to execute out-of-process compute plugins");
          }
        },
      });
    }
    if (activeTab) {
      entries.push({
        kind: "item",
        label: "Add Equation…",
        onClick: () => {
          const y = card.bounds.y + 62 + activeTab.lines.length * 25;
          hud.openTransientInput({ x: card.bounds.x + 8, y, width: card.bounds.width - 16, height: 22 }, "", (val) => {
            if (!val.trim()) return;
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Add equation on ${card.name}`,
              commands: [{ op: "patchTabLines", cardId, tabId: activeTab.id, lines: [...activeTab.lines, val.trim()] }],
            });
            state.refresh();
          });
        },
      });
    }
    const attachPluginTab = (pluginId: string) => {
      const tabId = `plug-${Date.now().toString(36)}`;
      const short = pluginId.split(".").pop() ?? pluginId;
      state.dispatch({
        expectedRevision: state.engine.revision(),
        summary: `Attach compute plugin ${pluginId} to ${card.name}`,
        commands: [
          {
            op: "upsertTab",
            cardId,
            tab: {
              id: tabId,
              name: short,
              fidelity: { kind: "plugin", pluginId },
              lines: activeTab?.lines ?? [],
              note: null,
            },
            activate: true,
          },
        ],
      });
      state.refresh();
      if (state.daemonBridge) void state.daemonBridge.runPluginCard(cardId);
    };
    const pluginSubmenu: ContextMenuEntry[] = state.registeredPlugins.map((pid) => ({
      kind: "item",
      label: pid,
      onClick: () => attachPluginTab(pid),
    }));
    pluginSubmenu.push({
      kind: "item",
      label: "+ Custom Plugin ID…",
      onClick: () => {
        hud.openTransientInput(
          { x: card.bounds.x + 8, y: card.bounds.y + 4, width: Math.max(200, card.bounds.width - 24), height: 24 },
          "structural.cantilever_beam",
          (val) => {
            const pid = val.trim();
            if (pid) attachPluginTab(pid);
          },
        );
      },
    });
    entries.push({ kind: "item", label: "Compute Plugin Tab", submenu: pluginSubmenu });
    entries.push({
      kind: "item",
      label: "Rename Card…",
      onClick: () => {
        hud.openTransientInput(
          { x: card.bounds.x + 8, y: card.bounds.y + 4, width: card.bounds.width - 24, height: 24 },
          card.name,
          (val) => {
            if (!val.trim()) return;
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Rename ${card.name}`,
              commands: [{ op: "updateCard", cardId, patch: { name: val.trim() } }],
            });
            state.refresh();
          },
        );
      },
    });

    // Submenu: Subsystem Tag (100% dynamic — zero hardcoded domain names)
    const allTags = new Set<string>();
    for (const c of Object.values(state.doc.cards)) for (const t of c.tags) allTags.add(t);
    const tagSubmenu: ContextMenuEntry[] = Array.from(allTags)
      .sort()
      .map((tag) => {
        const has = card.tags.includes(tag);
        return {
          kind: "item",
          label: tag,
          dotColor: subsystemAccent([tag]),
          checked: has,
          onClick: () => {
            const nextTags = has ? card.tags.filter((t) => t !== tag) : [...card.tags, tag];
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `${has ? "Remove" : "Add"} tag ${tag}`,
              commands: [{ op: "setTags", cardId, tags: nextTags }],
            });
            state.refresh();
          },
        };
      });
    tagSubmenu.push({
      kind: "item",
      label: "+ New Tag…",
      onClick: () => {
        hud.openTransientInput(
          { x: card.bounds.x + 8, y: card.bounds.y + 4, width: Math.max(180, card.bounds.width - 24), height: 24 },
          "",
          (val) => {
            const tag = val.trim().toLowerCase().replace(/\s+/g, "-");
            if (!tag || card.tags.includes(tag)) return;
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Add tag ${tag}`,
              commands: [{ op: "setTags", cardId, tags: [...card.tags, tag] }],
            });
            state.refresh();
          },
        );
      },
    });
    entries.push({ kind: "item", label: "Subsystem Tag", submenu: tagSubmenu });

    // Submenu: Explore
    entries.push({
      kind: "item",
      label: "Explore",
      submenu: [
        {
          kind: "item",
          label: state.plotEnabledCards.has(cardId) ? "Hide Sweep Plot" : "Show Sweep Plot",
          shortcut: "P",
          onClick: () => {
            if (state.plotEnabledCards.has(cardId)) state.plotEnabledCards.delete(cardId);
            else state.plotEnabledCards.add(cardId);
            state.recomputeCardPlots();
            state.scheduleDraw();
          },
        },
        {
          kind: "item",
          label: "Frame Card",
          shortcut: "F",
          onClick: () => state.fitCameraToCards([cardId]),
        },
        {
          kind: "item",
          label: "Compare Cases",
          shortcut: "C",
          onClick: () => {
            const drawer = document.getElementById("compare-drawer")!;
            drawer.classList.remove("hidden");
            hud.renderCompareTable();
          },
        },
      ],
    });

    showContextMenu(state, e.clientX, e.clientY, entries);
    return;
  }

  // 3. Empty Canvas context menu
  showContextMenu(state, e.clientX, e.clientY, [
    { kind: "header", text: "CANVAS" },
    {
      kind: "item",
      label: "+ New Card here",
      shortcut: "2× Click",
      onClick: () => {
        const beforeIds = new Set(Object.keys(state.doc.cards));
        state.dispatch({
          expectedRevision: state.engine.revision(),
          summary: "Create Card from context menu",
          commands: [
            {
              op: "addCard",
              card: {
                id: "",
                name: "Component",
                revision: 0,
                bounds: { x: Math.round(world.x - 130), y: Math.round(world.y - 40), width: 270, height: 120 },
                planes: DEFAULT_PLANES,
                tags: ["scratch"],
                muted: false,
                count: 1,
                model: {
                  tabs: [{ id: "default", name: "Default", fidelity: { kind: "equations" }, lines: ["x = 10 kW"] }],
                  activeTab: "default",
                  symbols: {},
                  iterative: false,
                },
                markup: [],
                metadata: {},
              },
            },
          ],
        });
        state.refresh();
        const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
        if (newId) {
          state.selectedCardIds.clear();
          state.selectedCardIds.add(newId);
          state.scheduleDraw();
        }
      },
    },
    {
      kind: "item",
      label: "Command & Jump Palette…",
      shortcut: "⌘K",
      onClick: () => hud.openPalette(),
    },
    "sep",
    {
      kind: "item",
      label: "Viewport",
      submenu: [
        { kind: "item", label: "Fit All Cards", shortcut: "F", onClick: () => state.fitCameraToCards() },
        {
          kind: "item",
          label: "Reset Zoom (100%)",
          onClick: () => {
            state.camera.zoom = 1;
            hud.renderHud();
            state.scheduleDraw();
          },
        },
        {
          kind: "item",
          label:
            state.selectedCardIds.size >= 2
              ? `Organize ${state.selectedCardIds.size} Selected`
              : "Auto-Organize Workspace",
          shortcut: "Shift+L",
          onClick: () => state.organizeLayout(),
        },
        {
          kind: "item",
          label: "Toggle Outliner",
          shortcut: "Alt+O",
          onClick: () => {
            const rail = document.getElementById("outliner-rail")!;
            rail.classList.toggle("hidden");
            if (!rail.classList.contains("hidden")) hud.renderOutliner();
          },
        },
        {
          kind: "item",
          label: "Theme",
          submenu: THEME_LIST.map((t) => ({
            kind: "item" as const,
            label: t.name,
            swatches: t.swatches,
            checked: state.theme === t.id,
            onClick: () => {
              state.setTheme(t.id);
              hud.renderHud();
            },
          })),
        },
      ],
    },
  ]);
}
