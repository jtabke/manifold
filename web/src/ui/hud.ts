import { EngineClient } from "../engine/client.ts";
import { seedActuatorDrive, seedFullOutpost, seedLunarBase } from "../engine/lunarStarter.ts";
import type { Rect } from "../engine/generated/index.ts";
import {
  activeTabOf,
  addCardLine,
  addCardTab,
  el,
  escapeHtml,
  LENSES,
  makeCard,
  makeCase,
  parseAssignSym,
  uniqueCaseId,
  type AppState,
  type ToolMode,
} from "../state.ts";
import type { ShadingLens } from "../viewport/renderer.ts";
import { THEME_LIST } from "../viewport/theme.ts";
import { matchActions } from "./actions.ts";

export interface HudController {
  renderHud: () => void;
  renderOutliner: () => void;
  renderCompareTable: () => void;
  positionSelectionBar: () => void;
  duplicateSelectedCards: () => void;
  openTransientInput: (
    rect: Rect,
    initialValue: string,
    onCommit: (val: string) => void,
    opts?: { autocomplete?: boolean },
  ) => void;
  openCsvEditor: (cardId: string) => void;
  openPalette: () => void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const ICON_PLAY = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5 3.2L13 8L5 12.8V3.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const ICON_PAUSE = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 3.5V12.5M10.5 3.5V12.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
const ICON_SEQ = '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3.5 2.5L9.5 6L3.5 9.5V2.5Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const AC_FUNCS = ["lookup(", "interp(", "min(", "max(", "clamp(", "sqrt(", "exp(", "ln(", "sin(", "cos("];
const AC_UNITS = ["kW", "W", "kg", "m^2", "K", "degC", "V", "A", "Ohm", "Nm", "Hz", "Pa", "MPa", "Mbps", "L"];
type AcItem = { text: string; kind: "sym" | "fn" | "unit" };

const fmtDur = (s: number): string =>
  s >= 3600 ? `${+(s / 3600).toFixed(1)} h` : s >= 60 ? `${+(s / 60).toFixed(1)} m` : `${+s.toFixed(1)} s`;

export function initHud(state: AppState): HudController {
  const casePillsEl = $("case-pills");
  const btnCaseMore = $<HTMLButtonElement>("btn-case-more");
  const casePopover = $("case-popover");
  const tagPillsEl = $("tag-pills");
  const tagPopover = $("tag-popover");
  const btnFilter = $<HTMLButtonElement>("btn-filter");
  const planePillsEl = $("plane-pills");
  const lensGroupEl = $("lens-group");
  const blinkEl = $("blink-indicator");
  const btnUndo = $<HTMLButtonElement>("btn-undo");
  const btnRedo = $<HTMLButtonElement>("btn-redo");
  const inputOpen = $<HTMLInputElement>("input-open");
  const statusGates = $<HTMLButtonElement>("status-gates");
  const btnZoom = $<HTMLButtonElement>("btn-zoom");
  const compareDrawer = $("compare-drawer");
  const compareTableWrap = $("compare-table-wrap");
  const inlineHost = $("inline-editor-host");
  const spawnPalette = $("spawn-palette");
  const spawnInput = $<HTMLInputElement>("spawn-input");
  const paletteResults = $("palette-results");
  const outlinerRail = $("outliner-rail");
  const outlinerTabTree = $<HTMLButtonElement>("outliner-tab-tree");
  const outlinerTabCases = $<HTMLButtonElement>("outliner-tab-cases");
  const outlinerSearch = $<HTMLInputElement>("outliner-search");
  const outlinerBody = $("outliner-body");
  const toolDock = $("tool-dock");
  const gatesPopover = $("gates-popover");
  const themeMenuList = $("theme-menu-list");
  const selectionBar = $("selection-bar");
  const sequenceBar = $("sequence-bar");
  const btnSeqPlay = $<HTMLButtonElement>("btn-seq-play");
  const seqStepsEl = $("seq-steps");

  let seqCaseId: string | null = null;
  let seqStepIdx = 0;
  let seqPlaying = false;
  let seqTimer: number | null = null;
  let seqFullSnap: typeof state.snap | null = null;

  function stopSeqPlayback(): void {
    if (seqTimer !== null) { window.clearInterval(seqTimer); seqTimer = null; }
    seqPlaying = false;
    btnSeqPlay.innerHTML = ICON_PLAY;
    btnSeqPlay.classList.remove("active");
    btnSeqPlay.title = "Play Sequence";
  }

  function applySeqStep(idx: number): void {
    const kase = state.doc.cases.find((c) => c.id === seqCaseId);
    if (!kase || kase.kind.kind !== "sequence" || kase.kind.steps.length === 0) return;
    const steps = kase.kind.steps;
    seqStepIdx = ((idx % steps.length) + steps.length) % steps.length;
    const step = steps[seqStepIdx];
    const ref = state.doc.cases.find((c) => c.id === step.caseId);
    if (!ref) {
      state.showToast(`Sequence step "${step.label || step.caseId}" references missing Case "${step.caseId}"`, 3200);
      return;
    }
    const prevSnap = state.snap;
    const nextSnap = state.engine.previewCaseOverlay({
      overrides: ref.overrides,
      tabSelections: ref.tabSelections,
      mutedCards: ref.mutedCards,
      activeCounts: ref.activeCounts,
    });
    if (seqFullSnap) {
      for (const [cid, ce] of Object.entries(nextSnap.cards)) {
        const seqSpark = seqFullSnap.cards[cid]?.telemetry.sparkline;
        if (!ce.telemetry.sparkline?.length && seqSpark?.length) ce.telemetry.sparkline = seqSpark;
      }
    }
    const now = performance.now();
    state.baselineSnap = prevSnap;
    state.deltaFadeUntil = now + 700;
    for (const [cid, nextCe] of Object.entries(nextSnap.cards)) {
      const prevCe = prevSnap.cards[cid];
      if (!prevCe || nextCe.gates.length === 0) continue;
      const prevFail = prevCe.gates.some((g) => !g.pass);
      const nextFail = nextCe.gates.some((g) => !g.pass);
      if (prevFail !== nextFail) state.gateFlipRipples.set(cid, { startMs: now, pass: !nextFail });
    }
    state.snap = nextSnap;
    const hasFail = nextSnap.passingGates < nextSnap.totalGates;
    statusGates.textContent = `${nextSnap.passingGates}/${nextSnap.totalGates} gates`;
    statusGates.classList.toggle("fail", hasFail);
    statusGates.classList.toggle("neutral", nextSnap.totalGates === 0);
    lensGroupEl.querySelector<HTMLButtonElement>('button[data-lens="margin"]')?.classList.toggle("has-alert", hasFail);
    seqStepsEl.querySelectorAll<HTMLButtonElement>("button[data-seq-idx]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.seqIdx) === seqStepIdx);
    });
    state.scheduleDraw();
  }

  function renderSequenceBar(activeCase: (typeof state.doc.cases)[number] | undefined): void {
    if (!activeCase || activeCase.kind.kind !== "sequence" || activeCase.kind.steps.length === 0) {
      stopSeqPlayback();
      seqCaseId = null;
      seqFullSnap = null;
      sequenceBar.classList.add("hidden");
      return;
    }
    const switched = seqCaseId !== activeCase.id;
    if (switched) {
      stopSeqPlayback();
      seqCaseId = activeCase.id;
      seqStepIdx = 0;
      seqFullSnap = state.snap;
    }
    sequenceBar.classList.remove("hidden");
    btnSeqPlay.innerHTML = seqPlaying ? ICON_PAUSE : ICON_PLAY;
    btnSeqPlay.classList.toggle("active", seqPlaying);
    seqStepsEl.innerHTML = "";
    activeCase.kind.steps.forEach((step, i) => {
      const label = step.label || state.doc.cases.find((c) => c.id === step.caseId)?.name || step.caseId;
      const btn = el("button", `pill-btn seq-step-btn${i === seqStepIdx ? " active" : ""}`);
      btn.dataset.seqIdx = String(i);
      btn.innerHTML = `<span class="seq-idx">${i + 1}</span><span>${escapeHtml(label)}</span><span class="seq-dur">${fmtDur(step.durationS)}</span>`;
      btn.onclick = () => { stopSeqPlayback(); applySeqStep(i); };
      seqStepsEl.appendChild(btn);
    });
    if (switched) applySeqStep(0);
  }

  function openTransientInput(
    rect: Rect,
    initialValue: string,
    onCommit: (val: string) => void,
    opts?: { autocomplete?: boolean },
  ): void {
    const pos = state.worldToScreen(rect.x, rect.y);
    Object.assign(inlineHost.style, {
      left: `${pos.x}px`, top: `${pos.y}px`,
      width: `${Math.max(180, rect.width * state.camera.zoom)}px`,
      height: `${Math.max(24, rect.height * state.camera.zoom)}px`,
    });
    inlineHost.innerHTML = "";
    inlineHost.classList.remove("hidden");
    const input = el("input");
    input.value = initialValue;
    inlineHost.appendChild(input);

    let acEl: HTMLElement | null = null;
    let acItems: AcItem[] = [];
    let acIdx = 0;
    let acPool: AcItem[] = [];
    const hideAc = () => { acItems = []; acIdx = 0; acEl?.classList.add("hidden"); };

    if (opts?.autocomplete) {
      const seen = new Set<string>();
      const push = (text: string, kind: AcItem["kind"]) => { if (text && !seen.has(text)) { seen.add(text); acPool.push({ text, kind }); } };
      for (const c of Object.values(state.doc.cards)) {
        for (const s of Object.keys(c.model?.symbols ?? {})) push(s, "sym");
        for (const s of Object.keys(state.snap.cards[c.id]?.symbols ?? {})) push(s, "sym");
        for (const t of c.model?.tabs ?? []) for (const l of t.lines) { const s = parseAssignSym(l); if (s) push(s, "sym"); }
      }
      for (const f of AC_FUNCS) push(f, "fn");
      for (const u of AC_UNITS) push(u, "unit");

      acEl = el("div", "ac-popup hidden");
      inlineHost.appendChild(acEl);

      const getToken = () => {
        const caret = input.selectionStart ?? input.value.length;
        const m = input.value.slice(0, caret).match(/([A-Za-z_][A-Za-z0-9_^]*)$/);
        return m ? { token: m[1], start: caret - m[1].length, end: caret } : null;
      };
      const applyAc = (text: string) => {
        const tok = getToken();
        if (!tok) return;
        input.value = input.value.slice(0, tok.start) + text + input.value.slice(tok.end);
        const nextPos = tok.start + text.length;
        input.setSelectionRange(nextPos, nextPos);
        hideAc();
        input.focus();
      };
      const renderAc = () => {
        if (!acEl) return;
        if (acItems.length === 0) { acEl.classList.add("hidden"); return; }
        acEl.innerHTML = "";
        acItems.forEach((it, idx) => {
          const row = el("button", `ac-item${idx === acIdx ? " active" : ""}`);
          row.type = "button";
          row.innerHTML = `<span>${escapeHtml(it.text)}</span><span class="ac-kind">${it.kind}</span>`;
          row.onmousedown = (ev) => { ev.preventDefault(); applyAc(it.text); };
          acEl!.appendChild(row);
        });
        acEl.classList.remove("hidden");
      };
      const updateAc = () => {
        const tok = getToken();
        if (!tok || tok.token.length < 1) { hideAc(); return; }
        const low = tok.token.toLowerCase();
        const matches = acPool
          .filter((it) => it.text !== tok.token && it.text.toLowerCase().startsWith(low))
          .sort((a, b) => Number(b.text.startsWith(tok.token)) - Number(a.text.startsWith(tok.token)))
          .slice(0, 5);
        acItems = matches;
        acIdx = 0;
        renderAc();
      };
      input.oninput = updateAc;
      input.onkeydown = (e) => {
        if (acItems.length > 0) {
          if (e.key === "ArrowDown") { e.preventDefault(); acIdx = (acIdx + 1) % acItems.length; renderAc(); return; }
          if (e.key === "ArrowUp") { e.preventDefault(); acIdx = (acIdx - 1 + acItems.length) % acItems.length; renderAc(); return; }
          if (e.key === "Tab") { e.preventDefault(); applyAc(acItems[acIdx].text); return; }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); hideAc(); return; }
        }
        if (e.key === "Escape") close();
        if (e.key === "Enter") { const val = input.value; close(); onCommit(val); }
      };
    }

    input.focus(); input.select();

    let closed = false;
    const close = () => { if (closed) return; closed = true; inlineHost.classList.add("hidden"); inlineHost.innerHTML = ""; };
    if (!opts?.autocomplete) {
      input.onkeydown = (e) => {
        if (e.key === "Escape") close();
        if (e.key === "Enter") { const val = input.value; close(); onCommit(val); }
      };
    }
    input.onblur = close;
  }

  function openCsvEditor(cardId: string): void {
    const card = state.doc.cards[cardId];
    if (!card) return;
    document.getElementById("csv-editor-popover")?.remove();
    const pop = el("div", "popover csv-popover");
    pop.id = "csv-editor-popover";
    const pos = state.worldToScreen(card.bounds.x + card.bounds.width + 10, card.bounds.y);
    pop.style.left = `${Math.max(12, Math.min(pos.x, window.innerWidth - 360))}px`;
    pop.style.top = `${Math.max(54, Math.min(pos.y, window.innerHeight - 280))}px`;

    const head = el("div", "csv-head");
    const title = el("span", "csv-title", `CSV · ${card.name}`);
    const countEl = el("span", "csv-count");
    head.append(title, countEl);

    const ta = el("textarea", "csv-textarea");
    ta.spellcheck = false;
    ta.value = card.data?.inlineCsv ?? "part,value\nA,1\n";
    const syncCount = () => {
      const n = Math.max(0, ta.value.trim().split(/\r?\n/).filter((l) => l.trim().length > 0).length - 1);
      countEl.textContent = `${n} row${n === 1 ? "" : "s"}`;
    };
    syncCount();
    ta.oninput = syncCount;

    const close = () => pop.remove();
    const save = () => {
      const raw = ta.value;
      const lines = raw.trim().split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length === 0) {
        state.commit([{ op: "setCardData", cardId, data: null }], `Clear CSV on ${card.name}`);
      } else {
        const headers = lines[0].split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
        const asset = state.engine.putAsset(new TextEncoder().encode(raw), "text/csv", `${card.name}.csv`);
        state.commit([{
          op: "setCardData",
          cardId,
          data: { asset, columns: headers.map((name) => ({ name, unit: null })), inlineCsv: raw.slice(0, 65000), keyColumn: headers[0] ?? null },
        }], `Edit CSV on ${card.name}`);
      }
      close();
    };

    ta.onkeydown = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
    };

    const actions = el("div", "csv-actions");
    const btnCancel = el("button", "hud-btn", "Cancel");
    const btnSave = el("button", "hud-btn primary-btn", "Save");
    btnCancel.onclick = close;
    btnSave.onclick = save;
    actions.append(btnCancel, btnSave);

    pop.append(head, ta, actions);
    document.body.appendChild(pop);
    ta.focus();
  }

  function openPalette(): void {
    state.closeAllPopovers();
    spawnPalette.classList.remove("hidden");
    spawnInput.value = "";
    paletteResults.innerHTML = "";
    spawnInput.focus();
  }

  function renderOutliner(): void {
    const q = outlinerSearch.value.trim().toLowerCase();
    outlinerTabTree.classList.toggle("active", state.outlinerTab === "tree");
    outlinerTabCases.classList.toggle("active", state.outlinerTab === "cases");
    outlinerBody.innerHTML = "";
    const addRow = (name: string, dotCls: string, onClick: () => void) => {
      const row = el("div", "rail-row");
      row.innerHTML = `<span>${escapeHtml(name)}</span><span class="case-dot ${dotCls}"></span>`;
      row.onclick = onClick;
      outlinerBody.appendChild(row);
    };
    if (state.outlinerTab === "tree") {
      const groups = new Map<string, (typeof state.doc.cards)[string][]>();
      for (const c of Object.values(state.doc.cards)) {
        if (q && !c.name.toLowerCase().includes(q) && !c.tags.some((t) => t.toLowerCase().includes(q))) continue;
        const grp = c.tags[0] ?? "untagged";
        groups.set(grp, [...(groups.get(grp) ?? []), c]);
      }
      for (const [grp, cards] of Array.from(groups.entries()).sort()) {
        outlinerBody.appendChild(el("div", "rail-group-label", `${grp} (${cards.length})`));
        for (const c of cards) {
          const ce = state.snap.cards[c.id];
          const fail = ce?.gates.some((g) => !g.pass);
          addRow(c.name, fail ? "fail" : ce?.gates.length ? "pass" : "neutral", () => state.selectCard(c.id, true));
        }
      }
    } else {
      for (const c of state.doc.cases) {
        if (q && !c.name.toLowerCase().includes(q)) continue;
        const col = state.cachedCaseStatus.get(c.id);
        addRow(c.name, col && col.total > 0 ? (col.passing === col.total ? "pass" : "fail") : "neutral", () => state.commit([{ op: "setActiveCases", caseIds: [c.id] }]));
      }
    }
  }

  function renderThemeMenu(): void {
    themeMenuList.innerHTML = "";
    for (const t of THEME_LIST) {
      const btn = el("button", "menu-item");
      const swatches = t.swatches.map((c) => `<span class="theme-swatch-dot" style="background:${c}"></span>`).join("");
      btn.innerHTML = `<span class="ctx-label"><span class="theme-swatch-row">${swatches}</span>${escapeHtml(t.name)}</span>${state.theme === t.id ? '<span class="ctx-check">✓</span>' : ""}`;
      btn.onclick = () => { state.closeAllPopovers(); state.setTheme(t.id); renderThemeMenu(); };
      themeMenuList.appendChild(btn);
    }
  }

  function renderHud(): void {
    $("doc-name").textContent = state.doc.id;
    $("empty-state").classList.toggle("hidden", Object.keys(state.doc.cards).length > 0);
    renderThemeMenu();

    const activeCaseId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
    if (state.cachedCaseStatusRev !== state.doc.revision) {
      state.cachedCaseStatus.clear();
      if (activeCaseId) {
        state.cachedCaseStatus.set(activeCaseId, { passing: state.snap.passingGates, total: state.snap.totalGates });
      }
      if (!compareDrawer.classList.contains("hidden") && state.doc.cases.length > 0) {
        for (const col of state.engine.compareCases().columns) {
          state.cachedCaseStatus.set(col.caseId, { passing: col.passingGates, total: col.totalGates });
        }
      }
      state.cachedCaseStatusRev = state.doc.revision;
    } else if (activeCaseId) {
      state.cachedCaseStatus.set(activeCaseId, { passing: state.snap.passingGates, total: state.snap.totalGates });
    }
    const makeCaseBtn = (c: (typeof state.doc.cases)[number]) => {
      const btn = el("button", `pill-btn${c.id === activeCaseId ? " active" : ""}`);
      const col = state.cachedCaseStatus.get(c.id);
      const dotCls = col && col.total > 0 ? (col.passing === col.total ? "pass" : "fail") : "neutral";
      btn.innerHTML = `<span class="case-dot ${dotCls}"></span>${c.kind.kind === "sequence" ? ICON_SEQ : ""}${escapeHtml(c.status === "proposed" ? `★ ${c.name}` : c.name)}`;
      btn.dataset.caseId = c.id;
      btn.title = `Hover to preview · Click to switch · Right-click to ${c.status === "proposed" ? "Adopt/Delete" : "Delete"}`;
      const endPreview = (restore: boolean) => {
        state.hoverPreviewCase = null;
        state.blinkActive = false;
        if (restore && state.baselineSnap) state.snap = state.baselineSnap;
        state.baselineSnap = null;
        blinkEl.textContent = "BLINK COMPARE";
        if (restore) { blinkEl.classList.add("hidden"); state.scheduleDraw(); }
      };
      btn.onmouseenter = () => {
        if (c.id === activeCaseId || state.blinkActive) return;
        if (seqPlaying) stopSeqPlayback();
        state.hoverPreviewCase = c.id;
        state.baselineSnap = state.snap;
        state.snap = state.engine.evaluateActive([c.id]);
        state.blinkActive = true;
        blinkEl.textContent = `PREVIEW: ${c.name}`;
        blinkEl.classList.remove("hidden");
        state.scheduleDraw();
      };
      btn.onmouseleave = () => { if (state.hoverPreviewCase === c.id) endPreview(true); };
      btn.onclick = () => { endPreview(false); casePopover.classList.add("hidden"); state.commit([{ op: "setActiveCases", caseIds: [c.id] }]); };
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        if (c.status === "proposed") { state.commit([{ op: "adoptCase", caseId: c.id }], `Adopt ${c.name}`); state.showToast(`Adopted Case: ${c.name}`); }
        else if (state.doc.cases.length > 1) { state.commit([{ op: "deleteCase", caseId: c.id }], `Delete ${c.name}`); state.showToast(`Deleted Case: ${c.name}`); }
      };
      return btn;
    };

    casePillsEl.innerHTML = "";
    casePopover.innerHTML = "";
    const maxPills = 4;
    const visibleCases = state.doc.cases.slice(0, maxPills);
    const activeCaseObj = state.doc.cases.find((c) => c.id === activeCaseId);
    if (activeCaseObj && !visibleCases.some((c) => c.id === activeCaseObj.id) && visibleCases.length === maxPills) {
      visibleCases[maxPills - 1] = activeCaseObj;
    }
    for (const c of visibleCases) casePillsEl.appendChild(makeCaseBtn(c));
    btnCaseMore.classList.toggle("hidden", state.doc.cases.length <= maxPills);
    if (state.doc.cases.length > maxPills) {
      btnCaseMore.innerHTML = `+${state.doc.cases.length - maxPills}`;
      btnCaseMore.style.width = "auto";
      btnCaseMore.style.padding = "0 7px";
      for (const c of state.doc.cases) casePopover.appendChild(makeCaseBtn(c));
    }

    const tags = new Set<string>();
    for (const card of Object.values(state.doc.cards)) for (const t of card.tags) tags.add(t);
    btnFilter.classList.toggle("hidden", tags.size === 0);
    const filterLabel = document.getElementById("btn-filter-label");
    if (filterLabel) filterLabel.textContent = state.activeTag ? `Filter: ${state.activeTag}` : "Filter";
    tagPillsEl.innerHTML = "";
    for (const t of ["All", ...Array.from(tags).sort()]) {
      const isAll = t === "All";
      const btn = el("button", `pill-btn${(isAll ? state.activeTag === null : state.activeTag === t) ? " active" : ""}`, t);
      btn.onclick = () => { state.activeTag = isAll ? null : t; tagPopover.classList.add("hidden"); renderHud(); state.scheduleDraw(); };
      tagPillsEl.appendChild(btn);
    }

    const hasVisualOrMarkup = Object.values(state.doc.cards).some((c) => Boolean(c.visual) || c.markup.length > 0);
    const nonDefaultPlane = state.globalPlanes.some((v) => !v);
    planePillsEl.classList.toggle("hidden", !(hasVisualOrMarkup || state.activeTool === "ink" || state.inkMode || nonDefaultPlane));
    planePillsEl.querySelectorAll<HTMLButtonElement>("button[data-plane]").forEach((btn) => {
      btn.classList.toggle("active", state.globalPlanes[Number(btn.dataset.plane)]);
    });

    const curLens = LENSES[state.lensIdx];
    const hasFailingGate = state.snap.passingGates < state.snap.totalGates;
    lensGroupEl.querySelectorAll<HTMLButtonElement>("button[data-lens]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.lens === curLens);
      if (btn.dataset.lens === "margin") btn.classList.toggle("has-alert", hasFailingGate);
    });
    toolDock.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tool === state.activeTool);
    });

    blinkEl.classList.toggle("hidden", !state.blinkActive);
    $("btn-ink").classList.toggle("active", state.activeTool === "ink" || state.inkMode);
    btnUndo.disabled = !state.engine.canUndo();
    btnRedo.disabled = !state.engine.canRedo();
    btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`;

    const perfStr = `rev ${state.doc.revision} · ${state.engine.lastEvalMs.toFixed(1)} ms`;
    statusGates.textContent = `${state.snap.passingGates}/${state.snap.totalGates} gates`;
    statusGates.title = `Click to jump to failing gate · ${perfStr}`;
    statusGates.classList.toggle("fail", hasFailingGate);
    statusGates.classList.toggle("neutral", state.snap.totalGates === 0);
    $("status-perf").textContent = perfStr;

    renderSequenceBar(state.doc.cases.find((c) => c.id === activeCaseId));
    if (!outlinerRail.classList.contains("hidden")) renderOutliner();
  }

  function renderCompareTable(): void {
    const matrix = state.engine.compareCases();
    for (const col of matrix.columns) {
      state.cachedCaseStatus.set(col.caseId, { passing: col.passingGates, total: col.totalGates });
    }
    state.cachedCaseStatusRev = state.doc.revision;
    const colsHtml = matrix.columns
      .map((c, ci) => `<th data-col="${ci + 1}">${escapeHtml(c.name)} <span style="color:${c.passingGates === c.totalGates ? "var(--pass)" : "var(--fail)"}">(${c.passingGates}/${c.totalGates})</span></th>`)
      .join("");
    const rowsHtml = matrix.rows.map((r) => {
      const cells = r.cells.map((cell, ci) => {
        const delta = cell.deltaPct != null && Math.abs(cell.deltaPct) > 0.05
          ? `<span class="${cell.deltaPct > 0 ? "delta-pos" : "delta-neg"}">${cell.deltaPct > 0 ? "+" : ""}${cell.deltaPct.toFixed(1)}%</span>`
          : "";
        return `<td data-col="${ci + 1}">${escapeHtml(cell.formatted)}${delta}</td>`;
      }).join("");
      return `<tr${r.kind === "rollup" ? ' class="rollup-row"' : ""}><td data-col="0">${escapeHtml(r.label)}</td>${cells}</tr>`;
    }).join("");
    compareTableWrap.innerHTML = `<table class="compare-table"><thead><tr><th data-col="0">Metric</th>${colsHtml}</tr></thead><tbody>${rowsHtml}</tbody></table>`;

    const table = compareTableWrap.querySelector<HTMLTableElement>(".compare-table");
    if (!table) return;
    const clearCrosshair = () => table.querySelectorAll(".crosshair-row, .crosshair-col, .crosshair-cell").forEach((el) => el.classList.remove("crosshair-row", "crosshair-col", "crosshair-cell"));
    table.onmouseover = (ev) => {
      const cell = (ev.target as HTMLElement | null)?.closest<HTMLTableCellElement>("td, th");
      if (!cell?.dataset.col) return;
      clearCrosshair();
      cell.parentElement?.classList.add("crosshair-row");
      table.querySelectorAll(`[data-col="${cell.dataset.col}"]`).forEach((el) => el.classList.add("crosshair-col"));
      if (cell.tagName === "TD") cell.classList.add("crosshair-cell");
    };
    table.onmouseleave = clearCrosshair;
  }

  function positionSelectionBar(): void {
    const ctxOpen = !document.getElementById("context-menu")?.classList.contains("hidden");
    const cards = Array.from(state.selectedCardIds).map((id) => state.doc.cards[id]).filter(Boolean);
    if (cards.length === 0 || state.isDragging || ctxOpen) {
      selectionBar.classList.add("hidden");
      return;
    }
    const isMulti = cards.length > 1;
    $("sel-single-group").classList.toggle("hidden", isMulti);
    $("sel-multi-group").classList.toggle("hidden", !isMulti);
    if (isMulti) $("sel-multi-count").textContent = `${cards.length} selected`;

    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const c of cards) {
      minX = Math.min(minX, c.bounds.x);
      maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
      minY = Math.min(minY, c.bounds.y);
    }
    const topCenter = state.worldToScreen((minX + maxX) / 2, minY - 10);
    selectionBar.style.left = `${Math.max(140, Math.min(window.innerWidth - 140, topCenter.x))}px`;
    selectionBar.style.top = `${Math.max(54, topCenter.y)}px`;
    selectionBar.classList.remove("hidden");
  }

  function alignSelectedCards(mode: "left" | "top" | "distH" | "distV"): void {
    const cards = Array.from(state.selectedCardIds).map((id) => state.doc.cards[id]).filter(Boolean);
    if (cards.length < 2) return;
    const axis = mode === "left" || mode === "distH" ? "x" : "y";
    let moves: { cardId: string; x: number; y: number }[] = [];
    if (mode === "left" || mode === "top") {
      const target = Math.min(...cards.map((c) => c.bounds[axis]));
      moves = cards.map((c) => ({ cardId: c.id, x: axis === "x" ? target : c.bounds.x, y: axis === "y" ? target : c.bounds.y }));
    } else if (cards.length >= 3) {
      const sorted = [...cards].sort((a, b) => a.bounds[axis] - b.bounds[axis]);
      const step = (sorted[sorted.length - 1].bounds[axis] - sorted[0].bounds[axis]) / (sorted.length - 1);
      moves = sorted.map((c, idx) => ({
        cardId: c.id,
        x: axis === "x" ? Math.round(sorted[0].bounds.x + idx * step) : c.bounds.x,
        y: axis === "y" ? Math.round(sorted[0].bounds.y + idx * step) : c.bounds.y,
      }));
    }
    if (moves.length) state.commit([{ op: "moveCards", moves }], `Align (${mode})`);
  }

  function duplicateSelectedCards(): void {
    const beforeIds = new Set(Object.keys(state.doc.cards));
    const commands = Array.from(state.selectedCardIds).map((id) => state.doc.cards[id]).filter(Boolean).map((c) => ({
      op: "addCard" as const,
      card: { ...JSON.parse(JSON.stringify(c)), id: "", name: `${c.name} copy`, bounds: { ...c.bounds, x: c.bounds.x + 36, y: c.bounds.y + 36 } },
    }));
    if (commands.length === 0) return;
    state.commit(commands, "Duplicate card(s)");
    state.selectedCardIds = new Set(Object.keys(state.doc.cards).filter((id) => !beforeIds.has(id)));
    state.scheduleDraw();
  }

  // Palette input (fuzzy Jump to Card + Declarative Actions + Spawn)
  spawnInput.oninput = () => {
    const q = spawnInput.value.trim().toLowerCase();
    paletteResults.innerHTML = "";
    if (!q) return;
    const addItem = (html: string, onClick: () => void) => {
      const node = el("div", "palette-item");
      node.innerHTML = html;
      node.onclick = () => { spawnPalette.classList.add("hidden"); onClick(); };
      paletteResults.appendChild(node);
    };
    for (const c of Object.values(state.doc.cards).filter((c) => c.name.toLowerCase().includes(q) || c.tags.some((t) => t.toLowerCase().includes(q))).slice(0, 4)) {
      addItem(`<span>Jump: ${escapeHtml(c.name)}</span><span class="status-muted">${escapeHtml(c.tags[0] ?? "")}</span>`, () => state.selectCard(c.id, true));
    }
    for (const act of matchActions(q, state).slice(0, 4)) {
      addItem(`<span>${escapeHtml(act.label)}</span>${act.shortcut ? `<kbd>${escapeHtml(act.shortcut)}</kbd>` : ""}`, () => act.run(state, controller));
    }
  };
  spawnInput.onkeydown = (e) => {
    if (e.key === "Escape") { spawnPalette.classList.add("hidden"); return; }
    if (e.key === "Enter") {
      const parts = spawnInput.value.trim() ? spawnInput.value.trim().split(/\s+/) : ["Card"];
      const name = parts[0] || "Card";
      const valExpr = parts.slice(1).join(" ") || "10";
      const center = state.screenToWorld(state.canvas.clientWidth / 2, state.canvas.clientHeight / 2);
      const beforeIds = new Set(Object.keys(state.doc.cards));
      spawnInput.blur();
      spawnPalette.classList.add("hidden");
      state.commit([{ op: "addCard", card: makeCard("", name, { x: center.x - 130, y: center.y - 70, width: 260 }, [`value = ${valExpr}`]) }], `Spawn ${name}`);
      const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
      if (newId) state.selectCard(newId);
    }
  };

  async function resetWorkspace(docId: string, seed?: (e: EngineClient) => void, toast?: string): Promise<void> {
    stopSeqPlayback(); seqCaseId = null; seqFullSnap = null;
    state.closeAllPopovers();
    state.engine = await EngineClient.create(docId);
    seed?.(state.engine);
    state.selectedCardIds.clear(); state.selectedLinkId = null; state.impact = null; state.activeTag = null; state.cachedCaseStatusRev = -1;
    state.refresh();
    if (seed) state.fitCameraToCards();
    if (toast) state.showToast(toast);
  }

  btnSeqPlay.onclick = () => {
    if (seqPlaying) { stopSeqPlayback(); return; }
    if (!seqCaseId) return;
    seqPlaying = true; btnSeqPlay.innerHTML = ICON_PAUSE; btnSeqPlay.classList.add("active"); btnSeqPlay.title = "Pause Sequence";
    applySeqStep(seqStepIdx + 1);
    seqTimer = window.setInterval(() => applySeqStep(seqStepIdx + 1), 1400);
  };

  // Button bindings
  $("btn-menu").onclick = () => state.togglePopover($("file-menu"));
  $("btn-menu-help").onclick = () => state.togglePopover($("help-popover"));
  btnCaseMore.onclick = () => state.togglePopover(casePopover);
  btnFilter.onclick = () => state.togglePopover(tagPopover);
  $("btn-help").onclick = () => state.togglePopover($("help-popover"));
  $("btn-cmd").onclick = openPalette;
  $("empty-new-card").onclick = openPalette;
  $("empty-load-demo").onclick = () => $("btn-demo").click();

  $("btn-new").onclick = () => resetWorkspace(`blank-${Date.now()}`, undefined, "Blank canvas ready — press Shift+A to add a Card");
  $("btn-demo").onclick = () => resetWorkspace("lunar-south-pole", seedLunarBase);
  $("btn-outpost").onclick = () => resetWorkspace("lunar-outpost-22", seedFullOutpost);
  $("btn-actuator").onclick = () => resetWorkspace("actuator-drive", seedActuatorDrive);
  $("btn-add-case").onclick = () => {
    const id = uniqueCaseId(state.doc, "case");
    const num = id.slice(5);
    state.commit([{ op: "upsertCase", case: makeCase(id, `Case ${num}`) }, { op: "setActiveCases", caseIds: [id] }], `Add Case ${num}`);
  };

  planePillsEl.querySelectorAll<HTMLButtonElement>("button[data-plane]").forEach((btn) => {
    btn.onclick = () => { state.globalPlanes[Number(btn.dataset.plane)] = !state.globalPlanes[Number(btn.dataset.plane)]; renderHud(); state.scheduleDraw(); };
  });
  lensGroupEl.querySelectorAll<HTMLButtonElement>("button[data-lens]").forEach((btn) => {
    btn.onclick = () => {
      const idx = LENSES.indexOf(btn.dataset.lens as ShadingLens);
      if (idx >= 0) { state.lensIdx = idx; renderHud(); state.scheduleDraw(); }
    };
  });
  toolDock.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((btn) => {
    btn.onclick = () => {
      const tool = btn.dataset.tool as ToolMode;
      if (tool === "card") { openPalette(); return; }
      state.activeTool = tool;
      state.inkMode = tool === "ink";
      state.canvas.style.cursor = tool === "pan" ? "grab" : tool === "ink" || tool === "link" ? "crosshair" : "default";
      renderHud();
    };
  });

  $("btn-compare").onclick = () => {
    compareDrawer.classList.toggle("hidden");
    if (!compareDrawer.classList.contains("hidden")) renderCompareTable();
  };
  $("btn-close-compare").onclick = () => compareDrawer.classList.add("hidden");
  btnUndo.onclick = () => { if (state.undo()) state.refresh(); };
  btnRedo.onclick = () => { if (state.redo()) state.refresh(); };
  $("btn-save").onclick = () => {
    state.closeAllPopovers();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([state.engine.saveArchive().slice()], { type: "application/zip" }));
    a.download = `${state.doc.id}.manifold`;
    a.click();
  };
  inputOpen.onchange = async () => {
    state.closeAllPopovers();
    const file = inputOpen.files?.[0];
    if (!file) return;
    state.engine.loadArchive(new Uint8Array(await file.arrayBuffer()));
    state.selectedCardIds.clear();
    state.cachedCaseStatusRev = -1;
    state.refresh();
  };
  btnZoom.onclick = () => { state.camera.zoom = 1; btnZoom.textContent = "100%"; state.scheduleDraw(); };
  $("btn-fit").onclick = () => state.fitCameraToCards(state.selectedCardIds.size > 0 ? Array.from(state.selectedCardIds) : undefined);
  $("btn-organize").onclick = () => state.organizeLayout();
  const btnMap = $<HTMLButtonElement>("btn-map");
  btnMap.onclick = () => { state.showMinimap = !state.showMinimap; btnMap.classList.toggle("active", state.showMinimap); state.scheduleDraw(); };
  $("sel-organize").onclick = () => state.organizeLayout();

  statusGates.onclick = () => {
    const failingCards = Object.values(state.snap.cards).filter((c) => c.gates.some((g) => !g.pass));
    if (failingCards.length === 0) { state.fitCameraToCards(); state.showToast("All gates passing"); return; }
    gatesPopover.innerHTML = "";
    gatesPopover.appendChild(el("div", "ctx-header", `Failing Constraints (${failingCards.reduce((n, c) => n + c.gates.filter((g) => !g.pass).length, 0)})`));

    const grouped = new Map<string, typeof failingCards>();
    for (const ce of failingCards) {
      const sub = (state.doc.cards[ce.cardId]?.tags[0] ?? "system").toUpperCase();
      grouped.set(sub, [...(grouped.get(sub) ?? []), ce]);
    }
    for (const [sub, list] of grouped.entries()) {
      gatesPopover.appendChild(el("div", "theme-section-label", `${sub} · ${list.length}`));
      for (const ce of list) {
        const card = state.doc.cards[ce.cardId];
        if (!card) continue;
        for (const g of ce.gates.filter((g) => !g.pass)) {
          const btn = el("button", "menu-item");
          btn.innerHTML = `<span class="ctx-label">${escapeHtml(card.name)}</span><span class="menu-shortcut" style="color:var(--fail);font-weight:600">${escapeHtml(g.marginPct != null ? `${g.marginPct.toFixed(0)}%` : "FAIL")}</span>`;
          btn.onclick = () => { state.closeAllPopovers(); state.selectCard(card.id, true); renderHud(); };
          gatesPopover.appendChild(btn);
        }
      }
    }
    state.togglePopover(gatesPopover);
  };

  $("btn-outliner").onclick = () => {
    outlinerRail.classList.toggle("hidden");
    if (!outlinerRail.classList.contains("hidden")) renderOutliner();
  };
  $("btn-close-outliner").onclick = () => outlinerRail.classList.add("hidden");
  outlinerTabTree.onclick = () => { state.outlinerTab = "tree"; renderOutliner(); };
  outlinerTabCases.onclick = () => { state.outlinerTab = "cases"; renderOutliner(); };
  outlinerSearch.oninput = renderOutliner;

  $("sel-add-line").onclick = () => {
    const id = Array.from(state.selectedCardIds)[0];
    const card = id ? state.doc.cards[id] : undefined;
    const tab = activeTabOf(card);
    if (!card || !tab) return;
    const lineY = card.bounds.y + (card.model!.tabs.length > 1 ? 64 : 40) + tab.lines.length * 25;
    openTransientInput({ x: card.bounds.x + 8, y: lineY, width: card.bounds.width - 16, height: 22 }, "", (val) => addCardLine(state, card.id, tab.id, val), { autocomplete: true });
  };
  $("sel-add-tab").onclick = () => { const id = Array.from(state.selectedCardIds)[0]; if (id) addCardTab(state, id); };
  $("sel-plot").onclick = () => {
    const id = Array.from(state.selectedCardIds)[0];
    if (id) state.toggleCardPlot(id);
  };
  const selMute = $<HTMLButtonElement>("sel-mute");
  selMute.onclick = () => {
    const cmds = Array.from(state.selectedCardIds).map((cardId) => ({ op: "setMuted" as const, cardId, muted: !state.doc.cards[cardId]?.muted }));
    if (cmds.length) state.commit(cmds);
  };
  $("sel-dup").onclick = duplicateSelectedCards;
  const selDel = $<HTMLButtonElement>("sel-del");
  selDel.onclick = () => {
    if (state.selectedCardIds.size === 0) return;
    const cardIds = Array.from(state.selectedCardIds);
    state.selectedCardIds.clear();
    state.impact = null;
    state.commit([{ op: "deleteCards", cardIds }], "Delete cards");
  };
  $("sel-align-left").onclick = () => alignSelectedCards("left");
  $("sel-align-top").onclick = () => alignSelectedCards("top");
  $("sel-dist-h").onclick = () => alignSelectedCards("distH");
  $("sel-dist-v").onclick = () => alignSelectedCards("distV");
  $("sel-multi-mute").onclick = () => selMute.click();
  $("sel-multi-del").onclick = () => selDel.click();

  const controller: HudController = {
    renderHud,
    renderOutliner,
    renderCompareTable,
    positionSelectionBar,
    duplicateSelectedCards,
    openTransientInput,
    openCsvEditor,
    openPalette,
  };
  return controller;
}
