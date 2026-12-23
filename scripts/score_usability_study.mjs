#!/usr/bin/env node
/** Deterministic scorer for Blank-Canvas Usability Study sessions
 * (`docs/guides/usability-study-kit.md`).
 *
 * Aggregates structured JSON participant session logs into per-task pass rates,
 * unaided H0/H1 rates, median durations, blocker severities, optional matched
 * baseline-tool comparisons, and a transparent milestone exit-gate verdict:
 *   - "insufficient-data" (< 3 participants)
 *   - "fix-first"         (any P0 blocker, any H3 failure, or <80% H0/H1 completion)
 *   - "go"                (>= 3 participants meeting all milestone exit criteria)
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const VALID_HINTS = new Set(["H0", "H1", "H2", "H3"]);
const VALID_SEVERITIES = new Set(["P0", "P1", "P2"]);

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function validateSessionRecord(session, index = 0) {
  if (!session || typeof session !== "object" || Array.isArray(session)) {
    throw Error(`Session[${index}] must be a JSON object.`);
  }
  if (
    typeof session.participantId !== "string" ||
    !session.participantId.trim()
  ) {
    throw Error(`Session[${index}] requires a non-empty participantId.`);
  }
  if (!Array.isArray(session.tasks) || session.tasks.length === 0) {
    throw Error(
      `Session "${session.participantId}" requires a non-empty tasks array.`,
    );
  }
  for (const [ti, t] of session.tasks.entries()) {
    if (!t || typeof t !== "object" || typeof t.id !== "string" || !t.id.trim())
      throw Error(
        `Session "${session.participantId}" tasks[${ti}] requires a string id.`,
      );
    if (typeof t.completed !== "boolean")
      throw Error(
        `Session "${session.participantId}" task "${t.id}" requires boolean completed.`,
      );
    if (
      typeof t.durationSeconds !== "number" ||
      !Number.isFinite(t.durationSeconds) ||
      t.durationSeconds < 0
    )
      throw Error(
        `Session "${session.participantId}" task "${t.id}" requires non-negative finite durationSeconds.`,
      );
    if (!VALID_HINTS.has(t.hintTier))
      throw Error(
        `Session "${session.participantId}" task "${t.id}" hintTier must be H0, H1, H2, or H3.`,
      );
    if (
      t.baselineDurationSeconds !== undefined &&
      (typeof t.baselineDurationSeconds !== "number" ||
        !Number.isFinite(t.baselineDurationSeconds) ||
        t.baselineDurationSeconds <= 0)
    )
      throw Error(
        `Session "${session.participantId}" task "${t.id}" baselineDurationSeconds must be positive finite.`,
      );
  }
  const blockers = session.blockers ?? [];
  if (!Array.isArray(blockers)) {
    throw Error(
      `Session "${session.participantId}" blockers must be an array if provided.`,
    );
  }
  for (const [bi, b] of blockers.entries()) {
    if (!b || typeof b !== "object" || !VALID_SEVERITIES.has(b.severity)) {
      throw Error(
        `Session "${session.participantId}" blockers[${bi}] severity must be P0, P1, or P2.`,
      );
    }
    if (typeof b.summary !== "string" || !b.summary.trim()) {
      throw Error(
        `Session "${session.participantId}" blockers[${bi}] requires a non-empty summary.`,
      );
    }
  }
}

export function scoreUsabilityStudy(sessions) {
  if (!Array.isArray(sessions)) {
    throw Error("Expected an array of participant session objects.");
  }
  const seenParticipants = new Set();
  for (let i = 0; i < sessions.length; i++) {
    validateSessionRecord(sessions[i], i);
    const pid = sessions[i].participantId.trim();
    if (seenParticipants.has(pid)) {
      throw Error(`Duplicate participantId "${pid}".`);
    }
    seenParticipants.add(pid);
  }

  const hintCounts = { H0: 0, H1: 0, H2: 0, H3: 0 };
  const blockerCounts = { P0: 0, P1: 0, P2: 0 };
  const p0Blockers = [];
  const taskBuckets = new Map();
  let totalTaskRuns = 0;
  let totalCompleted = 0;
  let totalH0H1Completed = 0;
  let reopenPassed = 0;
  let reopenChecked = 0;
  let task2ProvenancePassed = 0;
  let task2ProvenanceChecked = 0;
  const baselineRatios = [];

  for (const session of sessions) {
    if (typeof session.reopenClean === "boolean") {
      reopenChecked++;
      if (session.reopenClean) reopenPassed++;
    }
    for (const t of session.tasks) {
      totalTaskRuns++;
      hintCounts[t.hintTier]++;
      if (t.completed) totalCompleted++;
      const h0h1Pass =
        t.completed && (t.hintTier === "H0" || t.hintTier === "H1");
      if (h0h1Pass) totalH0H1Completed++;
      if (typeof t.provenanceAccurate === "boolean" && t.completed) {
        task2ProvenanceChecked++;
        if (t.provenanceAccurate) task2ProvenancePassed++;
      }
      if (
        t.completed &&
        typeof t.baselineDurationSeconds === "number" &&
        t.durationSeconds > 0
      ) {
        baselineRatios.push(t.baselineDurationSeconds / t.durationSeconds);
      }
      const bucket = taskBuckets.get(t.id) ?? {
        id: t.id,
        runs: 0,
        completed: 0,
        h0h1Completed: 0,
        durations: [],
        hints: { H0: 0, H1: 0, H2: 0, H3: 0 },
      };
      bucket.runs++;
      if (t.completed) bucket.completed++;
      if (h0h1Pass) bucket.h0h1Completed++;
      bucket.durations.push(t.durationSeconds);
      bucket.hints[t.hintTier]++;
      taskBuckets.set(t.id, bucket);
    }
    for (const b of session.blockers ?? []) {
      blockerCounts[b.severity]++;
      if (b.severity === "P0") {
        p0Blockers.push({
          participantId: session.participantId,
          taskId: b.taskId ?? null,
          summary: b.summary,
        });
      }
    }
  }

  const perTask = [...taskBuckets.values()].map((b) => ({
    id: b.id,
    runs: b.runs,
    completionRate: b.runs ? b.completed / b.runs : 0,
    h0h1Rate: b.runs ? b.h0h1Completed / b.runs : 0,
    medianDurationSeconds: median(b.durations),
    hints: b.hints,
  }));

  const overallCompletionRate = totalTaskRuns
    ? totalCompleted / totalTaskRuns
    : 0;
  const overallH0H1Rate = totalTaskRuns
    ? totalH0H1Completed / totalTaskRuns
    : 0;
  const reopenPassRate = reopenChecked ? reopenPassed / reopenChecked : null;
  const provenancePassRate = task2ProvenanceChecked
    ? task2ProvenancePassed / task2ProvenanceChecked
    : null;

  const reasons = [];
  let verdict = "go";
  if (sessions.length < 3) {
    verdict = "insufficient-data";
    reasons.push(
      `Need at least 3 unfamiliar-engineer sessions for a directional cohort (got ${sessions.length}).`,
    );
  } else {
    if (blockerCounts.P0 > 0) {
      verdict = "fix-first";
      reasons.push(`${blockerCounts.P0} open P0 blocker(s) must be resolved.`);
    }
    if (hintCounts.H3 > 0) {
      verdict = "fix-first";
      reasons.push(
        `${hintCounts.H3} task run(s) required H3 facilitator intervention.`,
      );
    }
    if (overallH0H1Rate < 0.8) {
      verdict = "fix-first";
      reasons.push(
        `Overall H0/H1 completion rate ${(overallH0H1Rate * 100).toFixed(1)}% is below the 80% exit bar.`,
      );
    }
    if (reopenPassRate !== null && reopenPassRate < 1.0) {
      verdict = "fix-first";
      reasons.push(
        `Fresh-profile .manifold reopen rate ${(reopenPassRate * 100).toFixed(1)}% must be 100%.`,
      );
    }
    if (provenancePassRate !== null && provenancePassRate < 1.0) {
      verdict = "fix-first";
      reasons.push(
        `Task provenance explanation rate ${(provenancePassRate * 100).toFixed(1)}% must be 100%.`,
      );
    }
    if (reasons.length === 0) {
      reasons.push(
        `All milestone exit criteria met across ${sessions.length} unfamiliar-engineer sessions (directional evidence only).`,
      );
    }
  }

  return {
    participantCount: sessions.length,
    totalTaskRuns,
    overallCompletionRate,
    overallH0H1Rate,
    hintCounts,
    blockerCounts,
    p0Blockers,
    reopenPassRate,
    provenancePassRate,
    medianBaselineSpeedup: median(baselineRatios),
    perTask,
    verdict,
    reasons,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const files = process.argv.slice(2);
  if (!files.length) {
    process.stderr.write(
      "Usage: node scripts/score_usability_study.mjs session1.json [session2.json ...]\n",
    );
    process.exit(2);
  }
  const sessions = [];
  for (const file of files) {
    const parsed = JSON.parse(readFileSync(resolve(file), "utf8"));
    if (Array.isArray(parsed)) sessions.push(...parsed);
    else sessions.push(parsed);
  }
  const summary = scoreUsabilityStudy(sessions);
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  if (summary.verdict !== "go") process.exitCode = 3;
}
