import assert from "node:assert/strict";
import test from "node:test";
import { startOfflineServer, type TestServer } from "./helpers";

let server: TestServer;
let baseUrl: string;
const fetch: TestServer["fetch"] = (url, init) => server.fetch(url, init);

// A minimal but valid RunSchema payload with a run_id that runLoader does NOT know.
const foreignRun = {
  run_id: "orc_foreign_99999999T000000Z_zzz999",
  startup_name: "Foreign Co",
  status: "partial",
  disagreements: [
    {
      topic: "revenue",
      status: "resolved",
      sides: [
        { agent: "traction", value: "USD 50,000 (month)", source: "deck, page 3" },
        { agent: "financial_forensics", value: "USD 20,000 (month)", source: "model, page 1" },
      ],
    },
  ],
  fix_first: [{ text: "Fix the revenue slide.", agents: ["traction"] }],
  cards: [],
};

test.before(async () => {
  server = await startOfflineServer();
  baseUrl = server.baseUrl;
});

test.after(() => server?.close());

test("a run with an unknown run_id starts and can be answered through to a scorecard", async () => {
  const start = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ run: foreignRun, difficulty: "realistic" }),
  });
  assert.equal(start.status, 200);
  const startBody = (await start.json()) as { sessionId: string; question?: { text?: string } };
  assert.ok(startBody.sessionId);
  assert.match(startBody.question?.text ?? "", /50,000/);

  let done = false;
  let body: { done?: boolean; scorecard?: { top3Fixes: unknown[] } | null } = {};
  for (let i = 0; i < 8 && !done; i++) {
    const r = await fetch(`${baseUrl}/api/interviews/${startBody.sessionId}/answers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Collected $20k this month." }),
    });
    assert.equal(r.status, 200, `turn ${i} should not error`);
    body = (await r.json()) as typeof body;
    done = body.done === true;
  }
  assert.equal(done, true);
  assert.ok(body.scorecard);
  assert.ok(body.scorecard!.top3Fixes.length >= 1);
});

test("answers on a foreign-run session never 400 with 'no longer loadable'", async () => {
  const start = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ run: foreignRun, difficulty: "realistic" }),
  }).then((r) => r.json()) as { sessionId: string };

  const r = await fetch(`${baseUrl}/api/interviews/${start.sessionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Collected $20k this month." }),
  });
  assert.equal(r.status, 200);
});