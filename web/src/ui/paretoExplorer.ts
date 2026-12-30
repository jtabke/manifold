import type { EvaluatedSnapshot, ParetoCandidate, ParetoResult } from "../engine/generated/index.ts";
import { escapeHtml, type AppState } from "../state.ts";
import type { HudController } from "./hud.ts";

export interface ParetoController {
  open: () => void;
  close: () => void;
  toggle: () => void;
  previewIndex: (idx: number) => void;
}

export function initParetoExplorer(state: AppState, hud: HudController): ParetoController {
  const panel = document.getElementById("pareto-popover")!;
  let currentResult: ParetoResult | null = null;
  let activeObjective: string | undefined = undefined;
  let savedSnap: EvaluatedSnapshot | null = null;
  let selectedCandidate: ParetoCandidate | null = null;

  function clearPreview(): void {
    if (savedSnap) {
      state.snap = savedSnap;
      savedSnap = null;
      hud.renderHud();
      state.scheduleDraw();
    }
  }

  function previewCandidate(c: ParetoCandidate): void {
    if (!savedSnap) savedSnap = state.snap;
    state.snap = state.engine.previewCaseOverlay(c);
    state.previewMutedCards = new Set(c.mutedCards);
    hud.renderHud();
    state.scheduleDraw();
  }

  function adoptCandidate(c: ParetoCandidate): void {
    savedSnap = null;
    state.previewMutedCards = null;
    const n = state.doc.cases.length + 1;
    const id = `pareto-${n}`;
    const name = c.archetype ? `${c.archetype.split(" ")[0]}: ${c.summary}` : c.summary;
    state.dispatch({
      expectedRevision: state.engine.revision(),
      summary: `Adopt Pareto Case: ${name}`,
      commands: [
        {
          op: "upsertCase",
          case: {
            id,
            name,
            status: "proposed",
            author: "explore",
            kind: { kind: "overlay" },
            overrides: c.overrides,
            tabSelections: c.tabSelections,
            mutedCards: c.mutedCards,
            activeCounts: c.activeCounts,
            addedCards: [],
            addedLinks: [],
          },
        },
        { op: "setActiveCases", caseIds: [id] },
      ],
    });
    close();
    state.refresh();
    state.showToast(`Adopted Case: ${name}`);
  }

  function buildAgentBrief(res: ParetoResult): string {
    const failing = Object.values(state.snap.cards)
      .flatMap((ce) =>
        ce.gates
          .filter((g) => !g.pass)
          .map((g) => `- ${state.doc.cards[ce.cardId]?.name ?? ce.cardId}: margin ${g.marginPct?.toFixed(0) ?? "?"}%`),
      )
      .slice(0, 8)
      .join("\n");
    const drivers = res.shadowPrices
      .map((d) => `- ${d.cardName}.${d.symbol} (${d.impactPct}% leverage on ${d.bindingGate})`)
      .join("\n");
    const frontier = res.frontier
      .slice(0, 5)
      .map(
        (c) =>
          `- [${c.archetype ?? "Point"}] ${c.summary}: ${res.objectiveSymbol}=${c.objectiveFormatted}, ${c.passingGates}/${c.totalGates} gates, worst margin ${c.worstMarginPct}%`,
      )
      .join("\n");
    return [
      `# Manifold v2 Trade-Space Brief (${state.doc.id})`,
      `Objective: minimize ${res.objectiveSymbol} (${res.objectiveUnit || "scalar"}) vs. maximize worst gate margin.`,
      `Baseline: ${res.baseline.objectiveFormatted}, ${res.baseline.passingGates}/${res.baseline.totalGates} gates, worst margin ${res.baseline.worstMarginPct}%.`,
      `\n## Failing Constraints\n${failing || "None"}`,
      `\n## Shadow-Price Drivers (Top Leverage)\n${drivers || "None"}`,
      `\n## Current Pareto Frontier (${res.evaluatedCount} evaluated)\n${frontier}`,
      `\n## Goal\nUse \`manifold mcp\` (\`explore { action: "pareto" }\` and \`prepare_edit\`) to propose a frontier-breaking topology or Case overlay that improves margin without exceeding the ${res.objectiveSymbol} budget.`,
    ].join("\n");
  }

  function renderPanel(res: ParetoResult): void {
    const pts = res.frontier;
    const allPts = [res.baseline, ...pts];
    const objs = allPts.map((p) => p.objectiveValue);
    const margins = allPts.map((p) => p.worstMarginPct);
    const spanO = Math.max(1e-6, Math.max(...objs) - Math.min(...objs));
    const minO = Math.min(...objs) - spanO * 0.12;
    const maxO = Math.max(...objs) + spanO * 0.12;
    const minG = Math.min(-80, ...margins) - 8;
    const maxG = Math.max(25, ...margins) + 8;

    const W = 288;
    const H = 122;
    const padL = 32;
    const padR = 12;
    const padT = 10;
    const padB = 22;
    const sx = (v: number) => padL + ((v - minO) / Math.max(1e-6, maxO - minO)) * (W - padL - padR);
    const sy = (g: number) => H - padB - ((g - minG) / Math.max(1, maxG - minG)) * (H - padT - padB);
    const zeroY = sy(0);

    const polyPts = pts.map((p) => `${sx(p.objectiveValue).toFixed(1)},${sy(p.worstMarginPct).toFixed(1)}`).join(" ");
    const bx = sx(res.baseline.objectiveValue);
    const by = sy(res.baseline.worstMarginPct);
    const minLabel = pts[0]?.objectiveFormatted ?? res.baseline.objectiveFormatted;
    const maxLabel = pts[pts.length - 1]?.objectiveFormatted ?? res.baseline.objectiveFormatted;

    const archetypes = pts.filter((p) => p.archetype);
    const displayCards = archetypes.length > 0 ? archetypes : pts.slice(0, 3);
    const objOpts = res.availableObjectives
      .map(
        (sym) =>
          `<option value="${escapeHtml(sym)}"${sym === res.objectiveSymbol ? " selected" : ""}>${escapeHtml(sym)}</option>`,
      )
      .join("");

    panel.innerHTML = `
      <div class="pareto-head">
        <div>
          <div class="pareto-title">Pareto Trade Explorer</div>
          <div class="pareto-sub">${res.evaluatedCount} configs · minimize <select id="pareto-obj" class="pareto-obj-select">${objOpts}</select></div>
        </div>
        <button id="pareto-close" class="hud-btn icon-btn" title="Close" aria-label="Close">
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="pareto-chart-wrap">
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
          ${pts
            .map((p, i) => {
              const cx = sx(p.objectiveValue).toFixed(1);
              const cy = sy(p.worstMarginPct).toFixed(1);
              const isSel = selectedCandidate?.id === p.id;
              const fill = p.passingGates === p.totalGates ? "var(--pass)" : "var(--accent)";
              return `<circle class="pareto-dot${isSel ? " active" : ""}" data-idx="${i}" cx="${cx}" cy="${cy}" r="${isSel ? 5.5 : 4}" fill="${fill}" stroke="var(--surface-solid)" stroke-width="1.4"/>`;
            })
            .join("")}
        </svg>
      </div>
      <div class="pareto-archetypes">
        ${displayCards
          .map((c) => {
            const idx = pts.indexOf(c);
            const isSel = selectedCandidate?.id === c.id;
            const gateCls = c.passingGates === c.totalGates ? "pass" : "fail";
            return `
              <button class="pareto-card${isSel ? " active" : ""}" data-idx="${idx}">
                <div class="pareto-card-top">
                  <span class="pareto-arch">${escapeHtml(c.archetype ?? "Frontier")}</span>
                  <span class="pareto-gates ${gateCls}">${c.passingGates}/${c.totalGates} · ${c.worstMarginPct >= 0 ? "+" : ""}${c.worstMarginPct}%</span>
                </div>
                <div class="pareto-card-bot">
                  <span class="pareto-desc">${escapeHtml(c.summary)}</span>
                  <span class="pareto-mass">${escapeHtml(c.objectiveFormatted)}</span>
                </div>
              </button>`;
          })
          .join("")}
      </div>
      ${
        res.shadowPrices.length > 0
          ? `<div class="pareto-drivers">
              <div class="theme-section-label">Shadow-Price Leverage</div>
              ${res.shadowPrices
                .slice(0, 3)
                .map(
                  (d) => `<div class="pareto-driver-row">
                    <span>${escapeHtml(d.cardName.split(" ").slice(0, 2).join(" "))} · <code>${escapeHtml(d.symbol)}</code></span>
                    <span class="pareto-driver-pct">${d.impactPct.toFixed(0)}%</span>
                  </div>`,
                )
                .join("")}
            </div>`
          : ""
      }
      <div class="pareto-actions">
        <button id="pareto-adopt" class="hud-btn primary-btn" ${selectedCandidate ? "" : "disabled"}>Adopt as Case</button>
        <button id="pareto-brief" class="hud-btn" title="Copy structured mission brief for MCP agent">Copy Agent Brief</button>
      </div>
    `;

    panel.querySelector("#pareto-close")?.addEventListener("click", close);
    panel.querySelector("#pareto-obj")?.addEventListener("change", (ev) => {
      activeObjective = (ev.target as HTMLSelectElement).value;
      clearPreview();
      open();
    });
    panel.querySelector("#pareto-adopt")?.addEventListener("click", () => {
      if (selectedCandidate) adoptCandidate(selectedCandidate);
    });
    panel.querySelector("#pareto-brief")?.addEventListener("click", async () => {
      const text = buildAgentBrief(res);
      try {
        await navigator.clipboard.writeText(text);
        state.showToast("Copied Agent Trade Brief to clipboard");
      } catch {
        state.showToast("Agent Trade Brief ready (clipboard unavailable)");
      }
    });

    const bindInteractive = (el: Element) => {
      const idx = Number(el.getAttribute("data-idx"));
      const cand = pts[idx];
      if (!cand) return;
      el.addEventListener("mouseenter", () => {
        selectedCandidate = cand;
        previewCandidate(cand);
        panel.querySelectorAll(".pareto-card, .pareto-dot").forEach((n) => {
          n.classList.toggle("active", Number(n.getAttribute("data-idx")) === idx);
        });
        const adoptBtn = panel.querySelector("#pareto-adopt") as HTMLButtonElement | null;
        if (adoptBtn) adoptBtn.disabled = false;
      });
      el.addEventListener("click", () => {
        selectedCandidate = cand;
        previewCandidate(cand);
        renderPanel(res);
      });
    };
    panel.querySelectorAll(".pareto-dot, .pareto-card").forEach(bindInteractive);
  }

  function open(): void {
    state.closeAllPopovers();
    currentResult = state.engine.paretoExplore(undefined, activeObjective);
    state.shadowPrices = new Map(currentResult.shadowPrices.map((d) => [d.cardId, d.impactPct]));
    selectedCandidate = currentResult.frontier[0] ?? null;
    renderPanel(currentResult);
    panel.classList.remove("hidden");
    state.scheduleDraw();
  }

  function close(): void {
    panel.classList.add("hidden");
    state.shadowPrices = null;
    state.previewMutedCards = null;
    clearPreview();
  }

  function toggle(): void {
    if (panel.classList.contains("hidden")) open();
    else close();
  }

  function previewIndex(idx: number): void {
    if (!currentResult) open();
    const cand = currentResult?.frontier[idx];
    if (cand && currentResult) {
      selectedCandidate = cand;
      previewCandidate(cand);
      renderPanel(currentResult);
    }
  }

  return { open, close, toggle, previewIndex };
}
