import assert from "node:assert/strict";
import test from "node:test";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { startOfflineServer, type TestServer } from "./helpers";

let server: TestServer;
let baseUrl: string;
const fetch: TestServer["fetch"] = (url, init) => server.fetch(url, init);

type StartBody = { sessionId: string; question?: { text?: string } };
type AnswerBody = { done: boolean; scorecard?: unknown; question?: unknown };
type GetBody = { session: { id: string } };

test.before(async () => {
  server = await startOfflineServer();
  baseUrl = server.baseUrl;
});

test.after(() => server?.close());

test("POST /api/interviews with valid run id returns a session", async () => {
  const runId = loadDryRun().run_id;
  const res = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId, difficulty: "realistic" }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as StartBody;
  assert.ok(body.sessionId);
  assert.ok(body.question?.text);
});

test("POST /api/interviews with unknown run id returns 400", async () => {
  const res = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: "nope", difficulty: "realistic" }),
  });
  assert.equal(res.status, 400);
});

test("full session flow ends with a scorecard", async () => {
  const runId = loadDryRun().run_id;
  const start = (await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId, difficulty: "realistic" }),
  }).then((r) => r.json())) as StartBody;

  let done = false;
  let body: AnswerBody = { done: false };
  for (let i = 0; i < 6 && !done; i++) {
    const r = await fetch(`${baseUrl}/api/interviews/${start.sessionId}/answers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Collected $12k this month." }),
    });
    body = (await r.json()) as AnswerBody;
    done = body.done === true;
  }
  assert.equal(done, true);
  assert.ok(body.scorecard);
});

test("GET /api/interviews/:id returns the session", async () => {
  const runId = loadDryRun().run_id;
  const start = (await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId, difficulty: "realistic" }),
  }).then((r) => r.json())) as StartBody;
  const res = await fetch(`${baseUrl}/api/interviews/${start.sessionId}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as GetBody;
  assert.equal(body.session.id, start.sessionId);
});

test("POST /api/interviews accepts a run payload directly", async () => {
  const run = loadDryRun();
  const res = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ run, difficulty: "realistic" }),
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { sessionId?: string; question?: { text?: string } };
  assert.ok(body.sessionId);
  assert.ok(body.question?.text);
});

test("POST /api/interviews rejects malformed run payload", async () => {
  const res = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ run: { startup_name: "X" }, difficulty: "realistic" }),
  });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error?: string };
  assert.match(body.error ?? "", /Invalid Underlay run JSON/);
});

test("POST /api/interviews/:id/transcribe returns 501 (typed phase)", async () => {
  const runId = loadDryRun().run_id;
  const start = (await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId, difficulty: "realistic" }),
  }).then((r) => r.json())) as StartBody;
  const res = await fetch(`${baseUrl}/api/interviews/${start.sessionId}/transcribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 501);
});