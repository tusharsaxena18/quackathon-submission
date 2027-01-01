// The form between the deck and the evaluation: what each agent needs, and how the answers become the company profile.
import type { AgentId, DeckFacts, FactField } from './evaluationApi';

export interface Founder {
  name: string;
  role: string;
  background: string;
  linkedin: string;
}

export interface Answers {
  fields: Record<FactField, string>;
  competitors: string;
  founders: Founder[];
}

/** Everything a founder can fill in, including the two lists. */
export type Answer = FactField | 'competitors' | 'founders';

export const EMPTY_FOUNDER: Founder = { name: '', role: '', background: '', linkedin: '' };
export const MAX_FOUNDERS = 8;

const FIELDS: FactField[] = [
  'startup_name', 'website_url', 'description', 'category', 'stage', 'financial_category', 'icp', 'problem_statement', 'geography', 'country',
  'price_amount', 'price_currency', 'pricing_model',
];

/** What each agent can't run without. Mirrors `inputs` in backend/src/agents/orchestrator/pipeline.ts; the deck is always there. */
const NEEDS: Record<Exclude<AgentId, 'ai_visibility_advisor'>, Answer[]> = {
  business_model: ['category', 'stage', 'financial_category'],
  traction: ['website_url', 'category', 'country'],
  market_intelligence: ['stage', 'category', 'icp', 'problem_statement', 'geography', 'price_amount', 'price_currency'],
  founder_dna: ['founders'],
  financial_forensics: ['stage', 'financial_category'],
  ai_visibility: ['icp', 'problem_statement', 'category'],
};
export const AGENTS = [...(Object.keys(NEEDS) as (keyof typeof NEEDS)[]), 'ai_visibility_advisor'] as const;

export const agentsUsing = (answer: Answer): AgentId[] =>
  (Object.keys(NEEDS) as (keyof typeof NEEDS)[]).filter((agent) => NEEDS[agent].includes(answer));

/** What is still missing for an agent to run. The advisor works from AI Visibility's result. */
export function missingFor(agent: AgentId, answers: Answers): Answer[] {
  return NEEDS[agent === 'ai_visibility_advisor' ? 'ai_visibility' : agent].filter((answer) => !isFilled(answer, answers));
}

const isFilled = (answer: Answer, { fields, competitors, founders }: Answers): boolean =>
  answer === 'founders' ? founders.some((f) => f.name.trim() !== '')
  : answer === 'competitors' ? competitors.trim() !== ''
  : fields[answer].trim() !== '';

export function answersFrom(deck: DeckFacts, typedName: string): Answers {
  const fields = Object.fromEntries(FIELDS.map((field) => [field, deck.facts[field]?.value ?? ''])) as Record<FactField, string>;
  // The name typed on the first page is the founder's own, so it wins over the deck's.
  if (typedName) fields.startup_name = typedName;
  return {
    fields,
    competitors: deck.competitors.map((c) => c.name).join('\n'),
    founders: deck.founders.map((f) => ({ name: f.name, role: f.role, background: f.background, linkedin: f.linkedin_url ?? '' })),
  };
}

const clean = (founder: Founder): Founder => ({
  name: founder.name.trim(), role: founder.role.trim(), background: founder.background.trim(), linkedin: founder.linkedin.trim(),
});
const isBlank = (founder: Founder): boolean => Object.values(clean(founder)).every((value) => value === '');
const webAddress = (text: string): string => (/^https?:\/\//i.test(text) ? text : `https://${text}`);
const isWebAddress = (text: string): boolean => URL.canParse(webAddress(text)) && new URL(webAddress(text)).hostname.includes('.');
/** Accepts "1,200" and "49.99". */
const amount = (text: string): number => Number(text.replace(/,/g, '').trim() || NaN);

/** Mistakes to fix before starting, by field. Founders are keyed "founder-0", "founder-1" and so on. Blanks are fine. */
export function mistakesIn({ fields, founders }: Answers): Partial<Record<string, string>> {
  const mistakes: Partial<Record<string, string>> = {};
  const price = fields.price_amount.trim();
  const currency = fields.price_currency.trim();
  if (!fields.startup_name.trim()) mistakes.startup_name = 'Add your startup’s name.';
  if (fields.website_url.trim() && !isWebAddress(fields.website_url.trim())) mistakes.website_url = 'Enter a web address, such as acme.com.';
  if (price && !(amount(price) >= 0)) mistakes.price_amount = 'Enter the price as a number, such as 49.';
  if (currency && !/^[a-z]{3}$/i.test(currency)) mistakes.price_currency = 'Use the three-letter code, such as INR or USD.';
  else if (price && !currency) mistakes.price_currency = 'Add the currency, such as INR or USD.';
  founders.forEach((founder, i) => {
    if (isBlank(founder)) return;
    const { name, role, linkedin } = clean(founder);
    if (!name || !role) mistakes[`founder-${i}`] = 'Add both a name and a role.';
    else if (linkedin && !isWebAddress(linkedin)) mistakes[`founder-${i}`] = 'Enter the full LinkedIn address, or leave it blank.';
  });
  return mistakes;
}

const pagesOf = (proofs: { page: number }[]): string => {
  const pages = [...new Set(proofs.map((p) => p.page))].sort((a, b) => a - b);
  return `pitch deck, page${pages.length > 1 ? 's' : ''} ${pages.join(', ')}`;
};

/**
 * The profile the agents work from. A value left as the deck had it is credited to its page; anything typed or changed
 * is credited to the founder, which is the backend's default source.
 */
export function profileFrom(answers: Answers, deck: DeckFacts): Record<string, unknown> {
  const original = answersFrom(deck, '');
  const sources: Record<string, string> = {};
  const profile: Record<string, unknown> = {};
  const put = (key: string, value: unknown, from: FactField) => {
    profile[key] = value;
    const fact = deck.facts[from];
    if (fact && answers.fields[from] === original.fields[from]) sources[key] = pagesOf([fact]);
  };

  for (const field of FIELDS) {
    const value = answers.fields[field].trim();
    if (!value || field.startsWith('pric')) continue;
    put(field, field === 'website_url' ? webAddress(value) : value, field);
  }
  // Two facts the agents ask for under another name. The founder's own words are used, not a guess.
  if (profile.financial_category) put('sector', profile.financial_category, 'financial_category');
  if (profile.category) put('search_keyword', profile.category, 'category');
  if (answers.fields.price_amount.trim()) {
    put('unit_economics', {
      target_price_point: amount(answers.fields.price_amount),
      currency: answers.fields.price_currency.trim().toUpperCase(),
      pricing_model: answers.fields.pricing_model.trim(),
    }, 'price_amount');
  }

  // An empty list means "none known".
  profile.competitors = [...new Set(answers.competitors.split(/[\n,]/).map((name) => name.trim()).filter(Boolean))];
  if (deck.competitors.length > 0 && answers.competitors === original.competitors) sources.competitors = pagesOf(deck.competitors);

  const founders = answers.founders.filter((founder) => !isBlank(founder)).map(clean);
  if (founders.length > 0) {
    profile.founders = founders.map(({ name, role, background, linkedin }) => ({
      claimed_name: name, claimed_role: role, claimed_background: background, ...(linkedin ? { linkedin_url: webAddress(linkedin) } : {}),
    }));
    if (JSON.stringify(answers.founders) === JSON.stringify(original.founders)) sources.founders = pagesOf(deck.founders);
  }
  return { ...profile, sources };
}
