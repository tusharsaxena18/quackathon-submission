import { randomUUID } from "node:crypto";
import { pickTopics } from "./topicPicker";
import { TemplateQuestionWriter, buildQuestion, type Exchange, type NextStep, type QuestionWriter, type Reply, type Turn } from "./questionWriter";
import type { AnswerJudge, JudgeResult } from "./answerJudge";
import { buildScorecard } from "./scoring";
import { fileInterviewStore, type InterviewStore } from "./interviewStore";
import { extractGithubStarClaim } from "./claimExtractor";
import type { ProduckClient } from "../../services/produck/client";
import { verifyStarClaim } from "../../services/produck/githubCheck";
import type {
  Answer,
  Difficulty,
  InterviewSession,
  Question,
  Run,
  LiveCheck,
  Topic,
} from "./types";

/** Follow-ups come on top of these. */
const MAX_BASE_QUESTIONS = 3;
const MAX_FOLLOW_UPS_PER_TOPIC = 3;
/** Follow-ups included. Keeps the interview short and its speech calls under Produck's per-session cap. */
const MAX_QUESTIONS = 12;
/** After this many explanations, whatever the founder says counts as the answer. */
const MAX_CLARIFICATIONS = 2;

export interface LoopDeps {
  writer: QuestionWriter;
  judge: AnswerJudge;
  /** Optional hook to disable live fact checks in tests. Defaults to enabled. */
  liveCheckEnabled?: boolean;
  /** Defaults to files on this computer. */
  store?: InterviewStore;
  /** This interview's own client, so its call cap is not shared with other interviews. */
  produck?: ProduckClient;
}

/** Fixed wording, so its speech is made once and reused, and it always says that the investor is an AI. */
function introductionFor(topicCount: number): string {
  const questions = ["one question", "two questions", "three questions"][topicCount - 1] ?? `${topicCount} questions`;
  return [
    "Hi, I'm Dot, your AI investor. Welcome to the HotSeat. Don't worry, I keep it on low.",
    `I've read your report, and there's a lot to like. Just ${questions}, so take your time. Ready when you are.`,
  ].join(" ");
}

export async function startSession(
  run: Run,
  difficulty: Difficulty,
  deps: LoopDeps
): Promise<InterviewSession> {
  const topics = pickTopics(run).slice(0, MAX_BASE_QUESTIONS);
  if (topics.length === 0) throw new Error("Run has no interview-worthy topics");

  const id = randomUUID();
  const firstTopic = topics[0]!;
  const firstText = await safeWrite(deps.writer, firstTopic, difficulty);
  const q1 = buildQuestion(`${id}-q1`, firstTopic, firstText, null);

  const session: InterviewSession = {
    id,
    runId: run.run_id,
    startupName: run.startup_name,
    difficulty,
    status: "active",
    questions: [q1],
    answers: [],
    currentQuestionId: q1.id,
    askedCount: 1,
    createdAt: new Date().toISOString(),
    scorecard: null,
    introduction: introductionFor(topics.length),
    // Kept on the session, so answering and stopping never need the run again.
    fixFirstHints: run.fix_first.map((f) => f.text),
    topics,
  };
  await (deps.store ?? fileInterviewStore).save(session);
  return session;
}

async function safeWrite(writer: QuestionWriter, topic: Topic, difficulty: Difficulty): Promise<string> {
  try {
    return await writer.write(topic, difficulty);
  } catch {
    return new TemplateQuestionWriter().write(topic, difficulty);
  }
}

async function safeReply(writer: QuestionWriter, turn: Turn): Promise<Reply> {
  try {
    return await writer.reply(turn);
  } catch (err) {
    console.error("[hot-seat] Using a template reply:", String(err instanceof Error ? err.message : err).slice(0, 300));
    return new TemplateQuestionWriter().reply(turn);
  }
}

/** Worth pushing back on: it dodged, had no facts or contradicted the evidence. Unscored answers are never weak. */
const isWeak = ({ labels, admitsUnknown }: JudgeResult): boolean =>
  labels !== null && !admitsUnknown && Object.values(labels).includes(0);

function nextStep(session: InterviewSession, current: Question, judged: JudgeResult): NextStep {
  const topicId = current.followUpOf ?? current.id;
  const followUps = session.questions.filter((q) => q.followUpOf === topicId).length;
  // Follow-ups reuse a topic, so only first questions count towards the topics covered.
  const askedTopics = session.questions.filter((q) => q.followUpOf === null).length;
  const topicsLeft = Math.min(MAX_BASE_QUESTIONS, session.topics.length) - askedTopics;

  // A follow-up may not use up a question that a later topic needs.
  const hasRoom = session.questions.length + Math.max(topicsLeft, 0) < MAX_QUESTIONS;
  if (isWeak(judged) && followUps < MAX_FOLLOW_UPS_PER_TOPIC && hasRoom) {
    // Same evidence as the question that was dodged; an agent can have several topics.
    const topic: Topic = { sourceType: current.sourceType, text: current.text, evidenceRef: current.evidenceRef };
    return { kind: "follow_up", topic, attempt: followUps + 1 };
  }
  const topic = session.topics[askedTopics];
  return topic && topicsLeft > 0 ? { kind: "next_topic", topic } : { kind: "close" };
}

function historyOf(session: InterviewSession): Exchange[] {
  const questionText = new Map(session.questions.map((q) => [q.id, q.text]));
  return session.answers.map((a) => ({ question: questionText.get(a.questionId) ?? "", answer: a.text }));
}

async function maybeLiveCheck(text: string, enabled: boolean, produck?: ProduckClient): Promise<LiveCheck | null> {
  if (!enabled) return null;
  const claim = extractGithubStarClaim(text);
  if (!claim) return null;
  return verifyStarClaim(claim, produck);
}

export async function submitAnswer(
  sessionId: string,
  text: string,
  deps: LoopDeps,
  transcriptSource: Answer["transcriptSource"] = "typed"
): Promise<{ session: InterviewSession; done: boolean }> {
  const store = deps.store ?? fileInterviewStore;
  const session = await store.load(sessionId);
  if (!session) throw new Error(`Unknown session: ${sessionId}`);
  if (session.status === "finished") return { session, done: true };

  const current = session.questions.find((q) => q.id === session.currentQuestionId);
  if (!current) throw new Error("No active question");

  // Neither needs the other's result.
  const [judged, liveCheck] = await Promise.all([
    deps.judge.judge(text, current.evidenceRef, current.text),
    maybeLiveCheck(text, deps.liveCheckEnabled !== false, deps.produck),
  ]);

  if (judged.asksBack && (current.clarified ?? 0) < MAX_CLARIFICATIONS) {
    // They asked Dot something, so there is no answer to keep or score yet.
    const topic: Topic = { sourceType: current.sourceType, text: current.text, evidenceRef: current.evidenceRef };
    const reply = await safeReply(deps.writer, {
      difficulty: session.difficulty,
      history: [...historyOf(session), { question: current.text, answer: text }],
      labels: null,
      admitsUnknown: false,
      liveCheck: null,
      next: { kind: "clarify", topic },
    });
    current.reaction = reply.reaction;
    current.text = reply.question ?? current.text;
    current.clarified = (current.clarified ?? 0) + 1;
    await store.save(session);
    return { session, done: false };
  }

  const answer: Answer = {
    questionId: current.id,
    text,
    transcriptSource,
    labels: judged.labels,
    uncheckedClaims: judged.uncheckedClaims,
    founderSaidNotVerified: judged.founderSaidNotVerified,
    liveCheck,
  };
  session.answers.push(answer);

  const next = nextStep(session, current, judged);
  // Sequential: whether to push back or move on depends on the labels.
  const reply = await safeReply(deps.writer, {
    difficulty: session.difficulty,
    history: historyOf(session),
    labels: judged.labels,
    admitsUnknown: judged.admitsUnknown ?? false,
    liveCheck,
    next,
  });

  if (next.kind !== "close" && reply.question) {
    const number = session.questions.length + 1;
    const isFollowUp = next.kind === "follow_up";
    const question = buildQuestion(
      `${session.id}-${isFollowUp ? "f" : "q"}${number}`,
      next.topic,
      reply.question,
      isFollowUp ? current.followUpOf ?? current.id : null,
      reply.reaction
    );
    session.questions.push(question);
    session.currentQuestionId = question.id;
    session.askedCount = session.questions.length;
  } else {
    session.status = "finished";
    session.currentQuestionId = null;
    session.closingRemark = reply.reaction;
    session.scorecard = buildScorecard(session.questions, session.answers, session.fixFirstHints);
  }

  await store.save(session);
  return { session, done: session.status === "finished" };
}

export async function stopSession(sessionId: string, store: InterviewStore = fileInterviewStore): Promise<InterviewSession> {
  const session = await store.load(sessionId);
  if (!session) throw new Error(`Unknown session: ${sessionId}`);
  if (session.status === "finished") return session;
  session.status = "finished";
  session.currentQuestionId = null;
  session.scorecard = buildScorecard(session.questions, session.answers, session.fixFirstHints);
  await store.save(session);
  return session;
}