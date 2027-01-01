'use client';

import React from 'react';
import { SQ } from '@/lib/hand';
import { CODE_WEEKS, RISKS } from '@/data/kettleClinic';

function FeedbackGroup({
  idx,
  value,
  onFeedback,
}: {
  idx: number;
  value: number;
  onFeedback: (idx: number, val: number) => void;
}) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 10px', marginTop: 22, fontSize: 16 }} role="group" aria-label="Was this right?">
      <span style={{ marginRight: 6 }}>
        {value === 1 ? 'Thanks. Marked as right.' : value === 2 ? 'Thanks. Marked as wrong.' : 'Was this right?'}
      </span>
      <button
        type="button"
        className="b yn"
        onClick={() => onFeedback(idx, 1)}
        aria-pressed={value === 1}
        style={{ background: value === 1 ? '#22B573' : '#FFFFFF' }}
      >
        Yes
      </button>
      <button
        type="button"
        className="b yn"
        onClick={() => onFeedback(idx, 2)}
        aria-pressed={value === 2}
        style={{ background: value === 2 ? '#FF6A3D' : '#FFFFFF' }}
      >
        No
      </button>
    </div>
  );
}

interface ReportAgentsProps {
  secRefs: React.MutableRefObject<Record<string, HTMLElement | null>>;
  cvRefs: React.MutableRefObject<Record<string, HTMLCanvasElement | null>>;
  aNRefs: React.MutableRefObject<(HTMLDivElement | null)[]>;
  right: number[];
  onFeedback: (idx: number, val: number) => void;
  kase: number;
  onSelectKase: (i: number) => void;
  caseLabels: [string, number][];
  curves: { d: string; out: number; low: number }[];
  caseText: string;
  risk: number;
  onSelectRisk: (i: number) => void;
}

export default function ReportAgents({
  secRefs,
  cvRefs,
  aNRefs,
  right,
  onFeedback,
  kase,
  onSelectKase,
  caseLabels,
  curves,
  caseText,
  risk,
  onSelectRisk,
}: ReportAgentsProps) {
  const activeRisk = RISKS[risk];
  const riskGrid = [];
  for (let y = 3; y >= 0; y--) {
    for (let x = 0; x < 4; x++) {
      const idx = RISKS.findIndex((q) => q[1] === y && q[2] === x);
      const val = x + y;
      riskGrid.push({
        bg: val > 4 ? '#FFC9B7' : val > 2 ? '#FFEFC9' : '#E4F6EC',
        idx,
      });
    }
  }

  return (
    <>
      {/* Agent 1: Market Intelligence */}
      <section className="sec s" ref={(el) => { secRefs.current.a1 = el; }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.a1 = el; }} aria-hidden="true" />
        <div>
          <h2 className="h" style={{ fontSize: 38 }}>Market Intelligence</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontWeight: 600 }}>
            <span style={{ width: 13, height: 13, background: '#FF6A3D' }} />
            Doesn’t hold
          </p>
          <p style={{ marginTop: 16 }}>The market is about a quarter of what the deck claims. The $4B figure counts hospitals, which Kettle Clinic doesn’t sell to.</p>
          <p className="m" style={{ marginTop: 16, fontSize: 16 }}>High confidence. Outside data, plus our estimate of clinic size.</p>
          <div ref={(el) => { aNRefs.current[1] = el; }} style={{ height: 64, marginTop: 10 }} />
          <p style={{ marginTop: 10 }}><strong style={{ fontWeight: 600 }}>An investor will ask:</strong> who exactly is counted as a buyer?</p>
          <FeedbackGroup idx={1} value={right[1]} onFeedback={onFeedback} />
        </div>
        <div className="panel duo">
          <div>
            <svg viewBox="0 0 400 400" role="img" aria-label="Claimed market of 4 billion dollars drawn against 1.1 billion found, 318 million reachable and 14 million in three years" style={{ display: 'block', width: '100%' }}>
              <rect x="1" y="1" width="398" height="398" fill="#FFF1EC" stroke="#FF6A3D" strokeWidth="2" strokeDasharray="7 6" />
              <text x="16" y="32" fontSize="19" fontWeight="600" fill="#16181D">$4B claimed</text>
              <rect x="0" y="190" width="210" height="210" fill="#C9D1FF" />
              <text x="14" y="219" fontSize="19" fontWeight="600" fill="#16181D">$1.1B found</text>
              <rect x="0" y="287" width="113" height="113" fill="#2F4BFF" />
              <text x="12" y="314" fontSize="18" fontWeight="600" fill="#FFFFFF">$318M</text>
              <rect x="0" y="376" width="24" height="24" fill="#16181D" />
              <path d="M24 388H232" stroke="#16181D" strokeWidth="1.5" />
              <text x="238" y="394" fontSize="17" fill="#16181D">$14M in three years</text>
              <path d="M113 330H232" stroke="#16181D" strokeWidth="1.5" />
              <text x="238" y="336" fontSize="17" fill="#16181D">Reachable</text>
            </svg>
            <p className="m" style={{ fontSize: 16, marginTop: 12 }}>230,000 small clinics × $4,752 a year each</p>
          </div>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 12 }}>Who else is there</div>
            <svg viewBox="0 0 400 340" role="img" aria-label="Positioning map. Kettle Clinic is low priced and built for small clinics, near competitor A" style={{ display: 'block', width: '100%' }}>
              <path d="M0 160H400M200 0V320" stroke="#C9CFDA" strokeWidth="1.5" />
              <text x="0" y="150" fontSize="16" fill="#4C5361">Small clinics</text>
              <text x="400" y="150" fontSize="16" fill="#4C5361" textAnchor="end">Hospitals</text>
              <text x="208" y="15" fontSize="16" fill="#4C5361">Higher price</text>
              <text x="208" y="318" fontSize="16" fill="#4C5361">Lower price</text>
              <rect x="318" y="52" width="18" height="18" fill="#8A92A0" />
              <text x="327" y="92" fontSize="16" fill="#16181D" textAnchor="middle">Competitor C</text>
              <rect x="130" y="72" width="18" height="18" fill="#8A92A0" />
              <text x="139" y="112" fontSize="16" fill="#16181D" textAnchor="middle">Competitor B</text>
              <rect x="120" y="212" width="18" height="18" fill="#8A92A0" />
              <text x="129" y="252" fontSize="16" fill="#16181D" textAnchor="middle">Competitor A</text>
              <rect x="38" y="242" width="26" height="26" fill="#2F4BFF" />
              <text x="51" y="290" fontSize="17" fontWeight="600" fill="#16181D" textAnchor="middle">Kettle Clinic</text>
            </svg>
            <p style={{ marginTop: 12 }}>Timing: <strong style={{ fontWeight: 600 }}>growing.</strong> Competitor A is the one to have an answer for.</p>
          </div>
        </div>
      </section>

      {/* Agent 2: Founder DNA */}
      <section className="sec s" ref={(el) => { secRefs.current.a2 = el; }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.a2 = el; }} aria-hidden="true" />
        <div>
          <h2 className="h" style={{ fontSize: 38 }}>Founder DNA</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontWeight: 600 }}>
            <span style={{ width: 13, height: 13, background: '#22B573' }} />
            Holds up
          </p>
          <p style={{ marginTop: 16 }}>A founder who has lived the problem. Maya ran two clinics before building software for them, and the public record agrees.</p>
          <p className="m" style={{ marginTop: 16, fontSize: 16 }}>Medium confidence. Public profiles and company records.</p>
          <div ref={(el) => { aNRefs.current[2] = el; }} style={{ height: 64, marginTop: 10 }} />
          <p style={{ marginTop: 10 }}><strong style={{ fontWeight: 600 }}>An investor will ask:</strong> what did Tom do between May and December 2022?</p>
          <FeedbackGroup idx={2} value={right[2]} onFeedback={onFeedback} />
        </div>
        <div className="panel">
          <div className="wide-svg">
            <svg viewBox="0 0 800 306" role="img" aria-label="Career timelines for both founders from 2014 to 2026, with one unexplained gap for Tom in 2022" style={{ display: 'block', width: '100%', overflow: 'visible' }}>
              <g fontSize="17" fill="#16181D">
                <path d="M0 268H800" stroke="#16181D" strokeWidth="1.5" />
                <text x="0" y="294" fill="#4C5361">2014</text>
                <text x="267" y="294" fill="#4C5361" textAnchor="middle">2018</text>
                <text x="533" y="294" fill="#4C5361" textAnchor="middle">2022</text>
                <text x="800" y="294" fill="#4C5361" textAnchor="end">2026</text>
                <path d="M267 262v12M533 262v12" stroke="#16181D" strokeWidth="1.5" />
                <text x="0" y="20" fontWeight="600">Maya Rao, chief executive</text>
                <rect x="0" y="34" width="250" height="52" fill="#D5F3E5" />
                <text x="14" y="66">Ran first clinic</text>
                <rect x="254" y="34" width="330" height="52" fill="#D5F3E5" />
                <text x="268" y="66">Ran second clinic, sold 2022</text>
                <rect x="600" y="34" width="200" height="52" fill="#16181D" />
                <text x="614" y="66" fill="#FFFFFF">Kettle Clinic</text>
                <text x="0" y="146" fontWeight="600">Tom Ellery, engineering</text>
                <rect x="66" y="160" width="200" height="52" fill="#D5F3E5" />
                <text x="80" y="192">Studied computing</text>
                <rect x="270" y="160" width="284" height="52" fill="#D5F3E5" />
                <text x="284" y="192">Engineer, payments company</text>
                <rect x="557" y="161" width="40" height="50" fill="#FFEFC9" stroke="#C98A00" strokeWidth="2" strokeDasharray="5 4" />
                <path d="M577 212V230" stroke="#16181D" strokeWidth="1.5" />
                <text x="577" y="248" textAnchor="middle">Not explained</text>
                <rect x="600" y="160" width="200" height="52" fill="#16181D" />
                <text x="614" y="192" fill="#FFFFFF">Kettle Clinic</text>
              </g>
            </svg>
          </div>
          <div className="tri" style={{ marginTop: 28 }}>
            <div><strong style={{ fontWeight: 600 }}>Pattern</strong><div>Domain expert with a technical cofounder</div></div>
            <div><strong style={{ fontWeight: 600 }}>Claims checked</strong><div>8 of 9 match public record</div></div>
            <div><strong style={{ fontWeight: 600 }}>Legal history</strong><div>No public disputes found</div></div>
          </div>
        </div>
      </section>

      {/* Agent 3: Business Model */}
      <section className="sec s" ref={(el) => { secRefs.current.a3 = el; }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.a3 = el; }} aria-hidden="true" />
        <div>
          <h2 className="h" style={{ fontSize: 38 }}>Business Model</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontWeight: 600 }}>
            <span style={{ width: 13, height: 13, background: '#22B573' }} />
            Holds up
          </p>
          <p style={{ marginTop: 16 }}>Each customer pays back what it costs to win them in about six months. This is the strongest part of the pitch, and the deck barely mentions it.</p>
          <p className="m" style={{ marginTop: 16, fontSize: 16 }}>Medium confidence. Your documents, with support costs inferred.</p>
          <div ref={(el) => { aNRefs.current[3] = el; }} style={{ height: 64, marginTop: 10 }} />
          <p style={{ marginTop: 10 }}><strong style={{ fontWeight: 600 }}>An investor will ask:</strong> does the cost to win a clinic hold when you stop selling through friends?</p>
          <FeedbackGroup idx={3} value={right[3]} onFeedback={onFeedback} />
        </div>
        <div className="panel">
          <div style={{ fontWeight: 600, marginBottom: 12 }}>Where each $99 goes, per clinician per month</div>
          <div className="money" style={{ display: 'flex', height: 112, color: '#16181D', lineHeight: 1.25 }}>
            <div style={{ flex: 65, background: '#22B573', padding: '14px 16px', minWidth: 0 }}><div className="n" style={{ fontSize: 30 }}>$65</div>Kept</div>
            <div style={{ flex: 17, background: '#C9D1FF', padding: '14px 10px', minWidth: 0 }}><div className="n" style={{ fontSize: 22 }}>$17</div>AI and hosting</div>
            <div style={{ flex: 14, background: '#E3E8FF', padding: '14px 10px', minWidth: 0 }}><div className="n" style={{ fontSize: 22 }}>$14</div>Support</div>
            <div style={{ flex: 3, background: '#8A92A0', minHeight: 8 }} />
          </div>
          <div className="m" style={{ fontSize: 16, textAlign: 'right', marginTop: 6 }}>$3 payment fees</div>
          <div className="tri" style={{ marginTop: 26 }}>
            <div><div className="n" style={{ fontSize: 36 }}>$410</div>to win a clinician</div>
            <div><div className="n" style={{ fontSize: 36 }}>$2,167</div>earned over their lifetime</div>
            <div><div className="n" style={{ fontSize: 36 }}>6.3 months</div>to earn the cost back</div>
          </div>
          <p style={{ marginTop: 24 }}><strong style={{ fontWeight: 600 }}>What protects it:</strong> moderate switching cost, since clinics move their forms in and rarely move them out.</p>
        </div>
      </section>

      {/* Agent 4: Financial Forensics */}
      <section className="sec s" ref={(el) => { secRefs.current.a4 = el; }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.a4 = el; }} aria-hidden="true" />
        <div>
          <h2 className="h" style={{ fontSize: 38 }}>Financial Forensics</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontWeight: 600 }}>
            <span style={{ width: 13, height: 13, background: '#FF6A3D' }} />
            Doesn’t hold
          </p>
          <p style={{ marginTop: 16 }}>The deck says revenue grows 40% a month. The statements show 12%. At today’s spending the money lasts eight months, so the pace matters.</p>
          <p className="m" style={{ marginTop: 16, fontSize: 16 }}>High confidence. Your deck and your financial statements.</p>
          <div ref={(el) => { aNRefs.current[4] = el; }} style={{ height: 64, marginTop: 10 }} />
          <p style={{ marginTop: 10 }}><strong style={{ fontWeight: 600 }}>An investor will ask:</strong> which number is right, and why are there two?</p>
          <FeedbackGroup idx={4} value={right[4]} onFeedback={onFeedback} />
        </div>
        <div className="panel">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 28px', marginBottom: 12, fontSize: 17 }}>
            {caseLabels.map((x, i) => (
              <button
                key={x[0]}
                type="button"
                className="b"
                onClick={() => onSelectKase(i)}
                aria-pressed={i === kase}
                style={{
                  padding: '7px 0',
                  borderBottom: `2px solid ${i === kase ? '#2F4BFF' : 'transparent'}`,
                  color: i === kase ? '#16181D' : '#4C5361',
                }}
              >
                {x[0]}
              </button>
            ))}
          </div>
          <div className="wide-svg">
            <svg viewBox="0 0 800 300" role="img" aria-label={`Cash over 18 months. ${caseText}`} style={{ display: 'block', width: '100%', overflow: 'visible' }}>
              {curves
                .map((x, i) => ({ ...x, i, c: i === kase ? (x.out ? SQ.no : x.low < 250 ? SQ.ask : SQ.ok) : '#D3D8E1', w: i === kase ? 6 : 3 }))
                .sort((a, b) => Number(a.i === kase) - Number(b.i === kase))
                .map((u) => (
                  <path key={u.i} d={u.d} fill="none" stroke={u.c} strokeWidth={u.w} strokeLinejoin="round" />
                ))}
              <path d="M0 260H800" stroke="#16181D" strokeWidth="1.5" />
              <text x="0" y="288" fontSize="17" fill="#4C5361">Today</text>
              <text x="800" y="288" fontSize="17" fill="#4C5361" textAnchor="end">18 months</text>
              <text x="0" y="18" fontSize="17" fill="#4C5361">Cash in the bank</text>
            </svg>
          </div>
          <p aria-live="polite" style={{ marginTop: 14, fontSize: 20 }}>{caseText}</p>
          <div className="tri" style={{ marginTop: 26 }}>
            <div><div className="n" style={{ fontSize: 36 }}>8.2 months</div>of cash at today’s spending</div>
            <div><div className="n" style={{ fontSize: 36 }}>1.9×</div>spent per $1 of new yearly revenue</div>
            <div style={{ background: '#FFEFC9', padding: '12px 16px' }}>
              <strong style={{ fontWeight: 600 }}>Flagged</strong>
              <div>Every projected month ends in a round number.</div>
            </div>
          </div>
        </div>
      </section>

      {/* Agent 5: Tech Diligence */}
      <section className="sec s" ref={(el) => { secRefs.current.a5 = el; }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.a5 = el; }} aria-hidden="true" />
        <div>
          <h2 className="h" style={{ fontSize: 38 }}>Tech Diligence</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontWeight: 600 }}>
            <span style={{ width: 13, height: 13, background: '#FFC03D' }} />
            Needs proof
          </p>
          <p style={{ marginTop: 16 }}>“Our own AI” looks like a general model with custom instructions. The form library on top of it is original, and that’s the better story.</p>
          <p className="m" style={{ marginTop: 16, fontSize: 16 }}>Low confidence. We can only see this from the outside.</p>
          <div ref={(el) => { aNRefs.current[5] = el; }} style={{ height: 64, marginTop: 10 }} />
          <p style={{ marginTop: 10 }}><strong style={{ fontWeight: 600 }}>An investor will ask:</strong> what stops someone else building this in a month?</p>
          <FeedbackGroup idx={5} value={right[5]} onFeedback={onFeedback} />
        </div>
        <div className="panel duo">
          <div>
            <div style={{ fontWeight: 600, marginBottom: 12 }}>What it’s built on</div>
            <div style={{ display: 'grid', gap: 5 }}>
              <div style={{ background: '#22B573', padding: '13px 16px', display: 'flex', justifyContent: 'space-between', gap: 12 }}><span>Clinic app</span><strong style={{ fontWeight: 600 }}>Built</strong></div>
              <div style={{ background: '#22B573', padding: '13px 16px', display: 'flex', justifyContent: 'space-between', gap: 12 }}><span>1,200 clinic forms</span><strong style={{ fontWeight: 600 }}>Built</strong></div>
              <div style={{ background: '#7FD9AE', padding: '13px 16px', display: 'flex', justifyContent: 'space-between', gap: 12 }}><span>Instructions and checks</span><strong style={{ fontWeight: 600 }}>Built</strong></div>
              <div style={{ background: '#FFC03D', padding: '13px 16px', display: 'flex', justifyContent: 'space-between', gap: 12 }}><span>AI model</span><strong style={{ fontWeight: 600 }}>Rented</strong></div>
              <div style={{ background: '#E9ECF1', padding: '13px 16px', display: 'flex', justifyContent: 'space-between', gap: 12 }}><span>Hosting</span><strong style={{ fontWeight: 600 }}>Rented</strong></div>
            </div>
          </div>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 12 }}>Code activity, last 24 weeks</div>
            <div role="img" aria-label="Weekly code activity, steady with a rise in the last two months" style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 150, borderBottom: '1.5px solid #16181D' }}>
              {CODE_WEEKS.map((h, i) => (
                <span key={i} style={{ flex: 1, height: `${h}%`, background: '#2F4BFF' }} />
              ))}
            </div>
            <p style={{ marginTop: 14 }}>Steady work by three people. One of them wrote most of it, so losing them would hurt.</p>
          </div>
        </div>
      </section>

      {/* Agent 6: Risk Radar */}
      <section className="sec s" ref={(el) => { secRefs.current.a6 = el; }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.a6 = el; }} aria-hidden="true" />
        <div>
          <h2 className="h" style={{ fontSize: 38 }}>Risk Radar</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontWeight: 600 }}>
            <span style={{ width: 13, height: 13, background: '#FFC03D' }} />
            Needs proof
          </p>
          <p style={{ marginTop: 16 }}>No lawsuits or disputes found. But the product handles patient records, and the deck doesn’t say how it meets health privacy rules.</p>
          <p className="m" style={{ marginTop: 16, fontSize: 16 }}>Medium confidence. Some court records are behind paywalls.</p>
          <div ref={(el) => { aNRefs.current[6] = el; }} style={{ height: 64, marginTop: 10 }} />
          <p style={{ marginTop: 10 }}><strong style={{ fontWeight: 600 }}>An investor will ask:</strong> who is responsible for patient data?</p>
          <FeedbackGroup idx={6} value={right[6]} onFeedback={onFeedback} />
        </div>
        <div className="panel duo">
          <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '8px 10px' }}>
            <span className="m" style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontSize: 16, textAlign: 'center' }}>Damage if it happens</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
              {riskGrid.map((cell, ci) => (
                <div key={ci} style={{ aspectRatio: '1', background: cell.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {cell.idx >= 0 && (
                    <button
                      type="button"
                      className="b n"
                      onClick={() => onSelectRisk(cell.idx)}
                      onMouseEnter={() => onSelectRisk(cell.idx)}
                      aria-label={RISKS[cell.idx][0]}
                      style={{
                        width: 44,
                        height: 44,
                        textAlign: 'center',
                        fontSize: 20,
                        background: cell.idx === risk ? '#16181D' : '#FFFFFF',
                        color: cell.idx === risk ? '#FFFFFF' : '#16181D',
                        transition: 'background .2s',
                      }}
                    >
                      {cell.idx + 1}
                    </button>
                  )}
                </div>
              ))}
            </div>
            <span />
            <span className="m" style={{ fontSize: 16, textAlign: 'center' }}>How likely it is</span>
          </div>
          <div aria-live="polite">
            <div className="n" style={{ fontSize: 22 }}>Risk {risk + 1}</div>
            <h3 className="h" style={{ fontSize: 29, marginTop: 4 }}>{activeRisk[0]}</h3>
            <p style={{ marginTop: 14 }}>{activeRisk[3]}</p>
            <p style={{ marginTop: 18, fontWeight: 600 }}>What to do</p>
            <p>{activeRisk[4]}</p>
          </div>
        </div>
      </section>

      {/* Agent 7: Traction */}
      <section className="sec s" ref={(el) => { secRefs.current.a7 = el; }}>
        <canvas className="cv" style={{ zIndex: 2 }} ref={(el) => { cvRefs.current.a7 = el; }} aria-hidden="true" />
        <div>
          <h2 className="h" style={{ fontSize: 38 }}>Traction</h2>
          <p style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 12, fontWeight: 600 }}>
            <span style={{ width: 13, height: 13, background: '#22B573' }} />
            Holds up
          </p>
          <p style={{ marginTop: 16 }}>Customers are real. Nine of the twelve clinic groups in the deck can be confirmed from public signals, and what they say is good.</p>
          <p className="m" style={{ marginTop: 16, fontSize: 16 }}>Medium confidence. Reviews, public mentions and site history.</p>
          <div ref={(el) => { aNRefs.current[7] = el; }} style={{ height: 64, marginTop: 10 }} />
          <p style={{ marginTop: 10 }}><strong style={{ fontWeight: 600 }}>An investor will ask:</strong> can we call three of them?</p>
          <FeedbackGroup idx={7} value={right[7]} onFeedback={onFeedback} />
        </div>
        <div className="panel duo">
          <div>
            <div style={{ fontWeight: 600, marginBottom: 12 }}>Clinic groups named in the deck</div>
            <div role="img" aria-label="Nine of twelve confirmed" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
              {Array.from({ length: 12 }, (_, i) => (
                <span key={i} style={{ aspectRatio: '1', boxSizing: 'border-box', background: i < 9 ? SQ.ok : '#FFFFFF', border: i < 9 ? '0' : '2px dashed #8A92A0' }} />
              ))}
            </div>
            <p style={{ marginTop: 14 }}>9 confirmed, 3 not traced</p>
          </div>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Said and seen</div>
            <div style={{ borderBottom: '1px solid #C9CFDA', padding: '14px 0' }}><div>“Clinics love it”</div><div className="m">4.4 stars from 38 reviews</div></div>
            <div style={{ borderBottom: '1px solid #C9CFDA', padding: '14px 0' }}><div>“Growing every week”</div><div className="m">Mentions doubled in six months</div></div>
            <div style={{ borderBottom: '1px solid #C9CFDA', padding: '14px 0' }}><div>“Diverse customer base”</div><div className="m">The largest group is 31% of revenue</div></div>
            <div style={{ padding: '14px 0' }}><div>“Live since 2024”</div><div className="m">Site history agrees</div></div>
          </div>
        </div>
      </section>
    </>
  );
}
