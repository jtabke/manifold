import { DEFAULT_PLANES } from "../engine/lunarStarter.ts";
import { escapeHtml, pointInRect, type AppState } from "../state.ts";
import type { HudController } from "./hud.ts";

export interface ContextMenuItem {
  label: string;
  shortcut?: string;
  danger?: boolean;
  onClick: () => void;
}

export type ContextMenuEntry = ContextMenuItem | "sep";

export function showContextMenu(
  state: AppState,
  screenX: number,
  screenY: number,
  entries: ContextMenuEntry[],
): void {
  const menu = document.getElementById("context-menu")!;
  state.closeAllPopovers();
  menu.innerHTML = "";

  for (const entry of entries) {
    if (entry === "sep") {
      const sep = document.createElement("div");
      sep.className = "menu-sep";
      menu.appendChild(sep);
      continue;
    }
    const btn = document.createElement("button");
    btn.className = `menu-item${entry.danger ? " danger" : ""}`;
    btn.innerHTML = entry.shortcut
      ? `<span>${escapeHtml(entry.label)}</span><kbd>${escapeHtml(entry.shortcut)}</kbd>`
      : `<span>${escapeHtml(entry.label)}</span>`;
    btn.onclick = () => {
      menu.classList.add("hidden");
      entry.onClick();
    };
    menu.appendChild(btn);
  }

  menu.classList.remove("hidden");
  const rect = menu.getBoundingClientRect();
  const left = Math.min(screenX, window.innerWidth - rect.width - 10);
  const top = Math.min(screenY, window.innerHeight - rect.height - 10);
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;
}

export function handleCanvasContextMenu(
  e: MouseEvent,
  state: AppState,
  hud: HudController,
): void {
  e.preventDefault();
  const world = state.screenToWorld(e.clientX, e.clientY);

  // 1. Check Link hit first
  for (let i = state.hitRegions.length - 1; i >= 0; i--) {
    const r = state.hitRegions[i];
    if (r.kind === "link" && r.linkId && pointInRect(world.x, world.y, r.rect)) {
      const link = state.doc.links[r.linkId];
      if (!link) break;
      state.selectedLinkId = link.id;
      state.selectedCardIds.clear();
      state.scheduleDraw();
      showContextMenu(state, e.clientX, e.clientY, [
        {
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

  // 2. Check Card / Equation row hit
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
        entries.push({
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
                    meta: {
                      ...(meta ?? { scaleBy: "none" }),
                      lock: isSacred ? "tunable" : "sacred",
                    },
                  },
                ],
              });
              state.refresh();
            },
          });
        }
        entries.push({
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

    const activeTabId = card.model?.activeTab ?? card.model?.tabs[0]?.id;
    const activeTab = card.model?.tabs.find((t) => t.id === activeTabId);
    if (activeTab) {
      entries.push({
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
    entries.push(
      {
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
      },
      {
        label: state.plotEnabledCards.has(cardId) ? "Hide Sweep Plot" : "Toggle Sweep Plot",
        shortcut: "P",
        onClick: () => {
          if (state.plotEnabledCards.has(cardId)) state.plotEnabledCards.delete(cardId);
          else state.plotEnabledCards.add(cardId);
          state.recomputeCardPlots();
          state.scheduleDraw();
        },
      },
      {
        label: card.muted ? "Unmute Card" : "Mute Card",
        shortcut: "M",
        onClick: () => {
          state.dispatch({
            expectedRevision: state.engine.revision(),
            commands: [{ op: "setMuted", cardId, muted: !card.muted }],
          });
          state.refresh();
        },
      },
      {
        label: "Duplicate Card",
        shortcut: "⌘D",
        onClick: () => hud.duplicateSelectedCards(),
      },
      {
        label: "Frame Card",
        shortcut: "F",
        onClick: () => state.fitCameraToCards([cardId]),
      },
      "sep",
      {
        label: "Delete Card",
        shortcut: "Del",
        danger: true,
        onClick: () => {
          state.dispatch({
            expectedRevision: state.engine.revision(),
            summary: `Delete ${card.name}`,
            commands: [{ op: "deleteCards", cardIds: [cardId] }],
          });
          state.selectedCardIds.delete(cardId);
          state.impact = null;
          state.refresh();
        },
      },
    );
    showContextMenu(state, e.clientX, e.clientY, entries);
    return;
  }

  // 3. Empty Canvas context menu
  showContextMenu(state, e.clientX, e.clientY, [
    {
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
      label: "Command & Jump Palette…",
      shortcut: "⌘K",
      onClick: () => hud.openPalette(),
    },
    "sep",
    {
      label: "Fit All Cards",
      shortcut: "F",
      onClick: () => state.fitCameraToCards(),
    },
    {
      label: "Reset Zoom (100%)",
      onClick: () => {
        state.camera.zoom = 1;
        hud.renderHud();
        state.scheduleDraw();
      },
    },
    {
      label: "Toggle Outliner",
      shortcut: "Alt+O",
      onClick: () => {
        const rail = document.getElementById("outliner-rail")!;
        rail.classList.toggle("hidden");
        if (!rail.classList.contains("hidden")) hud.renderOutliner();
      },
    },
    {
      label: "Toggle Theme",
      shortcut: "T",
      onClick: () => {
        state.theme = state.theme === "light" ? "dark" : "light";
        document.documentElement.dataset.theme = state.theme;
        state.scheduleDraw();
      },
    },
  ]);
}
