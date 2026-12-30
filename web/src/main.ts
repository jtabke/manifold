import "./style.css";
import { EngineClient } from "./engine/client.ts";
import { DEFAULT_PLANES, seedLunarBase } from "./engine/lunarStarter.ts";
import type {
  Card,
  Document,
  EvaluatedSnapshot,
  ImpactGraph,
  MarkupPoint,
  Rect,
  RoutedLink,
} from "./engine/generated/index.ts";
import {
  renderCanvas,
  type Camera,
  type DraftLinkState,
  type HitRegion,
  type PieMenuState,
  type ProbeHudState,
  type ShadingLens,
} from "./viewport/renderer.ts";

const LENSES: ShadingLens[] = ["schematic", "margin", "provenance", "time"];

async function boot(): Promise<void> {
  const engine = await EngineClient.create("lunar-south-pole");
  seedLunarBase(engine);

  const canvas = document.getElementById("canvas") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  const casePillsEl = document.getElementById("case-pills")!;
  const tagPillsEl = document.getElementById("tag-pills")!;
  const blinkEl = document.getElementById("blink-indicator")!;
  const btnLens = document.getElementById("btn-lens") as HTMLButtonElement;
  const btnInk = document.getElementById("btn-ink") as HTMLButtonElement;
  const btnCompare = document.getElementById("btn-compare") as HTMLButtonElement;
  const btnUndo = document.getElementById("btn-undo") as HTMLButtonElement;
  const btnRedo = document.getElementById("btn-redo") as HTMLButtonElement;
  const btnSave = document.getElementById("btn-save") as HTMLButtonElement;
  const inputOpen = document.getElementById("input-open") as HTMLInputElement;
  const statusGates = document.getElementById("status-gates")!;
  const statusPerf = document.getElementById("status-perf")!;
  const compareDrawer = document.getElementById("compare-drawer")!;
  const compareTableWrap = document.getElementById("compare-table-wrap")!;
  const btnCloseCompare = document.getElementById("btn-close-compare")!;
  const inlineHost = document.getElementById("inline-editor-host")!;
  const spawnPalette = document.getElementById("spawn-palette")!;
  const spawnInput = document.getElementById("spawn-input") as HTMLInputElement;

  const camera: Camera = { x: 40, y: 30, zoom: 1 };
  const selectedCardIds = new Set<string>();
  const imageCache = new Map<string, HTMLImageElement>();

  let doc: Document = engine.document();
  let snap: EvaluatedSnapshot = engine.evaluateActive();
  let routedLinks: RoutedLink[] = engine.routeLinks();
  let hitRegions: HitRegion[] = [];
  let impact: ImpactGraph | null = null;
  let activeTag: string | null = null;
  let lensIdx = 0;
  let inkMode = false;
  let blinkActive = false;
  let marquee: Rect | null = null;
  let draftLink: DraftLinkState | null = null;
  let pieMenu: PieMenuState | null = null;
  let probe: ProbeHudState | null = null;
  let scrubLabel: string | null = null;
  let lastMouseScreen = { x: 400, y: 300 };

  // Drag / ink / scrub / wire state
  let dragMode: "none" | "pan" | "move" | "marquee" | "ink" | "scrub" | "wire" = "none";
  let dragStartScreen = { x: 0, y: 0 };
  let dragStartWorld = { x: 0, y: 0 };
  let dragOrigBounds = new Map<string, Rect>();
  let inkTargetCardId: string | null = null;
  let inkPoints: MarkupPoint[] = [];
  let scrubState: {
    cardId: string;
    tabId: string;
    lineIndex: number;
    symbol: string;
    baseNum: number;
    unit: string;
    currentNum: number;
  } | null = null;

  function screenToWorld(sx: number, sy: number) {
    return { x: (sx - camera.x) / camera.zoom, y: (sy - camera.y) / camera.zoom };
  }

  function worldToScreen(wx: number, wy: number) {
    return { x: wx * camera.zoom + camera.x, y: wy * camera.zoom + camera.y };
  }

  function refreshFromEngine(caseOverride?: string[]): void {
    doc = engine.document();
    snap = engine.evaluateActive(caseOverride);
    routedLinks = engine.routeLinks();
    if (selectedCardIds.size === 1) {
      const [onlyId] = selectedCardIds;
      impact = doc.cards[onlyId] ? engine.impactGraph(onlyId) : null;
    } else {
      impact = null;
    }
    syncMediaImages();
    renderHud();
    if (!compareDrawer.classList.contains("hidden")) renderCompareTable();
    scheduleDraw();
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
    // Case pills
    casePillsEl.innerHTML = "";
    const activeCaseId = snap.activeCases[0] ?? doc.cases[0]?.id;
    for (const c of doc.cases) {
      const btn = document.createElement("button");
      btn.className = `pill-btn${c.id === activeCaseId ? " active" : ""}`;
      btn.textContent = c.name;
      btn.dataset.caseId = c.id;
      btn.onclick = () => {
        engine.dispatch({
          expectedRevision: engine.revision(),
          commands: [{ op: "setActiveCases", caseIds: [c.id] }],
        });
        refreshFromEngine();
      };
      casePillsEl.appendChild(btn);
    }

    // Discipline Reference Set tag pills
    const tags = new Set<string>();
    for (const card of Object.values(doc.cards)) {
      for (const t of card.tags) tags.add(t);
    }
    tagPillsEl.innerHTML = "";
    for (const t of ["All", ...Array.from(tags).sort()]) {
      const btn = document.createElement("button");
      const isAll = t === "All";
      const isActive = isAll ? activeTag === null : activeTag === t;
      btn.className = `pill-btn${isActive ? " active" : ""}`;
      btn.textContent = t;
      btn.onclick = () => {
        activeTag = isAll ? null : t;
        renderHud();
        scheduleDraw();
      };
      tagPillsEl.appendChild(btn);
    }

    blinkEl.classList.toggle("hidden", !blinkActive);
    btnLens.textContent = `Lens: ${LENSES[lensIdx][0].toUpperCase()}${LENSES[lensIdx].slice(1)}`;
    btnInk.classList.toggle("active", inkMode);
    btnUndo.disabled = !engine.canUndo();
    btnRedo.disabled = !engine.canRedo();

    statusGates.textContent = `${snap.passingGates}/${snap.totalGates} gates`;
    statusGates.classList.toggle("fail", snap.passingGates < snap.totalGates);
    statusPerf.textContent = `rev ${doc.revision} · WASM ${engine.lastEvalMs.toFixed(2)} ms`;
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
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      hitRegions = renderCanvas(ctx, w, h, {
        doc,
        snap,
        routedLinks,
        camera,
        selectedCardIds,
        impact,
        activeTag,
        lens: LENSES[lensIdx],
        blinkActive,
        marquee,
        draftLink,
        pieMenu,
        probe,
        scrubLabel,
        imageCache,
      });
    });
  }

  function openInlineEditor(region: HitRegion): void {
    const card = doc.cards[region.cardId];
    const tab = card?.model?.tabs.find((t) => t.id === region.tabId);
    if (!tab || region.lineIndex === undefined) return;
    const screenPos = worldToScreen(region.rect.x, region.rect.y);
    inlineHost.style.left = `${screenPos.x}px`;
    inlineHost.style.top = `${screenPos.y}px`;
    inlineHost.style.width = `${Math.max(180, region.rect.width * camera.zoom)}px`;
    inlineHost.style.height = `${Math.max(24, region.rect.height * camera.zoom)}px`;
    inlineHost.innerHTML = "";
    inlineHost.classList.remove("hidden");

    const input = document.createElement("input");
    input.value = tab.lines[region.lineIndex] ?? "";
    inlineHost.appendChild(input);
    input.focus();
    input.select();

    const close = () => {
      inlineHost.classList.add("hidden");
      inlineHost.innerHTML = "";
    };
    const commit = () => {
      const nextLines = [...tab.lines];
      nextLines[region.lineIndex!] = input.value;
      engine.dispatch({
        expectedRevision: engine.revision(),
        summary: `Edit line ${region.lineIndex! + 1} on ${card.name}`,
        commands: [
          {
            op: "patchTabLines",
            cardId: card.id,
            tabId: tab.id,
            lines: nextLines,
          },
        ],
      });
      close();
      refreshFromEngine();
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    input.onblur = () => close();
  }

  // Pointer interactions
  canvas.addEventListener("pointerdown", (e) => {
    const world = screenToWorld(e.clientX, e.clientY);
    dragStartScreen = { x: e.clientX, y: e.clientY };
    dragStartWorld = world;

    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      dragMode = "pan";
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    // Check tab pill, gate (1-click Goal-Seek!), outHandle (direct wiring), and scrub handles first
    for (const r of hitRegions) {
      if (!pointInRect(world.x, world.y, r.rect)) continue;
      if (r.kind === "tab") {
        engine.dispatch({
          expectedRevision: engine.revision(),
          commands: [{ op: "setActiveTab", cardId: r.cardId, tabId: r.tabId }],
        });
        refreshFromEngine();
        return;
      }
      if (r.kind === "outHandle" && r.symbol) {
        dragMode = "wire";
        draftLink = {
          fromCardId: r.cardId,
          fromSymbol: r.symbol,
          startWorld: { x: r.rect.x + r.rect.width / 2, y: r.rect.y + r.rect.height / 2 },
          cursorWorld: world,
        };
        canvas.setPointerCapture(e.pointerId);
        scheduleDraw();
        return;
      }
      if (r.kind === "gate" && r.lineIndex !== undefined) {
        // 1-Click Goal-Seek on a failing gate!
        const ce = snap.cards[r.cardId];
        const gate = ce?.gates.find((g) => g.lineIndex === r.lineIndex);
        if (gate && !gate.pass) {
          const card = doc.cards[r.cardId];
          const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
          // Find first tunable literal assignment on this card to solve for
          const litIdx = tab?.lines.findIndex((l) => /^\s*[A-Za-z_]\w*\s*=\s*[\d.]/.test(l)) ?? -1;
          if (tab && litIdx >= 0) {
            const m = tab.lines[litIdx].match(/^\s*([A-Za-z_]\w*)\s*=\s*([\d.]+)\s*(.*)$/);
            if (m) {
              const [, sym, numStr, unitRaw] = m;
              const baseVal = Number(numStr);
              const unit = unitRaw.trim() || "1";
              const mult = unit === "kW" ? 1000 : 1;
              const seek = engine.solveFor(
                r.cardId,
                r.lineIndex,
                r.cardId,
                sym,
                baseVal * mult * 0.1,
                baseVal * mult * 2.5,
              );
              if (seek.converged) {
                const nextLines = [...tab.lines];
                nextLines[litIdx] = `${sym} = ${seek.inputFormatted}`;
                engine.dispatch({
                  expectedRevision: engine.revision(),
                  summary: `Goal-seek ${sym} for ${gate.raw}`,
                  commands: [
                    { op: "patchTabLines", cardId: r.cardId, tabId: r.tabId, lines: nextLines },
                  ],
                });
                refreshFromEngine();
                return;
              }
            }
          }
        }
      }
      if (r.kind === "scrub" && r.lineIndex !== undefined && r.symbol) {
        const card = doc.cards[r.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === r.tabId);
        const line = tab?.lines[r.lineIndex] ?? "";
        const m = line.match(/^\s*[A-Za-z_]\w*\s*(?::=|=)\s*(-?[\d.]+)\s*([A-Za-z°/%^*0-9\s]*)$/);
        if (m) {
          const baseNum = Number(m[1]);
          const unit = m[2].trim() || "1";
          if (Number.isFinite(baseNum)) {
            dragMode = "scrub";
            scrubState = {
              cardId: r.cardId,
              tabId: r.tabId,
              lineIndex: r.lineIndex,
              symbol: r.symbol,
              baseNum,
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

  canvas.addEventListener("pointermove", (e) => {
    lastMouseScreen = { x: e.clientX, y: e.clientY };
    const world = screenToWorld(e.clientX, e.clientY);

    if (pieMenu) {
      const dx = e.clientX - pieMenu.screenX;
      const dy = e.clientY - pieMenu.screenY;
      if (Math.hypot(dx, dy) > 22) {
        if (Math.abs(dx) > Math.abs(dy)) {
          pieMenu.hovered = dx > 0 ? "margin" : "time";
        } else {
          pieMenu.hovered = dy < 0 ? "schematic" : "provenance";
        }
      } else {
        pieMenu.hovered = null;
      }
      scheduleDraw();
      return;
    }

    if (dragMode === "none") {
      // Live Probe HUD when holding Alt and hovering a Card or Link!
      if (e.altKey) {
        const hits = engine.hitTest(world.x, world.y);
        if (hits.length > 0) {
          const cid = hits[0];
          const card = doc.cards[cid];
          const ce = snap.cards[cid];
          if (card && ce) {
            const symList = Object.values(ce.symbols).slice(0, 3);
            const ensSym = symList.find((s) => s.value.kind === "ensemble");
            probe = {
              worldX: world.x,
              worldY: world.y,
              title: `Probe · ${card.name}`,
              lines: symList.map((s) => `${s.symbol}: ${s.formatted}`),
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
      scrubLabel = `Scrub ${scrubState.symbol} = ${nextVal} ${scrubState.unit === "1" ? "" : scrubState.unit}`.trim();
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
      scheduleDraw();
    } else if (dragMode === "move") {
      const dx = world.x - dragStartWorld.x;
      const dy = world.y - dragStartWorld.y;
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
    if (dragMode === "scrub" && scrubState) {
      if (Math.abs(scrubState.currentNum - scrubState.baseNum) > 1e-9) {
        const card = doc.cards[scrubState.cardId];
        const tab = card?.model?.tabs.find((t) => t.id === scrubState!.tabId);
        if (tab) {
          const nextLines = [...tab.lines];
          const unitSuffix = scrubState.unit === "1" ? "" : ` ${scrubState.unit}`;
          nextLines[scrubState.lineIndex] =
            `${scrubState.symbol} = ${scrubState.currentNum}${unitSuffix}`;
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
      refreshFromEngine();
    } else if (dragMode === "wire" && draftLink) {
      const hits = engine.hitTest(draftLink.cursorWorld.x, draftLink.cursorWorld.y);
      const targetId = hits.find((id) => id !== draftLink!.fromCardId);
      if (targetId) {
        engine.dispatch({
          expectedRevision: engine.revision(),
          summary: `Link ${draftLink.fromCardId}.${draftLink.fromSymbol} -> ${targetId}`,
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
                  symbol: draftLink.fromSymbol,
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
      scheduleDraw();
    } else if (dragMode === "move") {
      const moves = [];
      for (const [id, orig] of dragOrigBounds) {
        const cur = doc.cards[id]?.bounds;
        if (cur && (Math.abs(cur.x - orig.x) > 0.5 || Math.abs(cur.y - orig.y) > 0.5)) {
          moves.push({ cardId: id, x: Math.round(cur.x), y: Math.round(cur.y) });
        }
      }
      if (moves.length > 0) {
        engine.dispatch({
          expectedRevision: engine.revision(),
          summary: "Move cards",
          commands: [{ op: "moveCards", moves }],
        });
        refreshFromEngine();
      }
    } else if (dragMode === "marquee" && marquee) {
      const hits = engine.queryRect(marquee.x, marquee.y, marquee.width, marquee.height);
      selectedCardIds.clear();
      for (const id of hits) selectedCardIds.add(id);
      marquee = null;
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
              {
                id: `ink-${Date.now()}`,
                color: "#dc2626",
                width: 2.2,
                points: inkPoints,
              },
            ],
          },
        ],
      });
      inkTargetCardId = null;
      inkPoints = [];
      refreshFromEngine();
    }
    dragMode = "none";
  });

  canvas.addEventListener("dblclick", (e) => {
    const world = screenToWorld(e.clientX, e.clientY);
    for (const r of hitRegions) {
      if (r.kind === "line" && pointInRect(world.x, world.y, r.rect)) {
        openInlineEditor(r);
        return;
      }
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

  // Drag & drop image onto canvas -> Media Card backed by Rust SHA-256 asset store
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
            visual: {
              type: "media",
              asset: hash,
              mime: file.type,
              naturalW: 640,
              naturalH: 480,
            },
            markup: [],
            metadata: {},
          },
        },
      ],
    });
    refreshFromEngine();
  });

  // Keyboard shortcuts (Blender + Photoshop muscle memory)
  window.addEventListener("keydown", (e) => {
    if (document.activeElement?.tagName === "INPUT") return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey ? engine.redo() : engine.undo()) refreshFromEngine();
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
      // Hold Z for Blender-style Radial Shading Pie at cursor; tap Z to cycle!
      pieMenu = {
        screenX: lastMouseScreen.x,
        screenY: lastMouseScreen.y,
        hovered: null,
      };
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
    if (e.key.toLowerCase() === "m" && selectedCardIds.size > 0) {
      const cmds = Array.from(selectedCardIds).map((id) => ({
        op: "setMuted" as const,
        cardId: id,
        muted: !doc.cards[id]?.muted,
      }));
      engine.dispatch({ expectedRevision: engine.revision(), commands: cmds });
      refreshFromEngine();
      return;
    }
    if (e.code === "Space" && !blinkActive) {
      e.preventDefault();
      blinkActive = true;
      const altCase =
        doc.cases.find((c) => c.id !== (snap.activeCases[0] ?? "nominal"))?.id ?? "nominal";
      refreshFromEngine([altCase]);
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "z" && pieMenu) {
      if (pieMenu.hovered) {
        lensIdx = LENSES.indexOf(pieMenu.hovered);
      } else {
        lensIdx = (lensIdx + 1) % LENSES.length;
      }
      pieMenu = null;
      renderHud();
      scheduleDraw();
      return;
    }
    if (e.code === "Space" && blinkActive) {
      blinkActive = false;
      refreshFromEngine();
    }
  });

  // Shift+A quick-spawn palette
  spawnInput.onkeydown = (e) => {
    if (e.key === "Escape") {
      spawnPalette.classList.add("hidden");
      return;
    }
    if (e.key === "Enter" && spawnInput.value.trim()) {
      const raw = spawnInput.value.trim();
      const parts = raw.split(/\s+/);
      const name = parts[0] || "Card";
      const valExpr = parts.slice(1).join(" ") || "100 W";
      const center = screenToWorld(canvas.clientWidth / 2, canvas.clientHeight / 2);
      engine.dispatch({
        expectedRevision: engine.revision(),
        summary: `Quick-spawn ${name}`,
        commands: [
          {
            op: "addCard",
            card: {
              id: "",
              name,
              revision: 0,
              bounds: { x: Math.round(center.x - 130), y: Math.round(center.y - 70), width: 260, height: 140 },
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
      spawnPalette.classList.add("hidden");
      refreshFromEngine();
    }
  };

  // HUD button handlers
  btnLens.onclick = () => {
    lensIdx = (lensIdx + 1) % LENSES.length;
    renderHud();
    scheduleDraw();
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

  window.addEventListener("resize", () => scheduleDraw());
  // Expose engine handle for Playwright E2E verification
  (window as unknown as Record<string, unknown>).__MANIFOLD__ = { engine, refreshFromEngine };

  refreshFromEngine();
}

function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

function escapeHtml(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

boot();
