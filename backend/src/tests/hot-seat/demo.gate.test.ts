import assert from "node:assert/strict";
import test from "node:test";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { startOfflineServer, type TestServer } from "./helpers";

let server: TestServer;
let baseUrl: string;
const fetch: TestServer["fetch"] = (url, init) => server.fetch(url, init);

type StartBody = { sessionId: string; question?: { id?: string; text?: string } };
type AnswerBody = {
  done: boolean;
  question?: { id?: string; text?: string } | null;
  scorecard?: { totalScore: number; top3Fixes: { text: string }[] } | null;
};

test.before(async () => {
  server = await startOfflineServer();
  baseUrl = server.baseUrl;
});

test.after(() => server?.close());

async function start(): Promise<StartBody> {
  const res = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: loadDryRun().run_id, difficulty: "realistic" }),
  });
  assert.equal(res.status, 200);
  return (await res.json()) as StartBody;
}

test("gate 1: first question is the revenue conflict", async () => {
  const s = await start();
  const q = s.question;
  assert.ok(q?.text, "expected a first question");
  assert.match(q.text, /40,000/);
  assert.match(q.text, /12,000/);
});

// Follow-up linkage is proven at loop level in interviewLoop.test.ts
// ("dodged answer triggers a follow-up"). At the route level with the
// LLM off (no labels), no follow-up fires, so this gate asserts
// the route advances to a second question and keeps session state coherent.
test("gate 2: answer advances to a second question", async () => {
  const s = await start();
  const r = await fetch(`${baseUrl}/api/interviews/${s.sessionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "We're growing really fast, so it's around $40k." }),
  });
  const body = (await r.json()) as AnswerBody;
  assert.equal(body.done, false);
  assert.ok(body.question, "expected a second question");
  const getRes = await fetch(`${baseUrl}/api/interviews/${s.sessionId}`);
  const getBody = (await getRes.json()) as {
    session: { questions: { id: string; followUpOf: string | null }[] };
  };
  assert.ok(getBody.session.questions[1], "expected session to hold a second question");
});

test("gate 3: honest answer advances without a follow-up", async () => {
  const s = await start();
  await fetch(`${baseUrl}/api/interviews/${s.sessionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "We're growing really fast, so it's around $40k." }),
  });
  const r = await fetch(`${baseUrl}/api/interviews/${s.sessionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Signed contracts. We've collected $12k this month." }),
  });
  const body = (await r.json()) as AnswerBody;
  assert.ok(body.done === false || body.question, "expected to advance");
  const getRes = await fetch(`${baseUrl}/api/interviews/${s.sessionId}`);
  const getBody = (await getRes.json()) as {
    session: { questions: { id: string; followUpOf: string | null }[] };
  };
  const next = getBody.session.questions[2];
  assert.ok(next, "expected a third question");
  assert.equal(next.followUpOf, null, "expected advancement, not another follow-up");
});

test("gate 4: full session ends with a scorecard and revenue fix first", async () => {
  const s = await start();
  let done = false;
  let body: AnswerBody = { done: false };
  for (let i = 0; i < 8 && !done; i++) {
    const r = await fetch(`${baseUrl}/api/interviews/${s.sessionId}/answers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Collected $12k this month." }),
    });
    body = (await r.json()) as AnswerBody;
    done = body.done === true;
  }
  assert.equal(done, true, "session should finish");
  assert.ok(body.scorecard, "expected a scorecard");
  assert.ok(body.scorecard!.top3Fixes.length >= 1);
  assert.match(body.scorecard!.top3Fixes[0]!.text, /revenue/i);
});

test("gate 5: stop-early still returns a scorecard", async () => {
  const s = await start();
  await fetch(`${baseUrl}/api/interviews/${s.sessionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Collected $12k this month." }),
  });
  const stopRes = await fetch(`${baseUrl}/api/interviews/${s.sessionId}/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(stopRes.status, 200);
  const stopBody = (await stopRes.json()) as {
    session: { status: string; scorecard: { answers: unknown[] } | null };
  };
  assert.equal(stopBody.session.status, "finished");
  assert.ok(stopBody.session.scorecard);
  assert.ok(stopBody.session.scorecard!.answers.length >= 1);
});

test("gate 6: unknown run id gives a clear error", async () => {
  const res = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: "does-not-exist", difficulty: "realistic" }),
  });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error?: string };
  assert.ok(body.error && /run/i.test(body.error));
});