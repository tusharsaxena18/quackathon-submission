'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { HEADER_HEIGHT } from '@/lib/layout';
import { setFooterWord } from '@/lib/footerWord';
import PitchForm from '@/components/PitchForm';
import WhatGoesOn from '@/components/WhatGoesOn';
import HotSeatChair from '@/components/HotSeatChair';
import MarkerTray, { getMarkerCursor } from '@/components/MarkerTray';
import {
  HERO_AGENTS,
  DISAGREEMENTS,
  HOTSEAT_MINI_TRIES,
  AGENT_SUMMARY,
  FAQS,
} from '@/data/kettleClinic';
import { INK, SQ } from '@/lib/hand';
import {
  Stroke,
  T,
  L,
  tick,
  arrow,
  wide,
  sumStrokes,
  spanRanges,
  sizeCanvas,
  traceLine,
  drawMarker,
  hash,
  ease,
  still,
} from '@/lib/draw';
import {
  getBoardClaims,
  fitBoard,
  getBoardPrints,
} from '@/lib/pitchBoard';

interface DrawOp {
  c: string;
  w: number;
  rub: boolean;
  p: [number, number][];
}

interface DrawItem {
  id: string;
  an: string;
  vw?: number;
  s: Stroke[];
  kind: 'hero' | 'board' | 'mark' | 'seen';
  at?: number;
  dur?: number;
  i?: number;
  r?: [number, number];
  total: number;
}

const SECS = ['hero', 'board', 'rep', 'duel', 'turn'] as const;

export default function MvpHome() {
  const [typed, setTyped] = useState('');
  const [deck, setDeck] = useState<File | null>(null);
  const [tool, setTool] = useState('b');
  const [armed, setArmed] = useState(true);
  const [vh, setVh] = useState(820);
  const [bw, setBw] = useState(1440);
  const [hq, setHq] = useState(0);
  const [tall, setTall] = useState(false);
  const [small, setSmall] = useState(false);
  const [over, setOver] = useState(false);
  const [said, setSaid] = useState('');
  const [repOn, setRepOn] = useState(false);
  const [zone, setZone] = useState('');
  const [fight, setFight] = useState(0);
  const [tryN, setTryN] = useState(-1);

  const rootRef = useRef<HTMLDivElement>(null);
  const secRefs = useRef<Record<string, HTMLElement | null>>({});
  const cvRefs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const stageRef = useRef<HTMLDivElement>(null);
  const aURef = useRef<HTMLSpanElement>(null);
  const aCRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const aPRefs = useRef<(HTMLDivElement | null)[]>([]);
  const aVRef = useRef<HTMLDivElement>(null);
  const squaresRef = useRef<HTMLDivElement>(null);
  const cvSqRef = useRef<HTMLCanvasElement>(null);

  const stRef = useRef({
    bw: 1440,
    vh: 820,
    small: false,
    tall: false,
    hq: 0,
    repOn: false,
    zone: '',
    fight: 0,
    tool: 'b',
    touchPen: false,
    clock: 0,
    ht: 0,
    P: 0,
    tallP: 0,
    U: {} as Record<string, number>,
    trig: {} as Record<number, number>,
    wait: {} as Record<string, number>,
    dirty: {} as Record<string, boolean>,
    cache: {} as Record<string, { key: string; g: DrawItem[] }>,
    ops: { hero: [], board: [], rep: [], duel: [], turn: [] } as Record<string, DrawOp[]>,
    live: null as { o: DrawOp; el: HTMLElement; sec: string } | null,
    wiping: null as number | null,
  });

  useEffect(() => { stRef.current.fight = fight; }, [fight]);
  // The word under the footer follows the name being typed, and goes back to UnderLay on other pages.
  useEffect(() => {
    setFooterWord(typed);
    return () => setFooterWord('');
  }, [typed]);
  useEffect(() => { stRef.current.tool = tool; }, [tool]);

  const getCols = (width: number) => {
    const G = 24;
    if (width < 1080) {
      return { small: true, h: 600, n: 0, pts: HERO_AGENTS.map((_, i) => ({ x: 20, y: 8 + i * 82, w: 170 })) };
    }
    const n = Math.min(9, Math.floor((width * 0.912) / 7 / G));
    const x = Math.round(((width - (n * 7 - 1) * G) / 2) / G) * G;
    return { small: false, h: 336, n, pts: HERO_AGENTS.map((_, i) => ({ x: x + i * n * G, y: 52, w: (n - 1) * G + 14 })) };
  };

  const checkClaim = (c: { id: number; who: string; say: string }) => {
    if (!stRef.current.trig[c.id]) stRef.current.trig[c.id] = 0.001;
    setSaid(`${c.who}: ${c.say}`);
  };

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches) {
      setArmed(false);
    }

    let dead = false;
    let raf = 0;
    let last = performance.now();

    const getAnchor = (an: string): HTMLElement | null => {
      if (an === 'aU') return aURef.current;
      if (an === 'aV') return aVRef.current;
      if (an.startsWith('aC')) return aCRefs.current[Number(an.slice(2))] || null;
      if (an.startsWith('aP')) return aPRefs.current[Number(an.slice(2))] || null;
      return null;
    };

    const buildSec = (sec: string): DrawItem[] => {
      const st = stRef.current;
      const S = st.small;
      const wd = (an: string) => getAnchor(an)?.offsetWidth || 0;
      const extra =
        sec === 'hero'
          ? [st.bw, wd('aU')].concat(HERO_AGENTS.map((_, i) => wd('aC' + i))).join()
          : sec === 'rep'
          ? String(st.bw)
          : sec === 'duel'
          ? `${st.bw}|${st.fight}`
          : '';
      const key = sec + S + extra;
      if (st.cache[sec] && st.cache[sec].key === key) return st.cache[sec].g;

      const g: DrawItem[] = [];
      if (sec === 'hero') {
        const w = wd('aU') || 400;
        const h = aURef.current?.offsetHeight || 70;
        g.push({
          id: 'h1',
          an: 'aU',
          vw: w,
          s: L([w * 0.02, h * 1.04, w * 0.45, h * 0.99, w * 0.97, h * 1.02], 'r', Math.max(4, h * 0.075)),
          kind: 'hero',
          at: 0.15,
          dur: 0.4,
          total: 0,
        });
        const narrow = st.bw < 1080;
        HERO_AGENTS.forEach((a, i) => {
          const q = wd('aC' + i) || 90;
          const c = { ok: 'g', ask: 'o', no: 'r' }[a.v] || 'g';
          let m: Stroke[] = [];
          if (a.v === 'no') m = L([-4, 14, q + 5, 10], c, 3.4, a.n);
          if (narrow) {
            m = m.concat(
              a.note && a.v !== 'ok' ? T(a.note, q + 10, 20, 24, c, { who: a.n }) : tick(q + 12, 10, 20, c, a.n)
            );
          } else {
            m = m.concat(
              a.note ? T(a.note, 0, -16, 34, c, { who: a.n }) : [],
              a.v === 'ok' ? tick(a.note ? wide(a.note, 34) + 10 : 2, -28, 24, c, a.n) : []
            );
          }
          g.push({ id: 'hc' + i, an: 'aC' + i, vw: q, s: m, kind: 'hero', at: a.e - 0.05, dur: 0.45, total: 0 });
        });
      } else if (sec === 'board') {
        const C = getBoardClaims(S);
        const mr = spanRanges(C.map((c) => c.mark), 0.06, 0.86);
        const who = 'Orchestrator';
        C.forEach((c, i) => g.push({ id: 'm' + i, an: 'fit', s: c.mark, kind: 'mark', i, r: mr[i], total: 0 }));
        g.push({
          id: 'v',
          an: 'fit',
          s: S
            ? T('Conditional.', 26, 722, 44, 'b', { who }).concat(L([26, 736, 120, 732, 230, 734], 'b', 4.5, who))
            : T('Conditional.', 262, 722, 58, 'b', { who }).concat(
                L([262, 740, 400, 734, 520, 737], 'b', 5, who),
                T('Fix the two reds, then raise.', 566, 718, 39, 'b', { who })
              ),
          kind: 'board',
          r: [0.89, 0.98],
          total: 0,
        });
      } else if (sec === 'rep') {
        const N: [[string, string], string, number][] = [
          [['the answer,', 'up front'], 'b', 0],
          [['what investors', 'catch first'], 'r', 1],
          [['what holds up,', 'what doesn’t'], 'k', 0],
          [['your to-do list,', 'in order'], 'g', 1],
        ];
        N.forEach((n, i) => {
          const w = wd('aP' + i) || 200;
          const k = Math.min(1, w / 215);
          const m = S
            ? T(n[0].join(' '), 2, 34, 34, n[1], { max: w })
            : n[2]
            ? arrow([22, 60, 4, 58, -46, 66], n[1], 3.4).concat(
                T(n[0][0], 32, 56, 33 * k, n[1], { max: w - 32 }),
                T(n[0][1], 32, 92, 33 * k, n[1])
              )
            : T(n[0][0], 0, 56, 33 * k, n[1], { max: w - 24 }).concat(
                T(n[0][1], 0, 92, 33 * k, n[1]),
                arrow([wide(n[0][1], 33 * k) + 12, 84, w * 0.8, 86, w + 38, 74], n[1], 3.4)
              );
          g.push({ id: 'p' + i, an: 'aP' + i, vw: w, s: m, kind: 'seen', at: 0.2, dur: 1.1, total: 0 });
        });
      } else if (sec === 'duel') {
        const w = wd('aV') || 1200;
        const t = ['Both true. Prove the 12%.', 'It’s the forms, not the AI.', '$1.1B is enough. Say $1.1B.'][st.fight];
        const O_NAME = 'Orchestrator';
        const m = S
          ? T(t, w / 2, 62, 40, 'b', { a: 'c', max: w - 10, who: O_NAME })
          : L([w * 0.2, 12, w * 0.23, 62, w * 0.305, 86], 'b', 4, O_NAME).concat(
              L([w * 0.8, 12, w * 0.77, 62, w * 0.695, 86], 'b', 4, O_NAME),
              T(t, w / 2, 108, 54, 'b', { a: 'c', max: w * 0.37, who: O_NAME })
            );
        g.push({ id: 'd' + st.fight, an: 'aV', vw: w, s: m, kind: 'seen', at: 0.5, dur: 1.9, total: 0 });
      }
      g.forEach((q) => { q.total = sumStrokes(q.s); });
      st.cache[sec] = { key, g };
      st.dirty[sec] = true;
      return g;
    };

    const drawSq = () => {
      const st = stRef.current;
      const cv = cvSqRef.current;
      if (!cv) return;
      const colData = getCols(st.bw);
      const G = 24;
      const t = st.ht;
      const g = sizeCanvas(cv, st.bw, colData.h);
      const cell = (x: number, y: number, k: number, a: (typeof HERO_AGENTS)[number], r: number, i: number) => {
        const done = t > a.e + i * 0.012;
        let al = (0.45 + 0.55 * r) * Math.min(1, k);
        if (!done) al *= 0.6 + 0.4 * Math.sin(st.clock * 6 + r * 20);
        g.globalAlpha = al;
        g.fillStyle = done ? SQ[a.v] : SQ.work;
        const z = 23 * (0.5 + 0.5 * k);
        g.fillRect(x + 1 + (23 - z) / 2, y + 1 + (23 - z) / 2, z, z);
      };
      HERO_AGENTS.forEach((a, i) => {
        const p = colData.pts[i];
        const span = a.e - a.s;
        if (colData.small) {
          const x0 = Math.ceil(204 / G) * G;
          const most = Math.floor((st.bw - 12 - x0) / G);
          const n = Math.max(1, Math.round((most * a.score) / 90));
          const y0 = Math.round(p.y / G) * G;
          for (let x = 0; x < n; x++) {
            for (let y = 0; y < 2; y++) {
              const r = hash(x + i * 9, y);
              const k = ease((t - a.s - (x / most + r * 0.2) * span * 0.8) / 0.3);
              if (k > 0) cell(x0 + x * G, y0 + y * G, k, a, r, x * 4);
            }
          }
        } else {
          const rows = Math.round(a.score / 10);
          for (let x = 0; x < colData.n - 1; x++) {
            for (let y = 0; y < rows; y++) {
              const r = hash(x + i * 9, y + 3);
              const k = ease((t - a.s - (y / 9 + r * 0.22) * span * 0.8) / 0.3);
              if (k > 0) cell(p.x + x * G, colData.h - (y + 1) * G, k, a, r, y * 5);
            }
          }
        }
      });
    };

    const paintSec = (sec: string, el: HTMLElement, cv: HTMLCanvasElement, gs: DrawItem[], W: number, H: number, pen: DrawItem | null) => {
      const st = stRef.current;
      const g = sizeCanvas(cv, W, H);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      let tip: [number, number, Stroke] | null = null;
      const place = (q: DrawItem) => {
        if (q.an === 'fit') return fitBoard(W, H, st.small);
        const a = getAnchor(q.an);
        if (!a) return { k: 1, x: 0, y: 0 };
        const b = a.getBoundingClientRect();
        const e = el.getBoundingClientRect();
        const z = e.width / el.offsetWidth || 1;
        return { k: a.offsetWidth / (q.vw || 1), x: (b.left - e.left) / z, y: (b.top - e.top) / z };
      };
      gs.forEach((q) => {
        const u = st.U[q.id] || 0;
        if (u <= 0) return;
        const t = place(q);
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
            if (left <= 0 && q === pen) tip = [t.x + s.p[s.p.length - 1][0] * t.k, t.y + s.p[s.p.length - 1][1] * t.k, s];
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

      g.save();
      if (st.wiping != null) {
        g.beginPath();
        g.rect(st.wiping * W, 0, W, H);
        g.clip();
      }
      st.ops[sec].forEach((o) => {
        g.globalCompositeOperation = o.rub ? 'destination-out' : 'multiply';
        g.globalAlpha = o.rub ? 0.955 : 0.9;
        g.strokeStyle = o.rub ? '#000' : o.c;
        g.lineWidth = o.w;
        const p = o.p;
        g.beginPath();
        g.moveTo(p[0][0], p[0][1]);
        if (p.length < 2) g.lineTo(p[0][0] + 0.1, p[0][1]);
        for (let i = 1; i < p.length - 1; i++) {
          g.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
        }
        if (p.length > 1) g.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
        g.stroke();
      });
      g.restore();
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;

      if (st.wiping != null && st.ops[sec].length) {
        const x = st.wiping * W;
        const y = H * (0.5 + 0.34 * Math.sin(st.wiping * 22));
        g.fillStyle = '#2F4BFF';
        g.fillRect(x - 26, y - 60, 26, 120);
        g.fillStyle = '#C9CFDA';
        g.fillRect(x, y - 60, 22, 120);
      }
      if (tip && !still()) drawMarker(g, tip[0], tip[1], tip[2].c, tip[2].who, W);
    };

    const loop = (now: number) => {
      if (dead) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stRef.current;
      st.clock += dt;
      const root = rootRef.current;
      if (!root) {
        raf = requestAnimationFrame(loop);
        return;
      }

      const z = root.getBoundingClientRect().width / (root.offsetWidth || 1) || 1;
      const ih = window.innerHeight / z;
      const w = root.offsetWidth;
      const calm = still();
      const nextTall = ih > 1500 || calm;
      const nextVh = nextTall ? Math.min(820, Math.max(720, w * 0.57)) : ih - HEADER_HEIGHT;
      const nextSmall = w < 820;

      if (Math.abs(nextVh - st.vh) > 1 || nextSmall !== st.small || nextTall !== st.tall || w !== st.bw) {
        st.bw = w;
        st.vh = nextVh;
        st.small = nextSmall;
        st.tall = nextTall;
        setBw(w);
        setSmall(nextSmall);
        setTall(nextTall);
        setVh(nextVh);
      }

      const seen = (e: Element | null) => {
        if (!e) return false;
        const q = e.getBoundingClientRect();
        return q.bottom > 0 && q.top < window.innerHeight - Math.min(80, q.height * 0.3);
      };

      if (seen(squaresRef.current) || st.ht < 1.2) {
        st.ht = calm ? 99 : st.ht + dt;
        drawSq();
        const nextHq = st.ht > 5.4 ? 9 : st.ht < 0.45 ? 0 : 1 + HERO_AGENTS.reduce((n, a, i) => (st.ht >= a.s ? i : n), 0);
        if (nextHq !== st.hq) {
          st.hq = nextHq;
          setHq(nextHq);
        }
      }

      const sr = secRefs.current.board?.getBoundingClientRect();
      if (sr && stageRef.current) {
        const run = sr.height - stageRef.current.offsetHeight;
        let P = run > 60 ? Math.max(0, Math.min(1, (HEADER_HEIGHT * z - sr.top) / (run * 0.94))) : sr.top < ih * 0.8 ? 1 : 0;
        if (run <= 60 && !calm) {
          st.tallP = Math.min(1, st.tallP + (P ? dt / 16 : 0));
          P = st.tallP;
        }
        if (calm) P = 1;
        st.P += Math.max(-dt * 0.8, Math.min(dt * 0.16, P - st.P));
        const rep = st.P > 0.97;
        if (rep !== st.repOn) {
          st.repOn = rep;
          setRepOn(rep);
        }
      }

      for (const k in st.trig) {
        if (st.trig[k] < 1) st.trig[k] = Math.min(1, st.trig[k] + dt / 1.9);
      }

      if (st.wiping != null) {
        st.wiping += dt / 0.9;
        SECS.forEach((k) => { st.dirty[k] = true; });
        if (st.wiping >= 1) {
          st.wiping = null;
          SECS.forEach((k) => { st.ops[k] = []; });
        }
      }

      let nextZone = st.zone;
      const cy = window.innerHeight / 2;
      SECS.forEach((sec) => {
        const el = sec === 'board' ? stageRef.current : secRefs.current[sec];
        const cv = cvRefs.current[sec];
        if (!el || !cv) return;
        const box = el.getBoundingClientRect();
        if (box.bottom < -40 || box.top > window.innerHeight + 40) return;
        if (!st.tall && box.top < cy && box.bottom > cy) nextZone = sec;

        const gs = buildSec(sec);
        const W = el.offsetWidth;
        const H = el.offsetHeight;
        let pen: DrawItem | null = null;
        let moving = false;

        gs.forEach((q) => {
          const u = st.U[q.id] || 0;
          let to = 0;
          if (q.kind === 'hero') to = (st.ht - (q.at || 0)) / (q.dur || 1);
          else if (q.kind === 'board' && q.r) to = (st.P - q.r[0]) / (q.r[1] - q.r[0]);
          else if (q.kind === 'mark' && q.r && q.i != null) {
            to = Math.max((st.P - q.r[0]) / (q.r[1] - q.r[0]), st.trig[q.i] || 0);
          } else if (q.kind === 'seen') {
            const a = getAnchor(q.an)?.getBoundingClientRect();
            if (a && (u > 0 || a.top < window.innerHeight * 0.86)) {
              const t = (st.wait[q.id] = (st.wait[q.id] || 0) + dt);
              to = (t - (q.at || 0)) / (q.dur || 1);
            }
          }
          if (calm) to = 1;
          to = Math.max(0, Math.min(1, to));
          if (Math.abs(to - u) > 1e-5) {
            if (to > u) pen = q;
            st.U[q.id] = to;
            moving = true;
          }
        });

        const sizeKey = `${W}x${H}`;
        const cvAny = cv as HTMLCanvasElement & { _k?: string; _pen?: boolean; _key?: string };
        if (moving || st.dirty[sec] || cvAny._k !== sizeKey || cvAny._pen || cvAny._key !== st.cache[sec].key) {
          cvAny._key = st.cache[sec].key;
          cvAny._pen = !!pen;
          cvAny._k = sizeKey;
          st.dirty[sec] = false;
          paintSec(sec, el, cv, gs, W, H, pen);
        }
      });

      if (nextZone !== st.zone) {
        st.zone = nextZone;
        setZone(nextZone);
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
    };
  }, []);

  const getPos = (e: React.PointerEvent, el: HTMLElement): [number, number] => {
    const r = el.getBoundingClientRect();
    const k = r.width / el.offsetWidth || 1;
    return [(e.clientX - r.left) / k, (e.clientY - r.top) / k];
  };

  const onBoardDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button > 0 || (e.target as Element).closest?.('button,input,a,label')) return;
    if (e.pointerType === 'touch' && !stRef.current.touchPen) return;
    if (stRef.current.wiping != null) return;
    const el = e.currentTarget;
    const rub = tool === 'x';
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const o: DrawOp = { c: INK[tool] || '#000', w: rub ? 46 : 5.5, rub, p: [getPos(e, el)] };
    stRef.current.ops.board.push(o);
    stRef.current.live = { o, el, sec: 'board' };
    stRef.current.dirty.board = true;
  };

  const onBoardMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const l = stRef.current.live;
    if (!l) return;
    const p = getPos(e, l.el);
    const q = l.o.p[l.o.p.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 2.5) {
      l.o.p.push(p);
      stRef.current.dirty[l.sec] = true;
    }
  };

  const onBoardUp = () => {
    const l = stRef.current.live;
    if (!l) return;
    stRef.current.live = null;
    const o = l.o;
    if (o.rub) return;
    const xs = o.p.map((p) => p[0]);
    const ys = o.p.map((p) => p[1]);
    const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const t = fitBoard(l.el.offsetWidth, l.el.offsetHeight, small);
    const v = [(b[0] - t.x) / t.k, (b[1] - t.y) / t.k, (b[2] - t.x) / t.k, (b[3] - t.y) / t.k];
    const tap = Math.max(b[2] - b[0], b[3] - b[1]) < 14;
    const mx = (v[0] + v[2]) / 2;
    const my = (v[1] + v[3]) / 2;
    let hit: ReturnType<typeof getBoardClaims>[number] | null = null;
    let best = 1e9;
    getBoardClaims(small).forEach((c) => {
      const q = c.box;
      const cx = q[0] + q[2] / 2;
      const cy = q[1] + q[3] / 2;
      const ix = Math.min(v[2], q[0] + q[2]) - Math.max(v[0], q[0]);
      const iy = Math.min(v[3], q[1] + q[3]) - Math.max(v[1], q[1]);
      if (ix < -6 || iy < -6) return;
      const d = Math.hypot(cx - mx, cy - my);
      if (d < best) { best = d; hit = c; }
    });
    if (tap) stRef.current.ops.board.pop();
    if (hit) checkClaim(hit);
    stRef.current.dirty.board = true;
  };

  const handlePickTool = (id: string) => {
    const same = stRef.current.touchPen && tool === id;
    stRef.current.touchPen = !same;
    setTool(id);
    setArmed(!same);
  };

  const F = fitBoard(bw, vh, small);
  const sn = getCols(bw);
  const f = DISAGREEMENTS[fight];
  const prints = getBoardPrints(small, 'Kettle Clinic');
  const sqColorMap: Record<string, string> = {
    'Financial Forensics': SQ.no,
    'Market Intelligence': SQ.no,
    'Tech Diligence': SQ.ask,
  };
  const heroNote = over
    ? 'Let go to add this deck'
    : deck
    ? 'Deck added. Press Evaluate to send it.'
    : hq === 0
    ? 'Sample run on a made-up startup'
    : hq === 9
    ? 'Verdict: Conditional. Scroll to see the whole pitch marked up.'
    : `${HERO_AGENTS[hq - 1].n} ${HERO_AGENTS[hq - 1].act}`;

  return (
    <div
      ref={rootRef}
      className="graph-bg"
      style={{ position: 'relative', containerType: 'inline-size', touchAction: stRef.current.touchPen && armed ? 'none' : 'auto' }}
    >
      <section
        className="s hero"
        ref={(el) => { secRefs.current.hero = el; }}
        onDragOver={(e) => { e.preventDefault(); if (!over) setOver(true); }}
        onDragLeave={() => { if (over) setOver(false); }}
        onDrop={(e) => {
          e.preventDefault();
          const file = e.dataTransfer?.files?.[0];
          if (file) { setOver(false); setDeck(file); }
        }}
        style={{ userSelect: 'auto' }}
      >
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.hero = el; }} aria-hidden="true" />
        <div style={{ position: 'relative', width: 'min(1240px, 91cqw)', margin: '0 auto', paddingTop: 44, textAlign: 'center' }}>
          <h1 style={{ margin: 0, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(42px, 5.2cqw, 92px)', lineHeight: 1, letterSpacing: '-0.04em', textWrap: 'balance' }}>
            Drop in your pitch. Watch seven agents{' '}
            <span ref={aURef} style={{ display: 'inline-block' }}>take it apart.</span>
          </h1>
          <PitchForm
            typed={typed}
            deck={deck}
            onType={setTyped}
            onPickFile={(file) => { setOver(false); setDeck(file); }}
            glow={over}
            center
          />
          <p style={{ marginTop: 16, fontSize: 17, color: '#3C424F' }}>It’s free. No account needed.</p>
          <div style={{ marginTop: 2, minHeight: 27, fontSize: 17, color: '#4C5361' }} aria-live="polite">{heroNote}</div>
        </div>

        <div className="stage" ref={squaresRef}>
          <canvas ref={cvSqRef} aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }} />
          {HERO_AGENTS.map((a, i) => (
            <div key={i} style={{ position: 'absolute', left: sn.pts[i].x, top: sn.pts[i].y, width: sn.pts[i].w }}>
              <span ref={(el) => { aCRefs.current[i] = el; }} style={{ display: 'inline-block', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 19, lineHeight: 1.2, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
                {a.claim}
              </span>
              <span style={{ display: 'block', fontSize: 15, lineHeight: 1.3, marginTop: 4, color: '#4C5361' }}>{a.n}</span>
            </div>
          ))}
        </div>
      </section>

      <WhatGoesOn padding="96px 4.4cqw 96px" />

      <section id="how-it-works" className="s" ref={(el) => { secRefs.current.board = el; }} style={{ height: tall ? vh : vh + 2600 }}>
        <div
          className="s"
          ref={stageRef}
          onPointerDown={onBoardDown}
          onPointerMove={onBoardMove}
          onPointerUp={onBoardUp}
          onPointerCancel={onBoardUp}
          style={{ position: 'sticky', top: HEADER_HEIGHT, height: vh, overflow: 'hidden', cursor: getMarkerCursor(tool) }}
        >
          <div style={{ position: 'absolute', left: F.x, top: F.y, width: small ? 390 : 1300, height: small ? 762 : 756, transform: `scale(${F.k})`, transformOrigin: '0 0', pointerEvents: 'none' }}>
            <div style={{ position: 'absolute', left: small ? 14 : 240, top: small ? 6 : 16, width: small ? 362 : 820, height: small ? 668 : 640, background: '#FFFFFF', border: '1px solid #16181D', boxShadow: '0 18px 50px rgba(22,24,29,.10)' }} />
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
          <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.board = el; }} role="img" aria-label="A pitch for Kettle Clinic on one page, marked up in pen by seven agents. Verdict: Conditional." />
          <div className="keys">
            {getBoardClaims(small).map((c) => (
              <button key={c.id} type="button" className="b" onClick={() => checkClaim(c)}>Check: {c.name}</button>
            ))}
          </div>
          <div className="sr" aria-live="polite">{said}</div>
          <p style={{ position: 'absolute', left: '4.4cqw', bottom: 22, maxWidth: 'min(300px, 40cqw)', lineHeight: 1.3, fontSize: 16, color: '#4C5361', pointerEvents: 'none', display: small ? 'none' : 'block' }}>
            Sample findings on a made-up startup
          </p>
          <Link href="/report" style={{ position: 'absolute', right: '4.4cqw', bottom: 16, padding: '6px 0', fontWeight: 600, color: '#16181D', textUnderlineOffset: '0.25em', opacity: repOn ? 1 : 0, pointerEvents: repOn ? 'auto' : 'none', transition: 'opacity .4s', zIndex: 3, display: small ? 'none' : 'block' }}>
            See the full report
          </Link>
        </div>
      </section>

      <section id="what-you-get" className="s" ref={(el) => { secRefs.current.rep = el; }} style={{ padding: '120px 4.4cqw 96px', userSelect: 'auto' }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.rep = el; }} aria-hidden="true" />
        <h2 style={{ margin: '0 0 56px', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance', maxWidth: '14em' }}>
          It all comes back as one report.
        </h2>
        <div style={{ maxWidth: 1300, margin: '0 auto' }}>
          <div className="row">
            <div className="slot" ref={(el) => { aPRefs.current[0] = el; }} />
            <div className="sheet first">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px 28px' }}>
                <div>
                  <span style={{ fontSize: 16, color: '#4C5361' }}>Kettle Clinic, the verdict</span>
                  <div style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, letterSpacing: '-0.025em', fontSize: 'clamp(34px, 3.6cqw, 54px)', lineHeight: 1.1, display: 'flex', alignItems: 'center', gap: 14 }}>
                    <span style={{ width: 26, height: 26, background: '#FFC03D' }} />
                    Conditional
                  </div>
                </div>
                <p style={{ maxWidth: '22em' }}>Real founder, real customers. Fix two slides, then raise.</p>
              </div>
            </div>
          </div>

          <div className="row">
            <div className="slot r" ref={(el) => { aPRefs.current[1] = el; }} />
            <div className="sheet">
              <div style={{ fontSize: 16, color: '#4C5361', marginBottom: 10 }}>Red flags</div>
              <div style={{ display: 'grid', gap: 10, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, letterSpacing: '-0.025em', fontSize: 'clamp(21px, 1.9cqw, 27px)', lineHeight: 1.25 }}>
                <div>The deck says a $4B market. We found $1.1B.</div>
                <div>The deck says 40% growth. The statements say 12%.</div>
              </div>
            </div>
          </div>

          <div className="row">
            <div className="slot" ref={(el) => { aPRefs.current[2] = el; }} />
            <div className="sheet">
              <div style={{ fontSize: 16, color: '#4C5361', marginBottom: 6 }}>What each agent found</div>
              {AGENT_SUMMARY.map(([name, find, color, word], i) => (
                <div key={i} className="ag">
                  <strong style={{ fontWeight: 600 }}>{name}</strong>
                  <span className="f">{find}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, whiteSpace: 'nowrap' }}>
                    <span style={{ width: 12, height: 12, background: color }} />
                    {word}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="row">
            <div className="slot r" ref={(el) => { aPRefs.current[3] = el; }} />
            <div className="sheet last">
              <div style={{ fontSize: 16, color: '#4C5361', marginBottom: 10 }}>What to fix first</div>
              <ol style={{ margin: 0, paddingLeft: '1.3em', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, letterSpacing: '-0.025em', fontSize: 'clamp(20px, 1.7cqw, 24px)', lineHeight: 1.5 }}>
                <li>Change $4B to $1.1B</li>
                <li>Show 12%, then prove it</li>
                <li>Write the patient data plan</li>
              </ol>
            </div>
          </div>
        </div>
        <p style={{ position: 'relative', marginTop: 34, textAlign: 'center' }}>
          <Link href="/report" style={{ fontWeight: 600, color: '#16181D', textUnderlineOffset: '0.25em' }}>
            Read the whole sample report
          </Link>
        </p>
      </section>

      <section className="s" ref={(el) => { secRefs.current.duel = el; }} style={{ padding: '96px 4.4cqw 104px', userSelect: 'auto' }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.duel = el; }} aria-hidden="true" />
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: '20px 6cqw', marginBottom: 40 }}>
          <h2 style={{ margin: 0, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance', maxWidth: '11em' }}>
            Seven agents argue. You get one answer.
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 26px' }}>
            {DISAGREEMENTS.map((x, i) => (
              <button
                key={i}
                type="button"
                className="b tab"
                onClick={() => {
                  stRef.current.U['d' + i] = 0;
                  stRef.current.wait['d' + i] = 0;
                  setFight(i);
                }}
                aria-pressed={i === fight}
                style={{ borderColor: i === fight ? '#2F4BFF' : 'transparent' }}
              >
                {x[0]}
              </button>
            ))}
          </div>
        </div>
        <div className="duel" aria-live="polite">
          <div style={{ background: '#FFFFFF', border: '1px solid #16181D', padding: '26px 30px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 600 }}>
              <span style={{ width: 14, height: 14, background: sqColorMap[f[1]] || SQ.ok }} />
              {f[1]}
            </div>
            <p style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(23px, 2.1cqw, 31px)', lineHeight: 1.2, letterSpacing: '-0.025em', marginTop: 12 }}>{f[2]}</p>
          </div>
          <div style={{ background: '#FFFFFF', border: '1px solid #16181D', padding: '26px 30px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 600 }}>
              <span style={{ width: 14, height: 14, background: sqColorMap[f[3]] || SQ.ok }} />
              {f[3]}
            </div>
            <p style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(23px, 2.1cqw, 31px)', lineHeight: 1.2, letterSpacing: '-0.025em', marginTop: 12 }}>{f[4]}</p>
          </div>
        </div>
        <div ref={aVRef} style={{ height: small ? 96 : 150 }} />
        <p aria-live="polite" style={{ position: 'relative', maxWidth: '34em', margin: '0 auto', textAlign: 'center', color: '#3C424F' }}>{f[5]}</p>
      </section>

      <section className="s" style={{ padding: '96px 4.4cqw 104px', userSelect: 'auto' }}>
        <div className="seat-grid">
          <HotSeatChair maxWidth={360} />
          <div>
            <h2 style={{ margin: 0, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance' }}>
              Then practise the hard questions.
            </h2>
            <p style={{ margin: '18px 0 34px', maxWidth: '30em', color: '#3C424F' }}>
              HotSeat is an AI investor that has read your report. It asks about the weak spots, so you hear them here first.
            </p>
            <p style={{ fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(25px, 2.3cqw, 34px)', lineHeight: 1.22, letterSpacing: '-0.02em', maxWidth: '22em' }}>
              Your deck says 40% growth. Your statements say 12%. Which is right?
            </p>
            <div style={{ display: 'grid', gap: 10, marginTop: 20, maxWidth: 620 }}>
              {HOTSEAT_MINI_TRIES.map((t, i) => (
                <button
                  key={i}
                  type="button"
                  className="b ans-btn"
                  onClick={() => setTryN(i)}
                  aria-pressed={tryN === i}
                  style={{ background: tryN === i ? '#E8EDFF' : '#FFFFFF' }}
                >
                  {t[0]}
                </button>
              ))}
            </div>
            <p aria-live="polite" style={{ minHeight: 58, marginTop: 18, fontSize: 21, lineHeight: 1.35, maxWidth: '30em' }}>
              {tryN < 0 ? 'Pick an answer and see what comes back.' : HOTSEAT_MINI_TRIES[tryN][1]}
            </p>
            <Link className="go" href="/hotseat" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 56, marginTop: 10, padding: '0 28px', background: '#16181D', color: '#FFFFFF', fontWeight: 600, textDecoration: 'none', borderRadius: 4 }}>
              Take the seat
            </Link>
          </div>
        </div>
      </section>

      <section id="questions" className="s" style={{ padding: '96px 4.4cqw 72px', userSelect: 'auto' }}>
        <h2 style={{ margin: '0 0 48px', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance' }}>
          Fair questions
        </h2>
        <div className="ask">
          {FAQS.map(([q, a], i) => (
            <div key={i} style={{ borderTop: '1px solid #16181D', paddingTop: 18 }}>
              <h3 style={{ margin: '0 0 6px', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 25, letterSpacing: '-0.02em' }}>{q}</h3>
              <p style={{ maxWidth: '30em', color: '#3C424F' }}>{a}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="s" ref={(el) => { secRefs.current.turn = el; }} style={{ padding: '96px 0', userSelect: 'auto' }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.turn = el; }} aria-hidden="true" />
        <div style={{ position: 'relative', padding: '0 4.4cqw', display: 'flex', flexWrap: 'wrap', gap: '28px 6cqw', alignItems: 'end', justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance', maxWidth: '11em' }}>
            Put your own pitch on the board.
          </h2>
          <div style={{ flex: '0 1 580px' }}>
            <PitchForm
              typed={typed}
              deck={deck}
              onType={setTyped}
              onPickFile={(file) => { setOver(false); setDeck(file); }}
              glow={over}
            />
          </div>
        </div>
      </section>

      <MarkerTray
        visible={zone === 'board'}
        hint="Circle a claim you doubt"
        tool={tool}
        armed={armed}
        onPickTool={handlePickTool}
        onWipe={() => {
          stRef.current.wiping = 0;
          stRef.current.trig = {};
        }}
      />
    </div>
  );
}
