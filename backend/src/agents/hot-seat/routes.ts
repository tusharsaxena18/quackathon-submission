import { Router, type ErrorRequestHandler, type RequestHandler } from "express";
import { z } from "zod";
import { ProduckClient } from "../../services/produck/client";
import { speak } from "../../services/produck/speak";
import { LlmAnswerJudge, UnscoredAnswerJudge } from "./answerJudge";
import { startSession, submitAnswer, stopSession, type LoopDeps } from "./interviewLoop";
import { fileInterviewStore, type InterviewStore } from "./interviewStore";
import { LlmQuestionWriter, TemplateQuestionWriter } from "./questionWriter";
import { parseRunPayload } from "./runInput";
import { runLoader } from "./runLoader";
import { DifficultySchema, type InterviewSession } from "./types";

export interface HotSeatOptions {
  useLlm: boolean;
  useTts: boolean;
  liveCheck: boolean;
}

/** Everything is live unless its flag is exactly "0". */
export function readHotSeatOptions(env: NodeJS.ProcessEnv = process.env): HotSeatOptions {
  return {
    useLlm: env.HOT_SEAT_USE_LLM !== "0",
    useTts: env.HOT_SEAT_USE_TTS !== "0",
    liveCheck: env.HOT_SEAT_LIVE_CHECK !== "0",
  };
}

const StartBodySchema = z.object({
  /** The finished Underlay run. */
  run: z.unknown().optional(),
  /** A saved evaluation, or the bundled sample run. */
  runId: z.string().optional(),
  difficulty: DifficultySchema.default("realistic"),
  /** false: answer with the text at once; the client fetches the audio from GET /:id/audio. */
  includeAudio: z.boolean().default(true),
});

const AnswerBodySchema = z.object({
  text: z.string().trim().min(1, "answer text required").max(5000),
  transcriptSource: z.enum(["typed", "voice"]).default("typed"),
  includeAudio: z.boolean().default(true),
});

type QuestionAudio = { kind: "url" | "data-url"; value: string } | null;

async function toAudio(text: string, client: ProduckClient): Promise<QuestionAudio> {
  const res = await speak(text, client);
  if (res.kind === "audio-url") return { kind: "url", value: res.url };
  if (res.kind === "audio-bytes") {
    return { kind: "data-url", value: `data:${res.contentType};base64,${Buffer.from(res.bytes).toString("base64")}` };
  }
  return null;
}

/** What the investor says aloud for the current question: the reaction, then the question. */
function spokenText(session: InterviewSession): string | undefined {
  const question = session.questions.find((q) => q.id === session.currentQuestionId);
  if (!question) return undefined;
  return [question.reaction, question.text].filter(Boolean).join(" ");
}

/** Short lines that keep the talk going while the real reply is being made. They say nothing about the answer. */
export const PHRASES: Record<string, string> = {
  "check-in": "Take your time. Is that everything?",
  "take-your-time": "Sure, take your time.",
  "lets-start": "Great, let's get into it.",
  "one-second": "Okay, one second.",
  "got-you": "Okay, I hear you. Give me a second.",
  "let-me-think": "Right, let me think about that.",
};

/** Twelve questions in two clips each, the phrases, and room for live checks and repeats. */
export const MAX_PRODUCK_CALLS = 50;

const MAX_TRACKED_INTERVIEWS = 500;

/** One Produck client per interview, so one visitor's calls never use up another's cap. */
function produckClients(): (sessionId: string) => ProduckClient {
  const clients = new Map<string, ProduckClient>();
  return (sessionId) => {
    const client = clients.get(sessionId) ?? new ProduckClient({ maxCallsPerSession: MAX_PRODUCK_CALLS });
    clients.set(sessionId, client);
    // Oldest first: a long-running server must not keep every interview it ever held.
    if (clients.size > MAX_TRACKED_INTERVIEWS) clients.delete(clients.keys().next().value!);
    return client;
  };
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : "request failed");

/** Runs a handler and turns anything it throws into the 400 { error } the client expects. */
const handler = (run: (...args: Parameters<RequestHandler<{ id: string }>>) => Promise<unknown>): RequestHandler<{ id: string }> =>
  async (req, res, next) => {
    try {
      await run(req, res, next);
    } catch (err) {
      const message = err instanceof z.ZodError ? z.prettifyError(err) : messageOf(err);
      res.status(400).json({ error: message });
    }
  };

export function createInterviewRouter(
  options: HotSeatOptions = readHotSeatOptions(),
  store: InterviewStore = fileInterviewStore,
  /** Finds the saved evaluation with this ID; null when there is none. Left out, only the bundled sample can be named. */
  loadEvaluation?: (runId: string) => Promise<unknown>
): Router {
  const clientFor = produckClients();
  const deps: LoopDeps = {
    writer: options.useLlm ? new LlmQuestionWriter() : new TemplateQuestionWriter(),
    judge: options.useLlm ? new LlmAnswerJudge() : new UnscoredAnswerJudge(),
    liveCheckEnabled: options.liveCheck,
    store,
  };
  const audioFor = async (session: InterviewSession, text: string | undefined, wanted: boolean): Promise<QuestionAudio> =>
    text && wanted && options.useTts ? toAudio(text, clientFor(session.id)) : null;

  /** Clips whose words are the same in every interview: made once, then kept. */
  const fixedClips = new Map<string, Promise<QuestionAudio>>();
  const fixedAudio = async (session: InterviewSession, text: string): Promise<QuestionAudio> => {
    const clip = fixedClips.get(text) ?? audioFor(session, text, true);
    fixedClips.set(text, clip);
    const audio = await clip;
    // A failure may pass, so the next request tries again.
    if (!audio && fixedClips.get(text) === clip) fixedClips.delete(text);
    return audio;
  };

  const router = Router();

  router.post("/", handler(async (req, res) => {
    const body = StartBodySchema.parse(req.body ?? {});
    if (body.run === undefined && !body.runId) throw new Error("run is required: send the finished Underlay run JSON");
    const saved = body.run ?? (await loadEvaluation?.(body.runId!)) ?? null;
    const run = saved !== null ? parseRunPayload(saved) : await runLoader(body.runId!);
    const session = await startSession(run, body.difficulty, deps);
    const question = session.questions[0]!;
    // Two clips made at once: the introduction can play while the question's clip is still being made.
    const [introductionAudio, questionAudio] = await Promise.all([
      body.includeAudio && session.introduction ? fixedAudio(session, session.introduction) : null,
      audioFor(session, spokenText(session), body.includeAudio),
    ]);
    res.json({
      sessionId: session.id,
      startupName: session.startupName,
      introduction: session.introduction,
      question,
      introductionAudio,
      questionAudio,
    });
  }));

  router.post("/:id/answers", handler(async (req, res) => {
    const body = AnswerBodySchema.parse(req.body ?? {});
    const session = await store.load(req.params.id);
    if (!session) return res.status(404).json({ error: "unknown session" });
    const { session: updated, done } = await submitAnswer(session.id, body.text, { ...deps, produck: clientFor(session.id) }, body.transcriptSource);
    const current = updated.questions.find((q) => q.id === updated.currentQuestionId) ?? null;
    res.json({
      done,
      question: current,
      questionAudio: await audioFor(updated, spokenText(updated), body.includeAudio),
      scorecard: done ? updated.scorecard : null,
      closingRemark: done ? updated.closingRemark ?? null : null,
    });
  }));

  router.get("/:id/audio", handler(async (req, res) => {
    const session = await store.load(req.params.id);
    if (!session) return res.status(404).json({ error: "unknown session" });
    res.json({ questionId: session.currentQuestionId, questionAudio: await audioFor(session, spokenText(session), true) });
  }));

  router.get("/:id/introduction-audio", handler(async (req, res) => {
    const session = await store.load(req.params.id);
    if (!session) return res.status(404).json({ error: "unknown session" });
    res.json({ introductionAudio: session.introduction ? await fixedAudio(session, session.introduction) : null });
  }));

  // Separate clips: short ones are ready much sooner, so the reaction can play while the question is being made.
  router.get(["/:id/reaction-audio", "/:id/question-audio"], handler(async (req, res) => {
    const session = await store.load(req.params.id);
    if (!session) return res.status(404).json({ error: "unknown session" });
    const question = session.questions.find((q) => q.id === session.currentQuestionId);
    // Once the interview is over, the reaction is the goodbye.
    const text = req.path.endsWith("/reaction-audio") ? (question ? question.reaction : session.closingRemark) : question?.text;
    res.json({ audio: await audioFor(session, text ?? undefined, true) });
  }));

  router.get("/:id/phrases/:name", handler(async (req, res) => {
    const session = await store.load(req.params.id);
    const name = String((req.params as Record<string, string>).name);
    const text = Object.hasOwn(PHRASES, name) ? PHRASES[name]! : null;
    if (!session || !text) return res.status(404).json({ error: session ? "unknown phrase" : "unknown session" });
    res.json({ text, audio: await fixedAudio(session, text) });
  }));

  router.post("/:id/transcribe", (_req, res) => {
    res.status(501).json({
      error: "Speech is transcribed in the browser. Submit the transcript to POST /:id/answers with transcriptSource \"voice\".",
    });
  });

  router.get("/:id", handler(async (req, res) => {
    const session = await store.load(req.params.id);
    if (!session) return res.status(404).json({ error: "unknown session" });
    res.json({ session });
  }));

  router.post("/:id/stop", handler(async (req, res) => {
    const session = await store.load(req.params.id);
    if (!session) return res.status(404).json({ error: "unknown session" });
    res.json({ session: await stopSession(session.id, store) });
  }));

  return router;
}

/** Unreadable or oversized bodies fail before a route runs. */
export const handleBodyErrors: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  const type = (err as { type?: unknown } | null)?.type;
  if (type === "entity.parse.failed") return void res.status(400).json({ error: "The request body is not valid JSON." });
  if (type === "entity.too.large") return void res.status(413).json({ error: "The run JSON is too large." });
  next(err);
};
