'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { SQ } from '@/lib/hand';
import {
  Stroke,
  T,
  L,
  sumStrokes,
  spanRanges,
  sizeCanvas,
  traceLine,
  drawMarker,
  still,
} from '@/lib/draw';
import {
  BOARD_AGENT_LABELS,
  BOARD_AGENT_SAY,
  BOARD_AGENT_ACT,
  BOARD_AGENT_COL,
  getBoardClaims,
  fitBoard,
  getBoardPrints,
} from '@/lib/pitchBoard';

interface DrawItem {
  id: string;
  s: Stroke[];
  kind: 'mark' | 'board';
  r: [number, number];
  total: number;
}

const TONE_MAP: Record<string, string> = { r: SQ.no, g: SQ.ok, o: SQ.ask };
const WORD_MAP: Record<string, string> = { r: 'Doesn’t hold', g: 'Holds up', o: 'Needs proof' };

export default function RunningPage() {
  const [name, setName] = useState('Kettle Clinic');
  const [small, setSmall] = useState(false);
  const [sw, setSw] = useState(900);
  const [tTick, setTTick] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);

  const stRef = useRef({
    small: false,
    sw: 900,
    P: 0,
    tallP: 0,
    U: {} as Record<string, number>,
    lastTick: 0,
    mr: [] as [number, number][],
    cacheKey: '',
    items: [] as DrawItem[],
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem('underlay-name');
      if (saved) setName(saved);
    } catch {
      // ignore
    }

    let dead = false;
    let raf = 0;
    let last = performance.now();

    const buildItems = (S: boolean) => {
      const st = stRef.current;
      const key = String(S);
      if (st.cacheKey === key && st.items.length) return st.items;
      const C = getBoardClaims(S);
      const mr = spanRanges(C.map((c) => c.mark), 0.03, 0.88);
      st.mr = mr;
      const items: DrawItem[] = C.map((c, i) => ({
        id: 'm' + i,
        s: c.mark,
        kind: 'mark',
        r: mr[i],
        total: sumStrokes(c.mark),
      }));
      const verdictStrokes = S
        ? T('Conditional.', 26, 722, 44, 'b', { who: 'Orchestrator' }).concat(L([26, 736, 120, 732, 230, 734], 'b', 4.5, 'Orchestrator'))
        : T('Conditional.', 262, 722, 58, 'b', { who: 'Orchestrator' }).concat(
            L([262, 740, 400, 734, 520, 737], 'b', 5, 'Orchestrator'),
            T('Fix the two reds, then raise.', 566, 718, 39, 'b', { who: 'Orchestrator' })
          );
      items.push({
        id: 'v',
        s: verdictStrokes,
        kind: 'board',
        r: [0.9, 0.99],
        total: sumStrokes(verdictStrokes),
      });
      st.cacheKey = key;
      st.items = items;
      return items;
    };

    const loop = (now: number) => {
      if (dead) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stRef.current;
      const root = rootRef.current;
      const stage = stageRef.current;
      const cv = cvRef.current;
      if (root && stage && cv) {
        const nextSmall = root.offsetWidth < 820;
        const stageW = stage.offsetWidth;
        if (nextSmall !== st.small) {
          st.small = nextSmall;
          setSmall(nextSmall);
        }
        if (stageW && stageW !== st.sw) {
          st.sw = stageW;
          setSw(stageW);
        }

        const calm = still();
        st.tallP = calm ? 1 : Math.min(1, st.tallP + dt / 21);
        st.P += Math.max(-dt * 0.8, Math.min(dt * 0.16, st.tallP - st.P));

        const items = buildItems(st.small);
        let pen: DrawItem | null = null;
        items.forEach((q) => {
          const u = st.U[q.id] || 0;
          let to = (st.P - q.r[0]) / (q.r[1] - q.r[0]);
          if (calm) to = 1;
          to = Math.max(0, Math.min(1, to));
          if (Math.abs(to - u) > 1e-5) {
            if (to > u) pen = q;
            st.U[q.id] = to;
          }
        });

        const W = stage.offsetWidth;
        const H = stage.offsetHeight;
        const g = sizeCanvas(cv, W, H);
        const t = fitBoard(W, H, st.small);
        g.lineCap = 'round';
        g.lineJoin = 'round';
        let tip: [number, number, Stroke] | null = null;

        items.forEach((q) => {
          const u = st.U[q.id] || 0;
          if (u <= 0) return;
          let left = q.total * u;
          g.save();
          g.translate(t.x, t.y);
          g.scale(t.k, t.k);
          g.globalCompositeOperation = 'multiply';
          g.globalAlpha = 0.9;
          for (const s of q.s) {
            if (left <= 0) break;
            g.strokeStyle = s.c;
            g.lineWidth = s.w;
            if (left >= s.len) {
              traceLine(g, s.p, s.p.length - 1);
              left -= s.len;
              if (left <= 0 && q === pen) {
                tip = [t.x + s.p[s.p.length - 1][0] * t.k, t.y + s.p[s.p.length - 1][1] * t.k, s];
              }
            } else {
              let i = 1;
              while (i < s.p.length && s.cum[i] < left) i++;
              const a = s.p[i - 1];
              const b = s.p[Math.min(i, s.p.length - 1)];
              const f = (left - s.cum[i - 1]) / (s.cum[i] - s.cum[i - 1] || 1);
              const x = a[0] + (b[0] - a[0]) * f;
              const y = a[1] + (b[1] - a[1]) * f;
              traceLine(g, s.p, i - 1, x, y);
              if (q === pen) tip = [t.x + x * t.k, t.y + y * t.k, s];
              left = 0;
            }
          }
          g.restore();
        });

        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;
        if (tip && !calm) drawMarker(g, tip[0], tip[1], tip[2].c, tip[2].who, W);

        const nextTick = Math.round(st.P * 160);
        if (nextTick !== st.lastTick) {
          st.lastTick = nextTick;
          setTTick(nextTick);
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

  const H = Math.round((small ? (sw / 390) * 762 : (sw / 1300) * 756) + (small ? 72 : 78));
  const F = fitBoard(sw, H, small);
  const P = tTick / 160;
  const done = P > 0.985;
  const mr =
    stRef.current.mr.length === 7
      ? stRef.current.mr
      : BOARD_AGENT_LABELS.map((_, i) => [0.03 + i * 0.12, 0.15 + i * 0.12] as [number, number]);

  const makeRow = (label: string, a: number, b: number, work: string, say: string, c: string, word: string) => {
    const p = Math.max(0, Math.min(1, (P - a) / (b - a)));
    const fin = p >= 1;
    return {
      name: label,
      w: Math.round(p * 26) * 14,
      c: fin ? c : SQ.work,
      word: fin ? word : p > 0 ? 'Working' : 'Waiting',
      say: fin ? say : p > 0 ? work : '',
    };
  };

  const agents = BOARD_AGENT_LABELS.map((label, i) =>
    makeRow(
      label,
      Math.max(0, mr[i][0] - 0.1),
      mr[i][1],
      BOARD_AGENT_ACT[i],
      BOARD_AGENT_SAY[i],
      TONE_MAP[BOARD_AGENT_COL[i]],
      WORD_MAP[BOARD_AGENT_COL[i]]
    )
  );
  agents.push(
    makeRow('Orchestrator', 0.86, 0.985, 'Settling where they disagree', 'Conditional. Fix two slides, then raise.', SQ.work, 'Verdict')
  );

  const m = Math.max(1, Math.ceil(20 * (1 - P)));
  const prints = getBoardPrints(small, name);

  return (
    <div
      ref={rootRef}
      className="graph-bg"
      style={{ minHeight: '100vh', boxSizing: 'border-box', paddingBottom: 40, containerType: 'inline-size' }}
    >
      <main style={{ padding: '32px 4.4cqw 0' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: '16px 40px', marginBottom: 22 }}>
          <div>
            <h1 style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 62px)', lineHeight: 1.05, letterSpacing: '-0.04em' }}>
              {(done ? 'Finished: ' : 'Evaluating ') + name}
            </h1>
            <p aria-live="polite" style={{ marginTop: 8, color: '#3C424F' }}>
              {done
                ? 'Verdict: Conditional. The report is ready.'
                : m > 1
                ? `About ${m} minutes left`
                : 'Less than a minute left'}
            </p>
          </div>
          {done && (
            <Link
              className="go"
              href="/report"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 56,
                padding: '0 28px',
                background: '#16181D',
                color: '#FFFFFF',
                fontWeight: 600,
                textDecoration: 'none',
                borderRadius: 4,
              }}
            >
              Open the sample report
            </Link>
          )}
        </div>

        <div className="work">
          <section>
            <div ref={stageRef} style={{ position: 'relative', height: H, overflow: 'hidden' }}>
              <div
                style={{
                  position: 'absolute',
                  left: F.x,
                  top: F.y,
                  width: small ? 390 : 1300,
                  height: small ? 762 : 756,
                  transform: `scale(${F.k})`,
                  transformOrigin: '0 0',
                  pointerEvents: 'none',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    left: small ? 14 : 240,
                    top: small ? 6 : 16,
                    width: small ? 362 : 820,
                    height: small ? 668 : 640,
                    background: '#FFFFFF',
                    border: '1px solid #16181D',
                    boxShadow: '0 18px 50px rgba(22,24,29,.10)',
                  }}
                />
                {prints.map((t, i) => (
                  <div key={i} className="pg" style={{ left: t.x, top: t.y }}>
                    <span className="l">{t.l}</span>
                    <span className="v" style={{ fontSize: t.s }}>{t.v}</span>
                  </div>
                ))}
                {!small && (
                  <svg width="820" height="640" viewBox="0 0 820 640" aria-hidden="true" style={{ position: 'absolute', left: 240, top: 16 }}>
                    <path d="M40 116H780M40 384H780M40 508H780M380 140V360" stroke="#D5DAE3" strokeWidth="1" />
                    <path d="M410 236V352H780" fill="none" stroke="#16181D" strokeWidth="1.5" />
                    <path d="M410 346C540 340 640 318 700 272C735 244 757 216 772 178" fill="none" stroke="#16181D" strokeWidth="3" />
                  </svg>
                )}
              </div>
              <canvas
                className="cv"
                style={{ zIndex: 2 }}
                ref={cvRef}
                role="img"
                aria-label="The pitch being marked up in pen, one agent at a time"
              />
            </div>

            <p style={{ margin: '14px auto 0', maxWidth: '44em', textAlign: 'center', fontSize: 16, color: '#4C5361' }}>
              This preview is sped up and uses sample findings. Nothing you typed or chose was sent anywhere.{' '}
              <button
                type="button"
                className="b"
                onClick={() => {
                  stRef.current.P = 0;
                  stRef.current.tallP = 0;
                  stRef.current.U = {};
                  stRef.current.lastTick = 0;
                  setTTick(0);
                }}
                style={{ fontWeight: 600, color: '#16181D', textDecoration: 'underline', textUnderlineOffset: '0.25em', padding: '8px 0' }}
              >
                Play it again
              </button>
            </p>
          </section>

          <ol style={{ listStyle: 'none', padding: 0 }} aria-label="Agents">
            {agents.map((a, i) => (
              <li key={i} style={{ padding: '8px 0', borderTop: i ? '1px solid #D5DAE3' : '1px solid #16181D' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
                  <strong style={{ fontWeight: 600 }}>{a.name}</strong>
                  <span style={{ fontSize: 16, color: '#4C5361' }}>{a.word}</span>
                </div>
                <div style={{ background: '#E3E7EE', margin: '4px 0 3px' }}>
                  <div style={{ width: a.w, maxWidth: '100%', background: a.c }}>
                    <div className="cells" />
                  </div>
                </div>
                <p style={{ fontSize: 16, lineHeight: 1.35, minHeight: 22, color: '#3C424F' }}>{a.say}</p>
              </li>
            ))}
          </ol>
        </div>
      </main>
    </div>
  );
}
