// Each adapter's input is valid for its agent, and outputs are mapped without inventing anything.
import assert from "node:assert/strict";
import test from "node:test";
import { ADAPTERS } from "../../agents/orchestrator/adapters";
import { InvalidAgentInputError } from "../../agents/orchestrator/adapters/adapter";
import { toFinancialForensicsResult } from "../../agents/orchestrator/adapters/financialForensics";
import { toTractionResult } from "../../agents/orchestrator/adapters/traction";
import { runBusinessModelAgent } from "../../agents/businessModel/businessModelAgent";
import { toBusinessModelResult } from "../../agents/orchestrator/adapters/businessModel";
import { failedOutput as failedForensics } from "../../agents/financialForensics/graph/forensicsGraph";
import { failedOutput as failedFounders } from "../../agents/founderDna/graph/teamGraph";
import { toFounderDnaResult } from "../../agents/orchestrator/adapters/founderDna";
import { AGENT_NAMES, CompanyProfileSchema, OrchestratorRequestSchema, type AgentName } from "../../types/orchestrator";
import type { TractionOutput } from "../../types/traction";
import { InMemoryTraceStore } from "../../agents/businessModel/tools/trace";
import { FULL_PROFILE } from "./harness";
import { toAiVisibilityResult } from "../../agents/orchestrator/adapters/aiVisibility";
import { toMarketIntelligenceResult } from "../../agents/orchestrator/adapters/marketIntelligence";
import { runFounderDnaAgent } from "../../agents/founderDna/founderDnaAgent";
import { failedReport } from "../../agents/aiVisibility/tools/assembleReport";
import { resolveConfig } from "../../agents/aiVisibility/config";
import { MarketIntelligenceOutputSchema } from "../../types/marketIntelligence";
import { JANE_CLAIMS, JANE_PROFILE, PROFILE_URL, janeInput, janePages, janeSearchRules } from "../founderDna/fixtures";
import * as founders from "../founderDna/harness";
import * as forensics from "../financialForensics/harness";

const { profile } = OrchestratorRequestSchema.parse({ profile: { ...FULL_PROFILE, deck_path: "deck.pdf" } });
const context = { handoff: { audit_run_id: "run_1" }, audit_mode: "quick" as const };
const inputOf = (agent: AgentName): Record<string, unknown> => ADAPTERS[agent].prepare(profile, context).input as Record<string, unknown>;

test("a full profile gives every agent valid input", () => {
    for (const agent of AGENT_NAMES) assert.doesNotThrow(() => inputOf(agent), agent);
});

test("facts land in each agent's own fields and format", () => {
    assert.equal(inputOf("traction").domain, "acme.com");
    assert.deepEqual(inputOf("traction").docs, ["deck.pdf"]);
    assert.equal(inputOf("business_model").document, "deck.pdf");
    assert.equal(inputOf("business_model").document_kind, "path");
    const { deck_path: _path, ...noFile } = profile;
    const fromText = ADAPTERS.business_model.prepare({ ...noFile, deck_text: "/etc/private.pdf" }, context).input as Record<string, unknown>;
    assert.equal(fromText.document_kind, "text", "deck text can never name a file");
    assert.deepEqual(inputOf("financial_forensics").files, ["deck.pdf"]);
    assert.equal(inputOf("financial_forensics").category, "saas");
    assert.deepEqual(inputOf("market_intelligence").known_competitors, ["Zoho"]);
    assert.deepEqual(inputOf("ai_visibility_advisor"), { run_id: "run_1", drafts: false });
    // The sources of facts the founder did not give are not made up.
    assert.deepEqual(inputOf("ai_visibility").ground_truth, { website_url: "https://www.acme.com/about" });
});

test("a missing fact is an input error, not a crash", () => {
    const { founders: _founders, ...without } = profile;
    assert.throws(() => ADAPTERS.founder_dna.prepare(without, context), InvalidAgentInputError);
    assert.throws(() => ADAPTERS.ai_visibility_advisor.prepare(profile, { ...context, handoff: {} }), InvalidAgentInputError);
});

const NOTHING: TractionOutput = { revenue: null, traffic: null, appRanking: null, linkedinInsights: null, internetArchive: null, searxng: null, flags: [], errors: [] };
const tractionInput = { company: "Acme", domain: "acme.com", keyword: "invoicing", country: "in", docs: ["deck.pdf"] };

test("traction: status comes from the tools, confidence stays unknown, and a silent failure is still reported", () => {
    const failed = toTractionResult({ ...NOTHING, errors: [{ tool: "searxng", reason: "refused" }] }, tractionInput);
    assert.equal(failed.status, "failed");
    assert.equal(failed.not_verified.length, 6);
    // A tool that returned nothing and gave no error must not look fine.
    assert.ok(failed.not_verified.includes("App ranking: no Google Play app ID provided (play_package)"));
    assert.ok(failed.not_verified.includes("Search position: refused"));

    const partial = toTractionResult({ ...NOTHING, revenue: { value: 100, currency: "INR", period: "FY25", source: "page 3", trust: "claimed" }, flags: ["age_mismatch"] }, tractionInput);
    assert.equal(partial.status, "partial");
    assert.equal(partial.confidence, null);
    assert.equal(partial.findings[0]?.severity, "warning");
    assert.equal(partial.comparable.revenue?.[0]?.strength, "pitch_deck");
});

test("traction: the app rank names the startup's app and how many results were checked", () => {
    const input = { ...tractionInput, playPackage: "com.acme.app" };
    const ranking = { rank: 3, resultsChecked: 29, playPackage: "com.acme.app", keyword: "invoicing", country: "in", checkedAt: "2026-01-01T00:00:00Z", trust: "measured" as const };
    const found = toTractionResult({ ...NOTHING, appRanking: ranking }, input);
    assert.deepEqual(found.findings.map((f) => f.text), ['com.acme.app is number 3 of 29 apps in a Google Play search for "invoicing" (in)']);

    const absent = toTractionResult({ ...NOTHING, appRanking: { ...ranking, rank: null } }, input);
    assert.deepEqual(absent.findings.map((f) => f.text), ['com.acme.app is not among the 29 apps returned by a Google Play search for "invoicing" (in)']);

    const empty = toTractionResult({ ...NOTHING, appRanking: { ...ranking, rank: null, resultsChecked: 0 } }, input);
    assert.deepEqual(empty.findings, []);
    assert.ok(empty.not_verified.includes("App ranking: the search returned no apps"));

    const silent = toTractionResult(NOTHING, input);
    assert.ok(silent.not_verified.includes("App ranking: no result returned"));
});

test("traction: the profile accepts a Google Play app ID and rejects a pasted link", () => {
    const parsed = CompanyProfileSchema.shape.play_package;
    assert.equal(parsed.parse("com.acme.app"), "com.acme.app");
    assert.throws(() => parsed.parse("https://play.google.com/store/apps/details?id=com.acme.app"));
    assert.equal(parsed.parse(undefined), undefined);
});

test("traction: page rank is reported as link authority, never as visits", () => {
    const estimate = { source: "openpagerank" as const, status: "ok" as const, monthsUsed: 0, monthlyVisits: null, pageRank: 6.5, last12Months: [], trust: "measured" as const };
    const result = toTractionResult({ ...NOTHING, traffic: { claimed: 5000, estimate, verdict: "unverifiable", flags: [] } }, tractionInput);
    assert.deepEqual(result.findings.map((f) => f.text), ["Link authority (page rank): 6.5 out of 10"]);
    assert.ok(result.not_verified.some((n) => /monthly visits are unknown/.test(n)));
});

test("failed agents give a failed result with a reason", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    for (const result of [toFinancialForensicsResult(failedForensics("t", "no files", now)), toFounderDnaResult(failedFounders("t", "no input", now))]) {
        assert.equal(result.status, "failed");
        assert.match(result.errors.join(" "), /no files|no input/);
    }
});

test("business model: a real agent output is mapped, with flag levels kept", async () => {
    const result = toBusinessModelResult(await runBusinessModelAgent({}, { traceStore: new InMemoryTraceStore(), ingestionCacheDir: null }));
    assert.equal(result.status, "failed");
    assert.equal(result.findings[0]?.severity, "critical");
    assert.doesNotMatch(result.findings[0]!.text, /^\[/);
});

test("founder DNA: a real agent output becomes sourced findings", async () => {
    const output = await runFounderDnaAgent(janeInput(), founders.options({
        search: new founders.FakeSearch(janeSearchRules()), profile: new founders.FakeProfiles({ [PROFILE_URL]: JANE_PROFILE }), pages: founders.fakePages(janePages()),
        llm: founders.fakeLlm({ claims: JANE_CLAIMS }), traceStore: new InMemoryTraceStore(),
    }));
    const result = toFounderDnaResult(output);
    assert.notEqual(result.status, "failed");
    assert.ok(result.findings.some((f) => /3 of 3 claims confirmed/.test(f.text)));
    assert.ok(result.findings.every((f) => f.sources.length > 0), "every finding names a source");

    const [founder] = output.findings.founders;
    founder!.adverse_news = { status: "not_run", reason: "News search was mostly blocked.", confirmed_hits: [], unconfirmed_count: 0 };
    assert.ok(toFounderDnaResult(output).not_verified.some((n) => /adverse news was not checked\. News search was mostly blocked/.test(n)));
});

test("financial forensics: a deck that contradicts the model is a critical finding, and metrics name their page or formula", async () => {
    const { output } = await forensics.run({
        model: forensics.modelDocument(forensics.defaultModel()), deck: forensics.deckDocument({ arr: "$1.1M", burn: "$61K", runway: "26 months" }), cap: forensics.capTableDocument(),
    });
    const result = toFinancialForensicsResult(output);
    assert.ok(result.findings.some((f) => f.severity === "critical" && f.sources[0]?.startsWith("arr:")));
    const arr = result.findings.find((f) => f.text.startsWith("ARR: "));
    assert.match(arr?.sources[0] ?? "", /calculated: /);
    assert.ok(result.findings.every((f) => f.sources.length > 0));
});

test("financial forensics: only the period's revenue is offered for comparison", async () => {
    const pnl = forensics.pnlDeckDocument(forensics.cleanPnl());
    const { output } = await forensics.run({ deck: pnl });
    const record = { value: 500, status: "stated" as const, document: "pitch_deck" as const, file: "deck.pdf", page: 4, quote: "500", formula: null, source_pages: [4], approximate: false };
    const deck = output.extracted_data!.pitch_deck!;
    deck.figures = [{ field: "revenue", period: "fy_2025", record, from_vision: false }, { field: "cogs", period: "fy_2025", record, from_vision: false }];
    output.extracted_data!.currency = "USD";
    assert.deepEqual(toFinancialForensicsResult(output).comparable.revenue, [{ value: 500, currency: "USD", period: "fy_2025", source: "deck.pdf, page 4", strength: "pitch_deck" }]);
});

test("market intelligence: sizes keep their sources, and the startup is not its own competitor", () => {
    const competitor = (name: string, is_subject: boolean) => ({ name, domain: null, is_subject, position: null, funding_stage: null, traffic_trend: "unknown" as const, evidence: ["Zoho, Tally (https://reviews.example/a_(b))", 'contact_sales: "Book a Demo"'] });
    const figure = { value: 10, normalized_value_usd: 10, scope: "matches" as const, publisher: "A", quote: "q" };
    const result = toMarketIntelligenceResult(MarketIntelligenceOutputSchema.parse({
        agent_name: "market_intelligence", status: "partial", confidence: 0.4, source_type: "inferred", sources_used: ["SearXNG"], raw_trace_id: "mi_1", generated_at: "2026-01-01",
        findings: {
            summary: "s", flags: ["high variance"], limitations: ["no funding data"],
            tam_sam_som: {
                tam: 1000, sam: null, som: null, som_check: null, currency: "USD", methodology: "bottom_up", external_range: null, variance_flag: "high", sanity_check: "no_range", assumptions: [], confidence: 0.4,
                figures: [{ ...figure, role: "comparable", url: "https://used.example" }, { ...figure, role: "excluded", url: "https://unused.example" }],
            },
            competitive_landscape: { category_type: "other", positioning_axes: ["x", "y"], competitors: [competitor("Acme", true), competitor("Zoho", false)], confidence: 0.4 },
            market_timing: { classification: "insufficient_data", signals: [], confidence: 0 },
        },
    }));
    assert.deepEqual(result.comparable.competitors, ["Zoho"]);
    assert.deepEqual(result.findings.find((f) => f.text === "Competitors found: Zoho")?.sources, ["https://reviews.example/a_(b)"], "only the page that named it, not website quotes");
    assert.deepEqual(result.findings.find((f) => f.text === "TAM: USD 1,000")?.sources, ["https://used.example"]);
    assert.ok(!result.findings.some((f) => f.text.startsWith("SAM") || f.text.startsWith("Market timing")), "values it could not find are not shown");
    assert.deepEqual(result.not_verified, ["no funding data"]);
});

test("market intelligence: a broader market is shown as an upper limit only when no size was built, and timing shows its signals", () => {
    const base = (tam: number | null) => MarketIntelligenceOutputSchema.parse({
        agent_name: "market_intelligence", status: "partial", confidence: 0.4, source_type: "inferred", sources_used: [], raw_trace_id: "mi_1", generated_at: "2026-01-01",
        findings: {
            summary: "s", flags: [], limitations: [],
            tam_sam_som: {
                tam, sam: null, som: null, som_check: null, currency: "USD", methodology: "bottom_up", external_range: null, variance_flag: "insufficient_data", sanity_check: "no_range", assumptions: [], confidence: 0.1,
                figures: [[64.93e9, 37.474e9, "2031"], [37.49e9, 37.49e9, "2026"], [90e9, 90e9, "wide"]].map(([value, normalized_value_usd, name]) => ({
                    value, normalized_value_usd, scope: "broader", role: "upper_bound", publisher: "research.example", url: `https://research.example/${name}`, quote: `quote ${name}`,
                })),
            },
            competitive_landscape: { category_type: "other", positioning_axes: ["x", "y"], competitors: [], confidence: 0 },
            market_timing: { classification: "mixed", confidence: 0.3, signals: [
                { name: "search_interest", direction: "down", level: "low", source: "Wikipedia pageviews", detail: "d" },
                { name: "funding_velocity", direction: "up", level: "low", source: "News", detail: "d" },
            ] },
        },
    });
    const { findings } = toMarketIntelligenceResult(base(null));
    assert.deepEqual(findings[0], { severity: "info", sources: ["https://research.example/2026"], text: "Upper limit only, not this startup's market size: a broader market is about USD 37,500,000,000 (research.example: \"quote 2026\")" });
    assert.equal(findings[1]?.text, "Market timing: mixed (search interest down, funding velocity up)");
    assert.ok(!toMarketIntelligenceResult(base(1000)).findings.some((f) => f.text.startsWith("Upper limit")));
});

test("AI visibility: problems with the audit are not findings about the startup", () => {
    const output = { ...failedReport({ runId: "run_1", runTimestamp: "2026-01-01T00:00:00.000Z", startupName: "Acme", reason: "x", config: resolveConfig({}, "quick"), limitations: [] }), status: "partial" as const };
    output.findings = { ...output.findings, flag_details: [
        { code: "provider_partial_failure", severity: "critical", message: "mistral: 12 of 12 calls failed." },
        { code: "inaccurate_claims", severity: "warning", message: "gemini states incorrect founding_year.", evidence_ids: ["resp_1"] },
    ] };
    const result = toAiVisibilityResult(output);
    assert.deepEqual(result.findings, [{ severity: "warning", text: "gemini states incorrect founding_year.", sources: ["resp_1"] }]);
    assert.ok(result.not_verified.includes("mistral: 12 of 12 calls failed."));
    assert.deepEqual(result.handoff, { audit_run_id: "run_1" });
});
