'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Stroke, T, L, O, arrow, sizeCanvas, still } from '@/lib/draw';

const FIG_STEPS: { p: number[][]; s: () => Stroke[]; say: string }[] = [
  {
    p: [
      [61, 52, 11, 39, -45],
      [23, 23, 14, 14, 0],
      [31, 39, 14, 14, 0],
      [40, 23, 14, 14, 0],
    ],
    s: () => O(180, 180, 128, 128, 'k', 9),
    say: 'The logo’s blocks as a magnifying glass',
  },
  {
    p: [
      [22, 71, 56, 18, 0],
      [24, 52, 18.6, 18.6, 0],
      [47, 52, 18.6, 18.6, 4],
      [34, 33, 18.6, 18.6, -7],
    ],
    s: () =>
      T('7 notes in', 128, 96, 50, 'k').concat(
        L([330, 168, 352, 150], 'k', 4),
        L([346, 196, 374, 188], 'k', 4)
      ),
    say: 'The blocks stacking up as agents finish',
  },
  {
    p: [
      [40.7, 42, 18.6, 46, 0],
      [22, 59, 18.6, 29, 0],
      [59.4, 69.4, 18.6, 18.6, 0],
      [43, 27.5, 14, 14, 0],
    ],
    s: () =>
      T('Conditional', 96, 84, 62, 'b').concat(L([96, 100, 230, 95, 384, 98], 'b', 5)),
    say: 'The blocks as a podium, with the verdict on top',
  },
  {
    p: [
      [22, 17, 18.6, 56, 0],
      [40.6, 54.4, 18.6, 18.6, 0],
      [59.2, 54.4, 18.6, 18.6, 0],
      [59.2, 35.8, 18.6, 18.6, 0],
    ],
    s: () =>
      L([122, 360, 116, 404, 104, 452], 'r', 7).concat(
        L([358, 360, 366, 404, 378, 452], 'r', 7),
        L([116, 414, 240, 409, 366, 415], 'r', 7),
        T('you', 318, 62, 58, 'r'),
        arrow([306, 46, 252, 56, 240, 232], 'r', 6)
      ),
    say: 'The blocks as the HotSeat chair, with an arrow marked you',
  },
];

const STEP_COPY = [
  ['Seven agents look under every claim', 'Public records, your own statements, the market. Each one checks its own corner.'],
  ['The notes pile up', 'You can watch. It takes about 20 minutes.'],
  ['They argue, and you get one verdict', 'The orchestrator settles where they disagree.'],
  ['Then it’s your turn in the chair', 'HotSeat asks what an investor would, so you hear it here first.'],
];

const STEP_COLORS = ['#2F4BFF', '#FFC03D', '#22B573', '#FF6A3D'];

export default function WhatGoesOn({
  children,
  padding = '72px 4.4cqw 112px',
}: {
  children?: React.ReactNode;
  padding?: string;
}) {
  const [step, setStep] = useState(0);
  const jobsRef = useRef<HTMLElement>(null);
  const dFRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({
    step: 0,
    clock: 0,
    auto: 0,
    touched: false,
    stepAt: 0,
    u: 0,
    key: '',
  });

  useEffect(() => {
    stateRef.current.step = step;
  }, [step]);

  const showStep = (i: number) => {
    const st = stateRef.current;
    st.stepAt = st.clock;
    st.u = 0;
    st.key = '';
    if (dFRef.current) {
      sizeCanvas(dFRef.current, dFRef.current.offsetWidth, dFRef.current.offsetHeight);
    }
    setStep(i);
  };

  useEffect(() => {
    let dead = false;
    let raf = 0;
    let last = performance.now();

    const seen = (el: Element | null) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight * 0.9;
    };

    const loop = (now: number) => {
      if (dead) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stateRef.current;
      st.clock += dt;
      const one = still();

      if (seen(jobsRef.current)) {
        st.auto += dt;
        if (!st.touched && !one && st.auto > 3.4) {
          st.auto = 0;
          showStep((st.step + 1) % 4);
        }
      }

      const el = dFRef.current;
      const on = seen(el) && st.clock - st.stepAt > 0.35;
      if (el && (on || st.u > 0)) {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (w) {
          if (on && st.u < 1) {
            st.u = one ? 1 : Math.min(1, st.u + dt / 0.9);
          }
          const key = `${w}|${h}|${st.u}|${st.step}`;
          if (key !== st.key) {
            st.key = key;
            const vw = 480;
            const vh = 480;
            const z = Math.min(w / vw, h / vh);
            const ox = (w - vw * z) / 2;
            const S = FIG_STEPS[st.step].s();
            const total = S.reduce((n, s) => n + s.len, 0);
            const g = sizeCanvas(el, w, h);
            let left = total * st.u;
            g.translate(ox, 0);
            g.scale(z, z);
            g.lineCap = 'round';
            g.lineJoin = 'round';
            for (const s of S) {
              if (left <= 0) break;
              g.strokeStyle = s.c;
              g.lineWidth = s.w;
              g.beginPath();
              g.moveTo(s.p[0][0], s.p[0][1]);
              let i = 1;
              while (i < s.p.length && s.cum[i] <= left) {
                g.lineTo(s.p[i][0], s.p[i][1]);
                i++;
              }
              if (i < s.p.length) {
                const a = s.p[i - 1];
                const b = s.p[i];
                const f = (left - s.cum[i - 1]) / (s.cum[i] - s.cum[i - 1] || 1);
                g.lineTo(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
              }
              g.stroke();
              left -= s.len;
            }
          }
        }
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
    };
  }, []);

  const fig = FIG_STEPS[step];

  return (
    <section ref={jobsRef} style={{ position: 'relative', padding, userSelect: 'auto' }}>
      <div className="jobs">
        <div>
          <h2
            style={{
              margin: '0 0 34px',
              fontFamily: "'Bricolage Grotesque', sans-serif",
              fontWeight: 500,
              fontSize: 'clamp(36px, 3.9cqw, 66px)',
              lineHeight: 1.03,
              letterSpacing: '-0.035em',
              textWrap: 'balance',
            }}
          >
            What goes on under there
          </h2>
          {STEP_COPY.map(([title, desc], i) => (
            <button
              key={i}
              type="button"
              className="b"
              onClick={() => {
                stateRef.current.touched = true;
                if (step !== i) showStep(i);
              }}
              onMouseEnter={() => {
                stateRef.current.touched = true;
                if (step !== i) showStep(i);
              }}
              aria-pressed={i === step}
              style={{
                display: 'grid',
                gridTemplateColumns: '22px minmax(0, 1fr)',
                gap: '0 18px',
                width: '100%',
                padding: '20px 0',
                borderTop: '1px solid #C3C9D4',
              }}
            >
              <span
                style={{
                  width: 16,
                  height: 16,
                  marginTop: 9,
                  background: i === step ? STEP_COLORS[i] : '#FFFFFF',
                  border: '1px solid #16181D',
                  transition: 'background .3s',
                }}
              />
              <span>
                <span className="v" style={{ fontSize: 27, lineHeight: 1.25 }}>{title}</span>
                <span style={{ display: 'block', color: '#3C424F', maxWidth: '30em' }}>{desc}</span>
              </span>
            </button>
          ))}
          <p style={{ marginTop: 22 }}>
            <Link href="/hotseat" style={{ fontWeight: 600, color: '#16181D', textUnderlineOffset: '0.25em' }}>
              Take the seat
            </Link>
          </p>
        </div>
        <div
          role="img"
          aria-label={fig.say}
          style={{ position: 'relative', width: '100%', maxWidth: 480, aspectRatio: '1', justifySelf: 'center' }}
        >
          {['#16181D', '#2F4BFF', '#FF6A3D', '#22B573'].map((bg, i) => (
            <span
              key={i}
              className="bl"
              style={{
                left: `${fig.p[i][0]}%`,
                top: `${fig.p[i][1]}%`,
                width: `${fig.p[i][2]}%`,
                height: `${fig.p[i][3]}%`,
                transform: `rotate(${fig.p[i][4]}deg)`,
                background: bg,
              }}
            />
          ))}
          <canvas className="cv" ref={dFRef} aria-hidden="true" />
        </div>
      </div>
      {children}
    </section>
  );
}
