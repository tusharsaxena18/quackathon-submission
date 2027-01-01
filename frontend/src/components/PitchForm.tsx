'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { deckProblem, lastRun, remember, uploadDeck, type LastRun } from '@/lib/evaluationApi';

export interface PitchFormProps {
  typed: string;
  deck: File | null;
  onType: (val: string) => void;
  onPickFile: (file: File) => void;
  glow?: boolean;
  center?: boolean;
  margin?: string;
}

export default function PitchForm({
  typed,
  deck,
  onType,
  onPickFile,
  glow = false,
  center = false,
  margin,
}: PitchFormProps) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [asked, setAsked] = useState(false);
  const [failure, setFailure] = useState('');
  const [last, setLast] = useState<LastRun | null>(null);

  useEffect(() => setLast(lastRun()), []);
  useEffect(() => setFailure(''), [deck]);

  const problem = (deck && deckProblem(deck)) || failure;

  const evaluate = async () => {
    if (sending) return;
    setAsked(true);
    if (!deck || deckProblem(deck)) return;
    setSending(true);
    setFailure('');
    try {
      const uploadId = await uploadDeck(deck);
      remember(`underlay-name-${uploadId}`, typed.trim(), 'session');
      router.push(`/check?upload=${uploadId}`);
    } catch (err) {
      setFailure((err as Error).message);
      setSending(false);
    }
  };

  return (
    <>
      <div
        className="cmp f"
        style={{
          boxShadow: glow ? '0 0 0 6px rgba(47,75,255,.35)' : 'none',
          margin: margin ?? (center ? '40px auto 0' : undefined),
        }}
      >
        <input
          className="in"
          type="text"
          maxLength={18}
          aria-label="Your startup’s name"
          placeholder="Your startup’s name"
          value={typed}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void evaluate();
          }}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 56,
            font: 'inherit',
            color: 'inherit',
            border: 0,
            background: 'none',
            padding: '0 20px',
          }}
        />
        <label
          className="up"
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            minHeight: 56,
            padding: '0 20px',
            fontWeight: 600,
            whiteSpace: 'nowrap',
          }}
        >
          <svg width="15" height="18" viewBox="0 0 15 18" fill="none" stroke="#16181D" strokeWidth="1.8" aria-hidden="true">
            <path d="M7.5 13V2M3 6.5L7.5 2L12 6.5M1 17H14" />
          </svg>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '11em' }}>
            {deck?.name ?? 'Upload deck (PDF)'}
          </span>
          <input
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onPickFile(file);
              e.target.value = '';
            }}
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
          />
        </label>
        <button
          type="button"
          className="b go"
          onClick={evaluate}
          disabled={sending}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '0 2px 2px 0',
            minHeight: 56,
            background: '#16181D',
            color: '#FFFFFF',
            fontWeight: 600,
            padding: '0 26px',
            textAlign: 'center',
          }}
        >
          {sending ? 'Uploading…' : 'Evaluate'}
        </button>
      </div>
      <div className="pf-note" style={{ textAlign: center ? 'center' : undefined }} aria-live="polite">
        {problem ? <p className="pf-problem">{problem}</p>
          : asked && !deck ? <p>Add your pitch deck first, or <Link href="/running">watch a sample run</Link>.</p>
          : last ? <p><Link href={`/evaluation?run=${encodeURIComponent(last.id)}`}>Back to your evaluation of {last.name}</Link></p>
          : null}
      </div>
    </>
  );
}
