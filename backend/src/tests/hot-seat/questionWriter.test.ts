import assert from "node:assert/strict";
import test from "node:test";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { pickTopics } from "../../agents/hot-seat/topicPicker";
import { TemplateQuestionWriter, buildQuestion } from "../../agents/hot-seat/questionWriter";
import type { Topic } from "../../agents/hot-seat/types";
import { numbersGrounded } from "../../agents/hot-seat/questionWriter";

function revenueTopic(): Topic {
  const topic = pickTopics(loadDryRun())[0];
  if (!topic) throw new Error("expected a first topic");
  return topic;
}

test("template question names both revenue figures", async () => {
  const topic = revenueTopic();
  const writer = new TemplateQuestionWriter();
  const q = buildQuestion("q1", topic, await writer.write(topic, "realistic", false), null);
  assert.match(q.text, /40,000/);
  assert.match(q.text, /12,000/);
});

test("question is at most two sentences", async () => {
  const topic = revenueTopic();
  const writer = new TemplateQuestionWriter();
  const q = buildQuestion("q1", topic, await writer.write(topic, "tough", false), null);
  const sentences = q.text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  assert.ok(sentences.length <= 2);
});

test("numbersGrounded: rejects a number not in evidence", () => {
  assert.equal(
    numbersGrounded("founded in 2022, records say 2019", "Wrong founding year", "2024"),
    false
  );
});

test("numbersGrounded: accepts numbers present in evidence", () => {
  assert.equal(
    numbersGrounded("deck says 40,000, model says 12,000", "traction: USD 40,000 | model: USD 12,000"),
    true
  );
});

test("numbersGrounded: accepts when question has no numbers", () => {
  assert.equal(numbersGrounded("can you clarify this discrepancy", "External estimates vary widely"), true);
});

test("numbersGrounded: comma-insensitive (40,000 vs 40000)", () => {
  assert.equal(numbersGrounded("you said 40000", "traction: USD 40,000"), true);
});

test("question carries the topic evidenceRef unchanged", async () => {
  const topic = revenueTopic();
  const writer = new TemplateQuestionWriter();
  const q = buildQuestion("q1", topic, await writer.write(topic, "friendly", false), null);
  assert.deepEqual(q.evidenceRef, topic.evidenceRef);
});

test("follow-up question is produced when followUp=true", async () => {
  const topic = revenueTopic();
  const writer = new TemplateQuestionWriter();
  const q = buildQuestion("q2", topic, await writer.write(topic, "realistic", true), "q1");
  assert.equal(q.followUpOf, "q1");
  assert.match(q.text, /evidence/i);
});