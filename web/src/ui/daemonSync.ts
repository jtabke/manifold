import type { CommandBatch, Proposal } from "../engine/generated/index.ts";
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
    const qPrefix = state.proposalQueue.size > 1 ? `[1/${state.proposalQueue.size}] ` : "";
    const detail = [...parts, ...sem, ...gates].join(" · ");
    return `${qPrefix}Proposal: ${p.batch.summary ?? p.proposalId}${detail ? ` — ${detail}` : ""}`;
  };

  const renderProposalRail = () => {
    const list = Array.from(state.proposalQueue.values());
    daemonBeacon.classList.remove("hidden");
    daemonBeaconLabel.textContent = list.length > 0 ? `Live · ${list.length}` : "Live";
    compareDrawer.classList.toggle("with-rail", list.length > 0);
    if (list.length === 0) {
      proposalBar.classList.add("hidden");
      return;
    }
    state.proposalIndex = ((state.proposalIndex % list.length) + list.length) % list.length;
    const p = list[state.proposalIndex];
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
  };

  const syncArchiveFromDaemon = async () => {
    const res = await fetch(`${daemonUrl}/api/archive`, { headers: authHeaders() });
    if (!res.ok) return;
    const bytes = new Uint8Array(await res.arrayBuffer());
    state.engine.loadArchive(bytes);
    state.refresh();
  };

  let syncingToDaemon = false;
  state.daemonBridge = {
    onDispatch(batch: CommandBatch) {
      if (syncingToDaemon) return;
      syncingToDaemon = true;
      void fetch(`${daemonUrl}/api/dispatch`, {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify(batch),
      })
        .then(async (r) => {
          if (r.status === 409) {
            state.showToast("Workspace updated externally — resyncing");
            await syncArchiveFromDaemon();
          }
        })
        .finally(() => {
          syncingToDaemon = false;
        });
    },
    onUndo() {
      void fetch(`${daemonUrl}/api/undo`, { method: "POST", headers: authHeaders() });
    },
    onRedo() {
      void fetch(`${daemonUrl}/api/redo`, { method: "POST", headers: authHeaders() });
    },
  };

  daemonBeacon.onclick = () => {
    trustDetails.innerHTML = `<span>Endpoint</span><span>${escapeHtml(daemonUrl)}</span><span>Auth</span><span>Bearer (session)</span><span>Boundary</span><span>Agent: Read + Propose</span><span>Sync</span><span>rev ${state.doc.revision}</span>`;
    state.togglePopover(trustPopover);
  };
  btnPropPrev.onclick = () => {
    state.proposalIndex--;
    renderProposalRail();
  };
  btnPropNext.onclick = () => {
    state.proposalIndex++;
    renderProposalRail();
  };

  btnApplyProposal.onclick = async () => {
    const list = Array.from(state.proposalQueue.values());
    const active = list[state.proposalIndex];
    if (!active) return;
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
    const list = Array.from(state.proposalQueue.values());
    const active = list[state.proposalIndex];
    if (!active) return;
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
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "state") {
        if (Array.isArray(msg.proposals)) {
          state.proposalQueue.clear();
          for (const p of msg.proposals as Proposal[]) state.proposalQueue.set(p.proposalId, p);
          renderProposalRail();
        }
        if (typeof msg.revision !== "number" || msg.revision !== state.engine.revision()) {
          void syncArchiveFromDaemon();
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
