// The facts a written analysis may rest on, computed from the finished report and the stored answers. Every quote is cut
// from a real answer here, by code, so the writer (an LLM or the template) can only cite evidence and never invent it.
import { DISCOVERY_QUERY_TYPES, type AnalysisEvidence, type AnalysisFact, type NormalizedGroundTruth, type ParsedResponse, type RawResponse } from "../../../../types/aiVisibility";
import type { AIVisibilityOutput } from "../../../../types/schema";
import { normalizeWhitespace } from "../text";

export interface FactInput {
    output: AIVisibilityOutput;
    raw: RawResponse[];
    parsed: ParsedResponse[];
    groundTruth: NormalizedGroundTruth;
}

const QUOTE_CHARS = 280;
const MAX_QUOTES = 2;
/** Every direct answer is labelled by the writer, so all of them are kept (a full audit asks eight). */
const MAX_DIRECT_QUOTES = 8;
const MAX_PER_KIND = 3;

const pct = (value: number): string => `${Math.round(value * 100)}%`;
/** Markdown emphasis and headings are noise in a quote; the words are unchanged. */
const plain = (text: string): string => normalizeWhitespace(text.replace(/\*\*|__|^#+\s*/gm, ""));

function clip(text: string): string {
    if (text.length <= QUOTE_CHARS) return text;
    const cut = text.slice(0, QUOTE_CHARS);
    return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1))}…`;
}

/** The line of an answer that names `term`, or null when it is not there. */
function lineNaming(text: string, term: string): string | null {
    const line = text.split("\n").find((l) => l.toLowerCase().includes(term.toLowerCase()));
    return line ? clip(plain(line)) : null;
}

const asEvidence = (r: RawResponse, quote: string): AnalysisEvidence => ({ model: r.provider, question: r.query_text, response_id: r.response_id, quote });

function quotesNaming(answers: RawResponse[], term: string): AnalysisEvidence[] {
    const found: AnalysisEvidence[] = [];
    for (const answer of answers) {
        const quote = lineNaming(answer.response_text ?? "", term);
        // One quote per model first, so a single talkative model does not supply all the evidence.
        if (quote && !found.some((f) => f.model === answer.provider)) found.push(asEvidence(answer, quote));
        if (found.length === MAX_QUOTES) break;
    }
    return found;
}

/** Who is ahead is worked out here, so the writer never has to compare two percentages itself. */
function comparedWith(name: string, theirs: number, ours: number | null): { lead: number | null; text: string } {
    if (ours === null) return { lead: null, text: "" };
    const lead = Math.round((theirs - ours) * 100);
    const order = lead === 0 ? "as often as" : lead > 0 ? "more often than" : "less often than";
    return { lead, text: `, ${order} ${name} (${pct(ours)})` };
}

export function collectFacts({ output, raw, parsed, groundTruth }: FactInput): AnalysisFact[] {
    const facts: AnalysisFact[] = [];
    const add = (kind: AnalysisFact["kind"], text: string, evidence: AnalysisEvidence[] = [], about: Pick<AnalysisFact, "model" | "rival" | "rates"> = {}): void => {
        facts.push({ id: `F${facts.length + 1}`, kind, text, evidence, ...about });
    };
    const name = output.startup_name;
    const answered = raw.filter((r) => r.status === "success");
    const byId = new Map(answered.map((r) => [r.response_id, r]));
    const models = output.run_stats.models_queried;

    const discovery = parsed.filter((p) => DISCOVERY_QUERY_TYPES.includes(p.query_type) && p.mentioned !== null);
    const discoveryAnswers = answered.filter((r) => DISCOVERY_QUERY_TYPES.includes(r.query_type));
    if (discovery.length > 0) {
        const count = (rows: ParsedResponse[]): string => `${rows.filter((p) => p.mentioned).length} of ${rows.length}`;
        const perModel = models.map((m) => [m, discovery.filter((p) => p.provider === m)] as const).filter(([, rows]) => rows.length > 0);
        const mentioning = discovery.filter((p) => p.mentioned).flatMap((p) => byId.get(p.response_id) ?? []);
        add("discovery", `${name} was named in ${count(discovery)} answers to general questions that do not name it (${perModel.map(([m, rows]) => `${m}: ${count(rows)}`).join(", ")}).`, quotesNaming(mentioning, name));
        const [category, problem] = (["category", "problem"] as const).map((type) => discovery.filter((p) => p.query_type === type));
        if (category?.length && problem?.length) {
            add("discovery", `${name} was named in ${count(category)} answers to questions asking for products in its category, and in ${count(problem)} answers to questions that only describe the problem it solves.`, [], {
                rates: { category: category.filter((p) => p.mentioned).length / category.length, problem: problem.filter((p) => p.mentioned).length / problem.length },
            });
        }
    }

    for (const rival of output.findings.competitive_gap.slice(0, MAX_PER_KIND)) {
        if (rival.their_mention_rate === null) continue;
        const { lead, text } = comparedWith(name, rival.their_mention_rate, rival.our_mention_rate);
        add("competitor", `${rival.competitor} was named in ${pct(rival.their_mention_rate)} of answers to general questions${text}.`,
            quotesNaming(discoveryAnswers, rival.competitor), { rival: { name: rival.competitor, lead } });
    }

    for (const model of models) {
        const direct = parsed.filter((p) => p.provider === model && p.query_type === "direct");
        if (direct.length === 0) continue;
        const matched = direct.filter((p) => p.mentioned === true).length;
        const other = direct.filter((p) => p.mentioned === false).length;
        const quotes = direct.flatMap((p) => byId.get(p.response_id) ?? []).slice(0, MAX_DIRECT_QUOTES).map((r) => asEvidence(r, clip(plain(r.response_text ?? ""))));
        add("direct", `Asked about ${name} by name ${direct.length} times, ${model} described this company in ${matched}, something else (or said it does not know it) in ${other}, and was unclear in ${direct.length - matched - other}.`, quotes, { model });
    }

    if (groundTruth.product_description) add("truth", `The founder describes ${name} today as: ${groundTruth.product_description}`);
    if (groundTruth.previous_names_or_taglines.length > 0) add("truth", `${name} was previously described as: ${groundTruth.previous_names_or_taglines.join("; ")}`);

    for (const flag of output.findings.knowledge_cutoff_flags.slice(0, MAX_PER_KIND)) {
        add("outdated", `${flag.model} gives an outdated ${flag.field.replace(/_/g, " ")}: "${flag.stale_value}" (now: "${flag.current_value}").`, [], { model: flag.model });
    }
    for (const wrong of output.findings.accuracy_diff.filter((e) => e.verdict === "incorrect").slice(0, MAX_PER_KIND)) {
        const source = byId.get(wrong.response_id);
        add("incorrect", `${wrong.model} states ${wrong.field.replace(/_/g, " ")} as "${wrong.claimed ?? ""}", which does not match the founder's "${wrong.truth ?? ""}".`,
            source && wrong.evidence_quote ? [asEvidence(source, clip(plain(wrong.evidence_quote)))] : [], { model: wrong.model });
    }
    for (const issue of output.findings.consistency_issues.slice(0, MAX_PER_KIND)) {
        add("surfaces", `${issue.surface} says ${issue.field.replace(/_/g, " ")} is "${issue.value}", but ${issue.conflicts_with} says "${issue.conflicting_value}".`);
    }

    const deltas = output.findings.deltas_vs_previous_run;
    const mentionDelta = deltas.by_dimension.mention_rate;
    if (deltas.baseline_run_id && typeof mentionDelta === "number") {
        add("change", `Since the previous comparable audit, ${name}'s share of general answers changed by ${Math.round(mentionDelta * 100)} percentage points.`);
    }

    if (!models.includes("gemini_grounded")) add("method", "The models answered from their training data, without searching the web, so recent changes may be missing from what they know.");
    if (parsed.some((p) => p.query_type === "comparison")) {
        add("method", `Comparison questions name ${name} and hint at what it does, so praise in those answers does not show that a model knows ${name}.`);
    }
    return facts;
}
