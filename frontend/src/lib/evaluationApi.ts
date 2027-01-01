// Evaluations, as the browser sees them. Requests go to this website, which adds the secret key: see
// src/server/evaluationProxy.ts.

export type AgentId =
  | 'business_model' | 'traction' | 'market_intelligence' | 'founder_dna' | 'financial_forensics' | 'ai_visibility' | 'ai_visibility_advisor';

export interface Proof {
  quote: string;
  page: number;
}

export type FactField =
  | 'startup_name' | 'website_url' | 'description' | 'category' | 'stage' | 'financial_category' | 'icp' | 'problem_statement'
  | 'geography' | 'country' | 'price_amount' | 'price_currency' | 'pricing_model';

export interface DeckFacts {
  facts: Partial<Record<FactField, Proof & { value: string }>>;
  competitors: (Proof & { name: string })[];
  founders: (Proof & { name: string; role: string; background: string; linkedin_url: string | null })[];
  problem: string | null;
}

export type Severity = 'critical' | 'warning' | 'info';

export interface Report {
  startup_name: string;
  status: 'success' | 'partial' | 'failed';
  outcome: string;
  merged_results: { severity: Severity; text: string; sources: string[]; agents: AgentId[] }[];
  conflicts: {
    field: string;
    values: { agent: AgentId; value: string; source: string }[];
    status: 'resolved' | 'unresolved' | 'not_comparable';
    resolution: string;
  }[];
  status_table: { agent: AgentId; status: 'success' | 'partial' | 'failed' | 'skipped'; duration_ms: number }[];
  failures: { failed: string[]; skipped: string[]; not_verified: string[] };
  decisions: { needed: string[]; next_step: string };
}

export interface Evaluation {
  run_id: string;
  state: 'queued' | 'running' | 'finished' | 'interrupted';
  startup_name: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  progress: { finished: number; total: number; running: AgentId[] };
  reason: string | null;
  report: Report | null;
}

/** `status` is 0 when the website itself could not be reached. */
export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/evaluations${path}`, init);
  } catch {
    throw new RequestError('The website can’t be reached. Check your connection, then try again.', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new RequestError(typeof data?.error === 'string' ? data.error : 'Something went wrong. Please try again.', res.status);
  return data as T;
}

const MAX_DECK_MB = 14;

/** Why this file can't be used, or an empty string when it can. */
export function deckProblem(file: File): string {
  if (!/\.pdf$/i.test(file.name)) return 'We can only read PDFs. Export your deck as a PDF, then add it here.';
  if (file.size > MAX_DECK_MB * 1024 * 1024) return `This PDF is larger than ${MAX_DECK_MB} MB. Export a smaller version, then add it here.`;
  return '';
}

export const uploadDeck = (file: File) =>
  call<{ upload_id: string }>('/deck', { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: file }).then((r) => r.upload_id);

export const startEvaluation = (profile: Record<string, unknown>, uploadId: string) =>
  call<{ run_id: string }>('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile, uploadId }) }).then((r) => r.run_id);

export const readEvaluation = (runId: string) => call<Evaluation>(`/${encodeURIComponent(runId)}`);

const reading = new Map<string, Promise<DeckFacts>>();

/** Reading a deck costs AI calls, so the answer is kept for as long as the tab is open. */
export function readDeck(uploadId: string): Promise<DeckFacts> {
  const key = `underlay-deck-${uploadId}`;
  const saved = recall<DeckFacts>(key, 'session');
  if (saved) return Promise.resolve(saved);
  let asked = reading.get(uploadId);
  if (!asked) {
    asked = call<DeckFacts>(`/${uploadId}/facts`, { method: 'POST' }).then((facts) => {
      if (!facts.problem) remember(key, facts, 'session');
      return facts;
    });
    reading.set(uploadId, asked);
    asked.then((facts) => { if (facts.problem) reading.delete(uploadId); }, () => reading.delete(uploadId));
  }
  return asked;
}

type Shelf = 'session' | 'local';

// Storage can be switched off in the browser; everything still works, only without the memory.
export function remember(key: string, value: unknown, shelf: Shelf): void {
  try {
    (shelf === 'local' ? localStorage : sessionStorage).setItem(key, JSON.stringify(value));
  } catch { /* see above */ }
}

export function recall<T>(key: string, shelf: Shelf): T | null {
  try {
    return JSON.parse((shelf === 'local' ? localStorage : sessionStorage).getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

/** The latest evaluation started in this browser, so the founder can find the way back to it. */
export interface LastRun {
  id: string;
  name: string;
}
const LAST_RUN = 'underlay-last-run';
export const rememberRun = (run: LastRun) => remember(LAST_RUN, run, 'local');
export const lastRun = () => recall<LastRun>(LAST_RUN, 'local');
