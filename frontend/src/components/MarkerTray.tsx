'use client';

import React from 'react';
import { INK } from '@/lib/hand';

export interface MarkerTrayProps {
  visible: boolean;
  hint: string;
  tool: string;
  armed: boolean;
  onPickTool: (id: string) => void;
  onWipe: () => void;
}

const MARKER_TOOLS: [string, string][] = [
  ['k', 'Black marker'],
  ['b', 'Blue marker'],
  ['r', 'Red marker'],
  ['g', 'Green marker'],
];

export function getMarkerCursor(tool: string): string {
  const svg =
    tool === 'x'
      ? "<svg xmlns='http://www.w3.org/2000/svg' width='48' height='34'><path d='M1 1h46v16H1z' fill='%232F4BFF' stroke='%2316181D'/><path d='M1 17h46v16H1z' fill='%23C9CFDA' stroke='%2316181D'/></svg>"
      : `<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><path d='M2 2l9 4-5 5z' fill='${INK[tool].replace('#', '%23')}'/><path d='M12 5l5 5-7 7-5-5z' fill='${INK[tool].replace('#', '%23')}'/><path d='M17 10l20 20-7 7-20-20z' fill='white' stroke='%2316181D' stroke-width='1.5'/></svg>`;
  return `url("data:image/svg+xml,${svg}") ${tool === 'x' ? '24 17' : '2 2'}, crosshair`;
}

export default function MarkerTray({
  visible,
  hint,
  tool,
  armed,
  onPickTool,
  onWipe,
}: MarkerTrayProps) {
  return (
    <div style={{ position: 'sticky', bottom: 0, zIndex: 6, height: 0, pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 14, display: 'flex', justifyContent: 'center' }}>
        <div
          className="tray"
          role="toolbar"
          aria-label="Whiteboard markers"
          style={{
            opacity: visible ? 1 : 0,
            transform: `translateY(${visible ? 0 : 24}px)`,
            visibility: visible ? 'visible' : 'hidden',
            pointerEvents: 'auto',
            display: 'flex',
            alignItems: 'flex-end',
            background: '#FFFFFF',
            border: '1px solid #16181D',
            borderRadius: 4,
            padding: '0 10px',
            height: 52,
            boxShadow: '0 8px 24px rgba(22,24,29,.12)',
          }}
        >
          <span
            className="hint"
            style={{ alignSelf: 'center', fontSize: 16, color: '#3C424F', padding: '0 14px 0 6px', whiteSpace: 'nowrap' }}
          >
            {hint}
          </span>
          <div style={{ display: 'flex', alignItems: 'flex-end', height: 52, clipPath: 'inset(-40px 0 0 0)' }}>
            {MARKER_TOOLS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="b pen"
                onClick={() => onPickTool(id)}
                aria-pressed={armed && tool === id}
                aria-label={label}
                style={{ transform: `translateY(${armed && tool === id ? -14 : 14}px)` }}
              >
                <svg width="18" height="58" viewBox="0 0 18 58" aria-hidden="true">
                  <path d="M7 0h4l2 9H5z" fill={INK[id]} />
                  <path d="M3 9h12v11H3z" fill={INK[id]} />
                  <path d="M2.5 20h13v38h-13z" fill="#FFFFFF" stroke="#16181D" strokeWidth="1.5" />
                  <path d="M3 30h12v7H3z" fill={INK[id]} />
                </svg>
              </button>
            ))}
            <button
              type="button"
              className="b pen"
              onClick={() => onPickTool('x')}
              aria-pressed={armed && tool === 'x'}
              aria-label="Eraser"
              style={{ width: 68, transform: `translateY(${armed && tool === 'x' ? -12 : -4}px)` }}
            >
              <svg width="50" height="38" viewBox="0 0 50 38" aria-hidden="true">
                <path d="M1 1h48v18H1z" fill="#2F4BFF" stroke="#16181D" strokeWidth="1.5" />
                <path d="M1 19h48v18H1z" fill="#C9CFDA" stroke="#16181D" strokeWidth="1.5" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="b nav"
            onClick={onWipe}
            style={{ alignSelf: 'center', fontSize: 16, fontWeight: 600, padding: '8px 6px 8px 12px', whiteSpace: 'nowrap' }}
          >
            Wipe
          </button>
        </div>
      </div>
    </div>
  );
}
