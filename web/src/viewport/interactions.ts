import type { EvaluatedSnapshot, MarkupPoint, Rect } from "../engine/generated/index.ts";
import {
  activeTabOf,
  addCardLine,
  addCardTab,
  cardsByTag,
  LENSES,
  makeCard,
  muteCards,
  parseAssignSym,
  pointInRect,
  type AppState,
} from "../state.ts";
import { ACTIONS } from "../ui/actions.ts";
import { handleCanvasContextMenu } from "../ui/contextMenu.ts";
import type { HudController } from "../ui/hud.ts";
import { PLOT_PAD_L, PLOT_PAD_R } from "./overlays.ts";
import { axisSeriesToPlotData, computeCardHeight, LITERAL_SCRUB_RE, type DraftLinkState } from "./renderer.ts";

type DragMode =
  | { kind: "none" }
  | { kind: "pan"; startScreen: { x: number; y: number } }
  | { kind: "move" | "grab"; startWorld: { x: number; y: number }; origBounds: Map<string, Rect> }
  | { kind: "resize"; cardId: string; startWorld: { x: number; y: number }; orig: Rect }
  | { kind: "marquee"; startWorld: { x: number; y: number } }
  | { kind: "ink"; cardId: string; points: MarkupPoint[] }
  | { kind: "wire" }
  | { kind: "poke"; cardId: string }
  | {
      kind: "plotScrub"; cardId: string; rect: Rect; isSweep: boolean;
      currentX: number; minX: number; maxX: number;
      inputSymbol: string; inputUnit: string; outputLabel: string; outputUnit: string;
      xs: number[]; ys: number[];
    }
  | {
      kind: "scrub"; startScreenX: number; cardId: string; tabId: string; lineIndex: number;
      symbol: string; op: string; baseNum: number; tolOp: string; tolStr: string; unit: string; currentNum: number;
    };

const CURSOR_BY_KIND: Partial<Record<string, string>> = {
  scrub: "ew-resize", plot: "ew-resize", outHandle: "crosshair", inHandle: "crosshair", resize: "nwse-resize",
  tab: "pointer", addTab: "pointer", addLine: "pointer", gate: "pointer", count: "pointer", link: "pointer", csvBadge: "pointer",
};

export function initInteractions(state: AppState, hud: HudController): void {
  const { canvas } = state;
  const helpPopover = document.getElementById("help-popover")!;

  let mode: DragMode = { kind: "none" };
  const setMode = (next: DragMode) => {
    mode = next;
    state.isDragging = next.kind !== "none";
  };

  const runAction = (id: string) => {
    const act = ACTIONS.find((a) => a.id === id);
    if (act && (!act.when || act.when(state))) act.run(state, hud);
  };

  const snapshotBounds = (ids: Iterable<string>): Map<string, Rect> => {
    const map = new Map<string, Rect>();
    const ghosts: Rect[] = [];
    for (const id of ids) {
      const c = state.doc.cards[id];
      if (!c) continue;
      map.set(id, { ...c.bounds });
      ghosts.push({ ...c.bounds, height: computeCardHeight(c, state.snap.cards[id], state.cardPlots.has(id)) });
    }
    state.dragGhosts = ghosts.length > 0 ? ghosts : null;
    return map;
  };

  function hitTestCardInMemory(wx: number, wy: number): string | null {
    const cards = Object.values(state.doc.cards);
    for (let i = cards.length - 1; i >= 0; i--) {
      const c = cards[i];
      const h = computeCardHeight(c, state.snap.cards[c.id], state.cardPlots.has(c.id));
      if (wx >= c.bounds.x && wx <= c.bounds.x + c.bounds.width && wy >= c.bounds.y && wy <= c.bounds.y + h) return c.id;
    }
    return null;
  }

  function commitLiteralOrOverride(
    cardId: string,
    tabId: string,
    lineIndex: number,
    sym: string,
    op: string,
    rhs: string,
  ): void {
    const activeCase = state.getNonNominalCase();
    if (activeCase) {
      state.commit(
        [{ op: "upsertCase", case: { ...activeCase, overrides: { ...activeCase.overrides, [`${cardId}.${sym}`]: rhs } } }],
        `Override ${sym} in ${activeCase.name}`,
      );
      state.showToast(`Override ${sym} = ${rhs} in ${activeCase.name}`);
      return;
    }
    const tab = state.doc.cards[cardId]?.model?.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const nextLines = [...tab.lines];
    nextLines[lineIndex] = `${sym} ${op} ${rhs}`;
    state.commit([{ op: "patchTabLines", cardId, tabId, lines: nextLines }], `Scrub ${sym}`);
  }

  function primaryOutputSymbol(cardId: string): string | null {
    const tab = activeTabOf(state.doc.cards[cardId], state.snap.cards[cardId]);
    if (tab) {
      let fallback: string | null = null, derived: string | null = null;
      for (const line of tab.lines) {
        const sym = parseAssignSym(line);
        if (!sym) continue;
        if (!fallback) fallback = sym;
        if (!LITERAL_SCRUB_RE.test(line)) derived = sym;
      }
      if (derived || fallback) return derived ?? fallback;
    }
    const ce = state.snap.cards[cardId];
    return ce ? Object.keys(ce.symbols)[0] ?? null : null;
  }

  function finishScrub(committed: boolean, preBaseline: EvaluatedSnapshot | null): void {
    state.scrubLabel = null;
    setMode({ kind: "none" });
    if (committed && preBaseline) {
      state.baselineSnap = preBaseline;
      state.deltaFadeUntil = performance.now() + 800;
      state.scheduleDraw();
    } else {
      state.baselineSnap = null;
      state.deltaFadeUntil = 0;
      if (!committed) state.refresh();
    }
  }

  function applyPlotScrub(pm: Extract<DragMode, { kind: "plotScrub" }>, worldX: number): void {
    const px0 = pm.rect.x + PLOT_PAD_L;
    const pw = Math.max(1, pm.rect.width - PLOT_PAD_L - PLOT_PAD_R);
    const t = Math.max(0, Math.min(1, (worldX - px0) / pw));
    const xVal = Number((pm.minX + t * (pm.maxX - pm.minX)).toPrecision(4));
    pm.currentX = xVal;
    const xUnit = pm.inputUnit && pm.inputUnit !== "1" ? ` ${pm.inputUnit}` : "";
    const yUnit = pm.outputUnit && pm.outputUnit !== "1" ? ` ${pm.outputUnit}` : "";
    if (pm.isSweep) {
      const plot = state.cardPlots.get(pm.cardId);
      if (plot) plot.currentX = xVal;
      state.scrubLabel = `${pm.inputSymbol} = ${xVal}${xUnit}`;
      state.snap = state.engine.previewEvaluate([
        { cardId: pm.cardId, symbol: pm.inputSymbol, value: xVal, unit: pm.inputUnit || "1" },
      ]);
      hud.renderHud();
    } else {
      state.plotCursorX.set(pm.cardId, xVal);
      const yVal = pm.ys[Math.min(pm.xs.length - 1, Math.max(0, Math.round(t * (pm.xs.length - 1))))];
      const yStr = Number.isFinite(yVal) ? `${Number(yVal.toPrecision(4))}${yUnit}` : "—";
      state.scrubLabel = `${pm.inputSymbol} = ${xVal}${xUnit} → ${pm.outputLabel} = ${yStr}`;
    }
    state.scheduleDraw();
  }

  function cancelActiveDrag(): void {
    if (mode.kind === "move" || mode.kind === "grab") {
      for (const [id, orig] of mode.origBounds) if (state.doc.cards[id]) state.doc.cards[id].bounds = { ...orig };
    } else if (mode.kind === "resize" && state.doc.cards[mode.cardId]) {
      state.doc.cards[mode.cardId].bounds = { ...mode.orig };
    }
    setMode({ kind: "none" });
    state.grabAxis = null;
    state.alignGuides = null;
    state.dragGhosts = null;
    state.scrubLabel = null;
    state.baselineSnap = null;
    state.deltaFadeUntil = 0;
    state.draftLink = null;
    state.marquee = null;
    state.refresh();
  }

  function commitMoveDrag(): void {
    const moves: { cardId: string; x: number; y: number; width?: number; height?: number }[] = [];
    if (mode.kind === "move" || mode.kind === "grab") {
      for (const [id, orig] of mode.origBounds) {
        const cur = state.doc.cards[id]?.bounds;
        if (cur && (Math.abs(cur.x - orig.x) > 0.5 || Math.abs(cur.y - orig.y) > 0.5)) {
          moves.push({ cardId: id, x: Math.round(cur.x), y: Math.round(cur.y) });
        }
      }
    } else if (mode.kind === "resize") {
      const cur = state.doc.cards[mode.cardId]?.bounds;
      if (cur && (Math.abs(cur.width - mode.orig.width) > 0.5 || Math.abs(cur.height - mode.orig.height) > 0.5)) {
        moves.push({
          cardId: mode.cardId,
          x: Math.round(cur.x),
          y: Math.round(cur.y),
          width: Math.round(cur.width),
          height: Math.round(cur.height),
        });
      }
    }
    setMode({ kind: "none" });
    state.grabAxis = null;
    state.alignGuides = null;
    state.dragGhosts = null;
    if (moves.length > 0) state.commit([{ op: "moveCards", moves }], "Move/resize card(s)");
    else state.refresh();
  }

  function runUnitSafeGoalSeek(cardId: string, tabId: string, lineIndex: number): void {
    const card = state.doc.cards[cardId];
    const tab = card?.model?.tabs.find((t) => t.id === tabId);
    if (!card || !tab) return;
    for (let i = 0; i < tab.lines.length; i++) {
      const m = tab.lines[i].match(LITERAL_SCRUB_RE);
      if (!m) continue;
      const [, sym, op, numStr, tolOp, tolStr, unitStr] = m;
      if (card.model?.symbols[sym]?.lock === "sacred") continue;
      const base = Number(numStr);
      const unit = (unitStr ?? "").trim() || "1";
      const [lo, hi] = base > 0 ? [base * 0.1, base * 4.0]
        : base < 0 ? [base * 4.0, base * 0.1]
        : [-10, 10];
      const res = state.engine.solveFor(cardId, lineIndex, cardId, sym, lo, hi);
      if (res.converged && Number.isFinite(res.inputValue)) {
        const nextLines = [...tab.lines];
        const unitPart = unit === "1" ? "" : ` ${unit}`;
        const solved = Number(res.inputValue.toPrecision(4));
        nextLines[i] = `${sym} ${op} ${solved}${tolOp ? ` ${tolOp} ${tolStr}` : ""}${unitPart}`;
        state.commit([{ op: "patchTabLines", cardId, tabId, lines: nextLines }], `Goal-Seek ${sym}`);
        state.showToast(`Goal-Seek solved ${sym} = ${solved}${unitPart}`);
        return;
      }
    }
    state.showToast("Goal-Seek: no tunable literal input found on this card");
  }

  canvas.addEventListener("contextmenu", (e) => {
    if (mode.kind === "grab") {
      e.preventDefault();
      cancelActiveDrag();
      return;
    }
    handleCanvasContextMenu(e, state, hud);
  });

  canvas.addEventListener("pointerdown", (e) => {
    const world = state.screenToWorld(e.clientX, e.clientY);
    state.closeAllPopovers();
    document.getElementById("csv-editor-popover")?.remove();

    if (mode.kind === "grab") {
      if (e.button === 2) cancelActiveDrag();
      else commitMoveDrag();
      return;
    }
    if (e.button === 1 || (e.button === 0 && state.activeTool === "pan")) {
      setMode({ kind: "pan", startScreen: { x: e.clientX, y: e.clientY } });
      return;
    }
    if (e.button !== 0) return;
    if (e.button === 0 && state.activeTool === "link") {
      let fromCardId: string | null = null, fromSymbol: string | null = null, startWorld = world;
      for (let idx = state.hitRegions.length - 1; idx >= 0; idx--) {
        const r = state.hitRegions[idx];
        if (!pointInRect(world.x, world.y, r.rect)) continue;
        const card = state.doc.cards[r.cardId];
        const sym = (r.kind === "outHandle" || r.kind === "scrub") ? r.symbol
          : r.kind === "line" && r.tabId && r.lineIndex !== undefined
            ? parseAssignSym(card?.model?.tabs.find((t) => t.id === r.tabId)?.lines[r.lineIndex] ?? "")
            : undefined;
        if (card && sym) {
          fromCardId = r.cardId; fromSymbol = sym;
          startWorld = { x: card.bounds.x + card.bounds.width, y: r.rect.y + 9 };
          break;
        }
      }
      if (!fromCardId) {
        const hitId = state.engine.hitTest(world.x, world.y)[0];
        const card = hitId ? state.doc.cards[hitId] : undefined;
        if (card) {
          fromCardId = hitId; fromSymbol = primaryOutputSymbol(hitId);
          startWorld = { x: card.bounds.x + card.bounds.width, y: card.bounds.y + card.bounds.height * 0.5 };
        }
      }
      if (fromCardId && fromSymbol) {
        setMode({ kind: "wire" });
        state.draftLink = { fromCardId, fromSymbol, startWorld, cursorWorld: world, snappedTarget: null };
        state.scheduleDraw();
        return;
      }
    }

    for (let idx = state.hitRegions.length - 1; idx >= 0; idx--) {
      const r = state.hitRegions[idx];
      if (!pointInRect(world.x, world.y, r.rect)) continue;

      if (r.kind === "bundle" && r.linkIds?.length) {
        state.selectedCardIds.clear();
        state.selectedLinkId = null;
        state.selectedBundleLinkIds = r.linkIds;
        state.impact = null;
        state.showToast(`Interface ${r.bundleKey ?? ""} (${r.linkIds.length} flow${r.linkIds.length > 1 ? "s" : ""}) · press M to mute`);
        state.scheduleDraw();
        return;
      }
      if (r.kind === "title" && e.altKey) {
        const card = state.doc.cards[r.cardId];
        if (card) {
          setMode({ kind: "poke", cardId: card.id });
          state.commit([{ op: "setMuted", cardId: card.id, muted: !card.muted }], `N-1 poke ${card.name}`);
          state.showToast(`N-1 Poke: ${card.name} ${!card.muted ? "offline" : "restored"} (release to snap back)`);
          return;
        }
      }
      if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag) {
        const ids = cardsByTag(state.doc, r.subsystemTag).map((c) => c.id);
        if (ids.length > 0) {
          state.selectedLinkId = null;
          state.selectedBundleLinkIds = null;
          state.selectedCardIds = new Set(ids);
          state.impact = null;
          setMode({ kind: "move", startWorld: world, origBounds: snapshotBounds(ids) });
          hud.renderHud();
          state.scheduleDraw();
          return;
        }
      }
      if (r.kind === "resize") {
        const b = state.doc.cards[r.cardId]?.bounds;
        if (b) setMode({ kind: "resize", cardId: r.cardId, startWorld: world, orig: { ...b } });
        return;
      }
      if (r.kind === "outHandle" && r.symbol) {
        setMode({ kind: "wire" });
        state.draftLink = {
          fromCardId: r.cardId,
          fromSymbol: r.symbol,
          startWorld: { x: r.rect.x + 10, y: r.rect.y + 9 },
          cursorWorld: world,
          snappedTarget: null,
        };
        state.scheduleDraw();
        return;
      }
      if (r.kind === "scrub" && r.tabId && r.lineIndex !== undefined && r.symbol) {
        const m = state.doc.cards[r.cardId]?.model?.tabs.find((t) => t.id === r.tabId)?.lines[r.lineIndex]?.match(LITERAL_SCRUB_RE);
        if (m) {
          const baseNum = Number(m[3]);
          state.baselineSnap = state.snap;
          state.deltaFadeUntil = 0;
          setMode({
            kind: "scrub", startScreenX: e.clientX, cardId: r.cardId, tabId: r.tabId, lineIndex: r.lineIndex,
            symbol: m[1], op: m[2], baseNum, tolOp: m[4] ?? "", tolStr: m[5] ?? "", unit: (m[6] ?? "").trim() || "1", currentNum: baseNum,
          });
          return;
        }
      }
      if (r.kind === "gate" && r.tabId && r.lineIndex !== undefined) {
        const gateKey = `${r.cardId}:${r.lineIndex}`;
        if (state.backSolvePreview?.key === gateKey) {
          state.applyBackSolvePreview();
          return;
        }
        const gateEval = state.snap.cards[r.cardId]?.gates.find((g) => g.lineIndex === r.lineIndex);
        if (!gateEval || !gateEval.pass) {
          if (state.previewBackSolve({ gateCardId: r.cardId, gateLineIndex: r.lineIndex })) return;
        }
        runUnitSafeGoalSeek(r.cardId, r.tabId, r.lineIndex);
        return;
      }
      if (r.kind === "tab" && r.tabId) {
        state.commit([{ op: "setActiveTab", cardId: r.cardId, tabId: r.tabId }]);
        return;
      }
      if ((r.kind as string) === "csvBadge") { hud.openCsvEditor(r.cardId); return; }
      if (r.kind === "addTab") { addCardTab(state, r.cardId); return; }
      if (r.kind === "addLine" && r.tabId) {
        hud.openTransientInput(r.rect, "", (val) => addCardLine(state, r.cardId, r.tabId!, val), { autocomplete: true });
        return;
      }
      if (r.kind === "count") {
        const card = state.doc.cards[r.cardId];
        if (card) {
          if (e.shiftKey) {
            const curActive = card.activeCount ?? card.count;
            const nextActive = curActive > 0 ? Math.max(0, curActive - 1) : card.count;
            state.commit([{ op: "setCount", cardId: card.id, count: card.count, activeCount: nextActive }], `N-1 ${card.name} (${nextActive}/${card.count}×)`);
            state.showToast(`${card.name}: ${nextActive}/${card.count}× active`);
            return;
          }
          if (e.altKey) {
            const nextCount = card.count + 1;
            const nextActive = card.activeCount !== undefined && card.activeCount !== null ? card.activeCount + 1 : nextCount;
            state.commit([{ op: "setCount", cardId: card.id, count: nextCount, activeCount: nextActive }], `Increment ${card.name} count`);
            state.showToast(`${card.name}: ${nextCount}×`);
            return;
          }
          hud.openTransientInput(r.rect, String(card.count), (val) => {
            const n = Number(val);
            if (Number.isFinite(n) && n >= 0) state.commit([{ op: "setCount", cardId: card.id, count: n }], `Set count on ${card.name}`);
          });
        }
        return;
      }
      if (r.kind === "plot") {
        const sweepPlot = state.cardPlots.get(r.cardId);
        const plot = sweepPlot ?? axisSeriesToPlotData(state.doc.cards[r.cardId], state.snap.cards[r.cardId], state.plotCursorX.get(r.cardId));
        if (plot) {
          if (sweepPlot) {
            state.baselineSnap = state.snap;
            state.deltaFadeUntil = 0;
          }
          const pm: Extract<DragMode, { kind: "plotScrub" }> = {
            kind: "plotScrub", cardId: r.cardId, rect: r.rect, isSweep: Boolean(sweepPlot),
            currentX: plot.currentX, minX: plot.minX, maxX: plot.maxX,
            inputSymbol: plot.inputSymbol, inputUnit: plot.inputUnit,
            outputLabel: plot.outputLabel, outputUnit: plot.outputUnit ?? "", xs: plot.xs, ys: plot.ys,
          };
          setMode(pm);
          applyPlotScrub(pm, world.x);
          return;
        }
      }
      if (r.kind === "link" && r.linkId) {
        state.selectedLinkId = r.linkId;
        state.selectedCardIds.clear();
        state.impact = null;
        state.scheduleDraw();
        return;
      }
    }

    const hits = state.engine.hitTest(world.x, world.y);
    if (hits.length > 0) {
      const topId = hits[0];
      state.selectedLinkId = null;
      if (state.inkMode || state.activeTool === "ink") {
        const b = state.doc.cards[topId].bounds;
        setMode({ kind: "ink", cardId: topId, points: [{ u: (world.x - b.x) / b.width, v: (world.y - b.y) / b.height }] });
        return;
      }
      if (!e.shiftKey && !state.selectedCardIds.has(topId)) state.selectedCardIds.clear();
      state.selectedCardIds.add(topId);
      state.impact = state.selectedCardIds.size === 1 ? state.engine.impactGraph(topId) : null;
      setMode({ kind: "move", startWorld: world, origBounds: snapshotBounds(state.selectedCardIds) });
      state.scheduleDraw();
    } else {
      state.selectedCardIds.clear();
      state.selectedLinkId = null;
      state.selectedBundleLinkIds = null;
      state.impact = null;
      state.marquee = { x: world.x, y: world.y, width: 0, height: 0 };
      setMode({ kind: "marquee", startWorld: world });
      state.scheduleDraw();
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    state.lastMouseScreen = { x: e.clientX, y: e.clientY };
    const world = state.screenToWorld(e.clientX, e.clientY);

    if (state.pieMenu) {
      const dx = e.clientX - state.pieMenu.screenX;
      const dy = e.clientY - state.pieMenu.screenY;
      state.pieMenu.hovered = Math.hypot(dx, dy) < 22 ? null
        : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "margin" : "time")
        : dy < 0 ? "schematic" : "provenance";
      state.scheduleDraw();
      return;
    }

    if (mode.kind === "none") {
      const nextHover = hitTestCardInMemory(world.x, world.y);
      if (nextHover !== state.hoveredCardId) {
        state.hoveredCardId = nextHover;
        state.scheduleDraw();
      }
      let cursor = state.activeTool === "pan" ? "grab" : state.activeTool === "ink" || state.activeTool === "link" ? "crosshair" : "default";
      let nextSubHover: string | null = null;
      let nextBundleHover: string | null = null;
      for (let i = state.hitRegions.length - 1; i >= 0; i--) {
        const r = state.hitRegions[i];
        if (!pointInRect(world.x, world.y, r.rect)) continue;
        if (r.kind === "bundle" && r.bundleKey) { nextBundleHover = r.bundleKey; cursor = "pointer"; break; }
        if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag) {
          nextSubHover = r.subsystemTag;
          cursor = r.kind === "subsystemHeader" ? "pointer" : "grab";
          break;
        }
        if (r.kind === "title" && r.subsystemTag) nextSubHover = r.subsystemTag;
        cursor = CURSOR_BY_KIND[r.kind] ?? cursor;
        break;
      }
      if (nextSubHover !== state.hoveredSubsystemTag || nextBundleHover !== state.hoveredBundleKey) {
        state.hoveredSubsystemTag = nextSubHover;
        state.hoveredBundleKey = nextBundleHover;
        state.scheduleDraw();
      }
      canvas.style.cursor = cursor;

      if (e.altKey && nextHover) {
        const card = state.doc.cards[nextHover];
        const symList = Object.entries(state.snap.cards[nextHover]?.symbols ?? {});
        const sens = symList[0]?.[0] ? state.engine.sensitivity(nextHover, symList[0][0]).slice(0, 3) : [];
        state.probe = {
          worldX: world.x, worldY: world.y, title: card.name,
          lines: symList.slice(0, 4).map(([k, v]) => `${k} = ${v.formatted}`),
          sensitivities: sens.map((s) => ({ label: s.inputSymbol, elasticity: s.elasticity })),
        };
        state.scheduleDraw();
      } else if (state.probe) {
        state.probe = null;
        state.scheduleDraw();
      }
      return;
    }

    if (mode.kind === "pan") {
      state.camera.x += e.clientX - mode.startScreen.x;
      state.camera.y += e.clientY - mode.startScreen.y;
      mode.startScreen = { x: e.clientX, y: e.clientY };
      state.scheduleDraw();
    } else if (mode.kind === "plotScrub") {
      applyPlotScrub(mode, world.x);
    } else if (mode.kind === "scrub") {
      const dx = e.clientX - mode.startScreenX;
      const scale = Math.abs(mode.baseNum) > 1e-30 ? Math.abs(mode.baseNum) : 1;
      mode.currentNum = Number((mode.baseNum + dx * (e.shiftKey ? 0.002 : 0.01) * scale).toPrecision(4));
      state.scrubLabel = `${mode.symbol} = ${mode.currentNum} ${mode.unit === "1" ? "" : mode.unit}`.trim();
      state.snap = state.engine.previewEvaluate([{ cardId: mode.cardId, symbol: mode.symbol, value: mode.currentNum, unit: mode.unit }]);
      hud.renderHud();
      state.scheduleDraw();
    } else if (mode.kind === "wire" && state.draftLink) {
      state.draftLink.cursorWorld = world;
      const SNAP_R = 28;
      let bestDist = SNAP_R;
      let bestTarget: DraftLinkState["snappedTarget"] = null;
      for (const r of state.hitRegions) {
        if (r.kind !== "inHandle" || !r.symbol || r.cardId === state.draftLink.fromCardId) continue;
        const px = r.rect.x + 10;
        const py = r.rect.y + 9;
        const d = Math.hypot(world.x - px, world.y - py);
        if (d < bestDist) {
          bestDist = d;
          bestTarget = { cardId: r.cardId, symbol: r.symbol, point: { x: px, y: py } };
        }
      }
      state.draftLink.snappedTarget = bestTarget;
      state.scheduleDraw();
    } else if (mode.kind === "resize") {
      const c = state.doc.cards[mode.cardId];
      if (c) {
        c.bounds.width = Math.max(180, mode.orig.width + (world.x - mode.startWorld.x));
        c.bounds.height = Math.max(100, mode.orig.height + (world.y - mode.startWorld.y));
        state.scheduleDraw();
      }
    } else if (mode.kind === "move" || mode.kind === "grab") {
      let dx = state.grabAxis?.axis === "y" ? 0 : world.x - mode.startWorld.x;
      let dy = state.grabAxis?.axis === "x" ? 0 : world.y - mode.startWorld.y;
      state.alignGuides = null;
      const firstEntry = mode.origBounds.entries().next().value as [string, Rect] | undefined;
      if (firstEntry) {
        const [, leadOrig] = firstEntry;
        const candX = leadOrig.x + dx;
        const candY = leadOrig.y + dy;
        let snapX: number | undefined;
        let snapY: number | undefined;
        const SNAP = 6 / state.camera.zoom;
        for (const other of Object.values(state.doc.cards)) {
          if (mode.origBounds.has(other.id)) continue;
          if (state.grabAxis?.axis !== "y" && Math.abs(candX - other.bounds.x) < SNAP) { dx = other.bounds.x - leadOrig.x; snapX = other.bounds.x; }
          if (state.grabAxis?.axis !== "x" && Math.abs(candY - other.bounds.y) < SNAP) { dy = other.bounds.y - leadOrig.y; snapY = other.bounds.y; }
        }
        if (snapX !== undefined || snapY !== undefined) state.alignGuides = { x: snapX, y: snapY };
      }
      for (const [id, orig] of mode.origBounds) {
        if (state.doc.cards[id]) {
          state.doc.cards[id].bounds.x = orig.x + dx;
          state.doc.cards[id].bounds.y = orig.y + dy;
        }
      }
      state.scheduleDraw();
    } else if (mode.kind === "marquee" && state.marquee) {
      state.marquee.width = world.x - state.marquee.x;
      state.marquee.height = world.y - state.marquee.y;
      state.scheduleDraw();
    } else if (mode.kind === "ink") {
      const b = state.doc.cards[mode.cardId].bounds;
      mode.points.push({ u: (world.x - b.x) / b.width, v: (world.y - b.y) / b.height });
      state.doc.cards[mode.cardId].markup = [
        ...state.doc.cards[mode.cardId].markup.filter((s) => s.id !== "__draft__"),
        { id: "__draft__", color: "#dc2626", width: 2.2, points: mode.points },
      ];
      state.scheduleDraw();
    }
  });

  canvas.addEventListener("pointerup", () => {
    if (mode.kind === "grab") return;
    if (mode.kind === "plotScrub" || mode.kind === "scrub") {
      const preBaseline = state.baselineSnap;
      let committed = false;
      if (mode.kind === "plotScrub") {
        const pm = mode;
        if (pm.isSweep) {
          const tab = activeTabOf(state.doc.cards[pm.cardId], state.snap.cards[pm.cardId]);
          const idx = tab?.lines.findIndex((l) => l.match(LITERAL_SCRUB_RE)?.[1] === pm.inputSymbol) ?? -1;
          if (tab && idx >= 0) {
            const m = tab.lines[idx].match(LITERAL_SCRUB_RE)!;
            const unitPart = pm.inputUnit && pm.inputUnit !== "1" ? ` ${pm.inputUnit}` : "";
            commitLiteralOrOverride(pm.cardId, tab.id, idx, pm.inputSymbol, m[2], `${pm.currentX}${m[4] ? ` ${m[4]} ${m[5]}` : ""}${unitPart}`);
            committed = true;
          }
        }
      } else if (mode.currentNum !== mode.baseNum) {
        const unitPart = mode.unit === "1" ? "" : ` ${mode.unit}`;
        commitLiteralOrOverride(
          mode.cardId, mode.tabId, mode.lineIndex, mode.symbol, mode.op,
          `${mode.currentNum}${mode.tolOp ? ` ${mode.tolOp} ${mode.tolStr}` : ""}${unitPart}`,
        );
        committed = true;
      }
      finishScrub(committed, preBaseline);
    } else if (mode.kind === "wire" && state.draftLink) {
      const dl = state.draftLink;
      const targetId = dl.snappedTarget?.cardId ?? state.engine.hitTest(dl.cursorWorld.x, dl.cursorWorld.y).find((id) => id !== dl.fromCardId);
      const targetSym = dl.snappedTarget?.symbol ?? dl.fromSymbol;
      state.draftLink = null;
      setMode({ kind: "none" });
      if (targetId) {
        state.commit([{
          op: "addLink",
          link: {
            id: "", kind: { type: "flow" }, muted: false, waypoints: [],
            from: { anchor: "symbol", cardId: dl.fromCardId, symbol: dl.fromSymbol },
            to: { anchor: "symbol", cardId: targetId, symbol: targetSym },
          },
        }], `Link ${dl.fromSymbol} -> ${targetSym}`);
      } else {
        state.scheduleDraw();
      }
    } else if (mode.kind === "poke") {
      state.undo();
      setMode({ kind: "none" });
      state.refresh();
    } else if (mode.kind === "move" || mode.kind === "resize") {
      commitMoveDrag();
    } else if (mode.kind === "marquee" && state.marquee) {
      const { x, y, width, height } = state.marquee;
      state.selectedCardIds = new Set(state.engine.queryRect(x, y, width, height));
      state.marquee = null;
      setMode({ kind: "none" });
      state.scheduleDraw();
    } else if (mode.kind === "ink" && mode.points.length >= 2) {
      const { cardId, points } = mode;
      setMode({ kind: "none" });
      state.commit([{ op: "attachMarkup", cardId, strokes: [{ id: `ink-${Date.now()}`, color: "#dc2626", width: 2.2, points }] }], "Attach ink markup");
    } else {
      setMode({ kind: "none" });
    }
  });

  canvas.addEventListener("dblclick", (e) => {
    const world = state.screenToWorld(e.clientX, e.clientY);
    for (const r of state.hitRegions) {
      if (!pointInRect(world.x, world.y, r.rect)) continue;
      if (r.kind === "subsystemHeader" && r.subsystemTag) {
        const oldTag = r.subsystemTag;
        hud.openTransientInput(r.rect, oldTag, (val) => {
          const nextTag = val.trim().toLowerCase();
          if (!nextTag || nextTag === oldTag) return;
          const cmds = cardsByTag(state.doc, oldTag).map((c) => ({ op: "setTags" as const, cardId: c.id, tags: [nextTag, ...c.tags.slice(1)] }));
          if (cmds.length) state.commit(cmds, `Rename subsystem ${oldTag} -> ${nextTag}`);
        });
        return;
      }
      if (r.kind === "subsystem" && r.subsystemTag) {
        const ids = cardsByTag(state.doc, r.subsystemTag).map((c) => c.id);
        if (ids.length) state.fitCameraToCards(ids);
        return;
      }
      if (r.kind === "title") {
        const card = state.doc.cards[r.cardId];
        if (card) {
          hud.openTransientInput(r.rect, card.name, (val) => {
            if (val.trim()) state.commit([{ op: "updateCard", cardId: card.id, patch: { name: val.trim() } }], `Rename ${card.name} -> ${val.trim()}`);
          });
        }
        return;
      }
      if (r.kind === "line" && r.tabId && r.lineIndex !== undefined) {
        const card = state.doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        if (tab) {
          const origLine = tab.lines[r.lineIndex] ?? "";
          hud.openTransientInput(r.rect, origLine, (val) => {
            const trimmed = val.trim();
            const origMatch = origLine.match(LITERAL_SCRUB_RE);
            const nextMatch = trimmed.match(LITERAL_SCRUB_RE);
            if (state.getNonNominalCase() && origMatch && nextMatch && origMatch[1] === nextMatch[1]) {
              commitLiteralOrOverride(card.id, tab.id, r.lineIndex!, nextMatch[1], nextMatch[2], trimmed.slice(trimmed.indexOf("=") + 1).trim());
              return;
            }
            const nextLines = [...tab.lines];
            if (!trimmed) nextLines.splice(r.lineIndex!, 1);
            else nextLines[r.lineIndex!] = trimmed;
            state.commit([{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: nextLines }], `Edit line on ${card.name}`);
          }, { autocomplete: true });
        }
        return;
      }
    }
    const beforeIds = new Set(Object.keys(state.doc.cards));
    state.commit([{ op: "addCard", card: makeCard("", "Component", { x: world.x - 130, y: world.y - 40 }, ["x = 10"]) }], "Quick-create Card on canvas");
    const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
    if (newId) {
      state.selectCard(newId);
      const nc = state.doc.cards[newId];
      hud.openTransientInput({ x: nc.bounds.x + 8, y: nc.bounds.y + 40, width: nc.bounds.width - 16, height: 22 }, "x = 10", (val) => {
        if (val.trim()) state.commit([{ op: "patchTabLines", cardId: newId, tabId: "default", lines: [val.trim()] }], `Edit equation on ${nc.name}`);
      }, { autocomplete: true });
    }
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const before = state.screenToWorld(e.clientX, e.clientY);
      state.camera.zoom = Math.min(3, Math.max(0.12, state.camera.zoom * Math.exp(-e.deltaY * 0.002)));
      state.camera.x = e.clientX - before.x * state.camera.zoom;
      state.camera.y = e.clientY - before.y * state.camera.zoom;
      hud.renderHud();
    } else {
      state.camera.x -= e.deltaX;
      state.camera.y -= e.deltaY;
    }
    state.scheduleDraw();
  }, { passive: false });

  canvas.addEventListener("dragover", (e) => e.preventDefault());
  canvas.addEventListener("drop", async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const pos = state.screenToWorld(e.clientX, e.clientY);
    if (file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv" || file.type === "application/vnd.ms-excel") {
      const text = await file.text();
      const lines = text.trim().split(/\r?\n/);
      const headers = (lines[0] ?? "").split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
      const hash = state.engine.putAsset(new TextEncoder().encode(text), "text/csv", file.name);
      const cardName = file.name.replace(/\.csv$/i, "") || "CSV Table";
      state.commit([
        { op: "addCard", alias: "csv_drop", card: makeCard("", cardName, pos, headers.length ? [`rows = ${Math.max(0, lines.length - 1)}`] : [], { tags: ["data"] }) },
        { op: "setCardData", cardId: "$csv_drop", data: { asset: hash, columns: headers.map((name) => ({ name, unit: null })), inlineCsv: text.slice(0, 65000), keyColumn: headers[0] ?? null } },
      ], `Import CSV ${file.name}`);
      state.showToast(`Imported CSV: ${cardName} (${headers.length} cols)`);
      return;
    }
    if (!file.type.startsWith("image/")) return;
    const hash = state.engine.putAsset(new Uint8Array(await file.arrayBuffer()), file.type, file.name);
    state.commit([{
      op: "addCard",
      card: makeCard("", file.name, { x: pos.x, y: pos.y, width: 280, height: 220 }, null, {
        tags: ["reference"],
        visual: { type: "media", asset: hash, mime: file.type, naturalW: 640, naturalH: 480 },
      }),
    }], `Drop image ${file.name}`);
  });

  const toggleMuteSelection = () => {
    if (state.selectedBundleLinkIds?.length) {
      const next = !state.selectedBundleLinkIds.every((id) => state.doc.links[id]?.muted);
      state.commit(state.selectedBundleLinkIds.map((linkId) => ({ op: "setLinkMuted" as const, linkId, muted: next })), `${next ? "Mute" : "Restore"} interface bundle`);
    } else if (state.selectedLinkId) {
      state.commit([{ op: "setLinkMuted", linkId: state.selectedLinkId, muted: !state.doc.links[state.selectedLinkId]?.muted }]);
    } else if (state.selectedCardIds.size > 0) {
      muteCards(state, Array.from(state.selectedCardIds));
    } else if (state.hoveredSubsystemTag) {
      const tag = state.hoveredSubsystemTag;
      const ids = cardsByTag(state.doc, tag).map((c) => c.id);
      if (ids.length > 0) {
        const muted = muteCards(state, ids, `Toggle ${tag.toUpperCase()}`);
        state.showToast(`${muted ? "Shed" : "Restored"} ${tag.toUpperCase()} (${ids.length} modules)`);
      }
    }
  };

  const SIMPLE_KEYS: Record<string, (e: KeyboardEvent) => void> = {
    v: () => { state.activeTool = "select"; state.inkMode = false; hud.renderHud(); },
    l: () => { state.activeTool = "link"; state.inkMode = false; hud.renderHud(); },
    h: () => { state.activeTool = "pan"; state.inkMode = false; hud.renderHud(); },
    t: () => runAction("cycle-theme"),
    p: () => runAction("toggle-plot"),
    c: () => runAction("toggle-compare"),
    i: () => { state.inkMode = !state.inkMode; state.activeTool = state.inkMode ? "ink" : "select"; hud.renderHud(); },
    m: toggleMuteSelection,
    f: (e) => {
      e.preventDefault();
      if (state.selectedCardIds.size > 0) state.fitCameraToCards(Array.from(state.selectedCardIds));
      else if (state.hoveredSubsystemTag) {
        const ids = cardsByTag(state.doc, state.hoveredSubsystemTag).map((c) => c.id);
        state.fitCameraToCards(ids.length > 0 ? ids : undefined);
      } else state.fitCameraToCards();
    },
    g: (e) => {
      if (state.selectedCardIds.size === 0) return;
      e.preventDefault();
      const fb = state.doc.cards[Array.from(state.selectedCardIds)[0]]?.bounds;
      const startWorld = state.screenToWorld(state.lastMouseScreen.x, state.lastMouseScreen.y);
      setMode({ kind: "grab", startWorld, origBounds: snapshotBounds(state.selectedCardIds) });
      state.grabAxis = { axis: "none", originWorld: fb ? { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 } : startWorld };
      state.scheduleDraw();
    },
  };

  window.addEventListener("keydown", (e) => {
    const active = document.activeElement as HTMLElement | null;
    if (active && (/^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName) || active.isContentEditable)) return;
    const k = e.key.toLowerCase();
    const mod = e.metaKey || e.ctrlKey;

    if (e.key === "Escape") {
      const csvPop = document.getElementById("csv-editor-popover");
      const anyPopoverOpen = Boolean(document.querySelector(".popover:not(.hidden), #spawn-palette:not(.hidden)"));
      if (state.backSolvePreview) { e.preventDefault(); state.cancelBackSolvePreview(); }
      else if (mode.kind !== "none") { e.preventDefault(); cancelActiveDrag(); }
      else if (csvPop) { e.preventDefault(); csvPop.remove(); }
      else if (anyPopoverOpen) state.closeAllPopovers();
      else if (document.body.classList.contains("presentation-mode")) {
        e.preventDefault();
        document.body.classList.remove("presentation-mode");
        state.showToast("Exited Review Mode", 1600);
      } else state.closeAllPopovers();
      return;
    }
    if (e.key === "Enter" && state.backSolvePreview && mode.kind === "none") { e.preventDefault(); state.applyBackSolvePreview(); return; }
    if (!mod && !e.altKey && (e.key === "1" || e.key === "2" || e.key === "3") && state.selectedCardIds.size === 1) {
      const [cardId] = state.selectedCardIds;
      const card = state.doc.cards[cardId];
      const tab = card?.model?.tabs[Number(e.key) - 1];
      if (card && tab && (state.snap.cards[cardId]?.activeTab ?? card.model?.activeTab) !== tab.id) {
        e.preventDefault();
        state.commit([{ op: "setActiveTab", cardId, tabId: tab.id }], `Switch ${card.name} to ${tab.name}`);
        state.showToast(`${card.name} → ${tab.name}`);
        return;
      }
    }
    if (mode.kind === "grab") {
      if ((k === "x" || k === "y") && state.grabAxis) { state.grabAxis.axis = state.grabAxis.axis === k ? "none" : k; state.scheduleDraw(); return; }
      if (e.key === "Enter") { e.preventDefault(); commitMoveDrag(); return; }
    }
    if (mod && k === "z") { e.preventDefault(); runAction(e.shiftKey ? "redo" : "undo"); return; }
    if (mod && k === "d") { e.preventDefault(); runAction("duplicate-selected"); return; }
    if (e.altKey && k === "o") { e.preventDefault(); runAction("toggle-outliner"); return; }
    if ((mod && k === "k") || e.key === "/" || (e.shiftKey && k === "a")) { e.preventDefault(); hud.openPalette(); return; }
    if (k === "l" && e.shiftKey && !mod) { e.preventDefault(); runAction("auto-organize"); return; }
    if (k === "f" && e.shiftKey && !mod && !e.altKey) { e.preventDefault(); runAction("toggle-presentation"); return; }
    if (e.key === "?") { state.togglePopover(helpPopover); return; }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (state.selectedLinkId) {
        const id = state.selectedLinkId; state.selectedLinkId = null;
        state.commit([{ op: "deleteLinks", linkIds: [id] }], "Delete link");
      } else if (state.selectedCardIds.size > 0) {
        const ids = Array.from(state.selectedCardIds); state.selectedCardIds.clear(); state.impact = null;
        state.commit([{ op: "deleteCards", cardIds: ids }], "Delete cards");
      }
      return;
    }
    if (k === "z" && !mod && !e.repeat) {
      state.pieMenu = { screenX: state.lastMouseScreen.x, screenY: state.lastMouseScreen.y, hovered: null };
      state.scheduleDraw();
      return;
    }
    if (e.code === "Space" && !state.blinkActive) {
      e.preventDefault();
      if (state.doc.cases.length < 2) { state.showToast("Add a second Case to use Space Blink Compare", 1800); return; }
      const curId = state.snap.activeCases[0] ?? state.doc.cases[0]?.id;
      const altCase = state.doc.cases.find((c) => c.id !== curId)?.id;
      if (!altCase) return;
      state.blinkActive = true;
      state.baselineSnap = state.snap;
      state.refresh([altCase]);
      return;
    }
    if (!mod && !e.altKey && (!e.shiftKey || !["v", "l", "h"].includes(k))) SIMPLE_KEYS[k]?.(e);
  });

  window.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "z" && state.pieMenu) {
      state.lensIdx = state.pieMenu.hovered ? LENSES.indexOf(state.pieMenu.hovered) : (state.lensIdx + 1) % LENSES.length;
      state.pieMenu = null;
      hud.renderHud();
      state.scheduleDraw();
      return;
    }
    if (e.code === "Space" && state.blinkActive) {
      state.blinkActive = false;
      state.baselineSnap = null;
      state.refresh();
    }
  });

  window.addEventListener("blur", () => {
    if (state.pieMenu) state.pieMenu = null;
    if (state.blinkActive) {
      state.blinkActive = false; state.baselineSnap = null; state.deltaFadeUntil = 0;
      state.refresh();
    } else state.scheduleDraw();
  });
}
