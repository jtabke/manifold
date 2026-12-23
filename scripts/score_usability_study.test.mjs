import assert from "node:assert/strict";
import test from "node:test";
import { scoreUsabilityStudy } from "./score_usability_study.mjs";

const makeSession = (id, overrides = {}) => ({
  participantId: id,
  reopenClean: true,
  tasks: [
    {
      id: "task1",
      completed: true,
      durationSeconds: 420,
      hintTier: "H0",
      baselineDurationSeconds: 500,
    },
    {
      id: "task2",
      completed: true,
      durationSeconds: 480,
      hintTier: "H1",
      provenanceAccurate: true,
      baselineDurationSeconds: 600,
    },
    {
      id: "task3",
      completed: true,
      durationSeconds: 450,
      hintTier: "H0",
      baselineDurationSeconds: 540,
    },
  ],
  blockers: [],
  ...overrides,
});

test("usability scorer returns insufficient-data when fewer than 3 participants", () => {
  const res = scoreUsabilityStudy([makeSession("P01"), makeSession("P02")]);
  assert.equal(res.verdict, "insufficient-data");
  assert.equal(res.participantCount, 2);
});

test("usability scorer returns go when >=3 participants meet all exit criteria", () => {
  const res = scoreUsabilityStudy([
    makeSession("P01"),
    makeSession("P02"),
    makeSession("P03"),
  ]);
  assert.equal(res.verdict, "go");
  assert.equal(res.overallCompletionRate, 1);
  assert.equal(res.overallH0H1Rate, 1);
  assert.equal(res.blockerCounts.P0, 0);
  assert(res.medianBaselineSpeedup > 1.1);
});

test("usability scorer returns fix-first on P0 blockers or H3 interventions", () => {
  const res = scoreUsabilityStudy([
    makeSession("P01"),
    makeSession("P02"),
    makeSession("P03", {
      blockers: [
        {
          severity: "P0",
          taskId: "task2",
          summary: "CSV unit mismatch went unnoticed",
        },
      ],
    }),
  ]);
  assert.equal(res.verdict, "fix-first");
  assert.equal(res.blockerCounts.P0, 1);
  assert.equal(res.p0Blockers.length, 1);
});

test("usability scorer rejects duplicate participant IDs and invalid hint tiers", () => {
  assert.throws(
    () => scoreUsabilityStudy([makeSession("P01"), makeSession("P01")]),
    /Duplicate participantId/,
  );
  assert.throws(
    () =>
      scoreUsabilityStudy([
        makeSession("P01", {
          tasks: [
            {
              id: "task1",
              completed: true,
              durationSeconds: 10,
              hintTier: "H9",
            },
          ],
        }),
      ]),
    /hintTier/,
  );
});
