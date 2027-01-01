'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import PitchForm from '@/components/PitchForm';
import { FAQS } from '@/data/kettleClinic';
import {
  Stroke,
  T,
  L,
  O,
  tick,
  arrow,
  clipPoly,
  sizeCanvas,
  still,
} from '@/lib/draw';

interface PeelState {
  t: number;
  v: number;
  to: number;
  open: boolean;
  key?: string;
  down?: [number, number, number] | null;
  moved?: boolean;
  drag?: boolean;
  skip?: boolean;
}

interface DrawState {
  u: number;
  key?: string;
}

const SHEET_META = [
  {
    colSpan: 6,
    height: 236,
    bg: '#FFE9E1',
    agent: 'Market Intelligence',
    note: 'draws it to scale',
    label: 'The deck says a $4B market. Lift to see what the agent found: $1.1B, hospitals don’t buy this.',
    front: (
      <>
        <span style={{ position: 'absolute', left: 28, top: 24, right: 20 }}>
          <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Market</span>
          <span className="v" style={{ fontSize: 84, marginTop: 4 }}>$4B</span>
        </span>
        <span style={{ position: 'absolute', left: 28, bottom: 22, fontSize: 16, color: '#4C5361' }}>
          Every clinic and hospital
        </span>
      </>
    ),
  },
  {
    colSpan: 6,
    height: 236,
    bg: '#FFE9E1',
    agent: 'Financial Forensics',
    note: 'underlines it twice',
    label: 'The deck says 40% a month. Lift to see what the agent found: 12%, say the statements.',
    front: (
      <>
        <span style={{ position: 'absolute', left: 28, top: 24, right: 20 }}>
          <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Growth</span>
          <span className="v" style={{ fontSize: 34, marginTop: 4 }}>40% a month</span>
        </span>
        <svg
          viewBox="0 0 260 150"
          aria-hidden="true"
          style={{ position: 'absolute', right: 34, bottom: 34, width: '44%', height: '60%' }}
        >
          <path d="M2 2V148H258" fill="none" stroke="#16181D" strokeWidth="1.5" />
          <path d="M4 140C120 134 200 104 254 8" fill="none" stroke="#16181D" strokeWidth="3" />
        </svg>
      </>
    ),
  },
  {
    colSpan: 4,
    height: 196,
    bg: '#DFF6EA',
    agent: 'Traction',
    note: 'counts one by one',
    label: 'The deck says 12 clinic groups. Lift to see what the agent found: 9 found, 3 missing.',
    front: (
      <span style={{ position: 'absolute', left: 28, top: 24, right: 20 }}>
        <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Customers</span>
        <span className="v" style={{ fontSize: 30, marginTop: 4 }}>12 clinic groups</span>
      </span>
    ),
  },
  {
    colSpan: 4,
    height: 196,
    bg: '#DFF6EA',
    agent: 'Founder DNA',
    note: 'draws a timeline',
    label: 'The deck says the founder ran two clinics. Lift to see what the agent found: the record agrees.',
    front: (
      <span style={{ position: 'absolute', left: 28, top: 24, right: 20 }}>
        <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Team</span>
        <span className="v" style={{ fontSize: 30, marginTop: 4 }}>Ran two clinics</span>
      </span>
    ),
  },
  {
    colSpan: 4,
    height: 196,
    bg: '#DFF6EA',
    agent: 'Business Model',
    note: 'splits the money',
    label: 'The deck says $99 a month. Lift to see what the agent found: $65 kept, pays back in 6 months.',
    front: (
      <span style={{ position: 'absolute', left: 28, top: 24, right: 20 }}>
        <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Price</span>
        <span className="v" style={{ fontSize: 30, marginTop: 4 }}>$99 a month</span>
      </span>
    ),
  },
  {
    colSpan: 6,
    height: 196,
    bg: '#FFF1CF',
    agent: 'Tech Diligence',
    note: 'takes it to pieces',
    label: 'The deck says our own AI. Lift to see what the agent found: the model is rented, the forms are yours.',
    front: (
      <span style={{ position: 'absolute', left: 28, top: 24, right: 20 }}>
        <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Technology</span>
        <span className="v" style={{ fontSize: 30, marginTop: 4 }}>Our own AI</span>
      </span>
    ),
  },
  {
    colSpan: 6,
    height: 196,
    bg: '#FFF1CF',
    agent: 'Risk Radar',
    note: 'only asks questions',
    label: 'The deck says no known risk. Lift to see what the agent asked: who owns the data, and who can see it?',
    front: (
      <span style={{ position: 'absolute', left: 28, top: 24, right: 20 }}>
        <span style={{ display: 'block', fontSize: 16, color: '#4C5361' }}>Legal</span>
        <span className="v" style={{ fontSize: 30, marginTop: 4 }}>No known risk</span>
      </span>
    ),
  },
];

const AGENT_NAMES = [
  'Market Intelligence',
  'Financial Forensics',
  'Traction',
  'Founder DNA',
  'Business Model',
  'Tech Diligence',
  'Risk Radar',
];

function getHabit(i: number): () => Stroke[] {
  const sq = (x: number, y: number, s: number, c: string, w?: number) =>
    L([x, y, x + 1, y + s, x + s, y + s + 1, x + s + 1, y + 1, x, y], c, w || 3.5);
  return [
    () =>
      sq(26, 40, 108, 'k', 3).concat(
        T('$4B', 40, 74, 27, 'k'),
        sq(28, 92, 56, 'r', 5),
        T('$1.1B', 160, 92, 62, 'r'),
        T('hospitals don’t buy this', 160, 130, 28, 'r', { max: 225 })
      ),
    () =>
      T('12%', 26, 112, 84, 'r').concat(
        L([26, 126, 172, 120], 'r', 5),
        L([32, 140, 166, 135], 'r', 5),
        T('say the', 204, 88, 34, 'r'),
        T('statements', 204, 124, 34, 'r')
      ),
    () => {
      let m: Stroke[] = [];
      for (let j = 0; j < 9; j++) m = m.concat(tick(28 + j * 29, 78, 19, 'g'));
      for (let j = 9; j < 12; j++) {
        const x = 30 + j * 29;
        m = m.concat(L([x, 66, x + 15, 84], 'r', 3), L([x + 15, 66, x, 84], 'r', 3));
      }
      return m.concat(T('9 found, 3 missing', 26, 132, 36, 'g'));
    },
    () =>
      L([26, 84, 374, 81], 'g', 4).concat(
        L([28, 72, 28, 96], 'g', 4),
        L([160, 71, 160, 95], 'g', 4),
        L([296, 70, 296, 94], 'g', 4),
        T('clinic 1', 36, 66, 27, 'g'),
        T('clinic 2', 168, 66, 27, 'g'),
        T('this', 306, 66, 27, 'g'),
        T('the record agrees', 26, 134, 36, 'g')
      ),
    () =>
      L([26, 48, 27, 90, 374, 91, 375, 47, 26, 48], 'g', 3.5).concat(
        L([256, 48, 255, 90], 'g', 3.5),
        T('$65 kept', 46, 79, 30, 'g'),
        T('$34 out', 270, 78, 27, 'g', { max: 96 }),
        T('pays back in 6 months', 26, 134, 34, 'g', { max: 345 })
      ),
    () =>
      L([26, 38, 27, 68, 166, 69, 167, 37, 26, 38], 'g', 3).concat(
        L([26, 74, 27, 104, 166, 105, 167, 73, 26, 74], 'g', 3),
        L([26, 110, 27, 140, 166, 141, 167, 109, 26, 110], 'o', 4),
        T('app', 74, 61, 25, 'g'),
        T('forms', 64, 97, 25, 'g'),
        T('model', 62, 133, 25, 'o'),
        T('yours', 206, 84, 38, 'g'),
        arrow([238, 126, 210, 127, 180, 126], 'o', 3.5),
        T('rented', 248, 138, 42, 'o')
      ),
    () =>
      T('who owns the data?', 26, 82, 42, 'o', { max: 290 }).concat(
        T('who can see it?', 26, 128, 42, 'o', { max: 250 }),
        T('?', 326, 136, 120, 'o', { w: 8 })
      ),
  ][i];
}

function getOwn(i: number): [string, () => Stroke[]] {
  const notes: [string, () => Stroke[]][] = [
    [
      'Founder DNA',
      () =>
        arrow([30, 62, 20, 38, 30, 10], 'o', 3.5).concat(
          T('who’s behind this?', 44, 66, 31, 'o', { max: 180 }),
          T('no names here', 44, 100, 29, 'o')
        ),
    ],
    [
      'Market Intelligence',
      () =>
        T('who else', 50, 42, 34, 'r').concat(
          T('does this?', 50, 78, 34, 'r'),
          arrow([40, 66, 22, 72, 4, 88], 'r', 3.5)
        ),
    ],
    [
      'Risk Radar',
      () =>
        arrow([62, 62, 34, 66, 6, 62], 'o', 3.5).concat(
          T('where do', 74, 48, 34, 'o'),
          T('decks get stored?', 74, 84, 34, 'o', { max: 228 })
        ),
    ],
    [
      'Business Model',
      () =>
        T('free now.', 0, 40, 34, 'o').concat(
          T('who pays later?', 0, 76, 34, 'o'),
          arrow([246, 64, 290, 66, 352, 60], 'o', 3.5)
        ),
    ],
    [
      'Tech Diligence',
      () =>
        tick(4, 50, 30, 'g').concat(
          T('clear. now show', 46, 42, 33, 'g'),
          T('it on a real deck', 46, 78, 33, 'g')
        ),
    ],
    [
      'Financial Forensics',
      () =>
        T('numbers first. good.', 0, 44, 40, 'g', { max: 380 }).concat(
          L([2, 58, 180, 54, 372, 57], 'g', 4),
          L([8, 70, 180, 66, 364, 69], 'g', 4)
        ),
    ],
    [
      'Traction',
      () =>
        T('no customers named yet.', 0, 46, 40, 'r', { max: 410 }).concat(
          L([2, 62, 200, 57, 396, 61], 'r', 4)
        ),
    ],
    [
      'Orchestrator',
      () =>
        T('Conditional.', 0, 60, 62, 'b').concat(
          L([0, 76, 150, 71, 296, 74], 'b', 5),
          T('Answer Risk Radar first.', 0, 124, 38, 'b', { max: 500 })
        ),
    ],
  ];
  return notes[i];
}

const FIG_STEPS = [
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

const REPORT_ROWS = [
  { lead: 'Under the $4B:', val: '$1.1B', color: '#FF6A3D', agent: 'Market Intelligence, doesn’t hold' },
  { lead: 'Under the 40%:', val: '12%', color: '#FF6A3D', agent: 'Financial Forensics, doesn’t hold' },
  { lead: 'Under “our own AI”:', val: 'a rented model', color: '#FFC03D', agent: 'Tech Diligence, needs proof' },
  { lead: 'Under “no known risk”:', val: 'a missing plan', color: '#FFC03D', agent: 'Risk Radar, needs proof' },
  { lead: '', val: 'We looked under the other three. They hold.', color: '#22B573', agent: 'Founder, business, traction', last: true },
];

export default function LiftView({ marked = false }: { marked?: boolean }) {
  const [typed, setTyped] = useState('');
  const [deck, setDeck] = useState<File | null>(null);
  const [mark, setMark] = useState(marked);
  const [step, setStep] = useState(0);
  const [openFlags, setOpenFlags] = useState<boolean[]>(() => Array(8).fill(false));

  const rootRef = useRef<HTMLDivElement>(null);
  const penRef = useRef<HTMLDivElement>(null);
  const nibRef = useRef<SVGPathElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const dURef = useRef<HTMLCanvasElement>(null);
  const dVRef = useRef<HTMLCanvasElement>(null);
  const dFRef = useRef<HTMLCanvasElement>(null);
  const jobsRef = useRef<HTMLElement>(null);
  const hint7Ref = useRef<HTMLSpanElement>(null);

  const boxRefs = useRef<(HTMLElement | null)[]>([]);
  const frRefs = useRef<(HTMLElement | null)[]>([]);
  const cvRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const flRefs = useRef<(SVGPolygonElement | null)[]>([]);
  const shRefs = useRef<(SVGPolygonElement | null)[]>([]);
  const gaRefs = useRef<(SVGLinearGradientElement | null)[]>([]);
  const gbRefs = useRef<(SVGLinearGradientElement | null)[]>([]);
  const nRefs = useRef<(HTMLCanvasElement | null)[]>([]);

  const stateRef = useRef({
    mark,
    step,
    clock: 0,
    auto: 0,
    touched: false,
    stepAt: 0,
    taught: false,
    taught2: false,
    wasMarked: false,
    nm: '',
    tip: null as [number, number, string, string] | null,
    P: Array.from({ length: 8 }, (): PeelState => ({ t: 0, v: 0, to: 0, open: false })),
    D: {} as Record<string, DrawState>,
  });

  useEffect(() => {
    stateRef.current.mark = mark;
  }, [mark]);

  useEffect(() => {
    stateRef.current.step = step;
  }, [step]);

  const lift = (i: number, on: boolean) => {
    const p = stateRef.current.P[i];
    p.open = on;
    p.to = on ? 1 : 0;
    setOpenFlags((prev) => {
      const next = prev.slice();
      next[i] = on;
      return next;
    });
  };

  const showStep = (i: number) => {
    const st = stateRef.current;
    st.stepAt = st.clock;
    if (st.D.F) st.D.F.u = 0;
    if (dFRef.current) {
      sizeCanvas(dFRef.current, dFRef.current.offsetWidth, dFRef.current.offsetHeight);
    }
    setStep(i);
  };

  const makeHandlers = (i: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button > 0) return;
      const p = stateRef.current.P[i];
      p.down = [e.clientX, e.clientY, p.t];
      p.moved = false;
      if (e.pointerType !== 'touch' || i === 7) {
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = stateRef.current.P[i];
      if (!p.down) return;
      const b = boxRefs.current[i];
      if (!b) return;
      const r = b.getBoundingClientRect();
      const dx = p.down[0] - e.clientX;
      const dy = p.down[1] - e.clientY;
      if (!p.moved && Math.hypot(dx, dy) < 6) return;
      if (e.pointerType === 'touch' && i !== 7) return;
      p.moved = true;
      p.drag = true;
      p.t = Math.max(0, Math.min(1, p.down[2] + (dy + dx * 0.55) / (r.height * 1.15)));
    },
    onPointerUp: () => {
      const p = stateRef.current.P[i];
      if (!p.down) return;
      p.down = null;
      if (p.drag) {
        p.drag = false;
        p.v = 0;
        lift(i, p.t > 0.38);
        p.skip = true;
        setTimeout(() => {
          p.skip = false;
        }, 60);
      }
    },
    onPointerCancel: () => {
      const p = stateRef.current.P[i];
      if (!p.down) return;
      p.down = null;
      if (p.drag) {
        p.drag = false;
        p.v = 0;
        lift(i, p.t > 0.38);
      }
    },
    onClick: () => {
      const p = stateRef.current.P[i];
      if (p.skip) return;
      lift(i, !p.open);
    },
    onPointerEnter: (e: React.PointerEvent) => {
      const p = stateRef.current.P[i];
      if (e.pointerType !== 'touch' && !p.open) p.to = 0.2;
    },
    onPointerLeave: () => {
      const p = stateRef.current.P[i];
      if (!p.open) p.to = 0;
    },
  });

  useEffect(() => {
    let dead = false;
    let raf = 0;
    let last = performance.now();
    const timeouts: number[] = [];

    const seen = (el: Element | null) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight * 0.9;
    };

    const fold = (i: number, dt: number) => {
      const st = stateRef.current;
      const p = st.P[i];
      const box = boxRefs.current[i];
      const fr = frRefs.current[i];
      const fl = flRefs.current[i];
      const sh = shRefs.current[i];
      const ga = gaRefs.current[i];
      const gb = gbRefs.current[i];
      if (!box || !fr || !fl || !sh || !ga || !gb) return;

      if (still()) {
        p.t = p.to;
        p.v = 0;
      } else if (!p.drag) {
        const n = Math.max(1, Math.ceil(dt / 0.016));
        for (let k = 0; k < n; k++) {
          p.v += (((p.to - p.t) * 70 - p.v * 13) * dt) / n;
          p.t += (p.v * dt) / n;
        }
      }

      const w = box.offsetWidth;
      const h = box.offsetHeight;
      const key = `${w}|${h}|${p.t.toFixed(4)}`;
      if (key === p.key) return;
      p.key = key;

      const t = Math.max(0, Math.min(1.04, p.t));
      const e = Math.min(1, t * 1.25);
      const a = (Math.PI / 4) * (1 + e * e * (3 - 2 * e));
      const n: [number, number] = [Math.cos(a), Math.sin(a)];
      const rest = i === 7 ? 78 : 20;
      const c = n[0] * w + n[1] * h - rest;
      const d = c + (h * 0.13 - c) * t;
      const f = (q: [number, number]) => n[0] * q[0] + n[1] * q[1] - d;
      const R: [number, number][] = [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
      ];
      const kept = clipPoly(R, f);
      const cutp = clipPoly(R, (q) => -f(q));
      const g = 1 - 0.85 * t;
      const back = cutp.map((q): [number, number] => {
        const s = f(q) * (1 + g);
        return [q[0] - n[0] * s, q[1] - n[1] * s];
      });
      const len = cutp.reduce((m, q) => Math.max(m, f(q)), 1);
      const reach = Math.min(44, 10 + len * 0.3);
      const str = (l: [number, number][], u?: string) =>
        l
          .map((q) => q[0].toFixed(1) + (u || '') + (u ? ' ' : ',') + q[1].toFixed(1) + (u || ''))
          .join(u ? ',' : ' ');

      fr.style.clipPath = `polygon(${str(kept, 'px')})`;
      fl.setAttribute('points', str(back));
      sh.setAttribute('points', str(clipPoly(cutp, (q) => f(q) - reach)));

      const mid: [number, number] = kept.length
        ? [w / 2 + n[0] * -f([w / 2, h / 2]), h / 2 + n[1] * -f([w / 2, h / 2])]
        : [0, 0];
      const setGrad = (el: SVGLinearGradientElement, q: number[]) => {
        ['x1', 'y1', 'x2', 'y2'].forEach((k, j) => el.setAttribute(k, q[j].toFixed(1)));
      };
      setGrad(ga, [mid[0], mid[1], mid[0] - n[0] * len * g, mid[1] - n[1] * len * g]);
      setGrad(gb, [mid[0], mid[1], mid[0] + n[0] * reach, mid[1] + n[1] * reach]);
      box.style.zIndex = t > 0.03 ? '4' : '1';
    };

    const write = (
      k: string,
      el: HTMLCanvasElement | null,
      make: (vw: number, vh: number) => Stroke[],
      on: boolean,
      dt: number,
      o?: { vw?: number; vh?: number; left?: boolean; dur?: number; who?: string; wipe?: boolean; key?: string | number }
    ) => {
      if (!el) return false;
      const st = stateRef.current;
      const D = (st.D[k] = st.D[k] || { u: 0 });
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w) return false;
      const opts = o || {};
      if (!on && !D.u) return false;
      if (!on && opts.wipe) {
        D.u = 0;
        D.key = '';
        sizeCanvas(el, w, h);
        return false;
      }
      const was = D.u;
      if (on && D.u < 1) {
        D.u = still() ? 1 : Math.min(1, D.u + dt / (opts.dur || 1.4));
      }
      const key = `${w}|${h}|${D.u}|${opts.key ?? ''}`;
      if (key === D.key) return false;
      D.key = key;

      const vw = opts.vw || w;
      const vh = opts.vh || h;
      const z = Math.min(w / vw, h / vh);
      const ox = opts.left ? 0 : (w - vw * z) / 2;
      const S = make(vw, vh);
      const total = S.reduce((n, s) => n + s.len, 0);
      const g = sizeCanvas(el, w, h);
      let left = total * D.u;
      let tip: [[number, number], string] | null = null;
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
        let q = s.p[i - 1];
        if (i < s.p.length) {
          const a = s.p[i - 1];
          const b = s.p[i];
          const f = (left - s.cum[i - 1]) / (s.cum[i] - s.cum[i - 1] || 1);
          q = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
          g.lineTo(q[0], q[1]);
        }
        g.stroke();
        left -= s.len;
        tip = [q, s.c];
      }
      if (tip && D.u < 1 && D.u > was && opts.who && rootRef.current) {
        const r = el.getBoundingClientRect();
        const b = rootRef.current.getBoundingClientRect();
        const y = r.width / w || 1;
        st.tip = [
          (r.left - b.left) / y + ox + tip[0][0] * z,
          (r.top - b.top) / y + tip[0][1] * z,
          tip[1],
          opts.who,
        ];
      }
      return D.u < 1;
    };

    const argue = (w: number, h: number): Stroke[] => {
      const S = w < 820;
      const k = S ? 27 : Math.min(44, w * 0.031);
      const x = w * 0.06;
      const c = '#FFFFFF';
      const A = [
        ['Financial Forensics', 'eight months of cash. not fine.'],
        ['Traction', 'but demand doubled!'],
        ['Financial Forensics', 'on whose money?'],
        ['Founder DNA', 'she’s done this twice. trust her.'],
        ['Orchestrator', 'enough. you’re both right.'],
      ];
      let m: Stroke[] = [];
      A.forEach((a, i) => {
        const y = h * 0.28 + i * h * 0.148;
        const ix = S ? 0 : (i % 2) * w * 0.07;
        m = m.concat(T(a[1], x + ix, y, k, c, { max: w * 0.88 }));
        if (i === 2) {
          const wd = a[1].length * k * 0.48;
          m = m.concat(
            L([x + ix, y + 14, x + ix + wd, y + 9], c, 3.5),
            L([x + ix + 4, y + 23, x + ix + wd - 6, y + 19], c, 3.5)
          );
        }
        if (i === 4) {
          const wd = a[1].length * k * 0.48;
          m = m.concat(O(x + ix + wd / 2, y - k * 0.28, wd * 0.58, k * 0.95, c, 4));
        }
      });
      if (!S) {
        m = m.concat(
          L([w * 0.66, h * 0.3, w * 0.66, h * 0.72], c, 3),
          T('it’s 12% that', w * 0.7, h * 0.4, k, c),
          T('settles it.', w * 0.7, h * 0.52, k, c),
          T('prove that.', w * 0.7, h * 0.68, k * 1.2, c)
        );
      }
      return m;
    };

    const drawPen = () => {
      const p = penRef.current;
      const t = stateRef.current.tip;
      if (!p) return;
      if (t) {
        p.style.transform = `translate(${t[0].toFixed(1)}px,${t[1].toFixed(1)}px)`;
        if (stateRef.current.nm !== t[3] && nameRef.current) {
          stateRef.current.nm = t[3];
          nameRef.current.textContent = t[3];
        }
        nibRef.current?.setAttribute('fill', t[2] === '#FFFFFF' ? '#16181D' : t[2]);
      }
      const o = t ? '1' : '0';
      if (p.style.opacity !== o) p.style.opacity = o;
    };

    if (marked && !stateRef.current.wasMarked) {
      stateRef.current.wasMarked = true;
      stateRef.current.taught = true;
      stateRef.current.taught2 = true;
      [0, 1, 2, 3, 4, 5, 6].forEach((i) => lift(i, true));
    }

    const loop = (now: number) => {
      if (dead) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stateRef.current;
      st.clock += dt;
      st.tip = null;
      const one = still();

      if (!st.taught && st.clock > 1.3 && seen(boxRefs.current[0])) {
        st.taught = true;
        if (!st.P[0].open) lift(0, true);
      }
      if (!st.taught2 && st.clock > 3.4) {
        st.taught2 = true;
        if (!st.P[1].open) {
          st.P[1].to = 0.3;
          const id = window.setTimeout(() => {
            if (!dead && !st.P[1].open) st.P[1].to = 0;
          }, 900);
          timeouts.push(id);
        }
      }

      for (let i = 0; i < 8; i++) fold(i, dt);

      write(
        'U',
        dURef.current,
        (w, h) => L([w * 0.02, h * 0.42, w * 0.45, h * 0.28, w * 0.98, h * 0.38], 'r', Math.max(4, h * 0.2)),
        st.clock > 0.5,
        dt,
        { dur: 0.6 }
      );

      for (let i = 0; i < 7; i++) {
        write('c' + i, cvRefs.current[i], getHabit(i), st.P[i].t > 0.55, dt, {
          vw: 400,
          vh: 190,
          left: true,
          dur: 1.3,
          who: AGENT_NAMES[i],
        });
      }

      const allOpen = [0, 1, 2, 3, 4, 5, 6].every((i) => st.P[i].open);
      write(
        'V',
        dVRef.current,
        (w) => {
          const k = w < 700;
          return T('Conditional.', 4, 60, k ? 40 : 54, 'b').concat(
            k ? [] : T('Fix the two reds, then raise.', 320, 58, 38, 'b')
          );
        },
        allOpen,
        dt,
        { dur: 1.8, who: 'Orchestrator', wipe: true }
      );

      write('7', cvRefs.current[7], argue, st.P[7].t > 0.45, dt, { dur: 6 });
      if (hint7Ref.current) {
        const o = st.P[7].t > 0.06 ? '0' : '1';
        if (hint7Ref.current.style.opacity !== o) hint7Ref.current.style.opacity = o;
      }

      if (seen(jobsRef.current)) {
        st.auto += dt;
        if (!st.touched && !one && st.auto > 3.4) {
          st.auto = 0;
          showStep((st.step + 1) % 4);
        }
      }

      write(
        'F',
        dFRef.current,
        FIG_STEPS[st.step].s,
        seen(dFRef.current) && st.clock - st.stepAt > 0.35,
        dt,
        { vw: 480, vh: 480, dur: 0.9, key: st.step }
      );

      let busy = false;
      const vwList = [230, 230, 310, 360, 300, 400, 430, 520];
      const vhList = [120, 130, 110, 110, 100, 110, 110, 150];
      for (let i = 0; i < 8; i++) {
        const el = nRefs.current[i];
        const q = getOwn(i);
        const D = st.D['n' + i];
        const go = st.mark && !busy && ((D && D.u > 0) || seen(el));
        if (
          write('n' + i, el, q[1], go || (st.mark && D && D.u > 0), dt, {
            vw: vwList[i],
            vh: vhList[i],
            left: true,
            dur: 1.1,
            who: q[0],
            wipe: !st.mark,
          })
        ) {
          busy = true;
        }
      }

      drawPen();
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      timeouts.forEach((id) => clearTimeout(id));
    };
  }, [marked]);

  const everyOpen = [0, 1, 2, 3, 4, 5, 6].every((i) => openFlags[i]);
  const fig = FIG_STEPS[step];
  const mkOff = mark ? '' : 'off';

  const handleToggleAll = () => {
    const target = !everyOpen;
    [0, 1, 2, 3, 4, 5, 6].forEach((i, j) => {
      setTimeout(() => lift(i, target), j * 110);
    });
  };

  const cornerHandlers = makeHandlers(7);

  return (
    <div
      ref={rootRef}
      className="graph-bg"
      style={{
        position: 'relative',
        containerType: 'inline-size',
        overflow: 'hidden',
      }}
    >
      <section style={{ position: 'relative' }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '20px 4.4cqw 0' }}>
          <button
            type="button"
            className="b"
            onClick={() => setMark((m) => !m)}
            aria-pressed={mark}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              minHeight: 46,
              padding: '0 16px',
              border: '1.5px solid #16181D',
              borderRadius: 4,
              background: '#FFFFFF',
              fontWeight: 600,
            }}
          >
            <svg width="12" height="26" viewBox="0 0 18 40" aria-hidden="true">
              <path d="M7 0h4l2 9H5z" fill="#DB3F1D" />
              <path d="M3 9h12v9H3z" fill="#DB3F1D" />
              <path d="M2.5 18h13v21h-13z" fill="#FFFFFF" stroke="#16181D" strokeWidth="2" />
            </svg>
            {mark ? 'Wipe it clean' : 'Mark up this page'}
          </button>
        </div>

        <div
          style={{
            position: 'relative',
            width: 'min(1240px, 91cqw)',
            margin: '0 auto',
            paddingTop: 40,
            textAlign: 'center',
          }}
        >
          <h1
            style={{
              fontFamily: "'Bricolage Grotesque', sans-serif",
              fontWeight: 500,
              fontSize: 'clamp(42px, 5.2cqw, 92px)',
              lineHeight: 1,
              letterSpacing: '-0.04em',
              textWrap: 'balance',
            }}
          >
            Drop in your pitch.
            <br />
            See what’s{' '}
            <span style={{ position: 'relative', display: 'inline-block' }}>
              underneath.
              <canvas
                ref={dURef}
                aria-hidden="true"
                style={{ position: 'absolute', left: '-2%', top: '88%', width: '104%', height: '34%' }}
              />
            </span>
          </h1>

          <PitchForm typed={typed} deck={deck} onType={setTyped} onPickFile={setDeck} center margin="38px auto 0" />
          <p style={{ marginTop: 16, fontSize: 17, color: '#3C424F' }}>It’s free. No account needed.</p>
        </div>

        <div className={`mk ${mkOff}`} style={{ left: '4.4cqw', top: 92, width: 230, height: 120, maxWidth: '100%' }}>
          <canvas className="cv" ref={(el) => { nRefs.current[0] = el; }} aria-hidden="true" />
        </div>
        <div className={`mk ${mkOff}`} style={{ right: '3cqw', top: 130, width: 230, height: 130, maxWidth: '100%' }}>
          <canvas className="cv" ref={(el) => { nRefs.current[1] = el; }} aria-hidden="true" />
        </div>
        <div className={`mk ${mkOff}`} style={{ right: '2.6cqw', top: 304, width: 310, height: 110, maxWidth: '100%' }}>
          <canvas className="cv" ref={(el) => { nRefs.current[2] = el; }} aria-hidden="true" />
        </div>
        <div className={`mk ${mkOff}`} style={{ left: '4.4cqw', top: 352, width: 360, height: 110, maxWidth: '100%' }}>
          <canvas className="cv" ref={(el) => { nRefs.current[3] = el; }} aria-hidden="true" />
        </div>

        <div style={{ position: 'relative', width: 'min(1180px, 91.2cqw)', margin: '56px auto 0', paddingBottom: 56 }}>
          <div
            style={{
              position: 'relative',
              background: '#FFFFFF',
              border: '1px solid #16181D',
              borderBottom: 0,
              padding: '22px 28px',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '12px 28px',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <span className="v" style={{ fontSize: 34 }}>Kettle Clinic</span>
              <span style={{ fontSize: 16, color: '#4C5361' }}>
                A sample pitch. Seven claims, seven agents underneath.
              </span>
            </div>
            <button
              type="button"
              className="b"
              onClick={handleToggleAll}
              style={{
                minHeight: 46,
                padding: '0 18px',
                border: '1.5px solid #16181D',
                borderRadius: 4,
                fontWeight: 600,
              }}
            >
              {everyOpen ? 'Lay it flat' : 'Lift everything'}
            </button>
          </div>

          <div className="pitch">
            {SHEET_META.map((sheet, i) => {
              const h = makeHandlers(i);
              return (
                <div
                  key={i}
                  className="peel"
                  ref={(el) => { boxRefs.current[i] = el; }}
                  {...h}
                  style={{ gridColumn: `span ${sheet.colSpan}`, height: sheet.height }}
                >
                  <div
                    aria-hidden="true"
                    style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: sheet.bg }}
                  >
                    <canvas className="cv" ref={(el) => { cvRefs.current[i] = el; }} />
                    <p style={{ position: 'absolute', left: 24, right: 16, bottom: 14, fontSize: 16, lineHeight: 1.3 }}>
                      <strong style={{ fontWeight: 600 }}>{sheet.agent}</strong> {sheet.note}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="b front"
                    ref={(el) => { frRefs.current[i] = el; }}
                    aria-expanded={openFlags[i]}
                    aria-label={sheet.label}
                  >
                    {sheet.front}
                  </button>
                  <svg
                    aria-hidden="true"
                    style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}
                  >
                    <defs>
                      <linearGradient ref={(el) => { gaRefs.current[i] = el; }} id={`ga${i}`} gradientUnits="userSpaceOnUse">
                        <stop offset="0" stopColor="#AEB6C6" />
                        <stop offset=".22" stopColor="#FFFFFF" />
                        <stop offset="1" stopColor="#E6EAF2" />
                      </linearGradient>
                      <linearGradient ref={(el) => { gbRefs.current[i] = el; }} id={`gb${i}`} gradientUnits="userSpaceOnUse">
                        <stop offset="0" stopColor="#16181D" stopOpacity=".3" />
                        <stop offset="1" stopColor="#16181D" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <polygon ref={(el) => { shRefs.current[i] = el; }} fill={`url(#gb${i})`} />
                    <polygon
                      ref={(el) => { flRefs.current[i] = el; }}
                      fill={`url(#ga${i})`}
                      stroke="#16181D"
                      strokeWidth="1"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              );
            })}
          </div>

          <div style={{ position: 'relative', height: 84 }}>
            <p
              style={{
                position: 'absolute',
                left: 0,
                top: 20,
                fontSize: 17,
                color: '#3C424F',
                opacity: everyOpen ? 0 : 1,
                transition: 'opacity .3s',
              }}
            >
              Lift a corner to see what the agent wrote underneath. Drag it, or click.
            </p>
            <canvas
              className="cv"
              ref={dVRef}
              role="img"
              aria-label="Verdict: Conditional. Fix the two reds, then raise."
            />
          </div>
        </div>
      </section>

      <section ref={jobsRef} style={{ position: 'relative', padding: '72px 4.4cqw 112px' }}>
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
        <div className={`mk ${mkOff}`} style={{ right: '3cqw', top: 26, width: 300, height: 100, maxWidth: '100%' }}>
          <canvas className="cv" ref={(el) => { nRefs.current[4] = el; }} aria-hidden="true" />
        </div>
      </section>

      <section style={{ position: 'relative', padding: '72px 4.4cqw 104px' }}>
        <h2
          style={{
            margin: '0 0 40px',
            fontFamily: "'Bricolage Grotesque', sans-serif",
            fontWeight: 500,
            fontSize: 'clamp(36px, 3.9cqw, 66px)',
            lineHeight: 1.03,
            letterSpacing: '-0.035em',
            textWrap: 'balance',
            maxWidth: '12em',
          }}
        >
          Your report reads like this
        </h2>
        {REPORT_ROWS.map((row, i) => (
          <div
            key={i}
            className="ur"
            style={row.last ? { borderBottom: '1px solid #C3C9D4' } : undefined}
          >
            <p
              style={{
                fontFamily: "'Bricolage Grotesque', sans-serif",
                fontWeight: 500,
                fontSize: 'clamp(28px, 3.5cqw, 54px)',
                lineHeight: 1.1,
                letterSpacing: '-0.035em',
              }}
            >
              {row.lead ? <span style={{ color: '#5A6170' }}>{row.lead} </span> : null}
              {row.val}
            </p>
            <p style={{ fontSize: 17, display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 14, height: 14, background: row.color }} />
              {row.agent}
            </p>
          </div>
        ))}
        <p style={{ marginTop: 28 }}>
          <Link href="/report" style={{ fontWeight: 600, color: '#16181D', textUnderlineOffset: '0.25em' }}>
            Read the whole sample report
          </Link>
        </p>
        <div className={`mk ${mkOff}`} style={{ right: '4cqw', top: 58, width: 400, height: 110, maxWidth: '100%' }}>
          <canvas className="cv" ref={(el) => { nRefs.current[5] = el; }} aria-hidden="true" />
        </div>
      </section>

      <section style={{ position: 'relative', padding: '72px 4.4cqw 104px' }}>
        <h2
          style={{
            margin: '0 0 48px',
            fontFamily: "'Bricolage Grotesque', sans-serif",
            fontWeight: 500,
            fontSize: 'clamp(36px, 3.9cqw, 66px)',
            lineHeight: 1.03,
            letterSpacing: '-0.035em',
            textWrap: 'balance',
          }}
        >
          Fair questions
        </h2>
        <div className="ask">
          {FAQS.map(([q, a], i) => (
            <div key={i} style={{ borderTop: '1px solid #16181D', paddingTop: 18 }}>
              <h3
                style={{
                  margin: '0 0 6px',
                  fontFamily: "'Bricolage Grotesque', sans-serif",
                  fontWeight: 600,
                  fontSize: 25,
                  letterSpacing: '-0.02em',
                }}
              >
                {q}
              </h3>
              <p style={{ maxWidth: '30em', color: '#3C424F' }}>{a}</p>
            </div>
          ))}
        </div>
      </section>

      <section
        className="peel"
        ref={(el) => { boxRefs.current[7] = el; }}
        style={{ height: 'clamp(560px, 44cqw, 660px)' }}
      >
        <div aria-hidden="true" style={{ position: 'absolute', inset: 0, background: '#2F4BFF', overflow: 'hidden' }}>
          <canvas className="cv" ref={(el) => { cvRefs.current[7] = el; }} />
        </div>
        <div
          ref={(el) => { frRefs.current[7] = el; }}
          className="graph-bg"
          style={{
            position: 'absolute',
            inset: 0,
            boxSizing: 'border-box',
            backgroundColor: '#FFFFFF',
            borderTop: '1px solid #16181D',
            padding: '76px 4.4cqw 40px',
          }}
        >
          <h2
            style={{
              margin: 0,
              fontFamily: "'Bricolage Grotesque', sans-serif",
              fontWeight: 500,
              fontSize: 'clamp(36px, 3.9cqw, 66px)',
              lineHeight: 1.03,
              letterSpacing: '-0.035em',
              textWrap: 'balance',
              maxWidth: '12em',
            }}
          >
            What’s under yours?
          </h2>
          <PitchForm typed={typed} deck={deck} onType={setTyped} onPickFile={setDeck} margin="34px 0 0" />
          <div className={`mk ${mkOff}`} style={{ left: '54cqw', top: 66, width: 430, height: 110, maxWidth: '100%' }}>
            <canvas className="cv" ref={(el) => { nRefs.current[6] = el; }} aria-hidden="true" />
          </div>
          <div className={`mk ${mkOff}`} style={{ left: '54cqw', top: 196, width: 520, height: 150, maxWidth: '100%' }}>
            <canvas className="cv" ref={(el) => { nRefs.current[7] = el; }} aria-hidden="true" />
          </div>
          <p style={{ position: 'absolute', left: '4.4cqw', bottom: 34, maxWidth: '60cqw', fontSize: 16, color: '#3C424F' }}>
            Agents look underneath. The decision stays with you.
          </p>
        </div>

        <svg
          aria-hidden="true"
          style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}
        >
          <defs>
            <linearGradient ref={(el) => { gaRefs.current[7] = el; }} id="ga7" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#AEB6C6" />
              <stop offset=".22" stopColor="#FFFFFF" />
              <stop offset="1" stopColor="#E6EAF2" />
            </linearGradient>
            <linearGradient ref={(el) => { gbRefs.current[7] = el; }} id="gb7" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#16181D" stopOpacity=".3" />
              <stop offset="1" stopColor="#16181D" stopOpacity="0" />
            </linearGradient>
          </defs>
          <polygon ref={(el) => { shRefs.current[7] = el; }} fill="url(#gb7)" />
          <polygon
            ref={(el) => { flRefs.current[7] = el; }}
            fill="url(#ga7)"
            stroke="#16181D"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </svg>

        <button
          type="button"
          className="b"
          aria-expanded={openFlags[7]}
          aria-label="Lift the page to see the agents’ rough notes"
          {...cornerHandlers}
          style={{
            position: 'absolute',
            right: 0,
            bottom: 0,
            width: 'min(330px, 60%)',
            height: 150,
            cursor: 'var(--cursor-grab)',
            touchAction: 'none',
          }}
        >
          <span ref={hint7Ref} style={{ position: 'absolute', right: 128, bottom: 30, fontWeight: 600, whiteSpace: 'nowrap' }}>
            Go on, lift the corner
          </span>
        </button>
      </section>

      <div
        ref={penRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          zIndex: 20,
          pointerEvents: 'none',
          opacity: 0,
          transformOrigin: '0 0',
          filter: 'drop-shadow(0 8px 10px rgba(22,24,29,.22))',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: -14,
            display: 'flex',
            alignItems: 'center',
            transformOrigin: '0 14px',
            transform: 'rotate(48deg)',
          }}
        >
          <svg width="34" height="28" viewBox="0 0 34 28">
            <path ref={nibRef} d="M0 12L14 7V3H34V25H14V21L0 16Z" fill="#DB3F1D" />
          </svg>
          <span
            ref={nameRef}
            style={{
              height: 26,
              border: '1.5px solid #16181D',
              background: '#FFFFFF',
              fontSize: 15,
              lineHeight: '26px',
              fontWeight: 600,
              padding: '0 16px',
              whiteSpace: 'nowrap',
            }}
          />
        </div>
      </div>

      <div
        style={{
          position: 'sticky',
          bottom: 0,
          zIndex: 21,
          height: 0,
          pointerEvents: 'none',
          visibility: mark ? 'visible' : 'hidden',
        }}
      >
        <div
          role="status"
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 16,
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 18,
            background: '#FFFFFF',
            border: '1px solid #16181D',
            borderRadius: 4,
            padding: '6px 8px 6px 20px',
            boxShadow: '0 8px 24px rgba(22,24,29,.14)',
            pointerEvents: 'auto',
            whiteSpace: 'nowrap',
            fontSize: 17,
          }}
        >
          The agents are on our own page
          <button
            type="button"
            className="b"
            onClick={() => setMark(false)}
            style={{
              minHeight: 44,
              padding: '0 16px',
              fontWeight: 600,
              background: '#16181D',
              color: '#FFFFFF',
              borderRadius: 3,
            }}
          >
            Wipe it
          </button>
        </div>
      </div>
    </div>
  );
}
