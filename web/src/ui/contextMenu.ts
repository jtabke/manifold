import type { RegisteredPluginInfo } from "../engine/client.ts";
import type { Command, MultiplicityScale, RollupKind, SymbolMeta } from "../engine/generated/index.ts";
import { $, activeTabOf, addCardLine, cardsByTag, el, ERR_LINK_STATUS, escapeHtml, makeCard, makeCase, muteCards, parseAssignSym, pointInRect, topHitRegion, uniqueCaseId, type AppState } from "../state.ts";
import { parseScrubLiteral, patchAssignmentLine, shortModuleName, splitInlineComment } from "../viewport/mathFormat.ts";
import { THEME_LIST, subsystemAccent } from "../viewport/theme.ts";
import { ACTIONS, addCsvCard, addFeasibleMapCard, addOutputCard, addSankeyCard, runPluginCard } from "./actions.ts";
import { toggleWorkspacePreset } from "./workspace.ts";
import { ICON_ATTACH, ICON_CMD, ICON_DEL, ICON_DUP, ICON_EDIT, ICON_LOCK, ICON_MUTE, ICON_PLOT, ICON_PLUS, ICON_SLIDERS, ICON_SPARK, ICON_TABLE, ICON_TAG, ICON_UNIT, ICON_VIEW } from "./icons.ts";
import { openSketchEditPopover } from "./inspector.ts";
import { crystallizeSketchCard, PHYSICS_BLOCKS } from "./shelf.ts";
import type { HudController } from "./hud.ts";

export interface ContextMenuItem {
  kind: "item"; label: string; icon?: string; shortcut?: string; shortcutSvg?: string; danger?: boolean;
  checked?: boolean; dotColor?: string; swatches?: [string, string, string];
  submenu?: ContextMenuEntry[]; onClick?: () => void;
}
export interface ContextIconAction { title: string; svg: string; danger?: boolean; active?: boolean; onClick: () => void; }
export type ContextMenuEntry =
  | ContextMenuItem | { kind: "header"; text: string; sym?: string } | { kind: "error"; text: string }
  | { kind: "icons"; items: ContextIconAction[] } | "sep";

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
  item("Back-Solve All Failing Gates…", () => { if (!state.previewBackSolve()) state.showToast("Back-Solve: all gates passing or no tunable knobs found"); }, { icon: ICON_SPARK });

const pluginMenuItem = (p: RegisteredPluginInfo, attach: (id: string) => void): ContextMenuItem => {
  const ins = p.inputs.map((x) => x.name).join(","), outs = p.outputs.map((x) => x.name).join(",");
  return item(p.name || p.id, () => attach(p.id), ins || outs ? { shortcut: `${ins || "∅"}→${outs || "∅"}` } : undefined);
};

const ROLLUP_OPTS: readonly [RollupKind | null, string][] = [[null, "None"], ["sum", "Sum"], ["max", "Max"], ["min", "Min"]];
const SCALE_OPTS: readonly [MultiplicityScale, string][] = [["none", "None"], ["installedCount", "Installed Count"], ["activeCount", "Active Count"]];
const BUS_OPTS: readonly [RollupKind, string][] = [["sum", "Sum"], ["max", "Max"], ["min", "Min"]];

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
      : entry.dotColor ? `<span class="case-dot" style="background:${entry.dotColor}"></span>`
      : entry.icon ? `<span class="ctx-icon">${entry.icon}</span>` : "";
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
  const menu = $("context-menu");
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
  const ac = state.getOverlayCase();
  const isCaseOverride = Boolean(ce?.boundSymbols?.includes(symbol)) || ac?.overrides[`${cardId}.${symbol}`] !== undefined;
  const lit = rawLine ? parseScrubLiteral(rawLine) : null;
  const cmds: Command[] = [];
  if (tab && idx >= 0) {
    const nextLines = [...tab.lines];
    if (targetUnit && lit && !isCaseOverride) {
      const fromUnit = lit.unit || (AFFINE_TEMP_RE.test(qty.unit) ? "K" : qty.unit);
      const nextNum = Number(state.engine.convertQuantity(lit.unit ? lit.num : qty.siValue, fromUnit, targetUnit, qty.absolute).value.toPrecision(5));
      let nextTol = lit.tolStr;
      if (lit.tolOp && lit.tolStr && !lit.tolStr.endsWith("%")) {
        const spread = Number(lit.tolStr);
        if (Number.isFinite(spread)) nextTol = String(Number(state.engine.convertQuantity(spread, fromUnit, targetUnit, false).value.toPrecision(4)));
      }
      const patched = patchAssignmentLine(rawLine, nextNum, { unit: targetUnit, tolStr: nextTol });
      if (patched) { nextLines[idx] = patched; cmds.push({ op: "patchTabLines", cardId, tabId: tab.id, lines: nextLines }); }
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
    ...options.map((opt) => item(`${opt.unit === curUnit ? "✓ " : ""}${opt.unit}`, () => applyUnitConversion(state, cardId, symbol, lineIndex, opt.unit), { shortcut: opt.formatted })),
    "sep",
    item("Custom unit…", () => {
      const target = window.prompt(`Convert ${symbol} to unit:`, curUnit)?.trim(); if (!target) return;
      try { state.engine.convertQuantity(qty.siValue, AFFINE_TEMP_RE.test(qty.unit) ? "K" : qty.unit, target, qty.absolute); applyUnitConversion(state, cardId, symbol, lineIndex, target); }
      catch (err) { state.showToast(`Incompatible unit "${target}": ${err instanceof Error ? err.message : String(err)}`, 4000); }
    }),
    item("Auto SI", () => applyUnitConversion(state, cardId, symbol, lineIndex, null)),
  ];
  showContextMenu(state, screenX, screenY, entries);
}

export function openCrystallizeMenu(state: AppState, hud: HudController, cardId: string, screenX: number, screenY: number): void {
  showContextMenu(state, screenX, screenY, [
    hdr("CRYSTALLIZE SKETCH → PHYSICS"),
    ...PHYSICS_BLOCKS.map((b) => item(b.name, () => crystallizeSketchCard(state, hud, cardId, b), { icon: ICON_SPARK, shortcut: b.tag })),
    "sep",
    item("Custom Equations…", () => crystallizeSketchCard(state, hud, cardId), { icon: ICON_EDIT }),
  ]);
}

export function handleCanvasContextMenu(e: MouseEvent, state: AppState, hud: HudController): void {
  e.preventDefault();
  const world = state.screenToWorld(e.clientX, e.clientY);

  // 1. Subsystem Hull hit (LOD 2 / Header right-click)
  const subHit = topHitRegion(state.hitRegions, world.x, world.y, (r) => (r.kind === "subsystem" || r.kind === "subsystemHeader") && Boolean(r.subsystemTag));
  if (subHit?.subsystemTag) {
    const tag = subHit.subsystemTag, cards = cardsByTag(state.doc, tag), ids = cards.map((c) => c.id);
    if (ids.length > 0) {
      const allMuted = cards.every((c) => c.muted), failingCard = cards.find((c) => state.snap.cards[c.id]?.gates.some((g) => !g.pass));
      const outgoingLinks = Object.values(state.doc.links).filter((l) => ids.includes(l.from.cardId) && !ids.includes(l.to.cardId));
      state.selectedCardIds = new Set(ids); state.selectedLinkId = null; state.scheduleDraw();
      showContextMenu(state, e.clientX, e.clientY, [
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
      ]);
      return;
    }
  }

  // 2. Link hit
  const linkHit = topHitRegion(state.hitRegions, world.x, world.y, (r) => r.kind === "link" && Boolean(r.linkId));
  if (linkHit?.linkId && state.doc.links[linkHit.linkId]) {
    const link = state.doc.links[linkHit.linkId];
    state.selectedLinkId = link.id; state.selectedCardIds.clear(); state.scheduleDraw();
    const le = state.snap.links.find((l) => l.linkId === link.id);
    showContextMenu(state, e.clientX, e.clientY, [
      hdr("LINK"),
      ...(le && ERR_LINK_STATUS.has(le.status) ? [errBanner(le.message || `Link ${le.status}`)] : []),
      ...(link.kind.type === "provenance" && state.snap.staleLinks.some((s) => s.linkId === link.id) ? [item("Verify & Re-pin Provenance", () => {
        state.commit([{ op: "updateLink", linkId: link.id, pinnedRevision: state.doc.revision }], "Verify & re-pin provenance link");
        state.showToast("Provenance verified & re-pinned");
      })] : []),
      item(link.muted ? "Unmute Link" : "Mute Link", () => state.commit([{ op: "setLinkMuted", linkId: link.id, muted: !link.muted }]), { shortcut: "M" }),
      "sep",
      item("Delete Link", () => { state.selectedLinkId = null; state.commit([{ op: "deleteLinks", linkIds: [link.id] }], "Delete link"); }, { shortcut: "Del", danger: true }),
    ]);
    return;
  }

  // 3. Card / Multi-Card / Equation row hit
  const hits = state.engine.hitTest(world.x, world.y);
  if (hits.length > 0) {
    openCardContextMenu(state, hud, hits[0], e.clientX, e.clientY, world);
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
    }, { icon: ICON_PLUS, shortcut: "2× Click" }),
    item("Freehand Draw", () => { state.activeTool = "ink"; state.inkMode = true; hud.renderHud(); }, { icon: ICON_EDIT, shortcut: "I" }),
    item("3D Feasible Volume Card", () => addFeasibleMapCard(state, hud, "3d", world), { icon: ICON_VIEW }),
    item("2D Feasible Map Card", () => addFeasibleMapCard(state, hud, "2d", world), { icon: ICON_VIEW }),
    item("Pareto Frontier Card", () => addOutputCard(state, hud, "pareto", world), { icon: ICON_VIEW }),
    item("3σ Variance Tornado Card", () => addOutputCard(state, hud, "tornado", world), { icon: ICON_VIEW }),
    item("CSV Catalog Card", () => addCsvCard(state, hud, world), { icon: ICON_TABLE }),
    item("Flow / Budget Sankey", () => addSankeyCard(state, hud, world), { icon: ICON_VIEW }),
    item("Stamp Blueprint", undefined, { icon: ICON_ATTACH, submenu: state.listBlueprints().map((bp) => item(`${bp.name} (${bp.cards.length})`, () => { state.activeBlueprint = bp; state.blueprintCursor = world; state.showToast("Click canvas to stamp blueprint · Esc to cancel", 3600); state.scheduleDraw(); })) }),
    "sep",
    item("Search & Command Palette…", () => hud.openPalette(), { icon: ICON_CMD, shortcut: "⌘K" }),
    backSolveAllItem(state),
    item("Viewport", undefined, { icon: ICON_SLIDERS, submenu: [
      actionItem("fit-all", state, hud, "Fit All Cards"), actionItem("reset-zoom", state, hud, "Reset Zoom (100%)"),
      actionItem("auto-organize", state, hud, state.selectedCardIds.size >= 2 ? `Organize ${state.selectedCardIds.size} Selected` : "Auto-Organize Workspace"),
      actionItem("toggle-outliner", state, hud, "Toggle Outliner"),
      item("Theme", undefined, { submenu: THEME_LIST.map((t) => item(t.name, () => { state.setTheme(t.id); hud.renderHud(); }, { swatches: t.swatches, checked: state.theme === t.id })) }),
    ] }),
  ]);
}

export function openCardContextMenu(
  state: AppState, hud: HudController, cardId: string, screenX: number, screenY: number, world?: { x: number; y: number },
): void {
  const card = state.doc.cards[cardId];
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

  const activeTab = activeTabOf(card, state.snap.cards[cardId]);
  if (world) {
    const gateHit = state.hitRegions.find((r) => r.cardId === cardId && r.kind === "gate" && r.lineIndex !== undefined && pointInRect(world.x, world.y, r.rect));
    if (gateHit?.lineIndex !== undefined) {
      const gEval = state.snap.cards[cardId]?.gates.find((g) => g.lineIndex === gateHit.lineIndex);
      const gKey = gEval?.gateKey ?? "";
      const gMeta = gKey ? card.model?.gates?.[gKey] : undefined;
      const patchGate = (patch: Partial<{ tier: "hard" | "target" | "hypothesis"; muted: boolean }>, desc: string) => {
        if (!gKey) return;
        state.commit([{ op: "setGateMeta", cardId, gateKey: gKey, meta: { tier: patch.tier ?? gMeta?.tier ?? "hard", muted: patch.muted ?? gMeta?.muted ?? false, provenance: gMeta?.provenance ?? null, rationale: gMeta?.rationale ?? null } }], desc);
      };
      entries.push(
        hdr("GATE"),
        item("Back-Solve Gate (Multi-Knob)", () => { if (!state.previewBackSolve({ gateCardId: cardId, gateLineIndex: gateHit.lineIndex! })) state.showToast("Back-Solve: no tunable upstream knobs found"); }, { icon: ICON_SPARK }),
        ...(gKey ? [
          metaSubmenu("Gate Tier", [["hard", "Hard (Enforced)"], ["target", "Target (Advisory)"], ["hypothesis", "Hypothesis (Guess)"]] as const, gMeta?.tier ?? "hard", (v, lbl) => patchGate({ tier: v }, `Set gate ${gKey} -> ${lbl}`)),
          item(gMeta?.muted ? "Unmute Gate" : "Mute Gate (Non-Destructive)", () => patchGate({ muted: !(gMeta?.muted ?? false) }, `${gMeta?.muted ? "Unmute" : "Mute"} gate ${gKey}`)),
        ] : []),
        "sep",
      );
    }

    const lineHit = state.hitRegions.find((r) => r.cardId === cardId && (r.kind === "line" || r.kind === "scrub" || r.kind === "valueXray" || r.kind === "errorRow") && r.lineIndex !== undefined && pointInRect(world.x, world.y, r.rect));
    if (lineHit?.lineIndex !== undefined) {
      const tab = (lineHit.tabId ? card.model?.tabs.find((t) => t.id === lineHit.tabId) : undefined) ?? activeTab;
      const rawLine = tab?.lines[lineHit.lineIndex] ?? "", sym = parseAssignSym(rawLine), rowErr = state.snap.cards[cardId]?.errors[lineHit.lineIndex];
      if (tab) {
        entries.push(hdr(sym ? "EQUATION · " : "EQUATION", sym));
        if (rowErr) entries.push(errBanner(rowErr));
        entries.push(item("Edit Equation…", () => hud.openTransientInput(lineHit.rect, rawLine, (val) => { const next = [...tab.lines]; if (!val.trim()) next.splice(lineHit.lineIndex!, 1); else next[lineHit.lineIndex!] = val.trim(); state.commit([{ op: "patchTabLines", cardId, tabId: tab.id, lines: next }], `Edit line on ${card.name}`); }, { autocomplete: true }), { icon: ICON_EDIT, shortcut: "2× Click" }));
        if (sym && card.model && extractSymbolQty(state, cardId, sym)) entries.push(item("Convert Unit…", () => openUnitSwitcher(state, cardId, sym, lineHit.lineIndex, screenX, screenY), { icon: ICON_UNIT, shortcut: "⇧Click" }));
        if (sym && card.model) {
          const activeCase = state.getOverlayCase();
          if (activeCase) {
            const ovKey = `${cardId}.${sym}`, curOv = activeCase.overrides[ovKey], eqIdx = rawLine.indexOf("=");
            const defaultRhs = curOv ?? (eqIdx >= 0 ? rawLine.slice(eqIdx + 1).trim() : "");
            entries.push(item(`Override in ${activeCase.name}…`, () => hud.openTransientInput(lineHit.rect, defaultRhs, (val) => { const rhs = val.trim(); if (!rhs) return; state.commit([{ op: "upsertCase", case: { ...activeCase, overrides: { ...activeCase.overrides, [ovKey]: rhs } } }], `Override ${sym} in ${activeCase.name}`); state.showToast(`Override ${sym} = ${rhs} in ${activeCase.name}`); }, { autocomplete: true }), { icon: ICON_SPARK }));
            if (curOv !== undefined) entries.push(item(`Clear Override (${activeCase.name})`, () => { const nextOv = { ...activeCase.overrides }; delete nextOv[ovKey]; state.commit([{ op: "upsertCase", case: { ...activeCase, overrides: nextOv } }], `Clear ${sym} override in ${activeCase.name}`); }));
          }
          const meta = card.model.symbols[sym], baseMeta: SymbolMeta = meta ?? { scaleBy: "none", lock: "tunable", role: "design" }, isSacred = meta?.lock === "sacred";
          const patchMeta = (patch: Partial<SymbolMeta>, desc: string) => state.commit([{ op: "setSymbolMeta", cardId, symbol: sym, meta: { ...baseMeta, ...patch } }], `${desc} ${sym}`);
          entries.push(
            item(isSacred ? `Unlock ${sym}` : `Lock ${sym} as Sacred`, () => patchMeta({ lock: isSacred ? "tunable" : "sacred" }, isSacred ? "Unlock" : "Lock"), { icon: ICON_LOCK }),
            item("Symbol Properties", undefined, {
              icon: ICON_SLIDERS,
              submenu: [
                item("Rename Symbol…", () => hud.openTransientInput(lineHit.rect, sym, (val) => { const nextName = val.trim(); if (nextName && nextName !== sym) state.commit([{ op: "renameSymbol", cardId, oldName: sym, newName: nextName }], `Rename ${sym} → ${nextName}`); })),
                metaSubmenu("Role", [["design", "Design Knob"], ["condition", "Condition (Env)"], ["assumption", "Assumption"], ["limit", "Requirement Limit"]] as const, meta?.role ?? "design", (v, lbl) => patchMeta({ role: v }, `Set role ${lbl}`)),
                metaSubmenu("Rollup", ROLLUP_OPTS, meta?.rollup ?? null, (v, lbl) => patchMeta({ rollup: v }, `Set rollup ${lbl}`)),
                metaSubmenu("Scale By", SCALE_OPTS, meta?.scaleBy ?? "none", (v, lbl) => patchMeta({ scaleBy: v }, `Set scaleBy ${lbl}`)),
                metaSubmenu("Bus Op", BUS_OPTS, meta?.busOp ?? "sum", (v, lbl) => patchMeta({ busOp: v }, `Set busOp ${lbl}`)),
              ],
            }),
          );
        }
        entries.push(item("Delete Equation", () => { const next = [...tab.lines]; next.splice(lineHit.lineIndex!, 1); state.commit([{ op: "patchTabLines", cardId, tabId: tab.id, lines: next }], `Delete line on ${card.name}`); }, { icon: ICON_DEL, danger: true }), "sep");
      }
    }

    const tabHit = state.hitRegions.find((r) => r.cardId === cardId && r.kind === "tab" && r.tabId && pointInRect(world.x, world.y, r.rect));
    const targetTab = (tabHit?.tabId ? card.model?.tabs.find((t) => t.id === tabHit.tabId) : undefined) ?? activeTab;
    if (tabHit && targetTab && card.model) {
      entries.push(
        hdr("TAB · ", targetTab.name),
        item("Rename Tab…", () => hud.openTransientInput(tabHit.rect, targetTab.name, (val) => { if (val.trim()) state.commit([{ op: "upsertTab", cardId, activate: targetTab.id === activeTab?.id, tab: { ...targetTab, name: val.trim() } }], `Rename tab ${targetTab.name}`); }), { icon: ICON_EDIT }),
        ...(card.model.tabs.length > 1 ? [item("Remove Tab", () => state.commit([{ op: "removeTab", cardId, tabId: targetTab.id }], `Remove tab ${targetTab.name}`), { icon: ICON_DEL, danger: true })] : []),
        "sep",
      );
    }
  }

  const multiCount = state.selectedCardIds.size;
  entries.push(hdr(multiCount > 1 ? `${multiCount} CARDS SELECTED` : "CARD · ", multiCount > 1 ? undefined : card.name));
  const cardStatus = state.snap.cards[cardId]?.status;
  if (cardStatus?.state === "error") entries.push(errBanner(cardStatus.message));

  if (card.visual?.type === "sketch" && !card.model) {
    entries.push(item("Edit Sketch & Modifiers…", () => openSketchEditPopover(state, cardId), { icon: ICON_SLIDERS, shortcut: "Tab" }));
    entries.push(item("Crystallize into Physics", undefined, { icon: ICON_SPARK, submenu: [...PHYSICS_BLOCKS.map((b) => item(b.name, () => crystallizeSketchCard(state, hud, cardId, b), { shortcut: b.tag })), "sep", item("Custom Equations…", () => crystallizeSketchCard(state, hud, cardId))] }));
  }
  if (activeTab?.fidelity.kind === "plugin") entries.push(item(`Run Plugin (${activeTab.fidelity.pluginId})`, () => runPluginCard(state, cardId), { icon: ICON_SPARK }));
  if (activeTab) {
    entries.push(item("Add Equation…", () => {
      const y = card.bounds.y + (card.model!.tabs.length > 1 ? 64 : 40) + activeTab.lines.length * 25;
      hud.openTransientInput({ x: card.bounds.x + 8, y, width: card.bounds.width - 16, height: 22 }, "", (val) => addCardLine(state, cardId, activeTab.id, val), { autocomplete: true });
    }, { icon: ICON_PLUS }));
  }
  if (multiCount > 1) {
    entries.push(item("Group into Subsystem Chip", () => state.groupSelectionIntoChip(), { icon: ICON_VIEW }));
  } else if (Object.values(state.doc.cards).some((c) => c.parentId === cardId)) {
    entries.push(item(state.collapsedParents.has(cardId) ? "Expand Subsystem" : "Collapse Subsystem", () => state.toggleCollapseParent(cardId), { icon: ICON_VIEW, shortcut: "2× Click" }));
  }
  if (multiCount === 1 && card.visual?.type === "media") {
    entries.push(item("Crop Datasheet Region…", () => { state.cropCardId = cardId; state.cropDragRect = null; state.showToast("Drag a crop box on the image · Esc to cancel", 3600); state.scheduleDraw(); }, { icon: ICON_EDIT }));
  }

  const attachPluginTab = (pluginId: string) => { state.commit([{ op: "upsertTab", cardId, activate: true, tab: { id: `plug-${Date.now().toString(36)}`, name: pluginId.split(".").pop() ?? pluginId, fidelity: { kind: "plugin", pluginId }, lines: activeTab?.lines ?? [], note: null } }], `Attach plugin ${pluginId}`); if (state.daemonBridge) runPluginCard(state, cardId); };
  const pluginSubmenu: ContextMenuEntry[] = [...state.registeredPlugins.map((p) => pluginMenuItem(p, attachPluginTab)), item("+ Custom Plugin ID…", () => hud.openTransientInput(titleRect, "", (val) => { if (val.trim()) attachPluginTab(val.trim()); }))];
  const linkTargets = Object.values(state.doc.cards).filter((c) => c.id !== cardId && c.model !== null).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 10);
  const allTags = Array.from(new Set(Object.values(state.doc.cards).flatMap((c) => c.tags))).sort();
  const attachSubmenu: ContextMenuEntry[] = [
    item("Edit CSV Table…", () => hud.openCsvEditor(cardId), { icon: ICON_TABLE }),
    item("Compute Plugin Tab", undefined, { submenu: pluginSubmenu }),
    ...(linkTargets.length ? [item("Link Tab from Card", undefined, { submenu: linkTargets.map((target) => item(target.name, () => { state.commit([{ op: "upsertTab", cardId, activate: true, tab: { id: `link-${Date.now().toString(36)}`, name: shortModuleName(target.name) || target.name, fidelity: { kind: "linked", cardId: target.id }, lines: [], note: null } }], `Link tab from ${target.name}`); state.showToast(`Linked tab from ${target.name}`); })) })] : []),
    "sep",
    ...(multiCount === 2 ? [(() => { const [aId, bId] = Array.from(state.selectedCardIds); return item("Pin Provenance to Selected", () => { state.commit([{ op: "addLink", link: { id: "", muted: false, waypoints: [], from: { anchor: "card", cardId: aId }, to: { anchor: "card", cardId: bId }, kind: { type: "provenance", pinnedRevision: state.doc.revision, intent: "Cited from source" } } }], "Pin Provenance link"); state.showToast("Pinned provenance link between selected cards"); }); })()] : [item("Pin Provenance Link (Shift+Drag)", () => { state.activeTool = "link"; state.inkMode = false; hud.renderHud(); state.showToast("Hold Shift while dragging a wire to create a Provenance link", 3200); })]),
    ...(card.model ? [item("Iterative Loop Solver", () => state.commit([{ op: "setIterative", cardId, iterative: !card.model!.iterative }], `Toggle iterative solver on ${card.name}`), { checked: card.model.iterative })] : []),
    ...(activeTab ? [item("Rename Active Tab…", () => hud.openTransientInput(titleRect, activeTab.name, (val) => { if (val.trim()) state.commit([{ op: "upsertTab", cardId, activate: true, tab: { ...activeTab, name: val.trim() } }], `Rename tab ${activeTab.name}`); }))] : []),
    ...(card.model && activeTab && card.model.tabs.length > 1 ? [item(`Remove Tab (${activeTab.name})`, () => state.commit([{ op: "removeTab", cardId, tabId: activeTab.id }], `Remove tab ${activeTab.name}`), { danger: true })] : []),
    ...(card.markup.length > 0 ? [item("Clear Ink Markup", () => state.commit([{ op: "clearMarkup", cardId }], `Clear ink on ${card.name}`))] : []),
    "sep",
    item("Save Selection as Blueprint…", () => hud.openTransientInput(titleRect, multiCount > 1 ? "" : card.name, (val) => { if (val.trim()) state.saveSelectionAsBlueprint(val.trim()); })),
  ];
  entries.push(
    item("Rename Card…", () => hud.openTransientInput(titleRect, card.name, (val) => { if (val.trim()) state.commit([{ op: "updateCard", cardId, patch: { name: val.trim() } }], `Rename ${card.name}`); }), { icon: ICON_EDIT }),
    item("Subsystem Tag", undefined, { icon: ICON_TAG, submenu: [...allTags.map((tag) => { const has = card.tags.includes(tag); return item(tag, () => state.commit([{ op: "setTags", cardId, tags: has ? card.tags.filter((t) => t !== tag) : [...card.tags, tag] }], `Toggle tag ${tag}`), { dotColor: subsystemAccent([tag]), checked: has }); }), item("+ New Tag…", () => hud.openTransientInput(titleRect, "", (val) => { const tag = val.trim().toLowerCase().replace(/\s+/g, "-"); if (tag && !card.tags.includes(tag)) state.commit([{ op: "setTags", cardId, tags: [...card.tags, tag] }], `Add tag ${tag}`); }))] }),
    item("Attach & Data", undefined, { icon: ICON_ATTACH, submenu: attachSubmenu }),
    item("Explore", undefined, { icon: ICON_SPARK, submenu: [backSolveAllItem(state), item(state.plotEnabledCards.has(cardId) ? "Hide Sweep Plot" : "Show Sweep Plot", () => state.toggleCardPlot(cardId), { shortcut: "P" }), item("Frame Card", () => state.fitCameraToCards([cardId]), { shortcut: "F" }), item("Compare Cases", () => toggleWorkspacePreset("review"), { shortcut: "C" })] }),
  );
  showContextMenu(state, screenX, screenY, entries);
}
