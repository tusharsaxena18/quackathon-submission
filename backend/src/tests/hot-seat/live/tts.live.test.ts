import assert from "node:assert/strict";
import test from "node:test";
import { speak } from "../../../services/produck/speak";

// Run manually with a real key:
//   PRODUCK_API_KEY=... node --require dotenv/config --require ts-node/register --test src/tests/hot-seat/live/tts.live.test.ts
test("live: Deepgram TTS returns audio bytes", async () => {
  const res = await speak("Hello");
  assert.equal(res.kind, "audio-bytes", `got ${res.kind}: ${JSON.stringify(res)}`);
  if (res.kind === "audio-bytes") {
    assert.ok(res.bytes.length > 0, "expected non-empty audio");
  }
});