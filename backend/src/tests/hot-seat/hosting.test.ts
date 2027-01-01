import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import type { InterviewStore } from "../../agents/hot-seat/interviewStore";
import { createInterviewRouter, MAX_PRODUCK_CALLS } from "../../agents/hot-seat/routes";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import type { InterviewSession } from "../../agents/hot-seat/types";
import { createMainRouter, type MainRouterOptions } from "../../routes/mainRoutes";
import { TEST_KEY } from "./helpers";

class MemoryInterviews implements InterviewStore {
  readonly sessions = new Map<string, InterviewSession>();
  async save(session: InterviewSession) { this.sessions.set(session.id, structuredClone(session)); }
  async load(id: string) { return structuredClone(this.sessions.get(id) ?? null); }
}

/** The main API with Hot Seat mounted; the evaluation service is never reached here. */
async function startMainApi(store: InterviewStore, useTts = false, loadEvaluation?: (runId: string) => Promise<unknown>) {
  const interviews = createInterviewRouter({ useLlm: false, useTts, liveCheck: false }, store, loadEvaluation);
  const app = express().use("/api", createMainRouter({ apiKey: TEST_KEY, evaluations: {} as MainRouterOptions["evaluations"], interviews }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/interviews`;
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${TEST_KEY}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return (await res.json()) as { sessionId: string; done: boolean; session: InterviewSession; questionAudio: unknown; introductionAudio: unknown; audio: unknown; text: string };
  };
  return { base, call, close: () => server.close() };
}

test("the main API runs a whole interview from the given store, behind the key", async () => {
  const store = new MemoryInterviews();
  const api = await startMainApi(store);
  try {
    assert.equal((await fetch(api.base, { method: "POST" })).status, 401);
    const { sessionId } = await api.call("", { runId: loadDryRun().run_id });
    assert.equal(store.sessions.size, 1);
    for (let i = 0, done = false; i < 12 && !done; i++) ({ done } = await api.call(`/${sessionId}/answers`, { text: "Collected $12k" }));
    assert.ok((await api.call(`/${sessionId}`)).session.scorecard);
  } finally {
    api.close();
  }
});

test("an interview can be about a saved evaluation, named by its ID", async () => {
  const saved = (report: unknown) => ({ run_id: "orc_mine", state: "running", report });
  const report = { ...loadDryRun(), run_id: "orc_mine", startup_name: "Acme" };
  const api = await startMainApi(new MemoryInterviews(), false, async (id) => (id === "orc_mine" ? saved(report) : id === "orc_busy" ? saved(null) : null));
  const start = (runId: string) => api.call("", { runId }) as Promise<{ startupName?: string; error?: string }>;
  try {
    assert.equal((await start("orc_mine")).startupName, "Acme");
    assert.equal((await start(loadDryRun().run_id)).startupName, "Kettle Clinic");
    assert.match((await start("orc_busy")).error!, /no report yet/);
    assert.match((await start("orc_other")).error!, /Unknown run id/);
  } finally {
    api.close();
  }
});

test("one interview using up its speech calls does not silence another", async () => {
  const realFetch = globalThis.fetch;
  const realKey = process.env.PRODUCK_API_KEY;
  process.env.PRODUCK_API_KEY = "test";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    String(input).includes("127.0.0.1")
      ? realFetch(input, init)
      : new Response(JSON.stringify({ body: { audio: "AAAA" } }), { status: 200 })) as typeof fetch;
  const api = await startMainApi(new MemoryInterviews(), true);
  try {
    const start = () => api.call("", { runId: loadDryRun().run_id, includeAudio: false });
    const [first, second] = [await start(), await start()];
    for (let i = 0; i < MAX_PRODUCK_CALLS; i++) await api.call(`/${first.sessionId}/audio`);
    assert.equal((await api.call(`/${first.sessionId}/audio`)).questionAudio, null);
    assert.ok((await api.call(`/${second.sessionId}/audio`)).questionAudio);

    // A failed clip is not kept; one that worked is shared, even with an interview that has no calls left.
    assert.equal((await api.call(`/${first.sessionId}/phrases/check-in`)).audio, null);
    const checkIn = await api.call(`/${second.sessionId}/phrases/check-in`);
    assert.ok(checkIn.audio);
    assert.match(checkIn.text, /Is that everything/);
    assert.ok((await api.call(`/${first.sessionId}/phrases/check-in`)).audio);
    assert.ok((await api.call(`/${second.sessionId}/introduction-audio`)).introductionAudio);
    assert.ok((await api.call(`/${first.sessionId}/introduction-audio`)).introductionAudio);
    assert.ok((await api.call(`/${second.sessionId}/question-audio`)).audio);
    assert.equal((await api.call(`/${second.sessionId}/reaction-audio`)).audio, null, "the first question has no reaction");
    assert.equal((await api.call(`/${second.sessionId}/phrases/constructor`)).audio, undefined);
  } finally {
    api.close();
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.PRODUCK_API_KEY;
    else process.env.PRODUCK_API_KEY = realKey;
  }
});
