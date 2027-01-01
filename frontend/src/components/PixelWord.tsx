'use client';

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { ease, hash, sizeCanvas, still } from '@/lib/draw';
import { getDefaultFooterWord, getFooterWord, onFooterWord } from '@/lib/footerWord';
import { SQ } from '@/lib/hand';

const FONT = "'Bricolage Grotesque', sans-serif";
const TONES = [SQ.ok, SQ.ok, SQ.ask, SQ.no, SQ.work];
/** Each grid square is decided by this many sample points across and down. */
const SAMPLES = 4;

/** The grid squares that spell the word, centred in a cols by rows grid. */
function cellsOf(word: string, cols: number, rows: number): [number, number][] {
  const c = document.createElement('canvas');
  c.width = cols * SAMPLES;
  c.height = rows * SAMPLES;
  const k = c.getContext('2d', { willReadFrequently: true })!;
  const room = c.width * 0.912;
  let size = c.height * 0.86;
  // The font's letters get relatively wider as it shrinks, so one proportional step isn't enough.
  for (let i = 0; i < 6; i++) {
    k.font = `600 ${size}px ${FONT}`;
    const width = k.measureText(word).width;
    if (width <= room) break;
    size *= (room / width) * 0.995;
  }
  k.font = `600 ${size}px ${FONT}`;
  k.textAlign = 'center';
  k.textBaseline = 'middle';
  k.fillText(word, c.width / 2, c.height / 2);
  const d = k.getImageData(0, 0, c.width, c.height).data;
  const cells: [number, number][] = [];
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      let n = 0;
      for (let i = 0; i < SAMPLES; i++) {
        for (let j = 0; j < SAMPLES; j++) {
          if (d[((y * SAMPLES + j) * c.width + x * SAMPLES + i) * 4 + 3] > 120) n++;
        }
      }
      if (n > 7) cells.push([x, y]);
    }
  }
  return cells;
}

/** A word in coloured grid squares that fills in from the left and scatters away from the pointer. */
export default function PixelWord() {
  const ref = useRef<HTMLCanvasElement>(null);
  const mouse = useRef<[number, number] | null>(null);
  const word = useSyncExternalStore(onFooterWord, getFooterWord, getDefaultFooterWord);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cells: [number, number][] = [];
    let drawnFor = '';
    let age = 0;
    let last = 0;
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const calm = still();
      age = calm ? 100 : age + Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w || !h) return;
      const G = w < 700 ? 5 : 12;
      const key = `${w}|${h}|${document.fonts.check(`600 20px ${FONT}`)}`;
      if (key !== drawnFor) {
        drawnFor = key;
        cells = cellsOf(word, Math.floor(w / G), Math.floor(h / G));
      }
      const g = sizeCanvas(el, w, h);
      const m = calm ? null : mouse.current;
      cells.forEach(([cx, cy]) => {
        const r = hash(cx, cy);
        let x = cx * G;
        let y = cy * G;
        let hot = 0;
        if (m) {
          const dx = x - m[0];
          const dy = y - m[1];
          const d = Math.hypot(dx, dy) || 1;
          if (d < 110) {
            hot = 1 - d / 110;
            x += (dx / d) * hot * 26;
            y += (dy / d) * hot * 26;
          }
        }
        const coloured = r > 0.72 || hot > 0;
        g.globalAlpha = ease((age - (x / w) * 0.9 - r * 0.35) / 0.3) * (coloured ? 1 : 0.94);
        g.fillStyle = coloured
          ? TONES[Math.floor(r * 97 + (hot > 0 ? 1 : Math.floor(age * 0.8 + r * 9))) % TONES.length]
          : '#10131A';
        g.fillRect(x + 0.5, y + 0.5, G - 1, G - 1);
      });
    };

    // Only draw while the word is on screen.
    const watcher = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(raf);
      if (!entry.isIntersecting) return;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    });
    watcher.observe(el);
    return () => {
      watcher.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [word]);

  return (
    <canvas
      ref={ref}
      className="pixel-word"
      role="img"
      aria-label={`${word}, drawn in coloured grid squares`}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const z = r.width / (e.currentTarget.offsetWidth || r.width);
        mouse.current = [(e.clientX - r.left) / z, (e.clientY - r.top) / z];
      }}
      onPointerLeave={() => { mouse.current = null; }}
    />
  );
}
