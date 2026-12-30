import "./style.css";
import { EngineClient } from "./engine/client.ts";
import { DEFAULT_PLANES, seedLunarBase } from "./engine/lunarStarter.ts";
import type {
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  MarkupPoint,
  Proposal,
  Rect,
} from "./engine/generated/index.ts";
import {
  LITERAL_SCRUB_RE,
  computeCardHeight,
  renderCanvas,
  type AlignGuides,
  type Camera,
  type CardPlotData,
  type DraftLinkState,
  type GrabAxisState,
  type HitRegion,
  type PieMenuState,
  type ProbeHudState,
  type ShadingLens,
  type ThemeMode,
} from "./viewport/renderer.ts";

const LENSES: ShadingLens[] = ["schematic", "margin", "provenance", "time"];

async function boot(): Promise<void> {
  let engine = await EngineClient.create("lunar-south-pole");
  seedLunarBase(engine);

  const canvas = document.getElementById("canvas") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  const btnMenu = document.getElementById("btn-menu") as HTMLButtonElement;
  const docNameEl = document.getElementById("doc-name")!;
  const fileMenu = document.getElementById("file-menu")!;
  const btnNew = document.getElementById("btn-new") as HTMLButtonElement;
  const btnDemo = document.getElementById("btn-demo") as HTMLButtonElement;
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
  const proposalBar = document.getElementById("proposal-bar")!;
  const proposalSummary = document.getElementById("proposal-summary")!;
  const proposalHunks = document.getElementById("proposal-hunks")!;
  const proposalCounter = document.getElementById("proposal-counter")!;
  const btnPropPrev = document.getElementById("btn-prop-prev") as HTMLButtonElement;
  const btnPropNext = document.getElementById("btn-prop-next") as HTMLButtonElement;
  const btnApplyProposal = document.getElementById("btn-apply-proposal") as HTMLButtonElement;
  const btnDismissProposal = document.getElementById("btn-dismiss-proposal") as HTMLButtonElement;
  const daemonBeacon = document.getElementById("daemon-beacon") as HTMLButtonElement;
  const daemonBeaconLabel = document.getElementById("daemon-beacon-label")!;
  const trustPopover = document.getElementById("trust-popover")!;
  const trustDetails = document.getElementById("trust-details")!;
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
  const toastEl = document.getElementById("toast")!;
  const btnSpawn = document.getElementById("btn-spawn") as HTMLButtonElement;
  const btnFit = document.getElementById("btn-fit") as HTMLButtonElement;
  const btnHelp = document.getElementById("btn-help") as HTMLButtonElement;
  const btnTheme = document.getElementById("btn-theme") as HTMLButtonElement;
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
  const selMultiMute = document.getElementById("sel-multi-mute") as HTMLButtonElement;
  const selMultiDel = document.getElementById("sel-multi-del") as HTMLButtonElement;

  const camera: Camera = { x: 40, y: 30, zoom: 1 };
  const selectedCardIds = new Set<string>();
  const imageCache = new Map<string, HTMLImageElement>();
  const globalPlanes: [boolean, boolean, boolean] = [true, true, true];

  let doc: Document = engine.document();
  let snap: EvaluatedSnapshot = engine.evaluateActive();
  let baselineSnap: EvaluatedSnapshot | null = null;
  let hitRegions: HitRegion[] = [];
  let selectedLinkId: string | null = null;
  let hoveredCardId: string | null = null;
  let impact: ImpactGraph | null = null;
  let activeTag: string | null = null;
  let theme: ThemeMode = "dark";
  let activeTool: "select" | "card" | "link" | "ink" | "pan" = "select";
  let outlinerTab: "tree" | "cases" = "tree";
  let failingGateCursor = 0;
  let proposalIndex = 0;
  let cachedCaseStatusRev = -1;
  let cachedCaseStatus = new Map<string, { passing: number; total: number }>();
  let lensIdx = 0;
  let inkMode = false;
  let blinkActive = false;
  let hoverPreviewCase: string | null = null;
  const plotEnabledCards = new Set<string>();
  const cardPlots = new Map<string, CardPlotData>();
  let marquee: Rect | null = null;
  let draftLink: DraftLinkState | null = null;
  let grabAxis: GrabAxisState | null = null;
  let alignGuides: AlignGuides | null = null;
  let pieMenu: PieMenuState | null = null;
  let probe: ProbeHudState | null = null;
  let scrubLabel: string | null = null;
  let lastMouseScreen = { x: 400, y: 300 };
  const proposalQueue = new Map<string, Proposal>();
  let toastTimer: number | null = null;

  let dragMode: "none" | "pan" | "move" | "grab" | "resize" | "marquee" | "ink" | "scrub" | "wire" =
    "none";
  let dragStartScreen = { x: 0, y: 0 };
  let dragStartWorld = { x: 0, y: 0 };
  let dragOrigBounds = new Map<string, Rect>();
  let resizeCardId: string | null = null;
  let inkTargetCardId: string | null = null;
  let inkPoints: MarkupPoint[] = [];
  let scrubState: {
    cardId: string;
    tabId: string;
    lineIndex: number;
    symbol: string;
    op: string;
    baseNum: number;
    tolOp: string;
    tolStr: string;
    unit: string;
    currentNum: number;
  } | null = null;

  function showToast(msg: string): void {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), 2400);
  }

  function screenToWorld(sx: number, sy: number) {
    return { x: (sx - camera.x) / camera.zoom, y: (sy - camera.y) / camera.zoom };
  }

  function worldToScreen(wx: number, wy: number) {
    return { x: wx * camera.zoom + camera.x, y: wy * camera.zoom + camera.y };
  }

  function refreshFromEngine(caseOverride?: string[]): void {
    doc = engine.document();
    snap = engine.evaluateActive(caseOverride);
    if (selectedCardIds.size === 1) {
      const [onlyId] = selectedCardIds;
      impact = doc.cards[onlyId] ? engine.impactGraph(onlyId) : null;
    } else {
      impact = null;
    }
    syncMediaImages();
    recomputeCardPlots();
    renderHud();
    if (!compareDrawer.classList.contains("hidden")) renderCompareTable();
    scheduleDraw();
  }

  function recomputeCardPlots(): void {
    cardPlots.clear();
    for (const cardId of plotEnabledCards) {
      const card = doc.cards[cardId];
      const ce = snap.cards[cardId];
      if (!card?.model || !ce) continue;
      const tabId = ce.activeTab ?? card.model.activeTab;
      const tab = card.model.tabs.find((t) => t.id === tabId) ?? card.model.tabs[0];
      if (!tab) continue;

      // Pick primary derived output on this card (prefer gate LHS, then last derived symbol)
      let outSym: string | null = null;
      let limitY: number | undefined;
      let limitOp: "<=" | ">=" | undefined;
      for (const line of tab.lines) {
        const gm = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(<=|>=)\s*(-?[\d.]+)/);
        if (gm) {
          outSym = gm[1];
          limitOp = gm[2] as "<=" | ">=";
          limitY = Number(gm[3]);
          break;
        }
      }
      if (!outSym) {
        for (const line of tab.lines) {
          const m = line.match(/^\s*([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|=)/);
          if (m && !LITERAL_SCRUB_RE.test(line)) outSym = m[1];
        }
      }

      // Collect tunable literal inputs on this card and pick the highest-sensitivity driver!
      const candidates: { sym: string; baseNum: number; unit: string }[] = [];
      for (const line of tab.lines) {
        const m = line.match(LITERAL_SCRUB_RE);
        if (!m) continue;
        const sym = m[1];
        if (card.model.symbols[sym]?.lock === "sacred") continue;
        const n = Number(m[3]);
        if (Number.isFinite(n)) {
          candidates.push({ sym, baseNum: n, unit: (m[6] ?? "").trim() || "1" });
        }
      }
      if (candidates.length === 0) continue;

      let chosen = candidates[0];
      if (outSym && candidates.length > 1) {
        const sens = engine.sensitivity(card.id, outSym);
        const bySym = new Map(
          sens.filter((s) => s.inputCardId === card.id).map((s) => [s.inputSymbol, Math.abs(s.elasticity)]),
        );
        chosen = candidates.reduce((best, cur) =>
          (bySym.get(cur.sym) ?? 0) > (bySym.get(best.sym) ?? 0) ? cur : best,
        );
      }
      const inputSym = chosen.sym;
      const baseNum = chosen.baseNum;
      const inputUnit = chosen.unit;
      const outLabel = outSym ?? inputSym;
      const outKey = `${card.id}.${outLabel}`;

      const span = Math.max(Math.abs(baseNum) * 0.45, 5);
      const minX = Math.max(1e-3, baseNum - span);
      const maxX = baseNum + span;
      const sw = engine.sweep(card.id, inputSym, minX, maxX, 25);
      const exactKey = `${card.name} · ${outLabel}`;
      const rawVal =
        sw.series[exactKey] ??
        sw.series[outKey] ??
        Object.entries(sw.series).find(([k]) => k.endsWith(` · ${outLabel}`) || k.endsWith(`.${outLabel}`))?.[1] ??
        Object.values(sw.series)[0];
      const ys = rawVal && rawVal.kind === "axisSeries" ? rawVal.values : null;
      if (!ys || ys.length < 2) continue;

      cardPlots.set(card.id, {
        inputCardId: card.id,
        inputSymbol: inputSym,
        inputUnit: sw.inputUnit || inputUnit,
        outputLabel: outLabel,
        xs: sw.xValues,
        ys,
        currentX: baseNum,
        minX,
        maxX,
        limitY,
        limitOp,
      });
    }
  }

  function syncMediaImages(): void {
    for (const card of Object.values(doc.cards)) {
      if (card.visual?.type === "media" && !imageCache.has(card.visual.asset)) {
        const bytes = engine.getAsset(card.visual.asset);
        if (bytes) {
          const blob = new Blob([bytes.slice()], { type: card.visual.mime });
          const img = new Image();
          img.onload = () => scheduleDraw();
          img.src = URL.createObjectURL(blob);
          imageCache.set(card.visual.asset, img);
        }
      }
    }
  }

  function renderHud(): void {
    docNameEl.textContent = doc.id;
    const cardCount = Object.keys(doc.cards).length;
    emptyStateEl.classList.toggle("hidden", cardCount > 0);

    // Cache Case gate counts by revision so 60fps scrubbing never recomputes CompareMatrix!
    if (cachedCaseStatusRev !== doc.revision) {
      cachedCaseStatus.clear();
      if (doc.cases.length > 0) {
        const cmp = engine.compareCases();
        for (const col of cmp.columns) {
          cachedCaseStatus.set(col.caseId, { passing: col.passingGates, total: col.totalGates });
        }
      }
      cachedCaseStatusRev = doc.revision;
    }

    const activeCaseId = snap.activeCases[0] ?? doc.cases[0]?.id;
    const makeCaseBtn = (c: (typeof doc.cases)[number]) => {
      const btn = document.createElement("button");
      btn.className = `pill-btn${c.id === activeCaseId ? " active" : ""}`;
      const col = cachedCaseStatus.get(c.id);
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
        if (c.id === activeCaseId || blinkActive) return;
        hoverPreviewCase = c.id;
        baselineSnap = snap;
        snap = engine.evaluateActive([c.id]);
        blinkActive = true;
        blinkEl.textContent = `PREVIEW: ${c.name}`;
        blinkEl.classList.remove("hidden");
        scheduleDraw();
      };
      btn.onmouseleave = () => {
        if (hoverPreviewCase !== c.id) return;
        hoverPreviewCase = null;
        blinkActive = false;
        if (baselineSnap) snap = baselineSnap;
        baselineSnap = null;
        blinkEl.textContent = "BLINK COMPARE";
        blinkEl.classList.add("hidden");
        scheduleDraw();
      };
      btn.onclick = () => {
        hoverPreviewCase = null;
        blinkActive = false;
        baselineSnap = null;
        blinkEl.textContent = "BLINK COMPARE";
        casePopover.classList.add("hidden");
        engine.dispatch({
          expectedRevision: engine.revision(),
          commands: [{ op: "setActiveCases", caseIds: [c.id] }],
        });
        refreshFromEngine();
      };
      btn.oncontextmenu = (e) => {
        e.preventDefault();
        if (c.status === "proposed") {
          engine.dispatch({
            expectedRevision: engine.revision(),
            summary: `Adopt ${c.name}`,
            commands: [{ op: "adoptCase", caseId: c.id }],
          });
          showToast(`Adopted Case: ${c.name}`);
          refreshFromEngine();
        } else if (doc.cases.length > 1) {
          engine.dispatch({
            expectedRevision: engine.revision(),
            summary: `Delete ${c.name}`,
            commands: [{ op: "deleteCase", caseId: c.id }],
          });
          showToast(`Deleted Case: ${c.name}`);
          refreshFromEngine();
        }
      };
      return btn;
    };

    // Show up to 3 Cases inline; overflow cleanly into `#case-popover` so 12+ Cases never wrap!
    casePillsEl.innerHTML = "";
    casePopover.innerHTML = "";
    const visibleCases = doc.cases.slice(0, 3);
    for (const c of visibleCases) casePillsEl.appendChild(makeCaseBtn(c));
    btnCaseMore.classList.toggle("hidden", doc.cases.length <= 3);
    if (doc.cases.length > 3) {
      btnCaseMore.textContent = `+${doc.cases.length - 3} ▾`;
      for (const c of doc.cases) casePopover.appendChild(makeCaseBtn(c));
    }

    const tags = new Set<string>();
    for (const card of Object.values(doc.cards)) {
      for (const t of card.tags) tags.add(t);
    }
    btnFilter.classList.toggle("hidden", tags.size === 0);
    btnFilter.textContent = activeTag ? `Filter: ${activeTag} ▾` : "Filter ▾";
    tagPillsEl.innerHTML = "";
    for (const t of ["All", ...Array.from(tags).sort()]) {
      const btn = document.createElement("button");
      const isAll = t === "All";
      const isActive = isAll ? activeTag === null : activeTag === t;
      btn.className = `pill-btn${isActive ? " active" : ""}`;
      btn.textContent = t;
      btn.onclick = () => {
        activeTag = isAll ? null : t;
        tagPopover.classList.add("hidden");
        renderHud();
        scheduleDraw();
      };
      tagPillsEl.appendChild(btn);
    }

    planePillsEl.querySelectorAll<HTMLButtonElement>("button[data-plane]").forEach((btn) => {
      const idx = Number(btn.dataset.plane);
      btn.classList.toggle("active", globalPlanes[idx]);
    });

    const curLens = LENSES[lensIdx];
    const hasFailingGate = snap.passingGates < snap.totalGates;
    lensGroupEl.querySelectorAll<HTMLButtonElement>("button[data-lens]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.lens === curLens);
      if (btn.dataset.lens === "margin") btn.classList.toggle("has-alert", hasFailingGate);
    });

    toolDock.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((btn) => {
      const isTool = btn.dataset.tool === activeTool;
      btn.classList.toggle("active", isTool);
    });

    blinkEl.classList.toggle("hidden", !blinkActive);
    btnLens.textContent = `Lens: ${curLens[0].toUpperCase()}${curLens.slice(1)}`;
    btnInk.classList.toggle("active", activeTool === "ink" || inkMode);
    btnUndo.disabled = !engine.canUndo();
    btnRedo.disabled = !engine.canRedo();
    btnZoom.textContent = `${Math.round(camera.zoom * 100)}%`;

    statusGates.textContent = `${snap.passingGates}/${snap.totalGates} gates`;
    statusGates.classList.toggle("fail", hasFailingGate);
    statusGates.classList.toggle("neutral", snap.totalGates === 0);
    statusPerf.textContent = `rev ${doc.revision} · ${engine.lastEvalMs.toFixed(1)} ms`;

    if (!outlinerRail.classList.contains("hidden")) renderOutliner();
  }

  function renderOutliner(): void {
    const q = outlinerSearch.value.trim().toLowerCase();
    outlinerTabTree.classList.toggle("active", outlinerTab === "tree");
    outlinerTabCases.classList.toggle("active", outlinerTab === "cases");
    outlinerBody.innerHTML = "";
    if (outlinerTab === "tree") {
      const groups = new Map<string, typeof doc.cards[string][]>();
      for (const c of Object.values(doc.cards)) {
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
          const ce = snap.cards[c.id];
          const fail = ce?.gates.some((g) => !g.pass);
          const pass = ce && ce.gates.length > 0 && !fail;
          const row = document.createElement("div");
          row.className = "rail-row";
          row.innerHTML = `<span>${escapeHtml(c.name)}</span><span class="case-dot ${fail ? "fail" : pass ? "pass" : "neutral"}"></span>`;
          row.onclick = () => {
            selectedCardIds.clear();
            selectedCardIds.add(c.id);
            impact = engine.impactGraph(c.id);
            fitCameraToCards([c.id]);
            scheduleDraw();
          };
          outlinerBody.appendChild(row);
        }
      }
    } else {
      for (const c of doc.cases) {
        if (q && !c.name.toLowerCase().includes(q)) continue;
        const col = cachedCaseStatus.get(c.id);
        const dotCls =
          col && col.total > 0 ? (col.passing === col.total ? "pass" : "fail") : "neutral";
        const row = document.createElement("div");
        row.className = "rail-row";
        row.innerHTML = `<span>${escapeHtml(c.name)}</span><span class="case-dot ${dotCls}"></span>`;
        row.onclick = () => {
          engine.dispatch({
            expectedRevision: engine.revision(),
            commands: [{ op: "setActiveCases", caseIds: [c.id] }],
          });
          refreshFromEngine();
        };
        outlinerBody.appendChild(row);
      }
    }
  }

  function renderCompareTable(): void {
    const matrix = engine.compareCases();
    const colsHtml = matrix.columns
      .map(
        (c) =>
          `<th>${escapeHtml(c.name)} <span style="color:${c.passingGates === c.totalGates ? "#15803d" : "#dc2626"}">(${c.passingGates}/${c.totalGates})</span></th>`,
      )
      .join("");
    const rowsHtml = matrix.rows
      .map((r) => {
        const cls = r.kind === "rollup" ? ' class="rollup-row"' : "";
        const cells = r.cells
          .map((cell) => {
            const delta =
              cell.deltaPct !== undefined && cell.deltaPct !== null && Math.abs(cell.deltaPct) > 0.05
                ? `<span class="${cell.deltaPct > 0 ? "delta-pos" : "delta-neg"}">${cell.deltaPct > 0 ? "+" : ""}${cell.deltaPct.toFixed(1)}%</span>`
                : "";
            return `<td>${escapeHtml(cell.formatted)}${delta}</td>`;
          })
          .join("");
        return `<tr${cls}><td>${escapeHtml(r.label)}</td>${cells}</tr>`;
      })
      .join("");
    compareTableWrap.innerHTML = `<table class="compare-table"><thead><tr><th>Metric</th>${colsHtml}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
  }

  let rafPending = false;
  function scheduleDraw(): void {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const proposalCardIds = new Set<string>();
      for (const p of proposalQueue.values()) {
        for (const id of p.diff.addedCards) proposalCardIds.add(id);
        for (const id of p.diff.updatedCards) proposalCardIds.add(id);
        for (const id of p.diff.removedCards) proposalCardIds.add(id);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      hitRegions = renderCanvas(ctx, w, h, {
        doc,
        snap,
        baselineSnap,
        camera,
        theme,
        selectedCardIds,
        selectedLinkId,
        hoveredCardId,
        impact,
        activeTag,
        globalPlanes,
        lens: LENSES[lensIdx],
        blinkActive,
        marquee,
        draftLink,
        grabAxis,
        alignGuides,
        proposalCardIds,
        cardPlots,
        pieMenu,
        probe,
        scrubLabel,
        imageCache,
      });
      positionSelectionBar();
    });
  }

  function positionSelectionBar(): void {
    if (selectedCardIds.size === 0 || dragMode !== "none") {
      selectionBar.classList.add("hidden");
      return;
    }
    const cards = Array.from(selectedCardIds)
      .map((id) => doc.cards[id])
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
    const topCenter = worldToScreen((minX + maxX) / 2, minY - 10);
    selectionBar.style.left = `${Math.max(140, Math.min(window.innerWidth - 140, topCenter.x))}px`;
    selectionBar.style.top = `${Math.max(54, topCenter.y)}px`;
    selectionBar.classList.remove("hidden");
  }

  function alignSelectedCards(mode: "left" | "top" | "distH" | "distV"): void {
    const cards = Array.from(selectedCardIds)
      .map((id) => doc.cards[id])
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
      const first = sorted[0].bounds.x;
      const last = sorted[sorted.length - 1].bounds.x;
      const step = (last - first) / (sorted.length - 1);
      sorted.forEach((c, idx) => moves.push({ cardId: c.id, x: Math.round(first + idx * step), y: c.bounds.y }));
    } else if (mode === "distV" && cards.length >= 3) {
      const sorted = [...cards].sort((a, b) => a.bounds.y - b.bounds.y);
      const first = sorted[0].bounds.y;
      const last = sorted[sorted.length - 1].bounds.y;
      const step = (last - first) / (sorted.length - 1);
      sorted.forEach((c, idx) => moves.push({ cardId: c.id, x: c.bounds.x, y: Math.round(first + idx * step) }));
    }
    if (moves.length) {
      engine.dispatch({ expectedRevision: engine.revision(), summary: `Align (${mode})`, commands: [{ op: "moveCards", moves }] });
      refreshFromEngine();
    }
  }

  function fitCameraToCards(ids?: string[]): void {
    const cards =
      ids && ids.length > 0
        ? ids.map((id) => doc.cards[id]).filter(Boolean)
        : Object.values(doc.cards);
    if (cards.length === 0) {
      camera.x = 40;
      camera.y = 30;
      camera.zoom = 1;
      scheduleDraw();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of cards) {
      const ch = computeCardHeight(c, snap.cards[c.id]);
      minX = Math.min(minX, c.bounds.x);
      minY = Math.min(minY, c.bounds.y);
      maxX = Math.max(maxX, c.bounds.x + c.bounds.width);
      maxY = Math.max(maxY, c.bounds.y + ch);
    }
    const padX = 76;
    const padY = 92;
    const vw = Math.max(320, canvas.clientWidth - padX * 2);
    const vh = Math.max(240, canvas.clientHeight - padY * 2);
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    camera.zoom = Math.min(1.12, Math.max(0.12, Math.min(vw / bw, vh / bh)));
    camera.x = canvas.clientWidth / 2 - ((minX + maxX) / 2) * camera.zoom;
    camera.y = canvas.clientHeight / 2 - ((minY + maxY) / 2) * camera.zoom;
    btnZoom.textContent = `${Math.round(camera.zoom * 100)}%`;
    scheduleDraw();
  }

  function duplicateSelectedCards(): void {
    if (selectedCardIds.size === 0) return;
    const beforeIds = new Set(Object.keys(doc.cards));
    const commands = Array.from(selectedCardIds)
      .map((id) => doc.cards[id])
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
    engine.dispatch({
      expectedRevision: engine.revision(),
      summary: "Duplicate card(s)",
      commands,
    });
    refreshFromEngine();
    selectedCardIds.clear();
    for (const id of Object.keys(doc.cards)) {
      if (!beforeIds.has(id)) selectedCardIds.add(id);
    }
    scheduleDraw();
  }

  function openTransientInput(
    rect: Rect,
    initialValue: string,
    onCommit: (val: string) => void,
  ): void {
    const screenPos = worldToScreen(rect.x, rect.y);
    inlineHost.style.left = `${screenPos.x}px`;
    inlineHost.style.top = `${screenPos.y}px`;
    inlineHost.style.width = `${Math.max(180, rect.width * camera.zoom)}px`;
    inlineHost.style.height = `${Math.max(24, rect.height * camera.zoom)}px`;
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
      if (e.key === "Enter") {
        e.preventDefault();
        const val = input.value;
        close();
        onCommit(val);
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    input.onblur = () => close();
  }

  function cancelActiveDrag(): void {
    if (dragMode === "move" || dragMode === "grab" || dragMode === "resize") {
      for (const [id, orig] of dragOrigBounds) {
        if (doc.cards[id]) doc.cards[id].bounds = { ...orig };
      }
    }
    dragMode = "none";
    grabAxis = null;
    scrubState = null;
    scrubLabel = null;
    draftLink = null;
    marquee = null;
    resizeCardId = null;
    refreshFromEngine();
  }

  function commitMoveDrag(): void {
    const moves = [];
    for (const [id, orig] of dragOrigBounds) {
      const cur = doc.cards[id]?.bounds;
      if (
        cur &&
        (Math.abs(cur.x - orig.x) > 0.5 ||
          Math.abs(cur.y - orig.y) > 0.5 ||
          Math.abs(cur.width - orig.width) > 0.5 ||
          Math.abs(cur.height - orig.height) > 0.5)
      ) {
        moves.push({
          cardId: id,
          x: Math.round(cur.x),
          y: Math.round(cur.y),
          width: Math.round(cur.width),
          height: Math.round(cur.height),
        });
      }
    }
    dragMode = "none";
    grabAxis = null;
    resizeCardId = null;
    if (moves.length > 0) {
      engine.dispatch({
        expectedRevision: engine.revision(),
        summary: "Move/resize cards",
        commands: [{ op: "moveCards", moves }],
      });
      refreshFromEngine();
    } else {
      scheduleDraw();
    }
  }

  // Pointer interactions
  canvas.addEventListener("pointerdown", (e) => {
    const world = screenToWorld(e.clientX, e.clientY);
    dragStartScreen = { x: e.clientX, y: e.clientY };
    dragStartWorld = world;

    if (dragMode === "grab") {
      if (e.button === 2) cancelActiveDrag();
      else commitMoveDrag();
      return;
    }

    fileMenu.classList.add("hidden");
    casePopover.classList.add("hidden");
    tagPopover.classList.add("hidden");
    trustPopover.classList.add("hidden");

    if (e.button === 1 || (e.button === 0 && activeTool === "pan")) {
      dragMode = "pan";
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    // Check specific interactive HitRegions top-down
    for (const r of hitRegions) {
      if (!pointInRect(world.x, world.y, r.rect)) continue;

      if (r.kind === "resize") {
        dragMode = "resize";
        resizeCardId = r.cardId;
        dragOrigBounds.clear();
        dragOrigBounds.set(r.cardId, { ...doc.cards[r.cardId].bounds });
        canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (r.kind === "tab" && r.tabId) {
        engine.dispatch({
          expectedRevision: engine.revision(),
          commands: [{ op: "setActiveTab", cardId: r.cardId, tabId: r.tabId }],
        });
        refreshFromEngine();
        return;
      }
      if (r.kind === "addTab") {
        const card = doc.cards[r.cardId];
        const count = (card?.model?.tabs.length ?? 0) + 1;
        const activeTab = card?.model?.tabs.find((t) => t.id === card.model?.activeTab);
        engine.dispatch({
          expectedRevision: engine.revision(),
          summary: `Add Tab ${count}`,
          commands: [
            {
              op: "upsertTab",
              cardId: r.cardId,
              tab: {
                id: `tab-${Date.now()}`,
                name: `Option ${count}`,
                fidelity: { kind: "equations" },
                lines: activeTab ? [...activeTab.lines] : ["x = 1"],
              },
              activate: true,
            },
          ],
        });
        refreshFromEngine();
        return;
      }
      if (r.kind === "addLine" && r.tabId) {
        const card = doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        if (tab) {
          openTransientInput(r.rect, "", (val) => {
            if (!val.trim()) return;
            engine.dispatch({
              expectedRevision: engine.revision(),
              summary: `Add equation on ${card.name}`,
              commands: [
                {
                  op: "patchTabLines",
                  cardId: r.cardId,
                  tabId: r.tabId!,
                  lines: [...tab.lines, val.trim()],
                },
              ],
            });
            refreshFromEngine();
          });
        }
        return;
      }
      if (r.kind === "count") {
        const card = doc.cards[r.cardId];
        if (card) {
          openTransientInput(r.rect, String(card.count), (val) => {
            const n = Number(val);
            if (Number.isFinite(n) && n >= 0) {
              engine.dispatch({
                expectedRevision: engine.revision(),
                summary: `Set ${card.name} count = ${n}`,
                commands: [{ op: "setCount", cardId: card.id, count: n }],
              });
              refreshFromEngine();
            }
          });
        }
        return;
      }
      if (r.kind === "outHandle" && r.symbol) {
        dragMode = "wire";
        draftLink = {
          fromCardId: r.cardId,
          fromSymbol: r.symbol,
          startWorld: { x: r.rect.x + r.rect.width / 2, y: r.rect.y + r.rect.height / 2 },
          cursorWorld: world,
          snappedTarget: null,
        };
        canvas.setPointerCapture(e.pointerId);
        scheduleDraw();
        return;
      }
      if (r.kind === "link" && r.linkId) {
        selectedLinkId = r.linkId;
        selectedCardIds.clear();
        impact = null;
        scheduleDraw();
        return;
      }
      if (r.kind === "gate" && r.lineIndex !== undefined && r.tabId) {
        const ce = snap.cards[r.cardId];
        const gate = ce?.gates.find((g) => g.lineIndex === r.lineIndex);
        if (gate && !gate.pass) {
          runUnitSafeGoalSeek(r.cardId, r.tabId, r.lineIndex, gate.raw);
          return;
        }
      }
      if (r.kind === "scrub" && r.lineIndex !== undefined && r.symbol && r.tabId) {
        const card = doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        const line = tab?.lines[r.lineIndex] ?? "";
        const m = line.match(LITERAL_SCRUB_RE);
        if (m) {
          const [, , op, numStr, tolOp = "", tolStr = "", unitRaw = ""] = m;
          const baseNum = Number(numStr);
          const unit = unitRaw.trim() || "1";
          if (Number.isFinite(baseNum)) {
            dragMode = "scrub";
            scrubState = {
              cardId: r.cardId,
              tabId: r.tabId,
              lineIndex: r.lineIndex,
              symbol: r.symbol,
              op,
              baseNum,
              tolOp,
              tolStr,
              unit,
              currentNum: baseNum,
            };
            canvas.setPointerCapture(e.pointerId);
            return;
          }
        }
      }
    }

    const hits = engine.hitTest(world.x, world.y);
    if (inkMode && hits.length > 0) {
      dragMode = "ink";
      inkTargetCardId = hits[0];
      const b = doc.cards[inkTargetCardId].bounds;
      inkPoints = [{ u: (world.x - b.x) / b.width, v: (world.y - b.y) / b.height }];
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    selectedLinkId = null;
    if (hits.length > 0) {
      const topId = hits[0];
      if (!e.shiftKey && !selectedCardIds.has(topId)) selectedCardIds.clear();
      selectedCardIds.add(topId);
      dragMode = "move";
      dragOrigBounds.clear();
      for (const id of selectedCardIds) {
        if (doc.cards[id]) dragOrigBounds.set(id, { ...doc.cards[id].bounds });
      }
      impact = selectedCardIds.size === 1 ? engine.impactGraph(topId) : null;
      canvas.setPointerCapture(e.pointerId);
      scheduleDraw();
    } else {
      selectedCardIds.clear();
      impact = null;
      dragMode = "marquee";
      marquee = { x: world.x, y: world.y, width: 0, height: 0 };
      canvas.setPointerCapture(e.pointerId);
      scheduleDraw();
    }
  });

  function runUnitSafeGoalSeek(
    cardId: string,
    tabId: string,
    gateLineIdx: number,
    gateRaw: string,
  ): void {
    const card = doc.cards[cardId];
    const tab = card?.model?.tabs.find((t) => t.id === tabId);
    const ce = snap.cards[cardId];
    if (!card || !tab || !ce) return;

    // Pick first tunable (non-sacred) literal on this card using evaluated SI value directly (no unit hacks!)
    for (let i = 0; i < tab.lines.length; i++) {
      const m = tab.lines[i].match(LITERAL_SCRUB_RE);
      if (!m) continue;
      const [, sym, op] = m;
      if (card.model?.symbols[sym]?.lock === "sacred") continue;
      const symEval = ce.symbols[sym];
      const siVal =
        symEval?.value.kind === "scalar"
          ? symEval.value.value
          : symEval?.value.kind === "ensemble"
            ? symEval.value.nominal
            : null;
      if (siVal === null || !Number.isFinite(siVal)) continue;

      const seek = engine.solveFor(
        cardId,
        gateLineIdx,
        cardId,
        sym,
        siVal * 0.05,
        Math.max(siVal * 3.0, 10),
      );
      if (seek.converged) {
        const nextLines = [...tab.lines];
        nextLines[i] = `${sym} ${op} ${seek.inputFormatted}`;
        engine.dispatch({
          expectedRevision: engine.revision(),
          summary: `Goal-seek ${sym} for ${gateRaw}`,
          commands: [{ op: "patchTabLines", cardId, tabId, lines: nextLines }],
        });
        showToast(`Solved ${sym} = ${seek.inputFormatted}`);
        refreshFromEngine();
        return;
      }
    }
    showToast(`Goal-seek could not bracket a solution for ${gateRaw}`);
  }

  canvas.addEventListener("pointermove", (e) => {
    lastMouseScreen = { x: e.clientX, y: e.clientY };
    const world = screenToWorld(e.clientX, e.clientY);

    if (pieMenu) {
      const dx = e.clientX - pieMenu.screenX;
      const dy = e.clientY - pieMenu.screenY;
      if (Math.hypot(dx, dy) > 22) {
        pieMenu.hovered =
          Math.abs(dx) > Math.abs(dy)
            ? dx > 0
              ? "margin"
              : "time"
            : dy < 0
              ? "schematic"
              : "provenance";
      } else {
        pieMenu.hovered = null;
      }
      scheduleDraw();
      return;
    }

    if (dragMode === "none") {
      // Update cursor & hovered card for crisp affordances
      const hoveredHit = hitRegions.find((r) => pointInRect(world.x, world.y, r.rect));
      canvas.style.cursor =
        hoveredHit?.kind === "scrub"
          ? "ew-resize"
          : hoveredHit?.kind === "outHandle" || hoveredHit?.kind === "inHandle"
            ? "crosshair"
            : hoveredHit?.kind === "resize"
              ? "nwse-resize"
              : hoveredHit?.kind === "tab" ||
                  hoveredHit?.kind === "addTab" ||
                  hoveredHit?.kind === "addLine" ||
                  hoveredHit?.kind === "gate" ||
                  hoveredHit?.kind === "count" ||
                  hoveredHit?.kind === "link"
                ? "pointer"
                : inkMode
                  ? "crosshair"
                  : "default";

      const hits = engine.hitTest(world.x, world.y);
      const nextHover = hits[0] ?? null;
      if (nextHover !== hoveredCardId) {
        hoveredCardId = nextHover;
        scheduleDraw();
      }

      // Live Alt-Hover Probe HUD (Ensemble + Sensitivity tornado bars!)
      if (e.altKey && nextHover) {
        const card = doc.cards[nextHover];
        const ce = snap.cards[nextHover];
        if (card && ce) {
          const symList = Object.values(ce.symbols).slice(0, 3);
          const ensSym = symList.find((s) => s.value.kind === "ensemble");
          const firstSym = symList[0]?.symbol;
          const sens = firstSym
            ? engine
                .sensitivity(nextHover, firstSym)
                .slice(0, 3)
                .map((s) => ({ label: s.inputSymbol, elasticity: s.elasticity }))
            : [];
          probe = {
            worldX: world.x,
            worldY: world.y,
            title: `Probe · ${card.name}`,
            lines: symList.map((s) => `${s.symbol}: ${s.formatted}`),
            sensitivities: sens,
            ensemble:
              ensSym && ensSym.value.kind === "ensemble"
                ? {
                    min: ensSym.value.min,
                    nominal: ensSym.value.nominal,
                    max: ensSym.value.max,
                    draws: ensSym.value.draws,
                  }
                : undefined,
          };
          scheduleDraw();
          return;
        }
      }
      if (probe) {
        probe = null;
        scheduleDraw();
      }
      return;
    }

    if (dragMode === "pan") {
      camera.x += e.clientX - dragStartScreen.x;
      camera.y += e.clientY - dragStartScreen.y;
      dragStartScreen = { x: e.clientX, y: e.clientY };
      scheduleDraw();
    } else if (dragMode === "scrub" && scrubState) {
      const dx = e.clientX - dragStartScreen.x;
      const stepScale = e.shiftKey ? 0.001 : 0.008;
      const delta = dx * Math.max(1, Math.abs(scrubState.baseNum)) * stepScale;
      const nextVal = Number((scrubState.baseNum + delta).toPrecision(4));
      scrubState.currentNum = nextVal;
      scrubLabel = `Scrub ${scrubState.symbol} = ${nextVal} ${scrubState.unit === "1" ? "" : scrubState.unit} (Esc cancel)`.trim();
      snap = engine.previewEvaluate([
        {
          cardId: scrubState.cardId,
          symbol: scrubState.symbol,
          value: nextVal,
          unit: scrubState.unit,
        },
      ]);
      renderHud();
      scheduleDraw();
    } else if (dragMode === "wire" && draftLink) {
      draftLink.cursorWorld = world;
      // Snap to hovered input handle on another card!
      const snapHit = hitRegions.find(
        (r) =>
          r.kind === "inHandle" &&
          r.cardId !== draftLink!.fromCardId &&
          r.symbol &&
          pointInRect(world.x, world.y, {
            x: r.rect.x - 16,
            y: r.rect.y - 6,
            width: r.rect.width + 32,
            height: r.rect.height + 12,
          }),
      );
      draftLink.snappedTarget =
        snapHit && snapHit.symbol
          ? {
              cardId: snapHit.cardId,
              symbol: snapHit.symbol,
              point: { x: snapHit.rect.x + 10, y: snapHit.rect.y + 8 },
            }
          : null;
      scheduleDraw();
    } else if (dragMode === "resize" && resizeCardId) {
      const orig = dragOrigBounds.get(resizeCardId);
      if (orig && doc.cards[resizeCardId]) {
        doc.cards[resizeCardId].bounds.width = Math.max(180, orig.width + (world.x - dragStartWorld.x));
        doc.cards[resizeCardId].bounds.height = Math.max(100, orig.height + (world.y - dragStartWorld.y));
        scheduleDraw();
      }
    } else if (dragMode === "move" || dragMode === "grab") {
      let dx = world.x - dragStartWorld.x;
      let dy = world.y - dragStartWorld.y;
      if (grabAxis?.axis === "x") dy = 0;
      if (grabAxis?.axis === "y") dx = 0;
      alignGuides = null;
      const firstEntry = dragOrigBounds.entries().next().value as [string, Rect] | undefined;
      if (firstEntry) {
        const [, leadOrig] = firstEntry;
        const candX = leadOrig.x + dx;
        const candY = leadOrig.y + dy;
        let snapX: number | undefined;
        let snapY: number | undefined;
        const SNAP = 6 / camera.zoom;
        for (const other of Object.values(doc.cards)) {
          if (dragOrigBounds.has(other.id)) continue;
          if (grabAxis?.axis !== "y" && Math.abs(candX - other.bounds.x) < SNAP) {
            dx = other.bounds.x - leadOrig.x;
            snapX = other.bounds.x;
          }
          if (grabAxis?.axis !== "x" && Math.abs(candY - other.bounds.y) < SNAP) {
            dy = other.bounds.y - leadOrig.y;
            snapY = other.bounds.y;
          }
        }
        if (snapX !== undefined || snapY !== undefined) alignGuides = { x: snapX, y: snapY };
      }
      for (const [id, orig] of dragOrigBounds) {
        if (doc.cards[id]) {
          doc.cards[id].bounds.x = orig.x + dx;
          doc.cards[id].bounds.y = orig.y + dy;
        }
      }
      scheduleDraw();
    } else if (dragMode === "marquee" && marquee) {
      marquee.width = world.x - marquee.x;
      marquee.height = world.y - marquee.y;
      scheduleDraw();
    } else if (dragMode === "ink" && inkTargetCardId) {
      const b = doc.cards[inkTargetCardId].bounds;
      inkPoints.push({ u: (world.x - b.x) / b.width, v: (world.y - b.y) / b.height });
      doc.cards[inkTargetCardId].markup = [
        ...doc.cards[inkTargetCardId].markup.filter((s) => s.id !== "__draft__"),
        { id: "__draft__", color: "#dc2626", width: 2.2, points: inkPoints },
      ];
      scheduleDraw();
    }
  });

  canvas.addEventListener("pointerup", () => {
    if (dragMode === "grab") return; // G-grab confirms on next click or Enter
    if (dragMode === "scrub" && scrubState) {
      if (Math.abs(scrubState.currentNum - scrubState.baseNum) > 1e-9) {
        const card = doc.cards[scrubState.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === scrubState!.tabId);
        if (tab) {
          const nextLines = [...tab.lines];
          const tolPart = scrubState.tolOp ? ` ${scrubState.tolOp} ${scrubState.tolStr}` : "";
          const unitPart = scrubState.unit === "1" ? "" : ` ${scrubState.unit}`;
          nextLines[scrubState.lineIndex] =
            `${scrubState.symbol} ${scrubState.op} ${scrubState.currentNum}${tolPart}${unitPart}`;
          engine.dispatch({
            expectedRevision: engine.revision(),
            summary: `Scrub ${scrubState.symbol}`,
            commands: [
              {
                op: "patchTabLines",
                cardId: scrubState.cardId,
                tabId: scrubState.tabId,
                lines: nextLines,
              },
            ],
          });
        }
      }
      scrubState = null;
      scrubLabel = null;
      dragMode = "none";
      refreshFromEngine();
    } else if (dragMode === "wire" && draftLink) {
      const snapped = draftLink.snappedTarget;
      const hits = engine.hitTest(draftLink.cursorWorld.x, draftLink.cursorWorld.y);
      const targetId = snapped?.cardId ?? hits.find((id) => id !== draftLink!.fromCardId);
      const targetSym = snapped?.symbol ?? draftLink.fromSymbol;
      if (targetId) {
        engine.dispatch({
          expectedRevision: engine.revision(),
          summary: `Link ${draftLink.fromCardId}.${draftLink.fromSymbol} -> ${targetId}.${targetSym}`,
          commands: [
            {
              op: "addLink",
              link: {
                id: "",
                from: {
                  anchor: "symbol",
                  cardId: draftLink.fromCardId,
                  symbol: draftLink.fromSymbol,
                },
                to: {
                  anchor: "symbol",
                  cardId: targetId,
                  symbol: targetSym,
                },
                kind: { type: "flow" },
                muted: false,
                waypoints: [],
              },
            },
          ],
        });
        refreshFromEngine();
      }
      draftLink = null;
      dragMode = "none";
      scheduleDraw();
    } else if (dragMode === "move" || dragMode === "resize") {
      alignGuides = null;
      commitMoveDrag();
    } else if (dragMode === "marquee" && marquee) {
      const hits = engine.queryRect(marquee.x, marquee.y, marquee.width, marquee.height);
      selectedCardIds.clear();
      for (const id of hits) selectedCardIds.add(id);
      marquee = null;
      dragMode = "none";
      scheduleDraw();
    } else if (dragMode === "ink" && inkTargetCardId && inkPoints.length >= 2) {
      engine.dispatch({
        expectedRevision: engine.revision(),
        summary: "Attach ink markup",
        commands: [
          {
            op: "attachMarkup",
            cardId: inkTargetCardId,
            strokes: [
              { id: `ink-${Date.now()}`, color: "#dc2626", width: 2.2, points: inkPoints },
            ],
          },
        ],
      });
      inkTargetCardId = null;
      inkPoints = [];
      dragMode = "none";
      refreshFromEngine();
    } else {
      dragMode = "none";
    }
  });

  canvas.addEventListener("dblclick", (e) => {
    const world = screenToWorld(e.clientX, e.clientY);
    for (const r of hitRegions) {
      if (!pointInRect(world.x, world.y, r.rect)) continue;
      if (r.kind === "title") {
        const card = doc.cards[r.cardId];
        if (card) {
          openTransientInput(r.rect, card.name, (val) => {
            if (!val.trim()) return;
            engine.dispatch({
              expectedRevision: engine.revision(),
              summary: `Rename ${card.name} -> ${val.trim()}`,
              commands: [{ op: "updateCard", cardId: card.id, patch: { name: val.trim() } }],
            });
            refreshFromEngine();
          });
        }
        return;
      }
      if (r.kind === "line" && r.tabId && r.lineIndex !== undefined) {
        const card = doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        if (tab) {
          openTransientInput(r.rect, tab.lines[r.lineIndex] ?? "", (val) => {
            const nextLines = [...tab.lines];
            if (!val.trim()) nextLines.splice(r.lineIndex!, 1); // empty deletes line!
            else nextLines[r.lineIndex!] = val.trim();
            engine.dispatch({
              expectedRevision: engine.revision(),
              summary: `Edit line on ${card.name}`,
              commands: [
                { op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: nextLines },
              ],
            });
            refreshFromEngine();
          });
        }
        return;
      }
    }
    // Double-click empty canvas -> spawn Card at cursor & immediately open first equation!
    const beforeIds = new Set(Object.keys(doc.cards));
    engine.dispatch({
      expectedRevision: engine.revision(),
      summary: "Quick-create Card on canvas",
      commands: [
        {
          op: "addCard",
          card: {
            id: "",
            name: "Component",
            revision: 0,
            bounds: { x: Math.round(world.x - 130), y: Math.round(world.y - 40), width: 270, height: 120 },
            planes: DEFAULT_PLANES,
            tags: ["scratch"],
            muted: false,
            count: 1,
            model: {
              tabs: [
                {
                  id: "default",
                  name: "Default",
                  fidelity: { kind: "equations" },
                  lines: ["x = 10 kW"],
                },
              ],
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
    refreshFromEngine();
    const newId = Object.keys(doc.cards).find((id) => !beforeIds.has(id));
    if (newId) {
      selectedCardIds.clear();
      selectedCardIds.add(newId);
      const nc = doc.cards[newId];
      openTransientInput(
        { x: nc.bounds.x + 8, y: nc.bounds.y + 62, width: nc.bounds.width - 16, height: 22 },
        "x = 10 kW",
        (val) => {
          if (!val.trim()) return;
          engine.dispatch({
            expectedRevision: engine.revision(),
            summary: `Edit equation on ${nc.name}`,
            commands: [{ op: "patchTabLines", cardId: newId, tabId: "default", lines: [val.trim()] }],
          });
          refreshFromEngine();
        },
      );
    }
  });

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * 0.002);
        const before = screenToWorld(e.clientX, e.clientY);
        camera.zoom = Math.min(3, Math.max(0.25, camera.zoom * factor));
        camera.x = e.clientX - before.x * camera.zoom;
        camera.y = e.clientY - before.y * camera.zoom;
      } else {
        camera.x -= e.deltaX;
        camera.y -= e.deltaY;
      }
      scheduleDraw();
    },
    { passive: false },
  );

  canvas.addEventListener("dragover", (e) => e.preventDefault());
  canvas.addEventListener("drop", async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file || !file.type.startsWith("image/")) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const hash = engine.putAsset(bytes, file.type, file.name);
    const pos = screenToWorld(e.clientX, e.clientY);
    engine.dispatch({
      expectedRevision: engine.revision(),
      summary: `Drop image ${file.name}`,
      commands: [
        {
          op: "addCard",
          card: {
            id: "",
            name: file.name,
            revision: 0,
            bounds: { x: Math.round(pos.x), y: Math.round(pos.y), width: 280, height: 220 },
            planes: DEFAULT_PLANES,
            tags: ["reference"],
            muted: false,
            count: 1,
            visual: { type: "media", asset: hash, mime: file.type, naturalW: 640, naturalH: 480 },
            markup: [],
            metadata: {},
          },
        },
      ],
    });
    refreshFromEngine();
  });

  // Keyboard shortcuts (Blender + Photoshop + NX muscle memory)
  window.addEventListener("keydown", (e) => {
    if (document.activeElement?.tagName === "INPUT") return;

    if (e.key === "Escape" && dragMode !== "none") {
      e.preventDefault();
      cancelActiveDrag();
      return;
    }
    if (dragMode === "grab") {
      if (e.key.toLowerCase() === "x" && grabAxis) {
        grabAxis.axis = grabAxis.axis === "x" ? "none" : "x";
        scheduleDraw();
        return;
      }
      if (e.key.toLowerCase() === "y" && grabAxis) {
        grabAxis.axis = grabAxis.axis === "y" ? "none" : "y";
        scheduleDraw();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        commitMoveDrag();
        return;
      }
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey ? engine.redo() : engine.undo()) refreshFromEngine();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selectedLinkId) {
        engine.dispatch({
          expectedRevision: engine.revision(),
          summary: "Delete link",
          commands: [{ op: "deleteLinks", linkIds: [selectedLinkId] }],
        });
        selectedLinkId = null;
        refreshFromEngine();
        return;
      }
      if (selectedCardIds.size > 0) {
        engine.dispatch({
          expectedRevision: engine.revision(),
          summary: "Delete cards",
          commands: [{ op: "deleteCards", cardIds: Array.from(selectedCardIds) }],
        });
        selectedCardIds.clear();
        impact = null;
        refreshFromEngine();
        return;
      }
    }
    if (e.key.toLowerCase() === "g" && selectedCardIds.size > 0) {
      e.preventDefault();
      dragMode = "grab";
      dragStartWorld = screenToWorld(lastMouseScreen.x, lastMouseScreen.y);
      dragOrigBounds.clear();
      for (const id of selectedCardIds) {
        if (doc.cards[id]) dragOrigBounds.set(id, { ...doc.cards[id].bounds });
      }
      const firstId = Array.from(selectedCardIds)[0];
      const fb = doc.cards[firstId]?.bounds;
      grabAxis = {
        axis: "none",
        originWorld: fb ? { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 } : dragStartWorld,
      };
      scheduleDraw();
      return;
    }
    if (e.altKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      outlinerRail.classList.toggle("hidden");
      if (!outlinerRail.classList.contains("hidden")) renderOutliner();
      return;
    }
    if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") || e.key === "/") {
      e.preventDefault();
      spawnPalette.classList.remove("hidden");
      spawnInput.value = "";
      paletteResults.innerHTML = "";
      spawnInput.focus();
      return;
    }
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
      if (e.key.toLowerCase() === "v") {
        activeTool = "select";
        inkMode = false;
        renderHud();
        return;
      }
      if (e.key.toLowerCase() === "l") {
        activeTool = "link";
        inkMode = false;
        renderHud();
        return;
      }
      if (e.key.toLowerCase() === "h") {
        activeTool = "pan";
        inkMode = false;
        renderHud();
        return;
      }
    }
    if (e.key.toLowerCase() === "t" && !e.metaKey && !e.ctrlKey) {
      theme = theme === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = theme;
      scheduleDraw();
      return;
    }
    if (e.key.toLowerCase() === "p" && !e.metaKey && !e.ctrlKey && selectedCardIds.size === 1) {
      const id = Array.from(selectedCardIds)[0];
      if (plotEnabledCards.has(id)) plotEnabledCards.delete(id);
      else plotEnabledCards.add(id);
      recomputeCardPlots();
      scheduleDraw();
      return;
    }
    if (e.key.toLowerCase() === "f" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      fitCameraToCards(selectedCardIds.size > 0 ? Array.from(selectedCardIds) : undefined);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      duplicateSelectedCards();
      return;
    }
    if (e.key === "?") {
      helpPopover.classList.toggle("hidden");
      return;
    }
    if (e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      spawnPalette.classList.remove("hidden");
      spawnInput.value = "";
      spawnInput.focus();
      return;
    }
    if (e.key.toLowerCase() === "z" && !e.repeat) {
      pieMenu = { screenX: lastMouseScreen.x, screenY: lastMouseScreen.y, hovered: null };
      scheduleDraw();
      return;
    }
    if (e.key.toLowerCase() === "i") {
      inkMode = !inkMode;
      renderHud();
      return;
    }
    if (e.key.toLowerCase() === "c") {
      compareDrawer.classList.toggle("hidden");
      if (!compareDrawer.classList.contains("hidden")) renderCompareTable();
      return;
    }
    if (e.key.toLowerCase() === "m") {
      if (selectedLinkId) {
        const cur = doc.links[selectedLinkId]?.muted ?? false;
        engine.dispatch({
          expectedRevision: engine.revision(),
          commands: [{ op: "setLinkMuted", linkId: selectedLinkId, muted: !cur }],
        });
        refreshFromEngine();
        return;
      }
      if (selectedCardIds.size > 0) {
        const cmds = Array.from(selectedCardIds).map((id) => ({
          op: "setMuted" as const,
          cardId: id,
          muted: !doc.cards[id]?.muted,
        }));
        engine.dispatch({ expectedRevision: engine.revision(), commands: cmds });
        refreshFromEngine();
        return;
      }
    }
    if (e.code === "Space" && !blinkActive) {
      e.preventDefault();
      blinkActive = true;
      baselineSnap = snap;
      const altCase =
        doc.cases.find((c) => c.id !== (snap.activeCases[0] ?? "nominal"))?.id ?? "nominal";
      refreshFromEngine([altCase]);
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "z" && pieMenu) {
      lensIdx = pieMenu.hovered ? LENSES.indexOf(pieMenu.hovered) : (lensIdx + 1) % LENSES.length;
      pieMenu = null;
      renderHud();
      scheduleDraw();
      return;
    }
    if (e.code === "Space" && blinkActive) {
      blinkActive = false;
      baselineSnap = null;
      refreshFromEngine();
    }
  });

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
      const center = screenToWorld(canvas.clientWidth / 2, canvas.clientHeight / 2);
      const beforeIds = new Set(Object.keys(doc.cards));
      engine.dispatch({
        expectedRevision: engine.revision(),
        summary: `Spawn ${name}`,
        commands: [
          {
            op: "addCard",
            card: {
              id: "",
              name,
              revision: 0,
              bounds: {
                x: Math.round(center.x - 130),
                y: Math.round(center.y - 70),
                width: 260,
                height: 120,
              },
              planes: DEFAULT_PLANES,
              tags: ["scratch"],
              muted: false,
              count: 1,
              model: {
                tabs: [
                  {
                    id: "default",
                    name: "Default",
                    fidelity: { kind: "equations" },
                    lines: [`value = ${valExpr}`],
                  },
                ],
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
      refreshFromEngine();
      const newId = Object.keys(doc.cards).find((id) => !beforeIds.has(id));
      if (newId) {
        selectedCardIds.clear();
        selectedCardIds.add(newId);
        selectedLinkId = null;
        impact = engine.impactGraph(newId);
        scheduleDraw();
      }
    }
  };

  // Header button handlers
  btnNew.onclick = async () => {
    fileMenu.classList.add("hidden");
    engine = await EngineClient.create(`blank-${Date.now()}`);
    selectedCardIds.clear();
    selectedLinkId = null;
    impact = null;
    activeTag = null;
    refreshFromEngine();
    showToast("Blank canvas ready — press Shift+A to add a Card");
  };
  btnDemo.onclick = async () => {
    fileMenu.classList.add("hidden");
    engine = await EngineClient.create("lunar-south-pole");
    seedLunarBase(engine);
    selectedCardIds.clear();
    selectedLinkId = null;
    impact = null;
    activeTag = null;
    refreshFromEngine();
    fitCameraToCards();
  };
  btnAddCase.onclick = () => {
    const idx = doc.cases.length + 1;
    const id = `case-${Date.now()}`;
    engine.dispatch({
      expectedRevision: engine.revision(),
      summary: `Create Case ${idx}`,
      commands: [
        {
          op: "upsertCase",
          case: {
            id,
            name: `Case ${idx}`,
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
    refreshFromEngine();
  };
  planePillsEl.querySelectorAll<HTMLButtonElement>("button[data-plane]").forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.plane);
      globalPlanes[idx] = !globalPlanes[idx];
      renderHud();
      scheduleDraw();
    };
  });
  btnLens.onclick = () => {
    lensIdx = (lensIdx + 1) % LENSES.length;
    renderHud();
    scheduleDraw();
  };
  btnSpawn.onclick = () => {
    spawnPalette.classList.remove("hidden");
    spawnInput.value = "";
    spawnInput.focus();
  };
  btnFit.onclick = () => {
    fitCameraToCards(selectedCardIds.size > 0 ? Array.from(selectedCardIds) : undefined);
  };
  btnHelp.onclick = () => {
    helpPopover.classList.toggle("hidden");
  };
  btnMenu.onclick = () => fileMenu.classList.toggle("hidden");
  btnMenuHelp.onclick = () => {
    fileMenu.classList.add("hidden");
    helpPopover.classList.toggle("hidden");
  };
  btnCaseMore.onclick = () => casePopover.classList.toggle("hidden");
  btnFilter.onclick = () => tagPopover.classList.toggle("hidden");
  btnOutliner.onclick = () => {
    outlinerRail.classList.toggle("hidden");
    if (!outlinerRail.classList.contains("hidden")) renderOutliner();
  };
  btnCloseOutliner.onclick = () => outlinerRail.classList.add("hidden");
  outlinerTabTree.onclick = () => {
    outlinerTab = "tree";
    renderOutliner();
  };
  outlinerTabCases.onclick = () => {
    outlinerTab = "cases";
    renderOutliner();
  };
  outlinerSearch.oninput = () => renderOutliner();
  btnCmd.onclick = () => {
    spawnPalette.classList.remove("hidden");
    spawnInput.value = "";
    paletteResults.innerHTML = "";
    spawnInput.focus();
  };
  btnZoom.onclick = () => {
    camera.zoom = 1;
    btnZoom.textContent = "100%";
    scheduleDraw();
  };
  statusGates.onclick = () => {
    const failingCards = Object.values(snap.cards).filter((c) => c.gates.some((g) => !g.pass));
    if (failingCards.length === 0) {
      fitCameraToCards();
      return;
    }
    const target = failingCards[failingGateCursor % failingCards.length];
    failingGateCursor++;
    selectedCardIds.clear();
    selectedCardIds.add(target.cardId);
    impact = engine.impactGraph(target.cardId);
    fitCameraToCards([target.cardId]);
    scheduleDraw();
  };
  emptyNewCard.onclick = () => {
    spawnPalette.classList.remove("hidden");
    spawnInput.value = "";
    spawnInput.focus();
  };
  emptyLoadDemo.onclick = () => btnDemo.click();
  selAlignLeft.onclick = () => alignSelectedCards("left");
  selAlignTop.onclick = () => alignSelectedCards("top");
  selDistH.onclick = () => alignSelectedCards("distH");
  selDistV.onclick = () => alignSelectedCards("distV");
  selMultiMute.onclick = () => selMute.click();
  selMultiDel.onclick = () => selDel.click();

  lensGroupEl.querySelectorAll<HTMLButtonElement>("button[data-lens]").forEach((btn) => {
    btn.onclick = () => {
      const idx = LENSES.indexOf(btn.dataset.lens as ShadingLens);
      if (idx >= 0) {
        lensIdx = idx;
        renderHud();
        scheduleDraw();
      }
    };
  });
  toolDock.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((btn) => {
    btn.onclick = () => {
      const tool = btn.dataset.tool as "select" | "card" | "link" | "ink" | "pan";
      if (tool === "card") {
        spawnPalette.classList.remove("hidden");
        spawnInput.value = "";
        spawnInput.focus();
        return;
      }
      activeTool = tool;
      inkMode = tool === "ink";
      canvas.style.cursor = tool === "pan" ? "grab" : tool === "ink" || tool === "link" ? "crosshair" : "default";
      renderHud();
    };
  });

  // Live fuzzy jump/command results inside `#spawn-palette`
  spawnInput.oninput = () => {
    const q = spawnInput.value.trim().toLowerCase();
    paletteResults.innerHTML = "";
    if (!q) return;
    const matches = Object.values(doc.cards)
      .filter((c) => c.name.toLowerCase().includes(q) || c.tags.some((t) => t.toLowerCase().includes(q)))
      .slice(0, 5);
    for (const c of matches) {
      const item = document.createElement("div");
      item.className = "palette-item";
      item.innerHTML = `<span>Jump: ${escapeHtml(c.name)}</span><span class="status-muted">${escapeHtml(c.tags[0] ?? "")}</span>`;
      item.onclick = () => {
        spawnPalette.classList.add("hidden");
        selectedCardIds.clear();
        selectedCardIds.add(c.id);
        impact = engine.impactGraph(c.id);
        fitCameraToCards([c.id]);
        scheduleDraw();
      };
      paletteResults.appendChild(item);
    }
  };

  btnTheme.onclick = () => {
    fileMenu.classList.add("hidden");
    theme = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    scheduleDraw();
  };
  selPlot.onclick = () => {
    const id = Array.from(selectedCardIds)[0];
    if (!id) return;
    if (plotEnabledCards.has(id)) plotEnabledCards.delete(id);
    else plotEnabledCards.add(id);
    recomputeCardPlots();
    scheduleDraw();
  };
  selAddLine.onclick = () => {
    const id = Array.from(selectedCardIds)[0];
    const card = id ? doc.cards[id] : undefined;
    const tabId = card?.model?.activeTab ?? card?.model?.tabs[0]?.id;
    const tab = card?.model?.tabs.find((t) => t.id === tabId);
    if (!card || !tab) return;
    const y = card.bounds.y + 62 + tab.lines.length * 24;
    openTransientInput({ x: card.bounds.x + 8, y, width: card.bounds.width - 16, height: 22 }, "", (val) => {
      if (!val.trim()) return;
      engine.dispatch({
        expectedRevision: engine.revision(),
        summary: `Add equation on ${card.name}`,
        commands: [{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: [...tab.lines, val.trim()] }],
      });
      refreshFromEngine();
    });
  };
  selAddTab.onclick = () => {
    const id = Array.from(selectedCardIds)[0];
    const card = id ? doc.cards[id] : undefined;
    if (!card?.model) return;
    const n = card.model.tabs.length + 1;
    const newTabId = `opt-${n}`;
    engine.dispatch({
      expectedRevision: engine.revision(),
      summary: `Add tab on ${card.name}`,
      commands: [
        {
          op: "upsertTab",
          cardId: card.id,
          tab: {
            id: newTabId,
            name: `Option ${n}`,
            fidelity: { kind: "equations" },
            lines: card.model.tabs[0]?.lines ?? ["x = 1"],
          },
          activate: true,
        },
      ],
    });
    refreshFromEngine();
  };
  selMute.onclick = () => {
    const cmds = Array.from(selectedCardIds).map((id) => ({
      op: "setMuted" as const,
      cardId: id,
      muted: !doc.cards[id]?.muted,
    }));
    if (cmds.length) {
      engine.dispatch({ expectedRevision: engine.revision(), commands: cmds });
      refreshFromEngine();
    }
  };
  selDup.onclick = () => duplicateSelectedCards();
  selDel.onclick = () => {
    if (selectedCardIds.size === 0) return;
    engine.dispatch({
      expectedRevision: engine.revision(),
      summary: "Delete cards",
      commands: [{ op: "deleteCards", cardIds: Array.from(selectedCardIds) }],
    });
    selectedCardIds.clear();
    impact = null;
    refreshFromEngine();
  };
  btnInk.onclick = () => {
    inkMode = !inkMode;
    renderHud();
  };
  btnCompare.onclick = () => {
    compareDrawer.classList.toggle("hidden");
    if (!compareDrawer.classList.contains("hidden")) renderCompareTable();
  };
  btnCloseCompare.onclick = () => compareDrawer.classList.add("hidden");
  btnUndo.onclick = () => {
    if (engine.undo()) refreshFromEngine();
  };
  btnRedo.onclick = () => {
    if (engine.redo()) refreshFromEngine();
  };
  btnSave.onclick = () => {
    const bytes = engine.saveArchive();
    const blob = new Blob([bytes.slice()], { type: "application/zip" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${doc.id}.manifold`;
    a.click();
  };
  inputOpen.onchange = async () => {
    const file = inputOpen.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    engine.loadArchive(bytes);
    selectedCardIds.clear();
    refreshFromEngine();
  };

  // Optional live `manifoldd` bidirectional sync + WebSocket Proposal Diff overlay
  // (`?daemon=http://127.0.0.1:7742&token=<bearer>`)
  const urlParams = new URLSearchParams(window.location.search);
  const daemonUrl = urlParams.get("daemon");
  const daemonToken = urlParams.get("token") ?? "";
  if (daemonUrl) {
    const authHeaders = (jsonBody = false): Record<string, string> => {
      const h: Record<string, string> = {};
      if (daemonToken) h["Authorization"] = `Bearer ${daemonToken}`;
      if (jsonBody) h["Content-Type"] = "application/json";
      return h;
    };

    const formatProposalDiff = (p: Proposal): string => {
      const d = p.diff;
      const parts: string[] = [];
      if (d.addedCards.length) parts.push(`+${d.addedCards.length} card${d.addedCards.length > 1 ? "s" : ""}`);
      if (d.updatedCards.length) parts.push(`~${d.updatedCards.length} updated`);
      if (d.removedCards.length) parts.push(`-${d.removedCards.length} removed`);
      if (d.addedLinks.length) parts.push(`+${d.addedLinks.length} link${d.addedLinks.length > 1 ? "s" : ""}`);
      if (d.removedLinks.length) parts.push(`-${d.removedLinks.length} link${d.removedLinks.length > 1 ? "s" : ""}`);
      const sem = d.semanticChanges
        .slice(0, 3)
        .map((c) => ("symbol" in c ? `${c.symbol}: ${c.before ?? "∅"} → ${c.after ?? "∅"}` : ""))
        .filter(Boolean);
      const gates = p.gateDeltas
        .slice(0, 2)
        .map((g) => `${g.beforePass == null ? "NEW" : g.beforePass ? "PASS" : "FAIL"}→${g.afterPass == null ? "DEL" : g.afterPass ? "PASS" : "FAIL"}`);
      const qPrefix = proposalQueue.size > 1 ? `[1/${proposalQueue.size}] ` : "";
      const detail = [...parts, ...sem, ...gates].join(" · ");
      return `${qPrefix}Proposal: ${p.batch.summary ?? p.proposalId}${detail ? ` — ${detail}` : ""}`;
    };

    const renderProposalBar = () => {
      const list = Array.from(proposalQueue.values());
      daemonBeacon.classList.remove("hidden");
      daemonBeaconLabel.textContent = list.length > 0 ? `Live · ${list.length}` : "Live";
      compareDrawer.classList.toggle("with-rail", list.length > 0);
      if (list.length === 0) {
        proposalBar.classList.add("hidden");
        return;
      }
      proposalIndex = ((proposalIndex % list.length) + list.length) % list.length;
      const p = list[proposalIndex];
      proposalCounter.textContent = `${proposalIndex + 1}/${list.length}`;
      proposalSummary.textContent = formatProposalDiff(p);

      proposalHunks.innerHTML = "";
      const isStale = p.baseRevision !== doc.revision;
      if (isStale) {
        const warn = document.createElement("div");
        warn.className = "hunk-card hunk-fail";
        warn.textContent = `STALE: staged at rev ${p.baseRevision}, live is rev ${doc.revision}`;
        proposalHunks.appendChild(warn);
      }
      for (const g of p.gateDeltas) {
        const row = document.createElement("div");
        const improved = g.afterPass === true && g.beforePass !== true;
        row.className = `hunk-card ${improved ? "hunk-pass" : g.afterPass === false ? "hunk-fail" : ""}`;
        row.textContent = `Gate: ${g.gateRaw} (${g.beforePass == null ? "NEW" : g.beforePass ? "PASS" : "FAIL"} → ${g.afterPass == null ? "DEL" : g.afterPass ? "PASS" : "FAIL"})`;
        row.onclick = () => fitCameraToCards([g.cardId]);
        proposalHunks.appendChild(row);
      }
      for (const cid of [...p.diff.addedCards, ...p.diff.updatedCards, ...p.diff.removedCards]) {
        const tag = p.diff.addedCards.includes(cid)
          ? "+ ADD"
          : p.diff.removedCards.includes(cid)
            ? "- DEL"
            : "~ UPD";
        const row = document.createElement("div");
        row.className = "hunk-card";
        row.textContent = `${tag} ${doc.cards[cid]?.name ?? cid}`;
        row.onclick = () => {
          if (doc.cards[cid]) fitCameraToCards([cid]);
        };
        proposalHunks.appendChild(row);
      }
      proposalBar.classList.remove("hidden");
    };

    daemonBeacon.onclick = () => {
      trustDetails.innerHTML = `<span>Endpoint</span><span>${escapeHtml(daemonUrl)}</span><span>Auth</span><span>Bearer (session)</span><span>Boundary</span><span>Agent: Read + Propose</span><span>Sync</span><span>rev ${doc.revision}</span>`;
      trustPopover.classList.toggle("hidden");
    };
    btnPropPrev.onclick = () => {
      proposalIndex--;
      renderProposalBar();
    };
    btnPropNext.onclick = () => {
      proposalIndex++;
      renderProposalBar();
    };

    const syncArchiveFromDaemon = async () => {
      const res = await fetch(`${daemonUrl}/api/archive`, { headers: authHeaders() });
      if (!res.ok) return;
      const bytes = new Uint8Array(await res.arrayBuffer());
      engine.loadArchive(bytes);
      refreshFromEngine();
    };

    // Bidirectional sync: mirror browser `engine.dispatch`, `undo`, `redo` to `manifoldd`.
    let syncingToDaemon = false;
    const rawDispatch = engine.dispatch.bind(engine);
    engine.dispatch = (batch) => {
      const res = rawDispatch(batch);
      if (!syncingToDaemon) {
        syncingToDaemon = true;
        void fetch(`${daemonUrl}/api/dispatch`, {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify(batch),
        })
          .then(async (r) => {
            if (r.status === 409) {
              showToast("Workspace updated externally — resyncing");
              await syncArchiveFromDaemon();
            }
          })
          .finally(() => {
            syncingToDaemon = false;
          });
      }
      return res;
    };
    const rawUndo = engine.undo.bind(engine);
    engine.undo = () => {
      const changed = rawUndo();
      if (changed) {
        void fetch(`${daemonUrl}/api/undo`, { method: "POST", headers: authHeaders() });
      }
      return changed;
    };
    const rawRedo = engine.redo.bind(engine);
    engine.redo = () => {
      const changed = rawRedo();
      if (changed) {
        void fetch(`${daemonUrl}/api/redo`, { method: "POST", headers: authHeaders() });
      }
      return changed;
    };

    void syncArchiveFromDaemon();
    const wsUrl = `${daemonUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(daemonToken)}`;
    const ws = new WebSocket(wsUrl);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === "state") {
          if (Array.isArray(msg.proposals)) {
            proposalQueue.clear();
            for (const p of msg.proposals as Proposal[]) proposalQueue.set(p.proposalId, p);
            renderProposalBar();
          }
          if (typeof msg.revision !== "number" || msg.revision !== engine.revision()) {
            void syncArchiveFromDaemon();
          }
        } else if (msg.type === "proposal" && msg.proposal) {
          const p = msg.proposal as Proposal;
          proposalQueue.set(p.proposalId, p);
          renderProposalBar();
        } else if (msg.type === "proposalDismissed" && typeof msg.proposalId === "string") {
          proposalQueue.delete(msg.proposalId);
          renderProposalBar();
        }
      } catch {
        /* ignore malformed ws frame */
      }
    };
    btnApplyProposal.onclick = async () => {
      const active = proposalQueue.values().next().value as Proposal | undefined;
      if (!active) return;
      const res = await fetch(`${daemonUrl}/api/proposals/${active.proposalId}/apply`, {
        method: "POST",
        headers: authHeaders(),
      });
      if (res.ok) {
        proposalQueue.delete(active.proposalId);
        renderProposalBar();
        await syncArchiveFromDaemon();
        showToast("Proposal applied");
      } else if (res.status === 409) {
        const err = await res.json().catch(() => ({}));
        showToast(`Proposal stale (rev ${err.expectedRevision ?? "?"} vs ${err.currentRevision ?? "?"}) — Dismiss to clear`);
      } else {
        showToast(`Apply failed (HTTP ${res.status})`);
      }
    };
    btnDismissProposal.onclick = async () => {
      const active = proposalQueue.values().next().value as Proposal | undefined;
      if (!active) return;
      await fetch(`${daemonUrl}/api/proposals/${active.proposalId}/dismiss`, {
        method: "POST",
        headers: authHeaders(),
      });
      proposalQueue.delete(active.proposalId);
      renderProposalBar();
    };
  }

  window.addEventListener("resize", () => scheduleDraw());
  (window as unknown as Record<string, unknown>).__MANIFOLD__ = {
    getEngine: () => engine,
    get engine() {
      return engine;
    },
    refreshFromEngine,
  };

  refreshFromEngine();
  fitCameraToCards();
}

function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

function escapeHtml(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

boot();
