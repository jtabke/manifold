import type { CommandBatch, PluginEvalResponse, Proposal } from "../engine/generated/index.ts";
import { el, escapeHtml, type AppState } from "../state.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * Connects `AppState` to a live `manifoldd` HTTP + WebSocket daemon (`?daemon=...&token=...`)
 * using `state.daemonBridge` (never monkey-patching `engine.dispatch`!).
 */
export function initDaemonSync(state: AppState): void {
  const urlParams = new URLSearchParams(window.location.search);
  const daemonUrl = urlParams.get("daemon");
  const daemonToken = urlParams.get("token") ?? "";
  if (!daemonUrl) return;

  const proposalBar = $("proposal-bar");
  const proposalSummary = $("proposal-summary");
  const proposalHunks = $("proposal-hunks");
  const proposalCounter = $("proposal-counter");
  const btnPreviewProposal = document.getElementById("btn-preview-proposal") as HTMLButtonElement | null;
  const btnFocusProposal = document.getElementById("btn-focus-proposal") as HTMLButtonElement | null;
  const btnApplyProposal = $<HTMLButtonElement>("btn-apply-proposal");
  const daemonBeacon = $<HTMLButtonElement>("daemon-beacon");
  const daemonBeaconLabel = $("daemon-beacon-label");
  const compareDrawer = $("compare-drawer");

  const authHeaders = (jsonBody = false): Record<string, string> => ({
    ...(daemonToken ? { Authorization: `Bearer ${daemonToken}` } : {}),
    ...(jsonBody ? { "Content-Type": "application/json" } : {}),
  });
  const post = (path: string, body?: unknown) =>
    fetch(`${daemonUrl}${path}`, {
      method: "POST",
      headers: authHeaders(body !== undefined),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  const gateTag = (pass: boolean | null | undefined, nil: string) => (pass == null ? nil : pass ? "PASS" : "FAIL");
  const affectedCardIds = (p: Proposal) =>
    [...p.diff.updatedCards, ...p.diff.addedCards, ...p.diff.removedCards, ...p.gateDeltas.map((g) => g.cardId)].filter(
      (id) => Boolean(state.doc.cards[id]),
    );

  const artifactUrls = new Map<string, string>();
  const syncPluginArtifacts = () => {
    for (const ce of Object.values(state.snap.cards)) {
      for (const art of ce.artifacts ?? []) {
        const key = `art:${art.inputHash}:${art.index}`;
        if (state.imageCache.has(key)) continue;
        // Placeholder prevents duplicate fetches while in flight
        const img = new Image();
        state.imageCache.set(key, img);
        void fetch(`${daemonUrl}/api/plugins/artifact/${encodeURIComponent(art.inputHash)}/${art.index}`, { headers: authHeaders() })
          .then((r) => (r.ok ? r.blob() : null))
          .then((blob) => {
            if (!blob) return;
            const prev = artifactUrls.get(key);
            if (prev) URL.revokeObjectURL(prev);
            const url = URL.createObjectURL(blob);
            artifactUrls.set(key, url);
            img.onload = () => state.scheduleDraw();
            img.src = url;
          });
      }
    }
  };

  const hydratePluginResults = (raw: unknown): boolean => {
    if (!raw || typeof raw !== "object") return false;
    let count = 0;
    for (const [hash, resp] of Object.entries(raw as Record<string, PluginEvalResponse>)) {
      if (resp && typeof resp === "object") { state.engine.putPluginResult(hash, resp); count++; }
    }
    return count > 0;
  };

  const activeProposal = (): Proposal | null => {
    const list = Array.from(state.proposalQueue.values());
    if (list.length === 0) return null;
    state.proposalIndex = ((state.proposalIndex % list.length) + list.length) % list.length;
    return list[state.proposalIndex];
  };

  const setBlink = (text?: string) => {
    const blinkEl = document.getElementById("blink-indicator");
    if (!blinkEl) return;
    if (text) { blinkEl.textContent = text; blinkEl.classList.remove("hidden"); }
    else if (!state.blinkActive) { blinkEl.textContent = "BLINK COMPARE"; blinkEl.classList.add("hidden"); }
  };

  let proposalPreviewPinned = false;
  let proposalHoverPreview = false;

  const setPreviewBtn = (active: boolean) => {
    if (!btnPreviewProposal) return;
    btnPreviewProposal.classList.toggle("active", active);
    btnPreviewProposal.textContent = active ? "Exit Preview" : "Preview";
  };

  const enterProposalPreview = (pinned: boolean): boolean => {
    const p = activeProposal();
    if (!p) return false;
    if (pinned && proposalHoverPreview && state.proposalPreviewActive) {
      proposalHoverPreview = false; proposalPreviewPinned = true;
      setPreviewBtn(true); state.showToast("Previewing proposal live on canvas");
      return true;
    }
    if (!pinned && (proposalPreviewPinned || state.proposalPreviewActive || state.blinkActive)) return false;
    try {
      const afterSnap = state.engine.previewBatch(p.batch);
      state.baselineSnap = state.snap; state.snap = afterSnap; state.proposalPreviewActive = true;
      proposalPreviewPinned = pinned; proposalHoverPreview = !pinned;
      if (pinned) setPreviewBtn(true);
      setBlink("PREVIEW: PROPOSAL"); state.scheduleDraw();
      if (pinned) state.showToast("Previewing proposal live on canvas");
      return true;
    } catch {
      if (pinned) state.showToast("Cannot preview stale proposal — rebase or dismiss");
      return false;
    }
  };

  const exitHoverPreview = () => {
    if (!proposalHoverPreview || proposalPreviewPinned) return;
    proposalHoverPreview = false; state.proposalPreviewActive = false;
    state.snap = state.baselineSnap ?? state.engine.evaluateActive();
    state.baselineSnap = null; setBlink(); state.scheduleDraw();
  };

  const clearProposalPreview = () => {
    proposalPreviewPinned = false; proposalHoverPreview = false;
    if (!state.proposalPreviewActive) return;
    state.proposalPreviewActive = false; state.baselineSnap = null;
    state.snap = state.engine.evaluateActive();
    setPreviewBtn(false); setBlink(); state.scheduleDraw();
  };

  const resolveCardName = (p: Proposal, cardId: string): string => {
    if (state.doc.cards[cardId]?.name) return state.doc.cards[cardId].name;
    for (const cmd of p.batch.commands) {
      if (cmd.op === "addCard" && (cmd.card.id === cardId || cmd.alias === cardId)) return cmd.card.name;
    }
    return cardId;
  };

  const uniqueSemanticDeltas = (p: Proposal, limit: number, prefix = ""): Array<{ text: string; cardId: string }> => {
    const seen = new Set<string>();
    const out: Array<{ text: string; cardId: string }> = [];
    for (const c of p.diff.semanticChanges) {
      if (!("symbol" in c)) continue;
      const text = `${prefix}${resolveCardName(p, c.cardId)} · ${c.symbol}: ${c.before ?? "∅"} → ${c.after ?? "∅"}`;
      if (seen.has(text)) continue;
      seen.add(text);
      out.push({ text, cardId: c.cardId });
      if (out.length >= limit) break;
    }
    return out;
  };

  const formatProposalDiff = (p: Proposal): string => {
    const d = p.diff;
    const parts: string[] = [];
    if (d.addedCards.length) parts.push(`+${d.addedCards.length} card${d.addedCards.length > 1 ? "s" : ""}`);
    if (d.updatedCards.length) parts.push(`~${d.updatedCards.length} updated`);
    if (d.removedCards.length) parts.push(`-${d.removedCards.length} removed`);
    if (d.addedLinks.length) parts.push(`+${d.addedLinks.length} link${d.addedLinks.length > 1 ? "s" : ""}`);
    if (d.removedLinks.length) parts.push(`-${d.removedLinks.length} link${d.removedLinks.length > 1 ? "s" : ""}`);
    const sem = uniqueSemanticDeltas(p, 3).map((x) => x.text);
    const gates = p.gateDeltas.slice(0, 2).map((g) => `${gateTag(g.beforePass, "NEW")}→${gateTag(g.afterPass, "DEL")}`);
    const qPrefix = state.proposalQueue.size > 1 ? `[${state.proposalIndex + 1}/${state.proposalQueue.size}] ` : "";
    const detail = [...parts, ...sem, ...gates].join(" · ");
    return `${qPrefix}Proposal: ${p.batch.summary ?? p.proposalId}${detail ? ` — ${detail}` : ""}`;
  };

  const renderProposalRail = () => {
    if (proposalHoverPreview) exitHoverPreview();
    const list = Array.from(state.proposalQueue.values());
    daemonBeacon.classList.remove("hidden");
    daemonBeaconLabel.textContent = list.length > 0 ? `Live · ${list.length}` : "Live";
    compareDrawer.classList.toggle("with-rail", list.length > 0);
    if (list.length === 0) {
      clearProposalPreview();
      proposalBar.classList.add("hidden");
      state.scheduleDraw();
      return;
    }
    const wasHidden = proposalBar.classList.contains("hidden");
    const p = activeProposal()!;
    proposalCounter.textContent = `${state.proposalIndex + 1}/${list.length}`;
    proposalSummary.textContent = formatProposalDiff(p);

    proposalHunks.innerHTML = "";
    const addHunk = (text: string, cls = "", cardId?: string) => {
      const row = el("div", `hunk-card${cls ? ` ${cls}` : ""}`, text);
      if (cardId && state.doc.cards[cardId]) row.onclick = () => state.fitCameraToCards([cardId]);
      row.onmouseenter = () => enterProposalPreview(false);
      row.onmouseleave = () => exitHoverPreview();
      proposalHunks.appendChild(row);
    };
    if (p.baseRevision !== state.doc.revision) {
      addHunk(`STALE: staged at rev ${p.baseRevision}, live is rev ${state.doc.revision}`, "hunk-fail");
    }
    for (const g of p.gateDeltas) {
      const cls = g.afterPass === true && g.beforePass !== true ? "hunk-pass" : g.afterPass === false ? "hunk-fail" : "";
      addHunk(`Gate (${resolveCardName(p, g.cardId)}): ${g.gateRaw} (${gateTag(g.beforePass, "NEW")} → ${gateTag(g.afterPass, "DEL")})`, cls, g.cardId);
    }
    for (const sc of uniqueSemanticDeltas(p, 8, "Δ ")) addHunk(sc.text, "", sc.cardId);
    for (const [ids, tag] of [[p.diff.addedCards, "+ ADD"], [p.diff.updatedCards, "~ UPD"], [p.diff.removedCards, "- DEL"]] as const) {
      for (const cid of ids) addHunk(`${tag} ${resolveCardName(p, cid)}`, "", cid);
    }
    proposalBar.classList.remove("hidden");
    if (wasHidden) {
      const affected = affectedCardIds(p);
      state.fitCameraToCards(affected.length > 0 ? affected : undefined);
    }
    state.scheduleDraw();
  };

  const syncArchiveFromDaemon = async () => {
    const [archRes, stateRes] = await Promise.all([
      fetch(`${daemonUrl}/api/archive`, { headers: authHeaders() }),
      fetch(`${daemonUrl}/api/state`, { headers: authHeaders() }),
    ]);
    if (archRes.ok) state.engine.loadArchive(new Uint8Array(await archRes.arrayBuffer()));
    if (stateRes.ok) {
      const st = await stateRes.json().catch(() => null);
      if (st) {
        hydratePluginResults(st.pluginResults);
        if (Array.isArray(st.registeredPlugins)) state.registeredPlugins = st.registeredPlugins;
      }
    }
    state.refresh();
    syncPluginArtifacts();
  };

  // Sequential FIFO queue guarantees rapid local dispatches/undo/redo NEVER drop or race!
  let syncChain: Promise<void> = Promise.resolve();
  const enqueueSync = (fn: () => Promise<void>) => { syncChain = syncChain.then(fn, fn); };
  state.daemonBridge = {
    onDispatch(batch: CommandBatch) {
      enqueueSync(async () => {
        const r = await post("/api/dispatch", batch);
        if (r.status === 409) {
          state.showToast("Workspace updated externally — resyncing");
          await syncArchiveFromDaemon();
        }
      });
    },
    onUndo() { enqueueSync(async () => { await post("/api/undo"); }); },
    onRedo() { enqueueSync(async () => { await post("/api/redo"); }); },
    async runPluginCard(cardId: string) {
      state.showToast(`Running compute plugin for ${state.doc.cards[cardId]?.name ?? cardId}…`);
      const res = await post("/api/plugins/run", { cardId, caseIds: state.doc.activeCases });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { state.showToast(body.message ?? `Plugin run failed (HTTP ${res.status})`); return; }
      if (typeof body.inputHash === "string" && body.response) {
        state.engine.putPluginResult(body.inputHash, body.response as PluginEvalResponse);
        state.refresh();
        syncPluginArtifacts();
        state.showToast(`${body.pluginId ?? "Plugin"} ${body.cacheHit ? "cache hit" : `solved in ${body.response.runtimeMs ?? 0} ms`}`);
      }
    },
  };

  daemonBeacon.onclick = () => {
    const pluginsLabel = state.registeredPlugins.length > 0 ? state.registeredPlugins.join(", ") : "none (--plugins)";
    $("trust-details").innerHTML = `<span>Endpoint</span><span>${escapeHtml(daemonUrl)}</span><span>Auth</span><span>Bearer (session)</span><span>Boundary</span><span>Agent: Read + Propose</span><span>Plugins</span><span>${escapeHtml(pluginsLabel)}</span><span>Sync</span><span>rev ${state.doc.revision}</span>`;
    state.togglePopover($("trust-popover"));
  };
  const stepProposal = (delta: number) => { clearProposalPreview(); state.proposalIndex += delta; renderProposalRail(); };
  $<HTMLButtonElement>("btn-prop-prev").onclick = () => stepProposal(-1);
  $<HTMLButtonElement>("btn-prop-next").onclick = () => stepProposal(1);

  if (btnPreviewProposal) {
    btnPreviewProposal.onclick = () => {
      if (proposalPreviewPinned) { clearProposalPreview(); return; }
      enterProposalPreview(true);
    };
  }
  if (btnFocusProposal) {
    btnFocusProposal.onclick = () => {
      const p = activeProposal();
      const ids = p ? affectedCardIds(p) : [];
      if (ids.length > 0) state.fitCameraToCards(ids);
    };
  }

  btnApplyProposal.onmouseenter = () => enterProposalPreview(false);
  btnApplyProposal.onmouseleave = () => exitHoverPreview();
  btnApplyProposal.onclick = async () => {
    const active = activeProposal();
    if (!active) return;
    clearProposalPreview();
    const res = await post(`/api/proposals/${active.proposalId}/apply`);
    if (res.ok) {
      state.proposalQueue.delete(active.proposalId);
      renderProposalRail();
      await syncArchiveFromDaemon();
      state.showToast("Proposal applied");
    } else if (res.status === 409) {
      const err = await res.json().catch(() => ({}));
      state.showToast(`Proposal stale (rev ${err.expectedRevision ?? "?"} vs ${err.currentRevision ?? "?"}) — Dismiss to clear`);
    } else {
      state.showToast(`Apply failed (HTTP ${res.status})`);
    }
  };
  $<HTMLButtonElement>("btn-dismiss-proposal").onclick = async () => {
    const active = activeProposal();
    if (!active) return;
    clearProposalPreview();
    await post(`/api/proposals/${active.proposalId}/dismiss`);
    state.proposalQueue.delete(active.proposalId);
    renderProposalRail();
  };

  void syncArchiveFromDaemon();
  const ws = new WebSocket(`${daemonUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(daemonToken)}`);
  ws.onclose = ws.onerror = () => { daemonBeaconLabel.textContent = "Offline"; };
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "state") {
        if (Array.isArray(msg.registeredPlugins)) state.registeredPlugins = msg.registeredPlugins;
        const hydrated = hydratePluginResults(msg.pluginResults);
        if (Array.isArray(msg.proposals)) {
          state.proposalQueue.clear();
          for (const p of msg.proposals as Proposal[]) state.proposalQueue.set(p.proposalId, p);
          renderProposalRail();
        }
        if (typeof msg.revision !== "number" || msg.revision !== state.engine.revision()) void syncArchiveFromDaemon();
        else if (hydrated) { state.refresh(); syncPluginArtifacts(); }
      } else if (msg.type === "proposal" && msg.proposal) {
        const p = msg.proposal as Proposal;
        state.proposalQueue.set(p.proposalId, p);
        renderProposalRail();
      } else if (msg.type === "proposalDismissed" && typeof msg.proposalId === "string") {
        state.proposalQueue.delete(msg.proposalId);
        renderProposalRail();
      }
    } catch { /* ignore malformed ws frame */ }
  };
}
