import type { GateMeta, GateTier, MultiplicityScale, RollupKind, SketchMark, SketchModifier, SymbolMeta } from "../engine/generated/index.ts";
import { activeTabOf, el, escapeHtml, makeCase, parseAssignSym, uniqueCaseId, upsertCaseDelta, type AppState } from "../state.ts";
import { openWorkspaceView } from "./workspace.ts";

const POP_ID = "inspector-popover";
const ROLLUPS: readonly (RollupKind | null)[] = [null, "sum", "max", "min"];
const ROLLUP_LBL: Record<string, string> = { "": "—", sum: "Σ", max: "max", min: "min" };
const SCALES: readonly MultiplicityScale[] = ["none", "installedCount", "activeCount"];
const SCALE_LBL: Record<MultiplicityScale, string> = { none: "1×", installedCount: "×inst", activeCount: "×act" };
const TIERS: readonly GateTier[] = ["hard", "target", "hypothesis"];
const TIER_LBL: Record<GateTier, string> = { hard: "Hard", target: "Target", hypothesis: "Hyp" };
const LOCK_SVG = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.2" y="7" width="9.6" height="6.8" rx="1.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
let activeEditState: AppState | null = null;

export function closeInspector(): void {
  document.getElementById(POP_ID)?.remove();
  if (activeEditState && (activeEditState.editingSketchCardId || activeEditState.xrayModifierGroupId)) {
    activeEditState.editingSketchCardId = null; activeEditState.xrayModifierGroupId = null; activeEditState.scheduleDraw();
  }
  activeEditState = null;
}

function renderSketchControls(container: HTMLElement, state: AppState, cardId: string, redraw: () => void): void {
  const card = state.doc.cards[cardId];
  if (!card || card.visual?.type !== "sketch") return;
  const vis = card.visual;
  const drivers = Object.values(state.doc.links).filter((l) => !l.muted && l.kind.type === "flow" && l.to.cardId === cardId).map((l) => state.doc.cards[l.from.cardId]).filter((c): c is NonNullable<typeof c> => Boolean(c));
  if (drivers.length) {
    const drvRow = el("div", "insp-actions");
    for (const d of drivers) {
      const b = el("button", "insp-chip active", `← ${d.name.slice(0, 16)}`);
      b.onmouseenter = () => { state.hoveredCardId = d.id; state.scheduleDraw(); };
      b.onmouseleave = () => { if (state.hoveredCardId === d.id) { state.hoveredCardId = null; state.scheduleDraw(); } };
      drvRow.appendChild(b);
    }
    container.appendChild(drvRow);
  }
  const list = el("div", "insp-delta-list");
  const commitSketch = (nextMarks: SketchMark[], nextMods: SketchModifier[], desc: string) => {
    state.commit([{ op: "updateCard", cardId, patch: { visual: { type: "sketch", marks: nextMarks, frame: vis.frame ?? null, modifiers: nextMods, handles: vis.handles ?? [] } } }], desc);
    redraw();
  };
  const modLabel = (m: SketchModifier) => m.op === "array" ? `Array (${m.mode} · ${m.count})` : m.op === "mirror" ? `Mirror (${m.axis.toUpperCase()})` : m.op === "trim" ? `Trim (${m.progress})` : m.op === "colorize" ? `Colorize (${m.gate ?? m.heatmap ?? "gate"})` : m.op === "stack" ? `Stack (${m.axis.toUpperCase()})` : `Transform`;
  const pushModRow = (scopeLbl: string, m: SketchModifier, onToggle: () => void, onRemove: () => void) => {
    const row = el("div", "insp-delta-row sketch-mod-row");
    row.onmouseenter = () => { state.xrayModifierGroupId = scopeLbl; state.scheduleDraw(); };
    row.onmouseleave = () => { if (state.xrayModifierGroupId === scopeLbl) { state.xrayModifierGroupId = null; state.scheduleDraw(); } };
    row.innerHTML = `<span class="insp-delta-lbl"><b>${escapeHtml(scopeLbl)}</b> · ${escapeHtml(modLabel(m))}</span>`;
    const bMute = el("button", `insp-chip${m.muted ? "" : " active"}`, m.muted ? "Off" : "On"), bRm = el("button", "cal-rm", "×");
    bMute.title = "Toggle modifier on/off (non-destructive)"; bMute.onclick = onToggle;
    bRm.title = "Remove modifier"; bRm.onclick = onRemove;
    row.append(bMute, bRm); list.appendChild(row);
  };
  (vis.modifiers ?? []).forEach((m, mi) => pushModRow("Root", m,
    () => commitSketch(vis.marks, vis.modifiers!.map((x, j) => j === mi ? { ...x, muted: !x.muted } : x), `Toggle ${m.op}`),
    () => commitSketch(vis.marks, vis.modifiers!.filter((_, j) => j !== mi), `Remove ${m.op}`)));
  vis.marks.forEach((mk, gi) => {
    if (mk.shape !== "group") return;
    (mk.modifiers ?? []).forEach((m, mi) => pushModRow(mk.id ?? `group-${gi}`, m,
      () => commitSketch(vis.marks.map((x, k) => k === gi && x.shape === "group" ? { ...x, modifiers: x.modifiers!.map((mm, j) => j === mi ? { ...mm, muted: !mm.muted } : mm) } : x), vis.modifiers ?? [], `Toggle ${m.op}`),
      () => commitSketch(vis.marks.map((x, k) => k === gi && x.shape === "group" ? { ...x, modifiers: x.modifiers!.filter((_, j) => j !== mi) } : x), vis.modifiers ?? [], `Remove ${m.op}`)));
  });
  if (!list.childElementCount) list.appendChild(el("div", "insp-empty", "No modifiers yet — add Array, Mirror, Trim, or Colorize below."));
  container.appendChild(list);

  const addBar = el("div", "insp-actions"), trimRow = el("div", "cal-add hidden");
  const trimInp = el("input", "cal-input") as HTMLInputElement; trimInp.value = "endurance / (28 min)"; trimInp.placeholder = "0..1 expression";
  const trimOk = el("button", "hud-btn primary-btn", "Add");
  const addMod = (m: SketchModifier, desc: string) => commitSketch(vis.marks, [...(vis.modifiers ?? []), m], desc);
  trimOk.onclick = () => { if (trimInp.value.trim()) addMod({ op: "trim", progress: trimInp.value.trim(), muted: false }, "Add Trim modifier"); };
  trimInp.onkeydown = (e) => { if (e.key === "Enter") trimOk.click(); else if (e.key === "Escape") trimRow.classList.add("hidden"); };
  trimRow.append(trimInp, trimOk);

  const firstGate = drivers.flatMap((d) => state.snap.cards[d.id]?.gates ?? [])[0]?.raw.split(/[<>=≤≥]/)[0]?.trim() ?? "TWR";
  const mkAdd = (lbl: string, fn: () => void) => { const b = el("button", "hud-btn", lbl); b.onclick = fn; addBar.appendChild(b); };
  mkAdd("+ Array", () => addMod({ op: "array", mode: "radial", count: 4, inactiveStyle: "fault", muted: false, radius: 0, startDeg: 0, sweepDeg: 360 }, "Add Radial Array"));
  mkAdd("+ Mirror", () => addMod({ op: "mirror", axis: "x", offset: 0.5, muted: false }, "Add Mirror X"));
  mkAdd("+ Trim", () => { trimRow.classList.toggle("hidden"); if (!trimRow.classList.contains("hidden")) { trimInp.focus(); trimInp.select(); } });
  mkAdd("+ Color", () => addMod({ op: "colorize", gate: firstGate, muted: false }, `Colorize by ${firstGate}`));
  container.append(addBar, trimRow);
}

export function renderCardSheetBody(container: HTMLElement, state: AppState, cardId: string, redraw: () => void, docked = false): void {
  const card = state.doc.cards[cardId]; if (!card) return;
  const ac = state.getOverlayCase(), effActive = ac?.activeCounts[cardId] ?? card.activeCount ?? card.count;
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
  container.appendChild(multRow);

  if (card.model) {
    const ce = state.snap.cards[cardId], tab = activeTabOf(card, ce);
    if (docked && tab && tab.fidelity.kind === "equations") {
      const eqSec = el("div", "sheet-sec"), ta = el("textarea", "sheet-textarea") as HTMLTextAreaElement;
      ta.value = tab.lines.join("\n"); ta.rows = Math.min(10, Math.max(3, tab.lines.length + 1)); ta.spellcheck = false;
      const saveEq = () => {
        const lines = ta.value.replace(/\+-/g, "±").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        state.commit([{ op: "patchTabLines", cardId, tabId: tab.id, lines }], `Edit ${card.name} equations`); redraw();
      };
      ta.onkeydown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); saveEq(); } };
      const hdr = el("div", "sheet-sec-hdr"), bSave = el("button", "ws-head-btn", "Save ⌘↵"); bSave.onclick = saveEq;
      hdr.append(el("span", "insp-lbl", `Equations · ${tab.name}`), bSave); eqSec.append(hdr, ta); container.appendChild(eqSec);
    }

    const syms = new Set<string>([...(tab?.lines.map(parseAssignSym).filter((s): s is string => Boolean(s)) ?? []), ...Object.keys(card.model.symbols), ...Object.keys(ce?.symbols ?? {})]);
    if (syms.size > 0) {
      const cols = el("div", "insp-sym-hdr"); cols.innerHTML = `<span>Symbol</span><span>Rollup</span><span>Scale</span><span>Opt</span><span>Lock</span>`; container.appendChild(cols);
      const list = el("div", "insp-sym-list");
      for (const sym of syms) {
        const meta: SymbolMeta = card.model.symbols[sym] ?? { scaleBy: "none", lock: "tunable", role: "design" };
        const patch = (p: Partial<SymbolMeta>, desc: string) => { state.commit([{ op: "setSymbolMeta", cardId, symbol: sym, meta: { ...meta, ...p } }], `${desc} ${sym}`); redraw(); };
        const row = el("div", "insp-sym-row"), se = ce?.symbols[sym], val = se?.formatted ?? "", nameEl = el("div", "insp-sym-name");
        nameEl.innerHTML = `<code>${escapeHtml(sym)}</code>`;
        if (val) {
          const sv = se?.value;
          const unit = sv && (sv.kind === "scalar" || sv.kind === "ensemble") ? sv.unit : "";
          const rawVal = sv?.kind === "scalar" ? sv.value : sv?.kind === "ensemble" ? sv.nominal : NaN;
          if (unit && unit !== "1" && Number.isFinite(rawVal)) {
            const valBtn = el("button", "insp-sym-val insp-unit-btn", val);
            valBtn.title = "Click to switch display unit";
            valBtn.onclick = (e) => {
              e.stopPropagation();
              const units = state.engine.compatibleUnitsForValue(rawVal, unit);
              if (units.length < 2) return;
              const sel = el("select", "insp-unit-sel") as HTMLSelectElement;
              const curUnit = meta.unit ?? unit;
              sel.innerHTML = units.map((u) => `<option value="${escapeHtml(u.unit)}"${u.unit === curUnit ? " selected" : ""}>${escapeHtml(u.unit)}</option>`).join("");
              sel.onchange = () => patch({ unit: sel.value }, "Set unit");
              sel.onblur = () => redraw();
              valBtn.replaceWith(sel);
              sel.focus();
            };
            nameEl.appendChild(valBtn);
          } else {
            nameEl.appendChild(el("span", "insp-sym-val", val));
          }
        }
        const curRoll = meta.rollup ?? null, rollBtn = el("button", `insp-chip${curRoll ? " active" : ""}`, ROLLUP_LBL[curRoll ?? ""]);
        rollBtn.title = "Cycle Compare Matrix rollup (None → Sum → Max → Min)"; rollBtn.onclick = () => patch({ rollup: ROLLUPS[(ROLLUPS.indexOf(curRoll) + 1) % ROLLUPS.length] }, "Set rollup");
        const curScale = meta.scaleBy ?? "none", scaleBtn = el("button", `insp-chip${curScale !== "none" ? " active" : ""}`, SCALE_LBL[curScale]);
        scaleBtn.title = "Cycle multiplicity scaling (1× → Installed → Active)"; scaleBtn.onclick = () => patch({ scaleBy: SCALES[(SCALES.indexOf(curScale) + 1) % SCALES.length] }, "Set scaleBy");
        const curOpt = meta.optimize ?? null, optBtn = el("button", `insp-chip${curOpt ? " active" : ""}`, curOpt === "minimize" ? "↓" : curOpt === "maximize" ? "↑" : "·");
        optBtn.title = "Cycle optimization direction (None → ↓ Min → ↑ Max)"; optBtn.onclick = () => patch({ optimize: curOpt === null ? "minimize" : curOpt === "minimize" ? "maximize" : null }, "Set optimize");
        const locked = meta.lock === "sacred", lockBtn = el("button", `insp-chip${locked ? " active warn" : ""}`);
        lockBtn.innerHTML = LOCK_SVG; lockBtn.title = locked ? `Unlock ${sym}` : `Lock ${sym} (Fixed)`; lockBtn.onclick = () => patch({ lock: locked ? "tunable" : "sacred" }, locked ? "Unlock" : "Lock");
        row.append(nameEl, rollBtn, scaleBtn, optBtn, lockBtn); list.appendChild(row);
      }
      container.appendChild(list);
    }

    if (ce && ce.gates.length > 0) {
      const gSec = el("div", "sheet-sec"); gSec.appendChild(el("div", "insp-lbl", "Gates & Epistemic Tier"));
      for (const g of ce.gates) {
        const gKey = g.gateKey ?? g.raw, prev: GateMeta | undefined = card.model.gates?.[gKey];
        const row = el("div", "insp-delta-row"), pct = g.marginPct != null ? ` ${g.marginPct >= 0 ? "+" : ""}${Math.round(g.marginPct)}%` : "";
        row.innerHTML = `<span class="insp-delta-lbl"><code>${escapeHtml(g.raw)}</code> <span class="${g.pass ? "gate-pass" : "gate-fail"}">${g.pass ? "PASS" : "FAIL"}${pct}</span></span>`;
        const bTier = el("button", `insp-chip${g.tier === "hard" ? " active" : g.tier === "hypothesis" ? " warn" : ""}`, TIER_LBL[g.tier]);
        bTier.title = "Cycle gate tier (Hard → Target → Hypothesis)";
        bTier.onclick = () => {
          const next = TIERS[(TIERS.indexOf(g.tier) + 1) % TIERS.length];
          state.commit([{ op: "setGateMeta", cardId, gateKey: gKey, meta: { tier: next, muted: prev?.muted ?? g.muted, provenance: prev?.provenance ?? null, rationale: prev?.rationale ?? null } }], `Set gate tier ${next}`);
          redraw();
        };
        row.appendChild(bTier); gSec.appendChild(row);
      }
      container.appendChild(gSec);
    }
  }

  if (docked && card.data?.inlineCsv != null) {
    const cSec = el("div", "sheet-sec"), ta = el("textarea", "sheet-textarea") as HTMLTextAreaElement;
    ta.value = card.data.inlineCsv; ta.rows = 5; ta.spellcheck = false;
    const hdr = el("div", "sheet-sec-hdr"), bSave = el("button", "ws-head-btn", "Save CSV");
    bSave.onclick = () => { state.commit([{ op: "setCardData", cardId, data: { ...card.data!, inlineCsv: ta.value } }], `Update ${card.name} CSV`); redraw(); };
    hdr.append(el("span", "insp-lbl", "Inline CSV Catalog"), bSave); cSec.append(hdr, ta); container.appendChild(cSec);
  }

  // Connected Signals (Upstream ← / Downstream →)
  const upstream = Object.values(state.doc.links)
    .filter((l) => !l.muted && l.to.cardId === cardId && state.doc.cards[l.from.cardId])
    .map((l) => state.doc.cards[l.from.cardId]!);
  const downstream = Object.values(state.doc.links)
    .filter((l) => !l.muted && l.from.cardId === cardId && state.doc.cards[l.to.cardId])
    .map((l) => state.doc.cards[l.to.cardId]!);
  const dedup = (arr: typeof upstream) => Array.from(new Map(arr.map((c) => [c.id, c])).values());
  const upList = dedup(upstream), dnList = dedup(downstream);
  if (upList.length || dnList.length) {
    const sigSec = el("div", "sheet-sec");
    sigSec.appendChild(el("div", "insp-lbl", "Connected Signals"));
    const chips = el("div", "insp-sig-chips");
    const addChip = (target: typeof upList[number], dir: "←" | "→") => {
      const b = el("button", "insp-chip", `${dir} ${target.name.slice(0, 18)}`);
      b.title = `Jump to ${target.name}`;
      b.onmouseenter = () => { state.hoveredCardId = target.id; state.scheduleDraw(); };
      b.onmouseleave = () => { if (state.hoveredCardId === target.id) { state.hoveredCardId = null; state.scheduleDraw(); } };
      b.onclick = () => {
        state.hoveredCardId = null;
        state.selectCard(target.id);
        state.fitCameraToCards([target.id]);
        redraw();
      };
      chips.appendChild(b);
    };
    for (const c of upList) addChip(c, "←");
    for (const c of dnList) addChip(c, "→");
    sigSec.appendChild(chips);
    container.appendChild(sigSec);
  }
  if (card.visual?.type === "sketch") renderSketchControls(container, state, cardId, redraw);
}

export function openSketchEditPopover(state: AppState, cardId: string, anchor?: { x: number; y: number }): void {
  const card = state.doc.cards[cardId]; if (!card || card.visual?.type !== "sketch") return;
  const w = 276, pos = anchor ?? { x: window.innerWidth - w - 16, y: 62 };
  const pop = mountPopover(pos.x, pos.y, w);
  state.editingSketchCardId = cardId; state.xrayModifierGroupId = null; state.selectCard(cardId);
  const scRight = state.worldToScreen(card.bounds.x + card.bounds.width, card.bounds.y).x;
  if (!anchor && scRight > pos.x - 20) {
    const shift = scRight - (pos.x - 24);
    if (state.camera.x - shift < 20 && state.camera.zoom > 0.72) { state.camera.zoom = Math.max(0.76, state.camera.zoom * 0.84); state.camera.x = 24; }
    else state.camera.x -= shift;
  }
  activeEditState = state;
  const head = el("div", "insp-head"), doneBtn = el("button", "hud-btn primary-btn", "Done");
  doneBtn.title = "Exit Sketch Edit Mode (Tab / Esc)"; doneBtn.onclick = closeInspector;
  head.append(el("div", "insp-title", card.name), doneBtn); pop.appendChild(head);
  renderSketchControls(pop, state, cardId, () => openSketchEditPopover(state, cardId, pos));
  state.scheduleDraw();
}

function mountPopover(x: number, y: number, w = 316): HTMLElement {
  closeInspector();
  const pop = el("div", "popover inspector-popover"); pop.id = POP_ID;
  Object.assign(pop.style, { width: `${w}px`, left: `${Math.max(10, Math.min(x, window.innerWidth - w - 12))}px`, top: `${Math.max(50, Math.min(y, window.innerHeight - 300))}px` });
  pop.onpointerdown = (e) => e.stopPropagation(); document.body.appendChild(pop); return pop;
}

export function openCardInspector(state: AppState, cardId: string, anchor: { x: number; y: number }): void {
  const card = state.doc.cards[cardId]; if (!card) return;
  if (!card.model && card.visual?.type === "sketch") { openSketchEditPopover(state, cardId, anchor); return; }
  const pop = mountPopover(anchor.x, anchor.y, 326);
  const head = el("div", "insp-head"), closeBtn = el("button", "cal-rm", "×"), dockBtn = el("button", "ws-head-btn", "Dock");
  dockBtn.title = "Open in docked Card Sheet pane"; dockBtn.onclick = () => { closeInspector(); state.selectCard(cardId); openWorkspaceView("sheet"); };
  closeBtn.onclick = closeInspector; head.append(el("div", "insp-title", card.name), dockBtn, closeBtn); pop.appendChild(head);
  renderCardSheetBody(pop, state, cardId, () => openCardInspector(state, cardId, anchor), false);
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
  addAct("Audit · Ledger & Stress", "Audit", () => openWorkspaceView("audit"));
}
