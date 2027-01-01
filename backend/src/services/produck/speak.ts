import { getProduck, type ProduckClient } from "./client";

export type SpeakResult =
  | { kind: "audio-bytes"; bytes: Uint8Array; contentType: string }
  | { kind: "audio-url"; url: string }
  | { kind: "failed"; reason: string };

const DEEPGRAM_TTS_ROUTE_ID = "deepgram:post:/v1/speak";

/** Parses a Produck /call response body for Deepgram TTS into a SpeakResult. */
export function parseDeepgramTtsBody(body: unknown): SpeakResult {
  const outer = body as any;
  const inner = outer?.body ?? outer;

  const audioB64: string | undefined =
    typeof inner?.audio === "string" ? inner.audio :
    typeof inner?.audio_base64 === "string" ? inner.audio_base64 :
    undefined;

  if (audioB64) {
    return {
      kind: "audio-bytes",
      bytes: Uint8Array.from(Buffer.from(audioB64, "base64")),
      contentType: "audio/mpeg",
    };
  }

  if (typeof inner?.url === "string") {
    return { kind: "audio-url", url: inner.url };
  }

  return { kind: "failed", reason: "unrecognized TTS response shape" };
}

export async function speak(text: string, client?: ProduckClient): Promise<SpeakResult> {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "failed", reason: "empty text" };

  try {
    const res = await (client ?? getProduck()).call({
      routeId: DEEPGRAM_TTS_ROUTE_ID,
      body: { text: trimmed },
    });

    if (!res.ok) {
      console.error("Produck TTS error body:", JSON.stringify(res.body).slice(0, 500));
      return { kind: "failed", reason: `produck ${res.status}` };
    }

    return parseDeepgramTtsBody(res.body);
  } catch (err: any) {
    return { kind: "failed", reason: err?.message ?? "unknown" };
  }
}