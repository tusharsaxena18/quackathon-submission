import assert from "node:assert/strict";
import test from "node:test";
import { FakeAnswerJudge } from "../../agents/hot-seat/answerJudge";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { pickTopics } from "../../agents/hot-seat/topicPicker";

test("fake judge returns canned labels", async () => {
  const judge = new FakeAnswerJudge({ labels: { direct: 0, specific: 1, consistent: 0 } });
  const res = await judge.judge("We're growing fast", pickTopics(loadDryRun())[0]!.evidenceRef);
  assert.deepEqual(res.labels, { direct: 0, specific: 1, consistent: 0 });
});

test("not-scored result has null labels and no claims", async () => {
  const judge = new FakeAnswerJudge({ labels: null });
  const res = await judge.judge("x", pickTopics(loadDryRun())[0]!.evidenceRef);
  assert.equal(res.labels, null);
  assert.deepEqual(res.uncheckedClaims, []);
  assert.deepEqual(res.founderSaidNotVerified, []);
});

test("unchecked claims are surfaced separately from evidence", async () => {
  const judge = new FakeAnswerJudge({
    uncheckedClaims: ["Growing really fast"],
    founderSaidNotVerified: ["Growing really fast"],
  });
  const res = await judge.judge("We're growing really fast", pickTopics(loadDryRun())[0]!.evidenceRef);
  assert.deepEqual(res.uncheckedClaims, ["Growing really fast"]);
  assert.deepEqual(res.founderSaidNotVerified, ["Growing really fast"]);
});