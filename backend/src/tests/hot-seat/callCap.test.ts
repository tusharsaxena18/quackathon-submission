import assert from "node:assert/strict";
import test from "node:test";
import { ProduckClient } from "../../services/produck/client";

test("call cap throws after maxCallsPerSession", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

  try {
    const c = new ProduckClient({ apiKey: "test", maxCallsPerSession: 2, timeoutMs: 1000 });
    await c.call({ routeId: "deepgram:post:/v1/speak", body: { text: "a" } });
    await c.call({ routeId: "deepgram:post:/v1/speak", body: { text: "b" } });
    await assert.rejects(
      () => c.call({ routeId: "deepgram:post:/v1/speak", body: { text: "c" } }),
      /call cap reached/i
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("resetSessionCounter clears the count", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: true }), { status: 200 })) as unknown as typeof fetch;

  try {
    const c = new ProduckClient({ apiKey: "test", maxCallsPerSession: 1, timeoutMs: 1000 });
    await c.call({ routeId: "deepgram:post:/v1/speak" });
    c.resetSessionCounter();
    // Should not throw after reset.
    await c.call({ routeId: "deepgram:post:/v1/speak" });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("non-allowlisted route is rejected before fetch", async () => {
  const origFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;

  try {
    const c = new ProduckClient({ apiKey: "test", timeoutMs: 1000 });
    await assert.rejects(
      () => c.call({ routeId: "stripe:post:/v1/charges" }),
      /not allowlisted/i
    );
    assert.equal(called, false, "fetch must not be called for a rejected route");
  } finally {
    globalThis.fetch = origFetch;
  }
});