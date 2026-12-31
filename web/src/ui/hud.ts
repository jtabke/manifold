import { EngineClient, type TransientOverride } from "../engine/client.ts";
import { seedActuatorDrive, seedFullOutpost, seedLunarBase } from "../engine/lunarStarter.ts";
import type { EvaluatedSnapshot, Rect } from "../engine/generated/index.ts";
import {
  $, activeTabOf, addCardLine, addCardTab, clearAutosave, copyToClipboard, downloadBlob,
  el, encodeShareDoc, ERR_LINK_STATUS, escapeHtml, LENSES, makeCard, makeCase, muteCards, parseAssignSym, selectedCardsOf, uniqueCaseId,
  type AppState, type ToolMode,
} from "../state.ts";
import { FONT_MONO_BOLD, getTheme, THEME_LIST, truncateToWidth } from "../viewport/theme.ts";
import { addCsvCard, addSankeyCard, matchActions } from "./actions.ts";
import { showContextMenu, type ContextMenuEntry } from "./contextMenu.ts";
import { openExploreDrawer } from "./paretoExplorer.ts";

export interface HudController {
  renderHud: () => void; renderOutliner: () => void; renderCompareTable: (overrides?: TransientOverride[]) => void;
  positionSelectionBar: () => void; duplicateSelectedCards: () => void;
  openTransientInput: (rect: Rect, initialValue: string, onCommit: (val: string) => void, opts?: { autocomplete?: boolean }) => void;
  openCsvEditor: (cardId: string) => void; openPalette: () => void; jumpToFirstError: () => void;
}

const ico = (sz: number, vb: number, body: string) => `<svg width="${sz}" height="${sz}" viewBox="0 0 ${vb} ${vb}" fill="none" aria-hidden="true">${body}</svg>`;
const ICON_PLAY = ico(12, 16, '<path d="M5 3.2L13 8L5 12.8V3.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>');
const ICON_PAUSE = ico(12, 16, '<path d="M5.5 3.5V12.5M10.5 3.5V12.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>');
const ICON_SEQ = ico(10, 12, '<path d="M3.5 2.5L9.5 6L3.5 9.5V2.5Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>');
const ICON_CHEVRON = ico(11, 12, '<path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>');
const ICON_RADAR = ico(12, 16, '<circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.5V4M8 12V14.5M1.5 8H4M12 8H14.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>');
const AC_FUNCS = ["solve(", "state(", "prev(", "lookup(", "interp(", "min(", "max(", "clamp(", "sqrt(", "exp(", "ln(", "sin(", "cos("];
type AcItem = { text: string; kind: "sym" | "fn" | "unit" };

const fmtDur = (s: number): string =>
  s >= 3600 ? `${+(s / 3600).toFixed(1)} h` : s >= 60 ? `${+(s / 60).toFixed(1)} m` : `${+s.toFixed(1)} s`;
const parseDurS = (raw: string): number => {
  const m = raw.trim().match(/^([\d.]+)\s*([dhms]?)$/i);
  if (!m) return 3600;
  const n = Number(m[1]), u = m[2].toLowerCase();
  const mul = u === "d" ? 86400 : u === "h" ? 3600 : u === "m" ? 60 : 1;
  return Number.isFinite(n) && n > 0 ? n * mul : 3600;
};
const tsvToCsv = (tsv: string): string => tsv.split(/\r?\n/).map((row) =>
  row.split("\t").map((cell) => (/[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(","),
).join("\n");

export function initHud(state: AppState): HudController {
  const casePillsEl = $("case-pills"), casePopover = $("case-popover"), tagPopover = $("tag-popover");
  const planePillsEl = $("plane-pills"), btnMargins = $<HTMLButtonElement>("btn-margins"), blinkEl = $("blink-indicator");
  const tooltipEl = $("ui-tooltip");
  const statusGates = $<HTMLButtonElement>("status-gates"), statusErrors = $<HTMLButtonElement>("status-errors"), statusBottleneck = $<HTMLButtonElement>("status-bottleneck"), btnZoom = $<HTMLButtonElement>("btn-zoom");
  const compareDrawer = $("compare-drawer"), inlineHost = $("inline-editor-host");
  const spawnPalette = $("spawn-palette"), spawnInput = $<HTMLInputElement>("spawn-input"), paletteResults = $("palette-results");
  const outlinerRail = $("outliner-rail"), outlinerSearch = $<HTMLInputElement>("outliner-search"), outlinerBody = $("outliner-body");
  const toolDock = $("tool-dock"), selectionBar = $("selection-bar"), sequenceBar = $("sequence-bar");
  const btnSeqPlay = $<HTMLButtonElement>("btn-seq-play"), seqStepsEl = $("seq-steps");
  const seqWaveform = $<HTMLCanvasElement>("seq-waveform");

  let seqCaseId: string | null = null, seqCacheRev = -1, seqStepIdx = 0, seqPlaying = false, seqTimer: number | null = null;
  let seqFullSnap: EvaluatedSnapshot | null = null, seqStepSnaps: EvaluatedSnapshot[] = [];
  let bottleneckCardId: string | null = null, compareShowAll = false;
  let activeErrors: Array<{ cardId: string | null; message: string }> = [];
  let paletteItems: Array<{ el: HTMLElement; run: () => void }> = [], paletteIdx = 0;

  const collectErrors = (snap: EvaluatedSnapshot) => {
    const out: Array<{ cardId: string | null; message: string }> = [];
    for (const ce of Object.values(snap.cards)) {
      for (const msg of Object.values(ce.errors)) out.push({ cardId: ce.cardId, message: `${state.doc.cards[ce.cardId]?.name ?? ce.cardId}: ${msg}` });
      if (ce.status.state === "error") out.push({ cardId: ce.cardId, message: `${state.doc.cards[ce.cardId]?.name ?? ce.cardId}: ${ce.status.message}` });
    }
    for (const le of snap.links) {
      if (!ERR_LINK_STATUS.has(le.status)) continue;
      const l = state.doc.links[le.linkId];
      out.push({ cardId: l?.to.cardId ?? l?.from.cardId ?? null, message: le.message || `Link ${le.status}` });
    }
    for (const [cid, msg] of Object.entries(snap.caseErrors)) out.push({ cardId: null, message: `Case ${cid}: ${msg}` });
    return out;
  };

  const syncGateStatus = (snap: typeof state.snap) => {
    const hasFail = snap.passingGates < snap.totalGates;
    statusGates.textContent = `${snap.passingGates}/${snap.totalGates} gates`;
    statusGates.classList.toggle("fail", hasFail);
    statusGates.classList.toggle("neutral", snap.totalGates === 0);
    btnMargins.classList.toggle("has-alert", hasFail);

    activeErrors = collectErrors(snap);
    statusErrors.classList.toggle("hidden", activeErrors.length === 0);
    if (activeErrors.length > 0) {
      statusErrors.textContent = `${activeErrors.length} error${activeErrors.length === 1 ? "" : "s"}`;
      statusErrors.title = `${activeErrors[0].message} — click to jump`;
    }

    let best: { cardId: string; cardName: string; gateRaw: string; marginPct: number; pass: boolean } | null = null;
    if (snap.totalGates > 0) {
      for (const ce of Object.values(snap.cards)) {
        const card = state.doc.cards[ce.cardId];
        if (!card) continue;
        for (const g of ce.gates) {
          if (g.marginPct == null || !Number.isFinite(g.marginPct)) continue;
          if (!best || (!g.pass && best.pass) || (g.pass === best.pass && g.marginPct < best.marginPct)) {
            best = { cardId: ce.cardId, cardName: card.name, gateRaw: g.raw, marginPct: g.marginPct, pass: g.pass };
          }
        }
      }
    }
    bottleneckCardId = best?.cardId ?? null;
    statusBottleneck.classList.toggle("hidden", !best);
    if (best) {
      const pctStr = `${best.marginPct >= 0 ? "+" : ""}${Math.round(best.marginPct) || 0}%`;
      statusBottleneck.innerHTML = `${ICON_RADAR}<span class="bottleneck-label">${escapeHtml(best.cardName)}</span> <span class="bottleneck-pct">${pctStr}</span>`;
      statusBottleneck.classList.toggle("is-fail", !best.pass);
      statusBottleneck.title = `Tightest gate: ${best.cardName} (${best.gateRaw}, ${pctStr}) — click to jump`;
    }
  };

  function stopSeqPlayback(): void {
    if (seqTimer !== null) { window.clearInterval(seqTimer); seqTimer = null; }
    seqPlaying = false; btnSeqPlay.innerHTML = ICON_PLAY; btnSeqPlay.classList.remove("active"); btnSeqPlay.title = "Play Sequence";
  }

  function drawSeqWaveform(): void {
    const kase = state.doc.cases.find((c) => c.id === seqCaseId);
    if (!kase || kase.kind.kind !== "sequence" || kase.kind.steps.length === 0) return;
    const steps = kase.kind.steps, dpr = window.devicePixelRatio || 1;
    const w = Math.max(240, Math.round(seqWaveform.clientWidth || 420)), h = Math.round(seqWaveform.clientHeight || 58);
    if (seqWaveform.width !== Math.round(w * dpr) || seqWaveform.height !== Math.round(h * dpr)) { seqWaveform.width = Math.round(w * dpr); seqWaveform.height = Math.round(h * dpr); }
    const ctx = seqWaveform.getContext("2d");
    if (!ctx) return;
    const p = getTheme(state.theme).palette;
    ctx.save(); ctx.scale(dpr, dpr); ctx.fillStyle = p.plotBg; ctx.fillRect(0, 0, w, h);

    const totalDur = steps.reduce((s, st) => s + Math.max(1e-6, st.durationS), 0);
    const bands: Array<{ x0: number; x1: number; cx: number }> = [];
    for (let i = 0, cur = 0; i < steps.length; i++) {
      const x0 = cur, x1 = i === steps.length - 1 ? w : cur + (Math.max(1e-6, steps[i].durationS) / totalDur) * w;
      bands.push({ x0, x1, cx: (x0 + x1) / 2 });
      if (i === seqStepIdx) { ctx.fillStyle = p.overrideBg; ctx.fillRect(x0, 0, x1 - x0, h); }
      if (i > 0) { ctx.strokeStyle = p.divider; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(Math.round(x0) + 0.5, 0); ctx.lineTo(Math.round(x0) + 0.5, h); ctx.stroke(); }
      cur = x1;
    }

    type Trace = { label: string; kind: "margin" | "series"; xs: number[]; ys: number[]; fails?: boolean };
    const traces: Trace[] = [], used = new Set<string>();
    if (seqStepSnaps.length === steps.length) {
      const cands: Array<{ id: string; label: string; xs: number[]; ys: number[]; min: number; spread: number }> = [];
      for (const card of Object.values(state.doc.cards)) {
        const xs: number[] = [], ys: number[] = [];
        for (let i = 0; i < steps.length; i++) {
          const ms = (seqStepSnaps[i].cards[card.id]?.gates ?? []).map((g) => g.marginPct).filter((m): m is number => m != null && Number.isFinite(m));
          if (ms.length) { xs.push(bands[i].cx / w); ys.push(Math.min(...ms)); }
        }
        if (ys.length >= 2) { const min = Math.min(...ys), spread = Math.max(...ys) - min; if (min < 0 || spread > 1e-3) cands.push({ id: card.id, label: card.name, xs, ys, min, spread }); }
      }
      cands.sort((a, b) => Number(b.min < 0) - Number(a.min < 0) || b.spread - a.spread || a.label.localeCompare(b.label));
      for (const c of cands.slice(0, 3)) { used.add(c.id); traces.push({ label: `${c.label} %`, kind: "margin", xs: c.xs, ys: c.ys, fails: c.min < 0 }); }
    }
    if (traces.length < 3 && seqFullSnap) {
      for (const card of Object.values(state.doc.cards)) {
        if (traces.length >= 3 || used.has(card.id)) continue;
        const ce = seqFullSnap.cards[card.id];
        if (!ce) continue;
        const axisEntry = Object.entries(ce.symbols).find(([, se]) => se.value.kind === "axisSeries" && se.value.values.length >= 2);
        if (axisEntry && axisEntry[1].value.kind === "axisSeries") {
          const [sym, { value: v }] = axisEntry, xMin = v.xValues.length === v.values.length ? v.xValues[0] : 0, xSpan = v.xValues.length === v.values.length ? v.xValues[v.xValues.length - 1] - xMin : 0;
          traces.push({ label: `${card.name}.${sym}`, kind: "series", xs: v.values.map((_, j) => xSpan > 0 ? (v.xValues[j] - xMin) / xSpan : j / (v.values.length - 1)), ys: v.values });
          used.add(card.id);
        } else if ((ce.telemetry.sparkline?.length ?? 0) >= 2) {
          const sp = ce.telemetry.sparkline!;
          traces.push({ label: card.name, kind: "series", xs: sp.map((_, j) => j / (sp.length - 1)), ys: sp });
          used.add(card.id);
        }
      }
    }

    const padT = 13, padB = 4, mTraces = traces.filter((t) => t.kind === "margin"), sTraces = traces.filter((t) => t.kind === "series");
    const split = mTraces.length > 0 && sTraces.length > 0, midY = Math.round(h * 0.54);
    const mTop = padT, mBot = split ? midY - 3 : h - padB, sTop = split ? midY + 11 : padT, sBot = h - padB;
    let mMin = 0, mMax = 100;
    if (mTraces.length) {
      const allM = mTraces.flatMap((t) => t.ys), lo = Math.min(0, ...allM), hi = Math.max(0, ...allM), sp = Math.max(10, hi - lo);
      mMin = lo - sp * 0.14; mMax = hi + sp * 0.14;
      const zeroY = mTop + (1 - (0 - mMin) / (mMax - mMin)) * Math.max(1, mBot - mTop);
      ctx.fillStyle = p.failRowWash; ctx.fillRect(0, zeroY, w, Math.max(0, mBot - zeroY));
      ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = p.failFg; ctx.globalAlpha = 0.65; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, zeroY); ctx.lineTo(w, zeroY); ctx.stroke(); ctx.restore();
      ctx.font = FONT_MONO_BOLD; ctx.fillStyle = p.failFg; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
      ctx.fillText("0%", w - 4, Math.max(mTop + 8, zeroY - 1)); ctx.textAlign = "left";
    }
    if (split) { ctx.strokeStyle = p.divider; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, midY + 0.5); ctx.lineTo(w, midY + 0.5); ctx.stroke(); }

    const palette = [p.accent, p.passFg, p.amberFg], activeCx = bands[seqStepIdx]?.cx ?? 0;
    const drawLane = (lane: Trace[], y0: number, y1: number, legY: number, isMargin: boolean) => {
      const laneH = Math.max(6, y1 - y0); let legX = 6;
      lane.forEach((tr, ti) => {
        const color = tr.fails ? p.failFg : palette[(ti + (isMargin ? 0 : 1)) % palette.length];
        let yLo = mMin, yHi = mMax;
        if (!isMargin) { const lo = Math.min(...tr.ys), hi = Math.max(...tr.ys), sp = Math.max(1e-6, hi - lo); yLo = lo - sp * 0.12; yHi = hi + sp * 0.12; }
        const pts = tr.xs.map((nx, j) => ({ x: Math.max(2, Math.min(w - 2, nx * w)), y: y0 + (1 - (tr.ys[j] - yLo) / (yHi - yLo)) * laneH }));
        ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.lineJoin = "round"; ctx.beginPath();
        pts.forEach((pt, j) => j === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)); ctx.stroke();
        if (isMargin) { ctx.fillStyle = color; for (const pt of pts) { ctx.beginPath(); ctx.arc(pt.x, pt.y, Math.abs(pt.x - activeCx) < 1.5 ? 2.8 : 1.8, 0, Math.PI * 2); ctx.fill(); } }
        ctx.font = FONT_MONO_BOLD; ctx.textBaseline = "middle";
        const lbl = truncateToWidth(ctx, tr.label, Math.max(36, (w - 32) / lane.length - 14));
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(legX + 3, legY, 2.3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = p.inkSecondary; ctx.fillText(lbl, legX + 8, legY + 0.5); legX += 14 + ctx.measureText(lbl).width;
      });
    };
    if (mTraces.length) drawLane(mTraces, mTop, mBot, 6.5, true);
    if (sTraces.length) drawLane(sTraces, sTop, sBot, split ? midY + 6 : 6.5, false);

    const playX = Math.round(activeCx) + 0.5;
    ctx.strokeStyle = p.accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(playX, 0); ctx.lineTo(playX, h); ctx.stroke();
    ctx.fillStyle = p.accent; ctx.beginPath(); ctx.moveTo(playX - 3.5, 0); ctx.lineTo(playX + 3.5, 0); ctx.lineTo(playX, 4.5); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function applySeqStep(idx: number): void {
    const kase = state.doc.cases.find((c) => c.id === seqCaseId);
    if (!kase || kase.kind.kind !== "sequence" || kase.kind.steps.length === 0) return;
    const steps = kase.kind.steps;
    seqStepIdx = ((idx % steps.length) + steps.length) % steps.length;
    state.activeSeqStepIndex = seqStepIdx; state.activeSeqStepCaseId = steps[seqStepIdx].caseId;
    const prevSnap = state.snap, nextSnap = seqStepSnaps.length === steps.length ? seqStepSnaps[seqStepIdx] : state.engine.evaluateSequenceStep(kase.id, seqStepIdx);
    const now = performance.now();
    state.baselineSnap = prevSnap; state.deltaFadeUntil = now + 700;
    for (const [cid, nextCe] of Object.entries(nextSnap.cards)) {
      const prevCe = prevSnap.cards[cid];
      if (!prevCe || !nextCe.gates.length) continue;
      const prevFail = prevCe.gates.some((g) => !g.pass), nextFail = nextCe.gates.some((g) => !g.pass);
      if (prevFail !== nextFail) state.gateFlipRipples.set(cid, { startMs: now, pass: !nextFail });
    }
    state.snap = nextSnap; syncGateStatus(nextSnap);
    seqStepsEl.querySelectorAll<HTMLButtonElement>("button[data-seq-idx]").forEach((b) => b.classList.toggle("active", Number(b.dataset.seqIdx) === seqStepIdx));
    drawSeqWaveform(); state.scheduleDraw();
  }

  function renderSequenceBar(activeCase: (typeof state.doc.cases)[number] | undefined): void {
    if (!activeCase || activeCase.kind.kind !== "sequence" || activeCase.kind.steps.length === 0) {
      stopSeqPlayback(); seqCaseId = null; seqCacheRev = -1; seqFullSnap = null; seqStepSnaps = [];
      state.activeSeqStepIndex = null; state.activeSeqStepCaseId = null; sequenceBar.classList.add("hidden"); return;
    }
    const switched = seqCaseId !== activeCase.id, revChanged = seqCacheRev !== state.doc.revision;
    if (switched) { stopSeqPlayback(); seqCaseId = activeCase.id; seqStepIdx = 0; }
    if (switched || revChanged) {
      seqCacheRev = state.doc.revision; seqFullSnap = state.snap;
      seqStepSnaps = activeCase.kind.steps.map((_, i) => {
        const snap = state.engine.evaluateSequenceStep(activeCase.id, i);
        for (const [cid, ce] of Object.entries(snap.cards)) {
          const seqSpark = seqFullSnap!.cards[cid]?.telemetry.sparkline;
          if (!ce.telemetry.sparkline?.length && seqSpark?.length) ce.telemetry.sparkline = seqSpark;
        }
        return snap;
      });
    }
    sequenceBar.classList.remove("hidden");
    btnSeqPlay.innerHTML = seqPlaying ? ICON_PAUSE : ICON_PLAY; btnSeqPlay.classList.toggle("active", seqPlaying);
    seqStepsEl.innerHTML = "";
    activeCase.kind.steps.forEach((step, i) => {
      const label = step.label || state.doc.cases.find((c) => c.id === step.caseId)?.name || step.caseId;
      const btn = el("button", `pill-btn seq-step-btn${i === seqStepIdx ? " active" : ""}`);
      btn.dataset.seqIdx = String(i);
      btn.innerHTML = `<span class="seq-idx">${i + 1}</span><span>${escapeHtml(label)}</span><span class="seq-dur">${fmtDur(step.durationS)}</span>`;
      btn.onclick = () => { stopSeqPlayback(); applySeqStep(i); };
      seqStepsEl.appendChild(btn);
    });
    if (switched) applySeqStep(0); else if (revChanged) applySeqStep(seqStepIdx); else drawSeqWaveform();
  }

  function openScreenInput(box: { left: number; top: number; width: number; height: number }, initialValue: string, onCommit: (val: string) => void, opts?: { autocomplete?: boolean }): void {
    Object.assign(inlineHost.style, { left: `${Math.max(8, Math.min(box.left, window.innerWidth - 200))}px`, top: `${Math.max(8, Math.min(box.top, window.innerHeight - 36))}px`, width: `${Math.max(180, box.width)}px`, height: `${Math.max(24, box.height)}px` });
    inlineHost.innerHTML = ""; inlineHost.classList.remove("hidden");
    const input = el("input"); input.value = initialValue; inlineHost.appendChild(input);
    let closed = false, cancelled = false, acItems: AcItem[] = [], acIdx = 0, hintEl: HTMLElement | null = null;
    const close = (commitIfChanged: boolean) => {
      if (closed) return;
      closed = true; const val = input.value;
      inlineHost.classList.add("hidden"); inlineHost.innerHTML = "";
      if (commitIfChanged && !cancelled && val !== initialValue) onCommit(val);
    };
    let hideAc = () => { acItems = []; acIdx = 0; }, applyAc = (_t: string) => {}, renderAc = () => {};
    const syncHint = () => { if (hintEl) hintEl.classList.toggle("hidden", input.value.trim().length > 0 || acItems.length > 0); };

    if (opts?.autocomplete) {
      const seen = new Set<string>(), acPool: AcItem[] = [];
      const push = (text: string, kind: AcItem["kind"]) => { if (text && !seen.has(text)) { seen.add(text); acPool.push({ text, kind }); } };
      for (const c of Object.values(state.doc.cards)) {
        for (const s of Object.keys(c.model?.symbols ?? {})) push(s, "sym");
        for (const s of Object.keys(state.snap.cards[c.id]?.symbols ?? {})) push(s, "sym");
        for (const t of c.model?.tabs ?? []) for (const l of t.lines) { const s = parseAssignSym(l); if (s) push(s, "sym"); }
      }
      for (const f of AC_FUNCS) push(f, "fn");
      for (const u of state.engine.commonUnits()) push(u, "unit");
      hintEl = el("div", "inline-hint", "e.g. P = 10 ± 0.5 kW · P <= 12 kW");
      const acEl = el("div", "ac-popup hidden");
      inlineHost.append(hintEl, acEl); syncHint();
      hideAc = () => { acItems = []; acIdx = 0; acEl.classList.add("hidden"); syncHint(); };
      const getToken = () => { const c = input.selectionStart ?? input.value.length, m = input.value.slice(0, c).match(/([A-Za-z_°µμΩ][A-Za-z0-9_°µμΩ^]*)$/); return m ? { token: m[1], start: c - m[1].length, end: c } : null; };
      applyAc = (text: string) => { const tok = getToken(); if (!tok) return; input.value = input.value.slice(0, tok.start) + text + input.value.slice(tok.end); input.setSelectionRange(tok.start + text.length, tok.start + text.length); hideAc(); input.focus(); };
      renderAc = () => {
        syncHint();
        if (!acItems.length) { acEl.classList.add("hidden"); return; }
        acEl.innerHTML = "";
        acItems.forEach((it, idx) => {
          const row = el("button", `ac-item${idx === acIdx ? " active" : ""}`); row.type = "button";
          row.innerHTML = `<span>${escapeHtml(it.text)}</span><span class="ac-kind">${it.kind}</span>`;
          row.onmousedown = (ev) => { ev.preventDefault(); applyAc(it.text); };
          acEl.appendChild(row);
        });
        acEl.classList.remove("hidden");
      };
      input.oninput = () => {
        const tok = getToken(); if (!tok) { hideAc(); return; }
        const low = tok.token.toLowerCase();
        acItems = acPool.filter((it) => it.text !== tok.token && it.text.toLowerCase().startsWith(low)).sort((a, b) => Number(b.text.startsWith(tok.token)) - Number(a.text.startsWith(tok.token))).slice(0, 6);
        acIdx = 0; renderAc();
      };
    }
    input.onkeydown = (e) => {
      if (acItems.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); acIdx = (acIdx + (e.key === "ArrowDown" ? 1 : -1) + acItems.length) % acItems.length; renderAc(); return; }
        if (e.key === "Tab") { e.preventDefault(); applyAc(acItems[acIdx].text); return; }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); hideAc(); return; }
      }
      if (e.key === "Escape") { cancelled = true; close(false); }
      if (e.key === "Enter") { const val = input.value; closed = true; inlineHost.classList.add("hidden"); inlineHost.innerHTML = ""; onCommit(val); }
    };
    input.onblur = () => close(true); input.focus(); input.select();
  }

  function openTransientInput(rect: Rect, initialValue: string, onCommit: (val: string) => void, opts?: { autocomplete?: boolean }): void {
    const pos = state.worldToScreen(rect.x, rect.y);
    openScreenInput({ left: pos.x, top: pos.y, width: rect.width * state.camera.zoom, height: rect.height * state.camera.zoom }, initialValue, onCommit, opts);
  }

  function openCsvEditor(cardId: string): void {
    const card = state.doc.cards[cardId]; if (!card) return;
    document.getElementById("csv-editor-popover")?.remove();
    const pop = el("div", "popover csv-popover"); pop.id = "csv-editor-popover";
    const pos = state.worldToScreen(card.bounds.x + card.bounds.width + 10, card.bounds.y);
    Object.assign(pop.style, { left: `${Math.max(12, Math.min(pos.x, window.innerWidth - 360))}px`, top: `${Math.max(54, Math.min(pos.y, window.innerHeight - 290))}px` });
    const head = el("div", "csv-head"), countEl = el("span", "csv-count"), ta = el("textarea", "csv-textarea");
    head.append(el("span", "csv-title", `CSV · ${card.name}`), countEl);
    ta.spellcheck = false; ta.value = card.data?.inlineCsv ?? "item,val\nA,1\n";
    const syncCount = () => { const n = Math.max(0, ta.value.trim().split(/\r?\n/).filter((l) => l.trim()).length - 1); countEl.textContent = `${n} row${n === 1 ? "" : "s"}`; };
    syncCount(); ta.oninput = syncCount;
    ta.onpaste = (ev) => {
      const txt = ev.clipboardData?.getData("text/plain") ?? ""; if (!txt.includes("\t")) return;
      ev.preventDefault();
      const csv = tsvToCsv(txt), s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, s) + csv + ta.value.slice(e); ta.setSelectionRange(s + csv.length, s + csv.length);
      syncCount(); state.showToast("Converted pasted Excel TSV → CSV", 1800);
    };
    const close = () => pop.remove();
    const save = () => {
      const raw = ta.value, lines = raw.trim().split(/\r?\n/).filter((l) => l.trim());
      if (!lines.length) state.commit([{ op: "setCardData", cardId, data: null }], `Clear CSV on ${card.name}`);
      else {
        const headers = lines[0].split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
        const asset = state.engine.putAsset(new TextEncoder().encode(raw), "text/csv", `${card.name}.csv`);
        state.commit([{ op: "setCardData", cardId, data: { asset, columns: headers.map((name) => ({ name, unit: null })), inlineCsv: raw.slice(0, 65000), keyColumn: headers[0] ?? null } }], `Edit CSV on ${card.name}`);
      }
      close();
    };
    ta.onkeydown = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } };
    const actions = el("div", "csv-actions"), btnCancel = el("button", "hud-btn", "Cancel"), btnSave = el("button", "hud-btn primary-btn", "Save");
    btnCancel.onclick = close; btnSave.onclick = save; actions.append(btnCancel, btnSave);
    pop.append(head, el("div", "csv-hint", `lookup("${card.name}", "row", "col") · paste TSV auto-converts`), ta, actions);
    document.body.appendChild(pop); ta.focus();
  }

  const spawnCardAtCenter = (name: string, lines: string[], editFirstLine = false) => {
    const center = state.screenToWorld(state.canvas.clientWidth / 2, state.canvas.clientHeight / 2);
    const beforeIds = new Set(Object.keys(state.doc.cards));
    state.commit([{ op: "addCard", card: makeCard("", name, { x: center.x - 130, y: center.y - 70, width: 260 }, lines) }], `Spawn ${name}`);
    const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
    if (newId) {
      state.selectCard(newId);
      if (editFirstLine) {
        const nc = state.doc.cards[newId];
        openTransientInput({ x: nc.bounds.x + 8, y: nc.bounds.y + 40, width: nc.bounds.width - 16, height: 22 }, "", (val) => {
          if (val.trim()) state.commit([{ op: "patchTabLines", cardId: newId, tabId: "default", lines: [val.trim()] }], `Edit equation on ${nc.name}`);
        }, { autocomplete: true });
      }
    }
  };

  function renderPaletteList(): void {
    const q = spawnInput.value.trim().toLowerCase();
    paletteResults.innerHTML = "";
    paletteItems = []; paletteIdx = 0;
    const addItem = (html: string, onRun: () => void) => {
      const idx = paletteItems.length, node = el("div", `palette-item${idx === 0 ? " active" : ""}`);
      const run = () => { spawnPalette.classList.add("hidden"); onRun(); };
      node.innerHTML = html;
      node.onmouseenter = () => { paletteIdx = idx; syncPaletteActive(); };
      node.onclick = run;
      paletteResults.appendChild(node);
      paletteItems.push({ el: node, run });
    };
    const syncPaletteActive = () => paletteItems.forEach((it, i) => it.el.classList.toggle("active", i === paletteIdx));

    if (!q) {
      addItem(`<span>Blank Equation Card</span><span class="status-muted">Card</span>`, () => spawnCardAtCenter("Component", ["x = 10"], true));
      for (const bp of state.listBlueprints().slice(0, 3)) {
        addItem(`<span>Blueprint: ${escapeHtml(bp.name)}</span><span class="status-muted">${bp.cards.length} cards</span>`, () => {
          const c = state.screenToWorld(state.canvas.clientWidth / 2, state.canvas.clientHeight / 2);
          state.stampBlueprintAt(bp, c.x - 160, c.y - 60);
        });
      }
      addItem(`<span>CSV Catalog Card</span><span class="status-muted">lookup()</span>`, () => addCsvCard(state, controller));
      addItem(`<span>2D Feasible Map</span><span class="status-muted">Explore</span>`, () => openExploreDrawer("map2d"));
      addItem(`<span>Flow Sankey</span><span class="status-muted">View</span>`, () => addSankeyCard(state, controller));
      return;
    }
    for (const c of Object.values(state.doc.cards).filter((c) => c.name.toLowerCase().includes(q) || c.tags.some((t) => t.toLowerCase().includes(q))).slice(0, 4)) {
      addItem(`<span>Jump: ${escapeHtml(c.name)}</span><span class="status-muted">${escapeHtml(c.tags[0] ?? "")}</span>`, () => state.selectCard(c.id, true));
    }
    for (const act of matchActions(q, state).slice(0, 4)) {
      addItem(`<span>${escapeHtml(act.label)}</span>${act.shortcut ? `<kbd>${escapeHtml(act.shortcut)}</kbd>` : ""}`, () => act.run(state, controller));
    }
  }

  function openPalette(): void {
    state.closeAllPopovers(); spawnPalette.classList.remove("hidden"); spawnInput.value = ""; renderPaletteList(); spawnInput.focus();
  }

  function renderOutliner(): void {
    const q = outlinerSearch.value.trim().toLowerCase();
    $("outliner-tab-tree").classList.toggle("active", state.outlinerTab === "tree");
    $("outliner-tab-cases").classList.toggle("active", state.outlinerTab === "cases");
    outlinerBody.innerHTML = "";
    const addRow = (name: string, dotCls: string, onClick: () => void) => {
      const row = el("div", "rail-row"); row.innerHTML = `<span>${escapeHtml(name)}</span><span class="case-dot ${dotCls}"></span>`;
      row.onclick = onClick; outlinerBody.appendChild(row);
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
          addRow(c.name, ce?.gates.some((g) => !g.pass) ? "fail" : ce?.gates.length ? "pass" : "neutral", () => state.selectCard(c.id, true));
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
    const list = $("theme-menu-list"); list.innerHTML = "";
    for (const t of THEME_LIST) {
      const btn = el("button", "menu-item");
      btn.innerHTML = `<span class="ctx-label"><span class="theme-swatch-row">${t.swatches.map((c) => `<span class="theme-swatch-dot" style="background:${c}"></span>`).join("")}</span>${escapeHtml(t.name)}</span>${state.theme === t.id ? '<span class="ctx-check">✓</span>' : ""}`;
      btn.onclick = () => { state.closeAllPopovers(); state.setTheme(t.id); renderThemeMenu(); };
      list.appendChild(btn);
    }
  }

  function openSequenceBuilder(): void {
    const overlays = state.doc.cases.filter((c) => c.kind.kind === "overlay");
    if (!overlays.length) { state.showToast("Create at least one Case before building a Sequence"); return; }
    casePopover.innerHTML = ""; casePopover.appendChild(el("div", "ctx-header", "NEW MISSION SEQUENCE"));
    const wrap = el("div", "seq-builder"), nameIn = el("input", "seq-builder-name"), rowsEl = el("div", "seq-builder");
    nameIn.value = `Sequence ${state.doc.cases.length + 1}`;
    const steps: Array<{ caseId: string; dur: string }> = [{ caseId: overlays[0].id, dur: "1h" }, { caseId: (overlays[1] ?? overlays[0]).id, dur: "1h" }];
    const renderRows = () => {
      rowsEl.innerHTML = "";
      steps.forEach((st, idx) => {
        const row = el("div", "seq-builder-row"), sel = el("select"), dur = el("input"), rm = el("button", "cal-rm", "×");
        for (const c of overlays) { const opt = el("option", undefined, c.name); opt.value = c.id; opt.selected = c.id === st.caseId; sel.appendChild(opt); }
        sel.onchange = () => { st.caseId = sel.value; };
        dur.value = st.dur; dur.title = "Duration (e.g. 60s, 15m, 2h, 1d)"; dur.oninput = () => { st.dur = dur.value; };
        rm.onclick = () => { if (steps.length > 1) { steps.splice(idx, 1); renderRows(); } };
        row.append(sel, dur, rm); rowsEl.appendChild(row);
      });
    };
    renderRows();
    const foot = el("div", "csv-actions"), btnAdd = el("button", "hud-btn", "+ Step"), btnCreate = el("button", "hud-btn primary-btn", "Create");
    btnAdd.onclick = () => { steps.push({ caseId: overlays[0].id, dur: "1h" }); renderRows(); };
    btnCreate.onclick = () => {
      const id = uniqueCaseId(state.doc, "seq"), name = nameIn.value.trim() || `Sequence ${id.slice(4)}`;
      const seqSteps = steps.map((s) => ({ caseId: s.caseId, durationS: parseDurS(s.dur), label: overlays.find((c) => c.id === s.caseId)?.name ?? null }));
      casePopover.classList.add("hidden");
      state.commit([{ op: "upsertCase", case: { ...makeCase(id, name), kind: { kind: "sequence", steps: seqSteps } } }, { op: "setActiveCases", caseIds: [id] }], `Create Sequence ${name}`);
      state.showToast(`Created Sequence: ${name}`);
    };
    foot.append(btnAdd, btnCreate); wrap.append(nameIn, rowsEl, foot);
    casePopover.appendChild(wrap); casePopover.classList.remove("hidden"); nameIn.focus(); nameIn.select();
  }

  function renderHud(): void {
    const docNameEl = $("doc-name");
    docNameEl.textContent = state.doc.id;
    docNameEl.classList.toggle("is-dirty", Boolean(state.isDirty));
    $("empty-state").classList.toggle("hidden", Object.keys(state.doc.cards).length > 0);
    renderThemeMenu();

    const activeCaseId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
    if (state.cachedCaseStatusRev !== state.doc.revision) {
      state.cachedCaseStatus.clear();
      if (!compareDrawer.classList.contains("hidden") && state.doc.cases.length > 0) {
        for (const col of state.engine.compareCases().columns) {
          state.cachedCaseStatus.set(col.caseId, { passing: col.passingGates, total: col.totalGates });
        }
      }
      state.cachedCaseStatusRev = state.doc.revision;
    }
    if (activeCaseId) state.cachedCaseStatus.set(activeCaseId, { passing: state.snap.passingGates, total: state.snap.totalGates });

    const makeCaseBtn = (c: (typeof state.doc.cases)[number]) => {
      const btn = el("button", `pill-btn${c.id === activeCaseId ? " active" : ""}`);
      const col = state.cachedCaseStatus.get(c.id);
      const dotCls = col && col.total > 0 ? (col.passing === col.total ? "pass" : "fail") : "neutral";
      btn.innerHTML = `<span class="case-dot ${dotCls}"></span>${c.kind.kind === "sequence" ? ICON_SEQ : ""}${escapeHtml(c.status === "proposed" ? `★ ${c.name}` : c.name)}`;
      btn.dataset.caseId = c.id;
      btn.title = "Hover to preview · Click to switch · Right-click for Case menu";
      const endPreview = (restore: boolean) => {
        state.hoverPreviewCase = null; state.blinkActive = false;
        if (restore && state.baselineSnap) state.snap = state.baselineSnap;
        state.baselineSnap = null; blinkEl.textContent = "BLINK COMPARE";
        if (restore) { blinkEl.classList.add("hidden"); state.scheduleDraw(); }
      };
      btn.onmouseenter = () => {
        if (c.id === activeCaseId || state.blinkActive) return;
        if (seqPlaying) stopSeqPlayback();
        state.hoverPreviewCase = c.id; state.baselineSnap = state.snap;
        state.snap = state.engine.evaluateActive([c.id]); state.blinkActive = true;
        blinkEl.textContent = `PREVIEW: ${c.name}`; blinkEl.classList.remove("hidden");
        state.scheduleDraw();
      };
      btn.onmouseleave = () => { if (state.hoverPreviewCase === c.id) endPreview(true); };
      btn.onclick = () => { endPreview(false); casePopover.classList.add("hidden"); state.commit([{ op: "setActiveCases", caseIds: [c.id] }]); };
      btn.oncontextmenu = (e) => {
        e.preventDefault(); endPreview(true);
        const entries: ContextMenuEntry[] = [
          { kind: "header", text: "CASE · ", sym: c.name },
          { kind: "item", label: "Rename…", onClick: () => openScreenInput(btn.getBoundingClientRect(), c.name, (val) => {
            if (val.trim()) state.commit([{ op: "upsertCase", case: { ...c, name: val.trim() } }], `Rename Case ${c.name}`);
          }) },
          { kind: "item", label: "Duplicate", onClick: () => {
            const id = uniqueCaseId(state.doc, "case"), copy = { ...JSON.parse(JSON.stringify(c)), id, name: `${c.name} copy`, status: "draft" as const };
            state.commit([{ op: "upsertCase", case: copy }, { op: "setActiveCases", caseIds: [id] }], `Duplicate ${c.name}`);
          } },
          ...(c.status !== "adopted" ? [{ kind: "item" as const, label: "Adopt as Baseline", onClick: () => { state.commit([{ op: "adoptCase", caseId: c.id }], `Adopt ${c.name}`); state.showToast(`Adopted Case: ${c.name}`); } }] : []),
          ...(state.doc.cases.length > 1 ? ["sep" as const, { kind: "item" as const, label: "Delete Case", danger: true, onClick: () => { state.commit([{ op: "deleteCase", caseId: c.id }], `Delete ${c.name}`); state.showToast(`Deleted Case: ${c.name}`); } }] : []),
        ];
        showContextMenu(state, e.clientX, e.clientY, entries);
      };
      return btn;
    };

    casePillsEl.innerHTML = ""; casePopover.innerHTML = "";
    const maxPills = 4, visibleCases = state.doc.cases.slice(0, maxPills);
    const activeCaseObj = state.doc.cases.find((c) => c.id === activeCaseId);
    if (activeCaseObj && !visibleCases.some((c) => c.id === activeCaseObj.id) && visibleCases.length === maxPills) visibleCases[maxPills - 1] = activeCaseObj;
    for (const c of visibleCases) casePillsEl.appendChild(makeCaseBtn(c));
    const btnCaseMore = $<HTMLButtonElement>("btn-case-more"), overflow = state.doc.cases.length > maxPills;
    btnCaseMore.classList.toggle("hidden", state.doc.cases.length === 0);
    if (overflow) btnCaseMore.textContent = `+${state.doc.cases.length - maxPills}`; else btnCaseMore.innerHTML = ICON_CHEVRON;
    btnCaseMore.style.width = overflow ? "auto" : ""; btnCaseMore.style.padding = overflow ? "0 7px" : "";
    for (const c of state.doc.cases) casePopover.appendChild(makeCaseBtn(c));
    casePopover.appendChild(el("div", "menu-sep"));
    const newSeqBtn = el("button", "menu-item");
    newSeqBtn.innerHTML = `<span class="ctx-label">${ICON_SEQ}<span>+ New Sequence…</span></span>`;
    newSeqBtn.onclick = openSequenceBuilder; casePopover.appendChild(newSeqBtn);

    const tags = new Set<string>(Object.values(state.doc.cards).flatMap((c) => c.tags));
    $("btn-filter").classList.toggle("hidden", tags.size === 0);
    const filterLabel = document.getElementById("btn-filter-label");
    if (filterLabel) filterLabel.textContent = state.activeTag ? `Filter: ${state.activeTag}` : "Filter";
    const tagPillsEl = $("tag-pills"); tagPillsEl.innerHTML = "";
    for (const t of ["All", ...Array.from(tags).sort()]) {
      const isAll = t === "All", btn = el("button", `pill-btn${(isAll ? state.activeTag === null : state.activeTag === t) ? " active" : ""}`, t);
      btn.onclick = () => { state.activeTag = isAll ? null : t; tagPopover.classList.add("hidden"); renderHud(); state.scheduleDraw(); };
      tagPillsEl.appendChild(btn);
    }

    const showPlanes = Object.values(state.doc.cards).some((c) => Boolean(c.visual) || c.markup.length > 0) || state.activeTool === "ink" || state.inkMode || state.globalPlanes.some((v) => !v);
    planePillsEl.classList.toggle("hidden", !showPlanes);
    planePillsEl.querySelectorAll<HTMLButtonElement>("button[data-plane]").forEach((b) => b.classList.toggle("active", state.globalPlanes[Number(b.dataset.plane)]));
    btnMargins.classList.toggle("active", LENSES[state.lensIdx] === "margin");
    toolDock.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === state.activeTool));
    blinkEl.classList.toggle("hidden", !state.blinkActive);
    $("btn-ink").classList.toggle("active", state.activeTool === "ink" || state.inkMode);
    $<HTMLButtonElement>("btn-undo").disabled = !state.engine.canUndo();
    $<HTMLButtonElement>("btn-redo").disabled = !state.engine.canRedo();
    btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`;

    const perfStr = `rev ${state.doc.revision} · ${state.engine.lastEvalMs.toFixed(1)} ms`;
    syncGateStatus(state.snap); statusGates.title = `Jump to failing requirement gate · ${perfStr}`;
    renderSequenceBar(activeCaseObj);
    if (!outlinerRail.classList.contains("hidden")) renderOutliner();
  }

  function renderCompareTable(overrides?: TransientOverride[]): void {
    const matrix = state.engine.compareCases(undefined, overrides);
    const activeCaseId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
    $("compare-mode-changed").classList.toggle("active", !compareShowAll); $("compare-mode-all").classList.toggle("active", compareShowAll);
    if (!overrides?.length) {
      for (const col of matrix.columns) state.cachedCaseStatus.set(col.caseId, { passing: col.passingGates, total: col.totalGates });
      state.cachedCaseStatusRev = state.doc.revision;
    }

    const colSnaps = matrix.columns.map((c) => overrides?.length ? state.engine.previewEvaluate(overrides, [c.caseId]) : state.engine.evaluateActive([c.caseId]));
    const cardIdByName = new Map(Object.values(state.doc.cards).map((c) => [c.name, c.id]));
    const gateKeys = new Map<string, { cardId: string; cardName: string; lineIndex: number; raw: string }>();
    for (const sn of colSnaps) for (const ce of Object.values(sn.cards)) {
      const card = state.doc.cards[ce.cardId]; if (!card) continue;
      for (const g of ce.gates) { const k = `${ce.cardId}:${g.lineIndex}`; if (!gateKeys.has(k)) gateKeys.set(k, { cardId: ce.cardId, cardName: card.name, lineIndex: g.lineIndex, raw: g.raw }); }
    }

    const colsHtml = matrix.columns.map((c, ci) =>
      `<th class="clickable${c.caseId === activeCaseId ? " active-col" : ""}" data-col="${ci + 1}" data-case-id="${escapeHtml(c.caseId)}" title="Click to switch active Case">${escapeHtml(c.name)} <span style="color:${c.passingGates === c.totalGates ? "var(--pass)" : "var(--fail)"}">(${c.passingGates}/${c.totalGates})</span></th>`,
    ).join("");
    const gateRowsHtml = Array.from(gateKeys.values()).map((gk) => {
      const cells = colSnaps.map((sn, ci) => {
        const g = sn.cards[gk.cardId]?.gates.find((x) => x.lineIndex === gk.lineIndex);
        if (!g) return `<td data-col="${ci + 1}">—</td>`;
        const pct = g.marginPct != null && Number.isFinite(g.marginPct) ? ` ${g.marginPct >= 0 ? "+" : ""}${Math.round(g.marginPct)}%` : "";
        return `<td data-col="${ci + 1}"><span class="${g.pass ? "gate-pass" : "gate-fail"}">${g.pass ? "PASS" : "FAIL"}${pct}</span></td>`;
      }).join("");
      return `<tr><td class="clickable" data-col="0" data-card-id="${escapeHtml(gk.cardId)}" title="Click to focus card">${escapeHtml(`${gk.cardName} · ${gk.raw}`)}</td>${cells}</tr>`;
    }).join("");
    const multiCol = matrix.columns.length > 1;
    const dataRowsHtml = matrix.rows
      .filter((r) => compareShowAll || !multiCol || r.kind === "rollup" || new Set(r.cells.map((c) => c.formatted)).size > 1)
      .map((r) => {
        const cid = r.kind === "output" ? cardIdByName.get(r.label.split(" · ")[0]) : undefined;
        const cells = r.cells.map((cell, ci) => `<td data-col="${ci + 1}">${escapeHtml(cell.formatted)}${cell.deltaPct != null && Math.abs(cell.deltaPct) > 0.05 ? `<span class="delta-neutral">${cell.deltaPct > 0 ? "+" : ""}${cell.deltaPct.toFixed(1)}%</span>` : ""}</td>`).join("");
        return `<tr${r.kind === "rollup" ? ' class="rollup-row"' : ""}><td data-col="0"${cid ? ` class="clickable" data-card-id="${escapeHtml(cid)}" title="Click to focus card"` : ""}>${escapeHtml(r.label)}</td>${cells}</tr>`;
      }).join("");

    const wrap = $("compare-table-wrap");
    wrap.innerHTML = `<table class="compare-table"><thead><tr><th data-col="0">Metric</th>${colsHtml}</tr></thead><tbody>${gateRowsHtml}${dataRowsHtml}</tbody></table>`;
    const table = wrap.querySelector<HTMLTableElement>(".compare-table");
    if (!table) return;
    const clearCrosshair = () => table.querySelectorAll(".crosshair-row, .crosshair-col, .crosshair-cell").forEach((n) => n.classList.remove("crosshair-row", "crosshair-col", "crosshair-cell"));
    table.onmouseover = (ev) => {
      const cell = (ev.target as HTMLElement | null)?.closest<HTMLTableCellElement>("td, th");
      if (!cell?.dataset.col) return;
      clearCrosshair(); cell.parentElement?.classList.add("crosshair-row");
      table.querySelectorAll(`[data-col="${cell.dataset.col}"]`).forEach((n) => n.classList.add("crosshair-col"));
      if (cell.tagName === "TD") cell.classList.add("crosshair-cell");
    };
    table.onmouseleave = clearCrosshair;
    table.onclick = (ev) => {
      const th = (ev.target as HTMLElement | null)?.closest<HTMLTableCellElement>("th[data-case-id]");
      if (th?.dataset.caseId) { state.commit([{ op: "setActiveCases", caseIds: [th.dataset.caseId] }]); return; }
      const td = (ev.target as HTMLElement | null)?.closest<HTMLTableCellElement>("td[data-card-id]");
      if (td?.dataset.cardId && state.doc.cards[td.dataset.cardId]) state.selectCard(td.dataset.cardId, true);
    };
  }

  function positionSelectionBar(): void {
    const ctxOpen = !document.getElementById("context-menu")?.classList.contains("hidden");
    const cards = selectedCardsOf(state);
    if (cards.length === 0 || state.isDragging || ctxOpen) { selectionBar.classList.add("hidden"); return; }
    const isMulti = cards.length > 1;
    $("sel-single-group").classList.toggle("hidden", isMulti);
    $("sel-multi-group").classList.toggle("hidden", !isMulti);
    if (isMulti) $("sel-multi-count").textContent = `${cards.length} selected`;
    else {
      const card = cards[0], hasModel = Boolean(card.model);
      $("sel-crop").classList.toggle("hidden", card.visual?.type !== "media");
      for (const id of ["sel-add-line", "sel-add-tab", "sel-plot"]) $(id).classList.toggle("hidden", !hasModel);
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const c of cards) { minX = Math.min(minX, c.bounds.x); maxX = Math.max(maxX, c.bounds.x + c.bounds.width); minY = Math.min(minY, c.bounds.y); }
    const topCenter = state.worldToScreen((minX + maxX) / 2, minY - 10);
    selectionBar.style.left = `${Math.max(140, Math.min(window.innerWidth - 140, topCenter.x))}px`;
    selectionBar.style.top = `${Math.max(54, topCenter.y)}px`;
    selectionBar.classList.remove("hidden");
  }

  function alignSelectedCards(mode: "left" | "top" | "distH" | "distV"): void {
    const cards = selectedCardsOf(state);
    if (cards.length < 2) return;
    const axis = mode === "left" || mode === "distH" ? "x" : "y";
    let moves: { cardId: string; x: number; y: number }[] = [];
    if (mode === "left" || mode === "top") {
      const target = Math.min(...cards.map((c) => c.bounds[axis]));
      moves = cards.map((c) => ({ cardId: c.id, x: axis === "x" ? target : c.bounds.x, y: axis === "y" ? target : c.bounds.y }));
    } else if (cards.length >= 3) {
      const sorted = [...cards].sort((a, b) => a.bounds[axis] - b.bounds[axis]);
      const step = (sorted[sorted.length - 1].bounds[axis] - sorted[0].bounds[axis]) / (sorted.length - 1);
      moves = sorted.map((c, idx) => ({ cardId: c.id, x: axis === "x" ? Math.round(sorted[0].bounds.x + idx * step) : c.bounds.x, y: axis === "y" ? Math.round(sorted[0].bounds.y + idx * step) : c.bounds.y }));
    }
    if (moves.length) state.commit([{ op: "moveCards", moves }], `Align (${mode})`);
  }

  function duplicateSelectedCards(): void {
    const beforeIds = new Set(Object.keys(state.doc.cards));
    const commands = selectedCardsOf(state).map((c) => ({
      op: "addCard" as const,
      card: { ...JSON.parse(JSON.stringify(c)), id: "", name: `${c.name} copy`, bounds: { ...c.bounds, x: c.bounds.x + 36, y: c.bounds.y + 36 } },
    }));
    if (commands.length === 0) return;
    state.commit(commands, "Duplicate card(s)");
    state.selectedCardIds = new Set(Object.keys(state.doc.cards).filter((id) => !beforeIds.has(id)));
    state.scheduleDraw();
  }

  // Palette input (Starter items + fuzzy Jump + Actions + Smart Spawn)
  const spawnFromQuery = (rawInput: string) => {
    const raw = rawInput.trim();
    spawnInput.blur(); spawnPalette.classList.add("hidden");
    if (/(?:<=|>=|:=|=|<|>)/.test(raw)) {
      const titled = raw.match(/^([A-Za-z][^:=<>]{0,28}):\s*(.+)$/);
      if (titled) { spawnCardAtCenter(titled[1].trim(), [titled[2].trim()]); return; }
      if (raw.startsWith("=")) { spawnCardAtCenter("Card", [`value = ${raw.slice(1).trim() || "10"}`]); return; }
      const name = parseAssignSym(raw) ?? raw.match(/^([A-Za-z_][A-Za-z_0-9]*)/)?.[1] ?? "Card";
      spawnCardAtCenter(name, [raw]);
      return;
    }
    const parts = raw ? raw.split(/\s+/) : ["Card"];
    spawnCardAtCenter(parts[0] || "Card", [`value = ${parts.slice(1).join(" ") || "10"}`]);
  };
  spawnInput.oninput = renderPaletteList;
  spawnInput.onkeydown = (e) => {
    if (e.key === "Escape") { spawnPalette.classList.add("hidden"); return; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && paletteItems.length > 0) {
      e.preventDefault();
      paletteIdx = (paletteIdx + (e.key === "ArrowDown" ? 1 : -1) + paletteItems.length) % paletteItems.length;
      paletteItems.forEach((it, i) => it.el.classList.toggle("active", i === paletteIdx));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (!e.shiftKey && paletteItems.length > 0) { spawnInput.blur(); paletteItems[paletteIdx].run(); }
      else spawnFromQuery(spawnInput.value);
    }
  };

  function clearWorkspaceCaches(): void {
    stopSeqPlayback(); seqCaseId = null; seqCacheRev = -1; seqFullSnap = null; seqStepSnaps = [];
    state.activeSeqStepIndex = null; state.activeSeqStepCaseId = null; state.xrayTarget = null; state.hoveredError = null;
    state.selectedCardIds.clear(); state.selectedLinkId = null; state.impact = null; state.activeTag = null;
    state.cachedCaseStatusRev = -1; state.viewMapCache.clear(); state.map2dCursors.clear();
    state.benchResiduals.clear(); state.plotEnabledCards.clear(); state.cardPlots.clear(); state.collapsedParents.clear();
    state.onResetWorkspace?.();
  }
  async function resetWorkspace(docId: string, seed?: (e: EngineClient) => void, toast?: string): Promise<void> {
    clearWorkspaceCaches(); clearAutosave(); state.closeAllPopovers();
    state.engine = await EngineClient.create(docId); seed?.(state.engine);
    state.refresh(); if (seed) state.fitCameraToCards(); if (toast) state.showToast(toast);
  }

  btnSeqPlay.onclick = () => {
    if (seqPlaying) { stopSeqPlayback(); return; }
    if (!seqCaseId) return;
    seqPlaying = true; btnSeqPlay.innerHTML = ICON_PAUSE; btnSeqPlay.classList.add("active"); btnSeqPlay.title = "Pause Sequence";
    applySeqStep(seqStepIdx + 1);
    seqTimer = window.setInterval(() => applySeqStep(seqStepIdx + 1), 1400);
  };

  let scrubbingWave = false;
  const scrubWaveformAt = (clientX: number) => {
    const kase = state.doc.cases.find((c) => c.id === seqCaseId);
    if (!kase || kase.kind.kind !== "sequence" || kase.kind.steps.length === 0) return;
    const rect = seqWaveform.getBoundingClientRect(), frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const steps = kase.kind.steps, total = steps.reduce((s, st) => s + Math.max(1e-6, st.durationS), 0);
    let acc = 0, idx = steps.length - 1;
    for (let i = 0; i < steps.length; i++) { acc += Math.max(1e-6, steps[i].durationS) / total; if (frac <= acc) { idx = i; break; } }
    stopSeqPlayback(); if (idx !== seqStepIdx) applySeqStep(idx);
  };
  seqWaveform.onpointerdown = (e) => { scrubbingWave = true; seqWaveform.setPointerCapture(e.pointerId); scrubWaveformAt(e.clientX); };
  seqWaveform.onpointermove = (e) => { if (scrubbingWave) scrubWaveformAt(e.clientX); };
  seqWaveform.onpointerup = (e) => { if (!scrubbingWave) return; scrubbingWave = false; if (seqWaveform.hasPointerCapture(e.pointerId)) seqWaveform.releasePointerCapture(e.pointerId); };
  seqWaveform.onpointercancel = () => { scrubbingWave = false; };

  // Button bindings
  for (const [btnId, popId] of [["btn-menu", "file-menu"], ["btn-menu-help", "help-popover"], ["btn-case-more", "case-popover"], ["btn-filter", "tag-popover"], ["btn-help", "help-popover"]] as const) {
    $(btnId).onclick = () => state.togglePopover($(popId));
  }
  $("btn-cmd").onclick = $("empty-new-card").onclick = openPalette;
  $("empty-load-demo").onclick = () => $("btn-demo").click();

  $("btn-new").onclick = () => resetWorkspace(`blank-${Date.now()}`, undefined, "Blank canvas ready — press Shift+A to add a Card");
  $("btn-demo").onclick = () => resetWorkspace("lunar-south-pole", seedLunarBase);
  $("btn-outpost").onclick = () => resetWorkspace("lunar-outpost-22", seedFullOutpost);
  $("btn-actuator").onclick = () => resetWorkspace("actuator-drive", seedActuatorDrive);
  $("btn-add-case").onclick = () => {
    const id = uniqueCaseId(state.doc, "case"), num = id.slice(5);
    state.commit([{ op: "upsertCase", case: makeCase(id, `Case ${num}`) }, { op: "setActiveCases", caseIds: [id] }], `Add Case ${num}`);
  };

  planePillsEl.querySelectorAll<HTMLButtonElement>("button[data-plane]").forEach((btn) => {
    btn.onclick = () => { state.globalPlanes[Number(btn.dataset.plane)] = !state.globalPlanes[Number(btn.dataset.plane)]; renderHud(); state.scheduleDraw(); };
  });
  btnMargins.onclick = () => { state.lensIdx = (state.lensIdx + 1) % LENSES.length; renderHud(); state.scheduleDraw(); };
  $("btn-share").onclick = async () => {
    try {
      const encoded = await encodeShareDoc(state.engine.saveCanonicalJson());
      const url = `${window.location.origin}${window.location.pathname}#doc=${encoded}`;
      const kb = (url.length / 1024).toFixed(1);
      if (url.length > 100_000) { state.showToast(`Workspace too large for URL (${kb} KB) — use Export .manifold`, 3600); return; }
      try { await navigator.clipboard.writeText(url); } catch { /* clipboard optional in headless */ }
      state.showToast(`Copied live share link (${kb} KB)`);
    } catch { state.showToast("Share link encoding unavailable in this browser", 3000); }
  };

  // Instant Figma/Linear delegated tooltips
  let tipTimer: number | null = null, tipTarget: HTMLElement | null = null, lastTipHideMs = 0;
  const hideTooltip = () => {
    if (tipTimer !== null) { window.clearTimeout(tipTimer); tipTimer = null; }
    if (!tooltipEl.classList.contains("hidden")) lastTipHideMs = performance.now();
    tooltipEl.classList.add("hidden"); tipTarget = null;
  };
  const showTooltip = (target: HTMLElement, tip: string) => {
    const m = tip.match(/^(.*?)\s*\(([^()]{1,18})\)$/);
    const isKey = m && !/\b[a-z]{4,}\b/.test(m[2]);
    tooltipEl.innerHTML = isKey ? `<span>${escapeHtml(m![1])}</span><kbd>${escapeHtml(m![2])}</kbd>` : escapeHtml(tip);
    tooltipEl.classList.remove("hidden");
    const r = target.getBoundingClientRect(), tw = tooltipEl.offsetWidth, th = tooltipEl.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
    const preferTop = r.top > window.innerHeight * 0.5 || r.bottom + th + 10 > window.innerHeight;
    const top = Math.max(8, Math.min(window.innerHeight - th - 8, preferTop ? r.top - th - 7 : r.bottom + 7));
    tooltipEl.style.left = `${Math.round(left)}px`; tooltipEl.style.top = `${Math.round(top)}px`;
  };
  document.addEventListener("pointerover", (e) => {
    const elTarget = (e.target as HTMLElement | null)?.closest<HTMLElement>("[title], [data-tip]");
    if (!elTarget) { hideTooltip(); return; }
    const raw = elTarget.getAttribute("title");
    if (raw) { elTarget.dataset.tip = raw; elTarget.removeAttribute("title"); }
    const tip = elTarget.dataset.tip;
    if (!tip) { hideTooltip(); return; }
    if (elTarget === tipTarget) return;
    if (tipTimer !== null) { window.clearTimeout(tipTimer); tipTimer = null; }
    tipTarget = elTarget;
    const delay = !tooltipEl.classList.contains("hidden") || performance.now() - lastTipHideMs < 250 ? 0 : 180;
    if (delay === 0) showTooltip(elTarget, tip);
    else tipTimer = window.setTimeout(() => { tipTimer = null; if (tipTarget === elTarget) showTooltip(elTarget, tip); }, delay);
  });
  document.addEventListener("pointerout", (e) => {
    if (!tipTarget) return;
    const rel = e.relatedTarget as Node | null;
    if (!rel || !tipTarget.contains(rel)) hideTooltip();
  });
  document.addEventListener("pointerdown", hideTooltip);
  window.addEventListener("keydown", hideTooltip);
  toolDock.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((btn) => {
    btn.onclick = () => {
      const tool = btn.dataset.tool as ToolMode;
      if (tool === "card") { openPalette(); return; }
      state.activeTool = tool; state.inkMode = tool === "ink";
      state.canvas.style.cursor = tool === "pan" ? "grab" : tool === "ink" || tool === "link" ? "crosshair" : "default";
      renderHud();
    };
  });

  $("btn-compare").onclick = () => { compareDrawer.classList.toggle("hidden"); if (!compareDrawer.classList.contains("hidden")) renderCompareTable(); };
  $("btn-close-compare").onclick = () => compareDrawer.classList.add("hidden");
  $("compare-mode-changed").onclick = () => { compareShowAll = false; renderCompareTable(); };
  $("compare-mode-all").onclick = () => { compareShowAll = true; renderCompareTable(); };
  $("btn-copy-md").onclick = () => void copyToClipboard(state, state.engine.exportMarkdown(state.snap.activeCases[0]), "Markdown");
  $("btn-copy-csv").onclick = () => void copyToClipboard(state, state.engine.exportCsv(state.snap.activeCases[0]), "CSV");
  $("doc-name").onclick = () => openScreenInput($("doc-name").getBoundingClientRect(), state.doc.id, (val) => {
    const id = val.trim();
    if (id && id !== state.doc.id) state.commit([{ op: "renameDocument", id }], `Rename workspace → ${id}`);
  });
  $("btn-undo").onclick = () => { if (state.undo()) state.refresh(); };
  $("btn-redo").onclick = () => { if (state.redo()) state.refresh(); };
  const exportFile = (content: BlobPart, mime: string, ext: string) => { state.closeAllPopovers(); downloadBlob(content, mime, `${state.doc.id}${ext}`); };
  $("btn-save").onclick = () => exportFile(state.engine.saveArchive().slice(), "application/zip", ".manifold");
  $("btn-save-json").onclick = () => exportFile(state.engine.saveCanonicalJson(), "application/json", ".manifold.json");
  $("btn-export-md").onclick = () => exportFile(state.engine.exportMarkdown(state.snap.activeCases[0]), "text/markdown", ".md");
  $("btn-export-csv").onclick = () => exportFile(state.engine.exportCsv(state.snap.activeCases[0]), "text/csv", ".csv");
  const inputOpen = $<HTMLInputElement>("input-open");
  inputOpen.onchange = async () => {
    state.closeAllPopovers();
    const file = inputOpen.files?.[0];
    if (!file) return;
    try {
      state.engine.loadArchive(new Uint8Array(await file.arrayBuffer()));
      clearWorkspaceCaches(); clearAutosave(); state.refresh(); state.fitCameraToCards(undefined, true);
      state.showToast(`Opened ${file.name}`);
    } catch (err) { state.showToast(`Failed to open ${file.name}: ${err instanceof Error ? err.message : String(err)}`, 4000); }
    finally { inputOpen.value = ""; }
  };
  btnZoom.onclick = () => { state.camera.zoom = 1; btnZoom.textContent = "100%"; state.scheduleDraw(); };
  $("btn-fit").onclick = () => state.fitCameraToCards(state.selectedCardIds.size > 0 ? Array.from(state.selectedCardIds) : undefined);
  $("btn-organize").onclick = $("sel-organize").onclick = () => state.organizeLayout();
  const btnMap = $<HTMLButtonElement>("btn-map");
  btnMap.onclick = () => { state.showMinimap = !state.showMinimap; btnMap.classList.toggle("active", state.showMinimap); state.scheduleDraw(); };
  statusBottleneck.onclick = () => { if (bottleneckCardId && state.doc.cards[bottleneckCardId]) state.selectCard(bottleneckCardId, true); };

  statusGates.onclick = () => {
    const failingCards = Object.values(state.snap.cards).filter((c) => c.gates.some((g) => !g.pass));
    if (failingCards.length === 0) { state.fitCameraToCards(); state.showToast("All gates passing"); return; }
    const gatesPopover = $("gates-popover"); gatesPopover.innerHTML = "";
    gatesPopover.appendChild(el("div", "ctx-header", `Failing Constraints (${failingCards.reduce((n, c) => n + c.gates.filter((g) => !g.pass).length, 0)})`));
    const grouped = new Map<string, typeof failingCards>();
    for (const ce of failingCards) {
      const sub = (state.doc.cards[ce.cardId]?.tags[0] ?? "system").toUpperCase();
      grouped.set(sub, [...(grouped.get(sub) ?? []), ce]);
    }
    for (const [sub, list] of grouped.entries()) {
      gatesPopover.appendChild(el("div", "theme-section-label", `${sub} · ${list.length}`));
      for (const ce of list) {
        const card = state.doc.cards[ce.cardId]; if (!card) continue;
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

  $("btn-outliner").onclick = () => { outlinerRail.classList.toggle("hidden"); if (!outlinerRail.classList.contains("hidden")) renderOutliner(); };
  $("btn-close-outliner").onclick = () => outlinerRail.classList.add("hidden");
  $("outliner-tab-tree").onclick = () => { state.outlinerTab = "tree"; renderOutliner(); };
  $("outliner-tab-cases").onclick = () => { state.outlinerTab = "cases"; renderOutliner(); };
  outlinerSearch.oninput = renderOutliner;

  $("sel-crop").onclick = () => {
    const card = selectedCardsOf(state)[0];
    if (!card || card.visual?.type !== "media") return;
    state.cropCardId = card.id; state.closeAllPopovers(); state.showToast("Drag a crop box on the image · Esc to cancel", 3200); state.scheduleDraw();
  };
  $("sel-add-line").onclick = () => {
    const card = selectedCardsOf(state)[0], tab = activeTabOf(card);
    if (!card || !tab) return;
    openTransientInput({ x: card.bounds.x + 8, y: card.bounds.y + (card.model!.tabs.length > 1 ? 64 : 40) + tab.lines.length * 25, width: card.bounds.width - 16, height: 22 }, "", (val) => addCardLine(state, card.id, tab.id, val), { autocomplete: true });
  };
  $("sel-add-tab").onclick = () => { const [id] = state.selectedCardIds; if (id) addCardTab(state, id); };
  $("sel-plot").onclick = () => { const [id] = state.selectedCardIds; if (id) state.toggleCardPlot(id); };
  $("sel-mute").onclick = $("sel-multi-mute").onclick = () => { if (state.selectedCardIds.size) muteCards(state, Array.from(state.selectedCardIds)); };
  $("sel-dup").onclick = duplicateSelectedCards;
  $("sel-del").onclick = $("sel-multi-del").onclick = () => {
    if (!state.selectedCardIds.size) return;
    const cardIds = Array.from(state.selectedCardIds); state.selectedCardIds.clear(); state.impact = null;
    state.commit([{ op: "deleteCards", cardIds }], "Delete cards");
  };
  for (const [id, m] of [["sel-align-left", "left"], ["sel-align-top", "top"], ["sel-dist-h", "distH"], ["sel-dist-v", "distV"]] as const) $(id).onclick = () => alignSelectedCards(m);

  const jumpToFirstError = () => {
    const first = activeErrors[0]; if (!first) return;
    if (first.cardId && state.doc.cards[first.cardId]) state.selectCard(first.cardId, true);
    state.showToast(first.message, 4000);
  };
  const controller: HudController = { renderHud, renderOutliner, renderCompareTable, positionSelectionBar, duplicateSelectedCards, openTransientInput, openCsvEditor, openPalette, jumpToFirstError };
  return controller;
}
