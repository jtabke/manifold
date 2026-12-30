import { DEFAULT_PLANES } from "../engine/lunarStarter.ts";
import type { MarkupPoint, Rect } from "../engine/generated/index.ts";
import { LENSES, pointInRect, type AppState } from "../state.ts";
import { handleCanvasContextMenu } from "../ui/contextMenu.ts";
import type { HudController } from "../ui/hud.ts";
import { LITERAL_SCRUB_RE } from "./renderer.ts";
import { cycleTheme } from "./theme.ts";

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
      kind: "scrub";
      startScreenX: number;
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
    };

export function initInteractions(state: AppState, hud: HudController): void {
  const { canvas } = state;
  const compareDrawer = document.getElementById("compare-drawer")!;
  const outlinerRail = document.getElementById("outliner-rail")!;
  const helpPopover = document.getElementById("help-popover")!;

  let mode: DragMode = { kind: "none" };
  const setMode = (next: DragMode) => {
    mode = next;
    state.isDragging = next.kind !== "none";
  };

  function cancelActiveDrag(): void {
    if (mode.kind === "move" || mode.kind === "grab") {
      for (const [id, orig] of mode.origBounds) {
        if (state.doc.cards[id]) state.doc.cards[id].bounds = { ...orig };
      }
    } else if (mode.kind === "resize" && state.doc.cards[mode.cardId]) {
      state.doc.cards[mode.cardId].bounds = { ...mode.orig };
    }
    setMode({ kind: "none" });
    state.grabAxis = null;
    state.alignGuides = null;
    state.scrubLabel = null;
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
      if (
        cur &&
        (Math.abs(cur.width - mode.orig.width) > 0.5 || Math.abs(cur.height - mode.orig.height) > 0.5)
      ) {
        moves.push({
          cardId: mode.cardId,
          x: Math.round(cur.x),
          y: Math.round(cur.y),
          width: Math.round(cur.width),
          height: Math.round(cur.height),
        });
      }
    }
    if (moves.length > 0) {
      state.dispatch({
        expectedRevision: state.engine.revision(),
        summary: "Move/resize card(s)",
        commands: [{ op: "moveCards", moves }],
      });
    }
    setMode({ kind: "none" });
    state.grabAxis = null;
    state.alignGuides = null;
    state.refresh();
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
      const res = state.engine.solveFor(cardId, lineIndex, cardId, sym, base * 0.1, base * 4.0);
      if (res.converged && Number.isFinite(res.inputValue)) {
        const nextLines = [...tab.lines];
        const tolPart = tolOp ? ` ${tolOp} ${tolStr}` : "";
        const unitPart = unit === "1" ? "" : ` ${unit}`;
        nextLines[i] = `${sym} ${op} ${Number(res.inputValue.toPrecision(4))}${tolPart}${unitPart}`;
        state.dispatch({
          expectedRevision: state.engine.revision(),
          summary: `Goal-Seek ${sym}`,
          commands: [{ op: "patchTabLines", cardId, tabId, lines: nextLines }],
        });
        state.showToast(`Goal-Seek solved ${sym} = ${Number(res.inputValue.toPrecision(4))}${unitPart}`);
        state.refresh();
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

    if (mode.kind === "grab") {
      if (e.button === 2) cancelActiveDrag();
      else commitMoveDrag();
      return;
    }

    if (e.button === 1 || (e.button === 0 && state.activeTool === "pan")) {
      setMode({ kind: "pan", startScreen: { x: e.clientX, y: e.clientY } });
      return;
    }

    for (let idx = state.hitRegions.length - 1; idx >= 0; idx--) {
      const r = state.hitRegions[idx];
      if (!pointInRect(world.x, world.y, r.rect)) continue;

      if (r.kind === "bundle" && r.linkIds && r.linkIds.length > 0) {
        state.selectedCardIds.clear();
        state.selectedLinkId = null;
        state.selectedBundleLinkIds = r.linkIds;
        state.impact = null;
        state.showToast(
          `Interface ${r.bundleKey ?? ""} (${r.linkIds.length} flow${r.linkIds.length > 1 ? "s" : ""}) · press M to mute`,
        );
        state.scheduleDraw();
        return;
      }
      if (r.kind === "title" && e.altKey) {
        const card = state.doc.cards[r.cardId];
        if (card) {
          state.dispatch({
            expectedRevision: state.engine.revision(),
            summary: `N-1 poke ${card.name}`,
            commands: [{ op: "setMuted", cardId: card.id, muted: !card.muted }],
          });
          setMode({ kind: "poke", cardId: card.id });
          state.showToast(`N-1 Poke: ${card.name} ${!card.muted ? "offline" : "restored"} (release to snap back)`);
          state.refresh();
          return;
        }
      }
      if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag) {
        const ids = Object.values(state.doc.cards)
          .filter((c) => c.tags[0] === r.subsystemTag)
          .map((c) => c.id);
        if (ids.length > 0) {
          state.selectedLinkId = null;
          state.selectedBundleLinkIds = null;
          state.selectedCardIds.clear();
          for (const id of ids) state.selectedCardIds.add(id);
          state.impact = null;
          const origBounds = new Map<string, Rect>();
          for (const id of ids) {
            const c = state.doc.cards[id];
            if (c) origBounds.set(id, { ...c.bounds });
          }
          setMode({ kind: "move", startWorld: world, origBounds });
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
        const card = state.doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        const m = tab?.lines[r.lineIndex]?.match(LITERAL_SCRUB_RE);
        if (m) {
          const baseNum = Number(m[3]);
          setMode({
            kind: "scrub",
            startScreenX: e.clientX,
            cardId: r.cardId,
            tabId: r.tabId,
            lineIndex: r.lineIndex,
            symbol: m[1],
            op: m[2],
            baseNum,
            tolOp: m[4] ?? "",
            tolStr: m[5] ?? "",
            unit: (m[6] ?? "").trim() || "1",
            currentNum: baseNum,
          });
          return;
        }
      }
      if (r.kind === "gate" && r.tabId && r.lineIndex !== undefined) {
        runUnitSafeGoalSeek(r.cardId, r.tabId, r.lineIndex);
        return;
      }
      if (r.kind === "tab" && r.tabId) {
        state.dispatch({
          expectedRevision: state.engine.revision(),
          commands: [{ op: "setActiveTab", cardId: r.cardId, tabId: r.tabId }],
        });
        state.refresh();
        return;
      }
      if (r.kind === "addTab") {
        const card = state.doc.cards[r.cardId];
        if (card?.model) {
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
        }
        return;
      }
      if (r.kind === "addLine" && r.tabId) {
        const card = state.doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        if (tab) {
          hud.openTransientInput(r.rect, "", (val) => {
            if (!val.trim()) return;
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Add equation on ${card.name}`,
              commands: [{ op: "patchTabLines", cardId: r.cardId, tabId: r.tabId!, lines: [...tab.lines, val.trim()] }],
            });
            state.refresh();
          });
        }
        return;
      }
      if (r.kind === "count") {
        const card = state.doc.cards[r.cardId];
        if (card) {
          hud.openTransientInput(r.rect, String(card.count), (val) => {
            const n = Number(val);
            if (Number.isFinite(n) && n >= 0) {
              state.dispatch({
                expectedRevision: state.engine.revision(),
                summary: `Set count on ${card.name}`,
                commands: [{ op: "setCount", cardId: card.id, count: n }],
              });
              state.refresh();
            }
          });
        }
        return;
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
        setMode({
          kind: "ink",
          cardId: topId,
          points: [{ u: (world.x - b.x) / b.width, v: (world.y - b.y) / b.height }],
        });
        return;
      }
      if (!e.shiftKey && !state.selectedCardIds.has(topId)) state.selectedCardIds.clear();
      state.selectedCardIds.add(topId);
      state.impact = state.selectedCardIds.size === 1 ? state.engine.impactGraph(topId) : null;
      const origBounds = new Map<string, Rect>();
      for (const id of state.selectedCardIds) {
        if (state.doc.cards[id]) origBounds.set(id, { ...state.doc.cards[id].bounds });
      }
      setMode({ kind: "move", startWorld: world, origBounds });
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
      state.pieMenu.hovered =
        Math.hypot(dx, dy) < 22
          ? null
          : Math.abs(dx) > Math.abs(dy)
            ? dx > 0
              ? "margin"
              : "time"
            : dy < 0
              ? "schematic"
              : "provenance";
      state.scheduleDraw();
      return;
    }

    if (mode.kind === "none") {
      const hits = state.engine.hitTest(world.x, world.y);
      const nextHover = hits[0] ?? null;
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
        if (r.kind === "bundle" && r.bundleKey) {
          nextBundleHover = r.bundleKey;
          cursor = "pointer";
          break;
        }
        if ((r.kind === "subsystem" || r.kind === "subsystemHeader") && r.subsystemTag) {
          nextSubHover = r.subsystemTag;
          cursor = r.kind === "subsystemHeader" ? "pointer" : "grab";
          break;
        }
        if (r.kind === "title" && r.subsystemTag) {
          nextSubHover = r.subsystemTag;
        }
        if (r.kind === "scrub") cursor = "ew-resize";
        else if (r.kind === "outHandle" || r.kind === "inHandle") cursor = "crosshair";
        else if (r.kind === "resize") cursor = "nwse-resize";
        else if (r.kind === "tab" || r.kind === "addTab" || r.kind === "addLine" || r.kind === "gate" || r.kind === "count" || r.kind === "link") cursor = "pointer";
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
        const ce = state.snap.cards[nextHover];
        const symList = ce ? Object.entries(ce.symbols) : [];
        const topSym = symList[0]?.[0];
        const sens = topSym ? state.engine.sensitivity(nextHover, topSym).slice(0, 3) : [];
        state.probe = {
          worldX: world.x,
          worldY: world.y,
          title: card.name,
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
    } else if (mode.kind === "scrub") {
      const dx = e.clientX - mode.startScreenX;
      const step = e.shiftKey ? 0.002 : 0.01;
      const scale = Math.max(Math.abs(mode.baseNum), 1);
      mode.currentNum = Number((mode.baseNum + dx * step * scale).toPrecision(4));
      state.scrubLabel = `${mode.symbol} = ${mode.currentNum} ${mode.unit === "1" ? "" : mode.unit}`.trim();
      state.snap = state.engine.previewEvaluate([
        { cardId: mode.cardId, symbol: mode.symbol, value: mode.currentNum, unit: mode.unit },
      ]);
      hud.renderHud();
      state.scheduleDraw();
    } else if (mode.kind === "wire" && state.draftLink) {
      state.draftLink.cursorWorld = world;
      const snapHit = state.hitRegions.find(
        (r) => r.kind === "inHandle" && r.cardId !== state.draftLink!.fromCardId && pointInRect(world.x, world.y, r.rect),
      );
      state.draftLink.snappedTarget =
        snapHit && snapHit.symbol
          ? { cardId: snapHit.cardId, symbol: snapHit.symbol, point: { x: snapHit.rect.x + 10, y: snapHit.rect.y + 9 } }
          : null;
      state.scheduleDraw();
    } else if (mode.kind === "resize") {
      const c = state.doc.cards[mode.cardId];
      if (c) {
        c.bounds.width = Math.max(180, mode.orig.width + (world.x - mode.startWorld.x));
        c.bounds.height = Math.max(100, mode.orig.height + (world.y - mode.startWorld.y));
        state.scheduleDraw();
      }
    } else if (mode.kind === "move" || mode.kind === "grab") {
      let dx = world.x - mode.startWorld.x;
      let dy = world.y - mode.startWorld.y;
      if (state.grabAxis?.axis === "x") dy = 0;
      if (state.grabAxis?.axis === "y") dx = 0;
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
          if (state.grabAxis?.axis !== "y" && Math.abs(candX - other.bounds.x) < SNAP) {
            dx = other.bounds.x - leadOrig.x;
            snapX = other.bounds.x;
          }
          if (state.grabAxis?.axis !== "x" && Math.abs(candY - other.bounds.y) < SNAP) {
            dy = other.bounds.y - leadOrig.y;
            snapY = other.bounds.y;
          }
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
    if (mode.kind === "scrub") {
      const scrub = mode;
      if (Math.abs(scrub.currentNum - scrub.baseNum) > 1e-9) {
        const card = state.doc.cards[scrub.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === scrub.tabId);
        if (tab) {
          const nextLines = [...tab.lines];
          const tolPart = scrub.tolOp ? ` ${scrub.tolOp} ${scrub.tolStr}` : "";
          const unitPart = scrub.unit === "1" ? "" : ` ${scrub.unit}`;
          nextLines[scrub.lineIndex] = `${scrub.symbol} ${scrub.op} ${scrub.currentNum}${tolPart}${unitPart}`;
          state.dispatch({
            expectedRevision: state.engine.revision(),
            summary: `Scrub ${scrub.symbol}`,
            commands: [{ op: "patchTabLines", cardId: scrub.cardId, tabId: scrub.tabId, lines: nextLines }],
          });
        }
      }
      state.scrubLabel = null;
      setMode({ kind: "none" });
      state.refresh();
    } else if (mode.kind === "wire" && state.draftLink) {
      const snapped = state.draftLink.snappedTarget;
      const hits = state.engine.hitTest(state.draftLink.cursorWorld.x, state.draftLink.cursorWorld.y);
      const targetId = snapped?.cardId ?? hits.find((id) => id !== state.draftLink!.fromCardId);
      const targetSym = snapped?.symbol ?? state.draftLink.fromSymbol;
      if (targetId) {
        state.dispatch({
          expectedRevision: state.engine.revision(),
          summary: `Link ${state.draftLink.fromSymbol} -> ${targetSym}`,
          commands: [
            {
              op: "addLink",
              link: {
                id: "",
                from: { anchor: "symbol", cardId: state.draftLink.fromCardId, symbol: state.draftLink.fromSymbol },
                to: { anchor: "symbol", cardId: targetId, symbol: targetSym },
                kind: { type: "flow" },
                muted: false,
                waypoints: [],
              },
            },
          ],
        });
        state.refresh();
      }
      state.draftLink = null;
      setMode({ kind: "none" });
      state.scheduleDraw();
    } else if (mode.kind === "poke") {
      state.undo();
      setMode({ kind: "none" });
      state.refresh();
    } else if (mode.kind === "move" || mode.kind === "resize") {
      commitMoveDrag();
    } else if (mode.kind === "marquee" && state.marquee) {
      const hits = state.engine.queryRect(state.marquee.x, state.marquee.y, state.marquee.width, state.marquee.height);
      state.selectedCardIds.clear();
      for (const id of hits) state.selectedCardIds.add(id);
      state.marquee = null;
      setMode({ kind: "none" });
      state.scheduleDraw();
    } else if (mode.kind === "ink" && mode.points.length >= 2) {
      state.dispatch({
        expectedRevision: state.engine.revision(),
        summary: "Attach ink markup",
        commands: [
          {
            op: "attachMarkup",
            cardId: mode.cardId,
            strokes: [{ id: `ink-${Date.now()}`, color: "#dc2626", width: 2.2, points: mode.points }],
          },
        ],
      });
      setMode({ kind: "none" });
      state.refresh();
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
          const cmds = Object.values(state.doc.cards)
            .filter((c) => c.tags[0] === oldTag)
            .map((c) => ({
              op: "setTags" as const,
              cardId: c.id,
              tags: [nextTag, ...c.tags.slice(1)],
            }));
          if (cmds.length > 0) {
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Rename subsystem ${oldTag} -> ${nextTag}`,
              commands: cmds,
            });
            state.refresh();
          }
        });
        return;
      }
      if (r.kind === "subsystem" && r.subsystemTag) {
        const ids = Object.values(state.doc.cards)
          .filter((c) => c.tags[0] === r.subsystemTag)
          .map((c) => c.id);
        if (ids.length > 0) state.fitCameraToCards(ids);
        return;
      }
      if (r.kind === "title") {
        const card = state.doc.cards[r.cardId];
        if (card) {
          hud.openTransientInput(r.rect, card.name, (val) => {
            if (!val.trim()) return;
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Rename ${card.name} -> ${val.trim()}`,
              commands: [{ op: "updateCard", cardId: card.id, patch: { name: val.trim() } }],
            });
            state.refresh();
          });
        }
        return;
      }
      if (r.kind === "line" && r.tabId && r.lineIndex !== undefined) {
        const card = state.doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        if (tab) {
          hud.openTransientInput(r.rect, tab.lines[r.lineIndex] ?? "", (val) => {
            const nextLines = [...tab.lines];
            if (!val.trim()) nextLines.splice(r.lineIndex!, 1);
            else nextLines[r.lineIndex!] = val.trim();
            state.dispatch({
              expectedRevision: state.engine.revision(),
              summary: `Edit line on ${card.name}`,
              commands: [{ op: "patchTabLines", cardId: card.id, tabId: tab.id, lines: nextLines }],
            });
            state.refresh();
          });
        }
        return;
      }
    }
    const beforeIds = new Set(Object.keys(state.doc.cards));
    state.dispatch({
      expectedRevision: state.engine.revision(),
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
              tabs: [{ id: "default", name: "Default", fidelity: { kind: "equations" }, lines: ["x = 10 kW"] }],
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
    state.refresh();
    const newId = Object.keys(state.doc.cards).find((id) => !beforeIds.has(id));
    if (newId) {
      state.selectedCardIds.clear();
      state.selectedCardIds.add(newId);
      const nc = state.doc.cards[newId];
      hud.openTransientInput(
        { x: nc.bounds.x + 8, y: nc.bounds.y + 62, width: nc.bounds.width - 16, height: 22 },
        "x = 10 kW",
        (val) => {
          if (!val.trim()) return;
          state.dispatch({
            expectedRevision: state.engine.revision(),
            summary: `Edit equation on ${nc.name}`,
            commands: [{ op: "patchTabLines", cardId: newId, tabId: "default", lines: [val.trim()] }],
          });
          state.refresh();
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
        const before = state.screenToWorld(e.clientX, e.clientY);
        state.camera.zoom = Math.min(3, Math.max(0.12, state.camera.zoom * factor));
        state.camera.x = e.clientX - before.x * state.camera.zoom;
        state.camera.y = e.clientY - before.y * state.camera.zoom;
        hud.renderHud();
      } else {
        state.camera.x -= e.deltaX;
        state.camera.y -= e.deltaY;
      }
      state.scheduleDraw();
    },
    { passive: false },
  );

  canvas.addEventListener("dragover", (e) => e.preventDefault());
  canvas.addEventListener("drop", async (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file || !file.type.startsWith("image/")) return;
    const hash = state.engine.putAsset(new Uint8Array(await file.arrayBuffer()), file.type, file.name);
    const pos = state.screenToWorld(e.clientX, e.clientY);
    state.dispatch({
      expectedRevision: state.engine.revision(),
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
    state.refresh();
  });

  window.addEventListener("keydown", (e) => {
    if (document.activeElement?.tagName === "INPUT") return;

    if (e.key === "Escape") {
      if (mode.kind !== "none") {
        e.preventDefault();
        cancelActiveDrag();
      } else {
        state.closeAllPopovers();
      }
      return;
    }
    if (mode.kind === "grab") {
      if (e.key.toLowerCase() === "x" && state.grabAxis) {
        state.grabAxis.axis = state.grabAxis.axis === "x" ? "none" : "x";
        state.scheduleDraw();
        return;
      }
      if (e.key.toLowerCase() === "y" && state.grabAxis) {
        state.grabAxis.axis = state.grabAxis.axis === "y" ? "none" : "y";
        state.scheduleDraw();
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
      if (e.shiftKey ? state.redo() : state.undo()) state.refresh();
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (state.selectedLinkId) {
        state.dispatch({
          expectedRevision: state.engine.revision(),
          summary: "Delete link",
          commands: [{ op: "deleteLinks", linkIds: [state.selectedLinkId] }],
        });
        state.selectedLinkId = null;
        state.refresh();
        return;
      }
      if (state.selectedCardIds.size > 0) {
        state.dispatch({
          expectedRevision: state.engine.revision(),
          summary: "Delete cards",
          commands: [{ op: "deleteCards", cardIds: Array.from(state.selectedCardIds) }],
        });
        state.selectedCardIds.clear();
        state.impact = null;
        state.refresh();
        return;
      }
    }
    if (e.key.toLowerCase() === "g" && state.selectedCardIds.size > 0) {
      e.preventDefault();
      const origBounds = new Map<string, Rect>();
      for (const id of state.selectedCardIds) {
        if (state.doc.cards[id]) origBounds.set(id, { ...state.doc.cards[id].bounds });
      }
      const firstId = Array.from(state.selectedCardIds)[0];
      const fb = state.doc.cards[firstId]?.bounds;
      const startWorld = state.screenToWorld(state.lastMouseScreen.x, state.lastMouseScreen.y);
      setMode({ kind: "grab", startWorld, origBounds });
      state.grabAxis = {
        axis: "none",
        originWorld: fb ? { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 } : startWorld,
      };
      state.scheduleDraw();
      return;
    }
    if (e.altKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      outlinerRail.classList.toggle("hidden");
      if (!outlinerRail.classList.contains("hidden")) hud.renderOutliner();
      return;
    }
    if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") || e.key === "/") {
      e.preventDefault();
      hud.openPalette();
      return;
    }
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
      if (e.key.toLowerCase() === "v") {
        state.activeTool = "select";
        state.inkMode = false;
        hud.renderHud();
        return;
      }
      if (e.key.toLowerCase() === "l") {
        state.activeTool = "link";
        state.inkMode = false;
        hud.renderHud();
        return;
      }
      if (e.key.toLowerCase() === "h") {
        state.activeTool = "pan";
        state.inkMode = false;
        hud.renderHud();
        return;
      }
    }
    if (e.key.toLowerCase() === "l" && e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      state.organizeLayout();
      return;
    }
    if (e.key.toLowerCase() === "t" && !e.metaKey && !e.ctrlKey) {
      state.setTheme(cycleTheme(state.theme));
      hud.renderHud();
      return;
    }
    if (e.key.toLowerCase() === "p" && !e.metaKey && !e.ctrlKey && state.selectedCardIds.size === 1) {
      const id = Array.from(state.selectedCardIds)[0];
      if (state.plotEnabledCards.has(id)) state.plotEnabledCards.delete(id);
      else state.plotEnabledCards.add(id);
      state.recomputeCardPlots();
      state.scheduleDraw();
      return;
    }
    if (e.key.toLowerCase() === "f" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      if (state.selectedCardIds.size > 0) {
        state.fitCameraToCards(Array.from(state.selectedCardIds));
      } else if (state.hoveredSubsystemTag) {
        const ids = Object.values(state.doc.cards)
          .filter((c) => c.tags[0] === state.hoveredSubsystemTag)
          .map((c) => c.id);
        state.fitCameraToCards(ids.length > 0 ? ids : undefined);
      } else {
        state.fitCameraToCards();
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      hud.duplicateSelectedCards();
      return;
    }
    if (e.key === "?") {
      state.togglePopover(helpPopover);
      return;
    }
    if (e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      hud.openPalette();
      return;
    }
    if (e.key.toLowerCase() === "z" && !e.repeat) {
      state.pieMenu = { screenX: state.lastMouseScreen.x, screenY: state.lastMouseScreen.y, hovered: null };
      state.scheduleDraw();
      return;
    }
    if (e.key.toLowerCase() === "i") {
      state.inkMode = !state.inkMode;
      state.activeTool = state.inkMode ? "ink" : "select";
      hud.renderHud();
      return;
    }
    if (e.key.toLowerCase() === "c") {
      compareDrawer.classList.toggle("hidden");
      if (!compareDrawer.classList.contains("hidden")) hud.renderCompareTable();
      return;
    }
    if (e.key.toLowerCase() === "m") {
      if (state.selectedBundleLinkIds && state.selectedBundleLinkIds.length > 0) {
        const allMuted = state.selectedBundleLinkIds.every((id) => state.doc.links[id]?.muted);
        const cmds = state.selectedBundleLinkIds.map((linkId) => ({
          op: "setLinkMuted" as const,
          linkId,
          muted: !allMuted,
        }));
        state.dispatch({
          expectedRevision: state.engine.revision(),
          summary: `${!allMuted ? "Mute" : "Restore"} interface bundle`,
          commands: cmds,
        });
        state.refresh();
        return;
      }
      if (state.selectedLinkId) {
        const cur = state.doc.links[state.selectedLinkId]?.muted ?? false;
        state.dispatch({
          expectedRevision: state.engine.revision(),
          commands: [{ op: "setLinkMuted", linkId: state.selectedLinkId, muted: !cur }],
        });
        state.refresh();
        return;
      }
      if (state.selectedCardIds.size > 0) {
        const ids = Array.from(state.selectedCardIds);
        const allMuted = ids.every((id) => state.doc.cards[id]?.muted);
        const cmds = ids.map((id) => ({
          op: "setMuted" as const,
          cardId: id,
          muted: !allMuted,
        }));
        state.dispatch({ expectedRevision: state.engine.revision(), commands: cmds });
        state.refresh();
        return;
      }
      if (state.hoveredSubsystemTag) {
        const ids = Object.values(state.doc.cards)
          .filter((c) => c.tags[0] === state.hoveredSubsystemTag)
          .map((c) => c.id);
        if (ids.length > 0) {
          const allMuted = ids.every((id) => state.doc.cards[id]?.muted);
          state.dispatch({
            expectedRevision: state.engine.revision(),
            summary: `${!allMuted ? "Shed" : "Restore"} ${state.hoveredSubsystemTag.toUpperCase()}`,
            commands: ids.map((cardId) => ({ op: "setMuted" as const, cardId, muted: !allMuted })),
          });
          state.showToast(
            `${!allMuted ? "Shed" : "Restored"} ${state.hoveredSubsystemTag.toUpperCase()} (${ids.length} modules)`,
          );
          state.refresh();
          return;
        }
      }
    }
    if (e.code === "Space" && !state.blinkActive) {
      e.preventDefault();
      state.blinkActive = true;
      state.baselineSnap = state.snap;
      const altCase =
        state.doc.cases.find((c) => c.id !== (state.snap.activeCases[0] ?? "nominal"))?.id ?? "nominal";
      state.refresh([altCase]);
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "z" && state.pieMenu) {
      state.lensIdx = state.pieMenu.hovered
        ? LENSES.indexOf(state.pieMenu.hovered)
        : (state.lensIdx + 1) % LENSES.length;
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
}
