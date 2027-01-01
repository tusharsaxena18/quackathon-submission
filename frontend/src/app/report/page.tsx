'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import MarkerTray, { getMarkerCursor } from '@/components/MarkerTray';
import ReportAgents from '@/components/report/ReportAgents';
import {
  REPORT_AGENTS,
  REPORT_NOTES,
  DISAGREEMENTS,
  TODOS,
  STATUS_WORDS,
} from '@/data/kettleClinic';
import { INK, SQ } from '@/lib/hand';
import {
  Stroke,
  T,
  L,
  tick,
  arrow,
  st as makeStroke,
  sumStrokes,
  sizeCanvas,
  traceLine,
  drawMarker,
  hash,
  still,
  Point,
} from '@/lib/draw';

interface DrawOp {
  c: string;
  w: number;
  rub: boolean;
  curve?: boolean;
  p: Point[];
}

interface DrawItem {
  id: string;
  an: string;
  vw: number;
  s: Stroke[];
  kind: 'seen' | 'scroll' | 'since' | 'on';
  at?: number;
  dur: number;
  total: number;
}

const SECS = ['top', 'flag', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'grow', 'fix'];
const CASE_LABELS: [string, number][] = [['Slow, 6%', 0.06], ['Statements, 12%', 0.12], ['Fast, 18%', 0.18]];

function revenueY(v: number): number {
  return 402 - (v / 600) * 376;
}

function growthPath(g: number): Point[] {
  const p: Point[] = [];
  for (let m = 0; m <= 12; m++) {
    const v = 40 * Math.pow(1 + g, m);
    const y = revenueY(v);
    p.push([58 + m * 53.5, Math.max(20, y)]);
    if (y < 20) break;
  }
  return p;
}

function calcCurve(g: number) {
  const pts: Point[] = [];
  let c = 900;
  let r = 40;
  let out = 0;
  let low = 900;
  for (let m = 0; m <= 18; m++) {
    const y = 260 - (c / 900) * 205;
    if (c < 0) {
      const prev = pts[pts.length - 1];
      const f = (260 - prev[1]) / (y - prev[1]);
      pts.push([prev[0] + f * 44.44, 260]);
      out = m;
      break;
    }
    low = Math.min(low, c);
    if (y < 0) {
      const prev = pts[pts.length - 1];
      const f = prev[1] / (prev[1] - y);
      pts.push([prev[0] + f * 44.44, 0]);
      break;
    }
    pts.push([m * 44.44, y]);
    c += r - 150;
    r *= 1 + g;
  }
  return {
    d: pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(''),
    out,
    low,
  };
}

function nearestAgent(u: number, v: number): [number, number] {
  let b = 0;
  let bd = 9;
  REPORT_AGENTS.forEach((a, i) => {
    const d = Math.hypot((u - a[6] / 100) * 1.45, v - a[7] / 100);
    if (d < bd) {
      bd = d;
      b = i;
    }
  });
  return [b, bd];
}

export default function ReportPage() {
  const [tool, setTool] = useState('b');
  const [armed, setArmed] = useState(true);
  const [pct, setPct] = useState(12);
  const [zone, setZone] = useState('');
  const [growSay, setGrowSay] = useState('');
  const [mz, setMz] = useState(-1);
  const [fight, setFight] = useState(0);
  const [kase, setKase] = useState(1);
  const [risk, setRisk] = useState(0);
  const [barsOn, setBarsOn] = useState(false);
  const [done, setDone] = useState<boolean[]>([false, false, false, false, false, false]);
  const [right, setRight] = useState<number[]>([0, 0, 0, 0, 0, 0, 0, 0]);
  const [shared, setShared] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLCanvasElement>(null);
  const secRefs = useRef<Record<string, HTMLElement | null>>({});
  const cvRefs = useRef<Record<string, HTMLCanvasElement | null>>({});
  const aVerRef = useRef<HTMLDivElement>(null);
  const aFRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const aGRefs = useRef<(HTMLDivElement | null)[]>([]);
  const aNRefs = useRef<(HTMLDivElement | null)[]>([]);
  const aGrowRRef = useRef<HTMLDivElement>(null);
  const aChartRef = useRef<HTMLDivElement>(null);
  const aBRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const aTRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const stRef = useRef({
    mz: -1,
    p: 0,
    mapKey: '',
    bw: 1440,
    small: false,
    zone: '',
    tool: 'b',
    touchPen: false,
    done: [false, false, false, false, false, false],
    resp: null as { a: string; b: string; c: string; curve: Point[] | null } | null,
    respN: 0,
    respT: 0,
    respSeen: false,
    U: {} as Record<string, number>,
    wait: {} as Record<string, number>,
    dirty: {} as Record<string, boolean>,
    cache: {} as Record<string, { key: string; g: DrawItem[] }>,
    ops: { grow: [] } as Record<string, DrawOp[]>,
    live: null as { o: DrawOp; el: HTMLElement; sec: string } | null,
    wiping: null as number | null,
  });

  useEffect(() => { stRef.current.mz = mz; }, [mz]);
  useEffect(() => { stRef.current.tool = tool; }, [tool]);
  useEffect(() => { stRef.current.done = done; }, [done]);

  const evalGrowth = (nextPct: number, quiet?: boolean, drawn?: boolean) => {
    const g = nextPct / 100;
    let c = 900;
    let r = 40;
    let out = 0;
    let low = 900;
    for (let m = 1; m <= 24; m++) {
      c += r - 150;
      r *= 1 + g;
      low = Math.min(low, c);
      if (c <= 0) {
        out = m;
        break;
      }
    }
    const a = drawn
      ? `You drew ${nextPct}% a month.`
      : nextPct === 12
      ? '12% a month is real.'
      : `At ${nextPct}% a month:`;
    const b = out ? `Cash runs out in month ${out}.` : `Cash gets down to $${Math.round(low)}k.`;
    const d =
      nextPct < 8
        ? 'Cut costs, or raise first.'
        : nextPct <= 15
        ? 'Honest. Now show the proof.'
        : 'Faster than your record. Prove it.';
    const st = stRef.current;
    st.resp = { a, b, c: d, curve: drawn || nextPct === 12 ? null : growthPath(g) };
    st.respN += 1;
    st.respT = 0;
    st.respSeen = !quiet;
    if (!quiet) {
      setPct(nextPct);
      setGrowSay(`${a} ${b} ${d}`);
    }
  };

  useEffect(() => {
    if (still()) stRef.current.p = 1;
    if (window.matchMedia?.('(hover: none)').matches) setArmed(false);
    evalGrowth(12, true);
    const tid = window.setTimeout(() => setBarsOn(true), 200);

    let dead = false;
    let raf = 0;
    let last = performance.now();

    const getAnchor = (an: string): HTMLElement | null => {
      if (an === 'aVer') return aVerRef.current;
      if (an === 'aGrowR') return aGrowRRef.current;
      if (an === 'aChart') return aChartRef.current;
      if (an.startsWith('aF')) return aFRefs.current[Number(an.slice(2))] || null;
      if (an.startsWith('aG')) return aGRefs.current[Number(an.slice(2))] || null;
      if (an.startsWith('aN')) return aNRefs.current[Number(an.slice(2))] || null;
      if (an.startsWith('aB')) return aBRefs.current[Number(an.slice(2))] || null;
      if (an.startsWith('aT')) return aTRefs.current[Number(an.slice(2))] || null;
      return null;
    };

    const buildSec = (sec: string): DrawItem[] => {
      const st = stRef.current;
      const S = st.small;
      const wd = (an: string) => getAnchor(an)?.offsetWidth || 0;
      const key =
        sec +
        S +
        st.bw +
        (sec === 'grow' ? st.respN : sec === 'fix' ? st.done.join() + wd('aT0') : sec === 'flag' ? wd('aF0') : '');
      if (st.cache[sec] && st.cache[sec].key === key) return st.cache[sec].g;

      const g: DrawItem[] = [];
      if (sec === 'top') {
        const w = wd('aVer') || 420;
        const k = Math.min(1, w / 400);
        g.push({
          id: 'ver',
          an: 'aVer',
          vw: w,
          s: T('Conditional', 2, 64 * k, 76 * k, 'b', { who: 'Orchestrator' }).concat(
            L([2, 80 * k, 150 * k, 74 * k, 330 * k, 78 * k], 'b', 5, 'Orchestrator')
          ),
          kind: 'seen',
          at: 0.7,
          dur: 1.5,
          total: 0,
        });
      } else if (sec === 'flag') {
        const notes: [string, string, string][] = [
          ['$1.1B we found', 'r', 'Market Intelligence'],
          ['12% in the statements', 'r', 'Financial Forensics'],
          ['where’s the plan?', 'o', 'Risk Radar'],
        ];
        notes.forEach((n, i) => {
          const q = wd('aF' + i) || 160;
          const w = wd('aG' + i) || 300;
          g.push(
            {
              id: 'fs' + i,
              an: 'aF' + i,
              vw: q,
              s:
                i < 2
                  ? L([-4, 24, q + 5, 17], 'r', 4.5, n[2])
                  : L([0, 42, q * 0.33, 38, q * 0.66, 43, q, 39], 'o', 4, n[2]),
              kind: 'seen',
              at: 0.3 + i * 1.5,
              dur: 0.4,
              total: 0,
            },
            {
              id: 'fn' + i,
              an: 'aG' + i,
              vw: w,
              s: T(n[0], 0, 44, 42, n[1], { who: n[2], max: w - 4 }),
              kind: 'seen',
              at: 0.7 + i * 1.5,
              dur: 1,
              total: 0,
            }
          );
        });
      } else if (sec[0] === 'a') {
        const i = Number(sec[1]);
        const w = wd('aN' + i) || 380;
        const c = { ok: 'g', ask: 'o', no: 'r' }[REPORT_AGENTS[i - 1][4]] || 'g';
        g.push({
          id: 'n' + i,
          an: 'aN' + i,
          vw: w,
          s: T(REPORT_NOTES[i] || '', 0, 46, 42, c, { who: REPORT_AGENTS[i - 1][0], max: w - 6 }),
          kind: 'seen',
          at: 0.3,
          dur: 1.2,
          total: 0,
        });
      } else if (sec === 'grow') {
        g.push({
          id: 'g2',
          an: 'aChart',
          vw: 720,
          s: T('start here', 92, 336, S ? 46 : 30, 'b').concat(arrow([88, 338, 78, 346, 70, 358], 'b', 3)),
          kind: 'scroll',
          dur: 1,
          total: 0,
        });
        if (st.resp) {
          const R = st.resp;
          const F = 'Financial Forensics';
          if (R.curve) {
            g.push({ id: 'g3' + st.respN, an: 'aChart', vw: 720, s: [makeStroke(R.curve, 'k', 4.5)], kind: 'since', at: 0, dur: 0.7, total: 0 });
          }
          g.push(
            {
              id: 'g4' + st.respN,
              an: 'aChart',
              vw: 720,
              s: [makeStroke(growthPath(0.12), 'r', 4.5, F)].concat(
                T(S ? '12% is real' : '12%, say the statements', 694, 382, S ? 46 : 30, 'r', { a: 'r', who: F })
              ),
              kind: 'since',
              at: R.curve ? 0.7 : 0.2,
              dur: 1.1,
              total: 0,
            },
            {
              id: 'g5' + st.respN,
              an: 'aGrowR',
              vw: 520,
              s: T(R.a, 0, 52, 38, 'r', { who: F, max: 510 }).concat(
                T(R.b, 0, 104, 38, 'r', { who: F, max: 510 }),
                T(R.c, 0, 176, 42, 'b', { who: 'Orchestrator', max: 510 })
              ),
              kind: 'since',
              at: R.curve ? 1.8 : 1.3,
              dur: 2.4,
              total: 0,
            }
          );
        }
      } else if (sec === 'fix') {
        TODOS.forEach((_, i) => {
          if (!st.done[i]) return;
          const w = wd('aT' + i) || 200;
          const h = aTRefs.current[i]?.offsetHeight || 30;
          g.push(
            { id: 'fk' + i, an: 'aB' + i, vw: 26, s: tick(3, 12, 32, 'g'), kind: 'on', dur: 0.3, total: 0 },
            {
              id: 'fl' + i,
              an: 'aT' + i,
              vw: w,
              s:
                h > 44
                  ? L([-2, h * 0.3, w, h * 0.26], 'g', 3.2).concat(L([-2, h * 0.78, w * 0.7, h * 0.74], 'g', 3.2))
                  : L([-2, h * 0.56, w + 4, h * 0.48], 'g', 3.2),
              kind: 'on',
              dur: 0.45,
              total: 0,
            }
          );
        });
      }

      g.forEach((q) => {
        q.total = sumStrokes(q.s);
      });
      st.cache[sec] = { key, g };
      st.dirty[sec] = true;
      return g;
    };

    const drawMap = () => {
      const st = stRef.current;
      const el = mapRef.current;
      if (!el) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w) return;
      const key = `${w}|${h}|${st.p.toFixed(3)}|${st.mz}`;
      if (key === st.mapKey) return;
      st.mapKey = key;
      const g = sizeCanvas(el, w, h);
      const G = 16;
      for (let x = 0; x * G < w; x++) {
        for (let y = 0; y * G < h; y++) {
          const r = hash(x + 3, y + 7);
          const n = nearestAgent((x * G + 8) / w, (y * G + 8) / h);
          const a = REPORT_AGENTS[n[0]];
          const lit = st.p > n[1] * 1.5 + r * 0.3;
          const seen = r < 0.35 + a[2] / 115;
          g.globalAlpha = 1;
          g.fillStyle = '#F0F2F6';
          g.fillRect(x * G, y * G, G - 1, G - 1);
          if (lit && seen) {
            g.globalAlpha = (0.3 + hash(y, x) * 0.7) * (st.mz < 0 || st.mz === n[0] ? 1 : 0.22);
            g.fillStyle = SQ[a[4]];
            g.fillRect(x * G, y * G, G - 1, G - 1);
          }
        }
      }
    };

    const paintSec = (sec: string, el: HTMLElement, cv: HTMLCanvasElement, gs: DrawItem[], W: number, H: number, pen: DrawItem | null) => {
      const st = stRef.current;
      const g = sizeCanvas(cv, W, H);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      let tip: [number, number, Stroke] | null = null;
      gs.forEach((q) => {
        const u = st.U[q.id] || 0;
        if (u <= 0) return;
        const a = getAnchor(q.an);
        if (!a) return;
        const b = a.getBoundingClientRect();
        const e = el.getBoundingClientRect();
        const z = e.width / el.offsetWidth || 1;
        const t = { k: a.offsetWidth / q.vw, x: (b.left - e.left) / z, y: (b.top - e.top) / z };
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
            const pa = s.p[i - 1];
            const pb = s.p[Math.min(i, s.p.length - 1)];
            const f = (left - s.cum[i - 1]) / (s.cum[i] - s.cum[i - 1] || 1);
            const x = pa[0] + (pb[0] - pa[0]) * f;
            const y = pa[1] + (pb[1] - pa[1]) * f;
            traceLine(g, s.p, i - 1, x, y);
            if (q === pen) tip = [t.x + x * t.k, t.y + y * t.k, s];
            left = 0;
          }
        }
        g.restore();
      });

      if (sec === 'grow') {
        g.save();
        if (st.wiping != null) {
          g.beginPath();
          g.rect(st.wiping * W, 0, W, H);
          g.clip();
        }
        (st.ops.grow || []).forEach((o) => {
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
        if (st.wiping != null && st.ops.grow.length) {
          const x = st.wiping * W;
          const y = H * (0.5 + 0.34 * Math.sin(st.wiping * 22));
          g.fillStyle = '#2F4BFF';
          g.fillRect(x - 26, y - 60, 26, 120);
          g.fillStyle = '#C9CFDA';
          g.fillRect(x, y - 60, 22, 120);
        }
      }

      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      if (tip && !still()) drawMarker(g, tip[0], tip[1], tip[2].c, tip[2].who, W);
    };

    const loop = (now: number) => {
      if (dead) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = stRef.current;
      const root = rootRef.current;
      if (!root) {
        raf = requestAnimationFrame(loop);
        return;
      }

      const ih = window.innerHeight;
      st.bw = root.offsetWidth;
      st.small = st.bw < 820;
      const calm = still();
      st.p = Math.min(1, st.p + dt / 2.2);
      drawMap();

      if (st.wiping != null) {
        st.wiping += dt / 0.9;
        st.dirty.grow = true;
        if (st.wiping >= 1) {
          st.wiping = null;
          st.ops.grow = [];
        }
      }

      let nextZone = st.zone;
      const cy = ih / 2;
      SECS.forEach((sec) => {
        const el = secRefs.current[sec];
        const cv = cvRefs.current[sec];
        if (!el || !cv) return;
        const box = el.getBoundingClientRect();
        if (box.bottom < -40 || box.top > ih + 40) return;
        if (box.top < cy && box.bottom > cy) nextZone = sec;

        const gs = buildSec(sec);
        const W = el.offsetWidth;
        const H = el.offsetHeight;
        let pen: DrawItem | null = null;
        let moving = false;

        if (sec === 'grow' && st.resp) {
          if (!st.respSeen && aChartRef.current) {
            const b = aChartRef.current.getBoundingClientRect();
            if ((st.U.g2 || 0) > 0.95 && b.top < ih * 0.7) st.respSeen = true;
          }
          if (st.respSeen) st.respT += dt;
        }

        gs.forEach((q) => {
          const u = st.U[q.id] || 0;
          let to = 0;
          if (q.kind === 'since') to = st.respSeen ? (st.respT - (q.at || 0)) / q.dur : 0;
          else if (q.kind === 'on') to = u + dt / q.dur;
          else if (q.kind === 'seen') {
            const a = getAnchor(q.an)?.getBoundingClientRect();
            if (a && (u > 0 || a.top < ih * 0.86)) {
              const t = (st.wait[q.id] = (st.wait[q.id] || 0) + dt);
              to = (t - (q.at || 0)) / q.dur;
            }
          } else {
            const a = getAnchor(q.an)?.getBoundingClientRect();
            if (a) {
              const t = (ih * 0.9 - a.top) / (ih * 0.42);
              const atEnd = root.getBoundingClientRect().bottom < ih + 60;
              const goal = Math.max(0, Math.min(1, atEnd ? 1 : t));
              to = u + Math.max(-dt * 3, Math.min(dt * 0.75, goal - u));
            }
          }
          if (calm) to = q.kind === 'since' && !st.respSeen ? 0 : 1;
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
      clearTimeout(tid);
    };
  }, []);

  const getPos = (e: React.PointerEvent, el: HTMLElement): Point => {
    const r = el.getBoundingClientRect();
    const k = r.width / el.offsetWidth || 1;
    return [(e.clientX - r.left) / k, (e.clientY - r.top) / k];
  };

  const onGrowDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button > 0 || (e.target as Element).closest?.('button,input,a,label')) return;
    if (e.pointerType === 'touch' && !stRef.current.touchPen) return;
    if (stRef.current.wiping != null) return;
    const el = e.currentTarget;
    const rub = tool === 'x';
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const o: DrawOp = { c: INK[tool] || '#000', w: rub ? 46 : 5.5, rub, p: [getPos(e, el)] };
    stRef.current.ops.grow.push(o);
    stRef.current.live = { o, el, sec: 'grow' };
    stRef.current.dirty.grow = true;
  };

  const onGrowMove = (e: React.PointerEvent<HTMLElement>) => {
    const l = stRef.current.live;
    if (!l) return;
    const p = getPos(e, l.el);
    const q = l.o.p[l.o.p.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 2.5) {
      l.o.p.push(p);
      stRef.current.dirty.grow = true;
    }
  };

  const onGrowUp = () => {
    const l = stRef.current.live;
    if (!l) return;
    stRef.current.live = null;
    const o = l.o;
    if (o.rub || !aChartRef.current) return;
    const xs = o.p.map((p) => p[0]);
    const ys = o.p.map((p) => p[1]);
    const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const a = aChartRef.current.getBoundingClientRect();
    const r = l.el.getBoundingClientRect();
    const k = aChartRef.current.offsetWidth / 720;
    const z = r.width / l.el.offsetWidth || 1;
    const ox = (a.left - r.left) / z;
    const oy = (a.top - r.top) / z;
    const p = o.p.map((q) => [(q[0] - ox) / k, (q[1] - oy) / k]);
    if ((b[2] - b[0]) / k > 230 && p[0][1] > -20 && b[0] - ox > -30 * k) {
      let lastPt = p[0];
      p.forEach((q) => { if (q[0] > lastPt[0]) lastPt = q; });
      const m = Math.max(3, Math.min(12, (lastPt[0] - 58) / 53.5));
      const v = Math.max(8, ((402 - lastPt[1]) / 376) * 600);
      const g = Math.round((Math.pow(v / 40, 1 / m) - 1) * 100);
      stRef.current.ops.grow = stRef.current.ops.grow.filter((q) => !q.curve);
      o.curve = true;
      if (!stRef.current.ops.grow.includes(o)) stRef.current.ops.grow.push(o);
      evalGrowth(Math.max(0, Math.min(40, g)), false, true);
    }
  };

  const scrollToSec = (key: string) => {
    secRefs.current[key]?.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' });
  };

  const handleFeedback = (idx: number, val: number) => {
    setRight((prev) => {
      const next = prev.slice();
      next[idx] = prev[idx] === val ? 0 : val;
      return next;
    });
  };

  const handlePickTool = (id: string) => {
    const same = stRef.current.touchPen && tool === id;
    stRef.current.touchPen = !same;
    setTool(id);
    setArmed(!same);
  };

  const f = DISAGREEMENTS[fight];
  const curves = CASE_LABELS.map((k) => calcCurve(k[1]));
  const activeCurve = curves[kase];
  const caseText = activeCurve.out
    ? `At this pace the money runs out in month ${activeCurve.out}.`
    : `At this pace the money lasts. The lowest point is $${Math.round(activeCurve.low)}k.`;
  const doneCount = done.filter(Boolean).length;

  return (
    <div ref={rootRef} className="graph-bg" style={{ position: 'relative', containerType: 'inline-size' }}>
      <section className="s" ref={(el) => { secRefs.current.top = el; }} style={{ padding: '44px 4.4cqw 72px' }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.top = el; }} aria-hidden="true" />
        <div className="top">
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <h1 className="h" style={{ margin: 0, fontSize: 'clamp(48px, 5.6cqw, 96px)' }}>Kettle Clinic</h1>
            <p className="m" style={{ marginTop: 10 }}>Paperwork software for small clinics. Seed stage, raising $1.5M.</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 20px', marginTop: 14, fontSize: 16 }}>
              <button
                type="button"
                className="b"
                onClick={() => {
                  try {
                    navigator.clipboard.writeText(window.location.href).then(() => setShared(1), () => setShared(2));
                  } catch {
                    setShared(2);
                  }
                }}
                style={{ minHeight: 44, padding: '0 16px', border: '1px solid #16181D', borderRadius: 4, background: '#FFFFFF', fontWeight: 600 }}
              >
                {shared === 1 ? 'Link copied' : shared === 2 ? 'Copy the link from your address bar' : 'Copy a link to this report'}
              </button>
              <span className="m">Sample report. The startup is made up.</span>
            </div>
            <div style={{ marginTop: 34, fontWeight: 600 }}>The orchestrator’s verdict</div>
            <div ref={aVerRef} role="img" aria-label="Conditional" style={{ height: 92, marginTop: 2, maxWidth: 480 }} />
            <p style={{ marginTop: 14, maxWidth: '32em' }}>
              The founder and the customers are real, and each customer makes money. But the deck overstates the market and the growth, and an investor will find both in the first meeting. Fix those two slides, then raise.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px 44px', marginTop: 'auto', paddingTop: 36 }}>
              <div><div className="n" style={{ fontSize: 40, lineHeight: 1.1 }}>62</div><div className="m" style={{ fontSize: 16 }}>Startup score, out of 100</div></div>
              <div><div className="n" style={{ fontSize: 40, lineHeight: 1.1 }}>48</div><div className="m" style={{ fontSize: 16 }}>Ready for investors, out of 100</div></div>
            </div>
          </div>

          <div
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const z = nearestAgent((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)[0];
              if (z !== mz) setMz(z);
            }}
            onPointerLeave={() => setMz(-1)}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const z = nearestAgent((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)[0];
              scrollToSec('a' + (z + 1));
            }}
            style={{ position: 'relative', height: 528, cursor: 'var(--cursor-pointer)', background: '#FFFFFF', border: '1px solid #C9CFDA', overflow: 'hidden' }}
          >
            <canvas
              ref={mapRef}
              role="img"
              aria-label="Evaluation map. Market and growth do not hold, AI and legal need proof, founder, business model and traction hold."
              style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }}
            />
            {REPORT_AGENTS.map((a, i) => (
              <div
                key={a[1]}
                style={{
                  position: 'absolute',
                  left: `${a[6]}%`,
                  top: `${a[7]}%`,
                  transform: 'translate(-50%, -50%)',
                  background: i === mz ? '#16181D' : '#FFFFFF',
                  color: i === mz ? '#FFFFFF' : '#16181D',
                  border: '1px solid #16181D',
                  padding: '6px 11px',
                  fontSize: 16,
                  fontWeight: 600,
                  lineHeight: 1.25,
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                  transition: 'background .2s, color .2s',
                }}
              >
                {a[1]} <span className="n" style={{ marginLeft: 4 }}>{a[2]}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <nav className="bar" aria-label="Agents">
        <button type="button" className="b" onClick={() => scrollToSec('top')}>
          <span style={{ width: 10, height: 10, flex: 'none', background: '#16181D' }} />
          Orchestrator
        </button>
        {REPORT_AGENTS.map((a, i) => (
          <button key={a[0]} type="button" className="b" onClick={() => scrollToSec('a' + (i + 1))}>
            <span style={{ width: 10, height: 10, flex: 'none', background: SQ[a[4]] }} />
            {a[0]}
          </button>
        ))}
      </nav>

      <main style={{ padding: '0 4.4cqw 0' }}>
        <section className="s" ref={(el) => { secRefs.current.flag = el; }} style={{ paddingTop: 72 }}>
          <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.flag = el; }} aria-hidden="true" />
          <h2 className="h" style={{ fontSize: 'clamp(34px, 3.4cqw, 58px)', marginBottom: 28 }}>Red flags, worst first</h2>
          <div className="panel" style={{ paddingTop: 6, paddingBottom: 6 }}>
            {[
              ['The market is a quarter of the size', 'Market Intelligence', '$4B market'],
              ['Growth is slower than the deck says', 'Financial Forensics', '40% a month'],
              ['Patient data has no owner', 'Risk Radar', 'No known risk'],
            ].map(([title, who, claim], i) => (
              <div key={i} className="flag" style={i === 0 ? { borderTop: 0 } : undefined}>
                <div><h3 className="n" style={{ fontSize: 25, lineHeight: 1.2 }}>{title}</h3><p className="m" style={{ fontSize: 16, marginTop: 4 }}>{who}</p></div>
                <div><span className="m" style={{ display: 'block', fontSize: 16 }}>In the deck</span><span ref={(el) => { aFRefs.current[i] = el; }} className="n" style={{ display: 'inline-block', fontSize: 34, lineHeight: 1.2 }}>{claim}</span></div>
                <div ref={(el) => { aGRefs.current[i] = el; }} style={{ height: 62 }} />
              </div>
            ))}
          </div>
        </section>

        <section style={{ paddingTop: 72 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'end', gap: '12px 32px', marginBottom: 26 }}>
            <h2 className="h" style={{ fontSize: 'clamp(34px, 3.4cqw, 58px)' }}>What all seven found</h2>
            <p className="m" style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 9 }}>
              <span style={{ width: 3, height: 20, background: '#16181D' }} />
              Typical seed-stage startup (sample figure)
            </p>
          </div>
          {REPORT_AGENTS.map((a, i) => (
            <button key={a[0]} type="button" className="b sum" onClick={() => scrollToSec('a' + (i + 1))}>
              <span className="nm" style={{ fontWeight: 600 }}>{a[0]}</span>
              <span className="find">{a[5]}</span>
              <span className="trk" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <span style={{ position: 'relative', flex: 1, height: 14, background: '#E9ECF1' }}>
                  <span style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${barsOn ? a[2] : 0}%`, background: SQ[a[4]], transition: 'width .9s cubic-bezier(.2,.8,.2,1)' }} />
                  <span style={{ position: 'absolute', left: `${a[3]}%`, top: -4, width: 3, height: 22, background: '#16181D' }} />
                </span>
                <span className="n" style={{ width: 28, fontSize: 20 }}>{a[2]}</span>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, whiteSpace: 'nowrap' }}>
                <span style={{ width: 11, height: 11, background: SQ[a[4]] }} />
                {STATUS_WORDS[a[4]]}
              </span>
            </button>
          ))}
        </section>

        <section style={{ paddingTop: 88 }}>
          <h2 className="h" style={{ fontSize: 'clamp(34px, 3.4cqw, 58px)', marginBottom: 28 }}>Where they disagreed</h2>
          <div className="panel" style={{ paddingTop: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 28px', fontSize: 17, marginBottom: 22 }}>
              {DISAGREEMENTS.map((x, i) => (
                <button
                  key={i}
                  type="button"
                  className="b"
                  onClick={() => setFight(i)}
                  aria-pressed={i === fight}
                  style={{ padding: '8px 0', borderBottom: `2px solid ${i === fight ? '#2F4BFF' : 'transparent'}`, color: i === fight ? '#16181D' : '#4C5361' }}
                >
                  {x[0]}
                </button>
              ))}
            </div>
            <div aria-live="polite" className="tri">
              <div><div style={{ fontWeight: 600 }}>{f[1]}</div><p className="h" style={{ fontSize: 25, lineHeight: 1.22, letterSpacing: '-0.02em', marginTop: 8 }}>“{f[2]}”</p></div>
              <div><div style={{ fontWeight: 600 }}>{f[3]}</div><p className="h" style={{ fontSize: 25, lineHeight: 1.22, letterSpacing: '-0.02em', marginTop: 8 }}>“{f[4]}”</p></div>
              <div style={{ background: '#E8EDFF', padding: '20px 22px' }}><div style={{ fontWeight: 600 }}>Orchestrator</div><p style={{ marginTop: 8 }}>{f[5]}</p></div>
            </div>
          </div>
        </section>

        <ReportAgents
          secRefs={secRefs}
          cvRefs={cvRefs}
          aNRefs={aNRefs}
          right={right}
          onFeedback={handleFeedback}
          kase={kase}
          onSelectKase={setKase}
          caseLabels={CASE_LABELS}
          curves={curves}
          caseText={caseText}
          risk={risk}
          onSelectRisk={setRisk}
        />

        <section
          className="s"
          ref={(el) => { secRefs.current.grow = el; }}
          onPointerDown={onGrowDown}
          onPointerMove={onGrowMove}
          onPointerUp={onGrowUp}
          onPointerCancel={onGrowUp}
          style={{ padding: '112px 0 72px', touchAction: stRef.current.touchPen && armed ? 'none' : 'auto', cursor: getMarkerCursor(tool) }}
        >
          <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.grow = el; }} aria-hidden="true" />
          <div className="grow" style={{ position: 'relative' }}>
            <div>
              <h2 style={{ margin: 0, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance' }}>
                Draw your next twelve months. We’ll check it.
              </h2>
              <div ref={aGrowRRef} style={{ aspectRatio: '520 / 250', marginTop: 28 }} />
              <div className="sr" aria-live="polite">{growSay}</div>
            </div>
            <div>
              <div ref={aChartRef} style={{ aspectRatio: '720 / 470', background: '#FFFFFF', border: '1px solid #16181D', boxSizing: 'border-box' }}>
                <svg viewBox="0 0 720 470" aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%' }}>
                  <path d="M56 24V402H706" fill="none" stroke="#16181D" strokeWidth="1.5" />
                  <path d="M56 308H706M56 214H706M56 120H706" stroke="#E3E7EE" strokeWidth="1" />
                  <text x="70" y="40" className="ct" fill="#3C424F">Monthly revenue</text>
                  <text x="56" y="434" className="ct" fill="#3C424F">Today</text>
                  <text x="706" y="434" className="ct" fill="#3C424F" textAnchor="end">Month 12</text>
                  <rect x="51" y="370" width="14" height="14" fill="#16181D" />
                </svg>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 16, color: '#4C5361', marginTop: 10, cursor: 'var(--cursor-default)' }}>
                <span style={{ whiteSpace: 'nowrap' }}>Or slide it</span>
                <input
                  type="range"
                  className="sl"
                  min={0}
                  max={25}
                  step={1}
                  value={Math.min(25, pct)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (v === pct) return;
                    stRef.current.ops.grow = stRef.current.ops.grow.filter((q) => !q.curve);
                    evalGrowth(v);
                  }}
                  aria-label="Monthly growth"
                />
                <span style={{ whiteSpace: 'nowrap', minWidth: '3em', fontVariantNumeric: 'tabular-nums', color: '#16181D' }}>{pct}%</span>
              </label>
            </div>
          </div>
          <p style={{ position: 'relative', marginTop: 28, fontSize: 16, color: '#4C5361' }}>
            Sample figures: $900k in the bank, $40k monthly revenue, $150k flat monthly costs.
          </p>
        </section>

        <section className="s" ref={(el) => { secRefs.current.fix = el; }} style={{ padding: '72px 0 96px' }}>
          <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.fix = el; }} aria-hidden="true" />
          <div className="grow">
            <div>
              <h2 style={{ margin: 0, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance' }}>
                What to fix, in order
              </h2>
              <p style={{ marginTop: 20, color: '#3C424F', maxWidth: '26em' }}>
                Tick things off as you go. When the first two are done, run it again and see what changes.
              </p>
              <p style={{ marginTop: 20 }} aria-live="polite" className="n">{doneCount ? `${doneCount} of 6 done` : ''}</p>
            </div>
            <div style={{ background: '#FFFFFF', border: '1px solid #16181D', padding: '8px clamp(18px, 2.6cqw, 36px)' }}>
              {TODOS.map(([name, who], i) => (
                <button
                  key={name}
                  type="button"
                  className="b"
                  onClick={() => {
                    const next = done.slice();
                    next[i] = !next[i];
                    stRef.current.U['fk' + i] = 0;
                    stRef.current.U['fl' + i] = 0;
                    setDone(next);
                  }}
                  aria-pressed={done[i]}
                  style={{ display: 'flex', alignItems: 'center', gap: 20, width: '100%', padding: '17px 0', borderTop: i ? '1px solid #D5DAE3' : '0' }}
                >
                  <span ref={(el) => { aBRefs.current[i] = el; }} style={{ flex: 'none', width: 26, height: 26, boxSizing: 'border-box', border: '1.5px solid #16181D' }} />
                  <span>
                    <span ref={(el) => { aTRefs.current[i] = el; }} style={{ display: 'inline-block', fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 600, fontSize: 'clamp(20px, 1.6cqw, 24px)', lineHeight: 1.25, letterSpacing: '-0.02em' }}>
                      {name}
                    </span>
                    <span style={{ display: 'block', color: '#4C5361', fontSize: 16 }}>{who}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section style={{ borderTop: '1px solid #16181D', padding: '72px 0 56px', display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: '28px 6cqw' }}>
          <div>
            <h2 style={{ margin: 0, fontFamily: "'Bricolage Grotesque', sans-serif", fontWeight: 500, fontSize: 'clamp(36px, 3.9cqw, 66px)', lineHeight: 1.03, letterSpacing: '-0.035em', textWrap: 'balance', maxWidth: '12em' }}>
              An investor will ask about all of this.
            </h2>
            <p style={{ marginTop: 18, color: '#3C424F', maxWidth: '28em' }}>
              HotSeat has read this report. Practise your answers before the meeting.
            </p>
          </div>
          <Link
            className="go"
            href="/hotseat"
            style={{ display: 'inline-flex', alignItems: 'center', minHeight: 60, padding: '0 30px', background: '#16181D', color: '#FFFFFF', fontWeight: 600, textDecoration: 'none', borderRadius: 4 }}
          >
            Practise these questions
          </Link>
        </section>
        <p className="m" style={{ paddingBottom: 40, fontSize: 16, maxWidth: '60em' }}>
          All names, figures and findings on this page are samples. A real report supports your judgment and isn’t investment advice.
        </p>
      </main>

      <MarkerTray
        visible={zone === 'grow'}
        hint="Draw a line on the chart"
        tool={tool}
        armed={armed}
        onPickTool={handlePickTool}
        onWipe={() => { stRef.current.wiping = 0; }}
      />
    </div>
  );
}
