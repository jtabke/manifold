import type { CommandBatch, PluginEvalResponse, Proposal } from "../engine/generated/index.ts";
import { escapeHtml, type AppState } from "../state.ts";

/**
 * Connects `AppState` to a live `manifoldd` HTTP + WebSocket daemon (`?daemon=...&token=...`)
 * using `state.daemonBridge` (never monkey-patching `engine.dispatch`!).
 */
export function initDaemonSync(state: AppState): void {
  const urlParams = new URLSearchParams(window.location.search);
  const daemonUrl = urlParams.get("daemon");
  const daemonToken = urlParams.get("token") ?? "";
  if (!daemonUrl) return;

  const proposalBar = document.getElementById("proposal-bar")!;
  const proposalSummary = document.getElementById("proposal-summary")!;
  const proposalHunks = document.getElementById("proposal-hunks")!;
  const proposalCounter = document.getElementById("proposal-counter")!;
  const btnPropPrev = document.getElementById("btn-prop-prev") as HTMLButtonElement;
  const btnPropNext = document.getElementById("btn-prop-next") as HTMLButtonElement;
  const btnPreviewProposal = document.getElementById("btn-preview-proposal") as HTMLButtonElement | null;
  const btnFocusProposal = document.getElementById("btn-focus-proposal") as HTMLButtonElement | null;
  const btnApplyProposal = document.getElementById("btn-apply-proposal") as HTMLButtonElement;
  const btnDismissProposal = document.getElementById("btn-dismiss-proposal") as HTMLButtonElement;
  const daemonBeacon = document.getElementById("daemon-beacon") as HTMLButtonElement;
  const daemonBeaconLabel = document.getElementById("daemon-beacon-label")!;
  const trustPopover = document.getElementById("trust-popover")!;
  const trustDetails = document.getElementById("trust-details")!;
  const compareDrawer = document.getElementById("compare-drawer")!;

  const authHeaders = (jsonBody = false): Record<string, string> => {
    const h: Record<string, string> = {};
    if (daemonToken) h["Authorization"] = `Bearer ${daemonToken}`;
    if (jsonBody) h["Content-Type"] = "application/json";
    return h;
  };

  const artifactUrls = new Map<string, string>();
  const syncPluginArtifacts = () => {
    for (const ce of Object.values(state.snap.cards)) {
      for (const art of ce.artifacts ?? []) {
        const key = `art:${art.inputHash}:${art.index}`;
        if (state.imageCache.has(key)) continue;
        // Placeholder prevents duplicate fetches while in flight
        const img = new Image();
        state.imageCache.set(key, img);
        void fetch(`${daemonUrl}/api/plugins/artifact/${encodeURIComponent(art.inputHash)}/${art.index}`, {
          headers: authHeaders(),
        })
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
      if (resp && typeof resp === "object") {
        state.engine.putPluginResult(hash, resp);
        count++;
      }
    }
    return count > 0;
  };

  const activeProposal = (): Proposal | null => {
    const list = Array.from(state.proposalQueue.values());
    if (list.length === 0) return null;
    state.proposalIndex = ((state.proposalIndex % list.length) + list.length) % list.length;
    return list[state.proposalIndex];
  };

  const clearProposalPreview = () => {
    if (!state.proposalPreviewActive) return;
    state.proposalPreviewActive = false;
    state.baselineSnap = null;
    state.snap = state.engine.evaluateActive();
    btnPreviewProposal?.classList.remove("active");
    state.scheduleDraw();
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
      .map(
        (g) =>
          `${g.beforePass == null ? "NEW" : g.beforePass ? "PASS" : "FAIL"}→${g.afterPass == null ? "DEL" : g.afterPass ? "PASS" : "FAIL"}`,
      );
    const qPrefix = state.proposalQueue.size > 1 ? `[${state.proposalIndex + 1}/${state.proposalQueue.size}] ` : "";
    const detail = [...parts, ...sem, ...gates].join(" · ");
    return `${qPrefix}Proposal: ${p.batch.summary ?? p.proposalId}${detail ? ` — ${detail}` : ""}`;
  };

  const renderProposalRail = () => {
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
    const p = activeProposal()!;
    proposalCounter.textContent = `${state.proposalIndex + 1}/${list.length}`;
    proposalSummary.textContent = formatProposalDiff(p);

    proposalHunks.innerHTML = "";
    if (p.baseRevision !== state.doc.revision) {
      const warn = document.createElement("div");
      warn.className = "hunk-card hunk-fail";
      warn.textContent = `STALE: staged at rev ${p.baseRevision}, live is rev ${state.doc.revision}`;
      proposalHunks.appendChild(warn);
    }
    for (const g of p.gateDeltas) {
      const row = document.createElement("div");
      const improved = g.afterPass === true && g.beforePass !== true;
      row.className = `hunk-card ${improved ? "hunk-pass" : g.afterPass === false ? "hunk-fail" : ""}`;
      row.textContent = `Gate: ${g.gateRaw} (${g.beforePass == null ? "NEW" : g.beforePass ? "PASS" : "FAIL"} → ${g.afterPass == null ? "DEL" : g.afterPass ? "PASS" : "FAIL"})`;
      row.onclick = () => state.fitCameraToCards([g.cardId]);
      proposalHunks.appendChild(row);
    }
    for (const sc of p.diff.semanticChanges.slice(0, 6)) {
      if ("symbol" in sc) {
        const row = document.createElement("div");
        row.className = "hunk-card";
        row.textContent = `Δ ${sc.symbol}: ${sc.before ?? "∅"} → ${sc.after ?? "∅"}`;
        if ("cardId" in sc && typeof sc.cardId === "string" && state.doc.cards[sc.cardId]) {
          row.onclick = () => state.fitCameraToCards([sc.cardId]);
        }
        proposalHunks.appendChild(row);
      }
    }
    for (const cid of [...p.diff.addedCards, ...p.diff.updatedCards, ...p.diff.removedCards]) {
      const tag = p.diff.addedCards.includes(cid)
        ? "+ ADD"
        : p.diff.removedCards.includes(cid)
          ? "- DEL"
          : "~ UPD";
      const row = document.createElement("div");
      row.className = "hunk-card";
      row.textContent = `${tag} ${state.doc.cards[cid]?.name ?? cid}`;
      row.onclick = () => {
        if (state.doc.cards[cid]) state.fitCameraToCards([cid]);
      };
      proposalHunks.appendChild(row);
    }
    proposalBar.classList.remove("hidden");
    state.scheduleDraw();
  };

  const syncArchiveFromDaemon = async () => {
    const [archRes, stateRes] = await Promise.all([
      fetch(`${daemonUrl}/api/archive`, { headers: authHeaders() }),
      fetch(`${daemonUrl}/api/state`, { headers: authHeaders() }),
    ]);
    if (archRes.ok) {
      const bytes = new Uint8Array(await archRes.arrayBuffer());
      state.engine.loadArchive(bytes);
    }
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
  const enqueueSync = (fn: () => Promise<void>) => {
    syncChain = syncChain.then(fn, fn);
  };
  state.daemonBridge = {
    onDispatch(batch: CommandBatch) {
      enqueueSync(async () => {
        const r = await fetch(`${daemonUrl}/api/dispatch`, {
          method: "POST",
          headers: authHeaders(true),
          body: JSON.stringify(batch),
        });
        if (r.status === 409) {
          state.showToast("Workspace updated externally — resyncing");
          await syncArchiveFromDaemon();
        }
      });
    },
    onUndo() {
      enqueueSync(async () => {
        await fetch(`${daemonUrl}/api/undo`, { method: "POST", headers: authHeaders() });
      });
    },
    onRedo() {
      enqueueSync(async () => {
        await fetch(`${daemonUrl}/api/redo`, { method: "POST", headers: authHeaders() });
      });
    },
    async runPluginCard(cardId: string) {
      state.showToast(`Running compute plugin for ${state.doc.cards[cardId]?.name ?? cardId}…`);
      const res = await fetch(`${daemonUrl}/api/plugins/run`, {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({ cardId, caseIds: state.doc.activeCases }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        state.showToast(body.message ?? `Plugin run failed (HTTP ${res.status})`);
        return;
      }
      if (typeof body.inputHash === "string" && body.response) {
        state.engine.putPluginResult(body.inputHash, body.response as PluginEvalResponse);
        state.refresh();
        syncPluginArtifacts();
        const ms = body.response.runtimeMs ?? 0;
        state.showToast(
          `${body.pluginId ?? "Plugin"} ${body.cacheHit ? "cache hit" : `solved in ${ms} ms`}`,
        );
      }
    },
  };

  daemonBeacon.onclick = () => {
    const pluginsLabel =
      state.registeredPlugins.length > 0 ? state.registeredPlugins.join(", ") : "none (--plugins)";
    trustDetails.innerHTML = `<span>Endpoint</span><span>${escapeHtml(daemonUrl)}</span><span>Auth</span><span>Bearer (session)</span><span>Boundary</span><span>Agent: Read + Propose</span><span>Plugins</span><span>${escapeHtml(pluginsLabel)}</span><span>Sync</span><span>rev ${state.doc.revision}</span>`;
    state.togglePopover(trustPopover);
  };
  btnPropPrev.onclick = () => {
    clearProposalPreview();
    state.proposalIndex--;
    renderProposalRail();
  };
  btnPropNext.onclick = () => {
    clearProposalPreview();
    state.proposalIndex++;
    renderProposalRail();
  };
  if (btnPreviewProposal) {
    btnPreviewProposal.onclick = () => {
      const p = activeProposal();
      if (!p) return;
      if (state.proposalPreviewActive) {
        clearProposalPreview();
        return;
      }
      // Preview the proposal's evaluated snapshot live on the canvas without mutating document!
      try {
        const afterSnap = state.engine.previewBatch(p.batch);
        state.baselineSnap = state.snap;
        state.snap = afterSnap;
        state.proposalPreviewActive = true;
        btnPreviewProposal.classList.add("active");
        state.scheduleDraw();
        state.showToast("Previewing proposal live on canvas");
      } catch {
        state.showToast("Cannot preview stale proposal — rebase or dismiss");
      }
    };
  }
  if (btnFocusProposal) {
    btnFocusProposal.onclick = () => {
      const p = activeProposal();
      if (!p) return;
      const ids = [
        ...p.diff.updatedCards,
        ...p.diff.addedCards,
        ...p.diff.removedCards,
        ...p.gateDeltas.map((g) => g.cardId),
      ].filter((id) => Boolean(state.doc.cards[id]));
      if (ids.length > 0) state.fitCameraToCards(ids);
    };
  }

  btnApplyProposal.onclick = async () => {
    const active = activeProposal();
    if (!active) return;
    clearProposalPreview();
    const res = await fetch(`${daemonUrl}/api/proposals/${active.proposalId}/apply`, {
      method: "POST",
      headers: authHeaders(),
    });
    if (res.ok) {
      state.proposalQueue.delete(active.proposalId);
      renderProposalRail();
      await syncArchiveFromDaemon();
      state.showToast("Proposal applied");
    } else if (res.status === 409) {
      const err = await res.json().catch(() => ({}));
      state.showToast(
        `Proposal stale (rev ${err.expectedRevision ?? "?"} vs ${err.currentRevision ?? "?"}) — Dismiss to clear`,
      );
    } else {
      state.showToast(`Apply failed (HTTP ${res.status})`);
    }
  };
  btnDismissProposal.onclick = async () => {
    const active = activeProposal();
    if (!active) return;
    clearProposalPreview();
    await fetch(`${daemonUrl}/api/proposals/${active.proposalId}/dismiss`, {
      method: "POST",
      headers: authHeaders(),
    });
    state.proposalQueue.delete(active.proposalId);
    renderProposalRail();
  };

  void syncArchiveFromDaemon();
  const wsUrl = `${daemonUrl.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(daemonToken)}`;
  const ws = new WebSocket(wsUrl);
  ws.onclose = () => {
    daemonBeaconLabel.textContent = "Offline";
  };
  ws.onerror = () => {
    daemonBeaconLabel.textContent = "Offline";
  };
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
        if (typeof msg.revision !== "number" || msg.revision !== state.engine.revision()) {
          void syncArchiveFromDaemon();
        } else if (hydrated) {
          state.refresh();
          syncPluginArtifacts();
        }
      } else if (msg.type === "proposal" && msg.proposal) {
        const p = msg.proposal as Proposal;
        state.proposalQueue.set(p.proposalId, p);
        renderProposalRail();
      } else if (msg.type === "proposalDismissed" && typeof msg.proposalId === "string") {
        state.proposalQueue.delete(msg.proposalId);
        renderProposalRail();
      }
    } catch {
      /* ignore malformed ws frame */
    }
  };
}
