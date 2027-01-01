// The HotSeat interview, as the browser sees it. Requests go to this website, which adds the secret key: see
// src/server/hotSeatProxy.ts.

export type Difficulty = 'friendly' | 'realistic' | 'tough';

export interface Labels {
  direct: 0 | 1 | 2;
  specific: 0 | 1 | 2;
  consistent: 0 | 1 | 2;
}

export interface Question {
  id: string;
  text: string;
  sourceType: 'conflict' | 'critical' | 'warning' | 'unverified' | 'open_question';
  evidenceRef: { agent: string; evidence: string; source?: string };
  followUpOf: string | null;
  reaction?: string | null;
  /** How often Dot has explained this question. */
  clarified?: number;
}

export interface Scorecard {
  totalScore: number;
  maxScore?: number;
  answers: { questionId: string; questionText: string; labels: Labels | null; followUpOf?: string | null; counted?: boolean }[];
  top3Fixes: { text: string }[];
}

export interface Session {
  questions: Question[];
  currentQuestionId: string | null;
  answers: { questionId: string; labels: Labels | null }[];
  topics: unknown[];
  scorecard: Scorecard | null;
  closingRemark?: string | null;
}

type Clip = { kind: 'url' | 'data-url'; value: string } | null;

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/hotseat${path}`, {
      method: body ? 'POST' : 'GET',
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('The website can’t be reached. Check your connection, then try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(typeof data?.error === 'string' ? data.error : 'Something went wrong. Please try again.');
  return data as T;
}

/** About the founder's own evaluation, or about the sample startup when no run is named. */
export const startInterview = (difficulty: Difficulty, runId?: string) =>
  call<{ sessionId: string; startupName: string; introduction: string; question: Question }>('', { difficulty, runId });

export const sendAnswer = (id: string, text: string, transcriptSource: 'typed' | 'voice') =>
  call<{ done: boolean; question: Question | null; scorecard: Scorecard | null; closingRemark: string | null }>(`/${id}/answers`, { text, transcriptSource });

export const stopInterview = (id: string) => call<{ session: Session }>(`/${id}/stop`, {}).then((r) => r.session);
export const readInterview = (id: string) => call<{ session: Session }>(`/${id}`).then((r) => r.session);

/** The sound of a clip, or null when there is none: the interview then carries on as text. */
async function loadClip(request: Promise<Clip>): Promise<ArrayBuffer | null> {
  try {
    const clip = await request;
    return clip ? await (await fetch(clip.value)).arrayBuffer() : null;
  } catch {
    return null;
  }
}

export const introductionClip = (id: string) =>
  loadClip(call<{ introductionAudio: Clip }>(`/${id}/introduction-audio`).then((r) => r.introductionAudio));
const audioAt = (path: string) => loadClip(call<{ audio: Clip }>(path).then((r) => r.audio));
export const reactionClip = (id: string) => audioAt(`/${id}/reaction-audio`);
export const questionClip = (id: string) => audioAt(`/${id}/question-audio`);

/** Short lines that Dot can say at once. The same words as in the backend's PHRASES. */
export const PHRASES = {
  'check-in': 'Take your time. Is that everything?',
  'take-your-time': 'Sure, take your time.',
  'lets-start': 'Great, let’s get into it.',
  'one-second': 'Okay, one second.',
  'got-you': 'Okay, I hear you. Give me a second.',
  'let-me-think': 'Right, let me think about that.',
};
export type Phrase = keyof typeof PHRASES;
export const phraseClip = (id: string, name: Phrase) => audioAt(`/${id}/phrases/${name}`);

/** Which two things disagree, for the top of the transcript. One side when the finding is not a disagreement. */
export function factsOf({ evidenceRef, sourceType }: Question): { from: string; fact: string }[] {
  const sides = sourceType === 'conflict' ? evidenceRef.evidence.split(' | ') : [];
  const facts = sides.flatMap((side) => {
    const match = /^([a-z_]+): (.+?)(?: — (.+))?$/.exec(side);
    return match ? [{ from: sentenceCase(match[3] ?? agentName(match[1])), fact: match[2] }] : [];
  });
  return facts.length >= 2 ? facts.slice(0, 2) : [{ from: `Found by ${agentName(evidenceRef.agent)}`, fact: evidenceRef.evidence }];
}

const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const agentName = (agent: string): string =>
  agent
    .split('_')
    .map((word) => (['ai', 'dna'].includes(word) ? word.toUpperCase() : sentenceCase(word)))
    .join(' ');
