// Financial Forensics agent: the input and output contracts (PRD §3 and §7, with the extensions listed in
// docs/financialForensics.md), the LLM read shapes every extractor verifies, and the benchmark table.
import { z } from "zod";
import { SCALES, type Scale } from "./numbers";
import type { PdfDocument } from "./pdf";

// ==================== Enums ====================

export const FF_STAGES = ["pre_seed", "seed", "series_a", "series_b"] as const;
export const FF_CATEGORIES = ["saas", "marketplace", "deep_tech", "fintech", "consumer"] as const;
export const DOC_TYPES = ["financial_model", "pitch_deck", "ledger_export", "cap_table", "other"] as const;
export const FINANCIAL_DOC_TYPES = ["financial_model", "pitch_deck", "ledger_export", "cap_table"] as const;
/**
 * The document tier (PRD §6). "ledger_only" (a ledger with no model) is an extension: the PRD's tiers all assume
 * a model, but a ledger alone still yields monthly actuals by calculation.
 */
export const TIERS = ["ledger", "model_and_deck", "model_only", "ledger_only", "deck_only"] as const;
export const VALUE_STATUSES = ["stated", "calculated", "missing"] as const;
export const READ_FROM = ["text", "table", "chart"] as const;
/** Headline metrics a deck, a model or the calculations can each give; compared across documents. */
export const METRICS = ["arr", "burn_monthly", "runway_months", "growth_mom_pct", "cash_balance"] as const;
export const MODEL_ROW_FIELDS = [
    "revenue", "cogs", "opex", "total_costs", "net_burn", "cash_balance", "customers", "churned_customers", "headcount",
] as const;
export const CAP_AMOUNT_FIELDS = [
    "post_money_valuation", "pre_money_valuation", "valuation_cap", "discount_pct", "total_raised", "raise_amount", "ask_valuation",
] as const;
export const ROUND_TYPES = ["priced", "safe_or_note"] as const;
export const VALUATION_BASES = ["pre_money", "post_money", "cap"] as const;
export const LEDGER_SOURCES = ["quickbooks", "mercury", "brex", "none"] as const;
export const TXN_CATEGORIES = ["revenue", "cogs", "opex", "financing", "transfer", "other"] as const;
export const ANOMALY_TYPES = [
    "round_number_pattern", "growth_reconciliation", "cross_document_mismatch", "benford_deviation", "margin_inconsistency",
    // Extension: figures in one document that contradict each other (totals, P&L identities, repeated figures).
    "internal_inconsistency",
] as const;
/** P&L rows read from tables printed inside a pitch deck. */
export const TABLE_FIELDS = ["revenue", "cogs", "gross_profit", "opex", "total_costs", "ebitda", "net_profit", "units"] as const;
/** Period figures a deck states outside its tables ("Year 1 revenue ₹5,50,410"). */
export const FIGURE_FIELDS = [...TABLE_FIELDS, "operating_profit", "price_per_unit", "tax_rate_pct"] as const;
export const SEVERITIES = ["low", "medium", "high"] as const;
export const VERDICTS = ["reasonable", "stretched", "disconnected"] as const;
export const SCENARIO_NAMES = ["bear", "base", "bull"] as const;

export type FfStage = (typeof FF_STAGES)[number];
export type FfCategory = (typeof FF_CATEGORIES)[number];
export type DocType = (typeof DOC_TYPES)[number];
export type FinancialDocType = (typeof FINANCIAL_DOC_TYPES)[number];
export type Tier = (typeof TIERS)[number];
export type ValueStatus = (typeof VALUE_STATUSES)[number];
export type Metric = (typeof METRICS)[number];
export type ModelRowField = (typeof MODEL_ROW_FIELDS)[number];
export type CapAmountField = (typeof CAP_AMOUNT_FIELDS)[number];
export type RoundType = (typeof ROUND_TYPES)[number];
export type ValuationBasis = (typeof VALUATION_BASES)[number];
export type TxnCategory = (typeof TXN_CATEGORIES)[number];
export type AnomalyType = (typeof ANOMALY_TYPES)[number];
export type TableField = (typeof TABLE_FIELDS)[number];
export type FigureField = (typeof FIGURE_FIELDS)[number];
export type Severity = (typeof SEVERITIES)[number];
export type Verdict = (typeof VERDICTS)[number];
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

// ==================== Input (PRD §3) ====================

export const FinancialForensicsInputSchema = z.object({
    company_id: z.string().trim().min(1),
    stage: z.enum(FF_STAGES),
    category: z.enum(FF_CATEGORIES),
    files: z.array(z.string().trim().min(1)).min(1),
    context: z.object({
        founder_claims: z.array(z.string()).default([]),
        // Context for the summary only: never treated as a fact (docs/roadmap-and-research.md, Stage 1 rule).
        prior_agent_flags: z.array(z.string()).default([]),
    }).default({ founder_claims: [], prior_agent_flags: [] }),
});
export type FinancialForensicsInput = z.infer<typeof FinancialForensicsInputSchema>;

// ==================== LLM read shapes (every entry is checked in code) ====================

const page = z.number().int().min(1);

export const ClassificationReadSchema = z.object({
    doc_type: z.enum(DOC_TYPES),
    page,
    /** Copied exactly from that page; shows why the document is this type. */
    quote: z.string(),
});
export type ClassificationRead = z.infer<typeof ClassificationReadSchema>;

export const StatedReadSchema = z.object({
    field: z.enum(METRICS),
    page,
    quote: z.string(),
    /** The value exactly as printed, with its unit or scale ("$1.2M", "18 months", "15%"). */
    raw_value: z.string(),
    read_from: z.enum(READ_FROM),
});
export type StatedRead = z.infer<typeof StatedReadSchema>;

export const ModelReadSchema = z.object({
    /** A document-wide unit line such as "All figures in USD thousands", when there is one. */
    units: z.object({ scale: z.enum(SCALES), currency: z.string().nullable(), page, quote: z.string() }).nullable(),
    rows: z.array(z.object({
        section: z.enum(["actual", "projection"]),
        field: z.enum(MODEL_ROW_FIELDS),
        page,
        /** The column-heading line with the months, copied exactly. */
        header_quote: z.string(),
        /** The whole row line (label and every value), copied exactly. */
        row_quote: z.string(),
        /** One "YYYY-MM" per value, in the row's order. */
        periods: z.array(z.string()),
        raw_values: z.array(z.string()),
    })),
    stated: z.array(StatedReadSchema),
});
export type ModelRead = z.infer<typeof ModelReadSchema>;

export const DeckTableReadSchema = z.object({
    page,
    /** The table's title line, copied exactly ("Profit & Loss (P&L) Summary - Year 1"). */
    title_quote: z.string(),
    /** The column-heading line, copied exactly. */
    header_quote: z.string(),
    /** "months": columns are the months of one period, maybe with a Total column. "years": one column per year. */
    columns: z.enum(["months", "years"]),
    /** Months table: the period the months make up ("year_1", "fy_2025"), named in the title or heading. */
    period: z.string().nullable(),
    /** Years table: one period key per value column, in order, each named in the heading. */
    column_periods: z.array(z.string()),
    rows: z.array(z.object({
        field: z.enum(TABLE_FIELDS),
        /** The whole row line (label and every value), copied exactly. */
        row_quote: z.string(),
        /** The period cells exactly as printed, in order, without the Total column. */
        raw_values: z.array(z.string()),
        /** The printed Total cell of a months table, else null. */
        raw_total: z.string().nullable(),
    })),
});
export type DeckTableRead = z.infer<typeof DeckTableReadSchema>;

export const DeckFigureReadSchema = z.object({
    field: z.enum(FIGURE_FIELDS),
    /** "year_1", "fy_2025". */
    period: z.string(),
    /** Text on the same page that names the period ("First Year Projections"); may equal the quote. */
    period_quote: z.string(),
    page,
    quote: z.string(),
    raw_value: z.string(),
});
export type DeckFigureRead = z.infer<typeof DeckFigureReadSchema>;

export const DeckReadSchema = z.object({ reads: z.array(StatedReadSchema) });

/** Read from the deck's numeric pages a few at a time, so a long deck does not crowd tables out of one answer. */
export const DeckTablesReadSchema = z.object({
    tables: z.array(DeckTableReadSchema),
    figures: z.array(DeckFigureReadSchema),
});
export type DeckTablesRead = z.infer<typeof DeckTablesReadSchema>;
export type DeckRead = z.infer<typeof DeckReadSchema>;

const quotedChoice = <T extends readonly [string, ...string[]]>(values: T) =>
    z.object({ value: z.enum(values), page, quote: z.string() }).nullable();

export const CapTableReadSchema = z.object({
    round_type: quotedChoice(ROUND_TYPES),
    valuation_basis: quotedChoice(VALUATION_BASES),
    round_date: z.object({ value: z.string(), page, quote: z.string() }).nullable(),
    amounts: z.array(z.object({ field: z.enum(CAP_AMOUNT_FIELDS), page, quote: z.string(), raw_value: z.string() })),
});
export type CapTableRead = z.infer<typeof CapTableReadSchema>;

/** The LLM reads only the column layout from a sample page; code parses every row (docs/financialForensics.md §4). */
export const LedgerLayoutReadSchema = z.object({
    source: z.enum(LEDGER_SOURCES),
    date_order: z.enum(["day_first", "month_first", "year_first"]),
    amount_layout: z.enum(["signed", "debit_credit"]),
    has_balance_column: z.boolean(),
    currency: z.string().nullable(),
    page,
    /** One transaction row copied exactly, to show the layout was read from the document. */
    sample_quote: z.string(),
});
export type LedgerLayoutRead = z.infer<typeof LedgerLayoutReadSchema>;

export const TransactionLabelsSchema = z.object({
    labels: z.array(z.object({ index: z.number().int().min(0), category: z.enum(TXN_CATEGORIES) })),
});
export type TransactionLabel = z.infer<typeof TransactionLabelsSchema>["labels"][number];

export const SummarySchema = z.object({ summary: z.string() });

export interface ForensicsLlmSteps {
    classify(file: string, excerpt: string): Promise<ClassificationRead>;
    readModel(document: string): Promise<ModelRead>;
    readDeck(document: string): Promise<DeckRead>;
    readDeckTables(pages: string): Promise<DeckTablesRead>;
    readCapTable(document: string): Promise<CapTableRead>;
    readLedgerLayout(sample: string): Promise<LedgerLayoutRead>;
    /** One label per description, by index; descriptions are deduplicated before the call. */
    classifyTransactions(descriptions: string[]): Promise<TransactionLabel[]>;
    summarize(facts: string): Promise<string>;
}

// ==================== Extracted data (output.extracted_data) ====================

export const ValueRecordSchema = z.object({
    value: z.number().nullable(),
    status: z.enum(VALUE_STATUSES),
    document: z.enum(FINANCIAL_DOC_TYPES).nullable(),
    file: z.string().nullable(),
    page: z.number().int().nullable(),
    /** The exact source text for a stated value. */
    quote: z.string().nullable(),
    /** How a calculated value was computed, in words and numbers. */
    formula: z.string().nullable(),
    source_pages: z.array(z.number().int()),
    /** Read off a chart (approx.), so never exact. */
    approximate: z.boolean(),
});
export type ValueRecord = z.infer<typeof ValueRecordSchema>;

const metricRecords = z.object(Object.fromEntries(METRICS.map((m) => [m, ValueRecordSchema])) as Record<Metric, typeof ValueRecordSchema>);
export type MetricRecords = Record<Metric, ValueRecord>;

export const DeckTableRowSchema = z.object({
    /** Index of the table in the deck, so rows of one table can be checked against each other. */
    table: z.number().int(),
    page: z.number().int(),
    columns: z.enum(["months", "years"]),
    /** Months table: the period the cells make up. Years table: null (see column_periods). */
    period: z.string().nullable(),
    column_periods: z.array(z.string()),
    field: z.enum(TABLE_FIELDS),
    quote: z.string(),
    cells: z.array(z.number()),
    printed_total: z.number().nullable(),
    /** Quote found only in the vision transcript: a misread digit can cause a false finding. */
    from_vision: z.boolean(),
});
export type DeckTableRow = z.infer<typeof DeckTableRowSchema>;

export const DeckFigureSchema = z.object({
    field: z.enum(FIGURE_FIELDS),
    period: z.string(),
    record: ValueRecordSchema,
    from_vision: z.boolean(),
});
export type DeckFigure = z.infer<typeof DeckFigureSchema>;

export const MonthRowSchema = z.object({
    month: z.string(),
    revenue: ValueRecordSchema,
    cogs: ValueRecordSchema,
    opex: ValueRecordSchema,
    net_burn: ValueRecordSchema,
    cash_balance: ValueRecordSchema,
    customers: ValueRecordSchema,
    churned_customers: ValueRecordSchema,
});
export type MonthRow = z.infer<typeof MonthRowSchema>;
export type MonthField = Exclude<keyof MonthRow, "month">;

export const ProjectionRowSchema = z.object({
    month: z.string(),
    revenue: ValueRecordSchema,
    opex: ValueRecordSchema,
    headcount: ValueRecordSchema,
});
export type ProjectionRow = z.infer<typeof ProjectionRowSchema>;

export const LedgerMonthSchema = z.object({
    month: z.string(),
    revenue: z.number(),
    cogs: z.number(),
    opex: z.number(),
    net_burn: z.number(),
    /** Last running balance in the month when the ledger prints one, else opening balance + net flows. */
    closing_balance: z.number().nullable(),
});
export type LedgerMonth = z.infer<typeof LedgerMonthSchema>;

export const ConsistencyCheckSchema = z.object({
    check: z.string(),
    document: z.enum(FINANCIAL_DOC_TYPES),
    location: z.string(),
    /** For a totals check, what the rows add up to; for an identity check, what the other rows imply. */
    expected: z.number(),
    found: z.number(),
    passed: z.boolean(),
});
export type ConsistencyCheck = z.infer<typeof ConsistencyCheckSchema>;

export const StatedVsCalculatedSchema = z.object({
    metric: z.enum(METRICS),
    document: z.enum(FINANCIAL_DOC_TYPES),
    stated: z.number(),
    calculated: z.number(),
    gap_pct: z.number(),
});
export type StatedVsCalculated = z.infer<typeof StatedVsCalculatedSchema>;

export const ExtractedDataSchema = z.object({
    currency: z.string().nullable(),
    financial_model: z.object({
        file: z.string(),
        units: z.object({ scale: z.enum(SCALES), page: z.number().int(), quote: z.string() }).nullable(),
        actuals: z.array(MonthRowSchema),
        projections: z.array(ProjectionRowSchema),
        stated: metricRecords,
    }).nullable(),
    pitch_deck: z.object({
        file: z.string(),
        metrics: metricRecords,
        tables: z.array(DeckTableRowSchema),
        figures: z.array(DeckFigureSchema),
    }).nullable(),
    ledger_export: z.object({
        file: z.string(),
        source: z.enum(LEDGER_SOURCES),
        rows: z.number().int(),
        rows_from_text_layer: z.boolean(),
        unclassified_rows: z.number().int(),
        opening_balance: ValueRecordSchema,
        monthly: z.array(LedgerMonthSchema),
    }).nullable(),
    cap_table: z.object({
        file: z.string(),
        round_type: z.enum(ROUND_TYPES).nullable(),
        valuation_basis: z.enum(VALUATION_BASES).nullable(),
        round_date: z.string().nullable(),
        values: z.object(Object.fromEntries(CAP_AMOUNT_FIELDS.map((f) => [f, ValueRecordSchema])) as Record<CapAmountField, typeof ValueRecordSchema>),
    }).nullable(),
    /** The company's own numbers, each stated where a document gives it and calculated otherwise (PRD §10). */
    company_metrics: metricRecords,
    consistency_checks: z.array(ConsistencyCheckSchema),
    stated_vs_calculated: z.array(StatedVsCalculatedSchema),
});
export type ExtractedData = z.infer<typeof ExtractedDataSchema>;

// ==================== Internal records ====================

export interface ClassifiedDocument {
    doc: PdfDocument;
    doc_type: DocType;
    /** Classification quote, checked against the page; null when the LLM's quote was not on it. */
    evidence: { page: number; quote: string } | null;
}

export interface LedgerTransaction {
    date: string;
    month: string;
    description: string;
    /** Signed: inflows positive. Null when the layout does not show the direction. */
    amount: number | null;
    /** Unsigned, as printed: what Benford reads. */
    magnitude: number;
    balance: number | null;
    page: number;
    category: TxnCategory | null;
}

export interface ModelExtraction {
    file: string;
    currency: string | null;
    units: { scale: Scale; page: number; quote: string } | null;
    actuals: MonthRow[];
    projections: ProjectionRow[];
    stated: MetricRecords;
    checks: ConsistencyCheck[];
    /** Values whose quote, number or month failed verification, for the trace. */
    rejected: string[];
}

export interface DeckExtraction {
    file: string;
    currency: string | null;
    metrics: MetricRecords;
    tables: DeckTableRow[];
    figures: DeckFigure[];
    rejected: string[];
}

export interface LedgerExtraction {
    file: string;
    currency: string | null;
    source: (typeof LEDGER_SOURCES)[number];
    rows_from_text_layer: boolean;
    transactions: LedgerTransaction[];
    opening_balance: ValueRecord;
    rejected: string[];
}

export interface CapTableExtraction {
    file: string;
    currency: string | null;
    round_type: RoundType | null;
    valuation_basis: ValuationBasis | null;
    round_date: string | null;
    values: Record<CapAmountField, ValueRecord>;
    rejected: string[];
}

export type Extraction =
    | { kind: "financial_model"; data: ModelExtraction }
    | { kind: "pitch_deck"; data: DeckExtraction }
    | { kind: "ledger_export"; data: LedgerExtraction }
    | { kind: "cap_table"; data: CapTableExtraction };

// ==================== Benchmarks (versioned table) ====================

// Every benchmark value carries its own source, because one stage x category entry usually draws on several
// publications. A field no source covers is null, and the checks that need it are skipped and say so.
const fieldSource = z.string().min(1);
const band = z.object({ low: z.number(), high: z.number(), source: fieldSource })
    .refine((b) => b.low <= b.high, "low must be <= high");
const spread = z.object({ low: z.number(), base: z.number(), high: z.number(), source: fieldSource })
    .refine((s) => s.low <= s.base && s.base <= s.high, "need low <= base <= high");
const single = z.object({ value: z.number(), source: fieldSource });

/** Stage x category norms. Percentages are written as percentages (60 = 60%). */
export const ForensicsBenchmarkFileSchema = z.object({
    notes: z.array(z.string()).optional(),
    entries: z.array(z.object({
        stage: z.string(),
        category: z.string(),
        gross_margin_pct: band.nullable(),
        /** Burn multiple above which the stage norm is exceeded. */
        burn_multiple_max: single.nullable(),
        growth_yoy_pct: spread.nullable(),
        rule_of_40: single.nullable(),
        discount_rate_pct: spread.nullable(),
        /** Operating margin a company of this kind reaches by year 5 of the projection. */
        target_operating_margin_pct: spread.nullable(),
        /** EV / revenue applied to year-5 revenue for the terminal value. */
        terminal_revenue_multiple: spread.nullable(),
        /** Valuation / current ARR range for comparable rounds at this stage. */
        arr_multiple: band.nullable(),
        /** The publications the entry draws on, in one line; each field names its own. */
        source: z.string(),
        as_of: z.string(),
    })),
});
export type BenchmarkEntry = z.infer<typeof ForensicsBenchmarkFileSchema>["entries"][number];
export type BenchmarkSpread = z.infer<typeof spread>;

// ==================== Output (PRD §7) ====================

export const AnomalySchema = z.object({
    type: z.enum(ANOMALY_TYPES),
    location: z.string(),
    severity: z.enum(SEVERITIES),
    method_confidence: z.string(),
    explanation: z.string(),
});
export type Anomaly = z.infer<typeof AnomalySchema>;

export const ScenarioSchema = z.object({
    implied_valuation: z.number().nullable(),
    runway_months: z.number().nullable(),
    /** Runway minus the fundraising buffer (extension). */
    months_to_next_raise: z.number().nullable(),
    key_assumptions: z.record(z.string(), z.union([z.number(), z.string(), z.null()])),
});
export type Scenario = z.infer<typeof ScenarioSchema>;
export type Scenarios = Record<ScenarioName, Scenario>;

export const ValuationSanitySchema = z.object({
    round_type: z.enum(ROUND_TYPES),
    ask_valuation: z.number(),
    ask_basis: z.enum(VALUATION_BASES),
    ask_vs_implied_base_case: z.string(),
    implied_arr_multiple: z.number().nullable(),
    comparable_stage_multiple_range: z.tuple([z.number(), z.number()]).nullable(),
    verdict: z.enum(VERDICTS),
});
export type ValuationSanity = z.infer<typeof ValuationSanitySchema>;

const presence = z.enum(["present", "absent"]);

export const FinancialForensicsOutputSchema = z.object({
    agent_name: z.literal("financial_forensics"),
    status: z.enum(["success", "partial", "failed"]),
    findings: z.object({
        summary: z.string(),
        scenarios: z.object({ bear: ScenarioSchema, base: ScenarioSchema, bull: ScenarioSchema }).nullable(),
        valuation_sanity: ValuationSanitySchema.nullable(),
        anomalies: z.array(AnomalySchema),
        data_tier_used: z.object({ financial_model: presence, pitch_deck: presence, ledger_export: presence }),
        /** Extensions: the tier name, calibration flags, and every skipped check named with its missing data. */
        data_tier: z.enum(TIERS).nullable(),
        flags: z.array(z.string()),
        limitations: z.array(z.string()),
    }),
    extracted_data: ExtractedDataSchema.nullable(),
    confidence: z.number().min(0).max(1),
    source_type: z.literal("verified"),
    sources_used: z.array(z.enum(FINANCIAL_DOC_TYPES)),
    raw_trace_id: z.string(),
    generated_at: z.string(),
});
export type FinancialForensicsOutput = z.infer<typeof FinancialForensicsOutputSchema>;
