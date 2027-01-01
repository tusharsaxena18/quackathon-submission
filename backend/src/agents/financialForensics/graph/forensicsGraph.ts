// src\agents\financialForensics\graph\forensicsGraph.ts
//   validateInput -> readDocuments -> classifyDocuments --Send per document--> extractDocument
//   -> fillMissing -> calibrate -> modelScenarios -> analyzeBurn -> detectAnomalies -> checkValuation
//   -> score -> assembleOutput -> persistTrace -> END
// A fixed pipeline with no loops (PRD §4). The only branching is on which documents are present; a run with no
// usable input or no financial data goes straight to assembleOutput as "failed".
import path from "path";
import { END, Send, START, StateGraph } from "@langchain/langgraph";
import { traceEvent } from "../../businessModel/tools/trace";
import type { PdfDocument } from "../../../types/pdf";
import {
    FinancialForensicsInputSchema,
    FinancialForensicsOutputSchema,
    type Anomaly,
    type CapTableExtraction,
    type ClassifiedDocument,
    type DeckExtraction,
    type DeckRead,
    type DeckTablesRead,
    type Extraction,
    type FinancialDocType,
    type FinancialForensicsInput,
    type FinancialForensicsOutput,
    type LedgerExtraction,
    type Metric,
    type MetricRecords,
    type ModelExtraction,
    type Tier,
} from "../../../types/financialForensics";
import { benfordCheck, crossDocumentCheck, growthCheck, marginCheck, methodConfidence, roundNumberCheck } from "../tools/anomalies";
import { addRunway } from "../tools/burn";
import { calibrationFlags, latestOperatingMarginPct } from "../tools/calibration";
import { checkClassification, classificationExcerpt, selectDocuments, tierFor } from "../tools/classify";
import { completeness, scoreConfidence } from "../tools/confidence";
import { dcfNorms, runScenarios, type ScenarioStart } from "../tools/dcf";
import { checkCapTableRead, checkDeckRead } from "../tools/extractDocuments";
import { applyLabels, buildLedgerExtraction, descriptionKey, parseLedgerRows } from "../tools/extractLedger";
import { checkModelRead, numbersIn } from "../tools/extractModel";
import { internalConsistency } from "../tools/internalChecks";
import { buildExtractedData, deriveMetrics, type Extractions } from "../tools/fillMissing";
import { askValuation, checkValuation } from "../tools/valuation";
import { renderDocument, round } from "../tools/verify";
import type { ForensicsDeps } from "./deps";
import { ForensicsState, type ForensicsGraphState as State, type ForensicsUpdate as Update } from "./state";

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const DOC_LABEL: Record<FinancialDocType, string> = {
    financial_model: "financial model",
    pitch_deck: "pitch deck",
    ledger_export: "ledger export",
    cap_table: "cap table",
};
// Descriptions per classification call: large enough to keep a ledger to a few calls, small enough to stay reliable.
const LABEL_BATCH = 150;
// Deck pages per table read. One call over a whole deck dropped different tables on each run; a few pages per call
// keeps each answer short. Only pages that print at least DECK_NUMERIC_MIN numbers are sent.
const DECK_TABLE_PAGES = 6;
const DECK_NUMERIC_MIN = 2;
const LEDGER_SAMPLE_PAGES = 2;

export function failedOutput(runId: string, reason: string, now: Date, limitations: string[] = []): FinancialForensicsOutput {
    return FinancialForensicsOutputSchema.parse({
        agent_name: "financial_forensics",
        status: "failed",
        findings: {
            summary: `Financial forensics could not run: ${reason}`,
            scenarios: null,
            valuation_sanity: null,
            anomalies: [],
            data_tier_used: { financial_model: "absent", pitch_deck: "absent", ledger_export: "absent" },
            data_tier: null,
            flags: [],
            limitations: [reason, ...limitations],
        },
        extracted_data: null,
        confidence: 0,
        source_type: "verified",
        sources_used: [],
        raw_trace_id: runId,
        generated_at: now.toISOString(),
    });
}

interface ExtractArg {
    selected: ClassifiedDocument;
}

function extractionsOf(state: State): Extractions {
    const pick = <K extends Extractions[keyof Extractions]>(kind: string) =>
        (state.extractions.find((e) => e.kind === kind)?.data ?? null) as K;
    return {
        model: pick<ModelExtraction | null>("financial_model"),
        deck: pick<DeckExtraction | null>("pitch_deck"),
        ledger: pick<LedgerExtraction | null>("ledger_export"),
        cap: pick<CapTableExtraction | null>("cap_table"),
    };
}

const hasValues = (metrics: MetricRecords): boolean => Object.values(metrics).some((r) => r.value !== null);

/** A document counts toward the tier only if it yielded verified data. */
function presentDocuments(ex: Extractions): Set<FinancialDocType> {
    const present = new Set<FinancialDocType>();
    if (ex.model && (ex.model.actuals.length > 0 || hasValues(ex.model.stated))) present.add("financial_model");
    if (ex.deck && (hasValues(ex.deck.metrics) || ex.deck.tables.length > 0 || ex.deck.figures.length > 0)) present.add("pitch_deck");
    if (ex.ledger && ex.ledger.transactions.length > 0) present.add("ledger_export");
    if (ex.cap && Object.values(ex.cap.values).some((r) => r.value !== null)) present.add("cap_table");
    return present;
}

const TIER_NAMES: Record<Tier, string> = {
    ledger: "ledger tier (model + ledger)",
    model_and_deck: "model + deck tier",
    model_only: "model-only tier",
    ledger_only: "ledger-only tier",
    deck_only: "deck-only tier",
};

export function createForensicsGraph(deps: ForensicsDeps) {
    const { config } = deps;

    const validateInput = async (state: State): Promise<Update> => {
        const parsed = FinancialForensicsInputSchema.safeParse(state.rawInput);
        if (!parsed.success) {
            const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
            return { fatalError: `Invalid input: ${issues}` };
        }
        return { input: parsed.data, trace: [traceEvent("input", "Input validated", { files: parsed.data.files.map((f) => path.basename(f)) })] };
    };

    const readDocuments = async (state: State): Promise<Update> => {
        const input = state.input!;
        const results = await Promise.allSettled(input.files.map((f) => deps.readPdf(path.resolve(f))));
        const docs = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        const limitations = results.flatMap((r, i) => (r.status === "rejected" ? [`${path.basename(input.files[i]!)} could not be read: ${errorMessage(r.reason)}`] : []));
        const trace = docs.map((d) => traceEvent("read", `Read ${d.file}`, { pages: d.page_count, text_layer: d.text_layer, vision: d.vision, notes: d.notes }));
        if (docs.length === 0) return { fatalError: "None of the files could be read as a PDF.", limitations, trace };
        return { docs, limitations, trace };
    };

    const classifyDocuments = async (state: State): Promise<Update> => {
        const limitations: string[] = [];
        const classified: ClassifiedDocument[] = [];
        for (const doc of state.docs) {
            try {
                classified.push(checkClassification(doc, await deps.llm.classify(doc.file, classificationExcerpt(doc))));
            } catch (err) {
                limitations.push(`${doc.file} could not be classified (${errorMessage(err)}) and was not used.`);
            }
        }
        const { selected, notes } = selectDocuments(classified);
        const trace = [traceEvent("classify", "Documents classified", {
            documents: classified.map((c) => ({ file: c.doc.file, type: c.doc_type, evidence: c.evidence })),
        })];
        if (!selected.some((s) => s.doc_type !== "cap_table")) {
            return { fatalError: "No financial data was found: no financial model, pitch deck or ledger export among the files.", limitations: [...limitations, ...notes], trace };
        }
        return { selected, limitations: [...limitations, ...notes], trace };
    };

    const routeAfterClassify = (state: State): Send[] | "assembleOutput" =>
        state.fatalError ? "assembleOutput" : state.selected.map((selected) => new Send("extractDocument", { selected } satisfies ExtractArg));

    const extractLedger = async (selected: ClassifiedDocument): Promise<{ data: LedgerExtraction; trace: Record<string, unknown> }> => {
        const { doc } = selected;
        const sourcePages = doc.pages.some((p) => p.source === "pdf-text") ? doc.pages.filter((p) => p.source === "pdf-text") : doc.pages;
        const sample = renderDocument({ ...doc, pages: [...sourcePages].sort((a, b) => a.page - b.page).slice(0, LEDGER_SAMPLE_PAGES) }, 12_000);
        const layout = await deps.llm.readLedgerLayout(sample);
        const rows = parseLedgerRows(doc, layout);
        const keys = [...new Set(rows.map((r) => descriptionKey(r.description)).filter((k) => k.length > 0))];
        const labels = [];
        for (let i = 0; i < keys.length; i += LABEL_BATCH) {
            const batch = keys.slice(i, i + LABEL_BATCH);
            const read = await deps.llm.classifyTransactions(batch);
            labels.push(...read.filter((l) => l.index < batch.length).map((l) => ({ ...l, index: l.index + i })));
        }
        const data = buildLedgerExtraction(doc, layout, applyLabels(rows, keys, labels));
        return { data, trace: { layout, rows: rows.length, descriptions: keys.length, rejected: data.rejected } };
    };

    /** Numeric pages in chunks; a chunk that fails is named in the limitations and the others are kept. */
    const readDeckTables = async (doc: PdfDocument): Promise<{ tables: DeckTablesRead; failed: string[] }> => {
        const numericPages = [...new Set(doc.pages.filter((p) => numbersIn(p.text).length >= DECK_NUMERIC_MIN).map((p) => p.page))].sort((a, b) => a - b);
        const tables: DeckTablesRead = { tables: [], figures: [] };
        const failed: string[] = [];
        for (let i = 0; i < numericPages.length; i += DECK_TABLE_PAGES) {
            const chunk = new Set(numericPages.slice(i, i + DECK_TABLE_PAGES));
            try {
                const read = await deps.llm.readDeckTables(renderDocument({ ...doc, pages: doc.pages.filter((p) => chunk.has(p.page)) }, config.pdf.max_render_chars));
                tables.tables.push(...read.tables);
                tables.figures.push(...read.figures);
            } catch (err) {
                failed.push(`Tables on deck pages ${[...chunk].join(", ")} were not read (${errorMessage(err)}); their figures are not checked.`);
            }
        }
        return { tables, failed };
    };

    const extractDocument = async ({ selected }: ExtractArg): Promise<Update> => {
        const { doc, doc_type } = selected;
        const render = () => renderDocument(doc, config.pdf.max_render_chars);
        try {
            switch (doc_type) {
                case "financial_model": {
                    const data = checkModelRead(await deps.llm.readModel(render()), doc);
                    return extractionUpdate({ kind: "financial_model", data }, doc.file, data.rejected, { actual_months: data.actuals.length, projection_months: data.projections.length, units: data.units });
                }
                case "pitch_deck": {
                    // The two reads are independent: one failing keeps what the other found.
                    const failed: string[] = [];
                    let read: DeckRead = { reads: [] };
                    try {
                        read = await deps.llm.readDeck(render());
                    } catch (err) {
                        failed.push(`The deck's ARR, burn, runway, growth and cash were not read (${errorMessage(err)}).`);
                    }
                    const tablesRead = await readDeckTables(doc);
                    failed.push(...tablesRead.failed);
                    if (read.reads.length === 0 && failed.length > 0 && tablesRead.tables.tables.length + tablesRead.tables.figures.length === 0) {
                        throw new Error(failed.join(" "));
                    }
                    const tables = tablesRead.tables;
                    const data = checkDeckRead(read, doc, tables);
                    return extractionUpdate({ kind: "pitch_deck", data }, doc.file, data.rejected, { metrics: data.metrics, table_rows: data.tables.length, figures: data.figures.length }, failed);
                }
                case "cap_table": {
                    const data = checkCapTableRead(await deps.llm.readCapTable(render()), doc);
                    return extractionUpdate({ kind: "cap_table", data }, doc.file, data.rejected, { round_type: data.round_type, basis: data.valuation_basis });
                }
                case "ledger_export": {
                    const { data, trace } = await extractLedger(selected);
                    return extractionUpdate({ kind: "ledger_export", data }, doc.file, data.rejected, trace);
                }
                default:
                    return {};
            }
        } catch (err) {
            // One extractor failing makes the run partial; the other documents' results are kept.
            const type = doc_type as FinancialDocType;
            return {
                failedExtractions: [type],
                limitations: [`The ${DOC_LABEL[type]} (${doc.file}) could not be extracted: ${errorMessage(err)}`],
                trace: [traceEvent("extract", `Extraction failed for ${doc.file}`, { error: errorMessage(err) })],
            };
        }
    };

    const extractionUpdate = (extraction: Extraction, file: string, rejected: string[], detail: Record<string, unknown>, notes: string[] = []): Update => ({
        extractions: [extraction],
        limitations: [
            ...(rejected.length > 0 ? [`${rejected.length} value(s) read from ${file} failed verification and were set to null (details in the trace).`] : []),
            ...notes,
        ],
        trace: [traceEvent("extract", `Extracted ${file}`, { ...detail, rejected })],
    });

    const fillMissing = async (state: State): Promise<Update> => {
        const input = state.input!;
        const ex = extractionsOf(state);
        const present = presentDocuments(ex);
        const usable: Extractions = {
            model: present.has("financial_model") ? ex.model : null,
            deck: present.has("pitch_deck") ? ex.deck : null,
            ledger: present.has("ledger_export") ? ex.ledger : null,
            cap: present.has("cap_table") ? ex.cap : null,
        };
        const tier = tierFor(present);
        if (!tier) return { fatalError: "No financial data was found: no value in the documents could be verified." };
        const fill = buildExtractedData(usable, input.category, config.growth.trailing_months, config.cross_document.ignore_below_pct);
        const internal = usable.deck ? internalConsistency(usable.deck, config.internal) : { checks: [], findings: [] };
        fill.data.consistency_checks.push(...internal.checks);
        const absent = state.selected
            .filter((s) => !present.has(s.doc_type as FinancialDocType) && !state.failedExtractions.includes(s.doc_type as FinancialDocType))
            .map((s) => `${s.doc.file} was read as a ${DOC_LABEL[s.doc_type as FinancialDocType]}, but no value in it could be verified; it is treated as absent.`);
        return {
            tier,
            fill,
            internalFindings: internal.findings,
            flags: fill.flags,
            limitations: [...absent, ...fill.limitations],
            trace: [traceEvent("fill", `Data tier: ${tier}`, { present: [...present], company_metrics: fill.data.company_metrics })],
        };
    };

    const routeAfterFill = (state: State): "calibrate" | "assembleOutput" => (state.fatalError ? "assembleOutput" : "calibrate");

    const calibrate = async (state: State): Promise<Update> => {
        const input = state.input!;
        const hit = deps.benchmarks.lookup(input.stage, input.category);
        if (!hit) {
            const why = deps.benchmarks.warning ? ` (${deps.benchmarks.warning})` : "";
            return { limitations: [`No ${input.stage} ${input.category} benchmark is available${why}: DCF scenarios, margin bands and stage multiples are not checked.`] };
        }
        const growth = deriveMetrics(state.fill!.actuals, input.category, config.growth.trailing_months).growth_mom_pct.value;
        return {
            benchmark: hit,
            flags: calibrationFlags(hit, state.fill!.actuals, growth),
            trace: [traceEvent("calibrate", "Benchmark found", { stage: hit.entry.stage, category: hit.entry.category, source: hit.entry.source, stale: hit.stale })],
        };
    };

    /** Where the scenarios start: actuals when there are any, the deck's ARR otherwise (directional). */
    const scenarioStart = (state: State): ScenarioStart | null => {
        const fill = state.fill!;
        const latest = [...fill.actuals].reverse().find((r) => r.revenue.value !== null);
        if (latest && latest.revenue.value! > 0) {
            return { annualRevenue: latest.revenue.value! * 12, operatingMarginPct: latestOperatingMarginPct(fill.actuals), cash: fill.data.company_metrics.cash_balance.value, directional: false };
        }
        const deckArr = fill.data.pitch_deck?.metrics.arr.value ?? null;
        if (state.tier === "deck_only" && deckArr !== null && deckArr > 0) {
            return { annualRevenue: deckArr, operatingMarginPct: null, cash: fill.data.pitch_deck?.metrics.cash_balance.value ?? null, directional: true };
        }
        return null;
    };

    const modelScenarios = async (state: State): Promise<Update> => {
        if (!state.benchmark) return {};
        const { norms, missing } = dcfNorms(state.benchmark.entry);
        if (!norms) return { limitations: [`DCF scenarios not run: the benchmark has no sourced ${missing.join(", ")}.`] };
        const start = scenarioStart(state);
        if (!start) return { limitations: ["DCF scenarios not run: there is no positive current revenue to start from (pre-revenue, or revenue not found)."] };
        const scenarios = runScenarios(start, norms, state.benchmark.entry.as_of, config.dcf);
        return {
            scenarios,
            limitations: start.directional ? ["Scenarios are directional only: they rest on the deck's ARR with no model behind it."] : [],
            trace: [traceEvent("scenarios", "DCF scenarios", { start, base: scenarios.base.implied_valuation })],
        };
    };

    const analyzeBurn = async (state: State): Promise<Update> => {
        if (!state.scenarios || !state.benchmark) return {};
        const start = scenarioStart(state);
        if (!start || start.directional || start.operatingMarginPct === null) {
            return { limitations: ["Runway per scenario not calculated: it needs a financial model (or ledger) with revenue and costs."] };
        }
        if (start.cash === null) return { limitations: ["Runway per scenario not calculated: no cash balance was found."] };
        const { norms } = dcfNorms(state.benchmark.entry);
        return norms ? { scenarios: addRunway(state.scenarios, start, start.cash, norms, config) } : {};
    };

    /** Converts a deck figure into the model's currency for comparison; null when the FX table cannot. */
    const toCommon = (fromCurrency: string | null, toCurrency: string | null) => (value: number, metric: Metric): number | null => {
        if (metric === "runway_months" || metric === "growth_mom_pct") return value;
        if (!fromCurrency || !toCurrency || fromCurrency === toCurrency) return value;
        const usd = deps.toUsd(value, fromCurrency);
        const perUnit = deps.toUsd(1, toCurrency);
        return usd === null || perUnit === null ? null : usd / perUnit;
    };

    const detectAnomalies = async (state: State): Promise<Update> => {
        const input = state.input!;
        const tier = state.tier!;
        const fill = state.fill!;
        const enabled = new Set(config.tiers[tier].checks);
        const ex = extractionsOf(state);
        const limitations: string[] = [];
        const anomalies: Anomaly[] = [];
        const modelActuals = fill.data.financial_model?.actuals ?? [];
        const projections = fill.data.financial_model?.projections ?? [];
        const allMetrics = deriveMetrics(fill.actuals, input.category, config.growth.trailing_months);

        if (enabled.has("round_number_pattern")) anomalies.push(...roundNumberCheck(modelActuals, tier, config.round_numbers));
        if (enabled.has("growth_reconciliation")) {
            const stated = [
                { label: "financial model", record: fill.data.financial_model?.stated.growth_mom_pct },
                { label: "pitch deck", record: fill.data.pitch_deck?.metrics.growth_mom_pct },
            ].flatMap((s) => (s.record && s.record.value !== null ? [{ label: s.label, record: s.record }] : []));
            anomalies.push(...growthCheck(stated, allMetrics.growth_mom_pct, fill.actuals, projections, tier, config.growth));
        }
        if (enabled.has("margin_inconsistency")) {
            anomalies.push(...marginCheck(fill.actuals, projections, state.benchmark?.entry.gross_margin_pct ?? null, tier, config.margins));
        }
        if (enabled.has("cross_document_mismatch")) {
            // The model side comes from the model alone: a stated value, else one calculated from its own rows.
            const modelSide = fill.data.financial_model
                ? (Object.fromEntries(Object.entries(fill.modelMetrics).map(([k, v]) => {
                    const stated = fill.data.financial_model!.stated[k as Metric];
                    return [k, stated.value !== null ? stated : v];
                })) as MetricRecords)
                : allMetrics;
            const deckCurrency = ex.deck?.currency ?? null;
            const modelCurrency = ex.model?.currency ?? ex.ledger?.currency ?? null;
            const convert = toCommon(deckCurrency, modelCurrency);
            if (deckCurrency && modelCurrency && deckCurrency !== modelCurrency && convert(1, "arr") === null) {
                limitations.push(`Deck (${deckCurrency}) and model (${modelCurrency}) amounts were not compared: the FX table has no rate${deps.fxWarning ? ` (${deps.fxWarning})` : ""}.`);
            }
            anomalies.push(...crossDocumentCheck(fill.data.pitch_deck?.metrics ?? null, fill.data.financial_model || fill.data.ledger_export ? modelSide : null, fill.ledgerMonths, modelActuals, convert, tier, config.cross_document));
        }
        if (enabled.has("internal_inconsistency")) {
            anomalies.push(...state.internalFindings.map((f): Anomaly => ({
                type: "internal_inconsistency",
                location: f.location,
                severity: f.severity,
                method_confidence: methodConfidence(tier, f.vision
                    ? "arithmetic on figures printed in one document, read from its vision transcript: a misread digit can cause a false finding, so confirm the cited cells"
                    : "arithmetic on figures printed in one document"),
                explanation: f.explanation,
            })));
        }
        if (enabled.has("benford_deviation") && ex.ledger) {
            const result = benfordCheck(ex.ledger.transactions, ex.ledger.rows_from_text_layer, tier, config.benford);
            anomalies.push(...result.anomalies);
            if (result.skipped) limitations.push(result.skipped);
        } else if (!enabled.has("benford_deviation")) {
            limitations.push("Benford test not run: it needs a transaction-level ledger export.");
        }
        const notRun = (["round_number_pattern", "growth_reconciliation", "margin_inconsistency", "cross_document_mismatch"] as const).filter((c) => !enabled.has(c));
        if (notRun.length > 0) limitations.push(`Checks not run in the ${TIER_NAMES[tier]}: ${notRun.map((c) => c.replace(/_/g, " ")).join(", ")}.`);

        const order = { high: 0, medium: 1, low: 2 };
        anomalies.sort((a, b) => order[a.severity] - order[b.severity]);
        return { anomalies, limitations, trace: [traceEvent("anomalies", `${anomalies.length} anomalies`, { enabled: [...enabled] })] };
    };

    const checkValuationNode = async (state: State): Promise<Update> => {
        const ex = extractionsOf(state);
        const fill = state.fill!;
        if (!fill.data.cap_table || !ex.cap) {
            const why = state.failedExtractions.includes("cap_table")
                ? "the cap table could not be extracted"
                : state.selected.some((d) => d.doc_type === "cap_table")
                    ? "no value in the cap table could be verified"
                    : "no cap table or round document was provided";
            return { limitations: [`Valuation sanity not checked: ${why}.`] };
        }
        const { ask, note } = askValuation(ex.cap);
        if (!ask) return { limitations: [note!] };
        const modelCurrency = fill.data.currency;
        const converted = ex.cap.currency && modelCurrency && ex.cap.currency !== modelCurrency
            ? toCommon(ex.cap.currency, modelCurrency)(ask.value, "arr")
            : ask.value;
        if (converted === null) return { limitations: [`Valuation sanity not checked: the round is in ${ex.cap.currency} and the FX table has no rate to ${modelCurrency}.`] };
        const result = checkValuation(
            { ...ask, value: converted },
            state.scenarios?.base.implied_valuation ?? null,
            fill.data.company_metrics.arr.value,
            state.benchmark?.entry.arr_multiple ?? null,
            config.valuation,
        );
        return result.sanity
            ? { valuation: result.sanity, trace: [traceEvent("valuation", "Valuation checked", { ...result.sanity })] }
            : { limitations: [result.note!] };
    };

    const score = async (state: State): Promise<Update> => {
        const fill = state.fill!;
        const done = completeness(fill.data);
        const confidence = scoreConfidence(state.tier!, done.share, state.anomalies, config);
        const partial = state.scenarios === null || state.valuation === null || state.failedExtractions.length > 0 || done.missing.length > 0;
        return {
            confidence,
            status: partial ? "partial" : "success",
            limitations: done.missing.length > 0 ? [`Missing data: ${done.missing.join(", ")}.`] : [],
            trace: [traceEvent("score", "Confidence scored", { tier: state.tier, ceiling: config.tiers[state.tier!].ceiling, completeness: round(done.share, 2), missing: done.missing, confidence })],
        };
    };

    const summaryFacts = (state: State, input: FinancialForensicsInput): string[] => {
        const fill = state.fill!;
        const facts = [`Document tier: ${TIER_NAMES[state.tier!]}. Confidence ${state.confidence}.`];
        const m = fill.data.company_metrics;
        const cur = fill.data.currency ?? "";
        if (m.arr.value !== null) facts.push(`ARR ${cur} ${round(m.arr.value, 0)} (${m.arr.status}).`);
        if (m.burn_monthly.value !== null) facts.push(`Monthly net burn ${cur} ${round(m.burn_monthly.value, 0)} (${m.burn_monthly.status}).`);
        if (m.runway_months.value !== null) facts.push(`Runway ${round(m.runway_months.value, 1)} months (${m.runway_months.status}).`);
        const top = state.anomalies.slice(0, 3);
        facts.push(top.length > 0 ? `Anomalies: ${top.map((a) => `${a.severity} ${a.type.replace(/_/g, " ")} (${a.location})`).join("; ")}.` : "No anomalies found by the checks that ran.");
        if (state.scenarios) facts.push(`DCF base case implies ${cur} ${state.scenarios.base.implied_valuation} (bear ${state.scenarios.bear.implied_valuation}, bull ${state.scenarios.bull.implied_valuation}).`);
        if (state.valuation) facts.push(`Valuation ask is ${state.valuation.ask_vs_implied_base_case}: ${state.valuation.verdict}.`);
        if (input.context.prior_agent_flags.length > 0) facts.push(`Other agents flagged (context only, not verified here): ${input.context.prior_agent_flags.join("; ")}.`);
        return facts;
    };

    const assembleOutput = async (state: State): Promise<Update> => {
        if (state.fatalError || !state.input || !state.fill || !state.tier) {
            return { output: failedOutput(state.runId, state.fatalError ?? "no input", deps.now(), [...new Set(state.limitations)]) };
        }
        const input = state.input;
        const fill = state.fill;
        const limitations = [...new Set(state.limitations)];
        const facts = summaryFacts(state, input);
        let summary: string;
        try {
            summary = await deps.llm.summarize(facts.join("\n"));
        } catch (err) {
            summary = facts.slice(0, 3).join(" ");
            limitations.push(`The summary is a template because the model call failed (${errorMessage(err)}).`);
        }
        // The PRD requires a partial result to name its missing data in the summary; this is not left to the LLM.
        const missingNote = limitations.find((l) => l.startsWith("Missing data:"));
        if (state.status === "partial" && missingNote) summary = `${summary.trim()} ${missingNote}`;

        const present = (type: FinancialDocType) => (fill.data[type] ? "present" : "absent") as "present" | "absent";
        const output: FinancialForensicsOutput = {
            agent_name: "financial_forensics",
            status: state.status,
            findings: {
                summary,
                scenarios: state.scenarios,
                valuation_sanity: state.valuation,
                anomalies: state.anomalies,
                data_tier_used: { financial_model: present("financial_model"), pitch_deck: present("pitch_deck"), ledger_export: present("ledger_export") },
                data_tier: state.tier,
                flags: [...new Set(state.flags)],
                limitations,
            },
            extracted_data: fill.data,
            confidence: state.confidence,
            source_type: "verified",
            sources_used: (["financial_model", "pitch_deck", "cap_table", "ledger_export"] as const).filter((t) => fill.data[t] !== null),
            raw_trace_id: state.runId,
            generated_at: deps.now().toISOString(),
        };
        return { output: FinancialForensicsOutputSchema.parse(output) };
    };

    const persistTrace = async (state: State): Promise<Update> => {
        const events = [
            ...state.trace,
            traceEvent("timings", "LLM calls", {
                calls: deps.llmCalls.length,
                total_ms: deps.llmCalls.reduce((n, c) => n + c.duration_ms, 0),
                log: deps.llmCalls,
            }),
            traceEvent("output", "Output assembled", { status: state.output?.status }),
        ];
        try {
            await deps.traceStore.save(state.runId, events);
            return {};
        } catch (err) {
            // A trace that cannot be written must not lose the findings; the output says so instead.
            const output = state.output!;
            return { output: { ...output, findings: { ...output.findings, limitations: [...output.findings.limitations, `The trace could not be saved (${errorMessage(err)}).`] } } };
        }
    };

    const failFast = (next: string) => (state: State) => (state.fatalError ? "assembleOutput" : next);

    return new StateGraph(ForensicsState)
        .addNode("validateInput", validateInput)
        .addNode("readDocuments", readDocuments)
        .addNode("classifyDocuments", classifyDocuments)
        .addNode("extractDocument", extractDocument)
        .addNode("fillMissing", fillMissing)
        .addNode("calibrate", calibrate)
        .addNode("modelScenarios", modelScenarios)
        .addNode("analyzeBurn", analyzeBurn)
        .addNode("detectAnomalies", detectAnomalies)
        .addNode("checkValuation", checkValuationNode)
        .addNode("score", score)
        .addNode("assembleOutput", assembleOutput)
        .addNode("persistTrace", persistTrace)
        .addEdge(START, "validateInput")
        .addConditionalEdges("validateInput", failFast("readDocuments"), ["readDocuments", "assembleOutput"])
        .addConditionalEdges("readDocuments", failFast("classifyDocuments"), ["classifyDocuments", "assembleOutput"])
        .addConditionalEdges("classifyDocuments", routeAfterClassify, ["extractDocument", "assembleOutput"])
        // Barrier: fillMissing runs once, after every Send-ed extractor has finished.
        .addEdge("extractDocument", "fillMissing")
        .addConditionalEdges("fillMissing", routeAfterFill, ["calibrate", "assembleOutput"])
        .addEdge("calibrate", "modelScenarios")
        .addEdge("modelScenarios", "analyzeBurn")
        .addEdge("analyzeBurn", "detectAnomalies")
        .addEdge("detectAnomalies", "checkValuation")
        .addEdge("checkValuation", "score")
        .addEdge("score", "assembleOutput")
        .addEdge("assembleOutput", "persistTrace")
        .addEdge("persistTrace", END)
        .compile();
}
