import { activeTabOf, el, escapeHtml, makeCase, type AppState } from "../state.ts";
import { clamp, fmtValUnit } from "../viewport/mathFormat.ts";
import { drawSketchPreview } from "../viewport/renderer.ts";
import { subsystemAccent } from "../viewport/theme.ts";

const PALETTE = ["#5ca8ff", "#34d399", "#f59e0b", "#c084fc", "#f472b6", "#22d3ee"];
const fmtNumShort = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2));
const cleanFmt = (s: string) => s.split("[")[0].replace(/\s+1$/, "").trim();

interface WhatIfParam {
  key: string;
  cardId: string;
  sym: string;
  label: string;
  unit: string;
  baseVal: number;
}

let whatIfState: { key: string; scalePct: number } | null = null;

function discoverWhatIfParams(state: AppState): WhatIfParam[] {
  const out: WhatIfParam[] = [];
  const seen = new Set<string>();
  const literalRe = /^\s*([a-zA-Z_]\w*)\s*=\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?:\s*(?:±|\+\/-)\s*\d+(?:\.\d+)?)?\s*([a-zA-Z%/·°^0-9_-]*)\s*(?:#.*)?$/;
  for (const card of Object.values(state.doc.cards)) {
    if (!card.model || card.visual?.type === "view") continue;
    const tab = activeTabOf(card, state.snap.cards[card.id]);
    if (!tab) continue;
    for (const line of tab.lines) {
      const m = literalRe.exec(line.trim());
      if (!m) continue;
      const [, sym, numStr, unitRaw] = m;
      const meta = card.model.symbols[sym];
      if (meta?.lock === "sacred") continue;
      const val = Number(numStr);
      if (!Number.isFinite(val) || Math.abs(val) < 1e-12) continue;
      const key = `${card.id}.${sym}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        cardId: card.id,
        sym,
        label: `${card.name.split(" ")[0]}.${sym}`,
        unit: unitRaw === "1" ? "" : unitRaw,
        baseVal: val,
      });
    }
  }
  return out.slice(0, 18);
}

function scaleExprLiteral(raw: string | undefined, fallbackVal: number, fallbackUnit: string, factor: number): string {
  if (raw) {
    const m = /^\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?:\s*(?:±|\+\/-)\s*(\d+(?:\.\d+)?))?\s*(.*)$/.exec(raw.trim());
    if (m) {
      const v = Number(m[1]) * factor;
      const unc = m[2] ? ` ± ${(Number(m[2]) * factor).toPrecision(3)}` : "";
      const u = m[3]?.trim() ?? "";
      return `${Number(v.toPrecision(4))}${unc}${u ? ` ${u}` : ""}`;
    }
  }
  const v = fallbackVal * factor;
  return `${Number(v.toPrecision(4))}${fallbackUnit ? ` ${fallbackUnit}` : ""}`;
}

function exportCompareHtmlReport(
  state: AppState,
  wrap: HTMLElement,
  tableEl: HTMLTableElement,
  activeWhatIf: { label: string; scalePct: number } | null,
): void {
  const cardsHtml: string[] = [];
  wrap.querySelectorAll<HTMLElement>(".cmp-bp-card").forEach((bp) => {
    const name = bp.querySelector(".cmp-bp-name")?.textContent?.trim() ?? "";
    const gates = bp.querySelector(".pareto-gates")?.textContent?.trim() ?? "";
    const hero = bp.querySelector(".cmp-bp-val")?.textContent?.trim() ?? "";
    const sub = bp.querySelector(".cmp-bp-sub")?.textContent?.trim() ?? "";
    const attr = bp.querySelector(".cmp-attr-box")?.innerHTML ?? "";
    const cv = bp.querySelector<HTMLCanvasElement>(".cmp-bp-cv");
    const imgSrc = cv ? cv.toDataURL("image/png") : "";
    cardsHtml.push(
      `<div class="card"><div class="card-top"><strong>${escapeHtml(name)}</strong><span class="badge">${escapeHtml(gates)}</span></div>` +
        `<div class="hero">${escapeHtml(hero)} <small>${escapeHtml(sub)}</small></div>` +
        (imgSrc ? `<img class="bp-img" src="${imgSrc}" alt="${escapeHtml(name)}"/>` : "") +
        (attr ? `<div class="attr">${attr}</div>` : "") +
        `</div>`,
    );
  });
  const pcSvg = wrap.querySelector(".cmp-pc-svg")?.outerHTML ?? "";
  const polSvg = wrap.querySelector(".cmp-pol-svg")?.outerHTML ?? "";
  let auditSummary = "";
  try {
    const cov = state.engine.auditConstraints().coverage;
    auditSummary = `<section><h2>Constraint Audit Coverage</h2><p>${cov.passingEnforcedGates}/${cov.enforcedGates} enforced gates passing · ${cov.ungroundedHardGates} ungrounded · ${cov.mutedGates} muted · ${cov.staleProvenanceLinks} stale</p></section>`;
  } catch {
    /* optional */
  }
  const title = state.doc.id || "Manifold";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)} — Design Review Report</title><style>
body{font-family:system-ui,-apple-system,sans-serif;background:#0d1016;color:#e4e9f2;margin:0;padding:28px;line-height:1.45}
h1{margin:0 0 4px;font-size:20px}h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#8a97ab;margin:22px 0 8px}
.meta{color:#8a97ab;font-size:12px;margin-bottom:18px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.card{background:#141923;border:1px solid #263042;border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px}
.card-top{display:flex;justify-content:space-between;align-items:center;font-size:13px}.badge{font-size:11px;padding:2px 6px;border-radius:4px;background:#1e293b;color:#34d399}
.hero{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums}.hero small{font-size:11px;color:#8a97ab;font-weight:500}
.bp-img{width:100%;height:auto;border-radius:5px;border:1px solid #263042;background:#0d1016}
.charts{display:grid;grid-template-columns:2.4fr 1fr;gap:12px;margin-top:16px}.charts svg{width:100%;height:auto;background:#141923;border:1px solid #263042;border-radius:8px}
table{width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;background:#141923;border:1px solid #263042}
th,td{padding:7px 10px;border-bottom:1px solid #1f2937;text-align:left}th{color:#8a97ab;font-weight:600}.num-col{text-align:right;font-variant-numeric:tabular-nums}
.delta-neutral{margin-left:5px;font-size:10px;color:#8a97ab}.gate-pass{color:#34d399}.gate-fail{color:#f87171}
.cmp-attr-hdr{font-size:10px;text-transform:uppercase;color:#8a97ab;margin-bottom:4px}.cmp-attr-row{display:flex;justify-content:space-between;font-size:11px;gap:6px}
.cmp-attr-track{display:none}.cmp-callout{display:none}.cmp-ax-lbl,.cmp-ax-tick{fill:#94a3b8;font-size:10px}
@media print{body{background:#fff;color:#111}.card,table,.charts svg{background:#fff;border-color:#cbd5e1}}
</style></head><body>
<h1>${escapeHtml(title)} — Architecture Tradeoff Report</h1>
<div class="meta">Generated ${escapeHtml(new Date().toISOString().replace("T", " ").slice(0, 19))} UTC · ${activeWhatIf ? `What-If Stress: ${escapeHtml(activeWhatIf.label)} ${activeWhatIf.scalePct > 0 ? "+" : ""}${activeWhatIf.scalePct}%` : "Nominal Assumptions"}</div>
<div class="grid">${cardsHtml.join("")}</div>
<div class="charts">${pcSvg}${polSvg}</div>
<h2>Comparison Matrix</h2>${tableEl.outerHTML}${auditSummary}
</body></html>`;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${state.doc.id || "manifold"}-pdr.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface AxisSpec {
  key: string;
  cardId?: string;
  sym?: string;
  label: string;
  isGate: boolean;
  invert: boolean;
  vals: number[];
  stds: number[];
  fmts: string[];
  min: number;
  max: number;
}

export interface CompareStudioDeps {
  state: AppState;
  activePreset: string;
  compareBrush: Map<string, number>;
  discoverBudgetMetrics: () => Array<[string, { count: number; rollup: boolean; unit: string }]>;
  onOpenDraft: () => void;
  onRebuild: () => void;
}

interface SubsystemDelta {
  cardId: string;
  cardName: string;
  changeLabel: string;
  delta: number;
  deltaPct: number;
}

/**
 * Counterfactual 1-subsystem-at-a-time attribution against the winning Case:
 * swaps ONLY card `cid` from `winCase` to `candCase` and measures the exact
 * delta on `heroCardId.heroSym` via `< 1 ms` WASM previewCaseOverlay.
 */
function computeSubsystemAttribution(
  state: AppState,
  winCase: AppState["doc"]["cases"][number],
  candCase: AppState["doc"]["cases"][number],
  winSnap: AppState["snap"],
  candSnap: AppState["snap"],
  heroCardId: string,
  heroSym: string,
  heroInvert: boolean,
): SubsystemDelta[] {
  const valOf = (sn: AppState["snap"]) => {
    const v = sn.cards[heroCardId]?.symbols[heroSym]?.value;
    return v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : NaN;
  };
  const baseVal = valOf(winSnap);
  if (!Number.isFinite(baseVal) || Math.abs(baseVal) < 1e-12) return [];

  const out: SubsystemDelta[] = [];
  for (const card of Object.values(state.doc.cards)) {
    if (!card.model || card.id === heroCardId || card.visual?.type === "view") continue;
    const cid = card.id;
    const wTab = activeTabOf(card, winSnap.cards[cid])?.id;
    const cTab = activeTabOf(card, candSnap.cards[cid])?.id;
    const wCnt = winCase.activeCounts[cid] ?? card.activeCount ?? card.count;
    const cCnt = candCase.activeCounts[cid] ?? card.activeCount ?? card.count;
    const wMuted = winCase.mutedCards.includes(cid);
    const cMuted = candCase.mutedCards.includes(cid);
    const wOvs = Object.entries(winCase.overrides).filter(([k]) => k.startsWith(`${cid}.`));
    const cOvs = Object.entries(candCase.overrides).filter(([k]) => k.startsWith(`${cid}.`));
    const ovChanged =
      wOvs.length !== cOvs.length ||
      cOvs.some(([k, v]) => winCase.overrides[k] !== v) ||
      wOvs.some(([k, v]) => candCase.overrides[k] !== v);
    if (wTab === cTab && wCnt === cCnt && wMuted === cMuted && !ovChanged) continue;

    // Build hybrid overlay = winCase with ONLY card `cid` taken from candCase
    const nextOverrides: Record<string, string> = {};
    for (const [k, v] of Object.entries(winCase.overrides)) {
      if (!k.startsWith(`${cid}.`)) nextOverrides[k] = v;
    }
    for (const [k, v] of cOvs) nextOverrides[k] = v;
    const nextTabs = { ...winCase.tabSelections };
    if (cTab) nextTabs[cid] = cTab;
    const nextCounts = { ...winCase.activeCounts };
    if (candCase.activeCounts[cid] !== undefined) nextCounts[cid] = candCase.activeCounts[cid];
    else delete nextCounts[cid];
    const nextMuted = winCase.mutedCards.filter((id) => id !== cid);
    if (cMuted) nextMuted.push(cid);

    try {
      const hybridSnap = state.engine.previewCaseOverlay({
        summary: `Attr ${cid}`,
        overrides: nextOverrides,
        tabSelections: nextTabs,
        activeCounts: nextCounts,
        mutedCards: nextMuted,
      });
      const hv = valOf(hybridSnap);
      if (!Number.isFinite(hv)) continue;
      const rawDelta = hv - baseVal;
      const signedBetter = heroInvert ? -rawDelta : rawDelta;
      const deltaPct = (signedBetter / Math.abs(baseVal)) * 100;
      if (Math.abs(deltaPct) < 0.15) continue;
      const tabName = activeTabOf(card, candSnap.cards[cid])?.name;
      const changeLabel = wTab !== cTab && tabName ? tabName : cOvs[0] ? `${cOvs[0][0].split(".").pop()} ${cOvs[0][1].split("±")[0].trim()}` : card.name;
      out.push({ cardId: cid, cardName: card.name, changeLabel, delta: signedBetter, deltaPct });
    } catch {
      /* ignore invalid intermediate overlay */
    }
  }
  return out.sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct)).slice(0, 3);
}

function buildCompactSubBar(
  state: AppState,
  sn: AppState["snap"],
  k: AppState["doc"]["cases"][number],
  metricSym: string,
  metricUnit: string,
  maxTotal: number,
): { bar: HTMLElement; total: number } {
  const segs: Array<{ cardId: string; label: string; tags: string[]; val: number }> = [];
  for (const c of Object.values(state.doc.cards)) {
    if (!c.model || k.mutedCards.includes(c.id) || c.visual?.type === "view") continue;
    const v = sn.cards[c.id]?.symbols[metricSym]?.value;
    const raw = v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : 0;
    if (!Number.isFinite(raw) || raw <= 0 || !v || !("unit" in v) || v.unit !== metricUnit) continue;
    const tab = activeTabOf(c, sn.cards[c.id]);
    segs.push({ cardId: c.id, label: c.model.tabs.length > 1 && tab ? tab.name : c.name, tags: c.tags, val: raw });
  }
  segs.sort((a, b) => b.val - a.val);
  const total = segs.reduce((s, x) => s + x.val, 0);
  const bar = el("div", "ws-budget-bar cmp-clean-bar");
  for (const seg of segs) {
    const share = total > 0 ? Math.round((seg.val / total) * 100) : 0;
    const wPct = maxTotal > 0 ? (seg.val / maxTotal) * 100 : 0;
    const piece = el("div", "ws-budget-seg");
    piece.style.width = `${Math.max(2, wPct).toFixed(2)}%`;
    piece.style.background = subsystemAccent(seg.tags);
    piece.title = `${seg.label}: ${fmtValUnit(seg.val, metricUnit)} (${share}%)`;
    if (wPct >= 26) piece.textContent = `${share}%`;
    bar.appendChild(piece);
  }
  return { bar, total };
}

export function renderCompareStudio(body: HTMLElement, deps: CompareStudioDeps): void {
  const { state, activePreset, compareBrush, discoverBudgetMetrics, onOpenDraft, onRebuild } = deps;
  body.className = "ws-body ws-scroll";
  body.innerHTML = "";
  const m = state.engine.compareCases();
  const activeId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
  const whatIfParams = discoverWhatIfParams(state);
  if (whatIfState && !whatIfParams.some((p) => p.key === whatIfState!.key)) whatIfState = null;
  const activeWhatIfParam = whatIfState ? whatIfParams.find((p) => p.key === whatIfState!.key) ?? null : null;
  const whatIfFactor = whatIfState && whatIfState.scalePct !== 0 ? 1 + whatIfState.scalePct / 100 : 1;

  const caseObjs = m.columns.map((c) => state.doc.cases.find((k) => k.id === c.caseId) ?? makeCase(c.caseId, c.name));
  const colSnaps = m.columns.map((c, ci) => {
    if (activeWhatIfParam && whatIfFactor !== 1) {
      const k = caseObjs[ci];
      const ov = { ...k.overrides };
      ov[activeWhatIfParam.key] = scaleExprLiteral(
        k.overrides[activeWhatIfParam.key],
        activeWhatIfParam.baseVal,
        activeWhatIfParam.unit,
        whatIfFactor,
      );
      try {
        return state.engine.previewCaseOverlay({
          summary: `What-If ${activeWhatIfParam.key}`,
          overrides: ov,
          tabSelections: k.tabSelections,
          activeCounts: k.activeCounts,
          mutedCards: k.mutedCards,
        });
      } catch {
        /* fall through to nominal snap */
      }
    }
    return c.caseId === activeId ? state.snap : state.engine.evaluateActive([c.caseId]);
  });
  const colGateCounts = m.columns.map((c, ci) =>
    activeWhatIfParam && whatIfFactor !== 1
      ? { passing: colSnaps[ci].passingGates, total: colSnaps[ci].totalGates }
      : { passing: c.passingGates, total: c.totalGates },
  );
  const hdrs = m.columns
    .map(
      (c, ci) =>
        `<th class="clickable num-col${c.caseId === activeId ? " active-col" : ""}" data-case-id="${escapeHtml(c.caseId)}">${escapeHtml(c.name)} <span style="color:${colGateCounts[ci].passing === colGateCounts[ci].total ? "var(--pass)" : "var(--fail)"}">(${colGateCounts[ci].passing}/${colGateCounts[ci].total})</span></th>`,
    )
    .join("");

  // 1. Discover domain-agnostic axes from SymbolMeta.optimize, GateEval, and SymbolMeta.rollup
  const axes: AxisSpec[] = [];
  const seenAxis = new Set<string>();
  for (const card of Object.values(state.doc.cards)) {
    if (!card.model) continue;
    for (const [sym, meta] of Object.entries(card.model.symbols)) {
      if (!meta.optimize || seenAxis.has(`o:${card.id}.${sym}`)) continue;
      seenAxis.add(`o:${card.id}.${sym}`);
      const vals = colSnaps.map((sn) => {
        const v = sn.cards[card.id]?.symbols[sym]?.value;
        return v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : NaN;
      });
      const stds = colSnaps.map((sn) => {
        const v = sn.cards[card.id]?.symbols[sym]?.value;
        return v?.kind === "ensemble" && v.stdDev ? 3 * v.stdDev : 0;
      });
      const fmts = colSnaps.map((sn) => cleanFmt(sn.cards[card.id]?.symbols[sym]?.formatted ?? "—"));
      if (!vals.some(Number.isFinite)) continue;
      const lo = Math.min(...vals.map((v, i) => (Number.isFinite(v) ? v - stds[i] : Infinity)));
      const hi = Math.max(...vals.map((v, i) => (Number.isFinite(v) ? v + stds[i] : -Infinity)));
      const pad = Math.max((hi - lo) * 0.16, Math.abs(hi) * 0.05, 1e-6);
      axes.push({
        key: `o:${card.id}.${sym}`,
        cardId: card.id,
        sym,
        label: `${meta.optimize === "maximize" ? "↑" : "↓"} ${sym}`,
        isGate: false,
        invert: meta.optimize === "minimize",
        vals,
        stds,
        fmts,
        min: lo - pad,
        max: hi + pad,
      });
    }
  }
  const gateKeys = new Map<string, { cardId: string; raw: string }>();
  for (const sn of colSnaps) {
    for (const ce of Object.values(sn.cards)) {
      for (const g of ce.gates) {
        const key = `${ce.cardId}:${g.gateKey ?? g.raw}`;
        if (!gateKeys.has(key)) gateKeys.set(key, { cardId: ce.cardId, raw: g.raw });
      }
    }
  }
  for (const [gKey, { cardId, raw }] of gateKeys.entries()) {
    const vals = colSnaps.map((sn) => sn.cards[cardId]?.gates.find((x) => x.raw === raw)?.marginPct ?? NaN);
    const fmts = vals.map((v) => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : "—"));
    const fin = vals.filter(Number.isFinite);
    if (!fin.length) continue;
    axes.push({
      key: `g:${gKey}`,
      label: raw.length > 18 ? `${raw.slice(0, 17)}…` : raw,
      isGate: true,
      invert: false,
      vals,
      stds: vals.map(() => 0),
      fmts,
      min: Math.min(-15, Math.min(...fin) - 6),
      max: Math.max(55, Math.max(...fin) + 6),
    });
  }
  if (axes.length < 3) {
    for (const r of m.rows.filter((x) => x.kind === "rollup").slice(0, 3)) {
      const vals = r.cells.map((c) => c.value ?? NaN);
      const fin = vals.filter(Number.isFinite);
      if (!fin.length) continue;
      const lo = Math.min(...fin);
      const hi = Math.max(...fin);
      const pad = Math.max((hi - lo) * 0.18, Math.abs(hi) * 0.08, 1e-6);
      axes.push({
        key: `r:${r.label}`,
        label: r.label.replace(/^Total\s+/i, "Σ "),
        isGate: false,
        invert: true,
        vals,
        stds: vals.map(() => 0),
        fmts: r.cells.map((c) => cleanFmt(c.formatted)),
        min: lo - pad,
        max: hi + pad,
      });
    }
  }

  // 2. Automatic Pareto Dominance + Brush Filtering
  const objAxes = axes.filter((a) => !a.isGate);
  const dominated = new Set<number>();
  if (objAxes.length) {
    for (let b = 0; b < m.columns.length; b++) {
      for (let a = 0; a < m.columns.length; a++) {
        if (a === b) continue;
        const aPass = m.columns[a].passingGates >= m.columns[a].totalGates;
        const bPass = m.columns[b].passingGates >= m.columns[b].totalGates;
        if (!aPass && bPass) continue;
        let allGe = true;
        let anyGt = aPass && !bPass;
        for (const ax of objAxes) {
          const va = ax.vals[a];
          const vb = ax.vals[b];
          if (!Number.isFinite(va) || !Number.isFinite(vb) || (ax.invert ? va > vb + 1e-9 : va < vb - 1e-9)) {
            allGe = false;
            break;
          }
          if (ax.invert ? va < vb - 1e-9 : va > vb + 1e-9) anyGt = true;
        }
        if (allGe && anyGt) {
          dominated.add(b);
          break;
        }
      }
    }
  }
  state.brushedOutCaseIds.clear();
  m.columns.forEach((col, ci) => {
    for (const a of axes) {
      const thr = compareBrush.get(a.key);
      if (thr !== undefined && (!Number.isFinite(a.vals[ci]) || (a.invert ? a.vals[ci] > thr : a.vals[ci] < thr))) {
        state.brushedOutCaseIds.add(col.caseId);
        break;
      }
    }
  });

  // 3. Render Blueprint Gallery + Parallel Coordinates + Margin Polar Envelope
  if (axes.length >= 2 && m.columns.length >= 2) {
    const wrap = el("div", "cmp-viz-wrap");
    const leg = el("div", "cmp-legend");
    const bpGrid = el("div", "cmp-bp-grid");
    const charts = el("div", "cmp-charts");

    const setHover = (idx: number | null) => {
      wrap.classList.toggle("has-hover", idx !== null);
      wrap.querySelectorAll<HTMLElement | SVGElement>("[data-ci]").forEach((item) => {
        item.classList.toggle("is-hi", idx !== null && Number(item.dataset.ci) === idx);
      });
      const nextCaseId = idx !== null ? (m.columns[idx]?.caseId ?? null) : null;
      if (state.hoveredCaseId !== nextCaseId) {
        state.hoveredCaseId = nextCaseId;
        state.scheduleDraw();
      }
    };

    const onCasePick = (caseId: string, shiftKey: boolean) => {
      if (shiftKey && activeId && caseId !== activeId) {
        state.diffCasePair = state.diffCasePair?.[0] === activeId && state.diffCasePair[1] === caseId ? null : [activeId, caseId];
        onRebuild();
        state.scheduleDraw();
        state.fitCameraToCards();
        return;
      }
      state.diffCasePair = null;
      state.commit([{ op: "setActiveCases", caseIds: [caseId] }]);
    };

    const heroAx = objAxes.find((a) => !a.invert) ?? objAxes[0] ?? axes[0];
    const bestHero = heroAx
      ? heroAx.invert
        ? Math.min(...heroAx.vals.filter(Number.isFinite))
        : Math.max(...heroAx.vals.filter(Number.isFinite))
      : NaN;
    const winIdx = heroAx
      ? Math.max(0, heroAx.vals.findIndex((v) => Number.isFinite(v) && Math.abs(v - bestHero) <= Math.max(1e-9, Math.abs(bestHero) * 1e-4)))
      : 0;
    const bMetrics = discoverBudgetMetrics();
    const [bSym, bInfo] = bMetrics[0] ?? ["", { unit: "", count: 0, rollup: false }];
    const winCaseObj = caseObjs[winIdx];
    const winSnap = colSnaps[winIdx];
    const subTotals = bSym ? colSnaps.map((sn, i) => buildCompactSubBar(state, sn, caseObjs[i], bSym, bInfo.unit, 1).total) : [];
    const maxSubTot = Math.max(1e-12, ...subTotals);

    m.columns.forEach((col, ci) => {
      const color = PALETTE[ci % PALETTE.length];
      const gc = colGateCounts[ci];
      const ok = gc.passing >= gc.total;
      const sn = colSnaps[ci];
      const kObj = caseObjs[ci];
      const isOut = state.brushedOutCaseIds.has(col.caseId);
      const isDom = dominated.has(ci);

      const pill = el("button", `cmp-leg-pill${col.caseId === activeId ? " active" : ""}${isOut ? " is-out" : ""}`);
      pill.dataset.ci = String(ci);
      pill.title = "Click to focus · Shift+Click for 1-vs-1 Diff";
      pill.innerHTML = `<i style="background:${color}"></i><span>${escapeHtml(col.name)}</span><b class="${ok ? "gate-pass" : "gate-fail"}">${gc.passing}/${gc.total}</b>${isDom ? `<span class="cmp-dom-tag">dom</span>` : ""}`;
      pill.onmouseenter = () => setHover(ci);
      pill.onmouseleave = () => setHover(null);
      pill.onclick = (e) => onCasePick(col.caseId, e.shiftKey);
      leg.appendChild(pill);

      if (activePreset === "compare") {
        const bp = el("div", `cmp-bp-card${col.caseId === activeId ? " active" : ""}${isOut ? " is-out" : ""}`);
        bp.dataset.ci = String(ci);
        bp.onmouseenter = () => setHover(ci);
        bp.onmouseleave = () => setHover(null);
        bp.onclick = () => state.commit([{ op: "setActiveCases", caseIds: [col.caseId] }]);
        const skCard =
          Object.values(state.doc.cards).find((c) => !c.model && c.visual?.type === "sketch" && sn.cards[c.id]?.sketch && !c.id.includes("mission")) ??
          Object.values(state.doc.cards).find((c) => sn.cards[c.id]?.sketch);
        const allG = Object.values(sn.cards).flatMap((ce) => ce.gates.filter((g) => !g.muted && g.marginPct != null));
        const tight = allG.length ? allG.reduce((a, b) => (a.marginPct! <= b.marginPct! ? a : b)) : null;
        const hv = heroAx?.vals[ci];
        const isBest = Number.isFinite(hv) && Math.abs(hv - bestHero) <= Math.max(1e-9, Math.abs(bestHero) * 1e-4);
        const dPct =
          ci > 0 && heroAx && Number.isFinite(heroAx.vals[0]) && Math.abs(heroAx.vals[0]) > 1e-12 && Number.isFinite(hv)
            ? ((hv - heroAx.vals[0]) / Math.abs(heroAx.vals[0])) * 100
            : null;
        // Counterfactual Subsystem Attribution ("why this architecture wins or loses vs. leader")
        let attrHtml = "";
        if (heroAx?.cardId && heroAx.sym) {
          if (ci === winIdx) {
            // Leader card: show top subsystem choices that set the benchmark
            const benchChips = Object.values(state.doc.cards)
              .filter((c) => c.model && !kObj.mutedCards.includes(c.id) && c.model.tabs.length > 1)
              .map((c) => `<span class="cmp-sub-chip is-win">${escapeHtml(c.name.split(" ")[0])}: ${escapeHtml(activeTabOf(c, sn.cards[c.id])?.name ?? c.name)}</span>`)
              .join("");
            attrHtml = `<div class="cmp-attr-box"><div class="cmp-attr-hdr">Benchmark Drivers</div><div class="cmp-bp-chips">${benchChips}</div></div>`;
          } else {
            const attrs = computeSubsystemAttribution(state, winCaseObj, kObj, winSnap, sn, heroAx.cardId, heroAx.sym, heroAx.invert);
            if (attrs.length) {
              const maxAbs = Math.max(10, ...attrs.map((a) => Math.abs(a.deltaPct)));
              const rowsHtml = attrs
                .map((a) => {
                  const pos = a.deltaPct >= 0;
                  const pctW = clamp((Math.abs(a.deltaPct) / maxAbs) * 50, 4, 50);
                  const left = pos ? 50 : 50 - pctW;
                  return `<div class="cmp-attr-row clickable" data-attr-card="${escapeHtml(a.cardId)}" title="${escapeHtml(`${a.cardName} (${a.changeLabel}): ${pos ? "+" : ""}${a.deltaPct.toFixed(1)}% impact on ${heroAx.sym} · Click to inspect subsystem`)}"><span class="cmp-attr-name">${escapeHtml(a.cardName.split(" ")[0])} <small>${escapeHtml(a.changeLabel)}</small></span><div class="cmp-attr-track"><i class="cmp-attr-zero"></i><div class="cmp-attr-fill ${pos ? "is-pos" : "is-neg"}" style="left:${left.toFixed(1)}%;width:${pctW.toFixed(1)}%"></div></div><b class="${pos ? "gate-pass" : "gate-fail"}">${pos ? "+" : ""}${a.deltaPct.toFixed(1)}%</b></div>`;
                })
                .join("");
              attrHtml = `<div class="cmp-attr-box"><div class="cmp-attr-hdr">Why vs. ${escapeHtml(m.columns[winIdx].name.split("·").pop()?.trim() ?? "Leader")}</div>${rowsHtml}</div>`;
            }
          }
        }

        bp.innerHTML =
          `<div class="cmp-bp-top"><span class="cmp-bp-name"><i style="background:${color}"></i>${escapeHtml(col.name)}</span><span class="pareto-gates ${ok ? "pass" : "fail"}">${gc.passing}/${gc.total}</span></div>` +
          `<div class="cmp-bp-hero"><span class="cmp-bp-val${isBest ? " gate-pass" : ""}">${escapeHtml(heroAx?.fmts[ci] ?? "—")}</span><span class="cmp-bp-sub">${escapeHtml(heroAx?.label ?? "")}${dPct != null && Math.abs(dPct) > 0.1 ? ` · ${dPct > 0 ? "+" : ""}${dPct.toFixed(1)}%` : ""}</span></div>` +
          `<canvas class="cmp-bp-cv"></canvas>` +
          attrHtml +
          `<div class="cmp-bp-subbar"></div>` +
          `<div class="cmp-bp-foot">${tight ? `<span class="${tight.marginPct! < 0 ? "gate-fail" : tight.marginPct! < 15 ? "audit-warn-txt" : "gate-pass"}">min ${tight.marginPct! >= 0 ? "+" : ""}${tight.marginPct!.toFixed(1)}%</span>` : ""}${isDom ? `<span class="cmp-dom-tag">dominated</span>` : ""}<button class="audit-act-link cmp-open-draft">Open Schematic →</button></div>`;

        if (bSym && subTotals[ci] > 0) {
          const barWrap = bp.querySelector<HTMLElement>(".cmp-bp-subbar")!;
          const { bar, total } = buildCompactSubBar(state, sn, kObj, bSym, bInfo.unit, maxSubTot);
          barWrap.append(el("div", "cmp-subbar-lbl", `${bSym} · ${fmtValUnit(total, bInfo.unit)}`), bar);
        }
        bp.querySelectorAll<HTMLElement>("[data-attr-card]").forEach((row) => {
          row.onclick = (e) => {
            e.stopPropagation();
            const cid = row.dataset.attrCard;
            state.commit([{ op: "setActiveCases", caseIds: [col.caseId] }]);
            onOpenDraft();
            if (cid) state.selectCard(cid, true);
          };
        });
        bp.querySelector<HTMLButtonElement>(".cmp-open-draft")!.onclick = (e) => {
          e.stopPropagation();
          state.commit([{ op: "setActiveCases", caseIds: [col.caseId] }]);
          onOpenDraft();
        };
        const cv = bp.querySelector<HTMLCanvasElement>(".cmp-bp-cv")!;
        const sk = skCard ? sn.cards[skCard.id]?.sketch : null;
        if (sk) {
          requestAnimationFrame(() => {
            const dpr = window.devicePixelRatio || 1;
            const cw = Math.max(180, cv.clientWidth || 260);
            const ch = 128;
            cv.width = cw * dpr;
            cv.height = ch * dpr;
            const c2 = cv.getContext("2d")!;
            c2.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawSketchPreview(c2, cw, ch, sk, state.theme);
          });
        }
        bpGrid.appendChild(bp);
      }
    });

    if (compareBrush.size > 0) {
      const bClr = el("button", "audit-act-link", `Reset Filters (${compareBrush.size})`);
      bClr.onclick = () => {
        compareBrush.clear();
        state.brushedOutCaseIds.clear();
        onRebuild();
        state.scheduleDraw();
      };
      leg.appendChild(bClr);
    }
    if (state.diffCasePair) {
      const bDiff = el("button", "insp-chip active", "1-vs-1 Diff ×");
      bDiff.onclick = () => {
        state.diffCasePair = null;
        onRebuild();
        state.scheduleDraw();
        state.fitCameraToCards();
      };
      leg.appendChild(bDiff);
    }

    // Parallel Coordinates SVG with ±3σ whiskers, live hover value callouts & draggable brush handles
    const W = 680;
    const H = 196;
    const padL = 56;
    const padR = 56;
    const padT = 28;
    const padB = 22;
    const innerH = H - padT - padB;
    const axX = (ai: number) => (axes.length === 1 ? W / 2 : padL + (ai / (axes.length - 1)) * (W - padL - padR));
    const axY = (a: AxisSpec, v: number) => {
      const t = clamp((v - a.min) / Math.max(1e-12, a.max - a.min), 0, 1);
      return padT + (a.invert ? t : 1 - t) * innerH;
    };
    const yToVal = (a: AxisSpec, y: number) => {
      const t = clamp((y - padT) / innerH, 0, 1);
      return a.min + (a.invert ? t : 1 - t) * (a.max - a.min);
    };

    let pcSvg = `<svg class="cmp-svg cmp-pc-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">`;
    axes.forEach((a, ai) => {
      const x = axX(ai);
      const thr = compareBrush.get(a.key);
      if (a.isGate) {
        const y0 = axY(a, 0);
        pcSvg += `<rect x="${x - 16}" y="${y0}" width="32" height="${Math.max(0, padT + innerH - y0)}" fill="rgba(239,68,68,0.10)"/>`;
        pcSvg += `<line x1="${x - 16}" y1="${y0}" x2="${x + 16}" y2="${y0}" stroke="var(--fail)" stroke-width="1.2" stroke-dasharray="3 2"/>`;
      }
      if (thr !== undefined) {
        const yb = axY(a, thr);
        pcSvg += `<rect x="${x - 14}" y="${yb}" width="28" height="${Math.max(0, padT + innerH - yb)}" fill="rgba(245,158,11,0.14)"/>`;
      }
      pcSvg += `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + innerH}" stroke="var(--border)" stroke-width="1"/>`;
      pcSvg += `<text x="${x}" y="14" text-anchor="middle" class="cmp-ax-lbl">${escapeHtml(a.label)}</text>`;
      const topVal = a.isGate ? `+${Math.round(a.max)}%` : a.invert ? fmtNumShort(a.min) : fmtNumShort(a.max);
      const botVal = a.isGate ? `${Math.round(a.min)}%` : a.invert ? fmtNumShort(a.max) : fmtNumShort(a.min);
      pcSvg += `<text x="${x}" y="${padT - 3}" text-anchor="middle" class="cmp-ax-tick">${escapeHtml(topVal)}</text>`;
      pcSvg += `<text x="${x}" y="${padT + innerH + 12}" text-anchor="middle" class="cmp-ax-tick">${escapeHtml(botVal)}</text>`;
    });

    m.columns.forEach((col, ci) => {
      const color = PALETTE[ci % PALETTE.length];
      const isAct = col.caseId === activeId;
      const isOut = state.brushedOutCaseIds.has(col.caseId);
      const pts: Array<{ x: number; y: number; yLo: number; yHi: number; hasStd: boolean; valTxt: string; lbl: string }> = [];
      axes.forEach((a, ai) => {
        if (!Number.isFinite(a.vals[ci])) return;
        const v = a.vals[ci];
        const sd = a.stds[ci];
        pts.push({
          x: axX(ai),
          y: axY(a, v),
          yLo: axY(a, v - sd),
          yHi: axY(a, v + sd),
          hasStd: sd > 0,
          valTxt: a.fmts[ci],
          lbl: `${col.name} · ${a.label}: ${a.fmts[ci]}${sd > 0 ? ` (±3σ ${fmtNumShort(sd)})` : ""}`,
        });
      });
      if (pts.length < 2) return;
      const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      pcSvg += `<g class="cmp-series${isAct ? " is-act" : ""}${isOut ? " is-out" : ""}" data-ci="${ci}" data-case-id="${escapeHtml(col.caseId)}">`;
      pcSvg += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${isAct ? 2.5 : 1.7}" stroke-linejoin="round" stroke-linecap="round"/>`;
      for (const p of pts) {
        if (p.hasStd) {
          pcSvg += `<line x1="${p.x.toFixed(1)}" y1="${p.yLo.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${p.yHi.toFixed(1)}" stroke="${color}" stroke-width="1.3" opacity="0.72"/>`;
          pcSvg += `<line x1="${(p.x - 3.5).toFixed(1)}" y1="${p.yLo.toFixed(1)}" x2="${(p.x + 3.5).toFixed(1)}" y2="${p.yLo.toFixed(1)}" stroke="${color}" stroke-width="1.1" opacity="0.72"/>`;
          pcSvg += `<line x1="${(p.x - 3.5).toFixed(1)}" y1="${p.yHi.toFixed(1)}" x2="${(p.x + 3.5).toFixed(1)}" y2="${p.yHi.toFixed(1)}" stroke="${color}" stroke-width="1.1" opacity="0.72"/>`;
        }
        pcSvg += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isAct ? 3.8 : 3}" fill="${color}" stroke="var(--bg)" stroke-width="1.2"><title>${escapeHtml(p.lbl)}</title></circle>`;
        const pillW = Math.max(30, p.valTxt.length * 5.6 + 8);
        pcSvg += `<g class="cmp-callout"><rect x="${(p.x - pillW / 2).toFixed(1)}" y="${(p.y - 18).toFixed(1)}" width="${pillW.toFixed(1)}" height="13" rx="3" fill="var(--surface-solid)" stroke="${color}" stroke-width="0.9"/><text x="${p.x.toFixed(1)}" y="${(p.y - 9.5).toFixed(1)}" text-anchor="middle" class="cmp-callout-txt">${escapeHtml(p.valTxt)}</text></g>`;
      }
      pcSvg += `</g>`;
    });

    axes.forEach((a, ai) => {
      const x = axX(ai);
      const thr = compareBrush.get(a.key);
      const yb = thr !== undefined ? axY(a, thr) : padT + innerH;
      pcSvg += `<g class="cmp-brush-handle${thr !== undefined ? " is-set" : ""}" data-ai="${ai}"><line x1="${x - 12}" y1="${yb}" x2="${x + 12}" y2="${yb}" stroke="${thr !== undefined ? "var(--warn, #f59e0b)" : "var(--muted)"}" stroke-width="2.4" stroke-linecap="round"/><rect x="${x - 16}" y="${yb - 7}" width="32" height="14" fill="transparent"><title>Drag up/down to filter architectures on ${escapeHtml(a.label)}</title></rect></g>`;
    });
    pcSvg += `</svg>`;

    // Right: Margin / Objective Polar Envelope SVG
    const polarAxes = axes.filter((a) => a.isGate).length >= 3 ? axes.filter((a) => a.isGate) : axes.slice(0, 6);
    const PW = 240;
    const PH = 196;
    const cx = PW / 2;
    const cy = PH / 2 + 4;
    const R = 64;
    let polSvg = `<svg class="cmp-svg cmp-pol-svg" viewBox="0 0 ${PW} ${PH}" preserveAspectRatio="xMidYMid meet">`;
    for (const frac of [0.33, 0.66, 1.0]) polSvg += `<circle cx="${cx}" cy="${cy}" r="${(R * frac).toFixed(1)}" fill="none" stroke="var(--border-subtle)" stroke-width="1"/>`;
    if (polarAxes.every((a) => a.isGate)) {
      const zeroR = R * clamp((0 - polarAxes[0].min) / Math.max(1e-12, polarAxes[0].max - polarAxes[0].min), 0.12, 0.5);
      polSvg += `<circle cx="${cx}" cy="${cy}" r="${zeroR.toFixed(1)}" fill="rgba(239,68,68,0.08)" stroke="var(--fail)" stroke-width="1.1" stroke-dasharray="3 2"/>`;
    }
    polarAxes.forEach((a, ai) => {
      const ang = -Math.PI / 2 + (ai / polarAxes.length) * Math.PI * 2;
      const x2 = cx + Math.cos(ang) * R;
      const y2 = cy + Math.sin(ang) * R;
      const lx = cx + Math.cos(ang) * (R + 14);
      const ly = cy + Math.sin(ang) * (R + 11);
      polSvg += `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="var(--border-subtle)" stroke-width="1"/>`;
      polSvg += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" class="cmp-ax-tick">${escapeHtml(a.label.split(/\s+/)[0])}</text>`;
    });
    m.columns.forEach((col, ci) => {
      const color = PALETTE[ci % PALETTE.length];
      const isAct = col.caseId === activeId;
      const isOut = state.brushedOutCaseIds.has(col.caseId);
      const pPts = polarAxes.map((a, ai) => {
        const ang = -Math.PI / 2 + (ai / polarAxes.length) * Math.PI * 2;
        const rawT = Number.isFinite(a.vals[ci]) ? clamp((a.vals[ci] - a.min) / Math.max(1e-12, a.max - a.min), 0.08, 1) : 0.08;
        const r = R * (a.invert ? 1 - rawT + 0.08 : rawT);
        return `${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`;
      });
      polSvg += `<g class="cmp-series${isAct ? " is-act" : ""}${isOut ? " is-out" : ""}" data-ci="${ci}" data-case-id="${escapeHtml(col.caseId)}"><polygon points="${pPts.join(" ")}" fill="${color}" fill-opacity="${isAct ? 0.2 : 0.09}" stroke="${color}" stroke-width="${isAct ? 2.1 : 1.3}"><title>${escapeHtml(col.name)}</title></polygon></g>`;
    });
    polSvg += `</svg>`;

    charts.innerHTML = pcSvg + polSvg;
    charts.querySelectorAll<SVGElement>(".cmp-series").forEach((g) => {
      g.onmouseenter = () => setHover(Number(g.dataset.ci));
      g.onmouseleave = () => setHover(null);
      g.onclick = (e) => {
        if (g.dataset.caseId) onCasePick(g.dataset.caseId, (e as MouseEvent).shiftKey);
      };
    });
    const pcEl = charts.querySelector<SVGSVGElement>(".cmp-pc-svg");
    charts.querySelectorAll<SVGGElement>(".cmp-brush-handle").forEach((bh) => {
      bh.onpointerdown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const ai = Number(bh.dataset.ai);
        const a = axes[ai];
        if (!a || !pcEl) return;
        bh.setPointerCapture(e.pointerId);
        const applyY = (clientY: number) => {
          const r = pcEl.getBoundingClientRect();
          const svgY = ((clientY - r.top) / Math.max(1, r.height)) * H;
          if (svgY >= padT + innerH - 3) compareBrush.delete(a.key);
          else compareBrush.set(a.key, yToVal(a, svgY));
          onRebuild();
          state.scheduleDraw();
        };
        const onMove = (ev: PointerEvent) => applyY(ev.clientY);
        const onUp = () => {
          bh.removeEventListener("pointermove", onMove);
          bh.removeEventListener("pointerup", onUp);
        };
        bh.addEventListener("pointermove", onMove);
        bh.addEventListener("pointerup", onUp);
      };
    });

    if (bpGrid.childElementCount) wrap.appendChild(bpGrid);

    // Live Cross-Architecture "What-If" Bar + 1-Click HTML PDR Export
    const bar = el("div", "cmp-whatif-bar");
    if (whatIfParams.length) {
      const curKey = whatIfState?.key ?? whatIfParams[0].key;
      const curPct = whatIfState?.scalePct ?? 0;
      const lbl = el("span", "cmp-whatif-lbl", "What-If Stress");
      const sel = document.createElement("select");
      sel.className = "cmp-whatif-sel";
      for (const p of whatIfParams) {
        const opt = document.createElement("option");
        opt.value = p.key;
        opt.textContent = `${p.label} (${fmtNumShort(p.baseVal)}${p.unit ? ` ${p.unit}` : ""})`;
        if (p.key === curKey) opt.selected = true;
        sel.appendChild(opt);
      }
      const slider = document.createElement("input");
      slider.type = "range";
      slider.className = "cmp-whatif-range";
      slider.min = "-40";
      slider.max = "40";
      slider.step = "1";
      slider.value = String(curPct);
      const readout = el("span", `cmp-whatif-val${curPct !== 0 ? " is-active" : ""}`, curPct === 0 ? "Nominal" : `${curPct > 0 ? "+" : ""}${curPct}%`);
      sel.onchange = () => {
        whatIfState = { key: sel.value, scalePct: curPct };
        onRebuild();
      };
      slider.oninput = () => {
        const v = Number(slider.value);
        whatIfState = v === 0 ? null : { key: sel.value, scalePct: v };
        onRebuild();
      };
      bar.append(lbl, sel, slider, readout);
      if (curPct !== 0) {
        const bRst = el("button", "audit-act-link", "Reset");
        bRst.onclick = () => {
          whatIfState = null;
          onRebuild();
        };
        bar.appendChild(bRst);
      }
    }
    const bExp = el("button", "audit-act-link cmp-export-btn", "Export PDR (.html)");
    bExp.title = "Download self-contained offline HTML Design Review report";
    bar.appendChild(bExp);

    wrap.append(bar, leg, charts);
    body.appendChild(wrap);
  }

  // 4. Full numeric matrix below
  const baseRows = m.rows
    .map(
      (r) =>
        `<tr${r.kind === "rollup" ? ' class="rollup-row"' : ""}><td>${escapeHtml(r.label)}</td>${r.cells
          .map(
            (c) =>
              `<td class="num-col">${escapeHtml(cleanFmt(c.formatted))}${c.deltaPct != null && Math.abs(c.deltaPct) > 0.05 ? `<span class="delta-neutral">${c.deltaPct > 0 ? "+" : ""}${c.deltaPct.toFixed(1)}%</span>` : ""}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("");
  const tbl = el("table", "compare-table");
  tbl.innerHTML = `<thead><tr><th>Metric</th>${hdrs}</tr></thead><tbody>${baseRows}</tbody>`;
  tbl.querySelectorAll<HTMLElement>("th[data-case-id]").forEach((th) => {
    th.onclick = () => {
      if (th.dataset.caseId) state.commit([{ op: "setActiveCases", caseIds: [th.dataset.caseId] }]);
    };
  });
  body.appendChild(tbl);
  const expBtn = body.querySelector<HTMLButtonElement>(".cmp-export-btn");
  const wrapEl = body.querySelector<HTMLElement>(".cmp-viz-wrap");
  if (expBtn && wrapEl) {
    expBtn.onclick = () =>
      exportCompareHtmlReport(
        state,
        wrapEl,
        tbl,
        activeWhatIfParam && whatIfState?.scalePct ? { label: activeWhatIfParam.label, scalePct: whatIfState.scalePct } : null,
      );
  }
}
