import assert from "node:assert/strict";
import test from "node:test";
import { buildScorecard, sumLabels } from "../../agents/hot-seat/scoring";
import type { Answer, Question } from "../../agents/hot-seat/types";

const q: Question = {
  id: "q1",
  text: "Your deck says 40k. Your model says 12k. Which is right?",
  sourceType: "conflict",
  evidenceRef: { agent: "financial_forensics", evidence: "Monthly revenue differs", source: "deck p9; model p2", severity: "critical" },
  followUpOf: null,
};

const a: Answer = {
  questionId: "q1",
  text: "We're growing really fast, so it's around 40k.",
  transcriptSource: "typed",
  labels: { direct: 0, specific: 1, consistent: 0 },
  uncheckedClaims: ["Growing really fast"],
  founderSaidNotVerified: ["Growing really fast"],
};

test("sumLabels adds three checks", () => {
  assert.equal(sumLabels({ direct: 0, specific: 1, consistent: 0 }), 1);
  assert.equal(sumLabels(null), 0);
});

test("scorecard totals and includes evidence", () => {
  const sc = buildScorecard([q], [a]);
  assert.equal(sc.totalScore, 1);
  assert.equal(sc.answers.length, 1);
  assert.deepEqual(sc.answers[0]!.evidence, q.evidenceRef);
});

test("lowest scoring answer becomes first fix", () => {
  const q2: Question = { ...q, id: "q2", text: "Second", evidenceRef: { ...q.evidenceRef, severity: "warning" } };
  const a2: Answer = { ...a, questionId: "q2", labels: { direct: 2, specific: 2, consistent: 2 } };
  const sc = buildScorecard([q, q2], [a, a2]);
  assert.equal(sc.top3Fixes.length, 2);
  assert.equal(sc.top3Fixes[0]!.questionId, "q1");
});

test("fix_first hints are prepended and cap at 3", () => {
  const sc = buildScorecard([q], [a], ["Put collected revenue on the slide", "Second hint", "Third hint"]);
  assert.equal(sc.top3Fixes.length, 3);
  assert.equal(sc.top3Fixes[0]!.text, "Put collected revenue on the slide");
});

test("empty session yields zero fixes without crashing", () => {
  const sc = buildScorecard([], []);
  assert.equal(sc.totalScore, 0);
  assert.equal(sc.top3Fixes.length, 0);
});

test("only a topic's best answer counts, and each topic gives one fix", () => {
  const follow: Question = { ...q, id: "f2", text: "Be specific?", followUpOf: "q1" };
  const better: Answer = { ...a, questionId: "f2", labels: { direct: 2, specific: 2, consistent: 1 } };
  const sc = buildScorecard([q, follow], [a, better]);
  assert.deepEqual([sc.totalScore, sc.maxScore], [5, 6]);
  assert.deepEqual(sc.answers.map((c) => c.counted), [false, true]);
  assert.deepEqual(sc.top3Fixes.map((f) => f.questionId), ["q1"]);
});

test("an unscored answer adds nothing to the total or the maximum", () => {
  const sc = buildScorecard([q], [{ ...a, labels: null }]);
  assert.deepEqual([sc.totalScore, sc.maxScore, sc.answers[0]!.counted], [0, 0, false]);
});
