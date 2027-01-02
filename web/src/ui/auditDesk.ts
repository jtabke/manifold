import type { BoundVerifyResult, ConstraintAuditResult, DecisionReversal, GateTier, Proposal } from "../engine/generated/index.ts";
import { activeCaseStack, activeTabOf, downloadBlob, el, escapeHtml, makeCase, uniqueCaseId, type AppState } from "../state.ts";
import { fmtValUnit, parseQtyText, parseScrubLiteral } from "../viewport/mathFormat.ts";

export type AuditDeskTab = "ledger" | "audit" | "stress" | "proposal";

export interface AuditDeskDeps {
  state: AppState;
  getAudit: () => ConstraintAuditResult;
  getBoundCache: () => BoundVerifyResult | null;
  setBoundCache: (b: BoundVerifyResult | null) => void;
}

let activeDeskTab: AuditDeskTab = "ledger";
let ledgerFilter: "all" | "proposal" | "gates" | "hyp" | "sacred" = "all";
let ledgerQuery = "";
let citingKey: string | null = null;

function openInlineCite(
  hostCell: HTMLElement,
  placeholder: string,
  initialRef: string,
  onSave: (reference: string) => void,
  onCancel: () => void,
): void {
  hostCell.innerHTML = "";
  const wrap = el("div", "cite-inline");
  const inp = el("input", "cal-input cite-input") as HTMLInputElement;
  inp.placeholder = placeholder;
  inp.value = initialRef;
  const bSave = el("button", "insp-chip active", "Save");
  const bX = el("button", "audit-act-link", "×");
  const commit = () => {
    const ref = inp.value.trim();
    if (!ref) {
      inp.focus();
      return;
    }
    citingKey = null;
    onSave(ref);
  };
  bSave.onclick = (e) => {
    e.stopPropagation();
    commit();
  };
  bX.onclick = (e) => {
    e.stopPropagation();
    citingKey = null;
    onCancel();
  };
  inp.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      citingKey = null;
      onCancel();
    }
  };
  wrap.append(inp, bSave, bX);
  hostCell.appendChild(wrap);
  requestAnimationFrame(() => inp.focus());
}

/**
 * Counterfactual attribution of an AI Proposal: previews the proposal batch and measures
 * the exact objective movement & per-subsystem contribution before human Apply.
 */
function computeProposalObjectiveImpact(
  state: AppState,
  prop: Proposal,
): {
  heroLabel: string;
  beforeFmt: string;
  afterFmt: string;
  deltaPct: number;
  improved: boolean;
  cardDrivers: Array<{ cardId: string; cardName: string; deltaPct: number }>;
} | null {
  let heroCardId = "";
  let heroSym = "";
  let invert = false;
  for (const card of Object.values(state.doc.cards)) {
    if (!card.model) continue;
    for (const [sym, meta] of Object.entries(card.model.symbols)) {
      if (meta.optimize) {
        heroCardId = card.id;
        heroSym = sym;
        invert = meta.optimize === "minimize";
        break;
      }
    }
    if (heroCardId) break;
  }
  if (!heroCardId || !heroSym) return null;

  const valOf = (sn: AppState["snap"]) => {
    const v = sn.cards[heroCardId]?.symbols[heroSym]?.value;
    return v?.kind === "scalar" ? v.value : v?.kind === "ensemble" ? v.nominal : NaN;
  };
  const beforeVal = valOf(state.snap);
  if (!Number.isFinite(beforeVal) || Math.abs(beforeVal) < 1e-12) return null;

  let afterSnap: AppState["snap"];
  try {
    afterSnap = state.engine.previewBatch(prop.batch);
  } catch {
    return null;
  }
  const afterVal = valOf(afterSnap);
  if (!Number.isFinite(afterVal)) return null;
  const rawDelta = afterVal - beforeVal;
  const signedBetter = invert ? -rawDelta : rawDelta;
  const deltaPct = (signedBetter / Math.abs(beforeVal)) * 100;

  // Group batch commands by target cardId to measure each subsystem's isolated counterfactual contribution
  const byCard = new Map<string, typeof prop.batch.commands>();
  for (const cmd of prop.batch.commands) {
    const cid = "cardId" in cmd ? cmd.cardId : cmd.op === "addCard" ? cmd.card.id : null;
    if (!cid || cid === heroCardId) continue;
    const list = byCard.get(cid) ?? [];
    list.push(cmd);
    byCard.set(cid, list);
  }
  const cardDrivers: Array<{ cardId: string; cardName: string; deltaPct: number }> = [];
  for (const [cid, cmds] of byCard.entries()) {
    try {
      const subSnap = state.engine.previewBatch({ ...prop.batch, commands: cmds });
      const sv = valOf(subSnap);
      if (!Number.isFinite(sv)) continue;
      const sd = invert ? -(sv - beforeVal) : sv - beforeVal;
      const pct = (sd / Math.abs(beforeVal)) * 100;
      if (Math.abs(pct) < 0.05) continue;
      cardDrivers.push({ cardId: cid, cardName: state.doc.cards[cid]?.name ?? cid, deltaPct: pct });
    } catch {
      /* skip non-isolatable command subset */
    }
  }
  cardDrivers.sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct));

  return {
    heroLabel: `${invert ? "↓" : "↑"} ${heroSym}`,
    beforeFmt: (state.snap.cards[heroCardId]?.symbols[heroSym]?.formatted ?? "—").split("[")[0].trim(),
    afterFmt: (afterSnap.cards[heroCardId]?.symbols[heroSym]?.formatted ?? "—").split("[")[0].trim(),
    deltaPct,
    improved: signedBetter >= 0,
    cardDrivers: cardDrivers.slice(0, 5),
  };
}

export function renderLedgerSection(body: HTMLElement, state: AppState, onRebuild: () => void): void {
  const props = Array.from(state.proposalQueue.values());
  const activeProp = props.length ? props[Math.min(state.proposalIndex, props.length - 1)] : null;
  if (activeProp && ledgerFilter === "all" && !ledgerQuery) ledgerFilter = "proposal";
  const propSymDelta = new Map<string, string>();
  const propGateDelta = new Map<string, string>();
  const propCards = new Set<string>();
  if (activeProp) {
    for (const id of [...activeProp.diff.addedCards, ...activeProp.diff.updatedCards, ...activeProp.diff.removedCards]) propCards.add(id);
    for (const sc of activeProp.diff.semanticChanges) {
      if ("symbol" in sc) propSymDelta.set(`${sc.cardId}.${sc.symbol}`, `${sc.before ?? "∅"} → ${sc.after ?? "∅"}`);
    }
    for (const g of activeProp.gateDeltas) {
      propGateDelta.set(
        `${g.cardId}:${g.gateRaw}`,
        `${g.beforePass == null ? "NEW" : g.beforePass ? "PASS" : "FAIL"} → ${g.afterPass == null ? "DEL" : g.afterPass ? "PASS" : "FAIL"}`,
      );
    }
  }

  const bar = el("div", "ledger-bar");
  const filters: ReadonlyArray<[typeof ledgerFilter, string]> = [
    ["all", "All"],
    ...(activeProp ? [["proposal", `Proposal Δ (${propSymDelta.size + propGateDelta.size})`] as [typeof ledgerFilter, string]] : []),
    ["gates", "Gates"],
    ["hyp", "Hypotheses"],
    ["sacred", "Fixed"],
  ];
  for (const [fid, lbl] of filters) {
    const b = el("button", `insp-chip${ledgerFilter === fid ? " active" : ""}`, lbl);
    b.onclick = () => {
      ledgerFilter = fid;
      onRebuild();
    };
    bar.appendChild(b);
  }
  const qInp = el("input", "cal-input") as HTMLInputElement;
  qInp.placeholder = "Filter card or symbol…";
  qInp.value = ledgerQuery;
  qInp.oninput = () => {
    ledgerQuery = qInp.value;
    onRebuild();
  };
  bar.appendChild(qInp);
  body.appendChild(bar);

  const q = ledgerQuery.trim().toLowerCase();
  const TIERS: readonly GateTier[] = ["hard", "target", "hypothesis"];
  const showDelta = Boolean(activeProp);
  const tbl = el("table", "compare-table ledger-table");
  tbl.innerHTML = `<thead><tr><th>Card · Item</th><th class="num-col">Value / Gate</th><th class="num-col">Status & Basis</th>${showDelta ? "<th>Δ</th>" : ""}</tr></thead><tbody></tbody>`;
  const tbody = tbl.querySelector("tbody")!;
  let count = 0;

  for (const card of Object.values(state.doc.cards)) {
    if (!card.model || card.muted) continue;
    const ce = state.snap.cards[card.id];
    for (const g of ce?.gates ?? []) {
      const gKey = g.gateKey ?? g.raw;
      const delta = propGateDelta.get(`${card.id}:${g.raw}`) ?? (propCards.has(card.id) ? "touched" : "");
      const matchFilter =
        ledgerFilter === "all" ||
        ledgerFilter === "gates" ||
        (ledgerFilter === "hyp" && g.tier === "hypothesis") ||
        (ledgerFilter === "proposal" && Boolean(delta));
      const matchQ = !q || card.name.toLowerCase().includes(q) || g.raw.toLowerCase().includes(q);
      if (!matchFilter || !matchQ) continue;
      count++;
      const tr = el("tr", g.pass ? "" : "ledger-fail-row");
      const pct = g.marginPct != null ? ` ${g.marginPct >= 0 ? "+" : ""}${Math.round(g.marginPct)}%` : "";
      tr.innerHTML = `<td class="clickable"><b>${escapeHtml(card.name)}</b></td><td class="num-col"><code>${escapeHtml(g.raw)}</code></td><td class="ledger-act num-col"></td>${showDelta ? `<td><span class="ledger-delta">${escapeHtml(delta || "—")}</span></td>` : ""}`;
      tr.firstElementChild!.addEventListener("click", () => {
        state.selectCard(card.id);
        state.fitCameraToCards([card.id]);
      });
      const actTd = tr.querySelector<HTMLElement>(".ledger-act")!;
      const gateCiteKey = `g:${card.id}:${gKey}`;
      const prevMeta = card.model.gates?.[gKey];
      const existingRef = prevMeta?.provenance?.kind === "cited" ? prevMeta.provenance.reference : "";
      if (citingKey === gateCiteKey) {
        openInlineCite(
          actTd,
          "Source ref (e.g. Spec §3.2)…",
          existingRef,
          (reference) => {
            state.commit(
              [
                {
                  op: "setGateMeta",
                  cardId: card.id,
                  gateKey: gKey,
                  meta: {
                    tier: prevMeta?.tier ?? g.tier,
                    muted: prevMeta?.muted ?? g.muted,
                    provenance: { kind: "cited", reference },
                    rationale: prevMeta?.rationale ?? null,
                  },
                },
              ],
              `Cite gate ${g.raw}`,
            );
            state.showToast(`Cited ${g.raw}: ${reference}`);
          },
          onRebuild,
        );
      } else {
        const stSpan = el("span", g.pass ? "gate-pass" : "gate-fail", `${g.pass ? "PASS" : "FAIL"}${pct}`);
        const bTier = el(
          "button",
          `insp-chip${g.tier === "hard" ? " active" : g.tier === "hypothesis" ? " warn" : ""}`,
          g.tier === "hard" ? "Hard" : g.tier === "target" ? "Target" : "Hyp",
        );
        bTier.onclick = (e) => {
          e.stopPropagation();
          const next = TIERS[(TIERS.indexOf(g.tier) + 1) % TIERS.length];
          state.commit(
            [
              {
                op: "setGateMeta",
                cardId: card.id,
                gateKey: gKey,
                meta: {
                  tier: next,
                  muted: prevMeta?.muted ?? g.muted,
                  provenance: prevMeta?.provenance ?? null,
                  rationale: prevMeta?.rationale ?? null,
                },
              },
            ],
            `Set gate tier ${next}`,
          );
        };
        const isCited = Boolean(prevMeta?.provenance);
        const bCite = el("button", isCited ? "audit-act-link gate-pass" : "audit-act-link", isCited ? "Cited ✓" : "Cite");
        bCite.title = existingRef ? `Citation: ${existingRef} (click to edit)` : "Attach specification or test citation";
        bCite.onclick = (e) => {
          e.stopPropagation();
          citingKey = gateCiteKey;
          onRebuild();
        };
        actTd.append(stSpan, bTier, bCite);
      }
      tbody.appendChild(tr);
    }
    if (ledgerFilter === "gates" || ledgerFilter === "hyp") continue;
    for (const [sym, se] of Object.entries(ce?.symbols ?? {})) {
      const meta = card.model.symbols[sym] ?? { scaleBy: "none" as const, lock: "tunable" as const, role: "design" as const };
      const locked = meta.lock === "sacred";
      const delta = propSymDelta.get(`${card.id}.${sym}`) ?? "";
      const matchFilter =
        ledgerFilter === "all" ||
        (ledgerFilter === "sacred" && locked) ||
        (ledgerFilter === "proposal" && (Boolean(delta) || propCards.has(card.id)));
      const matchQ = !q || card.name.toLowerCase().includes(q) || sym.toLowerCase().includes(q);
      if (!matchFilter || !matchQ) continue;
      count++;
      const tr = el("tr", delta ? "ledger-delta-row" : "");
      tr.innerHTML = `<td class="clickable"><b>${escapeHtml(card.name)}</b> · <code>${escapeHtml(sym)}</code></td><td class="num-col"><code>${escapeHtml(se.formatted)}</code></td><td class="ledger-act num-col"></td>${showDelta ? `<td><span class="ledger-delta">${escapeHtml(delta || "—")}</span></td>` : ""}`;
      tr.firstElementChild!.addEventListener("click", () => {
        state.selectCard(card.id);
        state.fitCameraToCards([card.id]);
      });
      const actTd = tr.querySelector<HTMLElement>(".ledger-act")!;
      const bLock = el("button", locked ? "insp-chip active warn" : "audit-act-link ledger-lock-idle", locked ? "Fixed" : "Lock");
      bLock.onclick = (e) => {
        e.stopPropagation();
        state.commit(
          [{ op: "setSymbolMeta", cardId: card.id, symbol: sym, meta: { ...meta, lock: locked ? "tunable" : "sacred" } }],
          locked ? `Unlock ${sym}` : `Lock ${sym}`,
        );
      };
      actTd.appendChild(bLock);
      tbody.appendChild(tr);
    }
  }
  if (!count) body.appendChild(el("div", "explore-empty", "No matching parameters, gates, or proposal deltas."));
  else body.appendChild(tbl);
}

export function renderConstraintAuditSection(
  body: HTMLElement,
  state: AppState,
  audit: ConstraintAuditResult,
  onRebuild: () => void,
): void {
  const cov = audit.coverage;
  const summary = el("div", "audit-summary-bar");
  const metric = (lbl: string, val: string, cls = "") => `<span class="audit-metric">${lbl} <b${cls ? ` class="${cls}"` : ""}>${val}</b></span>`;
  summary.innerHTML = [
    metric("Enforced", `${cov.passingEnforcedGates}/${cov.enforcedGates}`, cov.passingEnforcedGates < cov.enforcedGates ? "gate-fail" : cov.enforcedGates > 0 ? "gate-pass" : ""),
    metric("Ungrounded", String(cov.ungroundedHardGates), cov.ungroundedHardGates > 0 ? "audit-warn-txt" : ""),
    metric("Muted", String(cov.mutedGates), cov.mutedGates > 0 ? "audit-warn-txt" : ""),
    metric("Stale", String(cov.staleProvenanceLinks), cov.staleProvenanceLinks > 0 ? "audit-warn-txt" : ""),
  ].join(`<span class="audit-dot">·</span>`);
  body.appendChild(summary);

  const draftFromActive = (id: string, name: string) => {
    const cur = state.getOverlayCase();
    return cur ? { ...JSON.parse(JSON.stringify(cur)), id, name, status: "draft" as const } : makeCase(id, name);
  };
  const breakEvenOverride = (r: DecisionReversal): string | null => {
    const cur = state.getOverlayCase();
    const ov = cur?.overrides[`${r.cardId}.${r.symbol}`] ?? cur?.overrides[r.symbol];
    const lit = activeTabOf(state.doc.cards[r.cardId], state.snap.cards[r.cardId])?.lines.map(parseScrubLiteral).find((l) => l?.sym === r.symbol);
    const base = ov ? parseQtyText(ov) : lit ? { num: lit.num, unit: lit.unit } : null;
    if (!base) return null;
    return fmtValUnit(base.num * (1 + ((r.direction === "-" ? -1 : 1) * (r.breakEvenErrorPct + 0.5)) / 100), base.unit, 5);
  };

  if (audit.decisionReversals.length) {
    const tbl = el("table", "compare-table ledger-table audit-table");
    tbl.innerHTML = `<thead><tr><th>Parameter</th><th>Basis</th><th class="num-col">Break-Even</th><th>Flips Gate</th><th></th></tr></thead><tbody></tbody>`;
    const tb = tbl.querySelector("tbody")!;
    for (const r of audit.decisionReversals) {
      const tr = el("tr");
      const basisHtml =
        r.grounding === "verified"
          ? `<span class="gate-pass">verified</span>`
          : `<span class="audit-basis-unv"><i class="audit-basis-dot"></i>unverified</span>`;
      const deltaCls = r.breakEvenErrorPct <= 15 ? "gate-fail" : "";
      tr.innerHTML = `<td class="clickable" title="${escapeHtml(r.summary)}"><b>${escapeHtml(r.cardName)}</b> · <code>${escapeHtml(r.symbol)}</code></td><td>${basisHtml}</td><td class="num-col"><code class="${deltaCls}">${escapeHtml(r.direction)}${r.breakEvenErrorPct.toFixed(1)}%</code></td><td><code>${escapeHtml(r.flipsWhat)}</code></td><td class="ledger-act"></td>`;
      tr.firstElementChild!.addEventListener("click", () => state.selectCard(r.cardId, true));
      const actTd = tr.lastElementChild as HTMLElement;
      const symCiteKey = `s:${r.cardId}.${r.symbol}`;
      if (citingKey === symCiteKey) {
        const card = state.doc.cards[r.cardId];
        const prevMeta = card?.model?.symbols[r.symbol] ?? { scaleBy: "none" as const, lock: "tunable" as const, role: "design" as const };
        const existingRef = prevMeta.provenance?.kind === "cited" ? prevMeta.provenance.reference : "";
        openInlineCite(
          actTd,
          "Datasheet or bench ref…",
          existingRef,
          (reference) => {
            state.commit(
              [
                {
                  op: "setSymbolMeta",
                  cardId: r.cardId,
                  symbol: r.symbol,
                  meta: { ...prevMeta, provenance: { kind: "cited", reference } },
                },
              ],
              `Cite ${r.symbol}`,
            );
            state.showToast(`Cited ${r.cardName}.${r.symbol}: ${reference}`);
          },
          onRebuild,
        );
      } else {
        if (r.grounding !== "verified") {
          const bCite = el("button", "audit-act-link", "Cite");
          bCite.title = `Attach datasheet or test citation for ${r.symbol}`;
          bCite.onclick = () => {
            citingKey = symCiteKey;
            onRebuild();
          };
          actTd.appendChild(bCite);
        }
        const bTest = el("button", "audit-act-link", "Test");
        bTest.title = `Create draft Case at ${r.symbol} ${r.direction}${r.breakEvenErrorPct.toFixed(1)}%`;
        bTest.onclick = () => {
          const rhs = breakEvenOverride(r);
          if (!rhs) {
            state.showToast(`Cannot perturb ${r.symbol}`);
            return;
          }
          const id = uniqueCaseId(state.doc, "corner");
          const k = draftFromActive(id, `Corner: ${r.symbol} ${r.direction}${r.breakEvenErrorPct.toFixed(0)}%`);
          k.overrides[`${r.cardId}.${r.symbol}`] = rhs;
          state.commit([{ op: "upsertCase", case: k }, { op: "setActiveCases", caseIds: [id] }], `Test corner ${r.symbol}`);
          state.selectCard(r.cardId, true);
          state.showToast(`Draft Case: ${r.symbol} = ${rhs}`);
        };
        actTd.appendChild(bTest);
      }
      tb.appendChild(tr);
    }
    body.appendChild(tbl);
  }

  if (audit.gateRelaxations.length) {
    const tbl = el("table", "compare-table ledger-table audit-table");
    tbl.innerHTML = `<thead><tr><th>Binding Gate</th><th class="num-col">Margin</th><th>Impact</th><th></th></tr></thead><tbody></tbody>`;
    const tb = tbl.querySelector("tbody")!;
    for (const g of audit.gateRelaxations) {
      const tr = el("tr");
      const tag = g.soleBlocker ? "Sole blocker" : g.mutingUnlocksFeasibility ? "Unlocks feasible" : g.summary;
      tr.innerHTML = `<td class="clickable"><b>${escapeHtml(g.cardName)}</b> · <code>${escapeHtml(g.raw)}</code></td><td class="num-col"><code class="${g.pass ? "gate-pass" : "gate-fail"}">${g.marginPct >= 0 ? "+" : ""}${Math.round(g.marginPct)}%</code></td><td>${escapeHtml(tag)}</td><td class="ledger-act"></td>`;
      tr.firstElementChild!.addEventListener("click", () => state.selectCard(g.cardId, true));
      const bLift = el("button", "audit-act-link", "Lift");
      bLift.title = `Create draft Case with gate ${g.raw} muted`;
      bLift.onclick = () => {
        const id = uniqueCaseId(state.doc, "lift");
        const k = draftFromActive(id, `Lift: ${g.cardName.slice(0, 14)}`);
        k.mutedGates = { ...(k.mutedGates ?? {}), [g.cardId]: Array.from(new Set([...(k.mutedGates?.[g.cardId] ?? []), g.gateKey])) };
        state.commit([{ op: "upsertCase", case: k }, { op: "setActiveCases", caseIds: [id] }], `Lift gate ${g.raw}`);
        state.showToast(`Draft Case lifted gate: ${g.raw}`);
      };
      tr.lastElementChild!.appendChild(bLift);
      tb.appendChild(tr);
    }
    body.appendChild(tbl);
  }
  if (!audit.decisionReversals.length && !audit.gateRelaxations.length) {
    body.appendChild(el("div", "explore-empty", "No decision reversals or binding gate relaxations detected."));
  }
}

export function renderStressSection(
  body: HTMLElement,
  state: AppState,
  boundCache: BoundVerifyResult | null,
  setBoundCache: (b: BoundVerifyResult | null) => void,
  onRebuild: () => void,
): void {
  const res = state.engine.adversarialStress(activeCaseStack(state));
  const survived = res.scenarios.filter((s) => s.afterPassingGates >= s.totalGates && s.addedErrors === 0).length;
  const head = el("div", "ws-stress-head");
  head.innerHTML = `<div class="ws-score"><span>Survival</span><b class="${survived < res.scenarios.length ? "fail" : "pass"}">${survived}/${res.scenarios.length} corners</b></div>`;
  const acts = el("div", "pill-row");
  const btnProve = el("button", "hud-btn", "Prove Bounds");
  btnProve.onclick = () => {
    const t0 = performance.now();
    const next = state.engine.verifyBounds({ caseIds: activeCaseStack(state) });
    next.runtimeMs = performance.now() - t0;
    setBoundCache(next);
    onRebuild();
  };
  const btnHarden = el("button", "hud-btn primary-btn", "Harden");
  btnHarden.onclick = () => {
    if (!state.previewBackSolve()) state.showToast("All gates passing or no tunable knobs");
  };
  acts.append(btnProve, btnHarden);
  head.appendChild(acts);
  body.appendChild(head);

  if (boundCache) {
    const bc = boundCache;
    const stCls = bc.overallStatus === "proven" ? "pass" : "fail";
    const card = el("div", "ws-knob-group");
    const top = el("div", "ws-knob-top");
    top.innerHTML = `<span class="ws-knob-hdr">Guaranteed Bounds</span><span class="pareto-gates ${stCls}">${bc.overallStatus.toUpperCase()} · ${bc.provenGates}/${bc.totalGates} · ${bc.runtimeMs.toFixed(1)}ms</span>`;
    const btnCert = el("button", "ws-head-btn", "Cert .json");
    btnCert.onclick = () => downloadBlob(JSON.stringify(bc, null, 2), "application/json", `${state.doc.id}.bound-cert.json`);
    const btnLean = el("button", "ws-head-btn", "Cert .lean");
    btnLean.onclick = () => downloadBlob(state.engine.emitBoundLeanCert(bc), "text/plain", `${state.doc.id}.bound-cert.lean`);
    top.append(btnCert, btnLean);
    card.appendChild(top);
    for (const g of bc.gates) {
      const row = el("button", "pareto-card");
      row.innerHTML = `<div class="pareto-card-top"><span class="pareto-arch">${escapeHtml(g.gateRaw)}</span><span class="pareto-gates ${g.status === "proven" ? "pass" : "fail"}">${g.status.toUpperCase()} [${Math.round(g.minMarginPct)}..${Math.round(g.maxMarginPct)}%]</span></div><div class="pareto-card-bot"><span class="pareto-desc">${escapeHtml(g.counterexampleSummary ?? `${g.subBoxesChecked} affine box${g.subBoxesChecked === 1 ? "" : "es"} certified`)}</span></div>`;
      if (g.status === "refuted" && Object.keys(g.counterexampleOverrides).length) {
        row.onmouseenter = () => {
          state.baselineSnap = state.baselineSnap ?? state.snap;
          state.snap = state.engine.previewCaseOverlay({ summary: g.counterexampleSummary ?? g.gateRaw, overrides: g.counterexampleOverrides });
          state.scheduleDraw();
        };
        row.onmouseleave = () => {
          if (state.baselineSnap) {
            state.snap = state.baselineSnap;
            state.baselineSnap = null;
            state.scheduleDraw();
          }
        };
        row.onclick = () => {
          const id = uniqueCaseId(state.doc, "refuted");
          state.commit(
            [
              { op: "upsertCase", case: { ...makeCase(id, `Refuted: ${g.cardName}`, g.counterexampleOverrides), status: "proposed" } },
              { op: "setActiveCases", caseIds: [id] },
            ],
            `Adopt counterexample for ${g.gateRaw}`,
          );
          state.showToast("Adopted counterexample as Proposed Case");
        };
      }
      card.appendChild(row);
    }
    body.appendChild(card);
  }
  if (!res.scenarios.length) {
    body.appendChild(el("div", "explore-empty", "No adversarial failure corners found."));
    return;
  }
  for (const s of res.scenarios) {
    const fail = s.afterPassingGates < s.totalGates || s.addedErrors > 0;
    const btn = el("button", `pareto-card${fail ? "" : " active"}`);
    btn.innerHTML = `<div class="pareto-card-top"><span class="pareto-arch">${escapeHtml(s.label)}</span><span class="pareto-gates ${fail ? "fail" : "pass"}">${Math.round(s.worstMarginBeforePct)}% → ${Math.round(s.worstMarginAfterPct)}%</span></div><div class="pareto-card-bot"><span class="pareto-desc">${escapeHtml(s.summary)}</span><span class="pareto-gates ${fail ? "fail" : "pass"}">${s.afterPassingGates}/${s.totalGates}</span></div>`;
    btn.onmouseenter = () => {
      state.baselineSnap = state.baselineSnap ?? state.snap;
      state.snap = state.engine.previewCaseOverlay({ summary: s.summary, overrides: s.overrides, activeCounts: s.activeCounts, mutedCards: s.mutedCards });
      state.scheduleDraw();
    };
    btn.onmouseleave = () => {
      if (state.baselineSnap) {
        state.snap = state.baselineSnap;
        state.baselineSnap = null;
        state.scheduleDraw();
      }
    };
    btn.onclick = () => {
      const id = uniqueCaseId(state.doc, "stress");
      state.commit(
        [
          { op: "upsertCase", case: { ...makeCase(id, `Stress: ${s.label}`, s.overrides), activeCounts: s.activeCounts, mutedCards: s.mutedCards } },
          { op: "setActiveCases", caseIds: [id] },
        ],
        `Adopt stress corner: ${s.label}`,
      );
      state.showToast(`Adopted Case: Stress: ${s.label}`);
    };
    body.appendChild(btn);
  }
}

function renderProposalAttributionSection(body: HTMLElement, state: AppState): void {
  const props = Array.from(state.proposalQueue.values());
  if (!props.length) {
    body.appendChild(
      el("div", "explore-empty", "No AI Proposals staged. When an agent calls prepare_edit via manifold mcp, its full diff & counterfactual subsystem impact appear here for review."),
    );
    return;
  }
  const prop = props[Math.min(state.proposalIndex, props.length - 1)];
  const hdr = el("div", "audit-summary-bar");
  hdr.innerHTML = `<span class="audit-metric">Staged Proposal <b>${escapeHtml(prop.batch.summary ?? prop.proposalId)}</b></span><span class="audit-dot">·</span><span class="audit-metric">Rev <b>${prop.baseRevision}</b></span>`;
  body.appendChild(hdr);

  const impact = computeProposalObjectiveImpact(state, prop);
  if (impact) {
    const box = el("div", "cmp-attr-box");
    const sign = impact.deltaPct >= 0 ? "+" : "";
    let rows = "";
    for (const d of impact.cardDrivers) {
      const pos = d.deltaPct >= 0;
      rows += `<div class="cmp-attr-row clickable" data-cid="${escapeHtml(d.cardId)}"><span class="cmp-attr-name">${escapeHtml(d.cardName)}</span><b class="${pos ? "gate-pass" : "gate-fail"}">${pos ? "+" : ""}${d.deltaPct.toFixed(1)}%</b></div>`;
    }
    box.innerHTML = `<div class="cmp-attr-hdr">Counterfactual Impact · ${escapeHtml(impact.heroLabel)}: ${escapeHtml(impact.beforeFmt)} → ${escapeHtml(impact.afterFmt)} (<span class="${impact.improved ? "gate-pass" : "gate-fail"}">${sign}${impact.deltaPct.toFixed(1)}%</span>)</div>${rows || `<div class="pareto-desc">No single-subsystem attribution delta &gt; 0.05%.</div>`}`;
    box.querySelectorAll<HTMLElement>("[data-cid]").forEach((row) => {
      row.onclick = () => {
        if (row.dataset.cid) state.selectCard(row.dataset.cid, true);
      };
    });
    body.appendChild(box);
  }

  if (prop.gateDeltas.length) {
    const tbl = el("table", "compare-table ledger-table audit-table");
    tbl.innerHTML = `<thead><tr><th>Gate Transition</th><th>Before</th><th>After</th></tr></thead><tbody>${prop.gateDeltas
      .map(
        (g) =>
          `<tr><td><b>${escapeHtml(state.doc.cards[g.cardId]?.name ?? g.cardId)}</b> · <code>${escapeHtml(g.gateRaw)}</code></td><td>${g.beforePass == null ? "NEW" : g.beforePass ? "PASS" : "FAIL"}</td><td class="${g.afterPass ? "gate-pass" : "gate-fail"}">${g.afterPass == null ? "DEL" : g.afterPass ? "PASS" : "FAIL"}</td></tr>`,
      )
      .join("")}</tbody>`;
    body.appendChild(tbl);
  }
}

export function renderAuditDeskBody(body: HTMLElement, deps: AuditDeskDeps): void {
  const { state, getAudit, getBoundCache, setBoundCache } = deps;
  body.className = "ws-body ws-scroll";
  body.innerHTML = "";
  const audit = getAudit();
  const propCount = state.proposalQueue.size;
  const unvCount = audit.coverage.ungroundedHardGates + audit.decisionReversals.filter((r) => r.grounding !== "verified").length;

  const tabs = el("div", "audit-desk-tabs");
  const tabDefs: ReadonlyArray<[AuditDeskTab, string]> = [
    ["ledger", "Ledger"],
    ["audit", unvCount > 0 ? `Constraint Audit (${unvCount})` : "Constraint Audit"],
    ["stress", "Fault & WCCA"],
    ["proposal", propCount > 0 ? `AI Proposal (${propCount})` : "AI Proposal"],
  ];
  for (const [tid, lbl] of tabDefs) {
    const b = el("button", `audit-desk-tab${activeDeskTab === tid ? " active" : ""}`, lbl);
    b.onclick = () => {
      activeDeskTab = tid;
      citingKey = null;
      renderAuditDeskBody(body, deps);
    };
    tabs.appendChild(b);
  }
  body.appendChild(tabs);

  const rebuild = () => renderAuditDeskBody(body, deps);
  if (activeDeskTab === "ledger") renderLedgerSection(body, state, rebuild);
  else if (activeDeskTab === "audit") renderConstraintAuditSection(body, state, audit, rebuild);
  else if (activeDeskTab === "stress") renderStressSection(body, state, getBoundCache(), setBoundCache, rebuild);
  else renderProposalAttributionSection(body, state);
}
