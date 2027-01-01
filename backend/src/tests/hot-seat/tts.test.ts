import assert from "node:assert/strict";
import test from "node:test";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { parseDeepgramTtsBody } from "../../services/produck/speak";
import { startOfflineServer, type TestServer } from "./helpers";

let server: TestServer;
let baseUrl: string;
const fetch: TestServer["fetch"] = (url, init) => server.fetch(url, init);

test.before(async () => {
  server = await startOfflineServer();
  baseUrl = server.baseUrl;
});

test.after(() => server?.close());

test("TTS off: start response carries questionAudio: null", async () => {
  const res = await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: loadDryRun().run_id, difficulty: "realistic" }),
  });
  const body = (await res.json()) as { questionAudio?: unknown };
  assert.equal(body.questionAudio, null);
});

test("TTS off: answer response carries questionAudio: null", async () => {
  const start = (await fetch(`${baseUrl}/api/interviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: loadDryRun().run_id, difficulty: "realistic" }),
  }).then((r) => r.json())) as { sessionId: string };
  const r = await fetch(`${baseUrl}/api/interviews/${start.sessionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Collected $12k this month." }),
  });
  const body = (await r.json()) as { questionAudio?: unknown };
  assert.equal(body.questionAudio, null);
});

test("parseDeepgramTtsBody handles the confirmed Produck shape {body:{audio}}", () => {
  const b64 = Buffer.from("fake-mp3-bytes").toString("base64");
  const res = parseDeepgramTtsBody({
    route_id: "deepgram:post:/v1/speak",
    status: 200,
    headers: { "content-type": "application/json" },
    body: { audio: b64 },
  });
  assert.equal(res.kind, "audio-bytes");
  if (res.kind === "audio-bytes") {
    assert.equal(Buffer.from(res.bytes).toString(), "fake-mp3-bytes");
    assert.equal(res.contentType, "audio/mpeg");
  }
});

test("parseDeepgramTtsBody handles flat {audio} shape", () => {
  const b64 = Buffer.from("abc").toString("base64");
  const res = parseDeepgramTtsBody({ audio: b64 });
  assert.equal(res.kind, "audio-bytes");
});

test("parseDeepgramTtsBody handles {audio_base64} alias", () => {
  const b64 = Buffer.from("xyz").toString("base64");
  const res = parseDeepgramTtsBody({ body: { audio_base64: b64 } });
  assert.equal(res.kind, "audio-bytes");
});

test("parseDeepgramTtsBody handles {url}", () => {
  const res = parseDeepgramTtsBody({ body: { url: "https://example.com/a.mp3" } });
  assert.equal(res.kind, "audio-url");
});

test("parseDeepgramTtsBody fails on unknown shape", () => {
  const res = parseDeepgramTtsBody({ body: { something: "else" } });
  assert.equal(res.kind, "failed");
});