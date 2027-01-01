import type { Answer, Fix, Question, Scorecard, ScorecardCheck } from "./types";

export function sumLabels(labels: { direct: number; specific: number; consistent: number } | null): number {
  if (!labels) return 0;
  return labels.direct + labels.specific + labels.consistent;
}

/** Three labels of up to 2 points each. */
const MAX_ANSWER_SCORE = 6;

/** Unscored answers rank below a score of 0. */
const rankingScore = (card: ScorecardCheck): number => (card.labels ? sumLabels(card.labels) : -1);

const SEVERITY_RANK: Record<"critical" | "warning" | "info", number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

export function buildScorecard(
  questions: Question[],
  answers: Answer[],
  fixFirstHints: string[] = []
): Scorecard {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const cards: ScorecardCheck[] = [];
  // A first question and its follow-ups form one topic, listed under the first question's id.
  const bestByTopic = new Map<string, ScorecardCheck>();

  for (const ans of answers) {
    const q = byId.get(ans.questionId);
    if (!q) continue;
    const card: ScorecardCheck = {
      questionId: ans.questionId,
      questionText: q.text,
      answerText: ans.text,
      labels: ans.labels,
      evidence: q.evidenceRef,
      uncheckedClaims: ans.uncheckedClaims,
      liveCheck: ans.liveCheck ?? null,
      followUpOf: q.followUpOf,
      counted: false,
    };
    cards.push(card);
    const topicId = q.followUpOf ?? q.id;
    const best = bestByTopic.get(topicId);
    if (!best || rankingScore(card) > rankingScore(best)) bestByTopic.set(topicId, card);
  }

  // Only the best answer counts: adding them all up would reward weak answers for earning follow-ups.
  const scored = [...bestByTopic.values()].filter((card) => card.labels !== null);
  for (const card of scored) card.counted = true;

  const ranked = [...bestByTopic].sort(([, a], [, b]) => {
    const byScore = rankingScore(a) - rankingScore(b);
    if (byScore !== 0) return byScore;
    return SEVERITY_RANK[a.evidence.severity ?? "info"] - SEVERITY_RANK[b.evidence.severity ?? "info"];
  });

  const answerFixes: Fix[] = ranked.slice(0, 3).map(([topicId, card]) => ({
    text: `Fix answer: ${byId.get(topicId)?.text ?? card.questionText}`,
    questionId: topicId,
    evidence: card.evidence,
  }));

  const top3Fixes: Fix[] = [
    ...fixFirstHints.map((text) => ({ text })),
    ...answerFixes,
  ].slice(0, 3);

  return {
    totalScore: scored.reduce((sum, card) => sum + sumLabels(card.labels), 0),
    maxScore: scored.length * MAX_ANSWER_SCORE,
    answers: cards,
    top3Fixes,
  };
}
