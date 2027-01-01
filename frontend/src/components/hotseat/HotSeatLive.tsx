'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { still } from '@/lib/draw';
import { factsOf, type Difficulty, type Labels, type Scorecard } from '@/lib/hotSeatApi';
import { VoiceBall } from '@/lib/voiceBall';
import AgentNote from './AgentNote';
import { useInterview, type Phase, type Turn } from './useInterview';

const GOOD = '#22B573';
const MID = '#FFC03D';
const BAD = '#FF6A3D';
const TONES: Difficulty[] = ['friendly', 'realistic', 'tough'];
/** The newest words heard may still change, so they are shown in grey. */
const UNSURE_WORDS = 2;

const scoreColour = (score: number | null): string => (score === null ? '#FFFFFF' : score >= 5 ? GOOD : score >= 3 ? MID : BAD);

export default function HotSeatLive() {
  const interview = useInterview();
  const { phase, turns, question, scores, topic, mood, draft, typing, muted, voiceOn, scorecard, error, startupName, check, greeting } = interview;
  const { start, frame, unlockSound } = interview;
  const router = useRouter();
  const [tone, setTone] = useState<Difficulty>('realistic');
  const [runId, setRunId] = useState<string>();
  const [seconds, setSeconds] = useState(0);
  const ballRef = useRef<HTMLCanvasElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  // "Take the seat" counts as the click that browsers need before they allow sound, so Dot starts at once.
  // A visitor who opens this address directly sees the start button instead.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const asked = query.get('tone') as Difficulty | null;
    const run = query.get('run') ?? undefined;
    const picked = asked && TONES.includes(asked) ? asked : 'realistic';
    setTone(picked);
    setRunId(run);
    void unlockSound().then((allowed) => allowed && start(picked, run));
  }, [start, unlockSound]);

  useEffect(() => {
    const ball = new VoiceBall();
    let last = performance.now();
    let id = requestAnimationFrame(function loop(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const look = frame(dt);
      if (ballRef.current) ball.draw(ballRef.current, dt, look.mood, look.level, still());
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [frame]);

  const running = phase !== 'ready' && phase !== 'starting' && phase !== 'end';
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    // The scorecard is read from its top; everything before it follows the newest words.
    const result = phase === 'end' ? log.querySelector('.hs-h2') : null;
    const top = result ? log.scrollTop + result.getBoundingClientRect().top - log.getBoundingClientRect().top - 16 : log.scrollHeight;
    log.scrollTo({ top, behavior: still() ? 'auto' : 'smooth' });
  }, [turns, draft, phase, typing, question, check]);

  const begin = async () => {
    setSeconds(0);
    await interview.allowSound();
    void start(tone, runId);
  };
  const report = runId ? `/evaluation?run=${encodeURIComponent(runId)}` : '/report';
  const leave = async () => {
    if (!(await interview.leave())) router.push(runId ? report : '/hotseat');
  };

  const talking = phase === 'ai' || phase === 'preparing';
  const { status, tip } = describe({ phase, mood, muted, typing, scorecard, asking: check.state === 'asking', greeting });
  const facts = question && phase !== 'end' ? factsOf(question) : [];
  const heard: Turn | null =
    phase === 'you' && !typing ? { id: 0, who: 'you', words: draft ? draft.split(/\s+/) : [], shown: Infinity } : null;
  const checkIn: Turn | null =
    heard && check.state !== 'none' ? { id: -1, who: 'ai', words: [check.line], shown: Infinity } : null;
  const log = [...turns, heard, checkIn].filter((turn): turn is Turn => turn !== null);

  return (
    <div className="graph-bg hs-page">
      <div className="hs-frame">
        <header className="hs-top">
          <span className="hs-logo">Voice session</span>
          {scores.length > 0 && (
            <div className="hs-where">
              {scores.map((score, i) => (
                <span key={i} className="hs-dot" style={{ background: scoreColour(score) }} aria-hidden="true" />
              ))}
              <span style={{ marginLeft: 4 }} role="status">
                {phase === 'end' ? 'Finished' : `Topic ${topic} of ${scores.length}${question?.followUpOf ? ', follow-up' : ''}`}
              </span>
              <span className="hs-soft">
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
              </span>
            </div>
          )}
          <button type="button" className="b hs-leave" onClick={leave}>
            Leave the seat
          </button>
        </header>

        <main className="hs-live">
          <section className="hs-voice" aria-label="Voice">
            <button
              type="button"
              className="b hs-stage"
              onClick={interview.cutIn}
              disabled={!talking}
              aria-label={talking ? 'Cut in while Dot is talking' : 'Voice activity'}
            >
              <canvas ref={ballRef} className="cv" aria-hidden="true" />
            </button>
            <h1 className="hs-status" aria-live="polite">{status}</h1>
            <p className="hs-tip">{tip}</p>
            {running && (
              <div className="hs-controls">
                <Control pressed={muted} onClick={() => interview.setMuted(!muted)} label={muted ? 'Unmute' : 'Mute'}>
                  <path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />
                  {muted && <path d="M4 3L20 21" />}
                </Control>
                <Control pressed={voiceOn} onClick={() => interview.setVoiceOn(!voiceOn)} label={voiceOn ? 'Voice on' : 'Voice off'}>
                  <path d="M4 9v6h4l5 4V5L8 9z" />
                  <path d={voiceOn ? 'M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11' : 'M17 9.5l5 5M22 9.5l-5 5'} />
                </Control>
                <Control pressed={typing} onClick={() => interview.switchTyping(!typing)} label={typing ? 'Speak instead' : 'Type instead'}>
                  <path d="M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8" />
                </Control>
              </div>
            )}
          </section>

          <section className="hs-panel" aria-label="What’s being said">
            {facts.length > 0 && (
              <div className="hs-facts" data-sides={facts.length}>
                {facts.map(({ from, fact }) => (
                  <div key={from + fact}>
                    <span className="hs-small">{from}</span>
                    <span className="hs-fact">{fact}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="hs-log" ref={logRef} tabIndex={0} aria-label="Transcript">
              {phase === 'ready' && <Welcome tone={tone} onTone={setTone} own={runId !== undefined} />}
              {log.map((turn, i) => (
                <Line key={turn.id} turn={turn} faded={i < log.length - 2} unsure={turn === heard ? UNSURE_WORDS : 0}
                  waiting={turn === heard && !draft ? (muted ? 'You’re muted' : 'Your words will appear here as you speak') : undefined} />
              ))}
              {phase === 'end' && scorecard && <Result scorecard={scorecard} />}
            </div>

            <div className="hs-foot">
              {error && <p role="alert" className="hs-error">{error}</p>}
              {phase === 'ready' && (
                <button type="button" className="b go hs-main" onClick={begin}>
                  {error ? 'Try again' : 'Start talking'}
                </button>
              )}
              {phase === 'you' && typing && (
                <>
                  <label htmlFor="hs-answer" className="hs-small">Your answer</label>
                  <div className="hs-type">
                    <textarea
                      id="hs-answer"
                      autoFocus
                      rows={2}
                      maxLength={5000}
                      value={draft}
                      onChange={(e) => interview.setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        void interview.answer();
                      }}
                    />
                    <button type="button" className="b go" onClick={interview.answer} disabled={!draft.trim()}>Say it</button>
                  </div>
                </>
              )}
              {phase === 'you' && !typing && (draft ? (
                <div className="hs-row">
                  <p className="hs-small">Just pause when you’re finished, and Dot carries on.</p>
                  <button type="button" className="b hs-ctl" onClick={() => interview.switchTyping(true)}>Fix the words</button>
                </div>
              ) : (
                <p className="hs-small">Answer out loud, then just stop talking. Your browser turns your speech into text, and may send the audio to its maker to do it.</p>
              ))}
              {phase === 'end' && (
                <div className="hs-row">
                  <button type="button" className="b hs-ctl" onClick={begin}>Go again</button>
                  <Link href={report} className="go hs-main">Back to the report</Link>
                </div>
              )}
              {(talking || phase === 'starting' || phase === 'checking') && (
                <p className="hs-small">
                  {phase === 'checking'
                    ? 'Comparing what you said with the evidence'
                    : runId
                      ? `Practice with Dot, an AI investor, about ${startupName || 'your startup'}. The questions come from your report.`
                      : `Practice with Dot, an AI investor, about ${startupName || 'Kettle Clinic'}, a made-up startup.`}
                </p>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

function describe({ phase, mood, muted, typing, scorecard, asking, greeting }: {
  phase: Phase;
  mood: string;
  muted: boolean;
  typing: boolean;
  scorecard: Scorecard | null;
  asking: boolean;
  greeting: boolean;
}): { status: string; tip: string } {
  switch (phase) {
    case 'ready': return { status: 'Ready when you are', tip: '' };
    case 'starting': return { status: 'Dot is sitting down', tip: '' };
    case 'checking': return { status: 'Checking the evidence', tip: '' };
    // The verdict on the last answer fills the wait for the voice.
    case 'preparing': return {
      status: mood === 'good' ? 'That holds up' : mood === 'hot' ? 'Not convinced yet' : 'Dot is thinking',
      tip: 'Tap the ball to read it now',
    };
    case 'ai': return { status: 'Dot is talking', tip: 'Tap the ball to cut in' };
    case 'you':
      if (asking) return { status: 'Dot is checking in', tip: '' };
      if (greeting && !muted) return { status: 'Ready?', tip: 'Say “ready”, or just wait' };
      if (typing) return { status: 'Your turn', tip: 'Take your time' };
      return muted ? { status: 'You’re muted', tip: 'Unmute to answer, or type' } : { status: 'Listening', tip: 'Take your time' };
    case 'end': return {
      status: scorecard?.maxScore ? `${scorecard.totalScore} out of ${scorecard.maxScore}` : 'Not scored',
      tip: scorecard?.maxScore ? 'Each topic is scored on being direct, specific and consistent.' : 'The answers could not be scored this time.',
    };
  }
}

function Control({ pressed, onClick, label, children }: { pressed: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button type="button" className="b hs-ctl" onClick={onClick} aria-pressed={pressed}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
      <span className="hs-ctl-text">{label}</span>
    </button>
  );
}

function Line({ turn, faded, unsure, waiting }: { turn: Turn; faded: boolean; unsure: number; waiting?: string }) {
  const words = turn.words.slice(0, turn.shown);
  const sure = words.slice(0, Math.max(0, words.length - unsure)).join(' ');
  const rest = waiting ?? (unsure ? words.slice(-unsure).join(' ') : '');
  return (
    <div className="hs-turn" style={{ opacity: faded ? 0.55 : 1 }}>
      <div className="hs-who">
        <span style={{ background: turn.who === 'ai' ? '#16181D' : '#2F4BFF' }} />
        {turn.who === 'ai' ? 'Dot (AI investor)' : 'You'}
      </div>
      <p className="hs-said">
        {sure} <span style={{ color: '#6B7280' }}>{rest}</span>
      </p>
      {turn.note && <AgentNote note={turn.note} />}
    </div>
  );
}

function Welcome({ tone, onTone, own }: { tone: Difficulty; onTone: (tone: Difficulty) => void; own: boolean }) {
  return (
    <div>
      <p className="hs-said">
        {own
          ? 'Dot, our AI investor, has read the report on your startup.'
          : 'Dot, our AI investor, has read the report on Kettle Clinic, our sample startup. You’re the founder.'}
      </p>
      <p style={{ margin: '14px 0 22px', color: '#3C424F' }}>
        Dot asks out loud and you answer out loud, like a call. Pause when you’re finished, and Dot carries on. Your browser will ask to use your microphone. About 5 minutes.
      </p>
      <div role="group" aria-label="How tough should it be?" className="hs-tones">
        {TONES.map((name) => (
          <button key={name} type="button" className="b" onClick={() => onTone(name)} aria-pressed={name === tone}>{name}</button>
        ))}
      </div>
    </div>
  );
}

const LABEL_NAMES: [keyof Labels, string][] = [['direct', 'Direct'], ['specific', 'Specific'], ['consistent', 'Consistent']];

function Result({ scorecard }: { scorecard: Scorecard }) {
  const first = scorecard.top3Fixes;
  const topics = scorecard.answers.filter((a) => a.counted);
  return (
    <div>
      {first.length > 0 && (
        <>
          <h2 className="hs-h2">Fix first</h2>
          <ol className="hs-fixes">{first.map((fix) => <li key={fix.text}>{fix.text}</li>)}</ol>
        </>
      )}
      {topics.length > 0 && (
        <>
          <h2 className="hs-h2">Your best answer on each topic</h2>
          <table className="hs-scores">
            <thead>
              <tr>
                <th scope="col">Question</th>
                {LABEL_NAMES.map(([key, name]) => <th key={key} scope="col">{name}</th>)}
              </tr>
            </thead>
            <tbody>
              {topics.map((a) => (
                <tr key={a.questionId}>
                  <th scope="row">{a.questionText}</th>
                  {LABEL_NAMES.map(([key]) => (
                    <td key={key}><span style={{ background: [BAD, MID, GOOD][a.labels![key]] }}>{a.labels![key]}</span></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
