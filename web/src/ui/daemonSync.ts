import type { RegisteredPluginInfo } from "../engine/client.ts";
import type { CommandBatch, PluginEvalResponse, Proposal } from "../engine/generated/index.ts";
import { $, el, escapeHtml, type AppState } from "../state.ts";
import { openWorkspaceView } from "./workspace.ts";

const MAX_WS_RETRIES = 6;
let activeSyncCtx: { post: (path: string, body?: unknown) => Promise<Response>; clearPreview: () => void; renderRail: () => void } | null = null;

function activeProposalOf(state: AppState): Proposal | null {
  const list = Array.from(state.proposalQueue.values());
  if (!list.length) return null;
  state.proposalIndex = ((state.proposalIndex % list.length) + list.length) % list.length;
  return list[state.proposalIndex];
}

export async function rebaseCurrentProposal(state: AppState): Promise<void> {
  const prop = activeProposalOf(state); if (!prop) return;
  activeSyncCtx?.clearPreview();
  const params = new URLSearchParams(window.location.search), url = params.get("daemon"), tok = params.get("token") ?? "";
  if (!activeSyncCtx && !url) return;
  const req = () => activeSyncCtx ? activeSyncCtx.post(`/api/proposals/${encodeURIComponent(prop.proposalId)}/rebase`)
    : fetch(`${url}/api/proposals/${encodeURIComponent(prop.proposalId)}/rebase`, { method: "POST", headers: tok ? { Authorization: `Bearer ${tok}` } : {} });
  try {
    const res = await req(), body = await res.json().catch(() => null);
    if (res.ok && body?.proposalId) { state.proposalQueue.set(body.proposalId, body as Proposal); activeSyncCtx?.renderRail(); state.showToast(`Rebased proposal onto rev ${body.baseRevision} — ready to Apply`, 3200); }
    else if (res.status === 409) { if (body?.proposal) state.proposalQueue.set(prop.proposalId, body.proposal as Proposal); activeSyncCtx?.renderRail(); state.showToast(body?.message ?? "Rebase conflict — proposal cannot be cleanly rebased", 4500); }
    else state.showToast(body?.message ?? `Rebase failed (HTTP ${res.status})`, 3600);
  } catch { state.showToast("Rebase failed: manifoldd unreachable", 3600); }
}

export function initDaemonSync(state: AppState): void {
  const urlParams = new URLSearchParams(window.location.search), daemonUrl = urlParams.get("daemon"), daemonToken = urlParams.get("token") ?? "";
  if (!daemonUrl) return;
  const proposalBar = $("proposal-bar"), proposalSummary = $("proposal-summary"), proposalHunks = $("proposal-hunks"), proposalCounter = $("proposal-counter");
  const btnPreviewProposal = document.getElementById("btn-preview-proposal") as HTMLButtonElement | null, btnFocusProposal = document.getElementById("btn-focus-proposal") as HTMLButtonElement | null;
  const btnRebaseProposal = document.getElementById("btn-rebase-proposal") as HTMLButtonElement | null, btnApplyProposal = $<HTMLButtonElement>("btn-apply-proposal");
  const daemonBeacon = $<HTMLButtonElement>("daemon-beacon"), daemonBeaconLabel = $("daemon-beacon-label");
  const authHeaders = (jsonBody = false): Record<string, string> => ({ ...(daemonToken ? { Authorization: `Bearer ${daemonToken}` } : {}), ...(jsonBody ? { "Content-Type": "application/json" } : {}) });
  const post = (path: string, body?: unknown) => fetch(`${daemonUrl}${path}`, { method: "POST", headers: authHeaders(body !== undefined), ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const gateTag = (pass: boolean | null | undefined, nil: string) => (pass == null ? nil : pass ? "PASS" : "FAIL");
  const affectedCardIds = (p: Proposal) => [...p.diff.updatedCards, ...p.diff.addedCards, ...p.diff.removedCards, ...p.gateDeltas.map((g) => g.cardId)].filter((id) => Boolean(state.doc.cards[id]));

  const artifactUrls = new Map<string, string>();
  const syncPluginArtifacts = () => {
    for (const ce of Object.values(state.snap.cards)) for (const art of ce.artifacts ?? []) {
      const key = `art:${art.inputHash}:${art.index}`; if (state.imageCache.has(key)) continue;
      const img = new Image(); state.imageCache.set(key, img);
      void fetch(`${daemonUrl}/api/plugins/artifact/${encodeURIComponent(art.inputHash)}/${art.index}`, { headers: authHeaders() })
        .then((r) => (r.ok ? r.blob() : null)).then((blob) => {
          if (!blob) return; const prev = artifactUrls.get(key); if (prev) URL.revokeObjectURL(prev);
          const url = URL.createObjectURL(blob); artifactUrls.set(key, url); img.onload = () => state.scheduleDraw(); img.src = url;
        });
    }
  };
  const hydratePluginResults = (raw: unknown): boolean => {
    if (!raw || typeof raw !== "object") return false;
    let count = 0; for (const [hash, resp] of Object.entries(raw as Record<string, PluginEvalResponse>)) if (resp && typeof resp === "object") { state.engine.putPluginResult(hash, resp); count++; }
    return count > 0;
  };
  const setBlink = (text?: string) => {
    const blinkEl = document.getElementById("blink-indicator"); if (!blinkEl) return;
    if (text) { blinkEl.textContent = text; blinkEl.classList.remove("hidden"); } else if (!state.blinkActive) { blinkEl.textContent = "BLINK COMPARE"; blinkEl.classList.add("hidden"); }
  };
  let proposalPreviewPinned = false, proposalHoverPreview = false;
  const setPreviewBtn = (active: boolean) => { if (btnPreviewProposal) { btnPreviewProposal.classList.toggle("active", active); btnPreviewProposal.textContent = active ? "Exit Preview" : "Preview"; } };
  const enterProposalPreview = (pinned: boolean): boolean => {
    const p = activeProposalOf(state); if (!p) return false;
    if (pinned && proposalHoverPreview && state.proposalPreviewActive) { proposalHoverPreview = false; proposalPreviewPinned = true; setPreviewBtn(true); state.showToast("Previewing proposal live on canvas"); return true; }
    if (!pinned && (proposalPreviewPinned || state.proposalPreviewActive || state.blinkActive)) return false;
    try {
      state.baselineSnap = state.snap; state.snap = state.engine.previewBatch(p.batch); state.proposalPreviewActive = true; proposalPreviewPinned = pinned; proposalHoverPreview = !pinned;
      if (pinned) { setPreviewBtn(true); state.showToast("Previewing proposal live on canvas"); }
      setBlink("PREVIEW: PROPOSAL"); state.scheduleDraw(); return true;
    } catch { if (pinned) state.showToast("Cannot preview stale proposal — rebase or dismiss"); return false; }
  };
  const exitHoverPreview = () => { if (!proposalHoverPreview || proposalPreviewPinned) return; proposalHoverPreview = false; state.proposalPreviewActive = false; state.snap = state.baselineSnap ?? state.engine.evaluateActive(); state.baselineSnap = null; setBlink(); state.scheduleDraw(); };
  const clearProposalPreview = () => { proposalPreviewPinned = false; proposalHoverPreview = false; if (!state.proposalPreviewActive) return; state.proposalPreviewActive = false; state.baselineSnap = null; state.snap = state.engine.evaluateActive(); setPreviewBtn(false); setBlink(); state.scheduleDraw(); };

  const resolveCardName = (p: Proposal, cardId: string): string => {
    if (state.doc.cards[cardId]?.name) return state.doc.cards[cardId].name;
    for (const cmd of p.batch.commands) if (cmd.op === "addCard" && (cmd.card.id === cardId || cmd.alias === cardId)) return cmd.card.name;
    return cardId;
  };

  const uniqueSemanticDeltas = (p: Proposal, limit: number, prefix = ""): Array<{ text: string; cardId: string }> => {
    const seen = new Set<string>(), out: Array<{ text: string; cardId: string }> = [];
    for (const c of p.diff.semanticChanges) {
      const text = c.kind === "sketchChanged" ? `${prefix}${resolveCardName(p, c.cardId)} · Sketch: ${c.markCountBefore}→${c.markCountAfter} marks (${c.modifierCountAfter} mod)`
        : "symbol" in c ? `${prefix}${resolveCardName(p, c.cardId)} · ${c.symbol}: ${c.before ?? "∅"} → ${c.after ?? "∅"}` : "";
      if (!text || seen.has(text)) continue;
      seen.add(text); out.push({ text, cardId: c.cardId });
      if (out.length >= limit) break;
    }
    return out;
  };

  const formatProposalDiff = (p: Proposal): string => {
    const d = p.diff, parts: string[] = [];
    if (d.addedCards.length) parts.push(`+${d.addedCards.length} card${d.addedCards.length > 1 ? "s" : ""}`);
    if (d.updatedCards.length) parts.push(`~${d.updatedCards.length} updated`);
    if (d.removedCards.length) parts.push(`-${d.removedCards.length} removed`);
    if (d.addedLinks.length) parts.push(`+${d.addedLinks.length} link${d.addedLinks.length > 1 ? "s" : ""}`);
    if (d.removedLinks.length) parts.push(`-${d.removedLinks.length} link${d.removedLinks.length > 1 ? "s" : ""}`);
    const detail = [
      ...parts, ...uniqueSemanticDeltas(p, 3).map((x) => x.text),
      ...p.gateDeltas.slice(0, 2).map((g) => `${gateTag(g.beforePass, "NEW")}→${gateTag(g.afterPass, "DEL")}`),
    ].join(" · ");
    const qPrefix = state.proposalQueue.size > 1 ? `[${state.proposalIndex + 1}/${state.proposalQueue.size}] ` : "";
    return `${qPrefix}Proposal: ${p.batch.summary ?? p.proposalId}${detail ? ` — ${detail}` : ""}`;
  };

  const fetchPlugins = async () => {
    try {
      const res = await fetch(`${daemonUrl}/api/plugins`, { headers: authHeaders() });
      const data = res.ok ? await res.json().catch(() => null) : null;
      if (!Array.isArray(data?.plugins)) return;
      type RawP = { id?: unknown; manifest?: { name?: string; inputs?: Array<{ name: string; unit: string }>; outputs?: Array<{ name: string; unit: string }> } | null };
      state.registeredPlugins = (data.plugins as RawP[]).filter((it): it is RawP & { id: string } => typeof it?.id === "string").map((it): RegisteredPluginInfo => ({
        id: it.id, name: it.manifest?.name || it.id,
        inputs: Array.isArray(it.manifest?.inputs) ? it.manifest.inputs.map((p) => ({ name: p.name, unit: p.unit })) : [],
        outputs: Array.isArray(it.manifest?.outputs) ? it.manifest.outputs.map((p) => ({ name: p.name, unit: p.unit })) : [],
      }));
    } catch { /* ignore */ }
  };

  const mergePluginIds = (ids: unknown) => {
    if (!Array.isArray(ids)) return;
    const byId = new Map(state.registeredPlugins.map((p) => [p.id, p]));
    let missing = false;
    state.registeredPlugins = ids.filter((id): id is string => typeof id === "string").map((id) => {
      const cur = byId.get(id); if (cur) return cur; missing = true; return { id, name: id, inputs: [], outputs: [] };
    });
    if (missing) void fetchPlugins();
  };

  const renderProposalRail = () => {
    if (proposalHoverPreview) exitHoverPreview();
    const list = Array.from(state.proposalQueue.values());
    daemonBeacon.classList.remove("hidden");
    if (state.daemonConnected) daemonBeaconLabel.textContent = list.length > 0 ? `Live · ${list.length}` : "Live";
    if (list.length === 0) { clearProposalPreview(); proposalBar.classList.add("hidden"); state.scheduleDraw(); return; }
    const wasHidden = proposalBar.classList.contains("hidden"), p = activeProposalOf(state)!, isStale = p.baseRevision !== state.doc.revision;
    proposalCounter.textContent = `${state.proposalIndex + 1}/${list.length}`;
    proposalSummary.textContent = formatProposalDiff(p);
    btnRebaseProposal?.classList.toggle("hidden", !isStale);

    proposalHunks.innerHTML = "";
    const addSec = (title: string) => { const s = el("div", "hunk-sec", title); proposalHunks.appendChild(s); };
    const addHunk = (text: string, cls = "", cardId?: string, onClick?: () => void) => {
      const row = el("div", `hunk-card${cls ? ` ${cls}` : ""}`, text);
      if (onClick) row.onclick = onClick;
      else if (cardId && state.doc.cards[cardId]) row.onclick = () => { state.selectCard(cardId); state.fitCameraToCards([cardId]); };
      row.onmouseenter = () => enterProposalPreview(false);
      row.onmouseleave = () => exitHoverPreview();
      proposalHunks.appendChild(row);
    };
    if (isStale) addHunk(`STALE: staged at rev ${p.baseRevision}, live is rev ${state.doc.revision} — click to Rebase`, "hunk-fail", undefined, () => { void rebaseCurrentProposal(state); });
    const auditBtn = el("button", "hud-btn", "Open Full Diff in Audit Ledger");
    auditBtn.style.width = "100%"; auditBtn.onclick = () => openWorkspaceView("ledger");
    proposalHunks.appendChild(auditBtn);

    if (p.gateDeltas.length) {
      addSec(`Gate Transitions (${p.gateDeltas.length})`);
      for (const g of p.gateDeltas) {
        const cls = g.afterPass === true && g.beforePass !== true ? "hunk-pass" : g.afterPass === false ? "hunk-fail" : "";
        addHunk(`Gate (${resolveCardName(p, g.cardId)}): ${g.gateRaw} (${gateTag(g.beforePass, "NEW")} → ${gateTag(g.afterPass, "DEL")})`, cls, g.cardId);
      }
    }
    const metaChanges: Array<{ text: string; warn: boolean; cardId: string }> = [];
    for (const cmd of p.batch.commands) {
      if (cmd.op === "setSymbolMeta") {
        const prev = state.doc.cards[cmd.cardId]?.model?.symbols[cmd.symbol]?.lock ?? "tunable";
        const next = cmd.meta.lock ?? "tunable";
        if (prev !== next) metaChanges.push({ text: `Lock (${resolveCardName(p, cmd.cardId)} · ${cmd.symbol}): ${prev} → ${next}`, warn: prev === "sacred" && next !== "sacred", cardId: cmd.cardId });
      } else if (cmd.op === "setGateMeta") {
        const prev = state.doc.cards[cmd.cardId]?.model?.gates?.[cmd.gateKey]?.tier ?? "hard";
        const next = cmd.meta?.tier ?? "hard";
        metaChanges.push({ text: `Tier (${resolveCardName(p, cmd.cardId)} · ${cmd.gateKey}): ${prev} → ${next}${cmd.meta?.muted ? " [MUTED]" : ""}`, warn: Boolean(cmd.meta?.muted) || (prev === "hard" && next !== "hard"), cardId: cmd.cardId });
      }
    }
    if (metaChanges.length) {
      addSec(`Locks & Epistemic Tiers (${metaChanges.length})`);
      for (const mc of metaChanges) addHunk(mc.text, mc.warn ? "hunk-fail" : "", mc.cardId);
    }
    const allDeltas = uniqueSemanticDeltas(p, Infinity, "Δ ");
    if (allDeltas.length) {
      addSec(`Equations & Parameters (${allDeltas.length})`);
      for (const sc of allDeltas) addHunk(sc.text, "", sc.cardId);
    }
    const structCount = p.diff.addedCards.length + p.diff.updatedCards.length + p.diff.removedCards.length;
    if (structCount) {
      addSec(`Structure (${structCount})`);
      for (const [ids, tag] of [[p.diff.addedCards, "+ ADD"], [p.diff.updatedCards, "~ UPD"], [p.diff.removedCards, "- DEL"]] as const) {
        for (const cid of ids) addHunk(`${tag} ${resolveCardName(p, cid)}`, "", cid);
      }
    }
    proposalBar.classList.remove("hidden");
    if (wasHidden) { const affected = affectedCardIds(p); state.fitCameraToCards(affected.length > 0 ? affected : undefined); }
    state.scheduleDraw();
  };

  activeSyncCtx = { post, clearPreview: clearProposalPreview, renderRail: renderProposalRail };

  const syncArchiveFromDaemon = async () => {
    try {
      const [archRes, stateRes] = await Promise.all([
        fetch(`${daemonUrl}/api/archive`, { headers: authHeaders() }),
        fetch(`${daemonUrl}/api/state`, { headers: authHeaders() }),
      ]);
      if (archRes.ok) { state.engine.loadArchive(new Uint8Array(await archRes.arrayBuffer())); state.daemonConnected = true; state.isDirty = false; }
      const st = stateRes.ok ? await stateRes.json().catch(() => null) : null;
      if (st) {
        hydratePluginResults(st.pluginResults); mergePluginIds(st.registeredPlugins);
        if (Array.isArray(st.proposals)) { state.proposalQueue.clear(); for (const p of st.proposals as Proposal[]) state.proposalQueue.set(p.proposalId, p); }
      }
      state.refresh(); renderProposalRail(); syncPluginArtifacts();
    } catch { state.daemonConnected = false; daemonBeaconLabel.textContent = "Offline"; }
  };

  // Sequential FIFO queue guarantees rapid local dispatches/undo/redo NEVER drop or race!
  let syncChain: Promise<void> = Promise.resolve();
  const enqueueSync = (fn: () => Promise<void>) => { syncChain = syncChain.then(fn, fn); };
  const syncPost = (path: string, label: string) => enqueueSync(async () => {
    try { const r = await post(path); if (!r.ok) state.showToast(`${label} sync failed (HTTP ${r.status})`, 3500); }
    catch { state.showToast(`${label} sync failed: manifoldd unreachable`, 3500); }
  });

  state.daemonBridge = {
    onDispatch(batch: CommandBatch) {
      enqueueSync(async () => {
        try {
          const r = await post("/api/dispatch", batch);
          if (r.status === 409) { state.showToast("Workspace updated externally — resyncing"); await syncArchiveFromDaemon(); }
          else if (!r.ok) {
            const err = await r.json().catch(() => ({}));
            daemonBeaconLabel.textContent = "Sync Error";
            state.showToast(err.message ? `Sync failed: ${err.message}` : `Sync failed (HTTP ${r.status})`, 4000);
          } else state.isDirty = false;
        } catch { state.daemonConnected = false; daemonBeaconLabel.textContent = "Offline"; state.showToast("Sync failed: manifoldd unreachable", 4000); }
      });
    },
    onUndo() { syncPost("/api/undo", "Undo"); },
    onRedo() { syncPost("/api/redo", "Redo"); },
    async runPluginCard(cardId: string) {
      state.showToast(`Running compute plugin for ${state.doc.cards[cardId]?.name ?? cardId}…`);
      try {
        const res = await post("/api/plugins/run", { cardId, caseIds: state.doc.activeCases });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) { state.showToast(body.message ?? `Plugin run failed (HTTP ${res.status})`); return; }
        if (typeof body.inputHash === "string" && body.response) {
          state.engine.putPluginResult(body.inputHash, body.response as PluginEvalResponse);
          state.refresh(); syncPluginArtifacts();
          const ms = body.runtimeMs ?? body.response?.runtimeMs ?? 0;
          state.showToast(`${body.pluginId ?? "Plugin"} ${body.cacheHit ? "cache hit" : `solved in ${ms} ms`}`);
        }
      } catch { state.showToast("Plugin run failed: manifoldd unreachable", 3600); }
    },
  };

  daemonBeacon.onclick = () => {
    const pluginsLabel = state.registeredPlugins.length > 0 ? state.registeredPlugins.map((p) => p.name || p.id).join(", ") : "none (--plugins)";
    $("trust-details").innerHTML = `<span>Endpoint</span><span>${escapeHtml(daemonUrl)}</span><span>Auth</span><span>Bearer (session)</span><span>Boundary</span><span>Agent: Read + Propose</span><span>Plugins</span><span>${escapeHtml(pluginsLabel)}</span><span>Sync</span><span>${state.daemonConnected ? `rev ${state.doc.revision}` : "Offline"}</span>`;
    state.togglePopover($("trust-popover"));
  };
  const stepProposal = (delta: number) => { clearProposalPreview(); state.proposalIndex += delta; renderProposalRail(); };
  $<HTMLButtonElement>("btn-prop-prev").onclick = () => stepProposal(-1);
  $<HTMLButtonElement>("btn-prop-next").onclick = () => stepProposal(1);
  if (btnPreviewProposal) btnPreviewProposal.onclick = () => { if (proposalPreviewPinned) clearProposalPreview(); else enterProposalPreview(true); };
  if (btnFocusProposal) btnFocusProposal.onclick = () => { const p = activeProposalOf(state), ids = p ? affectedCardIds(p) : []; if (ids.length) state.fitCameraToCards(ids); };
  if (btnRebaseProposal) btnRebaseProposal.onclick = () => { void rebaseCurrentProposal(state); };

  const applyCurrentProposal = async () => {
    const active = activeProposalOf(state); if (!active) return;
    clearProposalPreview();
    try {
      const res = await post(`/api/proposals/${encodeURIComponent(active.proposalId)}/apply`);
      if (res.ok) { state.proposalQueue.delete(active.proposalId); renderProposalRail(); await syncArchiveFromDaemon(); state.showToast("Proposal applied"); }
      else if (res.status === 409) { const err = await res.json().catch(() => ({})); btnRebaseProposal?.classList.remove("hidden"); state.showToast(`Proposal stale (rev ${err.expectedRevision ?? "?"} vs ${err.currentRevision ?? "?"}) — click Rebase to update or Dismiss`, 4500); }
      else state.showToast(`Apply failed (HTTP ${res.status})`);
    } catch { state.showToast("Apply failed: manifoldd unreachable", 3600); }
  };
  btnApplyProposal.onmouseenter = () => enterProposalPreview(false); btnApplyProposal.onmouseleave = () => exitHoverPreview();
  btnApplyProposal.onclick = () => { void applyCurrentProposal(); };
  $<HTMLButtonElement>("btn-dismiss-proposal").onclick = async () => {
    const active = activeProposalOf(state); if (!active) return;
    clearProposalPreview(); try { await post(`/api/proposals/${encodeURIComponent(active.proposalId)}/dismiss`); } catch { /* ignore */ }
    state.proposalQueue.delete(active.proposalId); renderProposalRail();
  };
  void syncArchiveFromDaemon(); void fetchPlugins();

  let retryCount = 0, reconnectTimer: number | null = null;
  const connectWs = () => {
    const ws = new WebSocket(`${daemonUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(daemonToken)}`);
    ws.onopen = () => { const reconnected = retryCount > 0; retryCount = 0; state.daemonConnected = true; renderProposalRail(); void fetchPlugins(); if (reconnected) { void syncArchiveFromDaemon(); state.showToast("Reconnected to manifoldd", 2400); } };
    ws.onclose = () => {
      state.daemonConnected = false; if (reconnectTimer !== null) { window.clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (retryCount < MAX_WS_RETRIES) { const delayMs = Math.min(8000, 1000 * 2 ** retryCount++); daemonBeacon.classList.remove("hidden"); daemonBeaconLabel.textContent = `Reconnecting (${retryCount}/${MAX_WS_RETRIES})…`; reconnectTimer = window.setTimeout(connectWs, delayMs); }
      else { daemonBeaconLabel.textContent = "Offline"; state.showToast("Disconnected from manifoldd (offline)", 4200); }
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === "state") {
          mergePluginIds(msg.registeredPlugins); const hydrated = hydratePluginResults(msg.pluginResults);
          if (Array.isArray(msg.proposals)) { state.proposalQueue.clear(); for (const p of msg.proposals as Proposal[]) state.proposalQueue.set(p.proposalId, p); renderProposalRail(); }
          if (typeof msg.revision !== "number" || msg.revision !== state.engine.revision()) void syncArchiveFromDaemon();
          else if (hydrated) { state.refresh(); syncPluginArtifacts(); }
        } else if (msg.type === "proposal" && msg.proposal) { state.proposalQueue.set((msg.proposal as Proposal).proposalId, msg.proposal as Proposal); renderProposalRail(); }
        else if (msg.type === "proposalDismissed" && typeof msg.proposalId === "string") { state.proposalQueue.delete(msg.proposalId); renderProposalRail(); }
      } catch { /* ignore */ }
    };
  };
  connectWs();
}
