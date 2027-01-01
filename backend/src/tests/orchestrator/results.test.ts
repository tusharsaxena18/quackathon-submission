// Merging, conflicts and the outcome wording.
import assert from "node:assert/strict";
import test from "node:test";
import { findConflicts, normalizeFiscalPeriod } from "../../agents/orchestrator/conflicts";
import { joinSameFindings } from "../../agents/orchestrator/dedupe";
import { usesOnlyKnownNumbers, writeOutcome } from "../../agents/orchestrator/outcome";
import { buildReport, mergeFindings } from "../../agents/orchestrator/results";
import type { AgentName, AgentResult, AgentRun, MergedFinding, RevenueClaim } from "../../types/orchestrator";
import { agentResult } from "./harness";

const revenue = (value: number, extra: Partial<RevenueClaim> = {}): RevenueClaim => ({ value, currency: "INR", period: "FY25", source: "page 5", strength: "pitch_deck", ...extra });
const pair = (a: RevenueClaim, b: RevenueClaim) => findConflicts([agentResult("traction", { comparable: { revenue: [a] } }), agentResult("financial_forensics", { comparable: { revenue: [b] } })]);

test("fiscal periods in different notations match", () => {
    for (const p of ["FY25", "FY 2025", "fy_2025", "2025", "FY2024-25", "FY24/25"]) assert.equal(normalizeFiscalPeriod(p), "FY2025", p);
    for (const p of ["Q2 2025", "Year_1 plan", "last year"]) assert.equal(normalizeFiscalPeriod(p), null, p);
});

test("revenue: equal or rounded figures agree, equal sources stay unresolved, a stronger source wins", () => {
    assert.deepEqual(pair(revenue(1_000_000), revenue(1_005_000, { period: "fy_2025" })), []);
    const open = pair(revenue(1_000_000), revenue(2_000_000));
    assert.equal(open[0]?.status, "unresolved");
    const settled = pair(revenue(1_000_000), revenue(2_000_000, { strength: "financial_document" }));
    assert.equal(settled[0]?.status, "resolved");
    assert.match(settled[0]!.resolution, /INR 2,000,000 \(FY25\) from financial_forensics/);
    assert.equal(settled[0]!.values.length, 2, "both values are still shown");
});

test("revenue for another period or currency is not compared", () => {
    assert.equal(pair(revenue(1), revenue(2, { period: "FY24" }))[0]?.status, "not_comparable");
    assert.equal(pair(revenue(1), revenue(2, { currency: "USD" }))[0]?.status, "not_comparable");
    assert.deepEqual(findConflicts([agentResult("traction", { comparable: { revenue: [revenue(1)] } })]), [], "one agent cannot disagree with itself");
});

test("competitor lists are compared by name, ignoring spelling", () => {
    const lists = (a: string[], b: string[]) => findConflicts([agentResult("market_intelligence", { comparable: { competitors: a } }), agentResult("ai_visibility", { comparable: { competitors: b } })]);
    assert.deepEqual(lists(["Hacker Earth", "Naukri.com"], ["HackerEarth", "naukri"]), []);
    assert.match(lists(["Zoho", "Tally"], ["Zoho"])[0]!.resolution, /only market_intelligence: Tally/);
});

test("the same finding from two agents is merged, keeping both sources and the higher severity", () => {
    const merged = mergeFindings([
        agentResult("traction", { findings: [{ severity: "info", text: "Other", sources: ["x"] }, { severity: "info", text: "Revenue fell.", sources: ["a"] }] }),
        agentResult("business_model", { findings: [{ severity: "critical", text: "revenue fell", sources: ["b"] }] }),
    ]);
    assert.deepEqual(merged[0], { severity: "critical", text: "Revenue fell.", sources: ["a", "b"], agents: ["traction", "business_model"] });
    assert.equal(merged.length, 2);
});

const finding = (agent: AgentName, text: string, severity: "info" | "warning" = "info"): MergedFinding => ({ severity, text, sources: [`${agent} source`], agents: [agent] });

test("the same fact in different words is joined, and the other wording is kept", async () => {
    const findings = [finding("business_model", "Runway is 6 months", "warning"), finding("traction", "Traffic is low"), finding("financial_forensics", "Cash lasts 6 months")];
    const joined = await joinSameFindings(findings, async () => [[2, 0]]);
    assert.deepEqual(joined, [
        { severity: "warning", text: "Runway is 6 months", sources: ["business_model source", "financial_forensics source"], agents: ["business_model", "financial_forensics"],
            also_reported_as: [{ agents: ["financial_forensics"], text: "Cash lasts 6 months" }] },
        findings[1],
    ]);
});

test("a proposed match is refused when the numbers differ, the agent is the same or the index is unknown", async () => {
    const findings = [finding("business_model", "Runway is 6 months"), finding("financial_forensics", "Runway is 9 months"), finding("business_model", "Cash lasts 6 months")];
    assert.deepEqual(await joinSameFindings(findings, async () => [[0, 1], [0, 2], [0, 99]]), findings);
});

test("a failed match call, or a single agent, leaves the findings as they are", async () => {
    const findings = [finding("business_model", "a"), finding("traction", "b")];
    assert.deepEqual(await joinSameFindings(findings, async () => { throw new Error("quota"); }), findings);
    assert.deepEqual(await joinSameFindings([findings[0]!], async () => assert.fail("nothing to compare")), [findings[0]]);
});

test("the next step names the top warning when nothing else needs a decision", () => {
    const nextStep = (findings: AgentResult["findings"]) => {
        const result = agentResult("traction", { findings });
        const run: AgentRun = { agent: "traction", stage: 1, status: "success", attempts: 1, timed_out: false, started_at: "", duration_ms: 1, reason: null, result, input: null, raw_output: null };
        const plan = { stages: [{ stage: 1, mode: "sequential" as const, agents: ["traction" as const] }], skipped: [], added: [], warnings: [] };
        return buildReport({ runId: "r", startupName: "Acme", plan, runs: [run], requested: true }).decisions.next_step;
    };
    assert.equal(nextStep([{ severity: "warning", text: "Traffic claim is implausible", sources: ["x"] }]), "Check this first: Traffic claim is implausible");
    assert.equal(nextStep([]), "Review the results; nothing needs a decision.");
});

const report = () => {
    const result = agentResult("founder_dna", { summary: "2 of 3 claims were confirmed." });
    const run: AgentRun = { agent: "founder_dna", stage: 1, status: "success", attempts: 1, timed_out: false, started_at: "", duration_ms: 1, reason: null, result, input: null, raw_output: null };
    const plan = { stages: [{ stage: 1, mode: "sequential" as const, agents: ["founder_dna" as const] }], skipped: [], added: [], warnings: [] };
    return { base: buildReport({ runId: "r", startupName: "Acme", plan, runs: [run], requested: true }), results: [result] };
};

test("the LLM may word the outcome, but not add numbers, and code states the coverage", async () => {
    const { base, results } = report();
    const good = await writeOutcome(base, results, "Are the founders credible?", async () => "Most claims hold up: 2 of 3 were confirmed.");
    assert.deepEqual(good, { outcome: "Most claims hold up: 2 of 3 were confirmed. 1 of 1 agents returned results.", outcome_written_by: "llm" });
    for (const write of [async () => "They have 15 years of experience.", async () => { throw new Error("offline"); }, null]) {
        const fallback = await writeOutcome(base, results, undefined, write);
        assert.deepEqual(fallback, { outcome: "2 of 3 claims were confirmed. 1 of 1 agents returned results.", outcome_written_by: "template" });
    }
});

test("numbers are compared by value, not by formatting", () => {
    assert.ok(usesOnlyKnownNumbers("about 1200000", "INR 1,200,000"));
    assert.ok(!usesOnlyKnownNumbers("about 12", "INR 1,200,000"));
});
