import { EngineClient } from "../engine/client.ts";
import { DEFAULT_PLANES, seedFullOutpost, seedLunarBase } from "../engine/lunarStarter.ts";
import type { Rect } from "../engine/generated/index.ts";
import { escapeHtml, LENSES, type AppState, type ToolMode } from "../state.ts";
import type { ShadingLens } from "../viewport/renderer.ts";
import { THEME_LIST } from "../viewport/theme.ts";
import { matchActions } from "./actions.ts";

export interface HudController {
  renderHud: () => void;
  renderOutliner: () => void;
  renderCompareTable: () => void;
  positionSelectionBar: () => void;
  duplicateSelectedCards: () => void;
  openTransientInput: (rect: Rect, initialValue: string, onCommit: (val: string) => void) => void;
  openPalette: () => void;
}

export function initHud(state: AppState): HudController {
  const btnMenu = document.getElementById("btn-menu") as HTMLButtonElement;
  const docNameEl = document.getElementById("doc-name")!;
  const fileMenu = document.getElementById("file-menu")!;
  const btnNew = document.getElementById("btn-new") as HTMLButtonElement;
  const btnDemo = document.getElementById("btn-demo") as HTMLButtonElement;
  const btnOutpost = document.getElementById("btn-outpost") as HTMLButtonElement;
  const btnMenuHelp = document.getElementById("btn-menu-help") as HTMLButtonElement;
  const casePillsEl = document.getElementById("case-pills")!;
  const btnCaseMore = document.getElementById("btn-case-more") as HTMLButtonElement;
  const casePopover = document.getElementById("case-popover")!;
  const btnAddCase = document.getElementById("btn-add-case") as HTMLButtonElement;
  const tagPillsEl = document.getElementById("tag-pills")!;
  const tagPopover = document.getElementById("tag-popover")!;
  const btnFilter = document.getElementById("btn-filter") as HTMLButtonElement;
  const planePillsEl = document.getElementById("plane-pills")!;
  const lensGroupEl = document.getElementById("lens-group")!;
  const blinkEl = document.getElementById("blink-indicator")!;
  const btnLens = document.getElementById("btn-lens") as HTMLButtonElement;
  const btnInk = document.getElementById("btn-ink") as HTMLButtonElement;
  const btnCompare = document.getElementById("btn-compare") as HTMLButtonElement;
  const btnUndo = document.getElementById("btn-undo") as HTMLButtonElement;
  const btnRedo = document.getElementById("btn-redo") as HTMLButtonElement;
  const btnSave = document.getElementById("btn-save") as HTMLButtonElement;
  const inputOpen = document.getElementById("input-open") as HTMLInputElement;
  const statusGates = document.getElementById("status-gates") as HTMLButtonElement;
  const statusPerf = document.getElementById("status-perf")!;
  const btnZoom = document.getElementById("btn-zoom") as HTMLButtonElement;
  const compareDrawer = document.getElementById("compare-drawer")!;
  const compareTableWrap = document.getElementById("compare-table-wrap")!;
  const btnCloseCompare = document.getElementById("btn-close-compare")!;
  const inlineHost = document.getElementById("inline-editor-host")!;
  const spawnPalette = document.getElementById("spawn-palette")!;
  const spawnInput = document.getElementById("spawn-input") as HTMLInputElement;
  const paletteResults = document.getElementById("palette-results")!;
  const outlinerRail = document.getElementById("outliner-rail")!;
  const btnOutliner = document.getElementById("btn-outliner") as HTMLButtonElement;
  const btnCloseOutliner = document.getElementById("btn-close-outliner") as HTMLButtonElement;
  const outlinerTabTree = document.getElementById("outliner-tab-tree") as HTMLButtonElement;
  const outlinerTabCases = document.getElementById("outliner-tab-cases") as HTMLButtonElement;
  const outlinerSearch = document.getElementById("outliner-search") as HTMLInputElement;
  const outlinerBody = document.getElementById("outliner-body")!;
  const emptyStateEl = document.getElementById("empty-state")!;
  const emptyNewCard = document.getElementById("empty-new-card") as HTMLButtonElement;
  const emptyLoadDemo = document.getElementById("empty-load-demo") as HTMLButtonElement;
  const toolDock = document.getElementById("tool-dock")!;
  const btnCmd = document.getElementById("btn-cmd") as HTMLButtonElement;
  const btnFit = document.getElementById("btn-fit") as HTMLButtonElement;
  const btnOrganize = document.getElementById("btn-organize") as HTMLButtonElement;
  const btnMap = document.getElementById("btn-map") as HTMLButtonElement;
  const gatesPopover = document.getElementById("gates-popover")!;
  const btnHelp = document.getElementById("btn-help") as HTMLButtonElement;
  const themeMenuList = document.getElementById("theme-menu-list")!;
  const helpPopover = document.getElementById("help-popover")!;
  const selectionBar = document.getElementById("selection-bar")!;
  const selSingleGroup = document.getElementById("sel-single-group")!;
  const selMultiGroup = document.getElementById("sel-multi-group")!;
  const selMultiCount = document.getElementById("sel-multi-count")!;
  const selAddLine = document.getElementById("sel-add-line") as HTMLButtonElement;
  const selAddTab = document.getElementById("sel-add-tab") as HTMLButtonElement;
  const selPlot = document.getElementById("sel-plot") as HTMLButtonElement;
  const selMute = document.getElementById("sel-mute") as HTMLButtonElement;
  const selDup = document.getElementById("sel-dup") as HTMLButtonElement;
  const selDel = document.getElementById("sel-del") as HTMLButtonElement;
  const selAlignLeft = document.getElementById("sel-align-left") as HTMLButtonElement;
  const selAlignTop = document.getElementById("sel-align-top") as HTMLButtonElement;
  const selDistH = document.getElementById("sel-dist-h") as HTMLButtonElement;
  const selDistV = document.getElementById("sel-dist-v") as HTMLButtonElement;
  const selOrganize = document.getElementById("sel-organize") as HTMLButtonElement;
  const selMultiMute = document.getElementById("sel-multi-mute") as HTMLButtonElement;
  const selMultiDel = document.getElementById("sel-multi-del") as HTMLButtonElement;

  function openTransientInput(rect: Rect, initialValue: string, onCommit: (val: string) => void): void {
    const screenPos = state.worldToScreen(rect.x, rect.y);
    inlineHost.style.left = `${screenPos.x}px`;
    inlineHost.style.top = `${screenPos.y}px`;
    inlineHost.style.width = `${Math.max(180, rect.width * state.camera.zoom)}px`;
    inlineHost.style.height = `${Math.max(24, rect.height * state.camera.zoom)}px`;
    inlineHost.innerHTML = "";
    inlineHost.classList.remove("hidden");

    const input = document.createElement("input");
    input.value = initialValue;
    inlineHost.appendChild(input);
    input.focus();
    input.select();

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      inlineHost.classList.add("hidden");
      inlineHost.innerHTML = "";
    };
    input.onkeydown = (e) => {
      if (e.key === "Escape") close();
      if (e.key === "Enter") {
        const val = input.value;
        close();
        onCommit(val);
      }
    };
    input.onblur = () => close();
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
    if (state.outlinerTab === "tree") {
      const groups = new Map<string, typeof state.doc.cards[string][]>();
      for (const c of Object.values(state.doc.cards)) {
        if (q && !c.name.toLowerCase().includes(q) && !c.tags.some((t) => t.toLowerCase().includes(q))) {
          continue;
        }
        const grp = c.tags[0] ?? "untagged";
        const arr = groups.get(grp) ?? [];
        arr.push(c);
        groups.set(grp, arr);
      }
      for (const [grp, cards] of Array.from(groups.entries()).sort()) {
        const lbl = document.createElement("div");
        lbl.className = "rail-group-label";
        lbl.textContent = `${grp} (${cards.length})`;
        outlinerBody.appendChild(lbl);
        for (const c of cards) {
          const ce = state.snap.cards[c.id];
          const fail = ce?.gates.some((g) => !g.pass);
          const pass = ce && ce.gates.length > 0 && !fail;
          const row = document.createElement("div");
          row.className = "rail-row";
          row.innerHTML = `<span>${escapeHtml(c.name)}</span><span class="case-dot ${fail ? "fail" : pass ? "pass" : "neutral"}"></span>`;
          row.onclick = () => {
            state.selectedCardIds.clear();
            state.selectedCardIds.add(c.id);
            state.impact = state.engine.impactGraph(c.id);
            state.fitCameraToCards([c.id]);
            state.scheduleDraw();
          };
          outlinerBody.appendChild(row);
        }
      }
    } else {
      for (const c of state.doc.cases) {
        if (q && !c.name.toLowerCase().includes(q)) continue;
        const col = state.cachedCaseStatus.get(c.id);
        const dotCls =
          col && col.total > 0 ? (col.passing === col.total ? "pass" : "fail") : "neutral";
        const row = document.createElement("div");
        row.className = "rail-row";
        row.innerHTML = `<span>${escapeHtml(c.name)}</span><span class="case-dot ${dotCls}"></span>`;
        row.onclick = () => {
          state.dispatch({
            expectedRevision: state.engine.revision(),
            commands: [{ op: "setActiveCases", caseIds: [c.id] }],
          });
          state.refresh();
        };
        outlinerBody.appendChild(row);
      }
    }
  }

  function renderThemeMenu(): void {
    themeMenuList.innerHTML = "";
    for (const t of THEME_LIST) {
      const btn = document.createElement("button");
      btn.className = "menu-item";
      const swatches = t.swatches
        .map((c) => `<span class="theme-swatch-dot" style="background:${c}"></span>`)
        .join("");
      const check = state.theme === t.id ? `<span class="ctx-check">✓</span>` : "";
      btn.innerHTML = `<span class="ctx-label"><span class="theme-swatch-row">${swatches}</span>${escapeHtml(t.name)}</span>${check}`;
      btn.onclick = () => {
        state.closeAllPopovers();
        state.setTheme(t.id);
        renderThemeMenu();
      };
      themeMenuList.appendChild(btn);
    }
  }

  function renderHud(): void {
    docNameEl.textContent = state.doc.id;
    emptyStateEl.classList.toggle("hidden", Object.keys(state.doc.cards).length > 0);
    renderThemeMenu();

    if (state.cachedCaseStatusRev !== state.doc.revision) {
      state.cachedCaseStatus.clear();
      if (state.doc.cases.length > 0) {
        const cmp = state.engine.compareCases();
        for (const col of cmp.columns) {
          state.cachedCaseStatus.set(col.caseId, {
            passing: col.passingGates,
            total: col.totalGates,
          });
        }
      }
      state.cachedCaseStatusRev = state.doc.revision;
    }

    const activeCaseId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
    const makeCaseBtn = (c: (typeof state.doc.cases)[number]) => {
      const btn = document.createElement("button");
      btn.className = `pill-btn${c.id === activeCaseId ? " active" : ""}`;
      const col = state.cachedCaseStatus.get(c.id);
      const dotCls =
        col && col.total > 0 ? (col.passing === col.total ? "pass" : "fail") : "neutral";
      const label = c.status === "proposed" ? `★ ${c.name}` : c.name;
      btn.innerHTML = `<span class="case-dot ${dotCls}"></span>${escapeHtml(label)}`;
      btn.dataset.caseId = c.id;
      btn.title =
        c.status === "proposed"
          ? "Hover to preview · Click to switch · Right-click to Adopt/Delete"
          : "Hover to preview · Click to switch · Right-click to Delete";
      btn.onmouseenter = () => {
        if (c.id === activeCaseId || state.blinkActive) return;
        state.hoverPreviewCase = c.id;
        state.baselineSnap = state.snap;
        state.snap = state.engine.evaluateActive([c.id]);
        state.blinkActive = true;
        blinkEl.textContent = `PREVIEW: ${c.name}`;
        blinkEl.classList.remove("hidden");
        state.scheduleDraw();
      };
      btn.onmouseleave = () => {
        if (state.hoverPreviewCase !== c.id) return;
        state.hoverPreviewCase = null;
        state.blinkActive = false;
        if (state.baselineSnap) state.snap = state.baselineSnap;
        state.baselineSnap = null;
        blinkEl.textContent = "BLINK COMPARE";
        blinkEl.classList.add("hidden");
        state.scheduleDraw();
      };
      btn.onclick = () => {
        state.hoverPreviewCase = null;
        state.blinkActive = false;
        state.baselineSnap = null;
        blinkEl.textContent = "BLINK COMPARE";
        casePopover.classList.add("hidden");
        state.dispatch({
          expectedRevision: state.engine.revision(),
          commands: [{ op: "setActiveCases", caseIds: [c.id] }],
        });
        state.refresh();
      };
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        if (c.status === "proposed") {
          state.dispatch({
            expectedRevision: state.engine.revision(),
            summary: `Adopt ${c.name}`,
            commands: [{ op: "adoptCase", caseId: c.id }],
          });
          state.showToast(`Adopted Case: ${c.name}`);
          state.refresh();
        } else if (state.doc.cases.length > 1) {
          state.dispatch({
            expectedRevision: state.engine.revision(),
            summary: `Delete ${c.name}`,
            commands: [{ op: "deleteCase", caseId: c.id }],
          });
          state.showToast(`Deleted Case: ${c.name}`);
          state.refresh();
        }
      };
      return btn;
    };

    casePillsEl.innerHTML = "";
    casePopover.innerHTML = "";
    for (const c of state.doc.cases.slice(0, 3)) casePillsEl.appendChild(makeCaseBtn(c));
    btnCaseMore.classList.toggle("hidden", state.doc.cases.length <= 3);
    if (state.doc.cases.length > 3) {
      btnCaseMore.innerHTML = `+${state.doc.cases.length - 3}`;
      btnCaseMore.style.width = "auto";
      btnCaseMore.style.padding = "0 7px";
      for (const c of state.doc.cases) casePopover.appendChild(makeCaseBtn(c));
    }

    const tags = new Set<string>();
    for (const card of Object.values(state.doc.cards)) {
      for (const t of card.tags) tags.add(t);
    }
    btnFilter.classList.toggle("hidden", tags.size === 0);
    const filterLabel = document.getElementById("btn-filter-label");
    if (filterLabel) filterLabel.textContent = state.activeTag ? `Filter: ${state.activeTag}` : "Filter";
    tagPillsEl.innerHTML = "";
    for (const t of ["All", ...Array.from(tags).sort()]) {
      const btn = document.createElement("button");
      const isAll = t === "All";
      btn.className = `pill-btn${(isAll ? state.activeTag === null : state.activeTag === t) ? " active" : ""}`;
      btn.textContent = t;
      btn.onclick = () => {
        state.activeTag = isAll ? null : t;
        tagPopover.classList.add("hidden");
        renderHud();
        state.scheduleDraw();
      };
      tagPillsEl.appendChild(btn);
    }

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
    btnLens.textContent = `Lens: ${curLens[0].toUpperCase()}${curLens.slice(1)}`;
    btnInk.classList.toggle("active", state.activeTool === "ink" || state.inkMode);
    btnUndo.disabled = !state.engine.canUndo();
    btnRedo.disabled = !state.engine.canRedo();
    btnZoom.textContent = `${Math.round(state.camera.zoom * 100)}%`;

    statusGates.textContent = `${state.snap.passingGates}/${state.snap.totalGates} gates`;
    statusGates.classList.toggle("fail", hasFailingGate);
    statusGates.classList.toggle("neutral", state.snap.totalGates === 0);
    statusPerf.textContent = `rev ${state.doc.revision} · ${state.engine.lastEvalMs.toFixed(1)} ms`;

    if (!outlinerRail.classList.contains("hidden")) renderOutliner();
  }

  function renderCompareTable(): void {
    const matrix = state.engine.compareCases();
    const colsHtml = matrix.columns
      .map(
        (c, ci) =>
          `<th data-col="${ci + 1}">${escapeHtml(c.name)} <span style="color:${c.passingGates === c.totalGates ? "var(--pass)" : "var(--fail)"}">(${c.passingGates}/${c.totalGates})</span></th>`,
      )
      .join("");
    const rowsHtml = matrix.rows
      .map((r) => {
        const cls = r.kind === "rollup" ? ' class="rollup-row"' : "";
        const cells = r.cells
          .map((cell, ci) => {
            const delta =
              cell.deltaPct !== undefined && cell.deltaPct !== null && Math.abs(cell.deltaPct) > 0.05
                ? `<span class="${cell.deltaPct > 0 ? "delta-pos" : "delta-neg"}">${cell.deltaPct > 0 ? "+" : ""}${cell.deltaPct.toFixed(1)}%</span>`
                : "";
            return `<td data-col="${ci + 1}">${escapeHtml(cell.formatted)}${delta}</td>`;
          })
          .join("");
        return `<tr${cls}><td data-col="0">${escapeHtml(r.label)}</td>${cells}</tr>`;
      })
      .join("");
    compareTableWrap.innerHTML = `<table class="compare-table"><thead><tr><th data-col="0">Metric</th>${colsHtml}</tr></thead><tbody>${rowsHtml}</tbody></table>`;

    const table = compareTableWrap.querySelector<HTMLTableElement>(".compare-table");
    if (!table) return;
    const clearCrosshair = () => {
      for (const el of table.querySelectorAll(".crosshair-row, .crosshair-col, .crosshair-cell")) {
        el.classList.remove("crosshair-row", "crosshair-col", "crosshair-cell");
      }
    };
    table.onmouseover = (ev) => {
      const cell = (ev.target as HTMLElement | null)?.closest<HTMLTableCellElement>("td, th");
      if (!cell || !cell.dataset.col) return;
      clearCrosshair();
      const col = cell.dataset.col;
      cell.parentElement?.classList.add("crosshair-row");
      for (const el of table.querySelectorAll(`[data-col="${col}"]`)) el.classList.add("crosshair-col");
      if (cell.tagName === "TD") cell.classList.add("crosshair-cell");
    };
    table.onmouseleave = clearCrosshair;
  }

  function positionSelectionBar(): void {
    const ctxOpen = !document.getElementById("context-menu")?.classList.contains("hidden");
    if (state.selectedCardIds.size === 0 || state.isDragging || ctxOpen) {
      selectionBar.classList.add("hidden");
      return;
    }
    const cards = Array.from(state.selectedCardIds)
      .map((id) => state.doc.cards[id])
      .filter(Boolean);
    if (cards.length === 0) {
      selectionBar.classList.add("hidden");
      return;
    }
    const isMulti = cards.length > 1;
    selSingleGroup.classList.toggle("hidden", isMulti);
    selMultiGroup.classList.toggle("hidden", !isMulti);
    if (isMulti) selMultiCount.textContent = `${cards.length} selected`;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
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
    const cards = Array.from(state.selectedCardIds)
      .map((id) => state.doc.cards[id])
      .filter(Boolean);
    if (cards.length < 2) return;
    const moves: { cardId: string; x: number; y: number }[] = [];
    if (mode === "left") {
      const targetX = Math.min(...cards.map((c) => c.bounds.x));
      for (const c of cards) moves.push({ cardId: c.id, x: targetX, y: c.bounds.y });
    } else if (mode === "top") {
      const targetY = Math.min(...cards.map((c) => c.bounds.y));
      for (const c of cards) moves.push({ cardId: c.id, x: c.bounds.x, y: targetY });
    } else if (mode === "distH" && cards.length >= 3) {
      const sorted = [...cards].sort((a, b) => a.bounds.x - b.bounds.x);
      const step = (sorted[sorted.length - 1].bounds.x - sorted[0].bounds.x) / (sorted.length - 1);
      sorted.forEach((c, idx) =>
        moves.push({ cardId: c.id, x: Math.round(sorted[0].bounds.x + idx * step), y: c.bounds.y }),
      );
    } else if (mode === "distV" && cards.length >= 3) {
      const sorted = [...cards].sort((a, b) => a.bounds.y - b.bounds.y);
      const step = (sorted[sorted.length - 1].bounds.y - sorted[0].bounds.y) / (sorted.length - 1);
      sorted.forEach((c, idx) =>
        moves.push({ cardId: c.id, x: c.bounds.x, y: Math.round(sorted[0].bounds.y + idx * step) }),
      );
    }
    if (moves.length) {
      state.dispatch({
        expectedRevision: state.engine.revision(),
        summary: `Align (${mode})`,
        commands: [{ op: "moveCards", moves }],
      });
      state.refresh();
    }
  }

  function duplicateSelectedCards(): void {
    if (state.selectedCardIds.size === 0) return;
    const beforeIds = new Set(Object.keys(state.doc.cards));
    const commands = Array.from(state.selectedCardIds)
      .map((id) => state.doc.cards[id])
      .filter(Boolean)
      .map((c) => ({
        op: "addCard" as const,
        card: {
          ...JSON.parse(JSON.stringify(c)),
          id: "",
          name: `${c.name} copy`,
          bounds: { ...c.bounds, x: c.bounds.x + 36, y: c.bounds.y + 36 },
        },
      }));
    if (commands.length === 0) return;
    state.dispatch({
      expectedRevision: state.engine.revision(),
      summary: "Duplicate card(s)",
      commands,
    });
    state.refresh();
    state.selectedCardIds.clear();
    for (const id of Object.keys(state.doc.cards)) {
      if (!beforeIds.has(id)) state.selectedCardIds.add(id);
    }
    state.scheduleDraw();
  }

  // Palette input (fuzzy Jump to Card + Declarative Actions + Spawn)
  spawnInput.oninput = () => {
    const q = spawnInput.value.trim().toLowerCase();
    paletteResults.innerHTML = "";
    if (!q) return;
    const cardMatches = Object.values(state.doc.cards)
      .filter((c) => c.name.toLowerCase().includes(q) || c.tags.some((t) => t.toLowerCase().includes(q)))
      .slice(0, 4);
    for (const c of cardMatches) {
      const item = document.createElement("div");
      item.className = "palette-item";
      item.innerHTML = `<span>Jump: ${escapeHtml(c.name)}</span><span class="status-muted">${escapeHtml(c.tags[0] ?? "")}</span>`;
      item.onclick = () => {
        spawnPalette.classList.add("hidden");
        state.selectedCardIds.clear();
        state.selectedCardIds.add(c.id);
        state.impact = state.engine.impactGraph(c.id);
        state.fitCameraToCards([c.id]);
        state.scheduleDraw();
      };
      paletteResults.appendChild(item);
    }
    const actionMatches = matchActions(q, state).slice(0, 4);
    for (const act of actionMatches) {
      const item = document.createElement("div");
      item.className = "palette-item";
      item.innerHTML = `<span>${escapeHtml(act.label)}</span>${act.shortcut ? `<kbd>${escapeHtml(act.shortcut)}</kbd>` : ""}`;
      item.onclick = () => {
        spawnPalette.classList.add("hidden");
        act.run(state, controller);
      };
      paletteResults.appendChild(item);
    }
  };
  spawnInput.onkeydown = (e) => {
    if (e.key === "Escape") {
      spawnPalette.classList.add("hidden");
      return;
    }
    if (e.key === "Enter") {
      const raw = spawnInput.value.trim();
      const parts = raw ? raw.split(/\s+/) : ["Card"];
      const name = parts[0] || "Card";
      const valExpr = parts.slice(1).join(" ") || "100 W";
      const center = state.screenToWorld(state.canvas.clientWidth / 2, state.canvas.clientHeight / 2);
      const beforeIds = new Set(Object.keys(state.doc.cards));
      state.dispatch({
        expectedRevision: state.engine.revision(),
        summary: `Spawn ${name}`,
        commands: [
          {
            op: "addCard",
            card: {
              id: "",
              name,
              revision: 0,
              bounds: { x: Math.round(center.x - 130), y: Math.round(center.y - 70), width: 260, height: 120 },
              planes: DEFAULT_PLANES,
              tags: ["scratch"],
              muted: false,
              count: 1,
              model: {
                tabs: [{ id: "default", name: "Default", fidelity: { kind: "equations" }, lines: [`value = ${valExpr}`] }],
                activeTab: "default",
                symbols: {},
                iterative: false,
              },
              markup: [],
              metadata: {},
            },
          },
        ],
      });
      spawnInput.blur();
      spawnPalette.classList.add("hidden");
      state.refresh();
      const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
      if (newId) {
        state.selectedCardIds.clear();
        state.selectedCardIds.add(newId);
        state.selectedLinkId = null;
        state.impact = state.engine.impactGraph(newId);
        state.scheduleDraw();
      }
    }
  };

  // Button bindings
  btnMenu.onclick = () => state.togglePopover(fileMenu);
  btnMenuHelp.onclick = () => state.togglePopover(helpPopover);
  btnCaseMore.onclick = () => state.togglePopover(casePopover);
  btnFilter.onclick = () => state.togglePopover(tagPopover);
  btnHelp.onclick = () => state.togglePopover(helpPopover);
  btnCmd.onclick = () => openPalette();
  emptyNewCard.onclick = () => openPalette();
  emptyLoadDemo.onclick = () => btnDemo.click();

  async function resetWorkspace(docId: string, seed?: (e: EngineClient) => void, toast?: string): Promise<void> {
    state.closeAllPopovers();
    state.engine = await EngineClient.create(docId);
    seed?.(state.engine);
    state.selectedCardIds.clear();
    state.selectedLinkId = null;
    state.impact = null;
    state.activeTag = null;
    state.cachedCaseStatusRev = -1;
    state.refresh();
    if (seed) state.fitCameraToCards();
    if (toast) state.showToast(toast);
  }

  btnNew.onclick = () =>
    resetWorkspace(`blank-${Date.now()}`, undefined, "Blank canvas ready — press Shift+A to add a Card");
  btnDemo.onclick = () => resetWorkspace("lunar-south-pole", seedLunarBase);
  btnOutpost.onclick = () => resetWorkspace("lunar-outpost-22", seedFullOutpost);
  btnAddCase.onclick = () => {
    const n = state.doc.cases.length + 1;
    const id = `case-${n}`;
    state.dispatch({
      expectedRevision: state.engine.revision(),
      summary: `Add Case ${n}`,
      commands: [
        {
          op: "upsertCase",
          case: {
            id,
            name: `Case ${n}`,
            status: "draft",
            kind: { kind: "overlay" },
            overrides: {},
            tabSelections: {},
            mutedCards: [],
            activeCounts: {},
            addedCards: [],
            addedLinks: [],
          },
        },
        { op: "setActiveCases", caseIds: [id] },
      ],
    });
    state.refresh();
  };

  planePillsEl.querySelectorAll<HTMLButtonElement>("button[data-plane]").forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.plane);
      state.globalPlanes[idx] = !state.globalPlanes[idx];
      renderHud();
      state.scheduleDraw();
    };
  });
  lensGroupEl.querySelectorAll<HTMLButtonElement>("button[data-lens]").forEach((btn) => {
    btn.onclick = () => {
      const idx = LENSES.indexOf(btn.dataset.lens as ShadingLens);
      if (idx >= 0) {
        state.lensIdx = idx;
        renderHud();
        state.scheduleDraw();
      }
    };
  });
  btnLens.onclick = () => {
    state.lensIdx = (state.lensIdx + 1) % LENSES.length;
    renderHud();
    state.scheduleDraw();
  };
  toolDock.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((btn) => {
    btn.onclick = () => {
      const tool = btn.dataset.tool as ToolMode;
      if (tool === "card") {
        openPalette();
        return;
      }
      state.activeTool = tool;
      state.inkMode = tool === "ink";
      state.canvas.style.cursor =
        tool === "pan" ? "grab" : tool === "ink" || tool === "link" ? "crosshair" : "default";
      renderHud();
    };
  });

  btnCompare.onclick = () => {
    compareDrawer.classList.toggle("hidden");
    if (!compareDrawer.classList.contains("hidden")) renderCompareTable();
  };
  btnCloseCompare.onclick = () => compareDrawer.classList.add("hidden");
  btnUndo.onclick = () => {
    if (state.undo()) state.refresh();
  };
  btnRedo.onclick = () => {
    if (state.redo()) state.refresh();
  };
  btnSave.onclick = () => {
    state.closeAllPopovers();
    const bytes = state.engine.saveArchive();
    const blob = new Blob([bytes.slice()], { type: "application/zip" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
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
  btnZoom.onclick = () => {
    state.camera.zoom = 1;
    btnZoom.textContent = "100%";
    state.scheduleDraw();
  };
  btnFit.onclick = () => {
    state.fitCameraToCards(state.selectedCardIds.size > 0 ? Array.from(state.selectedCardIds) : undefined);
  };
  btnOrganize.onclick = () => state.organizeLayout();
  btnMap.onclick = () => {
    state.showMinimap = !state.showMinimap;
    btnMap.classList.toggle("active", state.showMinimap);
    state.scheduleDraw();
  };
  selOrganize.onclick = () => state.organizeLayout();
  statusGates.onclick = () => {
    const failingCards = Object.values(state.snap.cards).filter((c) => c.gates.some((g) => !g.pass));
    if (failingCards.length === 0) {
      state.fitCameraToCards();
      state.showToast("All gates passing");
      return;
    }
    gatesPopover.innerHTML = "";
    const title = document.createElement("div");
    title.className = "ctx-header";
    const totalFails = failingCards.reduce((n, c) => n + c.gates.filter((g) => !g.pass).length, 0);
    title.textContent = `Failing Constraints (${totalFails})`;
    gatesPopover.appendChild(title);

    const grouped = new Map<string, typeof failingCards>();
    for (const ce of failingCards) {
      const sub = (state.doc.cards[ce.cardId]?.tags[0] ?? "system").toUpperCase();
      const list = grouped.get(sub) ?? [];
      list.push(ce);
      grouped.set(sub, list);
    }
    for (const [sub, list] of grouped.entries()) {
      const hdr = document.createElement("div");
      hdr.className = "theme-section-label";
      hdr.textContent = `${sub} · ${list.length}`;
      gatesPopover.appendChild(hdr);
      for (const ce of list) {
        const card = state.doc.cards[ce.cardId];
        if (!card) continue;
        for (const g of ce.gates.filter((g) => !g.pass)) {
          const btn = document.createElement("button");
          btn.className = "menu-item";
          const margin =
            g.marginPct !== undefined && g.marginPct !== null ? `${g.marginPct.toFixed(0)}%` : "FAIL";
          btn.innerHTML = `<span class="ctx-label">${escapeHtml(card.name)}</span><span class="menu-shortcut" style="color:var(--fail);font-weight:600">${escapeHtml(margin)}</span>`;
          btn.onclick = () => {
            state.closeAllPopovers();
            state.selectedCardIds.clear();
            state.selectedCardIds.add(card.id);
            state.impact = state.engine.impactGraph(card.id);
            state.fitCameraToCards([card.id]);
            renderHud();
            state.scheduleDraw();
          };
          gatesPopover.appendChild(btn);
        }
      }
    }
    state.togglePopover(gatesPopover);
  };

  btnOutliner.onclick = () => {
    outlinerRail.classList.toggle("hidden");
    if (!outlinerRail.classList.contains("hidden")) renderOutliner();
  };
  btnCloseOutliner.onclick = () => outlinerRail.classList.add("hidden");
  outlinerTabTree.onclick = () => {
    state.outlinerTab = "tree";
    renderOutliner();
  };
  outlinerTabCases.onclick = () => {
    state.outlinerTab = "cases";
    renderOutliner();
  };
  outlinerSearch.oninput = () => renderOutliner();

  selAddLine.onclick = () => {
    const id = Array.from(state.selectedCardIds)[0];
    const card = id ? state.doc.cards[id] : undefined;
    const tabId = card?.model?.activeTab ?? card?.model?.tabs[0]?.id;
    const tab = card?.model?.tabs.find((t) => t.id === tabId);
    if (!card || !tab) return;
    openTransientInput(
      { x: card.bounds.x + 8, y: card.bounds.y + 62 + tab.lines.length * 25, width: card.bounds.width - 16, height: 22 },
      "",
      (val) => {
        if (!val.trim()) return;
        state.dispatch({
          expectedRevision: state.engine.revision(),
          summary: `Add equation on ${card.name}`,
          commands: [{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: [...tab.lines, val.trim()] }],
        });
        state.refresh();
      },
    );
  };
  selAddTab.onclick = () => {
    const id = Array.from(state.selectedCardIds)[0];
    const card = id ? state.doc.cards[id] : undefined;
    if (!card?.model) return;
    const n = card.model.tabs.length + 1;
    state.dispatch({
      expectedRevision: state.engine.revision(),
      summary: `Add tab on ${card.name}`,
      commands: [
        {
          op: "upsertTab",
          cardId: card.id,
          tab: {
            id: `opt-${n}`,
            name: `Option ${n}`,
            fidelity: { kind: "equations" },
            lines: card.model.tabs[0]?.lines ?? ["x = 1"],
          },
          activate: true,
        },
      ],
    });
    state.refresh();
  };
  selPlot.onclick = () => {
    const id = Array.from(state.selectedCardIds)[0];
    if (!id) return;
    if (state.plotEnabledCards.has(id)) state.plotEnabledCards.delete(id);
    else state.plotEnabledCards.add(id);
    state.recomputeCardPlots();
    state.scheduleDraw();
  };
  selMute.onclick = () => {
    const cmds = Array.from(state.selectedCardIds).map((id) => ({
      op: "setMuted" as const,
      cardId: id,
      muted: !state.doc.cards[id]?.muted,
    }));
    if (cmds.length) {
      state.dispatch({ expectedRevision: state.engine.revision(), commands: cmds });
      state.refresh();
    }
  };
  selDup.onclick = () => duplicateSelectedCards();
  selDel.onclick = () => {
    if (state.selectedCardIds.size === 0) return;
    state.dispatch({
      expectedRevision: state.engine.revision(),
      summary: "Delete cards",
      commands: [{ op: "deleteCards", cardIds: Array.from(state.selectedCardIds) }],
    });
    state.selectedCardIds.clear();
    state.impact = null;
    state.refresh();
  };
  selAlignLeft.onclick = () => alignSelectedCards("left");
  selAlignTop.onclick = () => alignSelectedCards("top");
  selDistH.onclick = () => alignSelectedCards("distH");
  selDistV.onclick = () => alignSelectedCards("distV");
  selMultiMute.onclick = () => selMute.click();
  selMultiDel.onclick = () => selDel.click();

  const controller: HudController = {
    renderHud,
    renderOutliner,
    renderCompareTable,
    positionSelectionBar,
    duplicateSelectedCards,
    openTransientInput,
    openPalette,
  };
  return controller;
}
