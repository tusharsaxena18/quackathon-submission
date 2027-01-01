'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { T, L, clipPoly, sizeCanvas, still } from '@/lib/draw';

export default function NotFound() {
  const [open, setOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const frRef = useRef<HTMLButtonElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const flRef = useRef<SVGPolygonElement>(null);
  const shRef = useRef<SVGPolygonElement>(null);
  const gaRef = useRef<SVGLinearGradientElement>(null);
  const gbRef = useRef<SVGLinearGradientElement>(null);
  const penRef = useRef<HTMLDivElement>(null);
  const nibRef = useRef<SVGPathElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);

  const stRef = useRef({
    t: 0,
    v: 0,
    to: 0,
    open: false,
    key: '',
    down: null as [number, number, number] | null,
    moved: false,
    drag: false,
    skip: false,
    u: 0,
    dKey: '',
    clock: 0,
    hi: false,
    nm: '',
  });

  const lift = (on: boolean) => {
    stRef.current.open = on;
    stRef.current.to = on ? 1 : 0;
    setOpen(on);
  };

  useEffect(() => {
    let dead = false;
    let raf = 0;
    let last = performance.now();
    let tid = 0;

    const loop = (now: number) => {
      if (dead) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const p = stRef.current;
      p.clock += dt;

      if (!p.hi && p.clock > 1.2) {
        p.hi = true;
        if (!p.open) {
          p.to = 0.3;
          tid = window.setTimeout(() => {
            if (!dead && !p.open) p.to = 0;
          }, 1000);
        }
      }

      const box = boxRef.current;
      const fr = frRef.current;
      const fl = flRef.current;
      const sh = shRef.current;
      const ga = gaRef.current;
      const gb = gbRef.current;

      if (box && fr && fl && sh && ga && gb) {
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
        if (key !== p.key) {
          p.key = key;
          const t = Math.max(0, Math.min(1.04, p.t));
          const e = Math.min(1, t * 1.25);
          const a = (Math.PI / 4) * (1 + e * e * (3 - 2 * e));
          const n: [number, number] = [Math.cos(a), Math.sin(a)];
          const c = n[0] * w + n[1] * h - 54;
          const d = c + (h * 0.13 - c) * t;
          const f = (q: [number, number]) => n[0] * q[0] + n[1] * q[1] - d;
          const R: [number, number][] = [[0, 0], [w, 0], [w, h], [0, h]];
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
            l.map((q) => q[0].toFixed(1) + (u || '') + (u ? ' ' : ',') + q[1].toFixed(1) + (u || '')).join(u ? ',' : ' ');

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
        }
      }

      let tip: [number, number, string, string] | null = null;
      const cv = cvRef.current;
      if (cv && p.t > 0.6) {
        const w = cv.offsetWidth;
        const h = cv.offsetHeight;
        const was = p.u;
        if (w) {
          if (p.u < 1) p.u = still() ? 1 : Math.min(1, p.u + dt / 1.4);
          const dKey = `${w}|${h}|${p.u}`;
          if (dKey !== p.dKey) {
            p.dKey = dKey;
            const S = T('we looked. twice.', w * 0.5, h * 0.34, 52, 'b', { a: 'c', max: w * 0.8 }).concat(
              L([w * 0.24, h * 0.38, w * 0.5, h * 0.365, w * 0.76, h * 0.375], 'b', 4.5)
            );
            const total = S.reduce((n, s) => n + s.len, 0);
            const g = sizeCanvas(cv, w, h);
            let left = total * p.u;
            let lastPt: [[number, number], string] | null = null;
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
              lastPt = [q, s.c];
            }
            if (lastPt && p.u < 1 && p.u > was && rootRef.current) {
              const r = cv.getBoundingClientRect();
              const b = rootRef.current.getBoundingClientRect();
              const y = r.width / w || 1;
              tip = [(r.left - b.left) / y + lastPt[0][0], (r.top - b.top) / y + lastPt[0][1], lastPt[1], 'Orchestrator'];
            }
          }
        }
      }

      const pen = penRef.current;
      if (pen) {
        if (tip) {
          pen.style.transform = `translate(${tip[0].toFixed(1)}px,${tip[1].toFixed(1)}px)`;
          if (p.nm !== tip[3] && nameRef.current) {
            p.nm = tip[3];
            nameRef.current.textContent = tip[3];
          }
          nibRef.current?.setAttribute('fill', tip[2]);
        }
        const o = tip ? '1' : '0';
        if (pen.style.opacity !== o) pen.style.opacity = o;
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

  const Y = open ? [44, 76, 75, 55] : [-60, -40, -45, -50];
  const R = open ? [78, 9, -12, 31] : [0, 0, 0, 0];

  return (
    <div
      ref={rootRef}
      className="graph-bg"
      style={{
        position: 'relative',
        minHeight: '100vh',
        containerType: 'inline-size',
        overflow: 'hidden',
      }}
    >
      <section style={{ padding: '56px 4.4cqw 120px' }}>
        <div className="jobs">
          <div>
            <h1
              style={{
                fontFamily: "'Bricolage Grotesque', sans-serif",
                fontWeight: 500,
                fontSize: 'clamp(46px, 6.2cqw, 104px)',
                lineHeight: 0.98,
                letterSpacing: '-0.045em',
                textWrap: 'balance',
              }}
            >
              Nothing under here.
            </h1>
            <p style={{ marginTop: 26, maxWidth: '26em', fontSize: 21, color: '#3C424F' }}>
              This page doesn’t exist, or it moved. You can check for yourself.
            </p>
            <Link
              className="go"
              href="/"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 60,
                marginTop: 34,
                padding: '0 30px',
                background: '#16181D',
                color: '#FFFFFF',
                fontWeight: 600,
                textDecoration: 'none',
                borderRadius: 4,
              }}
            >
              Back to the start
            </Link>
          </div>

          <div
            className="peel"
            ref={boxRef}
            onClick={() => {
              if (!stRef.current.skip) lift(!stRef.current.open);
            }}
            onPointerDown={(e) => {
              if (e.button > 0) return;
              const p = stRef.current;
              p.down = [e.clientX, e.clientY, p.t];
              p.moved = false;
              if (e.pointerType !== 'touch') {
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }
            }}
            onPointerMove={(e) => {
              const p = stRef.current;
              if (!p.down || !boxRef.current) return;
              const r = boxRef.current.getBoundingClientRect();
              const dx = p.down[0] - e.clientX;
              const dy = p.down[1] - e.clientY;
              if (!p.moved && Math.hypot(dx, dy) < 6) return;
              if (e.pointerType === 'touch') return;
              p.moved = true;
              p.drag = true;
              p.t = Math.max(0, Math.min(1, p.down[2] + (dy + dx * 0.55) / (r.height * 1.15)));
            }}
            onPointerUp={() => {
              const p = stRef.current;
              if (!p.down) return;
              p.down = null;
              if (p.drag) {
                p.drag = false;
                p.v = 0;
                lift(p.t > 0.38);
                p.skip = true;
                setTimeout(() => {
                  p.skip = false;
                }, 60);
              }
            }}
            onPointerCancel={() => {
              const p = stRef.current;
              p.down = null;
              p.drag = false;
            }}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'touch' && !stRef.current.open) stRef.current.to = 0.2;
            }}
            onPointerLeave={() => {
              if (!stRef.current.open) stRef.current.to = 0;
            }}
            style={{ width: '100%', height: 'clamp(360px, 34cqw, 500px)' }}
          >
            <div aria-hidden="true" style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: '#E8EDFF' }}>
              <canvas className="cv" ref={cvRef} />
              {[
                { left: '30%', w: '15%', h: '52%', bg: '#16181D' },
                { left: '20%', w: '15%', h: '20%', bg: '#2F4BFF' },
                { left: '62%', w: '15%', h: '20%', bg: '#FF6A3D' },
                { left: '46%', w: '15%', h: '20%', bg: '#22B573' },
              ].map((bl, i) => (
                <span
                  key={i}
                  className="bl"
                  style={{
                    left: bl.left,
                    top: `${Y[i]}%`,
                    width: bl.w,
                    height: bl.h,
                    transform: `rotate(${R[i]}deg)`,
                    background: bl.bg,
                    transitionDelay: `${i * 0.07}s`,
                  }}
                />
              ))}
            </div>
            <button type="button" className="b front" ref={frRef} aria-expanded={open} aria-label="Lift the sheet">
              <span
                className="v"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  textAlign: 'center',
                  fontSize: 'clamp(120px, 16cqw, 240px)',
                  letterSpacing: '-0.06em',
                }}
              >
                404
              </span>
            </button>
            <svg
              aria-hidden="true"
              style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}
            >
              <defs>
                <linearGradient ref={gaRef} id="ga-lost" gradientUnits="userSpaceOnUse">
                  <stop offset="0" stopColor="#AEB6C6" />
                  <stop offset=".22" stopColor="#FFFFFF" />
                  <stop offset="1" stopColor="#E6EAF2" />
                </linearGradient>
                <linearGradient ref={gbRef} id="gb-lost" gradientUnits="userSpaceOnUse">
                  <stop offset="0" stopColor="#16181D" stopOpacity=".3" />
                  <stop offset="1" stopColor="#16181D" stopOpacity="0" />
                </linearGradient>
              </defs>
              <polygon ref={shRef} fill="url(#gb-lost)" />
              <polygon ref={flRef} fill="url(#ga-lost)" stroke="#16181D" strokeWidth="1" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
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
    </div>
  );
}
