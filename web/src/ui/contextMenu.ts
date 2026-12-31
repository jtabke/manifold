import type { RegisteredPluginInfo } from "../engine/client.ts";
import type { Command, MultiplicityScale, RollupKind, SymbolMeta } from "../engine/generated/index.ts";
import { activeTabOf, addCardLine, cardsByTag, el, escapeHtml, makeCard, makeCase, muteCards, parseAssignSym, pointInRect, uniqueCaseId, type AppState } from "../state.ts";
import { parseScrubLiteral, shortModuleName, splitInlineComment } from "../viewport/mathFormat.ts";
import { THEME_LIST, subsystemAccent } from "../viewport/theme.ts";
import { ACTIONS, addSankeyCard, runPluginCard } from "./actions.ts";
import type { HudController } from "./hud.ts";

export interface ContextMenuItem {
  kind: "item";
  label: string;
  shortcut?: string;
  shortcutSvg?: string;
  danger?: boolean;
  checked?: boolean;
  dotColor?: string;
  swatches?: [string, string, string];
  submenu?: ContextMenuEntry[];
  onClick?: () => void;
}

export interface ContextIconAction { title: string; svg: string; danger?: boolean; active?: boolean; onClick: () => void; }

export type ContextMenuEntry =
  | ContextMenuItem
  | { kind: "header"; text: string; sym?: string }
  | { kind: "error"; text: string }
  | { kind: "icons"; items: ContextIconAction[] }
  | "sep";

const item = (label: string, onClick?: () => void, opts?: Omit<ContextMenuItem, "kind" | "label" | "onClick">): ContextMenuItem =>
  ({ kind: "item", label, ...(onClick ? { onClick } : {}), ...opts });
const hdr = (text: string, sym?: string): ContextMenuEntry => ({ kind: "header", text, ...(sym ? { sym } : {}) });
const errBanner = (text: string): ContextMenuEntry => ({ kind: "error", text });
const actionItem = (id: string, state: AppState, hud: HudController, label?: string): ContextMenuItem => {
  const act = ACTIONS.find((a) => a.id === id)!;
  return item(label ?? act.label, () => act.run(state, hud), act.shortcut ? { shortcut: act.shortcut } : undefined);
};
const metaSubmenu = <T>(title: string, options: readonly [T, string][], active: T, onPick: (v: T, lbl: string) => void): ContextMenuItem =>
  item(title, undefined, { submenu: options.map(([v, lbl]) => item(`${active === v ? "✓ " : ""}${lbl}`, () => onPick(v, lbl))) });
const backSolveAllItem = (state: AppState): ContextMenuItem =>
  item("Back-Solve All Failing Gates…", () => { if (!state.previewBackSolve()) state.showToast("Back-Solve: all gates passing or no tunable knobs found"); });

const ICON_PLOT = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2.5 13.5H13.5M3.5 11L6.5 7.5L9.5 9L13 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_MUTE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2.5 2.5L13.5 13.5M6.5 4.2A5.5 5.5 0 0 1 13.5 8c-.6 1.2-1.5 2.1-2.5 2.7M9.5 11.8A5.5 5.5 0 0 1 2.5 8c.6-1.2 1.5-2.1 2.5-2.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
const ICON_DUP = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" stroke="currentColor" stroke-width="1.4"/></svg>`;
const ICON_DEL = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M3 4.5H13M6 4.5V3h4v1.5M5 4.5L5.5 13h5L11 4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_LOCK = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.2" y="7" width="9.6" height="6.8" rx="1.5" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;

const pluginMenuItem = (p: RegisteredPluginInfo, attach: (id: string) => void): ContextMenuItem => {
  const ins = p.inputs.map((x) => x.name).join(","), outs = p.outputs.map((x) => x.name).join(",");
  return item(p.name || p.id, () => attach(p.id), ins || outs ? { shortcut: `${ins || "∅"}→${outs || "∅"}` } : undefined);
};

const ROLLUP_OPTS: readonly [RollupKind | null, string][] = [[null, "None"], ["sum", "Sum"], ["max", "Max"], ["min", "Min"]];
const SCALE_OPTS: readonly [MultiplicityScale, string][] = [["none", "None"], ["installedCount", "Installed Count"], ["activeCount", "Active Count"]];
const BUS_OPTS: readonly [RollupKind, string][] = [["sum", "Sum"], ["max", "Max"], ["min", "Min"]];
const ERR_LINK_STATUS = new Set(["error", "cycle", "unit-mismatch", "missing-source"]);

let activeKeyHandler: ((e: KeyboardEvent) => void) | null = null;
function detachMenuKeys(): void {
  if (!activeKeyHandler) return;
  window.removeEventListener("keydown", activeKeyHandler, true);
  activeKeyHandler = null;
}

function buildMenuContainer(container: HTMLElement, entries: ContextMenuEntry[], closeMenu: () => void): HTMLButtonElement[] {
  const focusables: HTMLButtonElement[] = [];
  for (const entry of entries) {
    if (entry === "sep") { container.appendChild(el("div", "menu-sep")); continue; }
    if (entry.kind === "header") {
      const h = el("div", "ctx-header");
      h.innerHTML = entry.sym ? `${escapeHtml(entry.text)}<span class="ctx-sym">${escapeHtml(entry.sym)}</span>` : escapeHtml(entry.text);
      container.appendChild(h); continue;
    }
    if (entry.kind === "error") { container.appendChild(el("div", "ctx-error-banner", entry.text)); continue; }
    if (entry.kind === "icons") {
      const strip = el("div", "ctx-icon-strip");
      for (const act of entry.items) {
        const b = el("button", `ctx-icon-btn${act.danger ? " danger" : ""}${act.active ? " active" : ""}`);
        b.title = act.title; b.innerHTML = act.svg;
        b.onclick = () => { closeMenu(); act.onClick(); };
        strip.appendChild(b);
      }
      container.appendChild(strip); continue;
    }

    const rowWrap = el("div", "ctx-row-wrap");
    const btn = el("button", `menu-item${entry.danger ? " danger" : ""}`);
    const leftPrefix = entry.swatches
      ? `<span class="theme-swatch-row">${entry.swatches.map((c) => `<span class="theme-swatch-dot" style="background:${c}"></span>`).join("")}</span>`
      : entry.dotColor ? `<span class="case-dot" style="background:${entry.dotColor}"></span>` : "";
    const rightSuffix = entry.submenu ? `<span class="ctx-arrow">▸</span>`
      : entry.checked ? `<span class="ctx-check">✓</span>`
      : entry.shortcutSvg ? `<span class="menu-shortcut">${entry.shortcutSvg}</span>`
      : entry.shortcut ? `<span class="menu-shortcut">${escapeHtml(entry.shortcut)}</span>` : "";
    btn.innerHTML = `<span class="ctx-label">${leftPrefix}${escapeHtml(entry.label)}</span>${rightSuffix}`;
    rowWrap.appendChild(btn);

    if (entry.submenu) {
      const subEl = el("div", "popover context-menu ctx-submenu hidden");
      buildMenuContainer(subEl, entry.submenu, closeMenu);
      rowWrap.appendChild(subEl);
      const openSub = () => {
        container.querySelectorAll(".ctx-submenu").forEach((s) => { if (s !== subEl) s.classList.add("hidden"); });
        subEl.classList.remove("hidden");
        const pr = rowWrap.getBoundingClientRect(), sr = subEl.getBoundingClientRect();
        subEl.style.left = pr.right + sr.width + 10 > window.innerWidth ? `${-sr.width - 4}px` : `${pr.width + 4}px`;
        subEl.style.top = `${Math.min(0, window.innerHeight - pr.top - sr.height - 10)}px`;
      };
      rowWrap.onmouseenter = openSub;
      btn.onclick = (e) => { e.stopPropagation(); openSub(); };
    } else {
      btn.onmouseenter = () => container.querySelectorAll(".ctx-submenu").forEach((s) => s.classList.add("hidden"));
      btn.onclick = () => { closeMenu(); entry.onClick?.(); };
    }
    focusables.push(btn);
    container.appendChild(rowWrap);
  }
  return focusables;
}

export function showContextMenu(state: AppState, screenX: number, screenY: number, entries: ContextMenuEntry[]): void {
  const menu = document.getElementById("context-menu")!;
  detachMenuKeys();
  state.closeAllPopovers();
  menu.innerHTML = "";
  const closeMenu = () => { menu.classList.add("hidden"); detachMenuKeys(); };
  const focusables = buildMenuContainer(menu, entries, closeMenu);
  menu.classList.remove("hidden");
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(screenX, window.innerWidth - rect.width - 10))}px`;
  menu.style.top = `${Math.max(8, Math.min(screenY, window.innerHeight - rect.height - 10))}px`;

  let focusIdx = -1;
  const setFocus = (idx: number) => { focusables.forEach((b, i) => b.classList.toggle("focused", i === idx)); focusIdx = idx; };
  activeKeyHandler = (e: KeyboardEvent) => {
    if (menu.classList.contains("hidden")) { detachMenuKeys(); return; }
    if (e.key === "Escape") { e.preventDefault(); closeMenu(); }
    else if (e.key === "ArrowDown" && focusables.length) { e.preventDefault(); setFocus((focusIdx + 1) % focusables.length); }
    else if (e.key === "ArrowUp" && focusables.length) { e.preventDefault(); setFocus((focusIdx - 1 + focusables.length) % focusables.length); }
    else if ((e.key === "ArrowRight" || e.key === "Enter") && focusIdx >= 0) { e.preventDefault(); focusables[focusIdx].click(); }
    else if (e.key === "ArrowLeft") menu.querySelectorAll(".ctx-submenu").forEach((s) => s.classList.add("hidden"));
  };
  window.addEventListener("keydown", activeKeyHandler, true);
}

const TRAILING_IN_RE = /^(.*?\S)\s+in\s+([A-Za-z°µμΩ%$][^\s#]*)\s*$/;
const AFFINE_TEMP_RE = /^(?:°|deg)[CF]$/;

function extractSymbolQty(state: AppState, cardId: string, symbol: string): { siValue: number; unit: string; absolute: boolean } | null {
  const v = state.snap.cards[cardId]?.symbols[symbol]?.value;
  if (!v || (v.kind !== "scalar" && v.kind !== "ensemble") || !v.unit || v.unit === "1") return null;
  return { siValue: v.kind === "scalar" ? v.value : v.nominal, unit: v.unit, absolute: v.absolute };
}

function applyUnitConversion(state: AppState, cardId: string, symbol: string, lineIndex: number | undefined, targetUnit: string | null): void {
  const card = state.doc.cards[cardId], ce = state.snap.cards[cardId], tab = activeTabOf(card, ce);
  const qty = extractSymbolQty(state, cardId, symbol);
  if (!card?.model || !qty) return;
  const idx = lineIndex !== undefined ? lineIndex : tab ? tab.lines.findIndex((l) => parseAssignSym(l) === symbol) : -1;
  const rawLine = tab && idx >= 0 ? tab.lines[idx] ?? "" : "";
  const ac = state.getNonNominalCase();
  const isCaseOverride = Boolean(ce?.boundSymbols?.includes(symbol)) || (ac?.kind.kind === "overlay" && ac.overrides[`${cardId}.${symbol}`] !== undefined);
  const lit = rawLine ? parseScrubLiteral(rawLine) : null;
  const cmds: Command[] = [];
  if (tab && idx >= 0) {
    const nextLines = [...tab.lines];
    if (targetUnit && lit && !isCaseOverride) {
      const fromUnit = lit.unit || (AFFINE_TEMP_RE.test(qty.unit) ? "K" : qty.unit);
      const fromVal = lit.unit ? lit.num : qty.siValue;
      const conv = state.engine.convertQuantity(fromVal, fromUnit, targetUnit, qty.absolute);
      const nextNum = Number(conv.value.toPrecision(5));
      let nextTol = lit.tolStr;
      if (lit.tolOp && lit.tolStr && !lit.tolStr.endsWith("%")) {
        const spread = Number(lit.tolStr);
        if (Number.isFinite(spread)) nextTol = String(Number(state.engine.convertQuantity(spread, fromUnit, targetUnit, false).value.toPrecision(4)));
      }
      const rhs = lit.tolOp
        ? (lit.unitFirst ? `${nextNum} ${targetUnit} ${lit.tolOp} ${nextTol}` : `${nextNum} ${lit.tolOp} ${nextTol} ${targetUnit}`)
        : `${nextNum} ${targetUnit}`;
      nextLines[idx] = `${lit.sym} ${lit.op} ${rhs}${lit.comment ? ` ${lit.comment}` : ""}`;
      cmds.push({ op: "patchTabLines", cardId, tabId: tab.id, lines: nextLines });
    } else {
      const [code, comment] = splitInlineComment(rawLine), inM = code.match(TRAILING_IN_RE);
      if (inM) {
        nextLines[idx] = `${inM[1]}${targetUnit ? ` in ${targetUnit}` : ""}${comment ? ` ${comment}` : ""}`;
        cmds.push({ op: "patchTabLines", cardId, tabId: tab.id, lines: nextLines });
      }
    }
  }
  const baseMeta: SymbolMeta = card.model.symbols[symbol] ?? { scaleBy: "none", lock: "tunable" };
  cmds.push({ op: "setSymbolMeta", cardId, symbol, meta: { ...baseMeta, unit: targetUnit } });
  state.commit(cmds, targetUnit ? `Convert ${symbol} → ${targetUnit}` : `Reset ${symbol} to Auto SI`);
  state.showToast(targetUnit ? `${symbol} → ${targetUnit}` : `${symbol} → Auto SI`);
}

export function openUnitSwitcher(state: AppState, cardId: string, symbol: string, lineIndex: number | undefined, screenX: number, screenY: number): void {
  const qty = extractSymbolQty(state, cardId, symbol);
  if (!qty) { state.showToast(`${symbol}: dimensionless or non-numeric`); return; }
  const options = state.engine.compatibleUnitsForValue(qty.siValue, qty.unit, qty.absolute);
  const card = state.doc.cards[cardId], ce = state.snap.cards[cardId], tab = activeTabOf(card, ce);
  const rawLine = tab && lineIndex !== undefined ? tab.lines[lineIndex] ?? "" : "";
  const curUnit = card?.model?.symbols[symbol]?.unit || rawLine.match(TRAILING_IN_RE)?.[2] || parseScrubLiteral(rawLine)?.unit || qty.unit;
  const entries: ContextMenuEntry[] = [
    hdr("Convert · ", symbol),
    ...options.map((opt) =>
      item(`${opt.unit === curUnit ? "✓ " : ""}${opt.unit}`, () => applyUnitConversion(state, cardId, symbol, lineIndex, opt.unit), { shortcut: opt.formatted }),
    ),
    "sep",
    item("Custom unit…", () => {
      const target = window.prompt(`Convert ${symbol} to unit:`, curUnit)?.trim();
      if (!target) return;
      try {
        state.engine.convertQuantity(qty.siValue, AFFINE_TEMP_RE.test(qty.unit) ? "K" : qty.unit, target, qty.absolute);
        applyUnitConversion(state, cardId, symbol, lineIndex, target);
      } catch (err) {
        state.showToast(`Incompatible unit "${target}": ${err instanceof Error ? err.message : String(err)}`, 4000);
      }
    }),
    item("Auto SI", () => applyUnitConversion(state, cardId, symbol, lineIndex, null)),
  ];
  showContextMenu(state, screenX, screenY, entries);
}

export function handleCanvasContextMenu(e: MouseEvent, state: AppState, hud: HudController): void {
  e.preventDefault();
  const world = state.screenToWorld(e.clientX, e.clientY);

  // 1. Subsystem Hull hit (LOD 2 / Header right-click)
  for (let i = state.hitRegions.length - 1; i >= 0; i--) {
    const r = state.hitRegions[i];
    if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag && pointInRect(world.x, world.y, r.rect)) {
      const tag = r.subsystemTag;
      const cards = cardsByTag(state.doc, tag);
      const ids = cards.map((c) => c.id);
      if (ids.length === 0) break;
      const allMuted = cards.every((c) => c.muted), failingCard = cards.find((c) => state.snap.cards[c.id]?.gates.some((g) => !g.pass));
      const outgoingLinks = Object.values(state.doc.links).filter((l) => ids.includes(l.from.cardId) && !ids.includes(l.to.cardId));
      state.selectedCardIds = new Set(ids); state.selectedLinkId = null; state.scheduleDraw();
      const entries: ContextMenuEntry[] = [
        hdr(`SUBSYSTEM · ${tag.toUpperCase()} (${ids.length})`),
        item("Zoom Into Subsystem", () => state.fitCameraToCards(ids), { shortcut: "F" }),
        item(allMuted ? "Restore Subsystem" : "Shed / Mute Subsystem", () => state.showToast(`${muteCards(state, ids, `${!allMuted ? "Shed" : "Restore"} ${tag.toUpperCase()}`) ? "Shed" : "Restored"} ${tag.toUpperCase()}`), { shortcut: "M" }),
        item("Organize Subsystem", () => state.organizeLayout(ids), { shortcut: "Shift+L" }),
        "sep",
        ...(failingCard ? [item(`Inspect Failing (${shortModuleName(failingCard.name)})`, () => { state.selectCard(failingCard.id, true); hud.renderHud(); })] : []),
        ...(outgoingLinks.length ? [(() => { const outMuted = outgoingLinks.every((l) => l.muted); return item(outMuted ? "Restore Outgoing Flows" : `Isolate (Mute ${outgoingLinks.length} Outgoing)`, () => state.commit(outgoingLinks.map((l) => ({ op: "setLinkMuted" as const, linkId: l.id, muted: !outMuted })), `${!outMuted ? "Mute" : "Restore"} outgoing flows`)); })()] : []),
        item("Fork Case from Current State", () => {
          const id = uniqueCaseId(state.doc, "case"), name = `${tag.toUpperCase()} Trade ${id.slice(5)}`;
          state.commit([{ op: "upsertCase", case: makeCase(id, name) }, { op: "setActiveCases", caseIds: [id] }], `Fork Case ${name}`);
          state.showToast(`Forked Case: ${name}`);
        }),
        "sep",
        item(`Delete ${tag.toUpperCase()} (${ids.length} cards)`, () => { state.selectedCardIds.clear(); state.commit([{ op: "deleteCards", cardIds: ids }], `Delete subsystem ${tag}`); }, { danger: true }),
      ];
      showContextMenu(state, e.clientX, e.clientY, entries);
      return;
    }
  }

  // 2. Link hit
  for (let i = state.hitRegions.length - 1; i >= 0; i--) {
    const r = state.hitRegions[i];
    if (r.kind === "link" && r.linkId && pointInRect(world.x, world.y, r.rect)) {
      const link = state.doc.links[r.linkId];
      if (!link) break;
      state.selectedLinkId = link.id; state.selectedCardIds.clear(); state.scheduleDraw();
      const le = state.snap.links.find((l) => l.linkId === link.id);
      const linkEntries: ContextMenuEntry[] = [hdr("LINK")];
      if (le && ERR_LINK_STATUS.has(le.status)) linkEntries.push(errBanner(le.message || `Link ${le.status}`));
      if (link.kind.type === "provenance" && state.snap.staleLinks.some((s) => s.linkId === link.id)) {
        linkEntries.push(item("Verify & Re-pin Provenance", () => {
          state.commit([{ op: "updateLink", linkId: link.id, pinnedRevision: state.doc.revision }], "Verify & re-pin provenance link");
          state.showToast("Provenance verified & re-pinned");
        }));
      }
      linkEntries.push(
        item(link.muted ? "Unmute Link" : "Mute Link", () => state.commit([{ op: "setLinkMuted", linkId: link.id, muted: !link.muted }]), { shortcut: "M" }),
        "sep",
        item("Delete Link", () => { state.selectedLinkId = null; state.commit([{ op: "deleteLinks", linkIds: [link.id] }], "Delete link"); }, { shortcut: "Del", danger: true }),
      );
      showContextMenu(state, e.clientX, e.clientY, linkEntries);
      return;
    }
  }

  // 3. Card / Multi-Card / Equation row hit
  const hits = state.engine.hitTest(world.x, world.y);
  if (hits.length > 0) {
    const cardId = hits[0], card = state.doc.cards[cardId];
    if (!card) return;
    if (!state.selectedCardIds.has(cardId)) state.selectCard(cardId);
    const titleRect = { x: card.bounds.x + 8, y: card.bounds.y + 4, width: Math.max(180, card.bounds.width - 24), height: 24 };

    const entries: ContextMenuEntry[] = [{
      kind: "icons",
      items: [
        { title: state.plotEnabledCards.has(cardId) ? "Hide Sweep Plot (P)" : "Toggle Sweep Plot (P)", svg: ICON_PLOT, active: state.plotEnabledCards.has(cardId), onClick: () => state.toggleCardPlot(cardId) },
        { title: card.muted ? "Unmute Card (M)" : "Mute Card (M)", svg: ICON_MUTE, active: card.muted, onClick: () => muteCards(state, [cardId]) },
        { title: "Duplicate Card (⌘D)", svg: ICON_DUP, onClick: () => hud.duplicateSelectedCards() },
        { title: "Delete Card (Del)", svg: ICON_DEL, danger: true, onClick: () => { const ids = Array.from(state.selectedCardIds); state.selectedCardIds.clear(); state.impact = null; state.commit([{ op: "deleteCards", cardIds: ids }], "Delete card(s)"); } },
      ],
    }];

    const gateHit = state.hitRegions.find((r) => r.cardId === cardId && r.kind === "gate" && r.lineIndex !== undefined && pointInRect(world.x, world.y, r.rect));
    if (gateHit?.lineIndex !== undefined) {
      entries.push(hdr("GATE"), item("Back-Solve Gate (Multi-Knob)", () => { if (!state.previewBackSolve({ gateCardId: cardId, gateLineIndex: gateHit.lineIndex! })) state.showToast("Back-Solve: no tunable upstream knobs found"); }), "sep");
    }

    const lineHit = state.hitRegions.find(
      (r) => r.cardId === cardId && (r.kind === "line" || r.kind === "scrub" || r.kind === "valueXray" || r.kind === "errorRow") && r.lineIndex !== undefined && pointInRect(world.x, world.y, r.rect),
    );
    const activeTab = activeTabOf(card, state.snap.cards[cardId]);
    if (lineHit?.lineIndex !== undefined) {
      const tab = (lineHit.tabId ? card.model?.tabs.find((t) => t.id === lineHit.tabId) : undefined) ?? activeTab;
      const rawLine = tab?.lines[lineHit.lineIndex] ?? "", sym = parseAssignSym(rawLine);
      const rowErr = state.snap.cards[cardId]?.errors[lineHit.lineIndex];
      if (tab) {
        entries.push(hdr(sym ? "EQUATION · " : "EQUATION", sym));
        if (rowErr) entries.push(errBanner(rowErr));
        if (sym && card.model && extractSymbolQty(state, cardId, sym)) {
          entries.push(item("Convert / Display Unit ▸", () => openUnitSwitcher(state, cardId, sym, lineHit.lineIndex, e.clientX, e.clientY), { shortcut: "Shift+Click" }));
        }
        entries.push(item("Edit Equation…", () => {
          hud.openTransientInput(lineHit.rect, rawLine, (val) => {
            const next = [...tab.lines];
            if (!val.trim()) next.splice(lineHit.lineIndex!, 1); else next[lineHit.lineIndex!] = val.trim();
            state.commit([{ op: "patchTabLines", cardId, tabId: tab.id, lines: next }], `Edit line on ${card.name}`);
          }, { autocomplete: true });
        }, { shortcut: "2× Click" }));
        if (sym && card.model) {
          entries.push(item("Rename Symbol…", () => {
            hud.openTransientInput(lineHit.rect, sym, (val) => {
              const nextName = val.trim();
              if (nextName && nextName !== sym) state.commit([{ op: "renameSymbol", cardId, oldName: sym, newName: nextName }], `Rename ${sym} → ${nextName}`);
            });
          }));
          const activeCase = state.getNonNominalCase();
          if (activeCase && activeCase.kind.kind === "overlay") {
            const ovKey = `${cardId}.${sym}`, curOv = activeCase.overrides[ovKey], eqIdx = rawLine.indexOf("=");
            const defaultRhs = curOv ?? (eqIdx >= 0 ? rawLine.slice(eqIdx + 1).trim() : "");
            entries.push(item(`Override in ${activeCase.name}…`, () => {
              hud.openTransientInput(lineHit.rect, defaultRhs, (val) => {
                const rhs = val.trim();
                if (!rhs) return;
                state.commit([{ op: "upsertCase", case: { ...activeCase, overrides: { ...activeCase.overrides, [ovKey]: rhs } } }], `Override ${sym} in ${activeCase.name}`);
                state.showToast(`Override ${sym} = ${rhs} in ${activeCase.name}`);
              }, { autocomplete: true });
            }));
            if (curOv !== undefined) {
              entries.push(item(`Clear Override (${activeCase.name})`, () => {
                const nextOv = { ...activeCase.overrides }; delete nextOv[ovKey];
                state.commit([{ op: "upsertCase", case: { ...activeCase, overrides: nextOv } }], `Clear ${sym} override in ${activeCase.name}`);
              }));
            }
          }
          const meta = card.model.symbols[sym], baseMeta: SymbolMeta = meta ?? { scaleBy: "none", lock: "tunable" };
          const patchMeta = (patch: Partial<SymbolMeta>, desc: string) =>
            state.commit([{ op: "setSymbolMeta", cardId, symbol: sym, meta: { ...baseMeta, ...patch } }], `${desc} ${sym}`);
          const isSacred = meta?.lock === "sacred";
          entries.push(
            metaSubmenu("Rollup", ROLLUP_OPTS, meta?.rollup ?? null, (v, lbl) => patchMeta({ rollup: v }, `Set rollup ${lbl}`)),
            metaSubmenu("Scale By", SCALE_OPTS, meta?.scaleBy ?? "none", (v, lbl) => patchMeta({ scaleBy: v }, `Set scaleBy ${lbl}`)),
            metaSubmenu("Bus Op", BUS_OPTS, meta?.busOp ?? "sum", (v, lbl) => patchMeta({ busOp: v }, `Set busOp ${lbl}`)),
            item(isSacred ? `Unlock ${sym}` : `Lock ${sym} as Sacred`, () => {
              patchMeta({ lock: isSacred ? "tunable" : "sacred" }, isSacred ? "Unlock" : "Lock");
            }, { shortcutSvg: ICON_LOCK }),
          );
        }
        entries.push(
          item("Delete Equation", () => {
            const next = [...tab.lines]; next.splice(lineHit.lineIndex!, 1);
            state.commit([{ op: "patchTabLines", cardId, tabId: tab.id, lines: next }], `Delete line on ${card.name}`);
          }, { danger: true }),
          "sep",
        );
      }
    }

    const tabHit = state.hitRegions.find((r) => r.cardId === cardId && r.kind === "tab" && r.tabId && pointInRect(world.x, world.y, r.rect));
    const targetTab = (tabHit?.tabId ? card.model?.tabs.find((t) => t.id === tabHit.tabId) : undefined) ?? activeTab;
    if (tabHit && targetTab && card.model) {
      entries.push(
        hdr("TAB · ", targetTab.name),
        item("Rename Tab…", () => hud.openTransientInput(tabHit.rect, targetTab.name, (val) => {
          if (val.trim()) state.commit([{ op: "upsertTab", cardId, activate: targetTab.id === activeTab?.id, tab: { ...targetTab, name: val.trim() } }], `Rename tab ${targetTab.name}`);
        })),
        ...(card.model.tabs.length > 1 ? [item("Remove Tab", () => state.commit([{ op: "removeTab", cardId, tabId: targetTab.id }], `Remove tab ${targetTab.name}`), { danger: true })] : []),
        "sep",
      );
    }

    const multiCount = state.selectedCardIds.size;
    entries.push(hdr(multiCount > 1 ? `${multiCount} CARDS SELECTED` : "CARD · ", multiCount > 1 ? undefined : card.name));
    const cardStatus = state.snap.cards[cardId]?.status;
    if (cardStatus?.state === "error") entries.push(errBanner(cardStatus.message));

    if (multiCount > 1) {
      entries.push(item("Group into Subsystem Chip", () => state.groupSelectionIntoChip()));
      if (multiCount === 2) {
        const [aId, bId] = Array.from(state.selectedCardIds);
        entries.push(item("Pin Provenance to Selected", () => {
          state.commit([{ op: "addLink", link: { id: "", muted: false, waypoints: [], from: { anchor: "card", cardId: aId }, to: { anchor: "card", cardId: bId }, kind: { type: "provenance", pinnedRevision: state.doc.revision, intent: "Cited from source" } } }], "Pin Provenance link");
          state.showToast("Pinned provenance link between selected cards");
        }));
      }
    } else {
      if (Object.values(state.doc.cards).some((c) => c.parentId === cardId)) {
        entries.push(item(state.collapsedParents.has(cardId) ? "Expand Subsystem" : "Collapse Subsystem", () => state.toggleCollapseParent(cardId), { shortcut: "2× Click" }));
      }
      if (card.visual?.type === "media") {
        entries.push(item("Crop Datasheet Region…", () => { state.cropCardId = cardId; state.cropDragRect = null; state.showToast("Drag a crop box on the image · Esc to cancel", 3600); state.scheduleDraw(); }));
      }
      entries.push(item("Pin Provenance Link (Shift+Drag)", () => { state.activeTool = "link"; state.inkMode = false; hud.renderHud(); state.showToast("Hold Shift while dragging a wire to create a Provenance link", 3200); }));
    }
    entries.push(item("Save Selection as Blueprint…", () => hud.openTransientInput(titleRect, multiCount > 1 ? "" : card.name, (val) => { if (val.trim()) state.saveSelectionAsBlueprint(val.trim()); })));

    if (activeTab?.fidelity.kind === "plugin") entries.push(item(`Run Compute Plugin (${activeTab.fidelity.pluginId})`, () => runPluginCard(state, cardId)));
    if (activeTab) {
      entries.push(item("Add Equation…", () => {
        const y = card.bounds.y + (card.model!.tabs.length > 1 ? 64 : 40) + activeTab.lines.length * 25;
        hud.openTransientInput({ x: card.bounds.x + 8, y, width: card.bounds.width - 16, height: 22 }, "", (val) => addCardLine(state, cardId, activeTab.id, val), { autocomplete: true });
      }));
    }
    if (card.model) {
      entries.push(item("Iterative Loop Solver", () => state.commit([{ op: "setIterative", cardId, iterative: !card.model!.iterative }], `Toggle iterative solver on ${card.name}`), { checked: card.model.iterative }));
      if (!tabHit && activeTab) {
        entries.push(item("Rename Active Tab…", () => hud.openTransientInput(titleRect, activeTab.name, (val) => { if (val.trim()) state.commit([{ op: "upsertTab", cardId, activate: true, tab: { ...activeTab, name: val.trim() } }], `Rename tab ${activeTab.name}`); })));
        if (card.model.tabs.length > 1) entries.push(item(`Remove Tab (${activeTab.name})`, () => state.commit([{ op: "removeTab", cardId, tabId: activeTab.id }], `Remove tab ${activeTab.name}`), { danger: true }));
      }
    }
    if (card.markup.length > 0) entries.push(item("Clear Ink Markup", () => state.commit([{ op: "clearMarkup", cardId }], `Clear ink on ${card.name}`)));
    const attachPluginTab = (pluginId: string) => {
      state.commit([{ op: "upsertTab", cardId, activate: true, tab: { id: `plug-${Date.now().toString(36)}`, name: pluginId.split(".").pop() ?? pluginId, fidelity: { kind: "plugin", pluginId }, lines: activeTab?.lines ?? [], note: null } }], `Attach plugin ${pluginId}`);
      if (state.daemonBridge) runPluginCard(state, cardId);
    };
    const pluginSubmenu: ContextMenuEntry[] = [
      ...state.registeredPlugins.map((p) => pluginMenuItem(p, attachPluginTab)),
      item("+ Custom Plugin ID…", () => hud.openTransientInput(titleRect, "", (val) => { if (val.trim()) attachPluginTab(val.trim()); })),
    ];
    const linkTargets = Object.values(state.doc.cards).filter((c) => c.id !== cardId && c.model !== null).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 10);
    const allTags = Array.from(new Set(Object.values(state.doc.cards).flatMap((c) => c.tags))).sort();
    entries.push(
      item("Edit CSV Table…", () => hud.openCsvEditor(cardId)),
      item("Compute Plugin Tab", undefined, { submenu: pluginSubmenu }),
      ...(linkTargets.length ? [item("Link Tab from Card", undefined, {
        submenu: linkTargets.map((target) => item(target.name, () => {
          state.commit([{ op: "upsertTab", cardId, activate: true, tab: { id: `link-${Date.now().toString(36)}`, name: shortModuleName(target.name) || target.name, fidelity: { kind: "linked", cardId: target.id }, lines: [], note: null } }], `Link tab from ${target.name}`);
          state.showToast(`Linked tab from ${target.name}`);
        })),
      })] : []),
      item("Rename Card…", () => hud.openTransientInput(titleRect, card.name, (val) => { if (val.trim()) state.commit([{ op: "updateCard", cardId, patch: { name: val.trim() } }], `Rename ${card.name}`); })),
      item("Subsystem Tag", undefined, {
        submenu: [
          ...allTags.map((tag) => { const has = card.tags.includes(tag); return item(tag, () => state.commit([{ op: "setTags", cardId, tags: has ? card.tags.filter((t) => t !== tag) : [...card.tags, tag] }], `Toggle tag ${tag}`), { dotColor: subsystemAccent([tag]), checked: has }); }),
          item("+ New Tag…", () => hud.openTransientInput(titleRect, "", (val) => { const tag = val.trim().toLowerCase().replace(/\s+/g, "-"); if (tag && !card.tags.includes(tag)) state.commit([{ op: "setTags", cardId, tags: [...card.tags, tag] }], `Add tag ${tag}`); })),
        ],
      }),
      item("Explore", undefined, {
        submenu: [
          backSolveAllItem(state),
          item(state.plotEnabledCards.has(cardId) ? "Hide Sweep Plot" : "Show Sweep Plot", () => state.toggleCardPlot(cardId), { shortcut: "P" }),
          item("Frame Card", () => state.fitCameraToCards([cardId]), { shortcut: "F" }),
          item("Compare Cases", () => { document.getElementById("compare-drawer")!.classList.remove("hidden"); hud.renderCompareTable(); }, { shortcut: "C" }),
        ],
      }),
    );

    showContextMenu(state, e.clientX, e.clientY, entries);
    return;
  }

  // 4. Empty Canvas context menu
  showContextMenu(state, e.clientX, e.clientY, [
    hdr("CANVAS"),
    item("+ New Card here", () => {
      const beforeIds = new Set(Object.keys(state.doc.cards));
      state.commit([{ op: "addCard", card: makeCard("", "Component", { x: world.x - 130, y: world.y - 40 }, ["x = 10"]) }], "Create Card from context menu");
      const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
      if (newId) state.selectCard(newId);
    }, { shortcut: "2× Click" }),
    item("Add Flow / Budget Sankey Card", () => addSankeyCard(state, hud, world)),
    item("Stamp Blueprint", undefined, {
      submenu: state.listBlueprints().map((bp) =>
        item(`${bp.name} (${bp.cards.length})`, () => {
          state.activeBlueprint = bp; state.blueprintCursor = world;
          state.showToast("Click canvas to stamp blueprint · Esc to cancel", 3600);
          state.scheduleDraw();
        }),
      ),
    }),
    item("Command & Jump Palette…", () => hud.openPalette(), { shortcut: "⌘K" }),
    backSolveAllItem(state),
    "sep",
    item("Viewport", undefined, {
      submenu: [
        actionItem("fit-all", state, hud, "Fit All Cards"),
        actionItem("reset-zoom", state, hud, "Reset Zoom (100%)"),
        actionItem("auto-organize", state, hud, state.selectedCardIds.size >= 2 ? `Organize ${state.selectedCardIds.size} Selected` : "Auto-Organize Workspace"),
        actionItem("toggle-outliner", state, hud, "Toggle Outliner"),
        item("Theme", undefined, {
          submenu: THEME_LIST.map((t) =>
            item(t.name, () => { state.setTheme(t.id); hud.renderHud(); }, { swatches: t.swatches, checked: state.theme === t.id }),
          ),
        }),
      ],
    }),
  ]);
}
