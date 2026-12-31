import type { CaseOverlayPreview } from "../engine/client.ts";
import type {
  AdversarialStressResult, CalibrateResult, CalibrateTarget, Document, EvaluatedSnapshot,
  FeasibleMap2DResult, ParetoCandidate, ParetoResult, StressScenario, StressScenarioKind,
} from "../engine/generated/index.ts";
import { activeCaseStack, escapeHtml, makeCard, makeCase, uniqueCaseId, type AppState } from "../state.ts";
import { clamp, fmtDisplayValUnit, fmtNum, fmtValUnit } from "../viewport/mathFormat.ts";
import { LITERAL_SCRUB_RE } from "../viewport/renderer.ts";
import { MAP2D_PAD, drawMap2DCanvas, map2DOverlay } from "../viewport/viewCards.ts";
import type { HudController } from "./hud.ts";

export type ExploreTab = "pareto" | "map2d" | "stress" | "calibrate";

export interface ParetoController {
  open: (tab?: ExploreTab) => void; close: () => void; toggle: () => void;
  previewIndex: (idx: number) => void; loadBenchTargets: (targets: CalibrateTarget[], autoFit?: boolean) => void;
}

let activeExplorer: ParetoController | null = null;
export function openExploreDrawer(tab: ExploreTab = "pareto"): void { activeExplorer?.open(tab); }
export function loadBenchTargets(targets: CalibrateTarget[], autoFit = true): void { activeExplorer?.loadBenchTargets(targets, autoFit); }

function splitCsvRow(line: string): string[] {
  const cols: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\"") { if (q && line[i + 1] === "\"") { cur += "\""; i++; } else q = !q; }
    else if (ch === "," && !q) { cols.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  return [...cols, cur.trim()];
}

export function parseBenchCsv(text: string, doc: Document): CalibrateTarget[] | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (lines.length < 2) return null;
  const hdr = splitCsvRow(lines[0]).map((h) => h.toLowerCase());
  const measIdx = hdr.indexOf("measured"), cardIdx = hdr.indexOf("card"), symIdx = hdr.indexOf("symbol"), targetIdx = hdr.indexOf("target"), unitIdx = hdr.indexOf("unit");
  const hasCardSym = cardIdx >= 0 && symIdx >= 0 && measIdx >= 0;
  if (!hasCardSym && !(targetIdx >= 0 && measIdx >= 0)) return null;
  const byName = new Map(Object.values(doc.cards).map((c) => [c.name.trim().toLowerCase(), c.id]));
  const targets: CalibrateTarget[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvRow(lines[i]);
    let rawCard = "", symbol = "";
    if (hasCardSym) { rawCard = cols[cardIdx] ?? ""; symbol = (cols[symIdx] ?? "").trim(); }
    else {
      const raw = (cols[targetIdx] ?? "").trim(), dot = raw.lastIndexOf(".");
      if (dot <= 0 || dot >= raw.length - 1) continue;
      rawCard = raw.slice(0, dot); symbol = raw.slice(dot + 1).trim();
    }
    const k = rawCard.trim(), cardId = k ? (doc.cards[k] ? k : byName.get(k.toLowerCase()) ?? null) : null;
    const measRaw = (cols[measIdx] ?? "").trim();
    if (!cardId || !symbol || !measRaw) continue;
    const unitRaw = unitIdx >= 0 ? (cols[unitIdx] ?? "").trim() : "";
    const measured = unitRaw && /^[+-]?[\d.]+(?:e[+-]?\d+)?$/i.test(measRaw) ? `${measRaw} ${unitRaw}` : measRaw;
    targets.push({ cardId, symbol, measured, operatingOverrides: {} });
  }
  return targets.length > 0 ? targets : null;
}

const STRESS_BADGE: Record<StressScenarioKind, { text: string; cls: string }> = {
  toleranceCorner: { text: "WCCA", cls: "wcca" }, nMinusOne: { text: "N-1", cls: "n1" },
  singleCardFault: { text: "SPOF", cls: "spof" }, combinedExtreme: { text: "EXTREME", cls: "extreme" },
};

const shortName = (name: string): string => name.split(" ").slice(0, 2).join(" ");
const fmtPct = (v: number): string => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${Math.round(v)}%` : "—");
const selectOpts = (items: Array<[string, string]>, selected: string): string =>
  items.map(([v, lbl]) => `<option value="${escapeHtml(v)}"${v === selected ? " selected" : ""}>${escapeHtml(lbl)}</option>`).join("");

export function initParetoExplorer(state: AppState, hud: HudController): ParetoController {
  const panel = document.getElementById("pareto-popover")!;
  let activeTab: ExploreTab = "pareto";
  let savedSnap: EvaluatedSnapshot | null = null;
  let currentResult: ParetoResult | null = null, activeObjective: string | undefined, maximizeObjective = false;
  let selectedCandidate: ParetoCandidate | null = null, selectedScenario: StressScenario | null = null;
  let mapXKey: string | undefined, mapYKey: string | undefined;
  let mapPoint: { x: number; y: number; xi: number; yi: number } | null = null;
  let calTargets: CalibrateTarget[] = [], calSelectedKey: string | undefined, calResult: CalibrateResult | null = null;

  const activeCases = (): string[] | undefined => activeCaseStack(state);
  const joinBrief = (title: string, lines: Array<string | false | null | undefined>, goal: string): string =>
    [`# ${title} (${state.doc.id})`, ...lines.filter(Boolean), `\n## Goal\n${goal}`].join("\n");

  function clearPreview(): void {
    state.previewMutedCards = null;
    const hadResiduals = state.benchResiduals.size > 0;
    if (hadResiduals) state.benchResiduals.clear();
    if (!savedSnap) {
      if (hadResiduals) state.scheduleDraw();
      return;
    }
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
        `Objective: ${maximizeObjective ? "maximize" : "minimize"} ${res.objectiveSymbol} (${res.objectiveUnit || "scalar"}) vs. maximize worst gate margin.`,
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
    if ((savedSnap ?? state.snap).totalGates === 0 && res.baseline.totalGates === 0) {
      renderShell("Pareto Trade Explorer", "No requirement gates", `<div class="explore-empty">Add a requirement gate (e.g. T_j &lt;= 125 degC) to map feasibility margins.</div>`);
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
    const sortedByObj = [...pts].sort((a, b) => a.objectiveValue - b.objectiveValue);
    const polyPts = sortedByObj.map((p) => `${sx(p.objectiveValue).toFixed(1)},${sy(p.worstMarginPct).toFixed(1)}`).join(" ");
    const unitSuffix = res.objectiveUnit && res.objectiveUnit !== "1" ? ` ${res.objectiveUnit}` : "";
    let minLabel = sortedByObj[0]?.objectiveFormatted ?? res.baseline.objectiveFormatted;
    let maxLabel = sortedByObj[sortedByObj.length - 1]?.objectiveFormatted ?? res.baseline.objectiveFormatted;
    if (isDegenerate || minLabel === maxLabel) { minLabel = `${fmtNum(minO)}${unitSuffix}`; maxLabel = `${fmtNum(maxO)}${unitSuffix}`; }

    const archetypes = pts.filter((p) => p.archetype);
    const displayCards = archetypes.length > 0 ? archetypes : pts.slice(0, 3);
    const objOpts = selectOpts(res.availableObjectives.map((sym) => [sym, sym]), res.objectiveSymbol);

    renderShell(
      "Pareto Trade Explorer",
      `${res.evaluatedCount} configs · <button id="pareto-dir-toggle" class="hud-btn pareto-dir-btn" title="Toggle minimize / maximize objective">${maximizeObjective ? "Max" : "Min"}</button> <select id="pareto-obj" class="pareto-obj-select">${objOpts}</select>`,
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

    panel.querySelector("#pareto-dir-toggle")?.addEventListener("click", () => {
      maximizeObjective = !maximizeObjective;
      clearPreview(); loadActiveTab();
    });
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

  const MAP2D_W = 296, MAP2D_H = 170;

  function renderMap2DCanvas(canvas: HTMLCanvasElement, res: FeasibleMap2DResult): void {
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(MAP2D_W * dpr) || canvas.height !== Math.round(MAP2D_H * dpr)) {
      canvas.width = Math.round(MAP2D_W * dpr); canvas.height = Math.round(MAP2D_H * dpr);
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMap2DCanvas(ctx, MAP2D_W, MAP2D_H, res, { doc: state.doc, snap: savedSnap ?? state.snap, theme: state.theme, cursorX: mapPoint?.x, cursorY: mapPoint?.y, showCrosshair: true });
  }

  function pinMap2DToCanvas(res: FeasibleMap2DResult): void {
    clearPreview();
    const cards = Object.values(state.doc.cards);
    const x = cards.length ? Math.max(...cards.map((c) => c.bounds.x + c.bounds.width)) + 48 : 80;
    const y = cards.length ? Math.min(...cards.map((c) => c.bounds.y)) : 80;
    const card = {
      ...makeCard("", `2D Map: ${res.xSymbol} × ${res.ySymbol}`, { x, y, width: 324, height: 228 }, null, {
        tags: ["view"],
        visual: { type: "view" as const, viewKind: { kind: "feasibleMap2D" as const, xCard: res.xCardId, xSymbol: res.xSymbol, yCard: res.yCardId, ySymbol: res.ySymbol } },
      }),
      model: null,
    };
    const createdId = state.commit([{ op: "addCard", alias: "pinned_map2d", card }], `Pin 2D Map (${res.xSymbol} × ${res.ySymbol})`).aliases["pinned_map2d"];
    if (createdId) state.selectCard(createdId, false);
    state.showToast("Pinned live 2D Feasible Map to canvas");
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
      : "Add a requirement gate (e.g. T_j <= 125 degC) to map feasibility margins.";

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
          <button id="map2d-pin" class="hud-btn map2d-pin-btn" title="Pin live 2D Feasible Map View card to canvas">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 2.5h5l-.8 4 2.3 2v1.5H4V8.5l2.3-2-.8-4ZM8 10v4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
            Pin to Canvas
          </button>
          ${footerHtml("map2d", !mapPoint, "Copy 2D feasible map brief for MCP agent")}`
        : `<div class="explore-empty">${emptyMsg}</div>`,
    );
    if (!hasGrid) return;

    const canvas = panel.querySelector<HTMLCanvasElement>("#map2d-canvas")!;
    const readout = panel.querySelector<HTMLElement>("#map2d-readout")!;
    panel.querySelector("#map2d-pin")?.addEventListener("click", () => pinMap2DToCanvas(res));
    const adoptBtn = bindExploreFooter(
      "map2d",
      () => { if (!mapPoint) return; const ov = map2DOverlay(res, mapPoint.x, mapPoint.y); adoptOverlay(`Map: ${ov.summary}`, "map2d", ov); },
      () => copyBrief(buildMap2DBrief(res), "2D Map Agent Brief"),
    );

    const n = res.resolution, xLo = res.xValues[0] ?? 0, xHi = res.xValues[n - 1] ?? 1, yLo = res.yValues[0] ?? 0, yHi = res.yValues[n - 1] ?? 1;
    const updateReadout = () => {
      const xVal = mapPoint ? mapPoint.x : res.xCurrent, yVal = mapPoint ? mapPoint.y : res.yCurrent;
      const xi = mapPoint ? mapPoint.xi : clamp(Math.round(((xVal - xLo) / Math.max(1e-30, xHi - xLo)) * (n - 1)), 0, n - 1);
      const yi = mapPoint ? mapPoint.yi : clamp(Math.round(((yVal - yLo) / Math.max(1e-30, yHi - yLo)) * (n - 1)), 0, n - 1);
      const idx = yi * n + xi, m = res.worstMarginPct[idx] ?? 0, gIdx = res.bindingGateIndex[idx] ?? -1;
      const gate = gIdx >= 0 ? res.gates[gIdx] : null;
      readout.innerHTML = `<div class="map2d-readout-row"><span>${escapeHtml(res.xSymbol)}=<b>${escapeHtml(fmtDisplayValUnit(xVal, res.xUnit))}</b> · ${escapeHtml(res.ySymbol)}=<b>${escapeHtml(fmtDisplayValUnit(yVal, res.yUnit))}</b></span><span class="pareto-gates ${m >= 0 ? "pass" : "fail"}">${fmtPct(m)}</span></div><div class="map2d-binding">${gate ? `Binding: ${escapeHtml(gate.cardName)} · ${escapeHtml(gate.raw)}` : "Drag map to morph design live"}</div>`;
    };
    renderMap2DCanvas(canvas, res);
    updateReadout();

    const pw = MAP2D_W - MAP2D_PAD.l - MAP2D_PAD.r, ph = MAP2D_H - MAP2D_PAD.t - MAP2D_PAD.b;
    const pickFromEvent = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const tx = clamp((((ev.clientX - rect.left) / Math.max(1, rect.width)) * MAP2D_W - MAP2D_PAD.l) / pw, 0, 1);
      const ty = clamp(1 - (((ev.clientY - rect.top) / Math.max(1, rect.height)) * MAP2D_H - MAP2D_PAD.t) / ph, 0, 1);
      const x = xLo + tx * (xHi - xLo), y = yLo + ty * (yHi - yLo);
      mapPoint = { x, y, xi: Math.round(tx * (n - 1)), yi: Math.round(ty * (n - 1)) };
      adoptBtn.disabled = false;
      previewOverlay(map2DOverlay(res, x, y));
      renderMap2DCanvas(canvas, res);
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

    const tornado = state.engine.varianceTornado({ caseIds: activeCases() });
    const tornadoHtml = tornado.drivers.length > 0
      ? `<div class="tornado-block"><div class="theme-section-label" title="${escapeHtml(tornado.gateRaw)}"><span>3σ Variance Tornado</span><span class="tornado-gate">${escapeHtml(shortName(tornado.gateCardName))}</span></div>${tornado.drivers.slice(0, 4).map((d) =>
          `<button class="tornado-row" data-tcard="${escapeHtml(d.cardId)}"><div class="tornado-meta"><span class="cal-label">${escapeHtml(shortName(d.cardName))} · <code>${escapeHtml(d.symbol)}</code></span><span class="tornado-swing">${Math.round(d.varianceSharePct)}% · ${fmtPct(d.lowMarginPct)} → ${fmtPct(d.highMarginPct)}</span></div><div class="tornado-track"><div class="tornado-bar${d.lowMarginPct < 0 ? " fail" : ""}" style="width:${clamp(d.varianceSharePct, 2, 100).toFixed(0)}%"></div></div></button>`,
        ).join("")}</div>`
      : "";

    renderShell(
      "Adversarial Stress Test",
      `${res.baselinePassingGates}/${res.totalGates} gates · ${fmtPct(res.baselineWorstMarginPct)} baseline · ${res.scenarios.length} corners`,
      `${listHtml}${tornadoHtml}${footerHtml("stress", !selectedScenario, "Copy adversarial hardening brief for MCP agent")}`,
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
    panel.querySelectorAll<HTMLButtonElement>(".tornado-row").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.tcard;
        if (cid && state.doc.cards[cid]) { state.selectCard(cid, true); hud.renderHud(); }
      });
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

  function syncBenchResiduals(res: CalibrateResult | null, useAfter: boolean): void {
    state.benchResiduals.clear();
    if (!res) return;
    for (const r of res.residuals) {
      const list = state.benchResiduals.get(r.cardId) ?? [];
      list.push({ symbol: r.symbol, errorPct: useAfter ? r.errorAfterPct : r.errorBeforePct });
      state.benchResiduals.set(r.cardId, list);
    }
  }

  function runCalibrateFit(): void {
    if (calTargets.length === 0) return;
    const res = state.engine.calibrate({ targets: calTargets, caseIds: activeCases() });
    calResult = res;
    const hasOv = Object.keys(res.overrides).length > 0;
    if (hasOv) previewOverlay({ summary: "Bench Calibration", overrides: res.overrides });
    else if (res.residuals.length === 0) state.showToast("Could not parse measured bench value(s)");
    syncBenchResiduals(res, hasOv);
    state.scheduleDraw();
    renderCalibrate();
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
      : `<div class="explore-empty">Add 1+ measured bench outputs or load a CSV, then click Fit to Bench.</div>`;

    const calSection = (title: string, rows: string[]) =>
      rows.length > 0 ? `<div class="cal-section"><div class="theme-section-label">${title}</div>${rows.join("")}</div>` : "";
    const calRow = (cardName: string, sym: string, valHtml: string, badgeHtml: string) =>
      `<div class="cal-row"><span class="cal-label">${escapeHtml(shortName(cardName))} · <code>${escapeHtml(sym)}</code></span><span class="cal-val">${valHtml}</span>${badgeHtml}</div>`;

    const hasOverrides = Boolean(calResult && Object.keys(calResult.overrides).length > 0);
    const underdetHtml = calResult && calResult.adjustments.length > calTargets.length
      ? `<div class="cal-warn">Note: underdetermined fit (more knobs than bench points)</div>`
      : "";
    const resHtml = calResult
      ? `<div class="cal-metrics">
          <span>RMSE: <b>${calResult.rmseBeforePct.toFixed(1)}% → ${calResult.rmseAfterPct.toFixed(1)}%</b></span>
          <span>R² = <b>${Number.isFinite(calResult.rSquared) ? calResult.rSquared.toFixed(2) : "—"}</b></span>
          <span class="pareto-gates ${calResult.converged ? "pass" : "fail"}">${calResult.converged ? "FIT" : `${calResult.iterations}it`}</span>
        </div>
        ${underdetHtml}
        ${calSection("Residuals", calResult.residuals.map((r) => calRow(r.cardName, r.symbol, `${escapeHtml(r.measuredFormatted)} vs ${escapeHtml(r.afterFormatted)}`, `<span class="pareto-gates ${Math.abs(r.errorAfterPct) <= 2 ? "pass" : "fail"}">${r.errorAfterPct.toFixed(1)}%</span>`)))}
        ${calSection("Adjusted Parameters", calResult.adjustments.map((a) => calRow(a.cardName, a.symbol, `${escapeHtml(a.beforeFormatted)} → ${escapeHtml(a.afterFormatted)}`, `<span class="pareto-driver-pct">${fmtPct(a.deltaPct)}</span>`)))}`
      : "";

    renderShell(
      "Calibrate to Bench",
      `${calTargets.length} target${calTargets.length === 1 ? "" : "s"} · Levenberg-Marquardt fit`,
      `<div class="cal-add">
        <select id="cal-sym" class="pareto-obj-select">${selectHtml}</select>
        <input id="cal-val" class="cal-input" type="text" placeholder="${escapeHtml(selOpt.formatted)}" aria-label="Measured bench value" />
      </div>
      <div class="cal-add-actions">
        <button id="cal-add-btn" class="hud-btn">+ Add</button>
        <label class="hud-btn cal-csv-btn" title="Load bench telemetry CSV (card,symbol,measured or target,measured)">Load CSV…<input id="cal-csv-input" type="file" accept=".csv,text/csv" class="hidden" /></label>
        <button id="cal-fit" class="hud-btn primary-btn cal-fit-btn"${calTargets.length === 0 ? " disabled" : ""}>Fit to Bench</button>
      </div>
      ${targetsHtml}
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
    panel.querySelector<HTMLInputElement>("#cal-csv-input")?.addEventListener("change", async (ev) => {
      const file = (ev.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const parsed = parseBenchCsv(await file.text(), state.doc);
      if (!parsed) { state.showToast("No bench targets found (expected card,symbol,measured or target,measured)"); return; }
      calTargets = parsed;
      calResult = null;
      runCalibrateFit();
      state.showToast(`Loaded ${parsed.length} bench target${parsed.length === 1 ? "" : "s"} from ${file.name}`);
    });
    panel.querySelectorAll<HTMLButtonElement>(".cal-rm").forEach((btn) => {
      btn.addEventListener("click", () => { calTargets.splice(Number(btn.dataset.rm), 1); calResult = null; clearPreview(); renderCalibrate(); });
    });
    panel.querySelector("#cal-fit")?.addEventListener("click", runCalibrateFit);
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
      currentResult = state.engine.paretoExplore(cases, activeObjective, maximizeObjective);
      state.shadowPrices = new Map(currentResult.shadowPrices.map((d) => [d.cardId, d.impactPct]));
      selectedCandidate = currentResult.frontier[0] ?? null;
      renderPareto(currentResult);
    } else if (activeTab === "map2d") {
      const [xCardId, xSymbol] = mapXKey ? mapXKey.split("::") : [undefined, undefined];
      const [yCardId, ySymbol] = mapYKey ? mapYKey.split("::") : [undefined, undefined];
      const res = state.engine.feasibleMap2D({ xCardId, xSymbol, yCardId, ySymbol, resolution: 21, caseIds: cases });
      state.shadowPrices = new Map(res.availableKnobs.map((d) => [d.cardId, d.impactPct]));
      mapPoint = null;
      renderMap2D(res);
    } else if (activeTab === "stress") {
      const res = state.engine.adversarialStress(cases);
      state.shadowPrices = null;
      selectedScenario = res.scenarios[0] ?? null;
      renderStress(res);
    } else {
      state.shadowPrices = null;
      if (calResult) {
        const hasOv = Object.keys(calResult.overrides).length > 0;
        if (hasOv) previewOverlay({ summary: "Bench Calibration", overrides: calResult.overrides });
        syncBenchResiduals(calResult, hasOv);
      }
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

  function loadBenchTargetsImpl(targets: CalibrateTarget[], autoFit = true): void {
    calTargets = targets.map((t) => ({ ...t, operatingOverrides: { ...(t.operatingOverrides ?? {}) } }));
    calResult = null;
    open("calibrate");
    if (autoFit && calTargets.length > 0) runCalibrateFit();
  }

  state.onCloseExplore = close;
  state.onResetWorkspace = () => {
    calTargets = []; calResult = null; calSelectedKey = "";
    mapXKey = ""; mapYKey = ""; activeObjective = undefined; maximizeObjective = false;
    selectedCandidate = null; selectedScenario = null;
    clearPreview();
  };
  const controller: ParetoController = { open, close, toggle, previewIndex, loadBenchTargets: loadBenchTargetsImpl };
  activeExplorer = controller;
  return controller;
}
