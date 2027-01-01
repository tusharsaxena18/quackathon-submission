import assert from "node:assert/strict";
import test from "node:test";
import { startSession, submitAnswer } from "../../agents/hot-seat/interviewLoop";
import { FakeAnswerJudge } from "../../agents/hot-seat/answerJudge";
import type { QuestionWriter } from "../../agents/hot-seat/questionWriter";
import { loadDryRun } from "../../agents/hot-seat/runLoader";

process.env.HOT_SEAT_USE_LLM = "0";
process.env.HOT_SEAT_LIVE_CHECK = "0";
process.env.HOT_SEAT_USE_TTS = "0";

class ThrowingWriter implements QuestionWriter {
  async write(): Promise<string> {
    throw new Error("model down");
  }
  async reply(): Promise<never> {
    throw new Error("model down");
  }
}

test("session still starts and advances when the writer throws", async () => {
  const run = loadDryRun();
  const deps = {
    writer: new ThrowingWriter(),
    judge: new FakeAnswerJudge(),
    liveCheckEnabled: false,
  };
  const s = await startSession(run, "realistic", deps);
  assert.ok(s.questions[0]?.text, "expected a fallback question");
  assert.match(s.questions[0]!.text, /40,000/);

  const res = await submitAnswer(s.id, "Collected $12k.", deps);
  assert.ok(res.session.questions[1]?.text, "expected a fallback second question");
});

test("session still finishes with a scorecard when the writer throws", async () => {
  const run = loadDryRun();
  const deps = {
    writer: new ThrowingWriter(),
    judge: new FakeAnswerJudge(),
    liveCheckEnabled: false,
  };
  const s = await startSession(run, "realistic", deps);
  let done = false;
  let session = s;
  for (let i = 0; i < 8 && !done; i++) {
    const res = await submitAnswer(s.id, "Collected $12k.", deps);
    done = res.done;
    session = res.session;
  }
  assert.equal(done, true);
  assert.ok(session.scorecard);
  assert.ok(session.scorecard!.top3Fixes.length >= 1);
});