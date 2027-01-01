import { z } from "zod";
import { ApifyClient } from "apify-client";
import { publisherOf } from "../../../services/search/domains";
import type { LinkedInResult } from "../../../types/traction";

const APIFY_TOKEN = process.env.APIFY_TOKEN;
// Using a well-maintained LinkedIn company scraper Actor (no login required)
// https://apify.com/automation-lab/linkedin-company-scraper
const LINKEDIN_ACTOR_ID = "automation-lab/linkedin-company-scraper";

export interface LinkedInInput {
    followers: number;
    employees: string | undefined;
    domain: string;
}

export interface LinkedInError {
    tool: "linkedinInsights";
    reason: string;
}

/** Parse employee range string like "11-50" → { min: 11, max: 50 } */
export function parseEmployeeRange(range: string): { min: number; max: number } | null {
    const match = range.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) return null;

    const min = parseInt(match[1]!, 10);
    const max = match[2] ? parseInt(match[2]!, 10) : min;

    return { min, max };
}

/** Normalize domain to likely LinkedIn company slug */
export function domainToLinkedInSlug(domain: string): string {
    let slug = domain.trim().toLowerCase();
    slug = slug.replace(/^https?:\/\//, "");
    slug = slug.replace(/^www\./, "");
    const slashIndex = slug.indexOf("/");
    if (slashIndex > 0) slug = slug.substring(0, slashIndex);
    // Remove TLD for slug heuristic
    slug = slug.replace(/\.(com|io|co|ai|app|dev|org|net)$/, "");
    return slug;
}

/** The fields read from the Actor's output. */
export interface LinkedInCompany {
    name?: unknown;
    website?: unknown;
    followerCount?: unknown;
    employeeCount?: unknown;
    employeeCountRange?: unknown;
}

export type CompanyScraper = (slug: string) => Promise<LinkedInCompany | null>;

/** Scrape LinkedIn company page via Apify Actor */
const scrapeLinkedInCompany: CompanyScraper = async (slug) => {
    const client = new ApifyClient({ token: APIFY_TOKEN! });
    // Actor input: company slugs or URLs (e.g., "google", "https://www.linkedin.com/company/google/")
    const run = await client.actor(LINKEDIN_ACTOR_ID).call({ companyUrls: [slug] }, {
        timeoutSecs: 120,
        waitSecs: 60,
    });

    if (!run.defaultDatasetId) {
        throw new Error("Actor run completed but no dataset produced");
    }

    const { items } = await client.dataset(run.defaultDatasetId).listItems({ limit: 1 });
    return items[0] ?? null;
};

/** The page is found by guessing its address from the domain, so it only counts when it links back to that domain. */
function ownershipProblem(company: LinkedInCompany, slug: string, domain: string): string | null {
    const page = `linkedin.com/company/${slug}${typeof company.name === "string" ? ` ("${company.name}")` : ""}`;
    if (typeof company.website !== "string" || !company.website.trim()) {
        return `${page} lists no website, so it could not be confirmed as the startup's page`;
    }
    const website = company.website.trim();
    const listed = publisherOf(/^https?:\/\//i.test(website) ? website : `https://${website}`);
    if (listed !== null && listed === publisherOf(`https://${domain}`)) return null;
    return `${page} links to ${listed ?? website}, not ${domain}, so it may belong to another company and was not used`;
}

/**
 * Main entry: scrapes LinkedIn via Apify Actor.
 * Requires APIFY_TOKEN to be set.
 */
export async function getLinkedInInsights(
    input: LinkedInInput,
    scrape: CompanyScraper | null = APIFY_TOKEN ? scrapeLinkedInCompany : null,
): Promise<{ valid: true; data: LinkedInResult } | { valid: false; error: string }> {
    if (!scrape) {
        return { valid: false, error: "APIFY_TOKEN not set — LinkedIn scraping requires Apify token" };
    }

    try {
        const slug = domainToLinkedInSlug(input.domain);
        const company = await scrape(slug);
        if (!company) return { valid: false, error: "No LinkedIn data found for domain" };

        const domain = input.domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
        const problem = ownershipProblem(company, slug, domain);
        if (problem) return { valid: false, error: problem };
        // A missing count is not zero followers.
        if (typeof company.followerCount !== "number") return { valid: false, error: "The LinkedIn page showed no follower count" };

        const employees = typeof company.employeeCountRange === "string" ? company.employeeCountRange
            : typeof company.employeeCount === "number" ? String(company.employeeCount) : "unknown";
        return { valid: true, data: { followers: company.followerCount, employees, trust: "verified" } };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { valid: false, error: `LinkedIn scrape failed: ${msg}` };
    }
}

/** Backward-compat export for existing agent node - now requires APIFY_TOKEN */
export async function validateLinkedInInput(input: LinkedInInput & { domain: string }): Promise<{ valid: true; data: LinkedInResult } | { valid: false; error: string }> {
    return getLinkedInInsights(input);
}