import assert from "node:assert/strict";
import test from "node:test";
import { startSession, submitAnswer, stopSession } from "../../agents/hot-seat/interviewLoop";
import { FakeAnswerJudge } from "../../agents/hot-seat/answerJudge";
import { TemplateQuestionWriter } from "../../agents/hot-seat/questionWriter";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import type { Difficulty } from "../../agents/hot-seat/types";

process.env.HOT_SEAT_USE_LLM = "0";
process.env.HOT_SEAT_LIVE_CHECK = "0";
process.env.HOT_SEAT_USE_TTS = "0";

async function runSession(difficulty: Difficulty) {
  const run = loadDryRun();
  const deps = {
    writer: new TemplateQuestionWriter(),
    judge: new FakeAnswerJudge({ labels: { direct: 1, specific: 1, consistent: 1 } }),
    liveCheckEnabled: false,
  };
  const s = await startSession(run, difficulty, deps);
  await submitAnswer(s.id, "Collected $12k this month.", deps);
  return stopSession(s.id);
}

test("difficulty is recorded on the session", async () => {
  const s = await runSession("tough");
  assert.equal(s.difficulty, "tough");
});

test("score is identical across difficulties for identical answers", async () => {
  const a = await runSession("friendly");
  const b = await runSession("tough");
  assert.equal(a.scorecard!.totalScore, b.scorecard!.totalScore);
  assert.equal(a.scorecard!.answers.length, b.scorecard!.answers.length);
});