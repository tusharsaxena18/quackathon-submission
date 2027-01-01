import { TractionInputSchema, type TractionInput, type TractionOutput } from "../../../types/traction";
import type { AgentResult, Finding } from "../../../types/orchestrator";
import { runTractionAgent } from "../../traction/tractionAgent";
import { createAdapter, defined, formatNumber, need } from "./adapter";

const FLAG_TEXT: Record<TractionOutput["flags"][number], string> = {
    traffic_mismatch: "Claimed web traffic is far above the independent estimate",
    traffic_implausible: "Claimed web traffic is implausible for a site with no measurable link authority",
    age_mismatch: "The website is much younger than the claimed company age",
};

/**
 * Traction returns no status, summary or confidence. The first two are derived from what each tool returned; confidence
 * stays null, because nothing it reports says how sure it is.
 */
export function toTractionResult(output: TractionOutput, input: TractionInput): AgentResult {
    const findings: Finding[] = [];
    const notVerified: string[] = [];
    const sources: string[] = [];
    const add = (source: string, text: string): void => {
        findings.push({ severity: "info", text, sources: [source] });
        sources.push(source);
    };
    const reasonFor = (tool: string): string => output.errors.find((e) => e.tool === tool)?.reason ?? "no result returned";

    const { revenue, traffic, appRanking, linkedinInsights, internetArchive, searxng } = output;
    if (revenue) add(`pitch deck, ${revenue.source}`, `Claimed revenue: ${revenue.currency} ${formatNumber(revenue.value)} (${revenue.period})`);
    else notVerified.push(`Revenue: ${input.docs?.length ? reasonFor("revenue") : "no document provided"}`);

    const pageRank = traffic?.estimate.pageRank;
    if (typeof pageRank === "number") {
        add("OpenPageRank", `Link authority (page rank): ${formatNumber(pageRank)} out of 10`);
        notVerified.push("Web traffic: page rank measures links, so monthly visits are unknown");
    } else {
        notVerified.push(`Web traffic: ${traffic?.estimate.status === "ok" ? "the site is not in the OpenPageRank index" : traffic?.estimate.reason ?? reasonFor("traffic")}`);
    }

    if (appRanking && appRanking.resultsChecked > 0) {
        const where = `Google Play search for "${appRanking.keyword}" (${appRanking.country})`;
        add("Google Play", appRanking.rank !== null
            ? `${appRanking.playPackage} is number ${appRanking.rank} of ${appRanking.resultsChecked} apps in a ${where}`
            : `${appRanking.playPackage} is not among the ${appRanking.resultsChecked} apps returned by a ${where}`);
    } else {
        notVerified.push(`App ranking: ${appRanking ? "the search returned no apps" : input.playPackage ? reasonFor("appRanking") : "no Google Play app ID provided (play_package)"}`);
    }

    if (linkedinInsights && linkedinInsights.trust !== "claimed") add("LinkedIn", `LinkedIn: ${formatNumber(linkedinInsights.followers)} followers, ${linkedinInsights.employees} employees`);
    else notVerified.push(`LinkedIn: ${linkedinInsights ? "only the founder's claim is available" : reasonFor("linkedinInsights")}`);

    if (internetArchive?.firstSnapshot) add("Internet Archive", `First archived snapshot of the website: ${internetArchive.firstSnapshot}`);
    else notVerified.push(`Website age: ${input.claimed ? (internetArchive ? "no snapshot found" : reasonFor("internetArchive")) : "no founding year claimed, so not checked"}`);

    if (searxng) add("SearXNG", searxng.found ? `Search position for "${searxng.query}": ${searxng.position}` : `Not found in search results for "${searxng.query}"`);
    else notVerified.push(`Search position: ${reasonFor("searxng")}`);

    for (const flag of output.flags) {
        findings.unshift({ severity: "warning", text: FLAG_TEXT[flag], sources: [flag === "age_mismatch" ? "Internet Archive" : "OpenPageRank"] });
    }

    const ran = sources.length;
    const status = ran === 0 ? "failed" : notVerified.length > 0 ? "partial" : "success";
    return {
        agent_name: "traction", status,
        summary: ran === 0 ? "No traction check returned a result." : `${ran} of 6 traction checks returned a result.`,
        findings, confidence: null, sources_used: sources, raw_trace_id: null,
        errors: output.errors.map((e) => `${e.tool}: ${e.reason}`),
        not_verified: notVerified, open_questions: [],
        comparable: revenue ? { revenue: [{ value: revenue.value, currency: revenue.currency, period: revenue.period, source: `pitch deck, ${revenue.source}`, strength: "pitch_deck" }] } : {},
        handoff: {},
    };
}

export const tractionAdapter = createAdapter({
    schema: TractionInputSchema,
    buildInput: (p) => ({
        company: p.startup_name,
        domain: new URL(need(p.website_url, "website_url")).hostname.replace(/^www\./, ""),
        keyword: need(p.search_keyword, "search_keyword"),
        country: need(p.country, "country"),
        ...defined({ playPackage: p.play_package, claimed: p.claimed_traction, docs: p.deck_path ? [p.deck_path] : undefined }),
    }),
    run: (input) => runTractionAgent(input),
    toResult: toTractionResult,
});
