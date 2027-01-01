'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { still } from '@/lib/draw';
import {
  agentName,
  introductionClip,
  phraseClip,
  PHRASES,
  questionClip,
  reactionClip,
  readInterview,
  sendAnswer,
  startInterview,
  stopInterview,
  type Difficulty,
  type Labels,
  type Phrase,
  type Question,
  type Scorecard,
  type Session,
} from '@/lib/hotSeatApi';
import { canListen, Listener } from '@/lib/listener';
import { Speaker } from '@/lib/speaker';
import { NO_CHECK, nextStep, type Check } from '@/lib/turnTaking';
import type { Mood } from '@/lib/voiceBall';

/** `preparing` is the wait for Dot's voice; the words are ready and a tap shows them. */
export type Phase = 'ready' | 'starting' | 'preparing' | 'ai' | 'you' | 'checking' | 'end';

export interface Note {
  text: string;
  tone: 'g' | 'r' | 'o';
  agent: string;
}

export interface Turn {
  id: number;
  who: 'ai' | 'you';
  words: string[];
  shown: number;
  note?: Note;
}

/** Asks for a clip the first time it is called, and returns the same one after that. */
type GetClip = () => Promise<ArrayBuffer | null>;

function once(load: GetClip): GetClip {
  let clip: Promise<ArrayBuffer | null> | null = null;
  return () => (clip ??= load());
}

/** The line being spoken now. */
interface Speech {
  turnId: number;
  words: string[];
  shown: number;
  /** Seconds since the last word, when there is no sound to follow. */
  wait: number;
  sounding: boolean;
  clip: GetClip | null;
  finish: () => void;
}

/** Longest wait for speech before the words are shown without it. */
const MAX_VOICE_WAIT_MS = 15_000;
/** Said the moment an answer ends, in turn, so there is never a silence while Dot works out its reply. */
const FILLERS: Phrase[] = ['one-second', 'got-you', 'let-me-think'];
/** Dot said "Ready when you are": silence this long means yes. */
const READY_MS = 5_000;
/** Out of 6: an answer this good turns the ball green. */
const HOLDS_UP = 5;

const total = (labels: Labels): number => labels.direct + labels.specific + labels.consistent;
const isWeak = (labels: Labels): boolean => Object.values(labels).includes(0);

function moodAfter(labels: Labels | null | undefined): Mood {
  if (!labels) return 'ai';
  if (isWeak(labels)) return 'hot';
  return total(labels) >= HOLDS_UP ? 'good' : 'ai';
}

/** What an agent scribbles under the answer. Nothing when it was not scored. */
function noteFor(labels: Labels | null | undefined, agent: string): Note | undefined {
  if (!labels) return undefined;
  const note = (text: string, tone: Note['tone']): Note => ({ text, tone, agent: agentName(agent) });
  if (labels.consistent === 0) return note('doesn’t match', 'r');
  if (labels.direct === 0) return note('not an answer yet', 'r');
  if (labels.specific === 0) return note('no specifics', 'r');
  if (labels.consistent === 2) return note('matches', 'g');
  return note('can’t confirm this', 'o');
}

/** The best answer so far on each topic, in order; null when there is none. */
function topicScores(session: Session, topicCount: number): (number | null)[] {
  const scores: (number | null)[] = session.questions
    .filter((q) => q.followUpOf === null)
    .map((first) => {
      const ids = session.questions.filter((q) => q.id === first.id || q.followUpOf === first.id).map((q) => q.id);
      const scored = session.answers.flatMap((a) => (a.labels && ids.includes(a.questionId) ? [total(a.labels)] : []));
      return scored.length ? Math.max(...scored) : null;
    });
  return Array.from({ length: topicCount }, (_, i) => scores[i] ?? null);
}

/** How long a word takes to say, in seconds. */
const wordTime = (word: string): number => 0.13 + word.length * 0.032 + (/[.?!,]$/.test(word) ? 0.3 : 0);

/** How far into the line the first `count` words reach, 0 to 1. */
function shareSaid(words: string[], count: number): number {
  const time = (part: string[]) => part.reduce((sum, word) => sum + wordTime(word), 0);
  return time(words.slice(0, count)) / time(words);
}

function wordsSaid(words: string[], progress: number): number {
  const times = words.map(wordTime);
  let left = progress * times.reduce((a, b) => a + b, 0);
  let n = 0;
  while (n < words.length && left > 0) left -= times[n++];
  return n;
}

export function useInterview() {
  const [phase, setPhase] = useState<Phase>('ready');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const [scores, setScores] = useState<(number | null)[]>([]);
  const [topic, setTopic] = useState(0);
  const [mood, setMood] = useState<Mood>('ai');
  const [draft, setDraftState] = useState('');
  const [typing, setTypingState] = useState(false);
  const [muted, setMutedState] = useState(false);
  const [voiceOn, setVoiceOnState] = useState(true);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [error, setError] = useState('');
  const [startupName, setStartupName] = useState('');
  const [greeting, setGreetingState] = useState(false);
  const [check, setCheckState] = useState<Check>(NO_CHECK);

  // What the animation loop and the async steps read; React state alone would be a step behind for them.
  const live = useRef({
    phase: 'ready' as Phase,
    mood: 'ai' as Mood,
    /** Goes up whenever the interview is restarted or left, so that older steps stop. */
    run: 0,
    sessionId: '',
    answered: 0,
    topicCount: 0,
    question: null as Question | null,
    speech: null as Speech | null,
    skipWait: null as (() => void) | null,
    /** The lines still to be said, so that turning the voice on can ask for their sound at once. */
    clips: [] as GetClip[],
    check: NO_CHECK as Check,
    phrases: null as Record<Phrase, GetClip> | null,
    questionClip: null as GetClip | null,
    fillers: 0,
    /** Waiting for the founder to say they are ready. */
    greeting: false,
    nextTurn: 1,
    draft: '',
    spoke: false,
    typing: false,
    muted: false,
    voiceOn: true,
    /** Rises when words are heard and then fades: the ball's sign that it hears you. */
    hearing: 0,
    clock: 0,
    ready: null as ((reply: string) => void) | null,
  }).current;
  const speaker = useRef<Speaker | null>(null);
  const listener = useRef<Listener | null>(null);

  const go = useCallback((next: Phase) => { live.phase = next; setPhase(next); }, [live]);
  const feel = useCallback((next: Mood) => { live.mood = next; setMood(next); }, [live]);
  const setDraft = useCallback((text: string) => { live.draft = text; setDraftState(text); }, [live]);
  const setTyping = useCallback((on: boolean) => { live.typing = on; setTypingState(on); }, [live]);
  const setGreeting = useCallback((on: boolean) => { live.greeting = on; setGreetingState(on); }, [live]);
  const setCheck = useCallback((next: Check) => { live.check = next; setCheckState(next); }, [live]);
  const ask = useCallback((next: Question) => { live.question = next; setQuestion(next); }, [live]);

  const listen = useCallback(() => {
    // Not while Dot is asking: the microphone would hear it.
    if (live.phase === 'you' && !live.typing && !live.muted && live.check.state !== 'asking') listener.current?.start(live.draft);
    else listener.current?.stop();
  }, [live]);

  useEffect(() => {
    speaker.current = new Speaker();
    listener.current = new Listener({
      onText: (text) => {
        live.hearing = 1;
        live.spoke = true;
        setError('');
        setDraft(text);
      },
      onSilence: () => setError('Nothing heard yet. Check which microphone your browser is using, or type instead.'),
      onFail: (message) => {
        setError(message);
        setTyping(true);
      },
    });
    return () => {
      live.run += 1;
      speaker.current?.close();
      listener.current?.stop();
    };
  }, [live, setDraft, setTyping]);

  const addTurn = useCallback((who: Turn['who'], text: string, shown?: number): Turn => {
    const words = text.trim().split(/\s+/);
    const turn: Turn = { id: live.nextTurn++, who, words, shown: shown ?? words.length };
    setTurns((all) => [...all, turn]);
    return turn;
  }, [live]);

  const reveal = useCallback((turnId: number, shown: number) => {
    setTurns((all) => all.map((t) => (t.id === turnId ? { ...t, shown } : t)));
  }, []);

  /** Starts the sound of the current line, from the word that has been reached. */
  const sound = useCallback(async () => {
    const speech = live.speech;
    const clip = await speech?.clip?.();
    if (!speech || !clip || live.speech !== speech || speech.sounding || !live.voiceOn) return;
    speech.sounding = true;
    if (!(await speaker.current!.play(clip, speech.finish, shareSaid(speech.words, speech.shown)))) speech.sounding = false;
  }, [live]);

  /** Says one line, aloud when possible, and resolves when it is finished or cut short. */
  const say = useCallback(async (text: string, clip: GetClip | null) => {
    const run = live.run;
    let ready = false;
    if (clip && live.voiceOn) {
      go('preparing');
      ready = !!(await Promise.race([
        clip(),
        new Promise<null>((resolve) => { live.skipWait = () => resolve(null); }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), MAX_VOICE_WAIT_MS)),
      ]));
      live.skipWait = null;
      if (live.run !== run) return;
    }
    go('ai');
    const turn = addTurn('ai', text, 0);
    await new Promise<void>((resolve) => {
      const speech: Speech = {
        turnId: turn.id, words: turn.words, shown: 0, wait: 0, sounding: false, clip,
        finish: () => {
          if (live.speech !== speech) return;
          live.speech = null;
          speaker.current?.stop();
          reveal(turn.id, turn.words.length);
          resolve();
        },
      };
      live.speech = speech;
      if (ready) void sound();
    });
    live.clips = live.clips.filter((waiting) => waiting !== clip);
  }, [live, go, addTurn, reveal, sound]);

  const yourTurn = useCallback(() => {
    setCheck(NO_CHECK);
    setDraft('');
    live.spoke = false;
    go('you');
    listen();
  }, [live, go, listen, setCheck, setDraft]);

  /** Plays a short line. Resolves when it is over, or at once when there is no sound for it yet. */
  const utter = useCallback(async (name: Phrase, wait: boolean) => {
    if (!live.voiceOn || !live.phrases) return;
    const clip = await Promise.race([live.phrases[name](), new Promise<null>((none) => setTimeout(() => none(null), wait ? 4_000 : 50))]);
    if (!clip) return;
    await new Promise<void>((over) => {
      // Stopping a clip does not report its end, so this never waits longer than a short line takes.
      setTimeout(over, 4_000);
      void speaker.current!.play(clip, over).then((playing) => { if (!playing) over(); });
    });
  }, [live]);

  const finish = useCallback(async (session: Session) => {
    setScorecard(session.scorecard);
    setScores(topicScores(session, live.topicCount));
    listener.current?.stop();
    if (session.closingRemark) await say(session.closingRemark, once(() => reactionClip(live.sessionId)));
    feel('ai');
    go('end');
  }, [live, say, feel, go]);

  const start = useCallback(async (difficulty: Difficulty, runId?: string) => {
    const run = ++live.run;
    live.answered = 0;
    setGreeting(false);
    live.clips = [];
    speaker.current?.stop();
    setTurns([]);
    setScorecard(null);
    setError('');
    setTyping(!canListen());
    feel('ai');
    go('starting');
    try {
      const begun = await startInterview(difficulty, runId);
      if (live.run !== run) return;
      live.sessionId = begun.sessionId;
      // Asked for together, so the question is ready by the time the introduction ends.
      const clips = [once(() => introductionClip(begun.sessionId)), once(() => questionClip(begun.sessionId))];
      live.clips = clips;
      const phrase = (name: Phrase) => once(() => phraseClip(begun.sessionId, name));
      live.phrases = Object.fromEntries((Object.keys(PHRASES) as Phrase[]).map((name) => [name, phrase(name)])) as Record<Phrase, GetClip>;
      live.questionClip = clips[1];
      if (live.voiceOn) [...clips, ...Object.values(live.phrases)].forEach((clip) => void clip());
      const session = await readInterview(begun.sessionId);
      if (live.run !== run) return;
      live.topicCount = Math.min(5, session.topics.length);
      setScores(topicScores(session, live.topicCount));
      setTopic(1);
      setStartupName(begun.startupName);
      await say(begun.introduction, clips[0]);
      if (live.run !== run) return;
      if (!live.typing) {
        setGreeting(true);
        yourTurn();
        const reply = await new Promise<string>((resolve) => { live.ready = resolve; });
        if (live.run !== run) return;
        setGreeting(false);
        listener.current?.stop();
        if (reply) addTurn('you', reply);
        go('preparing');
        await utter('lets-start', false);
        if (live.run !== run) return;
      }
      ask(begun.question);
      await say(begun.question.text, clips[1]);
      if (live.run === run) yourTurn();
    } catch (err) {
      if (live.run !== run) return;
      setError((err as Error).message);
      go('ready');
    }
  }, [live, addTurn, ask, feel, go, say, setGreeting, setTyping, utter, yourTurn]);

  const answer = useCallback(async () => {
    const text = live.draft.trim();
    if (live.greeting) return live.ready?.(text);
    if (live.phase !== 'you' || !text || !live.question) return;
    const run = live.run;
    const asked = live.question;
    go('checking');
    setCheck(NO_CHECK);
    speaker.current?.stop();
    listener.current?.stop();
    setError('');
    const turn = addTurn('you', text);
    const filler = utter(FILLERS[live.fillers++ % FILLERS.length], false);
    try {
      // The reply can be lost after the answer was saved, so the saved interview decides what happened.
      const failure = await sendAnswer(live.sessionId, text, live.spoke ? 'voice' : 'typed').then(() => null, (err: Error) => err);
      const session = await readInterview(live.sessionId).catch((err: Error) => { throw failure ?? err; });
      if (live.run !== run) return;
      const current = session.questions.find((q) => q.id === session.currentQuestionId);
      // They asked Dot something: nothing was scored, and the same question comes back explained.
      const explained = current?.id === asked.id && (current.clarified ?? 0) > (asked.clarified ?? 0);
      if (!explained && session.answers.length <= live.answered) throw failure ?? new Error('Your answer was not saved. Please send it again.');
      live.answered = session.answers.length;

      if (explained) feel('ai');
      else {
        const labels = session.answers[session.answers.length - 1].labels;
        setTurns((all) => all.map((t) => (t.id === turn.id ? { ...t, note: noteFor(labels, asked.evidenceRef.agent) } : t)));
        setScores(topicScores(session, live.topicCount));
        feel(moodAfter(labels));
      }
      if (session.scorecard || !current) {
        await filler;
        return live.run === run ? await finish(session) : undefined;
      }

      // Two clips made at once: the short reaction is ready first and covers the wait for the question.
      const clips = [once(() => reactionClip(live.sessionId)), once(() => questionClip(live.sessionId))];
      live.clips = clips;
      live.questionClip = clips[1];
      if (live.voiceOn) clips.forEach((clip) => void clip());
      await filler;
      if (live.run !== run) return;
      if (current.reaction) await say(current.reaction, clips[0]);
      if (live.run !== run) return;
      ask(current);
      setTopic(session.questions.filter((q) => q.followUpOf === null).length);
      await say(current.text, clips[1]);
      if (live.run === run) yourTurn();
    } catch (err) {
      if (live.run !== run) return;
      // Nothing is lost: the answer goes back into the box, ready to send again.
      setTurns((all) => all.filter((t) => t.id !== turn.id));
      setError((err as Error).message);
      setTyping(true);
      go('you');
    }
  }, [live, addTurn, ask, feel, finish, go, say, setCheck, setTyping, utter, yourTurn]);

  /** Says the question again. */
  const repeat = useCallback(async () => {
    const run = live.run;
    const asked = live.question;
    if (!asked) return;
    listener.current?.stop();
    addTurn('you', live.draft);
    await say(asked.text, live.questionClip);
    if (live.run === run) yourTurn();
  }, [live, addTurn, say, yourTurn]);

  /** Says a short line in the middle of an answer, then listens again. */
  const interject = useCallback(async (text: string, name: 'check-in' | 'take-your-time') => {
    const line = PHRASES[name];
    const asking: Check = { state: 'asking', answer: text, line };
    setCheck(asking);
    listener.current?.stop();
    await utter(name, true);
    // Sending, typing or leaving in the meantime replaces the check.
    if (live.check !== asking) return;
    setCheck({ state: name === 'check-in' ? 'asked' : 'thinking', answer: text, line });
    listen();
  }, [live, listen, setCheck, utter]);

  // A pause ends the answer. Every new word starts the wait again.
  useEffect(() => {
    if (phase !== 'you') return;
    if (greeting) {
      // Any reply means yes, and so does saying nothing.
      const id = setTimeout(() => live.ready?.(live.draft), draft ? 1_200 : READY_MS);
      return () => clearTimeout(id);
    }
    const step = typing || muted ? null : nextStep(draft, check);
    if (!step) return;
    const id = setTimeout(() => {
      setDraft(step.answer);
      if (step.do === 'send') void answer();
      else if (step.do === 'repeat') void repeat();
      else void interject(step.answer, step.do === 'ask' ? 'check-in' : 'take-your-time');
    }, step.after);
    return () => clearTimeout(id);
  }, [live, phase, typing, muted, greeting, draft, check, answer, interject, repeat, setDraft]);

  /** Ends the interview early. False when there is nothing to score, so the page can simply be left. */
  const leave = useCallback(async (): Promise<boolean> => {
    if (live.phase === 'end' || live.answered === 0) return false;
    live.run += 1;
    live.speech?.finish();
    setCheck(NO_CHECK);
    speaker.current?.stop();
    listener.current?.stop();
    go('checking');
    try {
      await finish(await stopInterview(live.sessionId));
      return true;
    } catch {
      return false;
    }
  }, [live, finish, go, setCheck]);

  /** Cuts Dot short, or shows the words without waiting for the voice. */
  const cutIn = useCallback(() => {
    live.skipWait?.();
    live.speech?.finish();
  }, [live]);

  const setVoiceOn = useCallback((on: boolean) => {
    live.voiceOn = on;
    setVoiceOnState(on);
    // A line that is already playing carries on silently, so its voice comes back at the right word.
    speaker.current?.setQuiet(!on);
    if (!on) return live.skipWait?.();
    live.clips.forEach((clip) => void clip());
    void speaker.current?.resume().then(sound);
  }, [live, sound]);

  const setMuted = useCallback((on: boolean) => {
    live.muted = on;
    setMutedState(on);
    listen();
  }, [live, listen]);

  const switchTyping = useCallback((on: boolean) => {
    setError('');
    setTyping(on);
    if (live.greeting) live.ready?.('');
    if (live.phase === 'you') {
      setCheck(NO_CHECK);
      speaker.current?.stop();
    }
    listen();
  }, [live, listen, setCheck, setTyping]);

  /** One animation step. Returns how the ball should look. */
  const frame = useCallback((dt: number): { mood: Mood; level: number } => {
    live.clock += dt;
    live.hearing = Math.max(0, live.hearing - dt * 1.6);
    const wave = Math.abs(Math.sin(live.clock * 9) * Math.sin(live.clock * 2.3));
    const speech = live.speech;
    let level = 0;
    if (speech) {
      let shown = speech.shown;
      if (speech.sounding) {
        level = speaker.current?.level ?? 0;
        shown = Math.max(shown, wordsSaid(speech.words, speaker.current?.progress ?? 0));
      } else {
        level = 0.16 + 0.5 * wave;
        speech.wait += dt;
        if (still()) shown = speech.words.length;
        else if (shown === 0 || speech.wait > wordTime(speech.words[shown - 1])) {
          speech.wait = 0;
          shown += 1;
        }
      }
      if (shown > speech.words.length) speech.finish();
      else if (shown !== speech.shown) {
        speech.shown = shown;
        reveal(speech.turnId, shown);
        if (still() && !speech.sounding) speech.finish();
      }
    }
    const { phase: now } = live;
    if (now === 'you') {
      if (live.check.state === 'asking') return { mood: 'ai', level: speaker.current?.level ?? 0 };
      const deaf = live.muted && !live.typing;
      return { mood: deaf ? 'mute' : 'you', level: deaf ? 0 : 0.05 + 0.05 * wave + live.hearing * (0.25 + 0.45 * wave) };
    }
    if (now === 'starting' || now === 'checking') return { mood: 'think', level: speaker.current?.level ?? 0 };
    return { mood: now === 'preparing' && live.mood === 'ai' ? 'think' : live.mood, level };
  }, [live, reveal]);

  const unlockSound = useCallback(() => speaker.current?.unlock() ?? Promise.resolve(false), []);
  const allowSound = useCallback(() => speaker.current?.resume() ?? Promise.resolve(false), []);

  return useMemo(() => ({
    greeting, check, phase, turns, question, scores, topic, mood, draft, typing, muted, voiceOn, scorecard, error, startupName,
    start, answer, leave, cutIn, setVoiceOn, setMuted, switchTyping, setDraft, frame, unlockSound, allowSound,
  }), [
    greeting, check, phase, turns, question, scores, topic, mood, draft, typing, muted, voiceOn, scorecard, error, startupName,
    start, answer, leave, cutIn, setVoiceOn, setMuted, switchTyping, setDraft, frame, unlockSound, allowSound,
  ]);
}
