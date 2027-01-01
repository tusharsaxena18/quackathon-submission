import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { AIMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";
import { RunnableLambda } from "@langchain/core/runnables";
import { FakeAnswerJudge, LlmAnswerJudge } from "../../agents/hot-seat/answerJudge";
import { extractGithubStarClaim } from "../../agents/hot-seat/claimExtractor";
import { startSession, submitAnswer } from "../../agents/hot-seat/interviewLoop";
import { loadSession } from "../../agents/hot-seat/interviewStore";
import { buildQuestion, LlmQuestionWriter, TemplateQuestionWriter } from "../../agents/hot-seat/questionWriter";
import { readHotSeatOptions } from "../../agents/hot-seat/routes";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { pickTopics } from "../../agents/hot-seat/topicPicker";
import { startOfflineServer } from "./helpers";

/** Answers structured calls with a fixed reply and records the prompts. */
class ScriptedModel extends BaseChatModel {
  readonly prompts: string[] = [];
  constructor(private readonly reply: unknown) {
    super({});
  }
  _llmType(): string {
    return "scripted";
  }
  async _generate(): Promise<ChatResult> {
    return { generations: [{ text: "", message: new AIMessage("") }] };
  }
  override withStructuredOutput(): ReturnType<BaseChatModel["withStructuredOutput"]> {
    return RunnableLambda.from(async (input: unknown) => {
      this.prompts.push(JSON.stringify(input));
      return this.reply as Record<string, unknown>;
    }) as unknown as ReturnType<BaseChatModel["withStructuredOutput"]>;
  }
}

const topic = pickTopics(loadDryRun())[0]!;

test("everything is live by default and off only with 0", () => {
  assert.deepEqual(readHotSeatOptions({}), { useLlm: true, useTts: true, liveCheck: true });
  assert.deepEqual(readHotSeatOptions({ HOT_SEAT_USE_LLM: "0", HOT_SEAT_USE_TTS: "0", HOT_SEAT_LIVE_CHECK: "0" }), {
    useLlm: false, useTts: false, liveCheck: false,
  });
});

test("the LLM judge sees the question, and a label outside 0-2 is not scored", async () => {
  const good = new ScriptedModel({ direct: 2, specific: 1, consistent: 0, new_claims: ["We doubled"] });
  const result = await new LlmAnswerJudge(good).judge("We doubled", topic.evidenceRef, "Which revenue is right?");
  assert.deepEqual(result.labels, { direct: 2, specific: 1, consistent: 0 });
  assert.deepEqual(result.founderSaidNotVerified, ["We doubled"]);
  assert.match(good.prompts[0]!, /Which revenue is right\?/);

  const bad = new ScriptedModel({ direct: 7, specific: 1, consistent: 0, new_claims: [] });
  assert.equal((await new LlmAnswerJudge(bad).judge("x", topic.evidenceRef)).labels, null);
});

test("a follow-up stays on the dodged question's evidence and sees the answer", async () => {
  const run = loadDryRun();
  const model = new ScriptedModel({ reaction: "Growth is not the same as revenue.", question: "So which is it?" });
  const deps = { writer: new LlmQuestionWriter(model), judge: new FakeAnswerJudge({ labels: { direct: 0, specific: 0, consistent: 1 } }), liveCheckEnabled: false };
  const s = await startSession(run, "tough", deps);
  const { session } = await submitAnswer(s.id, "We are growing fast", deps, "voice");
  assert.deepEqual(session.questions[1]!.evidenceRef, session.questions[0]!.evidenceRef);
  assert.match(model.prompts[1]!, /We are growing fast/);
  assert.equal(session.answers[0]!.transcriptSource, "voice");
  assert.equal(session.questions[1]!.reaction, "Growth is not the same as revenue.");
  assert.match(model.prompts[1]!, /Do not praise it/);

  // The topic after a follow-up is the second one, not the third.
  const next = await submitAnswer(s.id, "Collected $12k", { ...deps, judge: new FakeAnswerJudge() });
  assert.equal(next.session.questions[2]!.evidenceRef.evidence, pickTopics(run)[1]!.evidenceRef.evidence);
  // The model sees the earlier exchange too, so it can link the questions.
  assert.match(model.prompts[2]!, /We are growing fast[\s\S]*Collected \$12k/);
});

test("a run with few topics ends instead of repeating a question", async () => {
  const run = { ...loadDryRun(), cards: [] };
  const deps = { writer: new TemplateQuestionWriter(), judge: new FakeAnswerJudge(), liveCheckEnabled: false };
  const s = await startSession(run, "realistic", deps);
  assert.equal((await submitAnswer(s.id, "Collected $12k", deps)).done, true);
});

test("questions keep decimals, their question mark and the final question", () => {
  const text = (t: string) => buildQuestion("q", topic, t, null).text;
  assert.equal(text("You claim $1.5M a year. Which is right?"), "You claim $1.5M a year. Which is right?");
  assert.equal(text("Your deck says $40k. Your model says $12k. Which is right?"), "Your deck says $40k. Which is right?");
});

test("a question with a made-up number falls back to the template", async () => {
  const deps = { writer: new LlmQuestionWriter(new ScriptedModel({ question: "Why did revenue fall to $7,000?" })), judge: new FakeAnswerJudge(), liveCheckEnabled: false };
  const s = await startSession(loadDryRun(), "realistic", deps);
  assert.doesNotMatch(s.questions[0]!.text, /7,000/);
  assert.match(s.questions[0]!.text, /40,000/);
});

test("separate findings on one subject are both asked; the same figure written two ways is not", () => {
  const card = (texts: string[]) => ({ agent: "market_intelligence", run_status: "success", evidence: texts.map((text) => ({ severity: "warning", text, sources: [] })), not_checked: [], hotseat_questions: [], is_private: false });
  const topicsOf = (texts: string[]) => pickTopics({ ...loadDryRun(), disagreements: [], cards: [card(texts)] }).length;
  assert.equal(topicsOf(["The market is shrinking in 2025", "No source supports 5 of the market segments since 2025"]), 2);
  assert.equal(topicsOf(["Cost to win a customer is $40k", "Model shows 40,000 per sale"]), 1);
});

test("star claims: decimals, '24/7' and full web addresses", () => {
  assert.equal(extractGithubStarClaim("acme/app has 1.2k stars")?.claimed, 1200);
  assert.equal(extractGithubStarClaim("acme/app has 5,000+ GitHub stars")?.claimed, 5000);
  const c = extractGithubStarClaim("24/7 support, and https://www.github.com/acme/app has 5k stars");
  assert.deepEqual([c?.owner, c?.repo], ["acme", "app"]);
});

test("session ids cannot point outside the session folder", () => {
  assert.equal(loadSession("../../package"), null);
  assert.equal(loadSession(randomUUID()), null);
});

test("over HTTP: key required, run JSON accepted, bad JSON refused, unscored without the LLM", async () => {
  const server = await startOfflineServer();
  const post = (path: string, body: string) =>
    server.fetch(`${server.baseUrl}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  try {
    for (const path of ["/api/interviews/x", "/api/interviews/x/audio", "/api/interviews/x/introduction-audio", "/api/interviews/x/question-audio", "/api/interviews/x/phrases/check-in", "/api/sample-run", "/api/nope"]) {
      assert.equal((await fetch(server.baseUrl + path)).status, 401, path);
    }
    assert.equal((await fetch(server.baseUrl)).status, 200);

    assert.equal((await post("/api/interviews", "{oops")).status, 400);
    const malformed = await post("/api/interviews", JSON.stringify({ run: { hello: 1 } }));
    assert.equal(malformed.status, 400);
    assert.match(((await malformed.json()) as { error: string }).error, /not a finished Underlay report/);

    // An ID the bundled sample does not have, so the later calls prove the sent run was kept.
    const run = { ...loadDryRun(), run_id: "orc_mine" };
    const start = (await (await post("/api/interviews", JSON.stringify({ run }))).json()) as { sessionId: string; introduction: string };
    assert.match(start.introduction, /Welcome to the HotSeat/);
    const answered = await post(`/api/interviews/${start.sessionId}/answers`, JSON.stringify({ text: "Collected $12k" }));
    assert.equal(answered.status, 200);
    const stopped = (await (await post(`/api/interviews/${start.sessionId}/stop`, "{}")).json()) as {
      session: { scorecard: { answers: { labels: unknown }[] } };
    };
    assert.equal(stopped.session.scorecard.answers[0]!.labels, null);
  } finally {
    server.close();
  }
});

test("a reaction with a made-up number is replaced, and the question is kept", async () => {
  const model = new ScriptedModel({ reaction: "So you have 7,777 clinics.", question: "Which figure is right?" });
  const deps = { writer: new LlmQuestionWriter(model), judge: new FakeAnswerJudge(), liveCheckEnabled: false };
  const s = await startSession(loadDryRun(), "realistic", deps);
  const { session } = await submitAnswer(s.id, "We have many clinics", deps);
  assert.doesNotMatch(session.questions[1]!.reaction!, /7,777/);
  assert.equal(session.questions[1]!.text, "Which figure is right?");
});

test("the judge reports a founder who admits not knowing", async () => {
  const model = new ScriptedModel({ direct: 0, specific: 0, consistent: 1, new_claims: [], admits_unknown: true });
  assert.equal((await new LlmAnswerJudge(model).judge("I don't know", topic.evidenceRef)).admitsUnknown, true);
});
