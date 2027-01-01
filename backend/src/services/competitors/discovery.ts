// src\services\competitors\discovery.ts
// Competitor discovery as a shared tool (docs/roadmap-and-research.md): finds competitors beyond the founder's
// seed list, because founders tend to leave out the strong ones. Search and the LLM reader are injected, so any
// agent can use it with its own source guard and model.
import { normalizeText } from "../../agents/founderDna/tools/matching";
import type { CompetitorRead, CompetitorRecord } from "../../types/competitors";
import type { SearchCategory, SearchResult, SourceText } from "../../types/search";
import { publisherOf, siteLabel } from "../search/domains";
import { quoteInSource, sourceAt, toSourceTexts } from "../search/sourceText";

export type GuardedSearch = (query: string, category: SearchCategory) => Promise<SearchResult[]>;

export interface DiscoveryRequest {
    category: string;
    seeds: string[];
    /** The startup itself: searched by name, and kept out of its own competitor list. */
    company?: { name: string; website_url?: string };
    maxCompetitors: number;
    maxSeedQueries: number;
}

export interface DiscoveryResult {
    competitors: CompetitorRecord[];
    queries: string[];
    rejectedNames: number;
    /** Batches of search results that could not be read, so the list may be missing names. */
    failedBatches: number;
}

// Given every result at once, the model names companies from only a few of them; small batches get each one read.
const SOURCES_PER_READ = 8;

// Directories, social sites and encyclopedias name companies but are never a competitor's own domain.
const NOT_COMPANY_SITES = new Set([
    "wikipedia.org", "linkedin.com", "crunchbase.com", "g2.com", "capterra.com", "youtube.com", "twitter.com", "x.com",
    "facebook.com", "instagram.com", "medium.com", "reddit.com", "github.com", "producthunt.com", "trustradius.com",
    "getapp.com", "softwareadvice.com", "gartner.com", "forbes.com", "techcrunch.com", "pitchbook.com", "tracxn.com",
    "glassdoor.com", "indeed.com", "apple.com", "google.com", "bloomberg.com",
]);

const isDomainName = (name: string): boolean => /^[a-z0-9-]+(\.[a-z]{2,})+$/i.test(name.trim());

/** Identity of a company name: "Indeed", "indeed.com" and "in.indeed.com" are one company. */
const compact = (name: string): string =>
    normalizeText(isDomainName(name) ? siteLabel(name.trim()) : name).replace(/\s+/g, "");

// Affixes companies add to their name in a domain (gethelp.com, helphq.com); anything else is another company.
const NAME_AFFIXES = ["get", "try", "use", "go", "hq", "app", "inc", "ai", "io", "labs", "co", "software", "hub"];

export function discoveryQueries(request: DiscoveryRequest): string[] {
    // The startup's own name finds its real rivals; the category alone also finds neighbouring markets.
    const queries = request.company ? [`${request.company.name} competitors`, `${request.company.name} alternatives`] : [];
    queries.push(`${request.category} startups`, `best ${request.category} software`, `top ${request.category} companies`);
    for (const seed of request.seeds.slice(0, request.maxSeedQueries)) {
        queries.push(`${seed} alternatives`, `${seed} competitors`);
    }
    return queries;
}

/** The startup's own name, as given and as its website spells it. */
function ownNames({ company }: DiscoveryRequest): Set<string> {
    if (!company) return new Set();
    const names = [company.name];
    const publisher = company.website_url ? publisherOf(company.website_url) : null;
    // A page on a shared site (a LinkedIn profile, say) names the host, not the startup.
    if (publisher && !NOT_COMPANY_SITES.has(publisher)) names.push(siteLabel(publisher));
    return new Set(names.map(compact));
}

/** Discovered names that no second independent publisher confirms, so their order says nothing about importance. */
export function allSingleSource(competitors: CompetitorRecord[]): boolean {
    const discovered = competitors.filter((c) => !c.from_seed);
    return discovered.length > 0 && discovered.every((c) => c.mentions < 2);
}

/**
 * Keeps only names the model quoted from a real result, merges spellings ("HubSpot" / "Hubspot"), and counts each
 * name's independent publishers. Generic phrases are dropped by requiring the name to appear in its quote.
 */
export function rankNames(reads: CompetitorRead[], sources: SourceText[], request: DiscoveryRequest): { competitors: CompetitorRecord[]; rejected: number } {
    const excluded = ownNames(request);
    const byKey = new Map<string, { name: string; publishers: Set<string>; evidence: string[]; firstSource: number }>();
    let rejected = 0;
    for (const read of reads) {
        const source = sourceAt(sources, read.source_index);
        const key = compact(read.name);
        const valid = source && key.length >= 2 && quoteInSource(read.quote, source) && normalizeText(read.quote).includes(normalizeText(read.name));
        if (!valid || excluded.has(key)) {
            rejected++;
            continue;
        }
        const entry = byKey.get(key) ?? { name: read.name.trim(), publishers: new Set<string>(), evidence: [], firstSource: read.source_index };
        entry.firstSource = Math.min(entry.firstSource, read.source_index);
        // "Indeed" reads better than "indeed.com" when a source gives both.
        if (isDomainName(entry.name) && !isDomainName(read.name)) entry.name = read.name.trim();
        const publisher = publisherOf(source.url);
        if (publisher) entry.publishers.add(publisher);
        if (entry.evidence.length < 2) entry.evidence.push(`${read.quote} (${source.url})`);
        byKey.set(key, entry);
    }

    const seeds: CompetitorRecord[] = request.seeds.filter((s) => !excluded.has(compact(s))).map((seed) => {
        const found = byKey.get(compact(seed));
        byKey.delete(compact(seed));
        return { name: seed, domain: null, from_seed: true, mentions: found?.publishers.size ?? 0, evidence: found?.evidence ?? [] };
    });
    // Ties keep search order, where results about the startup itself come first.
    const discovered = [...byKey.values()]
        .sort((a, b) => b.publishers.size - a.publishers.size || a.firstSource - b.firstSource)
        .map((e) => ({ name: e.name, domain: null, from_seed: false, mentions: e.publishers.size, evidence: e.evidence }));
    // Seeds always stay: the founder named them. Discovered names fill the remaining places by evidence.
    return { competitors: [...seeds, ...discovered].slice(0, Math.max(request.maxCompetitors, seeds.length)), rejected };
}

/** A result whose domain label is the company's name is its own site ("notion.so" for Notion). Null when none is. */
export function pickDomain(name: string, results: SearchResult[]): string | null {
    const key = compact(name);
    if (key.length < 2) return null;
    const candidates = results.flatMap((result) => {
        const publisher = publisherOf(result.url);
        if (!publisher) return [];
        const label = siteLabel(publisher);
        // linkedin.com is a directory for every company except LinkedIn itself.
        return label === key || !NOT_COMPANY_SITES.has(publisher) ? [{ result, publisher, label }] : [];
    });
    const exact = candidates.find(({ label }) =>
        label === key || NAME_AFFIXES.some((a) => label === `${key}${a}` || label === `${a}${key}`));
    if (exact) return exact.publisher;
    // "Atlassian Service Collection" is a product of atlassian.com: the domain is the leading part of the name.
    // A bare prefix also fits help.com for "Help Scout", so the page must name the product itself.
    const named = name.toLowerCase();
    const parent = candidates.find(({ result, label }) =>
        label.length >= 4 && key.startsWith(label) && `${result.title} ${result.snippet}`.toLowerCase().includes(named));
    return parent?.publisher ?? null;
}

export async function discoverCompetitors(
    request: DiscoveryRequest,
    search: GuardedSearch,
    readNames: (sources: SourceText[]) => Promise<CompetitorRead[]>,
): Promise<DiscoveryResult> {
    const queries = discoveryQueries(request);
    const results: SearchResult[] = [];
    for (const query of queries) results.push(...await search(query, "general"));
    const sources = toSourceTexts(dedupeByUrl(results));

    const { reads, failedBatches } = await readInBatches(sources, readNames);
    const { competitors, rejected } = rankNames(reads, sources, request);
    for (const competitor of competitors) {
        competitor.domain = pickDomain(competitor.name, await search(`"${competitor.name}" official site`, "general"));
    }
    return { competitors: mergeSameProduct(competitors), queries, rejectedNames: rejected, failedBatches };
}

/** Throws only when no batch could be read. */
async function readInBatches(
    sources: SourceText[], readNames: (sources: SourceText[]) => Promise<CompetitorRead[]>,
): Promise<{ reads: CompetitorRead[]; failedBatches: number }> {
    const batches = Array.from({ length: Math.ceil(sources.length / SOURCES_PER_READ) }, (_, i) => sources.slice(i * SOURCES_PER_READ, (i + 1) * SOURCES_PER_READ));
    const settled = await Promise.allSettled(batches.map((batch) => readNames(batch)));
    const failures = settled.filter((s) => s.status === "rejected");
    if (batches.length > 0 && failures.length === batches.length) throw failures[0]!.reason;
    return { reads: settled.flatMap((s) => (s.status === "fulfilled" ? s.value : [])), failedBatches: failures.length };
}

/**
 * "Busy" and "BUSY Accounting" on busy.in are one product named two ways. Entries merge only when they share a
 * domain AND one name extends the other, so "Zoho Books" and "Zoho Desk" (both zoho.com) stay separate products.
 * The earlier entry wins: seeds come first, then discovered names by evidence.
 */
export function mergeSameProduct(competitors: CompetitorRecord[]): CompetitorRecord[] {
    const kept: CompetitorRecord[] = [];
    for (const competitor of competitors) {
        const key = compact(competitor.name);
        const same = kept.find((k) => k.domain !== null && k.domain === competitor.domain
            && (key.startsWith(compact(k.name)) || compact(k.name).startsWith(key)));
        if (!same) {
            kept.push({ ...competitor, evidence: [...competitor.evidence] });
            continue;
        }
        same.mentions = Math.max(same.mentions, competitor.mentions);
        same.evidence = [...same.evidence, ...competitor.evidence].slice(0, 2);
    }
    return kept;
}

export function dedupeByUrl(results: SearchResult[]): SearchResult[] {
    const seen = new Set<string>();
    return results.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
}
