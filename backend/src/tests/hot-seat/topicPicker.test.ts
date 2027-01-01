import assert from "node:assert/strict";
import test from "node:test";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { pickTopics } from "../../agents/hot-seat/topicPicker";

test("picks at most 5 topics from the dry run", () => {
  const topics = pickTopics(loadDryRun());
  assert.ok(topics.length >= 1 && topics.length <= 5, `got ${topics.length}`);
});

test("first topic is the revenue conflict", () => {
  const topics = pickTopics(loadDryRun());
  const first = topics[0];
  assert.ok(first, "expected at least one topic");
  assert.equal(first.sourceType, "conflict");
  assert.match(first.text, /40,000/);
  assert.match(first.text, /12,000/);
});

test("skipped cards never contribute topics", () => {
  const topics = pickTopics(loadDryRun());
  for (const t of topics) {
    assert.notEqual(t.evidenceRef.agent, "ai_visibility_advisor");
  }
});

test("every topic carries a non-empty evidenceRef", () => {
  const topics = pickTopics(loadDryRun());
  for (const t of topics) {
    assert.ok(t.evidenceRef.agent.length > 0);
    assert.ok(t.evidenceRef.evidence.length > 0);
  }
});

test("order respects conflict -> critical -> warning -> unverified -> open_question", () => {
  const topics = pickTopics(loadDryRun());
  const rank = { conflict: 0, critical: 1, warning: 2, unverified: 3, open_question: 4 } as const;
  for (let i = 1; i < topics.length; i++) {
    const curr = topics[i];
    const prev = topics[i - 1];
    assert.ok(curr && prev, "topic at index missing");
    assert.ok(rank[curr.sourceType] >= rank[prev.sourceType]);
  }
});

test("dedupes the revenue conflict against the monthly-revenue critical finding", () => {
  const topics = pickTopics(loadDryRun());
  const revenue = topics.filter((t) =>
    /revenue|40,000|12,000/i.test(t.text + " " + t.evidenceRef.evidence)
  );
  assert.equal(revenue.length, 1, "revenue issue should appear once, not twice");
});

test("still returns at least 3 topics after dedupe", () => {
  const topics = pickTopics(loadDryRun());
  assert.ok(topics.length >= 3 && topics.length <= 5, `got ${topics.length}`);
});

test("kept topics do not share a topic keyword or a numeric token", () => {
  const topics = pickTopics(loadDryRun());
  const keywords = [
    "revenue", "market", "traffic", "founding", "founder", "customer", "churn",
    "cac", "ltv", "valuation", "competitor", "runway", "burn", "margin", "growth",
  ];
  for (let i = 0; i < topics.length; i++) {
    for (let j = i + 1; j < topics.length; j++) {
      const ta = (topics[i]!.text + " " + topics[i]!.evidenceRef.evidence).toLowerCase();
      const tb = (topics[j]!.text + " " + topics[j]!.evidenceRef.evidence).toLowerCase();
      const na = new Set(ta.match(/\d[\d,]*/g) ?? []);
      const nb = new Set(tb.match(/\d[\d,]*/g) ?? []);
      for (const n of na) assert.ok(!nb.has(n), `topics ${i},${j} share number ${n}`);
      for (const k of keywords) {
        assert.ok(!(ta.includes(k) && tb.includes(k)), `topics ${i},${j} share keyword ${k}`);
      }
    }
  }
});

test("card with headline but no evidence yields a topic", () => {
  const run = loadDryRun();
  run.disagreements = [];
  run.fix_first = [];
  run.cards = [
    {
      agent: "headline_only",
      run_status: "success",
      stamp: "needs_proof",
      headline: "Customers say onboarding takes a week.",
      evidence: [],
      not_checked: [],
      hotseat_questions: [],
      is_private: false,
    },
  ];
  const topics = pickTopics(run);
  assert.equal(topics.length, 1);
  assert.match(topics[0]!.text, /onboarding takes a week/);
  assert.equal(topics[0]!.evidenceRef.agent, "headline_only");
});

test("cap of 5 holds when more topics are eligible", () => {
  const run = loadDryRun();
  run.cards.push({
    agent: "extra",
    run_status: "success",
    evidence: [
      { severity: "warning", text: "extra warning 1", sources: ["x"] },
      { severity: "warning", text: "extra warning 2", sources: ["y"] },
    ],
    not_checked: [],
    hotseat_questions: [],
    is_private: false,
  });
  assert.equal(pickTopics(run).length, 5);
});