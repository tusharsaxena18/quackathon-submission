'use client';

import React, { useEffect, useRef } from 'react';
import { PixelFire, chairBlock, chairHeat, still } from '@/lib/draw';

const CELL = 7.5;
const GOOD_MID = '#FFC03D';
const BAD = '#FF6A3D';
const RED = '#DB3F1D';

export default function HotSeatChair({
  maxWidth = 430,
  onStep,
}: {
  maxWidth?: number;
  onStep?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fireRef = useRef<PixelFire | null>(null);
  const onStepRef = useRef(onStep);

  useEffect(() => {
    onStepRef.current = onStep;
  }, [onStep]);

  useEffect(() => {
    const fire = new PixelFire(69, 92, chairHeat, (x, y) => !!chairBlock(x, y));
    fireRef.current = fire;

    const paint = () => {
      const el = canvasRef.current;
      if (!el) return;
      const b = el.getBoundingClientRect();
      if (b.bottom < 0 || b.top > window.innerHeight) return;
      const c = el.getContext('2d')!;
      c.setTransform(2, 0, 0, 2, 0, 0);
      c.clearRect(0, 0, 520, 690);
      for (let y = 0; y < fire.h; y++) {
        for (let x = 0; x < fire.w; x++) {
          const v = fire.heat[y * fire.w + x];
          if (!v || chairBlock(x, y)) continue;
          c.fillStyle = v > 4 ? GOOD_MID : v > 2 ? BAD : RED;
          c.fillRect(x * CELL, y * CELL, CELL - 0.8, CELL - 0.8);
        }
      }
    };

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer = 0;
    const onMotion = () => {
      clearInterval(timer);
      if (!mq.matches && !still()) {
        timer = window.setInterval(() => {
          fire.step();
          paint();
          onStepRef.current?.();
        }, 130);
      }
    };
    mq.addEventListener('change', onMotion);
    paint();
    onMotion();
    return () => {
      clearInterval(timer);
      mq.removeEventListener('change', onMotion);
    };
  }, []);

  return (
    <div
      role="img"
      aria-label="The UnderLay logo as a solid block chair with a low flame on the seat, and an arrow marked You pointing at it"
      style={{ position: 'relative', width: '100%', maxWidth, aspectRatio: '520 / 690', justifySelf: 'center' }}
    >
      <svg viewBox="0 0 520 690" aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }}>
        <path d="M82.5 180h120v360h-120z" fill="#16181D" />
        <path d="M202.5 420h120v120h-120z" fill="#2F4BFF" />
        <path d="M322.5 420h120v120h-120z" fill="#FF6A3D" />
        <path d="M322.5 300h120v120h-120z" fill="#22B573" />
      </svg>
      <canvas ref={canvasRef} width={1040} height={1380} aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }} />
      <svg viewBox="0 0 520 690" aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible' }}>
        <g fill="none" stroke="#DB3F1D" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M104 554C102 592 96 636 86 676" />
          <path d="M416 554C419 596 425 638 436 674" />
          <path d="M98 626C192 618 316 620 424 628" />
          <path d="M366 62C312 58 272 104 263 222" />
          <path d="M240 198L263 226L286 202" />
        </g>
        <g className="boilA" fill="none" stroke="#DB3F1D" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
          <g transform="translate(4 418)">
            <path d="M34 122C-6 88 20 54 10 0C38 24 46 54 38 80C48 74 54 62 54 46C76 76 72 106 56 122" />
          </g>
          <g transform="translate(516 424) scale(-1 1)">
            <path d="M34 122C-6 88 20 54 10 0C38 24 46 54 38 80C48 74 54 62 54 46C76 76 72 106 56 122" />
          </g>
        </g>
        <g className="boilB" fill="none" stroke="#DB3F1D" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" opacity="0">
          <g transform="translate(5 -9) rotate(.7)">
            <g transform="translate(4 418)">
              <path d="M34 122C-6 88 20 54 10 0C38 24 46 54 38 80C48 74 54 62 54 46C76 76 72 106 56 122" />
            </g>
            <g transform="translate(516 424) scale(-1 1)">
              <path d="M34 122C-6 88 20 54 10 0C38 24 46 54 38 80C48 74 54 62 54 46C76 76 72 106 56 122" />
            </g>
          </g>
        </g>
        <text x="380" y="78" fontFamily="'Bricolage Grotesque', sans-serif" fontWeight="600" fontSize="46" letterSpacing="-1.4" fill="#DB3F1D">
          You
        </text>
      </svg>
    </div>
  );
}
