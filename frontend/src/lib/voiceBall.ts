// The HotSeat voice: a ball drawn only with UnderLay's grid squares, in six moods. Ported from the design.
import { sizeCanvas } from './draw';

export type Mood = 'ai' | 'you' | 'think' | 'hot' | 'good' | 'mute';

/** Ten colours per mood. Each patch of the ball picks one and keeps it. */
const PALETTE: Record<Mood, string[]> = {
  ai: ['#16181D', '#16181D', '#16181D', '#16181D', '#16181D', '#16181D', '#2F4BFF', '#22B573', '#FF6A3D', '#FFC03D'],
  you: ['#2F4BFF', '#2F4BFF', '#2F4BFF', '#2F4BFF', '#2F4BFF', '#2F4BFF', '#8C9CFF', '#8C9CFF', '#16181D', '#2F4BFF'],
  think: ['#16181D', '#16181D', '#16181D', '#3C424F', '#16181D', '#16181D', '#16181D', '#2F4BFF', '#16181D', '#16181D'],
  hot: ['#FF6A3D', '#FF6A3D', '#FF6A3D', '#DB3F1D', '#DB3F1D', '#FFC03D', '#FFC03D', '#16181D', '#16181D', '#FF6A3D'],
  good: ['#22B573', '#22B573', '#22B573', '#22B573', '#138A52', '#138A52', '#16181D', '#16181D', '#FFC03D', '#22B573'],
  mute: ['#A4ABB8', '#A4ABB8', '#A4ABB8', '#C3C9D4', '#C3C9D4', '#A4ABB8', '#A4ABB8', '#A4ABB8', '#C3C9D4', '#A4ABB8'],
};

const REST_SIZE: Record<Mood, number> = { ai: 0.8, you: 0.76, think: 0.66, hot: 0.8, good: 0.8, mute: 0.72 };
/** Patches across half the ball. */
const PATCHES = 10;
const TAU = Math.PI * 2;

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  colour: string;
}

const noise = (a: number, b: number, c: number): number => {
  const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return x - Math.floor(x);
};

function blob(g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, alpha: number) {
  g.save();
  g.translate(x, y);
  g.scale(1, ry / rx);
  const fill = g.createRadialGradient(0, 0, 0, 0, 0, rx);
  fill.addColorStop(0, `rgba(22,24,29,${alpha})`);
  fill.addColorStop(0.45, `rgba(22,24,29,${alpha * 0.55})`);
  fill.addColorStop(1, 'rgba(22,24,29,0)');
  g.fillStyle = fill;
  g.fillRect(-rx, -rx, rx * 2, rx * 2);
  g.restore();
}

export class VoiceBall {
  private time = 0;
  private turn = 0;
  private level = 0;
  private size = 0.8;
  /** How far the colours have changed from the previous mood to this one. */
  private mix = 1;
  private mood: Mood = 'ai';
  private previous: Mood = 'ai';
  private sparks: Spark[] = [];

  /** `level` is how loud the voice is, 0 to 1. `calm` keeps the ball still for people who ask for less motion. */
  draw(el: HTMLCanvasElement, dt: number, mood: Mood, level: number, calm: boolean) {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (!w || !h) return;
    const g = sizeCanvas(el, w, h);
    const k = Math.min(w, h) / 560;
    const cell = Math.max(6, Math.round(11 * k));
    const thinking = mood === 'think';
    const muted = mood === 'mute';

    if (mood !== this.mood) {
      this.previous = this.mood;
      this.mood = mood;
      this.mix = 0;
    }
    this.mix = calm ? 1 : Math.min(1, this.mix + dt / 0.55);
    this.level += (level - this.level) * Math.min(1, dt * (level > this.level ? 20 : 8));
    this.size += (REST_SIZE[mood] - this.size) * Math.min(1, dt * 6);
    if (!calm) {
      this.time += dt;
      this.turn += dt * (thinking ? 1.9 : 0.35 + this.level * 0.9);
    }

    const t = this.time;
    const lv = this.level;
    const R = 160 * k * (this.size + lv * 0.68 + (calm ? 0 : Math.sin(t * 1.7) * 0.018));
    const cx = w / 2;
    const cy = h / 2 - 22 * k;
    const soft = muted ? 0.45 : 1;

    // The shadow gets wider and darker as the ball swells towards the floor.
    const near = Math.min(1, R / (236 * k));
    const floor = cy + 256 * k;
    blob(g, cx + R * 0.1, floor, R * 1.08, R * 0.17, (0.16 + 0.2 * near) * soft);
    blob(g, cx + R * 0.06, floor, R * 0.6, R * 0.075, (0.12 + 0.26 * near * near) * soft);

    const body = g.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    body.addColorStop(0, 'rgba(22,24,29,0)');
    body.addColorStop(0.7, `rgba(22,24,29,${0.1 * soft})`);
    body.addColorStop(1, `rgba(22,24,29,${0.24 * soft})`);
    g.fillStyle = body;
    g.beginPath();
    g.arc(cx, cy, R * 0.95, 0, TAU);
    g.fill();

    this.drawSquares(g, cx, cy, R, cell, soft);
    this.drawSparks(g, cx, cy, R, cell, k, dt, calm);
  }

  private drawSquares(g: CanvasRenderingContext2D, cx: number, cy: number, R: number, cell: number, soft: number) {
    const t = this.time;
    const wobble = 0.012 + this.level * 0.06;
    const ca = Math.cos(this.turn);
    const sa = Math.sin(this.turn);
    const from = PALETTE[this.previous];
    const to = PALETTE[this.mood];
    const muted = this.mood === 'mute';
    const n = Math.ceil((R * 1.35) / cell);

    for (let j = -n; j <= n; j++) {
      for (let i = -n; i <= n; i++) {
        const x = i * cell;
        const y = j * cell;
        const a = Math.atan2(y, x);
        const wave = Math.sin(a * 3 + t * 2.3) + 0.9 * Math.sin(a * 6 - t * 3.7 + 1) + 0.8 * Math.sin(a * 11 + t * 5.1);
        const edge = R * (1 + (wobble * wave) / 1.6);
        const q = Math.hypot(x, y) / edge;
        if (q > 1) continue;

        // This square's point on the sphere, then the same point turned and tilted.
        const nx = x / edge;
        const ny = y / edge;
        const nz = Math.sqrt(1 - q * q);
        const px = nx * ca - nz * sa;
        const pz = nx * sa + nz * ca;
        const u = Math.floor(px * PATCHES);
        const py = ny * 0.95 + pz * 0.3;
        const v = Math.floor(py * PATCHES);
        const z = Math.floor((pz * 0.95 - ny * 0.3) * PATCHES);
        const light = Math.max(0, nx * -0.45 + ny * -0.55 + nz * 0.7);

        let s = 0.3 + 0.62 * Math.pow(nz, 0.55) * (0.62 + 0.38 * light) + 0.06 * light;
        if (this.mood === 'think') s *= Math.sin(Math.atan2(pz, px) * 2 + py * 4 + t * 2) > 0 ? 1 : 0.34;
        if (muted) s *= 0.6;
        const f = Math.max(1.5, Math.min(cell - 1, s * cell));
        const square = (fill: string) => {
          g.fillStyle = fill;
          g.fillRect(cx + x - f / 2, cy + y - f / 2, f, f);
        };

        g.globalAlpha = muted ? 0.9 : 1;
        square((noise(z, u, v) < this.mix ? to : from)[Math.floor(noise(u, v, z) * 10)]);
        const shade = Math.max(0, 0.62 - light) * 0.72 * soft;
        if (shade > 0.02) square(`rgba(16,18,26,${shade.toFixed(3)})`);
        const shine = Math.pow(Math.max(0, nx * -0.42 + ny * -0.5 + nz * 0.757), 14) * 0.5 * soft;
        if (shine > 0.02) square(`rgba(255,255,255,${shine.toFixed(3)})`);
      }
    }
    g.globalAlpha = 1;
  }

  /** Loud moments throw squares off the edge. When an answer doesn't hold up, they rise like heat. */
  private drawSparks(g: CanvasRenderingContext2D, cx: number, cy: number, R: number, cell: number, k: number, dt: number, calm: boolean) {
    const hot = this.mood === 'hot';
    if (!calm && (this.level > 0.5 || hot) && this.sparks.length < 70 && Math.random() < dt * (hot ? 46 : 26)) {
      const a = hot ? -Math.PI / 2 + (Math.random() - 0.5) * 2.3 : Math.random() * TAU;
      const v = (hot ? 50 : 70) * k * (0.6 + Math.random());
      this.sparks.push({
        x: Math.cos(a) * R,
        y: Math.sin(a) * R,
        vx: hot ? (Math.random() - 0.5) * 24 * k : Math.cos(a) * v,
        vy: hot ? -v : Math.sin(a) * v,
        life: 1,
        colour: PALETTE[this.mood][Math.floor(Math.random() * 7)],
      });
    }
    this.sparks = this.sparks.filter((p) => {
      p.life -= dt * 1.15;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.life <= 0) return false;
      const f = Math.max(2, cell * 0.85 * p.life);
      g.fillStyle = p.colour;
      g.fillRect(cx + Math.round(p.x / cell) * cell - f / 2, cy + Math.round(p.y / cell) * cell - f / 2, f, f);
      return true;
    });
  }
}
