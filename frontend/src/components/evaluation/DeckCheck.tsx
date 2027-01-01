'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AGENTS, agentsUsing, answersFrom, EMPTY_FOUNDER, MAX_FOUNDERS, missingFor, mistakesIn, profileFrom,
  type Answer, type Answers, type Founder,
} from '@/lib/companyProfile';
import { readDeck, recall, rememberRun, startEvaluation, type DeckFacts, type FactField, type Proof } from '@/lib/evaluationApi';
import { agentName } from '@/lib/hotSeatApi';

const NO_FACTS: DeckFacts = { facts: {}, competitors: [], founders: [], problem: null };

const STAGES = [['pre_seed', 'Pre-seed'], ['seed', 'Seed'], ['series_a', 'Series A'], ['series_b', 'Series B']];
const TYPES = [['saas', 'Software (SaaS)'], ['marketplace', 'Marketplace'], ['fintech', 'Fintech'], ['consumer', 'Consumer'], ['deep_tech', 'Deep tech']];

const LABELS: Record<Answer, string> = {
  startup_name: 'Startup name', website_url: 'Website', description: 'What the product does', category: 'Product category',
  stage: 'Funding stage', financial_category: 'Type of business', icp: 'Who it’s for', problem_statement: 'The problem it solves',
  geography: 'Where you sell', country: 'Main country', price_amount: 'Price', price_currency: 'Currency', pricing_model: 'How you charge',
  competitors: 'Competitors', founders: 'Founders',
};

/** Two-letter codes and names of today's countries, from the browser's own list. */
function countries(): string[][] {
  const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
  const notCountries = ['EU', 'EZ', 'UN', 'ZZ', 'XA', 'XB', 'QO'];
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  return letters
    .flatMap((a) => letters.map((b) => a + b))
    // Withdrawn codes resolve to the code that replaced them.
    .filter((code) => !notCountries.includes(code) && names.of(code) && new Intl.Locale(`und-${code}`).region === code)
    .map((code) => [code.toLowerCase(), names.of(code)!])
    .sort((a, b) => a[1].localeCompare(b[1]));
}

const listOf = (names: string[]): string => new Intl.ListFormat('en').format(names);

export default function DeckCheck() {
  const router = useRouter();
  const [uploadId, setUploadId] = useState('');
  const [deck, setDeck] = useState<DeckFacts | null>(null);
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [failure, setFailure] = useState('');
  const [starting, setStarting] = useState(false);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('upload') ?? '';
    setUploadId(id);
    if (!id) return setFailure('No deck was uploaded.');
    let gone = false;
    readDeck(id).then(
      (facts) => {
        if (gone) return;
        setDeck(facts);
        setAnswers(answersFrom(facts, recall<string>(`underlay-name-${id}`, 'session') ?? ''));
      },
      (err: Error) => { if (!gone) setFailure(err.message); },
    );
    return () => { gone = true; };
  }, []);

  const regions = useMemo(() => (answers ? countries() : []), [answers !== null]);

  if (!answers || !deck) {
    return (
      <Shell title={failure ? 'We couldn’t read your deck' : 'Reading your deck'}>
        {failure ? (
          <div role="alert">
            <p>{failure}</p>
            <div className="ev-actions">
              <Link href="/" className="go ev-main">Upload a deck</Link>
              {uploadId && (
                <button type="button" className="b ev-second" onClick={() => { setDeck(NO_FACTS); setAnswers(answersFrom(NO_FACTS, recall<string>(`underlay-name-${uploadId}`, 'session') ?? '')); }}>
                  Fill it in myself
                </button>
              )}
            </div>
          </div>
        ) : (
          <div role="status">
            <p>We’re pulling out the facts the agents need. This takes about half a minute, or longer if your slides are pictures.</p>
            <div className="ev-bar" aria-hidden="true"><span className="ev-busy" /></div>
          </div>
        )}
      </Shell>
    );
  }

  const mistakes = mistakesIn(answers);
  const shown = checked ? mistakes : {};
  const ready = AGENTS.filter((agent) => missingFor(agent, answers).length === 0);
  const waiting = AGENTS.filter((agent) => missingFor(agent, answers).length > 0);
  const setField = (field: FactField, value: string) => setAnswers({ ...answers, fields: { ...answers.fields, [field]: value } });
  const setFounder = (i: number, change: Partial<Founder>) =>
    setAnswers({ ...answers, founders: answers.founders.map((f, at) => (at === i ? { ...f, ...change } : f)) });

  const begin = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecked(true);
    setFailure('');
    const first = Object.keys(mistakes)[0];
    if (first) return document.getElementById(first)?.focus();
    setStarting(true);
    try {
      const runId = await startEvaluation(profileFrom(answers, deck), uploadId);
      rememberRun({ id: runId, name: answers.fields.startup_name.trim() });
      router.push(`/evaluation?run=${encodeURIComponent(runId)}`);
    } catch (err) {
      setFailure((err as Error).message);
      setStarting(false);
    }
  };

  const original = answersFrom(deck, '');
  const noteFor = (field: FactField) => {
    const fact = deck.facts[field];
    const value = answers.fields[field];
    if (fact && value === original.fields[field]) return <From proof={fact} />;
    if (value.trim()) return <p className="ev-note">{fact ? `Your words. The deck says “${fact.value}” on page ${fact.page}.` : 'Your words.'}</p>;
    const used = agentsUsing(field);
    return <p className="ev-note ev-blank">{used.length ? `Not found in your deck. ${listOf(used.map(agentName))} need${used.length === 1 ? 's' : ''} it.` : 'Not found in your deck. Optional.'}</p>;
  };
  const field = (name: FactField, input: 'text' | 'long' | string[][] = 'text', placeholder?: string) => {
    const props = {
      id: name, value: answers.fields[name], 'aria-invalid': shown[name] ? true : undefined, 'aria-describedby': `${name}-note`,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setField(name, e.target.value),
    };
    return (
      <div className={`ev-field${input === 'long' ? ' ev-wide' : ''}`}>
        <label htmlFor={name}>{LABELS[name]}</label>
        {Array.isArray(input) ? (
          <select {...props}>
            <option value="">Choose one</option>
            {input.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        ) : input === 'long' ? <textarea rows={2} {...props} /> : <input type="text" placeholder={placeholder} {...props} />}
        <div id={`${name}-note`}>{shown[name] ? <p className="ev-note ev-wrong">{shown[name]}</p> : noteFor(name)}</div>
      </div>
    );
  };

  return (
    <Shell title="Here’s what we found in your deck">
      <p>
        {deck.problem ?? 'Check each answer and fix what’s wrong. We only filled in what your deck says, so anything it leaves out is blank for you to add.'}
      </p>
      <form onSubmit={begin} noValidate>
        <fieldset>
          <legend>The company</legend>
          <div className="ev-grid">
            {field('startup_name')}
            {field('website_url', 'text', 'acme.com')}
            {field('description', 'long')}
            {field('category', 'text', 'such as clinic booking software')}
            {field('financial_category', TYPES)}
            {field('stage', STAGES)}
          </div>
        </fieldset>

        <fieldset>
          <legend>The market</legend>
          <div className="ev-grid">
            {field('icp', 'long')}
            {field('problem_statement', 'long')}
            {field('geography', 'text', 'such as India')}
            {field('country', regions)}
            <div className="ev-field ev-wide">
              <label htmlFor="competitors">Competitors, one per line</label>
              <textarea id="competitors" rows={Math.min(8, Math.max(2, answers.competitors.split('\n').length))} value={answers.competitors}
                onChange={(e) => setAnswers({ ...answers, competitors: e.target.value })} />
              {answers.competitors.trim() === '' ? <p className="ev-note ev-blank">None found in your deck. Leave it blank if you don’t know any.</p>
                : answers.competitors === original.competitors ? <p className="ev-note">From your deck.</p> : <p className="ev-note">Your words.</p>}
            </div>
          </div>
        </fieldset>

        <fieldset>
          <legend>The price</legend>
          <div className="ev-grid ev-three">
            {field('price_amount', 'text', '49')}
            {field('price_currency', 'text', 'INR')}
            {field('pricing_model', 'text', 'such as per clinic, per month')}
          </div>
        </fieldset>

        <fieldset>
          <legend>The founders</legend>
          {answers.founders.length === 0 && <p className="ev-note ev-blank">Not found in your deck. Founder DNA needs at least one founder.</p>}
          {answers.founders.map((founder, i) => (
            <div key={i} className="ev-founder" role="group" aria-label={`Founder ${i + 1}`}>
              <div className="ev-grid ev-three">
                {([['name', 'Name'], ['role', 'Role'], ['linkedin', 'LinkedIn address']] as const).map(([key, label]) => (
                  <div key={key} className="ev-field">
                    <label htmlFor={key === 'name' ? `founder-${i}` : `founder-${i}-${key}`}>{label}</label>
                    <input type="text" id={key === 'name' ? `founder-${i}` : `founder-${i}-${key}`} value={founder[key]}
                      onChange={(e) => setFounder(i, { [key]: e.target.value })} />
                  </div>
                ))}
                <div className="ev-field ev-wide">
                  <label htmlFor={`founder-${i}-background`}>Background</label>
                  <textarea id={`founder-${i}-background`} rows={2} value={founder.background} onChange={(e) => setFounder(i, { background: e.target.value })} />
                </div>
              </div>
              {shown[`founder-${i}`] && <p className="ev-note ev-wrong">{shown[`founder-${i}`]}</p>}
              <button type="button" className="b ev-link" onClick={() => setAnswers({ ...answers, founders: answers.founders.filter((_, at) => at !== i) })}>
                Remove {founder.name.trim() || 'this founder'}
              </button>
            </div>
          ))}
          {answers.founders.length < MAX_FOUNDERS && (
            <button type="button" className="b ev-second" onClick={() => setAnswers({ ...answers, founders: [...answers.founders, EMPTY_FOUNDER] })}>Add a founder</button>
          )}
        </fieldset>

        <section className="ev-ready" aria-live="polite">
          <h2>{ready.length === AGENTS.length ? 'All seven agents can run' : `${ready.length} of ${AGENTS.length} agents can run`}</h2>
          {waiting.length > 0 && (
            <ul>
              {waiting.map((agent) => <li key={agent}><b>{agentName(agent)}</b> still needs: {listOf(missingFor(agent, answers).map((a) => LABELS[a].toLowerCase()))}</li>)}
            </ul>
          )}
          <p>{ready.length === 0 ? 'Fill in a few of the blanks above to start.' : 'Most evaluations take a few minutes, and some take up to 20. You can close the page and come back to it in this browser.'}</p>
          {checked && Object.keys(mistakes).length > 0 && <p className="ev-wrong">Some answers above need fixing first.</p>}
          {failure && <p role="alert" className="ev-wrong">{failure}</p>}
          <div className="ev-actions">
            <button type="submit" className="b go ev-main" disabled={starting || ready.length === 0}>{starting ? 'Starting…' : 'Start the evaluation'}</button>
          </div>
        </section>
      </form>
    </Shell>
  );
}

function From({ proof }: { proof: Proof }) {
  return <p className="ev-note">From page {proof.page}: “{proof.quote.length > 140 ? `${proof.quote.slice(0, 140).trimEnd()}…` : proof.quote}”</p>;
}

export function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="graph-bg ev-page">
      <main className="ev-in">
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}
