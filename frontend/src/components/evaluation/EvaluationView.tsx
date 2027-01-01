'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { readEvaluation, RequestError, type Evaluation, type Report, type Severity } from '@/lib/evaluationApi';
import { AGENTS } from '@/lib/companyProfile';
import { agentName } from '@/lib/hotSeatApi';
import { Shell } from './DeckCheck';

const POLL_MS = 5_000;
const GROUPS: [Severity, string][] = [['critical', 'Fix these first'], ['warning', 'Worth a closer look'], ['info', 'What we found']];
const STATUS = { success: 'Finished', partial: 'Partly finished', failed: 'Couldn’t finish', skipped: 'Didn’t run' };
/** The rest of a long list stays folded. */
const SHOWN = 6;

/** The report names agents as the code does, and may quote an AI provider's raw error. Neither is for a founder to read. */
const readable = (text: string): string =>
  text
    .replace(/\[GoogleGenerativeAI Error\][\s\S]*$/, 'the AI service returned an error.')
    .replace(new RegExp(`\\b(${[...AGENTS].sort((a, b) => b.length - a.length).join('|')})\\b(?!\\.)`, 'g'), (id) => (id === 'traction' ? id : agentName(id)))
    .replace(/^traction: /, 'Traction: ');

const length = (ms: number): string => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
};

export default function EvaluationView() {
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [failure, setFailure] = useState('');
  /** A failed check while waiting is only a hiccup: the evaluation carries on without this page. */
  const [hiccup, setHiccup] = useState(false);

  useEffect(() => {
    const runId = new URLSearchParams(window.location.search).get('run') ?? '';
    if (!runId) return setFailure('No evaluation was named in this address.');
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const now = await readEvaluation(runId);
        if (gone) return;
        setEvaluation(now);
        setHiccup(false);
        if (now.state === 'finished' || now.state === 'interrupted') return;
      } catch (err) {
        if (gone) return;
        if (err instanceof RequestError && [400, 403, 404].includes(err.status)) return setFailure(err.message);
        setHiccup(true);
      }
      timer = setTimeout(check, POLL_MS);
    };
    void check();
    return () => { gone = true; clearTimeout(timer); };
  }, []);

  if (failure) return <Stopped title="We can’t open this evaluation" reason={failure} />;
  if (!evaluation) return <Shell title="Opening your evaluation"><p role="status">{hiccup ? 'The evaluation service isn’t answering. Trying again.' : 'One moment.'}</p></Shell>;
  if (evaluation.report) return <Finished evaluation={evaluation} report={evaluation.report} />;
  if (evaluation.state === 'interrupted' || evaluation.state === 'finished') {
    return <Stopped title={`The evaluation of ${evaluation.startup_name} stopped`} reason={evaluation.reason ?? 'It ended without a report. Start a new one.'} />;
  }
  return <Working evaluation={evaluation} hiccup={hiccup} />;
}

function Stopped({ title, reason }: { title: string; reason: string }) {
  return (
    <Shell title={title}>
      <p role="alert">{reason}</p>
      <div className="ev-actions"><Link href="/" className="go ev-main">Start a new evaluation</Link></div>
    </Shell>
  );
}

function Working({ evaluation, hiccup }: { evaluation: Evaluation; hiccup: boolean }) {
  const { progress, state, startup_name, started_at } = evaluation;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const queued = state === 'queued';
  return (
    <Shell title={queued ? `${startup_name} is next in line` : `The agents are working on ${startup_name}`}>
      <p>
        {queued ? 'Another evaluation is running. Yours starts by itself when it’s done.' : 'Most evaluations take a few minutes, and some take up to 20.'}{' '}
        You can close the page and come back to it in this browser.
      </p>
      <section className="ev-panel">
        <div role="status">
          <h2>{progress.finished} of {progress.total} agents finished</h2>
          <div className="ev-bar" aria-hidden="true"><span style={{ width: `${(progress.finished / Math.max(1, progress.total)) * 100}%` }} /></div>
        </div>
        {progress.running.length > 0 && (
          <>
            <p className="ev-note">Working now</p>
            <ul className="ev-running">{progress.running.map((agent) => <li key={agent}><span aria-hidden="true" />{agentName(agent)}</li>)}</ul>
          </>
        )}
        {!queued && progress.running.length === 0 && <p>{progress.finished === progress.total ? 'Writing the report.' : 'Getting the next agent ready.'}</p>}
        {started_at && <p className="ev-note">Running for {length(now - Date.parse(started_at))}</p>}
        {hiccup && <p className="ev-wrong">We lost touch with the evaluation for a moment. It’s still running, and we’ll keep checking.</p>}
      </section>
    </Shell>
  );
}

/** Whether Dot would have anything to ask about. Mirrors backend/src/agents/hot-seat/topicPicker.ts. */
const canInterview = (report: Report): boolean =>
  report.merged_results.some((r) => r.severity !== 'info') || report.conflicts.some((c) => c.status !== 'not_comparable') || report.failures.not_verified.length > 0;

function Finished({ evaluation, report }: { evaluation: Evaluation; report: Report }) {
  const conflicts = report.conflicts.filter((c) => c.status !== 'not_comparable');
  const { failed, skipped, not_verified } = report.failures;
  const seat = canInterview(report);
  return (
    <Shell title={`Your report on ${report.startup_name}`}>
      <p className="ev-outcome">{readable(report.outcome)}</p>
      {report.status !== 'success' && <p>Some agents couldn’t finish, so this report is incomplete. The end of the page lists what’s missing.</p>}

      {seat && (
        <section className="ev-seat">
          <div>
            <h2>Can you defend it?</h2>
            <p>Dot, our AI investor, has read this report and will ask you about its weak spots, out loud. About 5 minutes.</p>
          </div>
          <Link href={`/hotseat/live?tone=realistic&run=${encodeURIComponent(evaluation.run_id)}`} className="go ev-main">Take the hot seat</Link>
        </section>
      )}

      {report.decisions.next_step && (
        <section>
          <h2>What to do next</h2>
          <p>{readable(report.decisions.next_step)}</p>
          {report.decisions.needed.length > 0 && <Folded items={report.decisions.needed.map((text) => <li key={text}>{readable(text)}</li>)} />}
        </section>
      )}

      {conflicts.length > 0 && (
        <section>
          <h2>Where the sources disagree</h2>
          {conflicts.map((conflict) => (
            <div key={conflict.field + conflict.resolution} className="ev-panel">
              <table>
                <caption>{agentName(conflict.field)}</caption>
                <tbody>
                  {conflict.values.map((v) => (
                    <tr key={v.agent + v.value + v.source}>
                      <th scope="row">{agentName(v.agent)}</th>
                      <td>{v.value}<Sources sources={[v.source]} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>{readable(conflict.resolution)}</p>
            </div>
          ))}
        </section>
      )}

      {GROUPS.map(([severity, title]) => {
        const found = report.merged_results.filter((r) => r.severity === severity);
        return found.length > 0 && (
          <section key={severity}>
            <h2>{title}</h2>
            <Folded className="ev-findings" items={found.map((finding, i) => (
              <li key={i} data-severity={severity}>
                <p>{readable(finding.text)}</p>
                <p className="ev-note">{new Intl.ListFormat('en').format(finding.agents.map(agentName))}</p>
                <Sources sources={finding.sources} />
              </li>
            ))} />
          </section>
        );
      })}

      {not_verified.length > 0 && (
        <section>
          <h2>What we couldn’t check</h2>
          <Folded items={not_verified.map((note, i) => <li key={i}>{readable(note)}</li>)} />
        </section>
      )}

      <section>
        <h2>The agents</h2>
        <div className="ev-panel">
          <table>
            <thead><tr><th scope="col">Agent</th><th scope="col">Result</th><th scope="col">Time</th></tr></thead>
            <tbody>
              {report.status_table.map((row) => (
                <tr key={row.agent}><th scope="row">{agentName(row.agent)}</th><td>{STATUS[row.status]}</td><td>{row.status === 'skipped' ? '' : length(row.duration_ms)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {failed.length + skipped.length > 0 && <Folded items={[...failed, ...skipped].map((note, i) => <li key={i}>{readable(note)}</li>)} />}
      </section>

      <div className="ev-actions"><Link href="/" className="ev-second">Evaluate another deck</Link></div>
    </Shell>
  );
}

function Folded({ items, className }: { items: React.ReactNode[]; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ul className={className}>{open ? items : items.slice(0, SHOWN)}</ul>
      {items.length > SHOWN && (
        <button type="button" className="b ev-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show fewer' : `Show all ${items.length}`}</button>
      )}
    </>
  );
}

function Sources({ sources }: { sources: string[] }) {
  if (sources.length === 0) return null;
  return (
    <details>
      <summary>{sources.length === 1 ? 'Source' : `${sources.length} sources`}</summary>
      <ul>
        {sources.map((source) => (
          <li key={source}>{/^https?:\/\//.test(source) ? <a href={source} target="_blank" rel="noopener noreferrer">{source}</a> : source}</li>
        ))}
      </ul>
    </details>
  );
}
