// src\agents\financialForensics\tools\llmSteps.ts
// The LLM only classifies documents, points at values (page + exact text) and words the summary (PRD §12). It never
// computes, converts or fills a number; code parses and checks everything it returns.
import { createGeminiModel } from "../../../services/gemini";
import { invokeStructured } from "../../../services/structuredLlm";
import {
    CAP_AMOUNT_FIELDS,
    CapTableReadSchema,
    ClassificationReadSchema,
    DeckReadSchema,
    DeckTablesReadSchema,
    FIGURE_FIELDS,
    LedgerLayoutReadSchema,
    METRICS,
    MODEL_ROW_FIELDS,
    ModelReadSchema,
    SummarySchema,
    TABLE_FIELDS,
    TXN_CATEGORIES,
    TransactionLabelsSchema,
    type ForensicsLlmSteps,
} from "../../../types/financialForensics";

const QUOTE_RULES = `Rules for every value:
- "page" is the page number from the "=== page N ===" label. "quote" is copied exactly from that page, character for character.
- "raw_value" is the value exactly as printed, with its currency, sign and unit ("$1.2M", "(45,000)", "₹2.5 crore", "18 months", "15%").
- Never calculate, convert, round or infer a value. If a value is not printed, leave it out.`;

const STATED_RULES = `Stated metrics ("stated"/"reads"): only values the document itself prints for these fields: ${METRICS.join(", ")}.
- arr: annual recurring revenue or annual run rate. burn_monthly: monthly net burn. runway_months: months of runway.
- growth_mom_pct: a stated month-on-month revenue growth rate (a percentage). cash_balance: cash in the bank.
- read_from: "chart" when read off a chart (the transcript marks these "approx."), "table" for a table, else "text".`;

export function createGeminiLlmSteps(modelName: string): ForensicsLlmSteps {
    const model = createGeminiModel(modelName);
    return {
        async classify(file, excerpt) {
            return invokeStructured(model, ClassificationReadSchema, "forensics_classify_document", `Classify this document (file "${file}") as one of:
- financial_model: a spreadsheet-style model with monthly actuals and/or projections (revenue, costs, cash).
- pitch_deck: an investor presentation.
- ledger_export: a transaction-level ledger or bank export (QuickBooks, Mercury, Brex or similar), one row per transaction.
- cap_table: a cap table, term sheet, SAFE or convertible note, or round summary (valuation, raise amount).
- other: anything else.
"quote" must be copied exactly from the page given in "page" and show why.

${excerpt}`);
        },

        async readModel(document) {
            return invokeStructured(model, ModelReadSchema, "forensics_read_model", `Read this financial model.
"units": if the document states the unit of its figures ("in USD thousands", "₹ in lakhs"), give the scale (thousand, lakh, million, crore, billion, none), the currency code and the exact line; else null.
"rows": one entry per table row that holds one of these fields: ${MODEL_ROW_FIELDS.join(", ")}.
- section: "actual" for historical months, "projection" for forecast months. A row that runs from actuals into forecast is two entries.
- revenue: total revenue. cogs: cost of goods sold / cost of revenue. opex: total operating expenses. total_costs: a printed total of COGS + opex.
  net_burn: a printed net burn or net cash outflow row. cash_balance: cash at month end. customers: customer count. churned_customers: customers lost.
  headcount: employees (projections).
- row_quote: the whole row line exactly as printed (label and every value). header_quote: the line with the month headings, exactly as printed.
- periods: one "YYYY-MM" per value, in the row's order, taken from the headings. raw_values: the cells exactly as printed, same order and count.
${STATED_RULES}
${QUOTE_RULES}

${document}`);
        },

        async readDeck(document) {
            return invokeStructured(model, DeckReadSchema, "forensics_read_deck", `Read this pitch deck's financial claims.
${STATED_RULES}
Give each value once per place it appears; if the deck states a metric on several slides, list each.
${QUOTE_RULES}

${document}`);
        },

        async readDeckTables(pages) {
            return invokeStructured(model, DeckTablesReadSchema, "forensics_read_deck_tables", `These are some pages of a pitch deck. Read their financial tables and period figures.
"tables": every financial table on these pages (a P&L, a monthly projection, a year-by-year projection). Decks often show
  the same P&L on two slides (an assumptions slide and a summary slide): list each table on each page separately, even when
  they look alike, because the differences between them are what is checked.
- columns: "months" when the columns are the months of one period (Month 1..12, Jan..Dec), maybe with a Total column;
  "years" when each column is a year (Year 1, Year 2, FY2025).
- period (months tables): the period the months make up, as "year_N" or "fy_YYYY", named in the title or heading. Null for years tables.
- column_periods (years tables): one "year_N" or "fy_YYYY" per value column, in order. Empty for months tables.
- title_quote: the table's title line; header_quote: the column-heading line; both copied exactly.
- rows: only rows for ${TABLE_FIELDS.join(", ")}. revenue: total revenue. cogs: cost of goods sold. gross_profit: gross profit.
  opex: total operating expenses (the total row, not one expense line). total_costs: a total of all costs or "Total Expenses"
  (COGS plus operating expenses). ebitda: EBITDA. net_profit: net profit, or a bottom-line "Profit" row.
  units: units sold. row_quote: the whole row line exactly as printed. raw_values: the period cells, in order, without the Total cell.
  raw_total: the Total cell of a months table, else null.

"figures": period totals the deck states outside its tables (a callout, a summary box, a key-numbers slide), one per place:
${FIGURE_FIELDS.join(", ")}. operating_profit: a figure labelled operating profit. units: the number of units sold, or expected
to be sold, in the period. price_per_unit: the selling price of one unit.
tax_rate_pct: a stated tax rate (a percentage), including one in an assumptions table.
period: "year_N" or "fy_YYYY"; period_quote: text on that page naming the period ("First Year Projections", "Year 1"), copied exactly. Per-unit economics are not figures, except price_per_unit.
${QUOTE_RULES}

${pages}`);
        },

        async readCapTable(document) {
            return invokeStructured(model, CapTableReadSchema, "forensics_read_cap_table", `Read this cap table / round document.
- round_type: "priced" for an equity round with a pre- or post-money valuation; "safe_or_note" for a SAFE or convertible note. Quote the words that show it. Null if not stated.
- valuation_basis: "pre_money", "post_money" or "cap" for the valuation being asked. Null if not stated.
- round_date: the round's date as printed.
- amounts: any of ${CAP_AMOUNT_FIELDS.join(", ")} that the document prints. raise_amount is the money being raised now;
  ask_valuation is the valuation being asked. They are different numbers: never give one as the other. discount_pct is a percentage.
${QUOTE_RULES}

${document}`);
        },

        async readLedgerLayout(sample) {
            return invokeStructured(model, LedgerLayoutReadSchema, "forensics_ledger_layout", `This is a sample of a ledger or bank export. Describe its layout only; do not list transactions.
- source: quickbooks, mercury or brex if the export says so, else none.
- date_order: how dates are written: day_first (31/01/2025), month_first (01/31/2025) or year_first (2025-01-31).
- amount_layout: "signed" when one amount column shows outflows as negative; "debit_credit" when there are separate debit and credit columns.
- has_balance_column: true when each row ends with a running balance.
- currency: ISO code if shown, else null.
- sample_quote: one transaction row copied exactly from the page given in "page".

${sample}`);
        },

        async classifyTransactions(descriptions) {
            const list = descriptions.map((d, i) => `${i}: ${d}`).join("\n");
            const out = await invokeStructured(model, TransactionLabelsSchema, "forensics_classify_transactions", `Label each ledger description with one category: ${TXN_CATEGORIES.join(", ")}.
- revenue: money from customers for the product. cogs: direct costs of delivering it (hosting, payment fees, contractors on delivery).
- opex: salaries, rent, marketing, software, travel and other operating costs. financing: equity, loans, interest, investor money.
- transfer: moves between the company's own accounts. other: anything unclear.
Return one label per index.

${list}`);
            return out.labels;
        },

        async summarize(facts) {
            const out = await invokeStructured(model, SummarySchema, "forensics_summary", `Write a 2-3 sentence plain-language verdict for an investor from these facts only.
Name the document tier it rests on. Be neutral: report weaknesses as plainly as strengths. Do not add numbers that are not in the facts.

${facts}`);
            return out.summary;
        },
    };
}
