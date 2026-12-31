import type { CaseOverlayPreview } from "../engine/client.ts";
import type {
  AdversarialStressResult,
  CalibrateResult,
  CalibrateTarget,
  EvaluatedSnapshot,
  FeasibleMap2DResult,
  ParetoCandidate,
  ParetoResult,
  StressScenario,
  StressScenarioKind,
} from "../engine/generated/index.ts";
import { escapeHtml, makeCase, uniqueCaseId, type AppState } from "../state.ts";
import { formatScaledUnit, parseAnyQuantity } from "../viewport/mathFormat.ts";
import { LITERAL_SCRUB_RE } from "../viewport/renderer.ts";
import type { HudController } from "./hud.ts";

export type ExploreTab = "pareto" | "map2d" | "stress" | "calibrate";

export interface ParetoController {
  open: (tab?: ExploreTab) => void;
  close: () => void;
  toggle: () => void;
  previewIndex: (idx: number) => void;
}

let activeExplorer: ParetoController | null = null;
export function openExploreDrawer(tab: ExploreTab = "pareto"): void { activeExplorer?.open(tab); }

const STRESS_BADGE: Record<StressScenarioKind, { text: string; cls: string }> = {
  toleranceCorner: { text: "WCCA", cls: "wcca" },
  nMinusOne: { text: "N-1", cls: "n1" },
  singleCardFault: { text: "SPOF", cls: "spof" },
  combinedExtreme: { text: "EXTREME", cls: "extreme" },
};

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const shortName = (name: string): string => name.split(" ").slice(0, 2).join(" ");
const fmtNum = (v: number, sig = 3): string => (Number.isFinite(v) ? Number(v.toPrecision(sig)).toString() : "0");
const fmtPct = (v: number): string => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${Math.round(v)}%` : "—");
const fmtValUnit = (v: number, u: string, sig = 3): string => (u && u !== "1" ? `${fmtNum(v, sig)} ${u}` : fmtNum(v, sig));
const fmtCompact = (v: number): string => {
  if (!Number.isFinite(v)) return "0";
  const a = Math.abs(v);
  return a >= 1e9 ? `${fmtNum(v / 1e9)}G` : a >= 1e6 ? `${fmtNum(v / 1e6)}M` : a >= 1e4 ? `${fmtNum(v / 1e3)}k` : a > 0 && a < 1e-3 ? v.toExponential(1) : fmtNum(v);
};
const fmtDisplayValUnit = (v: number, u: string): string => {
  if (!u || u === "1") return fmtCompact(v);
  const parsed = /^[A-Za-z]+$/.test(u) ? parseAnyQuantity(`${v} ${u}`) : null;
  return parsed ? formatScaledUnit(parsed.value, parsed.baseUnit) : `${fmtCompact(v)} ${u}`;
};
const lerp = (a: number, b: number, t: number): number => Math.round(a + (b - a) * clamp(t, 0, 1));
const rgbLerp = (c1: [number, number, number], c2: [number, number, number], t: number): string =>
  `rgb(${lerp(c1[0], c2[0], t)},${lerp(c1[1], c2[1], t)},${lerp(c1[2], c2[2], t)})`;
const marginRgb = (m: number): string =>
  m <= -10 ? "rgb(165,28,36)"
  : m < 0 ? rgbLerp([165, 28, 36], [220, 72, 54], (m + 10) / 10)
  : m <= 5 ? rgbLerp([217, 138, 20], [114, 184, 74], m / 5)
  : m < 10 ? rgbLerp([114, 184, 74], [20, 160, 92], (m - 5) / 5)
  : "rgb(16,148,86)";
const selectOpts = (items: Array<[string, string]>, selected: string): string =>
  items.map(([v, lbl]) => `<option value="${escapeHtml(v)}"${v === selected ? " selected" : ""}>${escapeHtml(lbl)}</option>`).join("");

export function initParetoExplorer(state: AppState, hud: HudController): ParetoController {
  const panel = document.getElementById("pareto-popover")!;
  let activeTab: ExploreTab = "pareto";
  let savedSnap: EvaluatedSnapshot | null = null;
  let currentResult: ParetoResult | null = null;
  let activeObjective: string | undefined;
  let selectedCandidate: ParetoCandidate | null = null;
  let mapResult: FeasibleMap2DResult | null = null;
  let mapXKey: string | undefined;
  let mapYKey: string | undefined;
  let mapPoint: { x: number; y: number; xi: number; yi: number } | null = null;
  let stressResult: AdversarialStressResult | null = null;
  let selectedScenario: StressScenario | null = null;
  let calTargets: CalibrateTarget[] = [];
  let calSelectedKey: string | undefined;
  let calResult: CalibrateResult | null = null;

  const activeCases = (): string[] | undefined => {
    const cases = (savedSnap ?? state.snap).activeCases;
    return cases.length > 0 ? cases : undefined;
  };
  const joinBrief = (title: string, lines: Array<string | false | null | undefined>, goal: string): string =>
    [`# ${title} (${state.doc.id})`, ...lines.filter(Boolean), `\n## Goal\n${goal}`].join("\n");

  function clearPreview(): void {
    state.previewMutedCards = null;
    if (!savedSnap) return;
    state.snap = savedSnap; state.baselineSnap = null; state.deltaFadeUntil = 0; savedSnap = null;
    hud.renderHud(); state.scheduleDraw();
  }

  function previewOverlay(overlay: ParetoCandidate | CaseOverlayPreview): void {
    if (!savedSnap) { savedSnap = state.snap; state.baselineSnap = savedSnap; }
    state.deltaFadeUntil = 0;
    state.snap = state.engine.previewCaseOverlay(overlay);
    state.previewMutedCards = overlay.mutedCards?.length ? new Set(overlay.mutedCards) : null;
    hud.renderHud(); state.scheduleDraw();
  }

  function adoptOverlay(name: string, prefix: string, overlay: CaseOverlayPreview): void {
    savedSnap = null; state.baselineSnap = null; state.previewMutedCards = null;
    const id = uniqueCaseId(state.doc, prefix);
    const kase = { ...makeCase(id, name, overlay.overrides ?? {}), status: "proposed" as const, author: "explore", tabSelections: overlay.tabSelections ?? {}, mutedCards: overlay.mutedCards ?? [], activeCounts: overlay.activeCounts ?? {} };
    state.commit([{ op: "upsertCase", case: kase }, { op: "setActiveCases", caseIds: [id] }], `Adopt Case: ${name}`);
    close(); state.showToast(`Adopted Case: ${name}`);
  }

  async function copyBrief(text: string, label: string): Promise<void> {
    try { await navigator.clipboard.writeText(text); state.showToast(`Copied ${label} to clipboard`); }
    catch { state.showToast(`${label} ready (clipboard unavailable)`); }
  }

  const footerHtml = (prefix: string, disabled: boolean, briefTitle: string) =>
    `<div class="pareto-actions"><button id="${prefix}-adopt" class="hud-btn primary-btn"${disabled ? " disabled" : ""}>Adopt as Case</button><button id="${prefix}-brief" class="hud-btn" title="${briefTitle}">Copy Agent Brief</button></div>`;

  function bindExploreFooter(prefix: string, onAdopt: () => void, onBrief: () => void): HTMLButtonElement {
    const adoptBtn = panel.querySelector<HTMLButtonElement>(`#${prefix}-adopt`)!;
    adoptBtn.addEventListener("click", onAdopt);
    panel.querySelector(`#${prefix}-brief`)?.addEventListener("click", onBrief);
    return adoptBtn;
  }

  function bindCardList<T>(
    selector: string,
    attr: string,
    items: T[],
    adoptBtn: HTMLButtonElement | null,
    onSelect: (item: T, rerender: boolean) => void,
  ): void {
    panel.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      const idx = Number(el.getAttribute(attr)), item = items[idx];
      if (!item) return;
      el.addEventListener("mouseenter", () => {
        onSelect(item, false);
        panel.querySelectorAll(selector).forEach((n) => n.classList.toggle("active", Number(n.getAttribute(attr)) === idx));
        if (adoptBtn) adoptBtn.disabled = false;
      });
      el.addEventListener("click", () => onSelect(item, true));
    });
  }

  function renderShell(title: string, subtitleHtml: string, bodyHtml: string): void {
    const tabBtn = (id: ExploreTab, lbl: string) =>
      `<button class="seg-btn${activeTab === id ? " active" : ""}" data-tab="${id}">${lbl}</button>`;
    panel.innerHTML = `
      <div class="pareto-head">
        <div><div class="pareto-title">${title}</div><div class="pareto-sub">${subtitleHtml}</div></div>
        <button id="pareto-close" class="hud-btn icon-btn" title="Close" aria-label="Close">
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="seg-group explore-tabs" role="tablist">${tabBtn("pareto", "Frontier")}${tabBtn("map2d", "2D Map")}${tabBtn("stress", "Stress")}${tabBtn("calibrate", "Calibrate")}</div>
      ${bodyHtml}`;
    panel.querySelector("#pareto-close")?.addEventListener("click", close);
    panel.querySelectorAll<HTMLButtonElement>(".explore-tabs [data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.tab as ExploreTab;
        if (next && next !== activeTab) switchTab(next);
      });
    });
  }

  // ── TAB 1: PARETO FRONTIER ───────────────────────────────────────────────

  function buildParetoBrief(res: ParetoResult): string {
    const failing = Object.values(state.snap.cards)
      .flatMap((ce) => ce.gates.filter((g) => !g.pass).map((g) => `- ${state.doc.cards[ce.cardId]?.name ?? ce.cardId}: margin ${g.marginPct?.toFixed(0) ?? "?"}%`))
      .slice(0, 8).join("\n");
    const drivers = res.shadowPrices.map((d) => `- ${d.cardName}.${d.symbol} (${d.impactPct}% leverage on ${d.bindingGate})`).join("\n");
    const frontier = res.frontier.slice(0, 5)
      .map((c) => `- [${c.archetype ?? "Point"}] ${c.summary}: ${res.objectiveSymbol}=${c.objectiveFormatted}, ${c.passingGates}/${c.totalGates} gates, worst margin ${c.worstMarginPct}%`).join("\n");
    return joinBrief(
      "Manifold Trade-Space Brief",
      [
        `Objective: minimize ${res.objectiveSymbol} (${res.objectiveUnit || "scalar"}) vs. maximize worst gate margin.`,
        `Baseline: ${res.baseline.objectiveFormatted}, ${res.baseline.passingGates}/${res.baseline.totalGates} gates, worst margin ${res.baseline.worstMarginPct}%.`,
        `\n## Failing Constraints\n${failing || "None"}`,
        `\n## Shadow-Price Drivers (Top Leverage)\n${drivers || "None"}`,
        `\n## Current Pareto Frontier (${res.evaluatedCount} evaluated)\n${frontier}`,
      ],
      `Use \`manifold mcp\` (\`explore { action: "pareto" }\` and \`prepare_edit\`) to propose a frontier-breaking topology or Case overlay that improves margin without exceeding the ${res.objectiveSymbol} budget.`,
    );
  }

  function renderPareto(res: ParetoResult): void {
    if (Object.keys(state.doc.cards).length === 0) {
      renderShell("Pareto Trade Explorer", "No cards in workspace", `<div class="explore-empty">Add cards with equations and gates to explore the Pareto trade-space frontier.</div>`);
      return;
    }
    const pts = res.frontier, allPts = [res.baseline, ...pts];
    const objs = allPts.map((p) => p.objectiveValue), margins = allPts.map((p) => p.worstMarginPct);
    const minRaw = Math.min(...objs), maxRaw = Math.max(...objs);
    const scaleO = Math.max(Math.abs(minRaw), Math.abs(maxRaw), 1e-30);
    const isDegenerate = Math.abs(maxRaw - minRaw) <= scaleO * 1e-9;
    const padO = isDegenerate ? Math.max(Math.abs(minRaw) * 0.05, scaleO * 0.05, 1e-12) : (maxRaw - minRaw) * 0.12;
    const minO = minRaw - padO, maxO = maxRaw + padO;
    const minG = Math.min(-80, ...margins) - 8, maxG = Math.max(25, ...margins) + 8;

    const W = 288, H = 122, padL = 32, padR = 12, padT = 10, padB = 22;
    const sx = (v: number) => padL + ((v - minO) / Math.max(1e-30, maxO - minO)) * (W - padL - padR);
    const sy = (g: number) => H - padB - ((g - minG) / Math.max(1, maxG - minG)) * (H - padT - padB);
    const zeroY = sy(0), bx = sx(res.baseline.objectiveValue), by = sy(res.baseline.worstMarginPct);
    const polyPts = pts.map((p) => `${sx(p.objectiveValue).toFixed(1)},${sy(p.worstMarginPct).toFixed(1)}`).join(" ");
    const unitSuffix = res.objectiveUnit && res.objectiveUnit !== "1" ? ` ${res.objectiveUnit}` : "";
    let minLabel = pts[0]?.objectiveFormatted ?? res.baseline.objectiveFormatted;
    let maxLabel = pts[pts.length - 1]?.objectiveFormatted ?? res.baseline.objectiveFormatted;
    if (isDegenerate || minLabel === maxLabel) { minLabel = `${fmtNum(minO)}${unitSuffix}`; maxLabel = `${fmtNum(maxO)}${unitSuffix}`; }

    const archetypes = pts.filter((p) => p.archetype);
    const displayCards = archetypes.length > 0 ? archetypes : pts.slice(0, 3);
    const objOpts = selectOpts(res.availableObjectives.map((sym) => [sym, sym]), res.objectiveSymbol);

    renderShell(
      "Pareto Trade Explorer",
      `${res.evaluatedCount} configs · minimize <select id="pareto-obj" class="pareto-obj-select">${objOpts}</select>`,
      `<div class="pareto-chart-wrap">
        <svg class="pareto-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
          <rect x="${padL}" y="${padT}" width="${W - padL - padR}" height="${Math.max(0, zeroY - padT)}" fill="var(--pass-bg)" opacity="0.45"/>
          <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="var(--pass)" stroke-width="1" stroke-dasharray="3 3" opacity="0.7"/>
          <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--border)" stroke-width="1"/>
          <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="var(--border)" stroke-width="1"/>
          <text x="${padL - 4}" y="${zeroY.toFixed(1)}" text-anchor="end" dominant-baseline="middle" class="pareto-axis">0%</text>
          <text x="${padL - 4}" y="${H - padB}" text-anchor="end" dominant-baseline="middle" class="pareto-axis">${Math.round(minG)}%</text>
          <text x="${padL}" y="${H - 6}" text-anchor="start" class="pareto-axis">${escapeHtml(minLabel)}</text>
          <text x="${W - padR}" y="${H - 6}" text-anchor="end" class="pareto-axis">${escapeHtml(maxLabel)}</text>
          ${pts.length > 1 ? `<polyline points="${polyPts}" fill="none" stroke="var(--accent)" stroke-width="1.6" opacity="0.8"/>` : ""}
          <path d="M${bx.toFixed(1)} ${(by - 4.5).toFixed(1)} L${(bx + 4.5).toFixed(1)} ${by.toFixed(1)} L${bx.toFixed(1)} ${(by + 4.5).toFixed(1)} L${(bx - 4.5).toFixed(1)} ${by.toFixed(1)} Z" fill="var(--fail)" stroke="var(--surface-solid)" stroke-width="1"/>
          ${pts.map((p, i) => {
            const isSel = selectedCandidate?.id === p.id;
            return `<circle class="pareto-dot${isSel ? " active" : ""}" data-idx="${i}" cx="${sx(p.objectiveValue).toFixed(1)}" cy="${sy(p.worstMarginPct).toFixed(1)}" r="${isSel ? 5.5 : 4}" fill="${p.passingGates === p.totalGates ? "var(--pass)" : "var(--accent)"}" stroke="var(--surface-solid)" stroke-width="1.4"/>`;
          }).join("")}
        </svg>
      </div>
      <div class="pareto-archetypes">
        ${displayCards.map((c) => {
          const isSel = selectedCandidate?.id === c.id;
          return `<button class="pareto-card${isSel ? " active" : ""}" data-idx="${pts.indexOf(c)}">
            <div class="pareto-card-top"><span class="pareto-arch">${escapeHtml(c.archetype ?? "Frontier")}</span><span class="pareto-gates ${c.passingGates === c.totalGates ? "pass" : "fail"}">${c.passingGates}/${c.totalGates} · ${fmtPct(c.worstMarginPct)}</span></div>
            <div class="pareto-card-bot"><span class="pareto-desc">${escapeHtml(c.summary)}</span><span class="pareto-mass">${escapeHtml(c.objectiveFormatted)}</span></div>
          </button>`;
        }).join("")}
      </div>
      ${res.shadowPrices.length > 0 ? `<div class="pareto-drivers"><div class="theme-section-label">Shadow-Price Leverage</div>${res.shadowPrices.slice(0, 3).map((d) => `<div class="pareto-driver-row"><span>${escapeHtml(shortName(d.cardName))} · <code>${escapeHtml(d.symbol)}</code></span><span class="pareto-driver-pct">${d.impactPct.toFixed(0)}%</span></div>`).join("")}</div>` : ""}
      ${footerHtml("pareto", !selectedCandidate, "Copy structured mission brief for MCP agent")}`,
    );

    panel.querySelector("#pareto-obj")?.addEventListener("change", (ev) => {
      activeObjective = (ev.target as HTMLSelectElement).value;
      clearPreview(); loadActiveTab();
    });
    const adoptBtn = bindExploreFooter(
      "pareto",
      () => {
        if (!selectedCandidate) return;
        const name = selectedCandidate.archetype ? `${selectedCandidate.archetype.split(" ")[0]}: ${selectedCandidate.summary}` : selectedCandidate.summary;
        adoptOverlay(name, "pareto", selectedCandidate);
      },
      () => copyBrief(buildParetoBrief(res), "Agent Trade Brief"),
    );
    bindCardList(".pareto-dot, .pareto-card", "data-idx", pts, adoptBtn, (cand, rerender) => {
      selectedCandidate = cand; previewOverlay(cand);
      if (rerender) renderPareto(res);
    });
  }

  // ── TAB 2: 2D FEASIBLE REGION MAP ────────────────────────────────────────

  function map2DOverlay(res: FeasibleMap2DResult, xVal: number, yVal: number): CaseOverlayPreview {
    const xv = fmtValUnit(xVal, res.xUnit, 5), yv = fmtValUnit(yVal, res.yUnit, 5);
    return {
      summary: `${res.xSymbol}=${xv}, ${res.ySymbol}=${yv}`,
      overrides: { [`${res.xCardId}.${res.xSymbol}`]: xv, [`${res.yCardId}.${res.ySymbol}`]: yv },
    };
  }

  function buildMap2DBrief(res: FeasibleMap2DResult): string {
    const feasible = res.passingGates.filter((p) => p === res.totalGates).length, total = res.passingGates.length || 1;
    const cellIdx = mapPoint ? mapPoint.yi * res.resolution + mapPoint.xi : -1;
    const gate = cellIdx >= 0 && res.bindingGateIndex[cellIdx] >= 0 ? res.gates[res.bindingGateIndex[cellIdx]] : null;
    return joinBrief(
      "Manifold 2D Feasible Region Brief",
      [
        `X: ${res.xCardName}.${res.xSymbol} [${fmtValUnit(res.xValues[0] ?? 0, res.xUnit)} .. ${fmtValUnit(res.xValues[res.xValues.length - 1] ?? 0, res.xUnit)}] (current ${fmtValUnit(res.xCurrent, res.xUnit)})`,
        `Y: ${res.yCardName}.${res.ySymbol} [${fmtValUnit(res.yValues[0] ?? 0, res.yUnit)} .. ${fmtValUnit(res.yValues[res.yValues.length - 1] ?? 0, res.yUnit)}] (current ${fmtValUnit(res.yCurrent, res.yUnit)})`,
        `Feasible: ${feasible}/${total} cells (${Math.round((feasible / total) * 100)}%) passing all ${res.totalGates} gates.`,
        mapPoint && `Point: ${res.xSymbol}=${fmtValUnit(mapPoint.x, res.xUnit)}, ${res.ySymbol}=${fmtValUnit(mapPoint.y, res.yUnit)} -> worst margin ${fmtPct(res.worstMarginPct[cellIdx] ?? 0)}${gate ? ` (binding: ${gate.cardName} · ${gate.raw})` : ""}.`,
      ],
      `Use \`manifold mcp\` (\`explore { action: "feasible_map_2d" }\` and \`prepare_edit\`) to widen the feasible envelope or shift the operating point into positive margin.`,
    );
  }

  function ensembleAxisBand(cardId: string, sym: string): [number, number] | null {
    const snap0 = savedSnap ?? state.snap;
    const val = snap0.cards[cardId]?.symbols[sym]?.value;
    if (!val || val.kind !== "ensemble" || !Number.isFinite(val.min) || !Number.isFinite(val.max) || val.max <= val.min) return null;
    const card = state.doc.cards[cardId];
    const scaleBy = card?.model?.symbols[sym]?.scaleBy ?? "none";
    let div = 1;
    if (scaleBy === "installedCount") div = Math.max(1, card?.count ?? 1);
    else if (scaleBy === "activeCount") {
      let ac = card?.activeCount ?? card?.count ?? 1;
      for (const cid of snap0.activeCases) {
        const ov = state.doc.cases.find((k) => k.id === cid)?.activeCounts[cardId];
        if (ov !== undefined) ac = ov;
      }
      div = Math.max(1, ac);
    }
    return [val.min / div, val.max / div];
  }

  function drawMap2DCanvas(canvas: HTMLCanvasElement, res: FeasibleMap2DResult): void {
    const W = 296, H = 170, padL = 34, padR = 8, padT = 8, padB = 22;
    const pw = W - padL - padR, ph = H - padT - padB, n = res.resolution, cw = pw / n, ch = ph / n;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    for (let yi = 0; yi < n; yi++) {
      const yTop = padT + (n - 1 - yi) * ch;
      for (let xi = 0; xi < n; xi++) {
        ctx.fillStyle = marginRgb(res.worstMarginPct[yi * n + xi] ?? 0);
        ctx.fillRect(padL + xi * cw, yTop, Math.ceil(cw + 0.5), Math.ceil(ch + 0.5));
      }
    }

    const wallSums = new Map<number, { sx: number; sy: number; count: number }>();
    const addWall = (failIdx: number, mx: number, my: number) => {
      const gi = res.bindingGateIndex[failIdx] ?? -1;
      if (gi < 0 || !res.gates[gi]) return;
      const cur = wallSums.get(gi);
      if (cur) { cur.sx += mx; cur.sy += my; cur.count++; } else wallSums.set(gi, { sx: mx, sy: my, count: 1 });
    };

    ctx.strokeStyle = "rgba(255,255,255,0.92)"; ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let yi = 0; yi < n; yi++) {
      const yTop = padT + (n - 1 - yi) * ch;
      for (let xi = 0; xi < n; xi++) {
        const idxA = yi * n + xi, pass = (res.worstMarginPct[idxA] ?? 0) >= 0;
        if (xi + 1 < n && ((res.worstMarginPct[idxA + 1] ?? 0) >= 0) !== pass) {
          const ex = padL + (xi + 1) * cw;
          ctx.moveTo(ex, yTop); ctx.lineTo(ex, yTop + ch);
          addWall(pass ? idxA + 1 : idxA, ex, yTop + ch * 0.5);
        }
        if (yi + 1 < n && ((res.worstMarginPct[(yi + 1) * n + xi] ?? 0) >= 0) !== pass) {
          const ex = padL + xi * cw;
          ctx.moveTo(ex, yTop); ctx.lineTo(ex + cw, yTop);
          addWall(pass ? (yi + 1) * n + xi : idxA, ex + cw * 0.5, yTop);
        }
      }
    }
    ctx.stroke();

    const style = getComputedStyle(document.documentElement);
    const monoFont = style.getPropertyValue("--font-mono").trim() || '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace';
    ctx.strokeStyle = style.getPropertyValue("--border").trim() || "rgba(148,163,184,0.35)"; ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);

    const xLo = res.xValues[0] ?? 0, xHi = res.xValues[n - 1] ?? 1, yLo = res.yValues[0] ?? 0, yHi = res.yValues[n - 1] ?? 1;
    const toPxX = (v: number) => padL + ((v - xLo) / Math.max(1e-30, Math.abs(xHi - xLo))) * pw;
    const toPxY = (v: number) => padT + (1 - (v - yLo) / Math.max(1e-30, Math.abs(yHi - yLo))) * ph;

    ctx.fillStyle = style.getPropertyValue("--muted").trim() || "#94a3b8";
    ctx.font = `9px ${monoFont}`;
    ctx.textBaseline = "middle"; ctx.textAlign = "right";
    ctx.fillText(fmtCompact(yHi), padL - 4, padT + 4);
    ctx.fillText(fmtCompact(yLo), padL - 4, padT + ph - 3);
    ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
    ctx.fillText(fmtDisplayValUnit(xLo, res.xUnit), padL, H - 6);
    ctx.textAlign = "right";
    ctx.fillText(fmtDisplayValUnit(xHi, res.xUnit), padL + pw, H - 6);

    // Labeled 0% constraint walls (top 3 longest distinct failing-side boundaries)
    const topWalls = [...wallSums.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 3);
    if (topWalls.length > 0) {
      const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
      ctx.save();
      ctx.font = `600 10px ${monoFont}`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      for (const [gi, acc] of topWalls) {
        const raw = res.gates[gi].raw.trim();
        const lbl = raw.length > 16 ? `${raw.slice(0, 15)}…` : raw;
        const bw = ctx.measureText(lbl).width + 8, bh = 14;
        const bx = clamp(acc.sx / acc.count - bw * 0.5, padL + 3, padL + pw - bw - 3);
        let by = clamp(acc.sy / acc.count - bh * 0.5, padT + 3, padT + ph - bh - 3);
        const collides = (y0: number) => placed.some((p) => bx < p.x + p.w + 2 && bx + bw + 2 > p.x && y0 < p.y + p.h + 2 && y0 + bh + 2 > p.y);
        if (collides(by)) {
          const down = Math.min(padT + ph - bh - 3, by + bh + 3), up = Math.max(padT + 3, by - bh - 3);
          by = !collides(down) ? down : !collides(up) ? up : by;
        }
        if (collides(by)) continue;
        placed.push({ x: bx, y: by, w: bw, h: bh });
        ctx.fillStyle = "rgba(15,23,42,0.86)"; ctx.strokeStyle = "rgba(255,255,255,0.28)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#f8fafc"; ctx.fillText(lbl, bx + 4, by + bh * 0.5 + 0.5);
      }
      ctx.restore();
    }

    const cx0 = toPxX(res.xCurrent), cy0 = toPxY(res.yCurrent);
    ctx.save();
    // ± Tolerance Box around operating point when X or Y carries Ensemble uncertainty
    const xBand = ensembleAxisBand(res.xCardId, res.xSymbol), yBand = ensembleAxisBand(res.yCardId, res.ySymbol);
    if (xBand || yBand) {
      const rx0 = clamp(xBand ? toPxX(xBand[0]) : cx0 - 4, padL, padL + pw);
      const rx1 = clamp(xBand ? toPxX(xBand[1]) : cx0 + 4, padL, padL + pw);
      const ry0 = clamp(yBand ? toPxY(yBand[1]) : cy0 - 4, padT, padT + ph);
      const ry1 = clamp(yBand ? toPxY(yBand[0]) : cy0 + 4, padT, padT + ph);
      const rw = Math.max(2, rx1 - rx0), rh = Math.max(2, ry1 - ry0);
      ctx.fillStyle = "rgba(245,158,11,0.14)"; ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 1.4; ctx.setLineDash([3, 2]);
      ctx.fillRect(rx0, ry0, rw, rh); ctx.strokeRect(rx0, ry0, rw, rh);
      ctx.setLineDash([]);
    }

    ctx.fillStyle = "rgba(15,23,42,0.75)"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx0, cy0 - 5); ctx.lineTo(cx0 + 5, cy0); ctx.lineTo(cx0, cy0 + 5); ctx.lineTo(cx0 - 5, cy0); ctx.closePath(); ctx.fill(); ctx.stroke();

    const px = mapPoint ? toPxX(mapPoint.x) : cx0, py = mapPoint ? toPxY(mapPoint.y) : cy0;
    ctx.strokeStyle = "rgba(255,255,255,0.65)"; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(padL + pw, py); ctx.moveTo(px, padT); ctx.lineTo(px, padT + ph); ctx.stroke();
    ctx.setLineDash([]);
    if (mapPoint) {
      ctx.fillStyle = "#fff"; ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function renderMap2D(res: FeasibleMap2DResult): void {
    const feasible = res.passingGates.filter((p) => p === res.totalGates).length;
    const pct = res.passingGates.length ? Math.round((feasible / res.passingGates.length) * 100) : 0;
    const curXKey = `${res.xCardId}::${res.xSymbol}`, curYKey = `${res.yCardId}::${res.ySymbol}`;
    const knobEntries: Array<[string, string]> = res.availableKnobs.map((k) => [`${k.cardId}::${k.symbol}`, `${k.symbol} · ${shortName(k.cardName)}`]);
    const hasGrid = res.resolution > 0 && res.worstMarginPct.length === res.resolution * res.resolution && res.totalGates > 0;
    const emptySub = res.availableKnobs.length < 2 ? "Need ≥ 2 tunable scalar knobs" : res.totalGates === 0 ? "Need ≥ 1 inequality gate" : "Unable to build 2D grid";
    const emptyMsg = res.availableKnobs.length < 2
      ? "Add at least two unlocked scalar parameters to map a 2D feasible region."
      : "Add at least one inequality gate to map feasible margins.";

    renderShell(
      "2D Feasible Region Map",
      hasGrid ? `${res.resolution}×${res.resolution} grid · ${pct}% feasible · 0% iso-contour` : emptySub,
      hasGrid
        ? `<div class="map2d-controls">
            <label class="map2d-axis-pick"><span>X</span><select id="map2d-x" class="pareto-obj-select">${selectOpts(knobEntries, curXKey)}</select></label>
            <label class="map2d-axis-pick"><span>Y</span><select id="map2d-y" class="pareto-obj-select">${selectOpts(knobEntries, curYKey)}</select></label>
          </div>
          <div class="pareto-chart-wrap"><canvas id="map2d-canvas" class="map2d-canvas" width="296" height="170"></canvas></div>
          <div id="map2d-readout" class="map2d-readout"></div>
          ${footerHtml("map2d", !mapPoint, "Copy 2D feasible map brief for MCP agent")}`
        : `<div class="explore-empty">${emptyMsg}</div>`,
    );
    if (!hasGrid) return;

    const canvas = panel.querySelector<HTMLCanvasElement>("#map2d-canvas")!;
    const readout = panel.querySelector<HTMLElement>("#map2d-readout")!;
    const adoptBtn = bindExploreFooter(
      "map2d",
      () => { if (!mapPoint) return; const ov = map2DOverlay(res, mapPoint.x, mapPoint.y); adoptOverlay(`Map: ${ov.summary}`, "map2d", ov); },
      () => copyBrief(buildMap2DBrief(res), "2D Map Agent Brief"),
    );

    const updateReadout = () => {
      const n = res.resolution;
      const xVal = mapPoint ? mapPoint.x : res.xCurrent, yVal = mapPoint ? mapPoint.y : res.yCurrent;
      const xi = mapPoint ? mapPoint.xi : clamp(Math.round(((xVal - res.xValues[0]) / Math.max(1e-30, res.xValues[n - 1] - res.xValues[0])) * (n - 1)), 0, n - 1);
      const yi = mapPoint ? mapPoint.yi : clamp(Math.round(((yVal - res.yValues[0]) / Math.max(1e-30, res.yValues[n - 1] - res.yValues[0])) * (n - 1)), 0, n - 1);
      const idx = yi * n + xi, m = res.worstMarginPct[idx] ?? 0, gIdx = res.bindingGateIndex[idx] ?? -1;
      const gate = gIdx >= 0 ? res.gates[gIdx] : null;
      readout.innerHTML = `<div class="map2d-readout-row"><span>${escapeHtml(res.xSymbol)}=<b>${escapeHtml(fmtDisplayValUnit(xVal, res.xUnit))}</b> · ${escapeHtml(res.ySymbol)}=<b>${escapeHtml(fmtDisplayValUnit(yVal, res.yUnit))}</b></span><span class="pareto-gates ${m >= 0 ? "pass" : "fail"}">${fmtPct(m)}</span></div><div class="map2d-binding">${gate ? `Binding: ${escapeHtml(gate.cardName)} · ${escapeHtml(gate.raw)}` : "Drag map to morph design live"}</div>`;
    };
    drawMap2DCanvas(canvas, res);
    updateReadout();

    const pickFromEvent = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect(), n = res.resolution;
      const tx = clamp((((ev.clientX - rect.left) / Math.max(1, rect.width)) * 296 - 34) / 254, 0, 1);
      const ty = clamp(1 - (((ev.clientY - rect.top) / Math.max(1, rect.height)) * 170 - 8) / 140, 0, 1);
      const x = (res.xValues[0] ?? 0) + tx * ((res.xValues[n - 1] ?? 1) - (res.xValues[0] ?? 0));
      const y = (res.yValues[0] ?? 0) + ty * ((res.yValues[n - 1] ?? 1) - (res.yValues[0] ?? 0));
      mapPoint = { x, y, xi: Math.round(tx * (n - 1)), yi: Math.round(ty * (n - 1)) };
      adoptBtn.disabled = false;
      previewOverlay(map2DOverlay(res, x, y));
      drawMap2DCanvas(canvas, res);
      updateReadout();
    };

    let dragging = false;
    canvas.addEventListener("pointerdown", (ev) => { dragging = true; canvas.setPointerCapture(ev.pointerId); pickFromEvent(ev); });
    canvas.addEventListener("pointermove", (ev) => { if (dragging) pickFromEvent(ev); });
    canvas.addEventListener("pointerup", (ev) => { dragging = false; canvas.releasePointerCapture(ev.pointerId); });

    const onAxisChange = (axis: "x" | "y", val: string) => {
      if (axis === "x") { if (val === curYKey) mapYKey = curXKey; mapXKey = val; }
      else { if (val === curXKey) mapXKey = curYKey; mapYKey = val; }
      mapPoint = null; clearPreview(); loadActiveTab();
    };
    panel.querySelector("#map2d-x")?.addEventListener("change", (ev) => onAxisChange("x", (ev.target as HTMLSelectElement).value));
    panel.querySelector("#map2d-y")?.addEventListener("change", (ev) => onAxisChange("y", (ev.target as HTMLSelectElement).value));
  }

  // ── TAB 3: ADVERSARIAL STRESS TEST ───────────────────────────────────────

  const scenarioOverlay = (s: StressScenario): CaseOverlayPreview => ({
    summary: s.summary, overrides: s.overrides, activeCounts: s.activeCounts, mutedCards: s.mutedCards,
  });

  function buildStressBrief(res: AdversarialStressResult): string {
    const sel = selectedScenario;
    const rows = res.scenarios.slice(0, 5)
      .map((s) => `- [${STRESS_BADGE[s.kind].text}] ${s.label}: ${fmtPct(s.worstMarginBeforePct)} -> ${fmtPct(s.worstMarginAfterPct)} (${s.afterPassingGates}/${s.totalGates} gates${s.addedErrors ? `, +${s.addedErrors} err` : ""}) · ${s.culprits.slice(0, 3).join("; ")}`)
      .join("\n");
    return joinBrief(
      "Manifold Adversarial Stress Brief",
      [
        `Baseline: ${res.baselinePassingGates}/${res.totalGates} gates, worst margin ${fmtPct(res.baselineWorstMarginPct)}.`,
        sel && `\n## Selected Corner\n[${STRESS_BADGE[sel.kind].text}] ${sel.label}: ${fmtPct(sel.worstMarginBeforePct)} -> ${fmtPct(sel.worstMarginAfterPct)} (${sel.afterPassingGates}/${sel.totalGates} gates${sel.addedErrors ? `, +${sel.addedErrors} errors` : ""})\n${sel.culprits.map((c) => `- ${c}`).join("\n")}`,
        `\n## Top Ranked Stress Scenarios\n${rows || "None"}`,
      ],
      `Use \`manifold mcp\` (\`explore { action: "adversarial_stress" }\` and \`prepare_edit\`) to harden the design against the selected adversarial corner without regressing nominal margins.`,
    );
  }

  function renderStress(res: AdversarialStressResult): void {
    const listHtml = res.scenarios.length
      ? `<div class="stress-list">${res.scenarios.map((s, i) => {
          const badge = STRESS_BADGE[s.kind], isSel = selectedScenario?.id === s.id;
          const failCls = s.afterPassingGates < s.totalGates || s.addedErrors > 0 ? "fail" : "pass";
          const afterMargin = s.totalGates === 0 && s.addedErrors > 0 ? "ERR" : fmtPct(s.worstMarginAfterPct);
          const culprits = s.culprits.slice(0, 3).map((c) => `<span class="stress-culprit">${escapeHtml(c)}</span>`).join("");
          return `<button class="pareto-card stress-card${isSel ? " active" : ""}" data-sidx="${i}">
            <div class="pareto-card-top"><span class="stress-title-wrap"><span class="stress-badge ${badge.cls}">${badge.text}</span><span class="pareto-arch">${escapeHtml(s.label)}</span></span><span class="pareto-gates ${failCls}">${fmtPct(s.worstMarginBeforePct)} → ${afterMargin}</span></div>
            <div class="pareto-card-bot"><span class="pareto-desc">${escapeHtml(s.summary)}</span><span class="pareto-gates ${failCls}">${s.afterPassingGates}/${s.totalGates}${s.addedErrors ? ` · +${s.addedErrors} err` : ""}</span></div>
            ${culprits ? `<div class="stress-culprits">${culprits}</div>` : ""}
          </button>`;
        }).join("")}</div>`
      : `<div class="explore-empty">No adversarial failure corners found for the active design.</div>`;

    renderShell(
      "Adversarial Stress Test",
      `${res.baselinePassingGates}/${res.totalGates} gates · ${fmtPct(res.baselineWorstMarginPct)} baseline · ${res.scenarios.length} corners`,
      `${listHtml}${footerHtml("stress", !selectedScenario, "Copy adversarial hardening brief for MCP agent")}`,
    );

    const adoptBtn = bindExploreFooter(
      "stress",
      () => { if (selectedScenario) adoptOverlay(`${STRESS_BADGE[selectedScenario.kind].text}: ${selectedScenario.label}`, "stress", scenarioOverlay(selectedScenario)); },
      () => copyBrief(buildStressBrief(res), "Stress Agent Brief"),
    );
    bindCardList(".stress-card", "data-sidx", res.scenarios, adoptBtn, (scen, rerender) => {
      selectedScenario = scen; previewOverlay(scenarioOverlay(scen));
      if (rerender) renderStress(res);
    });
  }

  // ── TAB 4: BENCH CALIBRATION ─────────────────────────────────────────────

  interface CalOutputOpt { cardId: string; cardName: string; symbol: string; formatted: string; }

  function listCalibrateOutputs(): CalOutputOpt[] {
    const snap0 = savedSnap ?? state.snap, derived: CalOutputOpt[] = [], fallback: CalOutputOpt[] = [];
    for (const ce of Object.values(snap0.cards)) {
      const card = state.doc.cards[ce.cardId];
      if (!card || card.muted || !card.model) continue;
      const tab = card.model.tabs.find((t) => t.id === (ce.activeTab ?? card.model?.activeTab)) ?? card.model.tabs[0];
      const literalSyms = new Set((tab?.lines ?? []).map((l) => l.match(LITERAL_SCRUB_RE)?.[1]).filter(Boolean));
      const bound = new Set(ce.boundSymbols);
      for (const [sym, se] of Object.entries(ce.symbols)) {
        if (se.error || (se.value.kind !== "scalar" && se.value.kind !== "ensemble") || bound.has(sym)) continue;
        const formatted = se.value.kind === "ensemble" ? fmtValUnit(se.value.nominal, se.value.unit) : se.formatted;
        (literalSyms.has(sym) ? fallback : derived).push({ cardId: card.id, cardName: card.name, symbol: sym, formatted });
      }
    }
    return (derived.length > 0 ? derived : fallback).sort((a, b) => a.cardName.localeCompare(b.cardName) || a.symbol.localeCompare(b.symbol));
  }

  function buildCalibrateBrief(targets: CalibrateTarget[], res: CalibrateResult | null): string {
    const rows = res?.residuals.map((r) => `- ${r.cardName}.${r.symbol}: measured ${r.measuredFormatted}, fitted ${r.afterFormatted} (err ${r.errorAfterPct.toFixed(1)}%)`).join("\n");
    const adjs = res?.adjustments.map((a) => `- ${a.cardName}.${a.symbol}: ${a.beforeFormatted} -> ${a.afterFormatted} (${fmtPct(a.deltaPct)})`).join("\n");
    return joinBrief(
      "Manifold Bench Calibration Brief",
      [
        res ? `Fit: RMSE ${res.rmseBeforePct.toFixed(1)}% -> ${res.rmseAfterPct.toFixed(1)}%, R^2=${res.rSquared.toFixed(3)} (${res.converged ? "converged" : `${res.iterations} iter`}).` : `Targets: ${targets.length} bench measurements.`,
        rows && `\n## Residuals\n${rows}`,
        adjs && `\n## Fitted Parameters\n${adjs}`,
        `\n## MCP Command\n\`\`\`json\nexplore ${JSON.stringify({ action: "calibrate", targets })}\n\`\`\``,
      ],
      `Use \`manifold mcp\` (\`explore { action: "calibrate", targets: [...] }\` and \`prepare_edit\`) to verify or refine the calibrated parameters against bench telemetry.`,
    );
  }

  function renderCalibrate(): void {
    const opts = listCalibrateOutputs();
    if (opts.length === 0) {
      renderShell("Calibrate to Bench", "No evaluable outputs in workspace", `<div class="explore-empty">Add cards with equations to calibrate model parameters against bench measurements.</div>`);
      return;
    }
    const selOpt = opts.find((o) => `${o.cardId}::${o.symbol}` === calSelectedKey) ?? opts[0];
    calSelectedKey = `${selOpt.cardId}::${selOpt.symbol}`;
    const selectHtml = selectOpts(opts.map((o) => [`${o.cardId}::${o.symbol}`, `${shortName(o.cardName)} · ${o.symbol}`]), calSelectedKey);

    const targetsHtml = calTargets.length > 0
      ? `<div class="cal-targets">${calTargets.map((t, i) => `<div class="cal-row cal-target"><span class="cal-label">${escapeHtml(shortName(state.doc.cards[t.cardId]?.name ?? t.cardId))} · <code>${escapeHtml(t.symbol)}</code></span><span class="cal-val">${escapeHtml(t.measured)}</span><button class="cal-rm" data-rm="${i}" title="Remove target" aria-label="Remove target">×</button></div>`).join("")}</div>`
      : `<div class="explore-empty">Add 1+ measured bench outputs, then click Fit to Bench.</div>`;

    const calSection = (title: string, rows: string[]) =>
      rows.length > 0 ? `<div class="cal-section"><div class="theme-section-label">${title}</div>${rows.join("")}</div>` : "";
    const calRow = (cardName: string, sym: string, valHtml: string, badgeHtml: string) =>
      `<div class="cal-row"><span class="cal-label">${escapeHtml(shortName(cardName))} · <code>${escapeHtml(sym)}</code></span><span class="cal-val">${valHtml}</span>${badgeHtml}</div>`;

    const hasOverrides = Boolean(calResult && Object.keys(calResult.overrides).length > 0);
    const resHtml = calResult
      ? `<div class="cal-metrics">
          <span>RMSE: <b>${calResult.rmseBeforePct.toFixed(1)}% → ${calResult.rmseAfterPct.toFixed(1)}%</b></span>
          <span>R² = <b>${Number.isFinite(calResult.rSquared) ? calResult.rSquared.toFixed(2) : "—"}</b></span>
          <span class="pareto-gates ${calResult.converged ? "pass" : "fail"}">${calResult.converged ? "FIT" : `${calResult.iterations}it`}</span>
        </div>
        ${calSection("Residuals", calResult.residuals.map((r) => calRow(r.cardName, r.symbol, `${escapeHtml(r.measuredFormatted)} vs ${escapeHtml(r.afterFormatted)}`, `<span class="pareto-gates ${Math.abs(r.errorAfterPct) <= 2 ? "pass" : "fail"}">${r.errorAfterPct.toFixed(1)}%</span>`)))}
        ${calSection("Adjusted Parameters", calResult.adjustments.map((a) => calRow(a.cardName, a.symbol, `${escapeHtml(a.beforeFormatted)} → ${escapeHtml(a.afterFormatted)}`, `<span class="pareto-driver-pct">${fmtPct(a.deltaPct)}</span>`)))}`
      : "";

    renderShell(
      "Calibrate to Bench",
      `${calTargets.length} target${calTargets.length === 1 ? "" : "s"} · Levenberg-Marquardt fit`,
      `<div class="cal-add">
        <select id="cal-sym" class="pareto-obj-select">${selectHtml}</select>
        <input id="cal-val" class="cal-input" type="text" placeholder="${escapeHtml(selOpt.formatted)}" aria-label="Measured bench value" />
        <button id="cal-add-btn" class="hud-btn">+ Add</button>
      </div>
      ${targetsHtml}
      <button id="cal-fit" class="hud-btn primary-btn cal-fit-btn"${calTargets.length === 0 ? " disabled" : ""}>Fit to Bench</button>
      ${resHtml}
      ${footerHtml("cal", !hasOverrides, "Copy bench calibration brief for MCP agent")}`,
    );

    const symSel = panel.querySelector<HTMLSelectElement>("#cal-sym")!;
    const valInp = panel.querySelector<HTMLInputElement>("#cal-val")!;
    symSel.addEventListener("change", () => {
      calSelectedKey = symSel.value;
      const hit = opts.find((o) => `${o.cardId}::${o.symbol}` === calSelectedKey);
      if (hit) valInp.placeholder = hit.formatted;
    });
    const addTarget = () => {
      const measured = valInp.value.trim();
      if (!measured) { valInp.focus(); return; }
      const [cardId, symbol] = symSel.value.split("::");
      if (!cardId || !symbol) return;
      calTargets.push({ cardId, symbol, measured, operatingOverrides: {} });
      calResult = null; clearPreview(); renderCalibrate();
    };
    panel.querySelector("#cal-add-btn")?.addEventListener("click", addTarget);
    valInp.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); addTarget(); } });
    panel.querySelectorAll<HTMLButtonElement>(".cal-rm").forEach((btn) => {
      btn.addEventListener("click", () => { calTargets.splice(Number(btn.dataset.rm), 1); calResult = null; clearPreview(); renderCalibrate(); });
    });
    panel.querySelector("#cal-fit")?.addEventListener("click", () => {
      if (calTargets.length === 0) return;
      const res = state.engine.calibrate({ targets: calTargets, caseIds: activeCases() });
      calResult = res;
      if (Object.keys(res.overrides).length > 0) previewOverlay({ summary: "Bench Calibration", overrides: res.overrides });
      else if (res.residuals.length === 0) state.showToast("Could not parse measured bench value(s)");
      renderCalibrate();
    });
    bindExploreFooter(
      "cal",
      () => { if (calResult && Object.keys(calResult.overrides).length > 0) adoptOverlay("Calibrated (Bench)", "cal", { summary: "Bench Calibration", overrides: calResult.overrides }); },
      () => copyBrief(buildCalibrateBrief(calTargets, calResult), "Calibration Agent Brief"),
    );
  }

  // ── LIFECYCLE ────────────────────────────────────────────────────────────

  function loadActiveTab(): void {
    const cases = activeCases();
    if (activeTab === "pareto") {
      currentResult = state.engine.paretoExplore(cases, activeObjective);
      state.shadowPrices = new Map(currentResult.shadowPrices.map((d) => [d.cardId, d.impactPct]));
      selectedCandidate = currentResult.frontier[0] ?? null;
      renderPareto(currentResult);
    } else if (activeTab === "map2d") {
      const [xCardId, xSymbol] = mapXKey ? mapXKey.split("::") : [undefined, undefined];
      const [yCardId, ySymbol] = mapYKey ? mapYKey.split("::") : [undefined, undefined];
      mapResult = state.engine.feasibleMap2D({ xCardId, xSymbol, yCardId, ySymbol, resolution: 21, caseIds: cases });
      state.shadowPrices = new Map(mapResult.availableKnobs.map((d) => [d.cardId, d.impactPct]));
      mapPoint = null;
      renderMap2D(mapResult);
    } else if (activeTab === "stress") {
      stressResult = state.engine.adversarialStress(cases);
      state.shadowPrices = null;
      selectedScenario = stressResult.scenarios[0] ?? null;
      renderStress(stressResult);
    } else {
      state.shadowPrices = null;
      if (calResult && Object.keys(calResult.overrides).length > 0) previewOverlay({ summary: "Bench Calibration", overrides: calResult.overrides });
      renderCalibrate();
    }
    state.scheduleDraw();
  }

  function switchTab(tab: ExploreTab): void { clearPreview(); activeTab = tab; loadActiveTab(); }

  function open(tab?: ExploreTab): void {
    state.cancelBackSolvePreview(); clearPreview(); state.closeAllPopovers();
    if (tab) activeTab = tab;
    loadActiveTab();
    panel.classList.remove("hidden");
    state.fitCameraToCards();
    state.scheduleDraw();
  }

  function close(): void {
    const wasOpen = !panel.classList.contains("hidden");
    panel.classList.add("hidden");
    const hadShadow = state.shadowPrices !== null;
    state.shadowPrices = null;
    clearPreview();
    if (wasOpen || hadShadow) state.scheduleDraw();
  }

  function toggle(): void { if (panel.classList.contains("hidden")) open(); else close(); }

  function previewIndex(idx: number): void {
    if (!currentResult || activeTab !== "pareto") open("pareto");
    const cand = currentResult?.frontier[idx];
    if (cand && currentResult) { selectedCandidate = cand; previewOverlay(cand); renderPareto(currentResult); }
  }

  state.onCloseExplore = close;
  const controller: ParetoController = { open, close, toggle, previewIndex };
  activeExplorer = controller;
  return controller;
}
