import { HAND, INK } from './hand';

export type Point = [number, number];

export interface Stroke {
  p: Point[];
  cum: number[];
  len: number;
  c: string;
  w: number;
  who?: string;
}

export interface TextOpts {
  max?: number;
  a?: 'l' | 'c' | 'r';
  w?: number;
  who?: string;
}

export function still(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function rnd(n: number): number {
  const x = Math.sin(n * 91.7 + 13.3) * 43758.5453;
  return x - Math.floor(x);
}

export function hash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

export function ease(u: number): number {
  u = Math.max(0, Math.min(1, u));
  return u * u * (3 - 2 * u);
}

export function smooth(p: Point[]): Point[] {
  for (let it = 0; it < 2; it++) {
    const q: Point[] = [p[0]];
    for (let i = 1; i < p.length - 1; i++) {
      const a = p[i - 1];
      const b = p[i];
      const c = p[i + 1];
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const vx = c[0] - b[0];
      const vy = c[1] - b[1];
      const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
      if (cos < 0.35) {
        q.push(b);
      } else {
        q.push([b[0] - ux * 0.25, b[1] - uy * 0.25], [b[0] + vx * 0.25, b[1] + vy * 0.25]);
      }
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

export function st(p: Point[], c: string, w: number, who?: string): Stroke {
  const pts = p.length > 2 ? smooth(p) : p;
  let len = 0;
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cum.push(len);
  }
  return { p: pts, cum, len: Math.max(len, 3), c: INK[c] || c, w, who };
}

export function wide(t: string, s: number): number {
  let x = 0;
  for (const ch of t) {
    x += ((HAND[ch] || HAND[' '])[0] as number);
  }
  return (x * s) / 100;
}

export function T(t: string, x: number, y: number, s: number, c: string, o?: TextOpts): Stroke[] {
  const opts = o || {};
  const w = wide(t, s);
  if (opts.max && w > opts.max) s *= opts.max / w;
  const W = wide(t, s);
  if (opts.a === 'c') x -= W / 2;
  if (opts.a === 'r') x -= W;
  const out: Stroke[] = [];
  let i = 0;
  for (const ch of t) {
    const g = HAND[ch] || HAND[' '];
    const dy = (rnd(i + s) - 0.5) * s * 0.05;
    const ro = (rnd(i * 3 + s) - 0.5) * 0.05;
    for (let k = 1; k < g.length; k++) {
      const f = g[k] as number[];
      const p: Point[] = [];
      for (let j = 0; j < f.length; j += 2) {
        p.push([
          x + ((f[j] - f[j + 1] * ro) * s) / 100,
          y + dy + ((f[j + 1] + f[j] * ro) * s) / 100,
        ]);
      }
      out.push(st(p, c, opts.w || Math.max(2.4, s * 0.072), opts.who));
    }
    x += ((g[0] as number) * s) / 100;
    i++;
  }
  return out;
}

export function L(a: number[], c: string, w: number, who?: string): Stroke[] {
  const p: Point[] = [];
  for (let i = 0; i < a.length; i += 2) p.push([a[i], a[i + 1]]);
  if (p.length === 2) {
    const m: Point = [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
    const d = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
    const b = (rnd(a[0] + a[3]) - 0.5) * Math.min(7, d * 0.03);
    p.splice(1, 0, [m[0] + b, m[1] + b]);
  }
  return [st(p, c, w, who)];
}

export function O(x: number, y: number, rx: number, ry: number, c: string, w: number, who?: string): Stroke[] {
  const p: Point[] = [];
  for (let i = 0; i <= 30; i++) {
    const t = -2.2 + (i / 30) * 6.75;
    const k = 1 + (i / 30 - 0.5) * 0.09;
    p.push([x + Math.cos(t) * rx * k, y + Math.sin(t) * ry * k]);
  }
  return [st(p, c, w, who)];
}

export function tick(x: number, y: number, s: number, c: string, who?: string): Stroke[] {
  return L([x, y, x + s * 0.32, y + s * 0.38, x + s, y - s * 0.62], c, s * 0.13, who);
}

export function arrow(a: number[], c: string, w: number, who?: string): Stroke[] {
  const n = a.length;
  const x = a[n - 2];
  const y = a[n - 1];
  const an = Math.atan2(y - a[n - 3], x - a[n - 4]);
  const h = 20;
  return L(a, c, w, who).concat(
    L(
      [
        x - Math.cos(an - 0.5) * h,
        y - Math.sin(an - 0.5) * h,
        x,
        y,
        x - Math.cos(an + 0.5) * h,
        y - Math.sin(an + 0.5) * h,
      ],
      c,
      w,
      who
    )
  );
}

export function dash(a: number[], c: string, w: number): Stroke[] {
  const o: Stroke[] = [];
  for (let i = 0; i + 3 < a.length; i += 2) {
    const dx = a[i + 2] - a[i];
    const dy = a[i + 3] - a[i + 1];
    const d = Math.hypot(dx, dy);
    const n = Math.max(1, Math.round(d / 22));
    for (let j = 0; j < n; j++) {
      const s = j / n;
      const e = (j + 0.58) / n;
      o.push(st([[a[i] + dx * s, a[i + 1] + dy * s], [a[i] + dx * e, a[i + 1] + dy * e]], c, w));
    }
  }
  return o;
}

export function sumStrokes(s: Stroke[]): number {
  return s.reduce((n, q) => n + q.len, 0);
}

export function spanRanges(list: Stroke[][], a: number, b: number): [number, number][] {
  const w = list.map((s) => Math.pow(sumStrokes(s), 0.6));
  const t = w.reduce((x, y) => x + y, 0);
  let p = a;
  return w.map((v) => {
    const r: [number, number] = [p, p + (v / t) * (b - a)];
    p = r[1];
    return r;
  });
}

export function sizeCanvas(el: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const d = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  if (el.width !== Math.round(w * d) || el.height !== Math.round(h * d)) {
    el.width = Math.round(w * d);
    el.height = Math.round(h * d);
  }
  const g = el.getContext('2d')!;
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

export function clipPoly(p: Point[], f: (q: Point) => number): Point[] {
  const o: Point[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const x = f(a);
    const y = f(b);
    if (x <= 0) o.push(a);
    if ((x < 0 && y > 0) || (x > 0 && y < 0)) {
      const k = x / (x - y);
      o.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);
    }
  }
  return o;
}

export function traceLine(
  g: CanvasRenderingContext2D,
  p: Point[],
  n: number,
  fx?: number,
  fy?: number
) {
  g.beginPath();
  g.moveTo(p[0][0], p[0][1]);
  if (n < 1 && fx == null) {
    g.lineTo(p[0][0] + 0.1, p[0][1]);
  }
  for (let i = 1; i <= n; i++) g.lineTo(p[i][0], p[i][1]);
  if (fx != null && fy != null) g.lineTo(fx, fy);
  g.stroke();
}

export function drawMarker(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  c: string,
  who: string | undefined,
  W: number
) {
  const len = who ? 188 : 150;
  g.save();
  g.translate(x, y);
  const flip = x > W - 190;
  g.rotate(flip ? Math.PI * 0.72 : Math.PI * 0.26);
  g.shadowColor = 'rgba(22,24,29,.22)';
  g.shadowBlur = 14;
  g.shadowOffsetY = 10;
  g.fillStyle = c;
  g.beginPath();
  g.moveTo(0, -2.5);
  g.lineTo(14, -7);
  g.lineTo(14, 7);
  g.lineTo(0, 2.5);
  g.closePath();
  g.fill();
  g.fillRect(14, -11, 20, 22);
  g.fillStyle = '#FFFFFF';
  g.fillRect(34, -14, len, 28);
  g.shadowColor = 'transparent';
  g.strokeStyle = '#16181D';
  g.lineWidth = 1.5;
  g.strokeRect(34, -14, len, 28);
  g.fillStyle = c;
  g.fillRect(34 + len - 14, -14, 14, 28);
  g.strokeRect(34 + len - 14, -14, 14, 28);
  if (who) {
    g.fillStyle = '#16181D';
    g.font = "600 15px 'Plus Jakarta Sans', sans-serif";
    g.textBaseline = 'middle';
    g.translate(34 + (len - 14) / 2, 0);
    if (flip) g.rotate(Math.PI);
    g.textAlign = 'center';
    g.fillText(who, 0, 1);
  }
  g.restore();
}

export class PixelFire {
  w: number;
  h: number;
  source: (x: number, y: number) => number;
  solid: (x: number, y: number) => boolean;
  heat: Uint8Array;
  seed: number;

  constructor(
    w: number,
    h: number,
    source: (x: number, y: number) => number,
    solid: (x: number, y: number) => boolean
  ) {
    this.w = w;
    this.h = h;
    this.source = source;
    this.solid = solid;
    this.heat = new Uint8Array(w * h);
    this.seed = 7;
    for (let i = 0; i < 70; i++) this.step();
  }

  rand(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  step() {
    const { w, h, heat } = this;
    for (let y = 1; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = heat[y * w + x];
        const r = Math.floor(this.rand() * 3);
        const to = Math.min(w - 1, Math.max(0, x + 1 - r));
        const at = (y - 1) * w + (v ? to : x);
        heat[at] = v ? Math.max(0, v - (r === 1 ? 1 : 0)) : 0;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = this.source(x, y);
        if (s) {
          heat[y * w + x] = Math.max(1, s - (this.rand() < 0.35 ? 1 : 0));
        } else if (this.solid(x, y)) {
          heat[y * w + x] = 0;
        }
      }
    }
  }
}

export function chairBlock(x: number, y: number): string | null {
  if (x < 11 || x > 58 || y < 24 || y > 71) return null;
  if (x < 27) return '#16181D';
  if (y > 55) return x < 43 ? '#2F4BFF' : '#FF6A3D';
  return x > 42 && y > 39 ? '#22B573' : null;
}

export function firePeak(x: number, from: number, to: number, low: number, high: number): number {
  if (x < from || x > to) return 0;
  return Math.round(low + (high - low) * Math.sin((Math.PI * (x - from + 0.5)) / (to - from + 1)));
}

export function chairHeat(x: number, y: number): number {
  return y === 56 ? firePeak(x, 27, 42, 1, 6) : 0;
}
