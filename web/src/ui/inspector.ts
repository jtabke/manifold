import type { MultiplicityScale, RollupKind, SymbolMeta } from "../engine/generated/index.ts";
import { activeTabOf, el, escapeHtml, makeCase, parseAssignSym, uniqueCaseId, upsertCaseDelta, type AppState } from "../state.ts";
import { openWorkspaceView } from "./workspace.ts";

const POP_ID = "inspector-popover";
const ROLLUPS: readonly (RollupKind | null)[] = [null, "sum", "max", "min"];
const ROLLUP_LBL: Record<string, string> = { "": "—", sum: "Σ", max: "max", min: "min" };
const SCALES: readonly MultiplicityScale[] = ["none", "installedCount", "activeCount"];
const SCALE_LBL: Record<MultiplicityScale, string> = { none: "1×", installedCount: "×inst", activeCount: "×act" };
const LOCK_SVG = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.2" y="7" width="9.6" height="6.8" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

export function closeInspector(): void { document.getElementById(POP_ID)?.remove(); }
function mountPopover(x: number, y: number, w = 316): HTMLElement {
  closeInspector();
  const pop = el("div", "popover inspector-popover"); pop.id = POP_ID;
  Object.assign(pop.style, { width: `${w}px`, left: `${Math.max(10, Math.min(x, window.innerWidth - w - 12))}px`, top: `${Math.max(50, Math.min(y, window.innerHeight - 300))}px` });
  pop.onpointerdown = (e) => e.stopPropagation(); document.body.appendChild(pop); return pop;
}

export function openCardInspector(state: AppState, cardId: string, anchor: { x: number; y: number }): void {
  const card = state.doc.cards[cardId]; if (!card) return;
  const pop = mountPopover(anchor.x, anchor.y, 326), redraw = () => openCardInspector(state, cardId, anchor);
  const ac = state.getOverlayCase(), effActive = ac?.activeCounts[cardId] ?? card.activeCount ?? card.count;
  const head = el("div", "insp-head"), closeBtn = el("button", "cal-rm", "×");
  closeBtn.onclick = closeInspector; head.append(el("div", "insp-title", card.name), closeBtn); pop.appendChild(head);

  const multRow = el("div", "insp-mult");
  const makeStepper = (label: string, val: number, onDelta: (next: number) => void, note?: string) => {
    const grp = el("div", "insp-step-grp"), ctrl = el("div", "insp-stepper");
    const dec = el("button", "insp-step-btn", "−"), inc = el("button", "insp-step-btn", "+");
    dec.onclick = () => { onDelta(Math.max(0, val - 1)); redraw(); }; inc.onclick = () => { onDelta(val + 1); redraw(); };
    ctrl.append(dec, el("span", "insp-step-val", `${val}×`), inc);
    grp.append(el("span", "insp-lbl", note ? `${label} (${note})` : label), ctrl); return grp;
  };
  multRow.append(
    makeStepper("Installed", card.count, (next) => state.commit([{ op: "setCount", cardId, count: next, activeCount: card.activeCount != null ? Math.min(next, card.activeCount) : next }], `Set ${card.name} count ${next}×`)),
    makeStepper("Active", effActive, (next) => {
      const clamped = Math.min(Math.max(0, next), card.count);
      if (!upsertCaseDelta(state, { activeCounts: { [cardId]: clamped } }, `Active ${card.name} ${clamped}/${card.count}×`)) state.commit([{ op: "setCount", cardId, count: card.count, activeCount: clamped }], `Set ${card.name} active ${clamped}/${card.count}×`);
    }, ac ? ac.name.slice(0, 12) : "N-1"),
  );
  pop.appendChild(multRow);

  if (card.model) {
    const tab = activeTabOf(card, state.snap.cards[cardId]);
    const syms = new Set<string>([...(tab?.lines.map(parseAssignSym).filter((s): s is string => Boolean(s)) ?? []), ...Object.keys(card.model.symbols), ...Object.keys(state.snap.cards[cardId]?.symbols ?? {})]);
    if (syms.size > 0) {
      const cols = el("div", "insp-sym-hdr"); cols.innerHTML = `<span>Symbol</span><span>Rollup</span><span>Scale</span><span>Opt</span><span>Lock</span>`; pop.appendChild(cols);
      const list = el("div", "insp-sym-list");
      for (const sym of syms) {
        const meta: SymbolMeta = card.model.symbols[sym] ?? { scaleBy: "none", lock: "tunable" };
        const patch = (p: Partial<SymbolMeta>, desc: string) => { state.commit([{ op: "setSymbolMeta", cardId, symbol: sym, meta: { ...meta, ...p } }], `${desc} ${sym}`); redraw(); };
        const row = el("div", "insp-sym-row"), val = state.snap.cards[cardId]?.symbols[sym]?.formatted ?? "", nameEl = el("div", "insp-sym-name");
        nameEl.innerHTML = `<code>${escapeHtml(sym)}</code>${val ? `<span class="insp-sym-val">${escapeHtml(val)}</span>` : ""}`;
        const curRoll = meta.rollup ?? null, rollBtn = el("button", `insp-chip${curRoll ? " active" : ""}`, ROLLUP_LBL[curRoll ?? ""]);
        rollBtn.title = "Cycle Compare Matrix rollup (None → Sum → Max → Min)"; rollBtn.onclick = () => patch({ rollup: ROLLUPS[(ROLLUPS.indexOf(curRoll) + 1) % ROLLUPS.length] }, "Set rollup");
        const curScale = meta.scaleBy ?? "none", scaleBtn = el("button", `insp-chip${curScale !== "none" ? " active" : ""}`, SCALE_LBL[curScale]);
        scaleBtn.title = "Cycle multiplicity scaling (1× → Installed → Active)"; scaleBtn.onclick = () => patch({ scaleBy: SCALES[(SCALES.indexOf(curScale) + 1) % SCALES.length] }, "Set scaleBy");
        const curOpt = meta.optimize ?? null, optBtn = el("button", `insp-chip${curOpt ? " active" : ""}`, curOpt === "minimize" ? "↓" : curOpt === "maximize" ? "↑" : "·");
        optBtn.title = "Cycle optimization direction (None → ↓ Min → ↑ Max)"; optBtn.onclick = () => patch({ optimize: curOpt === null ? "minimize" : curOpt === "minimize" ? "maximize" : null }, "Set optimize");
        const locked = meta.lock === "sacred", lockBtn = el("button", `insp-chip${locked ? " active warn" : ""}`);
        lockBtn.innerHTML = LOCK_SVG; lockBtn.title = locked ? `Unlock ${sym}` : `Lock ${sym} as Sacred`; lockBtn.onclick = () => patch({ lock: locked ? "tunable" : "sacred" }, locked ? "Unlock" : "Lock");
        row.append(nameEl, rollBtn, scaleBtn, optBtn, lockBtn); list.appendChild(row);
      }
      pop.appendChild(list);
    }
  }
}

export function openCaseInspector(state: AppState, caseId: string, anchor: { x: number; y: number }, onNewSequence: () => void): void {
  const k = state.doc.cases.find((c) => c.id === caseId); if (!k) return;
  const pop = mountPopover(anchor.x, anchor.y, 304), redraw = () => openCaseInspector(state, caseId, anchor, onNewSequence);
  const head = el("div", "insp-head"), closeBtn = el("button", "cal-rm", "×");
  closeBtn.onclick = closeInspector; head.append(el("div", "insp-title", `${k.name}${k.status === "adopted" ? " · Baseline" : ""}`), closeBtn); pop.appendChild(head);
  const list = el("div", "insp-delta-list");
  const addDelta = (label: string, val: string, onRemove: () => void) => {
    const row = el("div", "insp-delta-row"), rm = el("button", "cal-rm", "×");
    row.innerHTML = `<span class="insp-delta-lbl">${escapeHtml(label)}</span><code class="insp-delta-val">${escapeHtml(val)}</code>`;
    rm.title = "Revert this override"; rm.onclick = () => { onRemove(); redraw(); }; row.appendChild(rm); list.appendChild(row);
  };
  for (const [key, rhs] of Object.entries(k.overrides)) {
    const [cid, sym] = key.split(".");
    addDelta(`${state.doc.cards[cid]?.name ?? cid}.${sym}`, rhs, () => { const overrides = { ...k.overrides }; delete overrides[key]; state.commit([{ op: "upsertCase", case: { ...k, overrides } }], `Clear ${sym} override`); });
  }
  for (const [cid, cnt] of Object.entries(k.activeCounts)) {
    const card = state.doc.cards[cid];
    addDelta(`${card?.name ?? cid} active`, `${cnt}/${card?.count ?? cnt}×`, () => { const activeCounts = { ...k.activeCounts }; delete activeCounts[cid]; state.commit([{ op: "upsertCase", case: { ...k, activeCounts } }], "Clear activeCount override"); });
  }
  for (const [cid, tid] of Object.entries(k.tabSelections)) {
    const card = state.doc.cards[cid];
    addDelta(`${card?.name ?? cid} tab`, card?.model?.tabs.find((t) => t.id === tid)?.name ?? tid, () => { const tabSelections = { ...k.tabSelections }; delete tabSelections[cid]; state.commit([{ op: "upsertCase", case: { ...k, tabSelections } }], "Clear tab override"); });
  }
  for (const cid of k.mutedCards) addDelta(`${state.doc.cards[cid]?.name ?? cid}`, "MUTED", () => state.commit([{ op: "upsertCase", case: { ...k, mutedCards: k.mutedCards.filter((id) => id !== cid) } }], "Unmute in case"));
  if (!list.childElementCount) list.appendChild(el("div", "insp-empty", k.kind.kind === "sequence" ? `Mission Sequence (${k.kind.steps.length} phases)` : "No overrides yet — scrub or edit any card to record deltas in this Case."));
  pop.appendChild(list);

  const foot = el("div", "insp-actions");
  if (k.status !== "adopted" && k.kind.kind === "overlay") {
    const adopt = el("button", "hud-btn primary-btn", "Adopt to Baseline");
    adopt.onclick = () => { closeInspector(); state.commit([{ op: "adoptCase", caseId: k.id }], `Adopt ${k.name}`); state.showToast(`Adopted ${k.name} into baseline`); };
    foot.appendChild(adopt);
  }
  const dup = el("button", "hud-btn", "Duplicate"), seq = el("button", "hud-btn", "+ Sequence");
  dup.onclick = () => { const id = uniqueCaseId(state.doc, "case"); closeInspector(); state.commit([{ op: "upsertCase", case: { ...JSON.parse(JSON.stringify(k)), id, name: `${k.name} copy`, status: "draft" } }, { op: "setActiveCases", caseIds: [id] }], `Duplicate ${k.name}`); };
  seq.onclick = () => { closeInspector(); onNewSequence(); };
  foot.append(dup, seq);
  if (state.doc.cases.length > 1) { const del = el("button", "hud-btn danger-btn", "Delete"); del.onclick = () => { closeInspector(); state.commit([{ op: "deleteCase", caseId: k.id }], `Delete ${k.name}`); }; foot.appendChild(del); }
  pop.appendChild(foot);
}

export function openGateActionPopover(state: AppState, cardId: string, lineIndex: number, screenX: number, screenY: number, onGoalSeek: () => void): void {
  const card = state.doc.cards[cardId], gate = state.snap.cards[cardId]?.gates.find((g) => g.lineIndex === lineIndex);
  if (!card || !gate) return;
  const pop = mountPopover(screenX + 10, screenY - 12, 248), pct = gate.marginPct != null ? ` ${gate.marginPct >= 0 ? "+" : ""}${Math.round(gate.marginPct)}%` : "";
  const head = el("div", "insp-head");
  head.innerHTML = `<div class="insp-title"><code>${escapeHtml(gate.raw)}</code></div><span class="${gate.pass ? "gate-pass" : "gate-fail"}">${gate.pass ? "PASS" : "FAIL"}${pct}</span>`;
  pop.appendChild(head);
  const addAct = (label: string, hint: string, fn: () => void, primary = false) => {
    const b = el("button", `menu-item${primary ? " insp-primary-item" : ""}`);
    b.innerHTML = `<span>${escapeHtml(label)}</span><span class="menu-shortcut">${escapeHtml(hint)}</span>`;
    b.onclick = () => { closeInspector(); fn(); }; pop.appendChild(b);
  };
  addAct("Back-Solve Gate", "Multi-knob", () => { if (!state.previewBackSolve({ gateCardId: cardId, gateLineIndex: lineIndex })) state.showToast("No tunable upstream knobs found"); }, !gate.pass);
  addAct("Goal-Seek Local Knob", "This card", onGoalSeek);
  addAct("Explore 2D Feasible Map", "Envelope", () => openWorkspaceView("map2d"));
  addAct("3σ Variance & Stress", "Tornado", () => openWorkspaceView("stress"));
}
