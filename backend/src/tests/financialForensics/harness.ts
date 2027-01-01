// Offline fixtures for the Financial Forensics tests: page texts and the LLM reads that point into them are built
// from the same numbers, so every quote is really on its page unless a test breaks it on purpose.
import { InMemoryTraceStore } from "../../agents/businessModel/tools/trace";
import { createBenchmarks } from "../../agents/financialForensics/tools/calibration";
import { runFinancialForensicsAgent, type ForensicsOptions } from "../../agents/financialForensics/financialForensicsAgent";
import type { PdfDocument } from "../../types/pdf";
import type {
    BenchmarkEntry,
    CapTableRead,
    ClassificationRead,
    DeckRead,
    DeckTablesRead,
    FinancialForensicsOutput,
    ForensicsLlmSteps,
    LedgerLayoutRead,
    ModelRead,
    TransactionLabel,
} from "../../types/financialForensics";

export const MONTHS = ["2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06"];
const HEADINGS = ["Jan-25", "Feb-25", "Mar-25", "Apr-25", "May-25", "Jun-25"];
export const PROJECTION_MONTHS = ["2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12"];
const PROJECTION_HEADINGS = ["Jul-25", "Aug-25", "Sep-25", "Oct-25", "Nov-25", "Dec-25"];

export interface ModelNumbers {
    revenue: number[];
    cogs: number[];
    opex: number[];
    cash: number[];
    customers: number[];
    projectedRevenue: number[];
    projectedOpex: number[];
}

const fmt = (n: number): string => n.toLocaleString("en-US");

/** Six months of irregular (not round) actuals, with cash falling by exactly each month's net burn. */
export function defaultModel(): ModelNumbers {
    const revenue = [41_230, 44_870, 48_915, 53_402, 58_117, 63_540];
    const cogs = [9_812, 10_407, 11_390, 12_286, 13_129, 14_437];
    const opex = [98_744, 101_322, 99_876, 104_519, 107_032, 109_880];
    const cash: number[] = [];
    let balance = 1_912_400;
    revenue.forEach((r, i) => {
        if (i > 0) balance -= cogs[i]! + opex[i]! - r;
        cash.push(balance);
    });
    const projectedRevenue: number[] = [];
    let next = revenue[revenue.length - 1]!;
    for (let i = 0; i < 6; i++) projectedRevenue.push(Math.round((next *= 1.09)));
    return {
        revenue, cogs, opex, cash,
        customers: [112, 121, 130, 141, 152, 165],
        projectedRevenue,
        projectedOpex: [113_418, 116_972, 120_537, 124_093, 127_684, 131_249],
    };
}

const row = (label: string, values: number[]) => `${label} ${values.map(fmt).join(" ")}`;

export function modelDocument(n: ModelNumbers, file = "model.pdf"): { doc: PdfDocument; read: ModelRead } {
    const header = `Month ${HEADINGS.join(" ")}`;
    const projHeader = `Forecast ${PROJECTION_HEADINGS.join(" ")}`;
    const lines = {
        revenue: row("Revenue", n.revenue),
        cogs: row("COGS", n.cogs),
        opex: row("Operating expenses", n.opex),
        cash: row("Cash balance", n.cash),
        customers: row("Customers", n.customers),
        projRevenue: row("Revenue", n.projectedRevenue),
        projOpex: row("Operating expenses", n.projectedOpex),
    };
    const doc: PdfDocument = {
        file,
        page_count: 3,
        pages: [
            { page: 1, text: "Acme Analytics Financial Model\nAll figures in USD", source: "pdf-text" },
            { page: 2, text: ["Monthly P&L (actuals)", header, lines.revenue, lines.cogs, lines.opex, lines.cash, lines.customers].join("\n"), source: "pdf-text" },
            { page: 3, text: ["Projections", projHeader, lines.projRevenue, lines.projOpex].join("\n"), source: "pdf-text" },
        ],
        text_layer: true,
        vision: "skipped",
        notes: [],
    };
    const actualRow = (field: ModelRead["rows"][number]["field"], text: string, values: number[]) => ({
        section: "actual" as const, field, page: 2, header_quote: header, row_quote: text, periods: MONTHS, raw_values: values.map(fmt),
    });
    const read: ModelRead = {
        units: null,
        rows: [
            actualRow("revenue", lines.revenue, n.revenue),
            actualRow("cogs", lines.cogs, n.cogs),
            actualRow("opex", lines.opex, n.opex),
            actualRow("cash_balance", lines.cash, n.cash),
            actualRow("customers", lines.customers, n.customers),
            { section: "projection", field: "revenue", page: 3, header_quote: projHeader, row_quote: lines.projRevenue, periods: PROJECTION_MONTHS, raw_values: n.projectedRevenue.map(fmt) },
            { section: "projection", field: "opex", page: 3, header_quote: projHeader, row_quote: lines.projOpex, periods: PROJECTION_MONTHS, raw_values: n.projectedOpex.map(fmt) },
        ],
        stated: [],
    };
    return { doc, read };
}

export interface DeckNumbers {
    arr?: string;
    burn?: string;
    runway?: string;
    growth?: string;
}

/** Default deck figures agree with defaultModel(): ARR 762,480, burn 60,777, runway about 25.9 months. */
export function deckDocument(d: DeckNumbers = { arr: "$762K", burn: "$61K", runway: "26 months" }, file = "deck.pdf"): { doc: PdfDocument; read: DeckRead } {
    const lines: string[] = ["Acme Analytics: seed round"];
    const reads: DeckRead["reads"] = [];
    const add = (field: DeckRead["reads"][number]["field"], label: string, raw: string | undefined) => {
        if (!raw) return;
        const quote = `${label} ${raw}`;
        lines.push(quote);
        reads.push({ field, page: 2, quote, raw_value: raw, read_from: "text" });
    };
    add("arr", "ARR", d.arr);
    add("burn_monthly", "Monthly burn", d.burn);
    add("runway_months", "Runway", d.runway);
    add("growth_mom_pct", "Month-on-month growth", d.growth);
    const doc: PdfDocument = {
        file,
        page_count: 2,
        pages: [
            { page: 1, text: "Acme Analytics\nInvestor presentation", source: "pdf-text" },
            { page: 2, text: lines.join("\n"), source: "vision" },
        ],
        text_layer: true,
        vision: "succeeded",
        notes: [],
    };
    return { doc, read: { reads } };
}

export interface PnlDeckNumbers {
    revenue: number[];
    cogs: number[];
    opex: number[];
    /** Defaults to EBITDA x (1 - tax). */
    netProfit?: number[];
    /** Printed totals per row; default is the true sum. */
    totals?: Partial<Record<"revenue" | "cogs" | "gross_profit" | "opex" | "ebitda" | "net_profit", number>>;
    /** The Year 1 revenue a summary slide states; default is the true sum. */
    summaryRevenue?: number;
    /** Year 1 revenue in the year-by-year table; default is the true sum. */
    yearTableRevenue?: number;
    taxPct?: number;
}

const inr = (n: number): string => `₹${n.toLocaleString("en-IN")}`;

/** A deck whose only financials are a monthly P&L table, a summary callout and a year-by-year table (in INR). */
export function pnlDeckDocument(n: PnlDeckNumbers, file = "deck.pdf"): { doc: PdfDocument; read: DeckRead; tables: DeckTablesRead } {
    const tax = n.taxPct ?? 25;
    const grossProfit = n.revenue.map((r, i) => r - n.cogs[i]!);
    const ebitda = grossProfit.map((g, i) => g - n.opex[i]!);
    const net = n.netProfit ?? ebitda.map((e) => Math.round(e * (1 - tax / 100)));
    const total = (values: number[]) => values.reduce((a, v) => a + v, 0);
    const series = { revenue: n.revenue, cogs: n.cogs, gross_profit: grossProfit, opex: n.opex, ebitda, net_profit: net };
    const labels = { revenue: "Total Revenue", cogs: "COGS (₹)", gross_profit: "Gross Profit (₹)", opex: "Total Operating Expenses (₹)", ebitda: "EBITDA (₹)", net_profit: "Net Profit (₹) after tax" };
    const title = "Profit & Loss (P&L) Summary - Year 1";
    const header = `Month | ${n.revenue.map((_, i) => i + 1).join(" | ")} | Total`;
    const fields = Object.keys(series) as (keyof typeof series)[];
    const rowTotal = (f: keyof typeof series) => n.totals?.[f] ?? total(series[f]);
    const lines = Object.fromEntries(fields.map((f) => [f, `${labels[f]} | ${series[f].map(inr).join(" | ")} | ${inr(rowTotal(f))}`])) as Record<keyof typeof series, string>;
    const yearOne = n.yearTableRevenue ?? total(n.revenue);
    const yearsHeader = "AREA | YEAR 1 | YEAR 2";
    const yearsRow = `Revenues | ${yearOne} | ${yearOne * 2}`;
    const summary = `First Year Projections Revenues: ${inr(n.summaryRevenue ?? total(n.revenue))}`;
    const taxLine = `Corporate Tax Rate | ${tax}%`;

    const doc: PdfDocument = {
        file,
        page_count: 4,
        pages: [
            { page: 1, text: "UnderLay Investor presentation", source: "pdf-text" },
            { page: 2, text: [title, "Currency: INR (₹)", header, ...fields.map((f) => lines[f])].join("\n"), source: "vision" },
            { page: 3, text: ["Financial Plan - Year 1", taxLine, summary].join("\n"), source: "vision" },
            { page: 4, text: ["Back-of-the-Envelope Financial Projections", yearsHeader, yearsRow].join("\n"), source: "vision" },
        ],
        text_layer: true,
        vision: "succeeded",
        notes: [],
    };
    const tables: DeckTablesRead = {
        tables: [
            {
                page: 2, title_quote: title, header_quote: header, columns: "months", period: "year_1", column_periods: [],
                rows: fields.map((f) => ({ field: f, row_quote: lines[f], raw_values: series[f].map(inr), raw_total: inr(rowTotal(f)) })),
            },
            {
                page: 4, title_quote: "Back-of-the-Envelope Financial Projections", header_quote: yearsHeader, columns: "years", period: null,
                column_periods: ["year_1", "year_2"], rows: [{ field: "revenue", row_quote: yearsRow, raw_values: [String(yearOne), String(yearOne * 2)], raw_total: null }],
            },
        ],
        figures: [
            { field: "revenue", period: "year_1", period_quote: "First Year Projections", page: 3, quote: summary, raw_value: inr(n.summaryRevenue ?? total(n.revenue)) },
            { field: "tax_rate_pct", period: "year_1", period_quote: "Financial Plan - Year 1", page: 3, quote: taxLine, raw_value: `${tax}%` },
        ],
    };
    return { doc, read: { reads: [] }, tables };
}

/** Three irregular months whose rows, totals and summaries all agree. */
export const cleanPnl = (): PnlDeckNumbers => ({ revenue: [25_000, 27_500, 30_250], cogs: [5_000, 5_500, 6_050], opex: [14_500, 14_700, 14_920] });

export function capTableDocument(file = "round.pdf"): { doc: PdfDocument; read: CapTableRead } {
    const text = "Seed round term summary\nPriced equity round: raising $3M at a $15M pre-money valuation\nDated 2025-07-01";
    const doc: PdfDocument = { file, page_count: 1, pages: [{ page: 1, text, source: "pdf-text" }], text_layer: true, vision: "skipped", notes: [] };
    const read: CapTableRead = {
        round_type: { value: "priced", page: 1, quote: "Priced equity round" },
        valuation_basis: { value: "pre_money", page: 1, quote: "$15M pre-money valuation" },
        round_date: { value: "2025-07-01", page: 1, quote: "Dated 2025-07-01" },
        amounts: [
            { field: "raise_amount", page: 1, quote: "raising $3M", raw_value: "$3M" },
            { field: "pre_money_valuation", page: 1, quote: "$15M pre-money valuation", raw_value: "$15M" },
        ],
    };
    return { doc, read };
}

/** A signed ledger with a running balance: per month one customer payout (revenue), one hosting bill, one payroll. */
export function ledgerDocument(n: ModelNumbers, revenueFactor = 1, file = "ledger.pdf"): { doc: PdfDocument; layout: LedgerLayoutRead } {
    let balance = n.cash[0]! - (n.revenue[0]! * revenueFactor - n.cogs[0]! - n.opex[0]!);
    const lines = ["Date Description Amount Balance"];
    MONTHS.forEach((m, i) => {
        const rows: [string, string, number][] = [
            [`${m}-05`, "Stripe payout", n.revenue[i]! * revenueFactor],
            [`${m}-12`, "AWS hosting", -n.cogs[i]!],
            [`${m}-28`, "Gusto payroll", -n.opex[i]!],
        ];
        for (const [date, description, amount] of rows) {
            balance += amount;
            lines.push(`${date} ${description} ${amount.toFixed(2)} ${balance.toFixed(2)}`);
        }
    });
    const doc: PdfDocument = { file, page_count: 1, pages: [{ page: 1, text: lines.join("\n"), source: "pdf-text" }], text_layer: true, vision: "skipped", notes: [] };
    const layout: LedgerLayoutRead = {
        source: "mercury", date_order: "year_first", amount_layout: "signed", has_balance_column: true, currency: "USD", page: 1, sample_quote: lines[1]!,
    };
    return { doc, layout };
}

const src = "test fixture";
export const TEST_BENCHMARK: BenchmarkEntry = {
    stage: "seed",
    category: "saas",
    gross_margin_pct: { low: 65, high: 85, source: src },
    burn_multiple_max: { value: 3, source: src },
    growth_yoy_pct: { low: 60, base: 100, high: 150, source: src },
    rule_of_40: { value: 40, source: src },
    discount_rate_pct: { low: 35, base: 45, high: 55, source: src },
    target_operating_margin_pct: { low: 5, base: 15, high: 25, source: src },
    terminal_revenue_multiple: { low: 3, base: 5, high: 8, source: src },
    arr_multiple: { low: 10, high: 30, source: src },
    source: src,
    as_of: "2026-06-01",
};

export const NOW = new Date("2026-12-01T00:00:00Z");

export interface FakeDocs {
    model?: { doc: PdfDocument; read: ModelRead };
    deck?: { doc: PdfDocument; read: DeckRead; tables?: DeckTablesRead };
    cap?: { doc: PdfDocument; read: CapTableRead };
    ledger?: { doc: PdfDocument; layout: LedgerLayoutRead };
    other?: PdfDocument;
}

const TYPE_BY_FILE: Record<string, ClassificationRead["doc_type"]> = {
    "model.pdf": "financial_model",
    "deck.pdf": "pitch_deck",
    "round.pdf": "cap_table",
    "ledger.pdf": "ledger_export",
};

/** Fake LLM steps that return the fixture reads; `fail` names steps that throw. */
export function fakeLlm(docs: FakeDocs, fail: (keyof ForensicsLlmSteps)[] = []): ForensicsLlmSteps {
    const guard = (step: keyof ForensicsLlmSteps) => {
        if (fail.includes(step)) throw new Error(`${step} unavailable`);
    };
    return {
        async classify(file) {
            guard("classify");
            const type = TYPE_BY_FILE[file] ?? "other";
            const doc = [docs.model, docs.deck, docs.cap, docs.ledger].find((d) => d?.doc.file === file)?.doc ?? docs.other;
            const firstLine = doc?.pages[0]?.text.split("\n")[0] ?? "";
            return { doc_type: type, page: 1, quote: firstLine };
        },
        async readModel() {
            guard("readModel");
            return docs.model!.read;
        },
        async readDeck() {
            guard("readDeck");
            return docs.deck!.read;
        },
        async readDeckTables(pages) {
            guard("readDeckTables");
            // Like the real step, a call only sees some pages: return what lies on them.
            const shown = new Set([...pages.matchAll(/=== page (\d+) /g)].map((m) => Number(m[1])));
            const all = docs.deck?.tables ?? { tables: [], figures: [] };
            return { tables: all.tables.filter((t) => shown.has(t.page)), figures: all.figures.filter((f) => shown.has(f.page)) };
        },
        async readCapTable() {
            guard("readCapTable");
            return docs.cap!.read;
        },
        async readLedgerLayout() {
            guard("readLedgerLayout");
            return docs.ledger!.layout;
        },
        async classifyTransactions(descriptions): Promise<TransactionLabel[]> {
            guard("classifyTransactions");
            return descriptions.map((d, index) => ({
                index,
                category: d.includes("stripe") ? "revenue" : d.includes("aws") ? "cogs" : d.includes("payroll") ? "opex" : "other",
            }));
        },
        async summarize(facts) {
            guard("summarize");
            return `Summary: ${facts.split("\n")[0]}`;
        },
    };
}

export interface RunResult {
    output: FinancialForensicsOutput;
    traces: InMemoryTraceStore;
}

export async function run(docs: FakeDocs, overrides: { input?: Record<string, unknown>; fail?: (keyof ForensicsLlmSteps)[]; options?: ForensicsOptions } = {}): Promise<RunResult> {
    const all = [docs.model?.doc, docs.deck?.doc, docs.cap?.doc, docs.ledger?.doc, docs.other].filter((d): d is PdfDocument => d !== undefined);
    const traces = new InMemoryTraceStore();
    const input = {
        company_id: "acme",
        stage: "seed",
        category: "saas",
        files: all.map((d) => `/uploads/${d.file}`),
        ...overrides.input,
    };
    const output = await runFinancialForensicsAgent(input, {
        readPdf: async (filePath) => {
            const doc = all.find((d) => filePath.endsWith(d.file));
            if (!doc) throw new Error(`not found: ${filePath}`);
            return doc;
        },
        llm: fakeLlm(docs, overrides.fail),
        benchmarks: createBenchmarks([TEST_BENCHMARK], NOW, 365),
        toUsd: (amount, currency) => (currency === "USD" ? amount : currency === "INR" ? amount * 0.0115 : null),
        traceStore: traces,
        now: () => NOW,
        ...overrides.options,
    });
    return { output, traces };
}
