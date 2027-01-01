'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import HotSeatChair from '@/components/HotSeatChair';
import { HOTSEAT_ROUND, SCORECARD_ROWS } from '@/data/kettleClinic';
import { PixelFire } from '@/lib/draw';

const GOOD = '#22B573';
const MID = '#FFC03D';
const BAD = '#FF6A3D';
const RED = '#DB3F1D';
const STRIP = 8;

export default function HotSeatPage() {
  const [tone, setTone] = useState(1);
  const [q, setQ] = useState(0);
  const [picks, setPicks] = useState<number[]>([]);
  const [scores, setScores] = useState<number[][]>([]);

  const stripRef = useRef<HTMLCanvasElement>(null);
  const stripFireRef = useRef<PixelFire | null>(null);
  const levelRef = useRef(1);

  const sum = (s: number[]) => s[0] + s[1] + s[2];

  useEffect(() => {
    if (q >= HOTSEAT_ROUND.length) {
      levelRef.current = 0;
      return;
    }
    const given = picks.length ? [...scores, HOTSEAT_ROUND[q].answers[picks[picks.length - 1]].s] : scores;
    const heat = given.reduce((n, s) => n + (sum(s) >= 5 ? -1 : 1), 0);
    levelRef.current = Math.max(0, Math.min(3, tone + heat));
  }, [tone, q, picks, scores]);

  const paintStrip = () => {
    const strip = stripRef.current;
    if (!strip || !strip.clientWidth) return;
    const w = Math.max(1, Math.floor(strip.clientWidth / STRIP));
    const h = 8;
    if (!stripFireRef.current || stripFireRef.current.w !== w) {
      stripFireRef.current = new PixelFire(
        w,
        h,
        (x, y) =>
          y === h - 1
            ? Math.max(0, Math.round(levelRef.current * (0.5 + 0.75 * Math.sin(x * 0.41) * Math.sin(x * 0.13 + 1))))
            : 0,
        () => false
      );
    }
    const px = strip.clientWidth / w;
    if (strip.width !== Math.round(strip.clientWidth * 2)) {
      strip.width = Math.round(strip.clientWidth * 2);
      strip.height = 128;
    }
    const c = strip.getContext('2d')!;
    const top = levelRef.current;
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.clearRect(0, 0, strip.clientWidth, 64);
    stripFireRef.current.heat.forEach((v, i) => {
      if (!v) return;
      const p = top > 0 ? v / top : 0;
      c.fillStyle = p > 0.7 && top > 1 ? MID : p > 0.4 && top > 1 ? BAD : RED;
      c.fillRect((i % w) * px, Math.floor(i / w) * STRIP, px - 0.8, STRIP - 0.8);
    });
  };

  useEffect(() => {
    paintStrip();
  }, [tone, q, picks, scores]);

  const done = q >= HOTSEAT_ROUND.length;
  const seat = `/hotseat/live?tone=${['friendly', 'realistic', 'tough'][tone]}`;
  const cur = HOTSEAT_ROUND[Math.min(q, HOTSEAT_ROUND.length - 1)];
  const colour = (s: number[]) => (sum(s) >= 5 ? GOOD : sum(s) >= 3 ? MID : BAD);
  const last = picks.length ? cur.answers[picks[picks.length - 1]] : null;
  const closed = !!last && (picks.length > 1 || sum(last.s) >= 5);
  const total = scores.reduce((a, s) => a + sum(s), 0);
  let worst = 0;
  scores.forEach((s, i) => {
    if (sum(s) < sum(scores[worst])) worst = i;
  });
  const clean = scores.length > 0 && scores.every((s) => sum(s) >= 5);

  return (
    <div className="graph-bg" style={{ containerType: 'inline-size', minHeight: '100vh' }}>
      <section style={{ padding: '36px 4.4cqw 72px' }}>
        <div className="two">
          <div>
            <h1
              style={{
                fontFamily: "'Bricolage Grotesque', sans-serif",
                fontWeight: 500,
                fontSize: 'clamp(46px, 6.2cqw, 104px)',
                lineHeight: 0.98,
                letterSpacing: '-0.045em',
                textWrap: 'balance',
              }}
            >
              Get grilled before it counts.
            </h1>
            <p style={{ marginTop: 22, maxWidth: '30em', fontSize: 20, color: '#3C424F' }}>
              Dot is an AI investor that has read everything UnderLay found in your startup. It asks about the weak spots, and pushes back when your answer doesn’t match your own documents.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px 28px', marginTop: 28 }}>
              <Link
                className="cta"
                href={seat}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  minHeight: 60,
                  padding: '0 30px',
                  background: '#16181D',
                  color: '#FFFFFF',
                  fontWeight: 600,
                  textDecoration: 'none',
                  borderRadius: 4,
                }}
              >
                Take the seat
              </Link>
              <span style={{ fontSize: 17, color: '#4C5361' }}>About 5 minutes. Speak or type.</span>
            </div>
          </div>

          <HotSeatChair
            maxWidth={430}
            onStep={() => {
              stripFireRef.current?.step();
              paintStrip();
            }}
          />
        </div>
      </section>

      <section id="try" style={{ padding: '72px 4.4cqw 104px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: '24px 48px' }}>
          <h2 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em' }}>
            Try a round.
          </h2>
          <div role="group" aria-label="How tough should it be?" style={{ display: 'flex', background: '#FFFFFF', border: '1px solid #16181D', borderRadius: 4 }}>
            {['Friendly', 'Realistic', 'Tough'].map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => setTone(i)}
                aria-pressed={i === tone}
                style={{
                  minHeight: 46,
                  padding: '0 20px',
                  border: 0,
                  background: i === tone ? '#16181D' : '#FFFFFF',
                  color: i === tone ? '#FFFFFF' : '#16181D',
                  fontWeight: 600,
                  fontSize: 17,
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <canvas ref={stripRef} aria-hidden="true" style={{ display: 'block', width: '100%', height: 64, margin: '12px 0 -1px' }} />

        <div className="desk" style={{ background: '#FFFFFF', border: '1px solid #16181D', boxShadow: '0 18px 50px rgba(22,24,29,.10)' }}>
          <div className="side" style={{ padding: '34px clamp(20px, 2.6cqw, 38px)', borderRight: '1px solid #16181D', display: 'flex', flexDirection: 'column', gap: 28 }}>
            <p style={{ fontWeight: 600 }}>What it’s holding</p>
            <div>
              <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>{cur.ev.aFrom}</span>
              <span style={{ display: 'block', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 'clamp(28px, 2.7cqw, 40px)', lineHeight: 1.15, letterSpacing: '-0.03em' }}>
                {cur.ev.a}
              </span>
            </div>
            <div>
              <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>{cur.ev.bFrom}</span>
              <span style={{ position: 'relative', display: 'inline-block', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 'clamp(28px, 2.7cqw, 40px)', lineHeight: 1.15, letterSpacing: '-0.03em' }}>
                {cur.ev.b}
                <svg viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true" style={{ position: 'absolute', left: -2, bottom: -12, width: 'calc(100% + 4px)', height: 12, overflow: 'visible' }}>
                  <path d="M3 8C44 3 96 2 138 5C164 6 184 7 197 4" fill="none" stroke="#DB3F1D" strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </svg>
              </span>
            </div>
            <div style={{ marginTop: 'auto', paddingTop: 28 }}>
              <div style={{ display: 'flex', gap: 6 }} aria-hidden="true">
                {HOTSEAT_ROUND.map((_, i) => (
                  <span
                    key={i}
                    style={{
                      width: 30,
                      height: 30,
                      boxSizing: 'border-box',
                      background: scores[i] ? colour(scores[i]) : i === q && closed && last ? colour(last.s) : '#FFFFFF',
                      border: '1px solid #16181D',
                    }}
                  />
                ))}
              </div>
              <p style={{ marginTop: 10, fontSize: 16, color: '#4C5361' }}>
                {done ? 'Round finished' : `Question ${q + 1} of ${HOTSEAT_ROUND.length}`}
              </p>
            </div>
          </div>

          <div style={{ padding: '34px clamp(20px, 3.2cqw, 48px) 38px', minHeight: 520, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 24 }}>
            {!done ? (
              <>
                <div aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                  <div>
                    <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Dot (AI investor)</span>
                    <p style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(25px, 2.3cqw, 34px)', lineHeight: 1.22, letterSpacing: '-0.02em' }}>
                      {cur.ask[tone]}
                    </p>
                  </div>
                  {picks.map((pi) => (
                    <div key={pi} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <p style={{ alignSelf: 'flex-end', maxWidth: '30em', background: '#E8EDFF', padding: '14px 20px', borderRadius: 4 }}>
                        <span style={{ display: 'block', fontSize: 16, color: '#3C424F' }}>You</span>
                        {cur.answers[pi].text}
                      </p>
                      <div>
                        <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Dot (AI investor)</span>
                        <p style={{ fontSize: 21, lineHeight: 1.4, maxWidth: '30em' }}>{cur.answers[pi].back}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {!closed ? (
                    <>
                      <p style={{ fontSize: 16, color: '#4C5361' }}>
                        {picks.length ? 'One more chance. What do you say?' : 'What do you say?'}
                      </p>
                      {cur.answers.map((a, i) =>
                        picks.includes(i) ? null : (
                          <button
                            key={i}
                            type="button"
                            className="ans"
                            onClick={() => setPicks([...picks, i])}
                            style={{ textAlign: 'left', minHeight: 56, padding: '13px 20px', background: '#FFFFFF', border: '1.5px solid #16181D', borderRadius: 4 }}
                          >
                            {a.text}
                          </button>
                        )
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="cta"
                      onClick={() => {
                        setScores([...scores, last!.s]);
                        setPicks([]);
                        setQ(q + 1);
                      }}
                      style={{ alignSelf: 'flex-start', minHeight: 56, padding: '0 28px', background: '#16181D', color: '#FFFFFF', border: 0, borderRadius: 4, fontWeight: 600 }}
                    >
                      {q === HOTSEAT_ROUND.length - 1 ? 'See my score' : 'Next question'}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div aria-live="polite" style={{ margin: 'auto 0', display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'flex-start' }}>
                <p style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 'clamp(64px, 8cqw, 120px)', lineHeight: 1, letterSpacing: '-0.05em', fontVariantNumeric: 'tabular-nums' }}>
                  {total}
                  <span style={{ fontSize: '0.4em', color: '#4C5361' }}> out of 18</span>
                </p>
                <p style={{ fontSize: 21, maxWidth: '28em' }}>
                  {clean
                    ? 'You held up. Now do it in your own words, with your own numbers.'
                    : `Fix first: ${HOTSEAT_ROUND[worst].fix}.`}
                </p>
                <button
                  type="button"
                  className="cta"
                  onClick={() => {
                    setQ(0);
                    setPicks([]);
                    setScores([]);
                  }}
                  style={{ minHeight: 56, padding: '0 28px', background: '#16181D', color: '#FFFFFF', border: 0, borderRadius: 4, fontWeight: 600 }}
                >
                  Go again
                </button>
              </div>
            )}
          </div>
        </div>
        <p style={{ marginTop: 18, fontSize: 16, color: '#4C5361' }}>
          Questions from the <Link href="/report">sample report</Link> on a made-up startup. In a real session you answer in your own words.
        </p>
      </section>

      <section id="questions" style={{ padding: '72px 4.4cqw 104px' }}>
        <h2 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', maxWidth: '15em', textWrap: 'balance' }}>
          It only asks about things it found.
        </h2>
        <p style={{ margin: '20px 0 52px', maxWidth: '32em', color: '#3C424F' }}>
          Every question points back to your deck, your numbers or a public source. The most serious come first.
        </p>
        <div className="four">
          {[
            ['#FF6A3D', 'Doesn’t match', 'Your deck says one thing, your statements say another.'],
            ['#16181D', 'Red flags', 'Short runway, one big customer, a market that looks too large.'],
            ['#FFC03D', 'Needs proof', 'Claims the agents looked for and couldn’t confirm.'],
            ['#FFFFFF', 'Left blank', 'The slide you skipped, hoping nobody would ask.'],
          ].map(([bg, title, desc]) => (
            <div key={title}>
              <span
                style={{
                  display: 'block',
                  width: 44,
                  height: 44,
                  boxSizing: 'border-box',
                  background: bg,
                  border: bg === '#FFFFFF' ? '1.5px solid #16181D' : undefined,
                }}
              />
              <h3 style={{ margin: '20px 0 6px', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 27, lineHeight: 1.15, letterSpacing: '-0.02em' }}>
                {title}
              </h3>
              <p style={{ color: '#3C424F' }}>{desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="scorecard" style={{ padding: '72px 4.4cqw 104px' }}>
        <div className="two">
          <div style={{ background: '#FFFFFF', border: '1px solid #16181D', padding: '12px clamp(18px, 2.6cqw, 36px)', overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 460, borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ fontSize: 16, color: '#4C5361' }}>
                  <th scope="col" style={{ fontWeight: 400, padding: '16px 12px 16px 0' }}>Sample scorecard</th>
                  <th scope="col" style={{ fontWeight: 400, padding: '16px 8px', width: 82 }}>Direct</th>
                  <th scope="col" style={{ fontWeight: 400, padding: '16px 8px', width: 82 }}>Specific</th>
                  <th scope="col" style={{ fontWeight: 400, padding: '16px 0 16px 8px', width: 88 }}>Consistent</th>
                </tr>
              </thead>
              <tbody>
                {SCORECARD_ROWS.map((r) => (
                  <tr key={r.name} style={{ borderTop: '1px solid #D5DAE3' }}>
                    <th scope="row" style={{ padding: '20px 12px 20px 0', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 23, lineHeight: 1.2, letterSpacing: '-0.02em' }}>
                      {r.name}
                    </th>
                    {r.cells.map((n, ci) => (
                      <td key={ci} style={{ padding: '20px 8px' }}>
                        <span style={{ display: 'grid', placeItems: 'center', width: 46, height: 46, background: [BAD, MID, GOOD][n], fontWeight: 600, color: '#16181D' }}>
                          {n}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ borderTop: '1px solid #16181D', padding: '20px 0', fontWeight: 600 }}>
              Fix first: put 12% on the slide, not your best month.
            </p>
          </div>
          <div>
            <h2 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance' }}>
              Find out which answers fell apart.
            </h2>
            <p style={{ marginTop: 22, maxWidth: '26em', color: '#3C424F' }}>
              Did you answer the question? Did you give real numbers? Did it match your documents? Each gets 0, 1 or 2, with the evidence beside it.
            </p>
            <p style={{ marginTop: 14, maxWidth: '26em', color: '#3C424F' }}>
              You leave with the three answers to fix first.
            </p>
          </div>
        </div>
      </section>

      <section style={{ padding: '72px 4.4cqw 56px' }}>
        <div className="two" style={{ alignItems: 'end' }}>
          <h2 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(42px, 6cqw, 100px)', lineHeight: 0.98, letterSpacing: '-0.045em', textWrap: 'balance' }}>
            Sweat here, not in the meeting.
          </h2>
          <div>
            <ul style={{ padding: 0, listStyle: 'none', color: '#3C424F' }}>
              <li style={{ padding: '14px 0', borderTop: '1px solid #C3C9D4' }}>It’s an AI, and it always says so.</li>
              <li style={{ padding: '14px 0', borderTop: '1px solid #C3C9D4' }}>It challenges the claim, never the person.</li>
              <li style={{ padding: '14px 0', borderTop: '1px solid #C3C9D4' }}>Stop whenever you like and keep your scorecard.</li>
            </ul>
            <Link
              className="cta"
              href={seat}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 60,
                marginTop: 22,
                padding: '0 30px',
                background: '#16181D',
                color: '#FFFFFF',
                fontWeight: 600,
                textDecoration: 'none',
                borderRadius: 4,
              }}
            >
              Take the seat
            </Link>
          </div>
        </div>
        <p style={{ marginTop: 72, fontSize: 16, color: '#3C424F' }}>
          HotSeat is practice, not investment advice. The decision stays with you.
        </p>
      </section>
    </div>
  );
}
