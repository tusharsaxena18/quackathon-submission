// interviewLoop.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { startSession, submitAnswer, stopSession } from "../../agents/hot-seat/interviewLoop";
import { FakeAnswerJudge } from "../../agents/hot-seat/answerJudge";
import { TemplateQuestionWriter } from "../../agents/hot-seat/questionWriter";
import { loadDryRun } from "../../agents/hot-seat/runLoader";

const deps = {
  writer: new TemplateQuestionWriter(),
  judge: new FakeAnswerJudge(),
  liveCheckEnabled: false,
};

test("startSession creates an active session with a first question", async () => {
  const s = await startSession(loadDryRun(), "realistic", deps);
  assert.equal(s.status, "active");
  assert.equal(s.questions.length, 1);
  assert.equal(s.currentQuestionId, s.questions[0]!.id);
});

test("dodged answer triggers a follow-up", async () => {
  const run = loadDryRun();
  const d = {
    writer: new TemplateQuestionWriter(),
    judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 1, consistent: 0 } }),
    liveCheckEnabled: false,
  };
  const s = await startSession(run, "realistic", d);
  const res = await submitAnswer(s.id, "We're growing fast", d);
  const follow = res.session.questions[1]!;
  assert.equal(follow.followUpOf, s.questions[0]!.id);
});

test("honest answer advances without follow-up", async () => {
  const run = loadDryRun();
  const s = await startSession(run, "realistic", deps);
  const res = await submitAnswer(s.id, "Collected $12k", {
    ...deps,
    judge: new FakeAnswerJudge({ labels: { direct: 2, specific: 2, consistent: 2 } }),
  });
  const next = res.session.questions[1]!;
  assert.equal(next.followUpOf, null);
});

test("a topic gets at most three follow-ups, each worded differently", async () => {
  const run = loadDryRun();
  const d = { ...deps, judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 0, consistent: 0 } }) };
  const s = await startSession(run, "realistic", d);
  let { session } = await submitAnswer(s.id, "vague", d);
  for (let i = 0; i < 3; i++) ({ session } = await submitAnswer(s.id, "still vague", d));
  const rootId = s.questions[0]!.id;
  assert.deepEqual(session.questions.map((q) => q.followUpOf), [null, rootId, rootId, rootId, null]);
  assert.equal(new Set(session.questions.map((q) => q.text)).size, 5);
});

test("follow-ups stop once an answer is good enough", async () => {
  const weak = { ...deps, judge: new FakeAnswerJudge({ labels: { direct: 2, specific: 0, consistent: 1 } }) };
  const s = await startSession(loadDryRun(), "realistic", weak);
  await submitAnswer(s.id, "Yes", weak);
  const { session } = await submitAnswer(s.id, "Collected $12k", deps);
  assert.deepEqual(session.questions.map((q) => q.followUpOf), [null, s.questions[0]!.id, null]);
});

test("a founder who says they don't know is not asked again", async () => {
  const d = { ...deps, judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 0, consistent: 1 }, admitsUnknown: true }) };
  const s = await startSession(loadDryRun(), "realistic", d);
  const { session } = await submitAnswer(s.id, "I don't know", d);
  assert.equal(session.questions[1]!.followUpOf, null);
});

test("all-weak answers end at 12 questions with all three topics asked", async () => {
  const d = { ...deps, judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 0, consistent: 0 } }) };
  const s = await startSession(loadDryRun(), "realistic", d);
  assert.equal(s.topics.length, 3);
  let res = await submitAnswer(s.id, "vague", d);
  for (let i = 0; i < 20 && !res.done; i++) res = await submitAnswer(s.id, "vague", d);
  assert.equal(res.done, true);
  assert.equal(res.session.questions.length, 12);
  assert.equal(res.session.questions.filter((q) => q.followUpOf === null).length, 3);
});

test("every question after the first has a reaction, and the last answer gets a closing remark", async () => {
  const s = await startSession(loadDryRun(), "realistic", deps);
  let res = await submitAnswer(s.id, "Collected $12k", deps);
  while (!res.done) res = await submitAnswer(s.id, "Collected $12k", deps);
  const [first, ...rest] = res.session.questions;
  assert.equal(first!.reaction, null);
  assert.ok(rest.every((q) => q.reaction));
  assert.ok(res.session.closingRemark);
});

test("stopSession returns a scorecard for answered questions", async () => {
  const run = loadDryRun();
  const s = await startSession(run, "realistic", deps);
  await submitAnswer(s.id, "Collected $12k", deps);
  const stopped = await stopSession(s.id);
  assert.equal(stopped.status, "finished");
  assert.ok(stopped.scorecard);
  assert.equal(stopped.scorecard!.answers.length, 1);
});

test("base questions cap at 3 even when follow-ups fire", async () => {
  const run = loadDryRun();
  const d = {
    writer: new TemplateQuestionWriter(),
    judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 0, consistent: 0 } }),
    liveCheckEnabled: false,
  };
  const s = await startSession(run, "realistic", d);
  let done = false;
  let session = s;
  for (let i = 0; i < 20 && !done; i++) {
    const res = await submitAnswer(s.id, "vague", d);
    done = res.done;
    session = res.session;
  }
  const baseCount = session.questions.filter((q) => q.followUpOf === null).length;
  assert.ok(baseCount <= 3, `base questions should be <= 3, got ${baseCount}`);
});

test("fixFirstHints are persisted on the session and survive answers", async () => {
  const run = loadDryRun();
  const s = await startSession(run, "realistic", deps);
  assert.ok((s.fixFirstHints ?? []).length > 0);
  await submitAnswer(s.id, "Collected $12k", deps);
  const stopped = await stopSession(s.id);
  assert.ok(stopped.scorecard!.top3Fixes[0]!.text.length > 0);
});

test("follow-up reuses the parent question's evidence", async () => {
  const run = loadDryRun();
  const d = {
    writer: new TemplateQuestionWriter(),
    judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 1, consistent: 0 } }),
    liveCheckEnabled: false,
  };
  const s = await startSession(run, "realistic", d);
  const parent = s.questions[0]!;
  const res = await submitAnswer(s.id, "vague", d);
  const follow = res.session.questions.find((q) => q.followUpOf === parent.id);
  assert.ok(follow, "expected a follow-up");
  assert.deepEqual(follow!.evidenceRef, parent.evidenceRef);
});

test("liveCheck is null when live checks are disabled", async () => {
  const run = loadDryRun();
  const s = await startSession(run, "realistic", deps);
  await submitAnswer(s.id, "We have 5000 stars on acme/clinic-app", deps);
  const stopped = await stopSession(s.id);
  assert.equal(stopped.scorecard!.answers[0]!.liveCheck, null);
});

test("the interview opens by saying that Dot is an AI, and how many questions there are", async () => {
  const s = await startSession(loadDryRun(), "realistic", deps);
  assert.match(s.introduction!, /I'm Dot, your AI investor/);
  assert.match(s.introduction!, /Just three questions/);
});

test("asking Dot about the question gets an explanation, not a score, at most twice", async () => {
  const d = { ...deps, judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 0, consistent: 1 }, asksBack: true }) };
  const s = await startSession(loadDryRun(), "realistic", d);
  for (const count of [1, 2]) {
    const { session, done } = await submitAnswer(s.id, "What do you mean?", d);
    assert.equal(done, false);
    assert.equal(session.answers.length, 0);
    assert.equal(session.questions.length, 1);
    assert.equal(session.currentQuestionId, s.currentQuestionId);
    assert.equal(session.questions[0]!.clarified, count);
    assert.ok(session.questions[0]!.reaction);
  }
  const { session } = await submitAnswer(s.id, "What do you mean?", d);
  assert.equal(session.answers.length, 1);
});
