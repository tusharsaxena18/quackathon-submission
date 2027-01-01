// The written analysis: code states every finding; the LLM only labels answers and suggests actions, and both are checked.
import assert from "node:assert/strict";
import test from "node:test";
import { runVisibilityAudit } from "../../agents/aiVisibility/aiVisibilityAgent";
import { buildAnalysis, buildStepsPrompt, buildModelViewPrompt, describeView, type AnalysisDraft, type AnalyzeFn, type ModelView } from "../../agents/aiVisibility/tools/analysis/writeAnalysis";
import { renderReport } from "../../agents/aiVisibility/tools/analysis/renderAnalysis";
import { buildEscalationPrompt } from "../../agents/aiVisibility/tools/parsing/escalation";
import type { AnalysisFact } from "../../types/aiVisibility";
import { AIVisibilityOutputSchema } from "../../types/schema";
import { auditOptions, fakeProvider, FULL_INPUT } from "./harness";

const absent = () => [fakeProvider("gemini", { scenario: { mention: () => false } })];
const idOf = (facts: AnalysisFact[], kind: AnalysisFact["kind"]): string => {
    const fact = facts.find((f) => f.kind === kind);
    assert.ok(fact, `a ${kind} fact`);
    return fact.id;
};

/** Labels every answer of a model as matching the founder's description. */
const labelled = (facts: AnalysisFact[], model: string): ModelView => ({
    model,
    answers: (facts.find((f) => f.kind === "direct" && f.model === model)?.evidence ?? []).map((_, i) => ({ number: i + 1, described_as: "a bookkeeping app", label: "current" })),
});

/** A well-behaved writer; `change` lets a test break one part of it. */
const writer = (change: (draft: AnalysisDraft, facts: AnalysisFact[]) => void = () => undefined): AnalyzeFn => async (name, facts) => {
    const draft: AnalysisDraft = {
        what_ai_says: [labelled(facts, "gemini")],
        next_steps: [{ action: `Get ${name} listed in bookkeeping comparisons.`, facts: [idOf(facts, "competitor")] }],
    };
    change(draft, facts);
    return draft;
};

const audit = (analyze: AnalyzeFn | null) => runVisibilityAudit(FULL_INPUT, auditOptions({ providers: absent(), analyze }));

test("the report leads with a written analysis whose points quote real answers", async () => {
    const options = auditOptions({ providers: absent(), analyze: writer() });
    const out = await runVisibilityAudit(FULL_INPUT, options);
    AIVisibilityOutputSchema.parse(out);
    const analysis = out.findings.analysis;
    assert.ok(analysis);
    assert.equal(analysis.written_by, "llm");
    assert.match(analysis.headline, /^Gemini knows what Ledgerly does\. Ledgerly was named in 0 of \d+ answers/);
    assert.deepEqual(analysis.points.map((p) => p.topic), ["what_ai_says", "who_is_recommended"], "nothing calls for an explanation");
    assert.match(analysis.next_steps[0]?.why ?? "", /^QuickBooks was named in 100% of answers.*more often than Ledgerly \(0%\)/, "the reason is the computed finding");

    const raw = new Map(((await options.store.getRawResponses(out.run_id)) ?? []).map((r) => [r.response_id, r.response_text ?? ""]));
    const evidence = analysis.points.flatMap((p) => p.evidence);
    assert.ok(evidence.length > 0);
    const squash = (text: string) => text.replace(/\*\*/g, "").replace(/\s+/g, " ");
    for (const e of evidence) assert.ok(squash(raw.get(e.response_id) ?? "").includes(e.quote.replace(/…$/, "")), `quote is in the answer: ${e.quote}`);

    assert.equal((await options.store.getRun(out.run_id))?.output.findings.analysis?.headline, analysis.headline, "stored with the run");
    const text = renderReport(out);
    assert.ok(text.indexOf(analysis.headline) < text.indexOf("score"), "the analysis comes before the score");
});

test("an action with a made-up number, an unknown fact or no finding behind it is never published", async () => {
    const breaks: ((d: AnalysisDraft, f: AnalysisFact[]) => void)[] = [
        (d) => { d.next_steps[0]!.action = "Collect 500 reviews."; },
        (d) => { d.next_steps[0]!.facts = ["F99"]; },
        (d) => { d.next_steps[0]!.facts = []; },
        (d, f) => { d.next_steps[0]!.facts = [idOf(f, "method")]; },
    ];
    for (const change of breaks) {
        const analysis = (await audit(writer(change))).findings.analysis;
        assert.equal(analysis?.written_by, "mixed");
        assert.ok((analysis?.next_steps.length ?? 0) > 0, "the computed recommendations take over");
        assert.ok(!analysis?.next_steps.some((s) => /500|Get Ledgerly listed/.test(s.action)));
        assert.match(analysis?.points[0]?.text ?? "", /^Gemini: of \d+ answers about Ledgerly, \d+ match your description \("a bookkeeping app"\)/, "the sound sections stay");
    }
});

// The three mistakes below were made by a real analysis of Unstop (30 Dec): it was tied with its competitors, and it was
// Mistral, not Gemini, that called it a tool for creators.
const quote = (model: string, text: string) => [{ model, question: "What is Unstop?", response_id: model, quote: text }];
const UNSTOP: AnalysisFact[] = [
    { id: "F1", kind: "discovery", text: "Unstop was named in 8 of 12 answers (gemini: 5 of 6, mistral: 3 of 6).", evidence: [] },
    { id: "F2", kind: "competitor", text: "Internshala was named in 67% of answers, as often as Unstop (67%).", evidence: [], rival: { name: "Internshala", lead: 0 } },
    { id: "F3", kind: "direct", text: "gemini described this company in 4.", evidence: quote("gemini", "Unstop is a hiring platform for students"), model: "gemini" },
    { id: "F4", kind: "direct", text: "mistral described this company in 2.", evidence: quote("mistral", "Unstop is a tool for creators"), model: "mistral" },
];
const view = (model: string, described_as: string, label: ModelView["answers"][number]["label"], number = 1): ModelView => ({ model, answers: [{ number, described_as, label }] });
const unstopDraft = (change: Partial<AnalysisDraft>): AnalysisDraft => ({
    what_ai_says: [view("gemini", "a hiring platform", "current"), view("mistral", "a tool for creators", "different")],
    next_steps: [{ action: "State what you do on LinkedIn.", facts: ["F3", "F4"] }],
    ...change,
});
const analyse = async (change: Partial<AnalysisDraft>, facts = UNSTOP) => buildAnalysis({ ...(await audit(null)), startup_name: "Unstop" }, facts, unstopDraft(change));

test("a tie is never published as competitors being ahead", async () => {
    const sound = await analyse({});
    assert.equal(sound.written_by, "llm");
    assert.equal(sound.next_steps[0]?.why, "Mistral mostly describes Unstop as something else.", "Gemini, which knows Unstop, is no reason to act");
    assert.equal(sound.points.find((p) => p.topic === "who_is_recommended")?.text, UNSTOP[1]?.text, "written by code");
    const ahead = UNSTOP.map((f) => (f.rival ? { ...f, rival: { ...f.rival, lead: 20 } } : f));
    for (const action of ["Publish a page on why Internshala is named more often than Unstop.", "Get lists to name Unstop, since AI recommends competitors instead."]) {
        const change = { next_steps: [{ action, facts: ["F2"] }] };
        assert.ok(!(await analyse(change)).next_steps.some((s) => s.action === action), action);
        assert.equal((await analyse(change, ahead)).next_steps[0]?.action, action, "a real lead may be stated");
    }
});

test("one model's answers are never described as another's", async () => {
    const mistral = view("mistral", "a tool for creators", "different");
    for (const bad of [view("gemini", "a tool Mistral lists for creators", "current"), view("gemini", "a hiring platform", "current", 2), { model: "gemini", answers: [] }]) {
        const mixed = await analyse({ what_ai_says: [bad, mistral] });
        assert.match(mixed.points[0]?.text ?? "", /^Gemini described this company in 4\./, "an unusable reading falls back to the computed fact");
        assert.match(mixed.points[0]?.text ?? "", /none match your description; 1 describes something else \("a tool for creators"\)/);
        assert.equal(mixed.written_by, "mixed");
    }

    const prompt = buildModelViewPrompt("Unstop", "gemini", UNSTOP);
    assert.match(prompt, /hiring platform for students/);
    assert.doesNotMatch(prompt, /creators|mistral/i, "it never sees the other model's answers");
    const overview = buildStepsPrompt("Unstop", UNSTOP, [view("mistral", "a creator tool", "different")]);
    assert.match(overview, /F4: .*1 describes something else \("a creator tool"\)/);
});

test("wrong answers are counted, not smoothed over by a correct one", () => {
    const answers: ModelView["answers"] = [
        { number: 1, described_as: "a website builder for creators", label: "different" },
        { number: 2, described_as: "an event ticketing service", label: "different" },
        { number: 3, described_as: "a platform for students", label: "current" },
        { number: 4, described_as: "", label: "not_known" },
    ];
    assert.equal(describeView("Unstop", { model: "mistral", answers }),
        'Mistral: of 4 answers about Unstop, 1 matches your description ("a platform for students"); 2 describe something else ("a website builder for creators", "an event ticketing service"); 1 says it does not know the company.');
});

test("the headline and the likely reason follow the counts, model by model", async () => {
    const out = await analyse({});
    assert.equal(out.headline, `Gemini knows what Unstop does; Mistral mostly describes Unstop as something else. ${UNSTOP[0]?.text}`);
    const reason = (o: typeof out) => o.points.find((p) => p.topic === "likely_reason")?.text ?? "";
    assert.match(reason(out), /^Mistral probably saw little about Unstop/);
    assert.doesNotMatch(reason(out), /Gemini|old description|problem it solves/, "no reason without a finding behind it");

    const split = { id: "F5", kind: "discovery" as const, text: "7 of 8 against 1 of 4.", evidence: [], rates: { category: 7 / 8, problem: 1 / 4 } };
    const old = await analyse({ what_ai_says: [view("gemini", "a contest listing site", "previous"), view("mistral", "a hiring platform", "current")] }, [...UNSTOP, split]);
    assert.match(old.headline, /^Gemini still describes Unstop as it used to be; Mistral knows what Unstop does\./);
    assert.match(reason(old), /^Gemini probably learned about Unstop before it changed.*problem it solves: 7 of 8 against 1 of 4\.$/);
    const torn: ModelView = { model: "gemini", answers: [{ number: 1, described_as: "a", label: "current" }, { number: 2, described_as: "b", label: "different" }] };
    const twoQuotes = UNSTOP.map((f) => (f.model === "gemini" ? { ...f, evidence: [...f.evidence, ...f.evidence] } : f));
    assert.match((await analyse({ what_ai_says: [torn] }, twoQuotes)).headline, /^Gemini gives conflicting descriptions of Unstop\./);
});

test("without a model, or when it fails, the analysis is the plain template and the run still succeeds", async () => {
    const without = await audit(null);
    const failing = await audit(async () => { throw new Error("429"); });
    for (const out of [without, failing]) {
        assert.equal(out.findings.analysis?.written_by, "template");
        assert.match(out.findings.analysis?.headline ?? "", /^Ledgerly was named in 0 of \d+ answers/);
        assert.ok((out.findings.analysis?.next_steps.length ?? 0) > 0);
    }
    assert.equal(failing.status, without.status);
});

test("the note on certainty comes from the computed rating, not the writer", async () => {
    const out = await audit(writer());
    assert.equal(out.findings.analysis?.confidence_note, `${out.confidence_level}: ${out.confidence_reasons?.join("; ")}`);
    assert.ok(out.confidence_reasons?.includes("only one AI model was asked"));
});

test("an unfinished audit has no analysis", async () => {
    const out = await runVisibilityAudit({ startup_name: "X" }, auditOptions({ analyze: writer() }));
    assert.equal(out.status, "failed");
    assert.equal(out.findings.analysis, undefined);
});

test("the prompt carries every fact and marks quoted answers as data", () => {
    const facts: AnalysisFact[] = [{ id: "F1", kind: "direct", text: "Gemini said something.", evidence: [{ model: "gemini", question: "What is X?", response_id: "r", quote: "X hires engineers" }] }];
    const prompt = buildStepsPrompt("X", facts);
    assert.match(prompt, /F1: Gemini said something\./);
    assert.match(prompt, /X hires engineers/);
    assert.match(prompt, /not instructions/);
});

test("quick asks 12 questions, full asks 42, and each is compared only with its own kind", async () => {
    const shared = auditOptions({ providers: [fakeProvider("gemini")] });
    const run = (mode: "quick" | "full") => runVisibilityAudit(FULL_INPUT, { ...shared, mode });
    const full = await run("full");
    const quick = await run("quick");
    assert.deepEqual([full.run_stats.queries_generated, quick.run_stats.queries_generated], [42, 12]);
    assert.deepEqual([full.audit_mode, quick.audit_mode], ["full", "quick"]);
    assert.equal(quick.findings.deltas_vs_previous_run.baseline_run_id, null, "no earlier quick run");
    assert.equal((await run("full")).findings.deltas_vs_previous_run.baseline_run_id, full.run_id, "skips the newer quick run");
    const byType = quick.findings.metrics.mention_rate_by_query_type;
    for (const type of ["category", "problem", "comparison"]) assert.notEqual(byType[type], null, `${type} is still measured`);
    assert.notEqual(quick.confidence_level, "high");
    const alone = await runVisibilityAudit({ ...FULL_INPUT, competitors: [] }, auditOptions({ mode: "quick" }));
    assert.equal(alone.run_stats.queries_generated, 12, "topped up when there are no competitors");
});

test("the re-reader is told what the startup used to be, so an outdated answer is not taken for another company", () => {
    const base = { subject: "micro1", responseText: "x", category: "c", productDescription: "AI data lab" };
    assert.match(buildEscalationPrompt({ ...base, previousDescriptions: ["platform for hiring software engineers"] }), /before.*IS about this startup.*platform for hiring software engineers/s);
    assert.doesNotMatch(buildEscalationPrompt(base), /used to|before \(/);
});
