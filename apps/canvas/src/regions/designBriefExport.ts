import {
  evaluateArchitectureMatrix,
  evaluateCrossoverSweep,
  type ArchitectureMatrixEvaluation,
  type CrossoverEvaluation,
} from "./architectureTrade.ts";
import type { Page } from "./document.ts";
import {
  evaluateMissionProfile,
  type MissionProfileEvaluation,
} from "./missionProfile.ts";
import {
  evaluateBlueprint,
  type BlueprintEvaluation,
} from "./parametricBlueprint.ts";
import {
  evaluateCatalogSynthesizer,
  type CatalogSynthesizerEvaluation,
} from "./catalogSynthesizer.ts";
import { responseQuantity } from "./responsePlot.ts";
import { solveSizingClosure } from "./sizingClosure.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { project } from "./worksheetProjection.ts";
import { worksheetReadout } from "./worksheetReadout.ts";

const esc = (s: string) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const fmtNum = (n: number) =>
  !Number.isFinite(n)
    ? "—"
    : Math.abs(n) >= 100
      ? n.toFixed(1)
      : Math.abs(n) >= 10
        ? n.toFixed(2)
        : Number(n.toPrecision(3)).toString();

const fmtTime = (s: number) => {
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return m > 0 ? `${m}m ${String(rem).padStart(2, "0")}s` : `${rem}s`;
};

const PALETTE = [
  "#38bdf8",
  "#34d399",
  "#fbbf24",
  "#a78bfa",
  "#fb7185",
  "#2dd4bf",
  "#f97316",
  "#818cf8",
];

function renderMatrixSection(
  title: string,
  ev: ArchitectureMatrixEvaluation,
): string {
  const passing = ev.rows.filter((r) => r.pass === true).length;
  const rowsHtml = ev.rows
    .map((r, i) => {
      const items = r.budget?.items ?? [];
      const bars = items
        .slice(0, 5)
        .map(
          (b, bi) =>
            `<span class="seg" style="width:${Math.max(2, b.share).toFixed(1)}%;background:${PALETTE[bi % PALETTE.length]}" title="${esc(b.name)}: ${fmtNum(b.displayValue)} ${esc(b.unit)} (${Math.round(b.share)}%)"></span>`,
        )
        .join("");
      const bLbl = items
        .slice(0, 3)
        .map((b) => `${esc(b.name)} ${Math.round(b.share)}%`)
        .join(" · ");
      const pill = r.diverged
        ? `<span class="badge fail">SNOWBALL</span>`
        : r.pass
          ? `<span class="badge pass">PASS</span>`
          : `<span class="badge fail">FAIL</span>`;
      const reg = r.regime
        ? `<span class="tag">${esc(r.regime)}</span>`
        : `<span class="muted">—</span>`;
      return `<tr>
        <td class="num">#${i + 1}</td>
        <td><strong>${esc(r.name)}</strong> <span class="kind">${esc(r.sourceKind)} · ${esc(r.worstCase)}</span></td>
        <td>${pill}</td>
        <td class="num"><strong>${r.scoreDisplay !== null ? `${fmtNum(r.scoreDisplay)}${r.unit ? " " + esc(r.unit) : ""}` : "—"}</strong></td>
        <td>${reg}</td>
        <td>
          ${bars ? `<div class="sparkbar">${bars}</div><div class="sub">${bLbl}</div>` : `<span class="muted">—</span>`}
        </td>
      </tr>`;
    })
    .join("");

  return `<section class="card">
    <div class="sec-head">
      <h2>${esc(title)}</h2>
      <div class="pills">
        <span class="badge neutral">${ev.rows.length} architectures</span>
        <span class="badge pass">${passing} pass all stress</span>
        ${ev.closedLoop ? `<span class="badge accent">⟲ Closed-Loop Sizing</span>` : ""}
      </div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Rank</th>
          <th>Architecture</th>
          <th>Status</th>
          <th>Worst ${esc(ev.metricName)}</th>
          <th>Regime</th>
          <th>Mass / Budget Breakdown</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </section>`;
}

function renderCrossoverSection(
  title: string,
  ev: CrossoverEvaluation,
): string {
  const W = 760;
  const H = 260;
  const padL = 56;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xs = ev.series.flatMap((s) => s.points.map((pt) => pt.xDisplay));
  const ys = ev.series.flatMap((s) =>
    s.points
      .filter((pt) => pt.yDisplay !== null && Number.isFinite(pt.yDisplay))
      .map((pt) => pt.yDisplay as number),
  );
  if (ev.goalTarget !== undefined && Number.isFinite(ev.goalTarget))
    ys.push(ev.goalTarget);
  const xMin = xs.length ? Math.min(...xs) : ev.lowDisplay;
  const xMax = xs.length ? Math.max(...xs) : ev.highDisplay;
  const yRawMin = ys.length ? Math.min(...ys) : 0;
  const yRawMax = ys.length ? Math.max(...ys) : 1;
  const yPad = (yRawMax - yRawMin || 1) * 0.1;
  const yMin = yRawMin - yPad;
  const yMax = yRawMax + yPad;

  const xOf = (v: number) =>
    padL + ((v - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;
  const yOf = (v: number) =>
    padT + (1 - (v - yMin) / Math.max(1e-9, yMax - yMin)) * plotH;

  const paths = ev.series
    .map((s, si) => {
      const col = PALETTE[si % PALETTE.length];
      let d = "";
      let open = false;
      for (const pt of s.points) {
        if (pt.yDisplay === null || pt.diverged) {
          open = false;
          continue;
        }
        d += `${open ? "L" : "M"}${xOf(pt.xDisplay).toFixed(1)},${yOf(pt.yDisplay).toFixed(1)} `;
        open = true;
      }
      return d
        ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" />`
        : "";
    })
    .join("");

  const goalLine =
    ev.goalTarget !== undefined && Number.isFinite(ev.goalTarget)
      ? `<line x1="${padL}" y1="${yOf(ev.goalTarget).toFixed(1)}" x2="${padL + plotW}" y2="${yOf(ev.goalTarget).toFixed(1)}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 4" />
         <text x="${padL + plotW - 4}" y="${(yOf(ev.goalTarget) - 5).toFixed(1)}" text-anchor="end" fill="#f59e0b" font-size="11">Target ${fmtNum(ev.goalTarget)}${ev.metricUnit ? " " + esc(ev.metricUnit) : ""}</text>`
      : "";

  const pins = ev.crossovers
    .map((c) => {
      const cx = xOf(c.xDisplay);
      const cy = yOf(c.yDisplay);
      return `<g>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" fill="#fbbf24" stroke="#0f172a" stroke-width="1.5" />
        <text x="${(cx + 8).toFixed(1)}" y="${(cy - 6).toFixed(1)}" fill="#fde68a" font-size="11" font-weight="600">✕ ${fmtNum(c.xDisplay)}${ev.sweepUnit ? " " + esc(ev.sweepUnit) : ""}</text>
      </g>`;
    })
    .join("");

  const legend = ev.series
    .map(
      (s, si) =>
        `<span class="leg-item"><i style="background:${PALETTE[si % PALETTE.length]}"></i>${esc(s.label)}</span>`,
    )
    .join("");

  const callouts = ev.crossovers.length
    ? `<div class="callouts">${ev.crossovers
        .map(
          (c) =>
            `<div class="callout"><strong>Crossover @ ${esc(ev.sweepName)} = ${fmtNum(c.xDisplay)} ${esc(ev.sweepUnit)}</strong>: ${esc(c.summary || `${c.risingLabel} crosses ${c.fallingLabel}`)} (${esc(ev.metricName)} = ${fmtNum(c.yDisplay)} ${esc(ev.metricUnit)})</div>`,
        )
        .join("")}</div>`
    : "";

  return `<section class="card">
    <div class="sec-head">
      <h2>${esc(title)}</h2>
      <div class="legend">${legend}</div>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="rgba(15,23,42,0.55)" rx="4" />
      ${goalLine}
      ${paths}
      ${pins}
      <text x="${padL}" y="${H - 10}" fill="#94a3b8" font-size="11">${fmtNum(xMin)}</text>
      <text x="${padL + plotW / 2}" y="${H - 10}" text-anchor="middle" fill="#cbd5e1" font-size="11">${esc(ev.sweepName)}</text>
      <text x="${padL + plotW}" y="${H - 10}" text-anchor="end" fill="#94a3b8" font-size="11">${fmtNum(xMax)}</text>
      <text x="${padL - 8}" y="${padT + 10}" text-anchor="end" fill="#94a3b8" font-size="11">${fmtNum(yMax)}</text>
      <text x="${padL - 8}" y="${padT + plotH}" text-anchor="end" fill="#94a3b8" font-size="11">${fmtNum(yMin)}</text>
    </svg>
    ${callouts}
  </section>`;
}

function renderMissionSection(
  title: string,
  ev: MissionProfileEvaluation,
): string {
  const W = 760;
  const H = 190;
  const padL = 44;
  const padR = 18;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const totalT = Math.max(1, ev.totalTimeS);
  const xOf = (t: number) => padL + (t / totalT) * plotW;

  const samples = ev.samples;
  const vMax = Math.max(440, ...samples.map((s) => s.voltageV));
  const vMin = Math.min(
    ev.limits.minVoltageV * 0.85,
    ...samples.map((s) => s.voltageV),
  );
  const tMin = Math.min(20, ...samples.map((s) => s.motorTempC));
  const tMax = Math.max(
    ev.limits.maxTempC * 1.12,
    ...samples.map((s) => s.motorTempC),
  );
  const mMax = Math.max(ev.initialMassKg * 1.05, 1);
  const mMin = Math.max(0, Math.min(ev.finalMassKg * 0.85, mMax * 0.4));

  const yNorm = (v: number, lo: number, hi: number) => {
    const f = hi > lo ? (v - lo) / (hi - lo) : 0.5;
    return padT + (1 - Math.max(0, Math.min(1, f))) * plotH;
  };
  const pathOf = (fn: (s: (typeof samples)[number]) => number) =>
    samples
      .map(
        (s, i) =>
          `${i === 0 ? "M" : "L"}${xOf(s.tS).toFixed(1)},${fn(s).toFixed(1)}`,
      )
      .join(" ");

  const segCards = ev.segments
    .map(
      (seg) => `<div class="seg-card ${seg.pass ? "ok" : "bad"}">
        <div class="seg-top"><span>${esc(seg.kind.toUpperCase())}</span><span>${seg.distanceM > 0 ? `${(seg.distanceM / 1852).toFixed(1)} nmi` : fmtTime(seg.durationS)}</span></div>
        <div class="seg-name">${esc(seg.name)}</div>
        <div class="seg-val">${seg.peakPowerKw.toFixed(1)} kW · ${seg.startMassKg.toFixed(0)}→${seg.endMassKg.toFixed(0)} kg</div>
        <div class="seg-foot">${seg.endSocPct.toFixed(0)}% · ${seg.minVoltageV.toFixed(0)}V · ${seg.peakMotorTempC.toFixed(0)}°C</div>
      </div>`,
    )
    .join(`<div class="seg-arrow">→</div>`);

  const alerts = ev.violations.length
    ? `<div class="alerts">${ev.violations.map((v) => `<div><strong>${esc(v.kind.toUpperCase())}:</strong> ${esc(v.message)}</div>`).join("")}</div>`
    : "";

  return `<section class="card">
    <div class="sec-head">
      <h2>${esc(title)} (${esc(ev.energyStore.toUpperCase())})</h2>
      <div class="pills">
        <span class="badge ${ev.pass ? "pass" : "fail"}">${ev.pass ? "✓ MISSION PASS" : `✗ ${ev.violations.length} LIMIT HIT`}</span>
        <span class="badge neutral">${fmtTime(ev.totalTimeS)} · ${(ev.totalEnergyWh / 1000).toFixed(2)} kWh</span>
        <span class="badge neutral">Min ${ev.minVoltageV.toFixed(0)}V · ${ev.minSocPct.toFixed(0)}% SoC · Peak ${ev.peakMotorTempC.toFixed(0)}°C</span>
      </div>
    </div>
    <div class="seg-strip">${segCards}</div>
    <svg viewBox="0 0 ${W} ${H}" class="chart-svg">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="rgba(15,23,42,0.55)" rx="4" />
      <line x1="${padL}" y1="${yNorm(ev.limits.maxTempC, tMin, tMax).toFixed(1)}" x2="${padL + plotW}" y2="${yNorm(ev.limits.maxTempC, tMin, tMax).toFixed(1)}" stroke="#f59e0b" stroke-dasharray="4 3" opacity="0.7" />
      ${ev.energyStore !== "fuel" ? `<line x1="${padL}" y1="${yNorm(ev.limits.minVoltageV, vMin, vMax).toFixed(1)}" x2="${padL + plotW}" y2="${yNorm(ev.limits.minVoltageV, vMin, vMax).toFixed(1)}" stroke="#38bdf8" stroke-dasharray="4 3" opacity="0.65" />` : ""}
      <path d="${pathOf((s) => yNorm(s.massKg, mMin, mMax))}" fill="none" stroke="#a78bfa" stroke-width="1.8" />
      <path d="${pathOf((s) => yNorm(s.socPct, 0, 100))}" fill="none" stroke="#10b981" stroke-width="2.2" />
      ${ev.energyStore !== "fuel" ? `<path d="${pathOf((s) => yNorm(s.voltageV, vMin, vMax))}" fill="none" stroke="#38bdf8" stroke-width="2" />` : ""}
      <path d="${pathOf((s) => yNorm(s.motorTempC, tMin, tMax))}" fill="none" stroke="#f59e0b" stroke-width="2.2" />
    </svg>
    <div class="legend" style="margin-top:6px">
      <span class="leg-item"><i style="background:#10b981"></i>SoC / Fuel %</span>
      ${ev.energyStore !== "fuel" ? `<span class="leg-item"><i style="background:#38bdf8"></i>Bus Voltage (V)</span>` : ""}
      <span class="leg-item"><i style="background:#f59e0b"></i>Motor Winding (°C)</span>
      <span class="leg-item"><i style="background:#a78bfa"></i>Live Mass (kg)</span>
    </div>
    ${alerts}
  </section>`;
}

function renderBlueprintSection(
  title: string,
  ev: BlueprintEvaluation,
): string {
  const checksHtml = ev.checks
    .map(
      (c) =>
        `<tr><td><strong>${esc(c.label)}</strong></td><td>${esc(c.message)}</td><td><span class="badge ${c.pass ? "pass" : "fail"}">${c.pass ? "PASS" : "CLASH"}</span></td></tr>`,
    )
    .join("");
  const summary = ev.aircraft
    ? `Span ${ev.aircraft.wingspanM.toFixed(2)} m · Rotor Ø ${ev.aircraft.rotorDiameterM.toFixed(2)} m (${ev.aircraft.rotorCount}×) · Overall ${ev.aircraft.totalWidthM.toFixed(2)} × ${ev.aircraft.totalLengthM.toFixed(2)} m · MTOW ${ev.aircraft.grossMassKg.toFixed(1)} kg`
    : ev.beam
      ? `Section ${(ev.beam.widthM * 1000).toFixed(1)} × ${(ev.beam.heightM * 1000).toFixed(1)} mm · Area ${ev.beam.areaMm2.toFixed(0)} mm²`
      : ev.parametric
        ? `Parametric ${ev.parametric.totalWidth.toFixed(1)} × ${ev.parametric.totalHeight.toFixed(1)} ${ev.parametric.unitLabel} · ${ev.parametric.shapes.length} parts`
        : "";
  return `<section class="card">
    <div class="sec-head">
      <h2>${esc(title)}</h2>
      <div class="pills">
        <span class="badge ${ev.pass ? "pass" : "fail"}">${ev.pass ? "✓ GEOMETRY OK" : "✗ GEOMETRIC CLASH"}</span>
        <span class="badge neutral">${esc(summary)}</span>
      </div>
    </div>
    <table><thead><tr><th>Check</th><th>Measurement</th><th>Status</th></tr></thead><tbody>${checksHtml}</tbody></table>
  </section>`;
}

function renderSynthesizerSection(
  title: string,
  ev: CatalogSynthesizerEvaluation,
): string {
  const rowsHtml = ev.rows
    .slice(0, 12)
    .map(
      (r) => `<tr>
      <td class="num">${r.pareto ? "★" : ""}#${r.rank}</td>
      <td><strong>${esc(r.label)}</strong></td>
      <td><span class="badge ${r.pass ? "pass" : "fail"}">${r.pass ? (r.pareto ? "PARETO" : "PASS") : "FAIL"}</span></td>
      <td class="num"><strong>${fmtNum(r.objectiveDisplay)}${ev.objectiveUnit ? " " + esc(ev.objectiveUnit) : ""}</strong></td>
      <td class="num">${fmtNum(r.secondaryDisplay)}${ev.secondaryUnit ? " " + esc(ev.secondaryUnit) : ""}</td>
      <td>${r.continuousSummary.map((c) => `${esc(c.name)}=${fmtNum(c.displayValue)}${esc(c.unit)}`).join(", ") || "—"}</td>
    </tr>`,
    )
    .join("");
  return `<section class="card">
    <div class="sec-head">
      <h2>${esc(title)}</h2>
      <div class="pills">
        <span class="badge ${ev.feasibleCount > 0 ? "pass" : "fail"}">${ev.feasibleCount}/${ev.totalCombos} Buildable BOMs</span>
        <span class="badge accent">${ev.paretoCount} Pareto</span>
      </div>
    </div>
    <table>
      <thead><tr><th>Rank</th><th>OTS BOM</th><th>Status</th><th class="num">${esc(ev.objectiveName)}</th><th class="num">${esc(ev.secondaryName)}</th><th>Optimized Continuous Size</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </section>`;
}

/** Generate a standalone, offline-ready dark-mode HTML Engineering Design Brief from a Manifold page. */
export function buildDesignBriefHtml(
  page: Page,
  workspaceName = "Manifold Design Brief",
): string {
  const closureResults = (page.closures ?? []).map((loop) => {
    try {
      const res = solveSizingClosure(page, {
        inputId: loop.inputId,
        targetId: loop.targetId,
        maxIterations: loop.maxIterations,
        tolerance: loop.tolerance,
      });
      return {
        name: loop.name || `${res.inputName} = ${res.targetName}`,
        converged: res.converged,
        formatted: res.formatted,
        iterations: res.iterations.length,
      };
    } catch {
      return {
        name: loop.name || loop.id,
        converged: false,
        formatted: "—",
        iterations: 0,
      };
    }
  });
  const activePage = page;
  const proj = project(activePage);

  // Collect live cards (Matrix, Crossover, Mission)
  const matrixSections: string[] = [];
  const crossoverSections: string[] = [];
  const missionSections: string[] = [];
  const blueprintSections: string[] = [];
  const synthSections: string[] = [];
  let hasMatrix = false;

  for (const r of activePage.regions) {
    if (!r.liveView) continue;
    for (const panel of r.liveView.panels) {
      if (panel.kind === "matrix") {
        try {
          hasMatrix = true;
          matrixSections.push(
            renderMatrixSection(
              panel.title ||
                r.liveView.title ||
                "Executive Architecture Matrix",
              evaluateArchitectureMatrix(activePage, panel.matrix),
            ),
          );
        } catch {
          // Skip unavailable panel
        }
      } else if (panel.kind === "crossover") {
        try {
          crossoverSections.push(
            renderCrossoverSection(
              panel.title || r.liveView.title || "Architecture Crossover Sweep",
              evaluateCrossoverSweep(activePage, panel.crossover),
            ),
          );
        } catch {
          // Skip unavailable panel
        }
      } else if (panel.kind === "mission") {
        try {
          missionSections.push(
            renderMissionSection(
              panel.title || r.liveView.title || "Chained Mission Timeline",
              evaluateMissionProfile(activePage, panel.mission),
            ),
          );
        } catch {
          // Skip unavailable panel
        }
      } else if (panel.kind === "blueprint") {
        try {
          blueprintSections.push(
            renderBlueprintSection(
              panel.title || r.liveView.title || "Parametric 2D Blueprint",
              evaluateBlueprint(activePage, panel.blueprint),
            ),
          );
        } catch {
          // Skip unavailable panel
        }
      } else if (panel.kind === "synthesizer") {
        try {
          synthSections.push(
            renderSynthesizerSection(
              panel.title || r.liveView.title || "Discrete BOM Synthesizer",
              evaluateCatalogSynthesizer(activePage, panel.synthesizer),
            ),
          );
        } catch {
          // Skip unavailable panel
        }
      }
    }
  }

  // Auto-generate an executive decision matrix if the workspace has a saved problem but no placed matrix card yet
  if (!hasMatrix && activePage.problems?.length) {
    try {
      matrixSections.push(
        renderMatrixSection(
          `Executive Architecture Matrix — ${activePage.problems[0].name}`,
          evaluateArchitectureMatrix(activePage, {
            problemId: activePage.problems[0].id,
            includeStudies: true,
            includeVariants: true,
            includeCatalog: true,
          }),
        ),
      );
    } catch {
      // Ignore if problem cannot be evaluated
    }
  }

  // Subsystem Variants section
  const modelsHtml = (activePage.models ?? []).length
    ? `<section class="card">
        <div class="sec-head"><h2>Subsystem Architecture Blocks</h2><span class="badge neutral">${activePage.models!.length} subsystems</span></div>
        <div class="sub-grid">
          ${activePage
            .models!.map((m) => {
              const activeVar = m.variants?.find(
                (v) => v.id === m.activeVariant,
              );
              const outs = m.outputs
                .map((id) => {
                  const rd = worksheetReadout(proj, id);
                  const q = responseQuantity(proj, id);
                  const val = q
                    ? displayWorksheetValue(
                        q,
                        undefined,
                        activePage.numberFormat,
                      )
                    : (rd?.text ?? "—");
                  return `<span>${esc(rd?.label || id)}: <strong>${esc(val)}</strong></span>`;
                })
                .join(" · ");
              const vars = (m.variants ?? [])
                .map(
                  (v) =>
                    `<span class="tag ${v.id === m.activeVariant ? "active" : ""}">${esc(v.name)}</span>`,
                )
                .join("");
              return `<div class="sub-card">
                <div class="sub-title">${esc(m.name)} ${activeVar ? `<span class="badge accent">${esc(activeVar.name)}</span>` : ""}</div>
                <div class="sub-outs">${outs || "No outputs"}</div>
                ${vars ? `<div class="sub-vars">${vars}</div>` : ""}
              </div>`;
            })
            .join("")}
        </div>
      </section>`
    : "";

  // Key Equations & Constraints table
  const constraintRows: string[] = [];
  const metricRows: string[] = [];
  for (const r of activePage.regions) {
    if (r.liveView || r.data) continue;
    const kind = proj.kinds[r.id];
    const rd = worksheetReadout(proj, r.id);
    if (!rd) continue;
    const q = responseQuantity(proj, r.id);
    const val = q
      ? displayWorksheetValue(
          q,
          r.displayUnit,
          r.numberFormat ?? activePage.numberFormat,
        )
      : rd.text;
    if (kind === "constraint") {
      constraintRows.push(
        `<tr><td><strong>${esc(r.label || rd.label || r.id)}</strong></td><td><code>${esc(r.text)}</code></td><td class="num">${esc(val)}</td><td><span class="badge ${rd.pass ? "pass" : "fail"}">${rd.pass ? "PASS" : "FAIL"}</span></td></tr>`,
      );
    } else if (kind === "equation" || kind === "quantity") {
      metricRows.push(
        `<tr><td><strong>${esc(r.label || rd.label || r.id)}</strong></td><td><code>${esc(r.text)}</code></td><td class="num"><strong>${esc(val)}</strong></td></tr>`,
      );
    }
  }

  const closuresHtml = closureResults.length
    ? `<div class="pills">${closureResults
        .map(
          (c) =>
            `<span class="badge ${c.converged ? "accent" : "fail"}">⟲ ${esc(c.name)}: ${c.converged ? `${esc(c.formatted)} (${c.iterations} iters)` : "DIVERGED"}</span>`,
        )
        .join("")}</div>`
    : "";

  const generatedAt =
    new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(workspaceName)} — Manifold Engineering Design Brief</title>
<style>
  :root { color-scheme: dark; --bg:#090d16; --surface:#111827; --border:#1f2937; --text:#e2e8f0; --muted:#94a3b8; --accent:#38bdf8; --pass:#34d399; --fail:#fb7185; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.45; }
  .wrap { max-width: 1100px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  header { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
  h1 { margin: 0; font-size: 24px; letter-spacing: -0.02em; }
  h2 { margin: 0; font-size: 15px; font-weight: 650; }
  .meta { font-size: 12px; color: var(--muted); }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
  .sec-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
  .pills, .legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .badge { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.02em; }
  .badge.pass { color: var(--pass); background: rgba(52,211,153,0.14); border: 1px solid rgba(52,211,153,0.4); }
  .badge.fail { color: var(--fail); background: rgba(251,113,133,0.15); border: 1px solid rgba(251,113,133,0.42); }
  .badge.accent { color: var(--accent); background: rgba(56,189,248,0.14); border: 1px solid rgba(56,189,248,0.4); }
  .badge.neutral { color: var(--muted); background: rgba(148,163,184,0.12); border: 1px solid rgba(148,163,184,0.28); }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; font-variant-numeric: tabular-nums; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); padding: 7px 8px; border-bottom: 1px solid var(--border); }
  td { padding: 8px; border-bottom: 1px solid rgba(31,41,55,0.65); vertical-align: middle; }
  td.num { text-align: right; white-space: nowrap; }
  .kind { font-size: 10px; color: var(--muted); text-transform: uppercase; margin-left: 4px; }
  .tag { display: inline-block; padding: 1px 6px; border-radius: 5px; font-size: 10.5px; font-weight: 650; background: rgba(148,163,184,0.14); color: var(--text); margin-right: 4px; }
  .tag.active { background: rgba(56,189,248,0.2); color: var(--accent); border: 1px solid rgba(56,189,248,0.45); }
  .sparkbar { display: flex; height: 6px; border-radius: 999px; overflow: hidden; gap: 1px; background: rgba(148,163,184,0.15); min-width: 140px; }
  .sparkbar .seg { height: 100%; }
  .sub { font-size: 10.5px; color: var(--muted); margin-top: 3px; }
  .muted { color: var(--muted); }
  .chart-svg { width: 100%; height: auto; display: block; }
  .leg-item { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--muted); }
  .leg-item i { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
  .callouts { display: flex; flex-direction: column; gap: 5px; margin-top: 10px; }
  .callout { padding: 7px 10px; border-radius: 7px; font-size: 12px; background: rgba(251,191,36,0.1); border: 1px solid rgba(251,191,36,0.35); color: #fde68a; }
  .seg-strip { display: flex; align-items: center; gap: 6px; overflow-x: auto; margin-bottom: 10px; }
  .seg-card { flex: 1; min-width: 130px; padding: 8px 10px; border-radius: 8px; background: rgba(15,23,42,0.75); border: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  .seg-card.bad { border-color: rgba(251,113,133,0.7); background: rgba(251,113,133,0.1); }
  .seg-top { display: flex; justify-content: space-between; font-size: 10px; color: var(--accent); font-weight: 700; }
  .seg-name { font-size: 12px; font-weight: 650; margin: 2px 0; }
  .seg-val { font-size: 11px; color: var(--muted); }
  .seg-foot { font-size: 11px; font-weight: 600; margin-top: 4px; padding-top: 4px; border-top: 1px dashed var(--border); }
  .seg-arrow { color: var(--muted); font-size: 14px; }
  .alerts { margin-top: 8px; padding: 8px 10px; border-radius: 7px; background: rgba(251,113,133,0.12); border: 1px solid rgba(251,113,133,0.45); color: var(--fail); font-size: 12px; }
  .sub-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
  .sub-card { padding: 10px 12px; border-radius: 8px; background: rgba(15,23,42,0.65); border: 1px solid var(--border); display: flex; flex-direction: column; gap: 6px; }
  .sub-title { font-size: 13px; font-weight: 650; display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .sub-outs { font-size: 11.5px; color: var(--muted); }
  .sub-outs strong { color: var(--text); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #cbd5e1; }
  @media print { body { background: #fff; color: #111; } .card { border-color: #ddd; background: #fff; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>${esc(workspaceName)}</h1>
      <div class="meta">Manifold Engineering Design Brief · Generated ${esc(generatedAt)} · ${activePage.regions.length} canvas objects · ${activePage.models?.length ?? 0} subsystems · ${activePage.problems?.length ?? 0} studies</div>
    </div>
    ${closuresHtml}
  </header>
  ${matrixSections.join("\n")}
  ${synthSections.join("\n")}
  ${crossoverSections.join("\n")}
  ${missionSections.join("\n")}
  ${blueprintSections.join("\n")}
  ${modelsHtml}
  ${
    constraintRows.length
      ? `<section class="card"><div class="sec-head"><h2>Design Constraints & Requirements</h2></div><table><thead><tr><th>Requirement</th><th>Expression</th><th class="num">Value</th><th>Status</th></tr></thead><tbody>${constraintRows.join("")}</tbody></table></section>`
      : ""
  }
  ${
    metricRows.length
      ? `<section class="card"><div class="sec-head"><h2>Active Worksheet Model Parameters & Equations</h2></div><table><thead><tr><th>Parameter</th><th>Definition</th><th class="num">Evaluated Value</th></tr></thead><tbody>${metricRows.slice(0, 48).join("")}</tbody></table></section>`
      : ""
  }
</div>
</body>
</html>`;
}
