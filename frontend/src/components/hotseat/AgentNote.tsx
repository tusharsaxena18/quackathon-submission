'use client';

import React, { useEffect, useRef } from 'react';
import { L, sizeCanvas, still, T, traceLine, type Point } from '@/lib/draw';
import type { Note } from './useInterview';

const DRAW_SECONDS = 0.9;

/** A few handwritten words under an answer, drawn by the agent whose finding the question was about. */
export default function AgentNote({ note }: { note: Note }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const penRef = useRef<HTMLDivElement>(null);
  const { text, tone, agent } = note;

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const mark = tone === 'g' ? L([4, 24, 11, 33, 23, 10], 'g', 4.5) : L([22, 30, 8, 28, 6, 6], tone, 3.5);
    let frame = 0;
    let begun = 0;

    const draw = (now: number) => {
      begun ||= now;
      const w = el.offsetWidth;
      const done = still() ? 1 : Math.min(1, (now - begun) / 1000 / DRAW_SECONDS);
      const strokes = T(text, 30, 34, 36, tone, { max: w - 40 }).concat(mark);
      let left = strokes.reduce((sum, s) => sum + s.len, 0) * done;
      let tip: Point | null = null;
      const g = sizeCanvas(el, w, el.offsetHeight);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const s of strokes) {
        if (left <= 0) break;
        let n = 0;
        while (n < s.p.length - 1 && s.cum[n + 1] <= left) n++;
        g.strokeStyle = s.c;
        g.lineWidth = s.w;
        traceLine(g, s.p, n);
        tip = s.p[n];
        left -= s.len;
      }
      const pen = penRef.current;
      if (pen) {
        pen.style.opacity = done < 1 && tip ? '1' : '0';
        if (tip) pen.style.transform = `translate(${tip[0]}px, ${tip[1]}px)`;
      }
      if (done < 1) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    const redraw = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    });
    redraw.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      redraw.disconnect();
    };
  }, [text, tone]);

  return (
    <div style={{ position: 'relative', height: 54, marginTop: 6 }}>
      <canvas ref={canvasRef} className="cv" role="img" aria-label={`${agent}: ${text}`} />
      <div ref={penRef} className="hs-pen" aria-hidden="true">
        <div>
          <svg width="34" height="28" viewBox="0 0 34 28">
            <path d="M0 12L14 7V3H34V25H14V21L0 16Z" fill={{ g: '#138A52', r: '#DB3F1D', o: '#B86E00' }[tone]} />
          </svg>
          <span>{agent}</span>
        </div>
      </div>
    </div>
  );
}
