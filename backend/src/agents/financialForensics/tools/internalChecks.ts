// Internal consistency of one deck's own numbers: a printed total against its rows, P&L identities column by column,
// and a period figure the deck repeats on several slides. Pure arithmetic on verified values; the graph turns the
// findings into anomalies with the tier's method confidence.
import type {
    ConsistencyCheck,
    DeckExtraction,
    DeckTableRow,
    FigureField,
    Severity,
    TableField,
} from "../../../types/financialForensics";
import type { ForensicsConfig } from "../config";
import { gapPct, round } from "./verify";

export interface InternalFinding {
    location: string;
    severity: Severity;
    explanation: string;
    /** A value involved was read only from the vision transcript. */
    vision: boolean;
}

interface Candidate {
    value: number;
    where: string;
    vision: boolean;
}

const LABEL: Record<FigureField, string> = {
    revenue: "revenue", cogs: "COGS", gross_profit: "gross profit", opex: "operating expenses", total_costs: "total expenses", ebitda: "EBITDA",
    net_profit: "net profit", units: "units sold", operating_profit: "operating profit", price_per_unit: "price per unit",
    tax_rate_pct: "tax rate",
};

const fmt = (n: number): string => round(n).toLocaleString("en-US");
const sum = (values: number[]): number => values.reduce((n, v) => n + v, 0);

export function periodLabel(period: string): string {
    const year = /^year_(\d+)$/.exec(period);
    return year ? `Year ${year[1]}` : period.replace(/^fy_/, "FY");
}

export const internalSeverity = (gap: number, config: ForensicsConfig["internal"]): Severity | null =>
    gap <= config.rounding_pct ? null : gap <= config.low_max_pct ? "low" : gap <= config.medium_max_pct ? "medium" : "high";

/** Symmetric gap, so neither copy of a repeated figure is privileged; a sign flip counts as more than 100%. */
const spreadPct = (a: number, b: number): number => {
    const scale = Math.max(Math.abs(a), Math.abs(b));
    return scale === 0 ? 0 : (Math.abs(a - b) / scale) * 100;
};

function totalChecks(rows: DeckTableRow[], config: ForensicsConfig["internal"], checks: ConsistencyCheck[], findings: InternalFinding[]): void {
    for (const row of rows) {
        if (row.columns !== "months" || row.printed_total === null) continue;
        const added = sum(row.cells);
        const gap = gapPct(row.printed_total, added);
        const severity = internalSeverity(gap, config);
        const location = `pitch deck page ${row.page}: ${LABEL[row.field]} row total (${periodLabel(row.period!)})`;
        checks.push({ check: `${LABEL[row.field]} total = sum of its ${row.cells.length} month cells`, document: "pitch_deck", location, expected: added, found: row.printed_total, passed: severity === null });
        if (!severity) continue;
        findings.push({
            location,
            severity,
            explanation: `The ${LABEL[row.field]} row on page ${row.page} prints a ${periodLabel(row.period!)} total of ${fmt(row.printed_total)}, but its ${row.cells.length} monthly cells add up to ${fmt(added)} (${round(gap, 1)}% apart).`,
            vision: row.from_vision,
        });
    }
}

interface Identity {
    name: string;
    found: TableField;
    /** Expected value of `found` per column, from the other rows. */
    expected: (cell: (field: TableField) => number) => number;
    needs: TableField[];
}

const IDENTITIES: Identity[] = [
    { name: "gross profit = revenue - COGS", found: "gross_profit", needs: ["revenue", "cogs"], expected: (c) => c("revenue") - c("cogs") },
    { name: "EBITDA = gross profit - operating expenses", found: "ebitda", needs: ["gross_profit", "opex"], expected: (c) => c("gross_profit") - c("opex") },
];

function identityChecks(
    rows: DeckTableRow[],
    taxRates: Map<string, Candidate>,
    config: ForensicsConfig["internal"],
    checks: ConsistencyCheck[],
    findings: InternalFinding[],
): void {
    const tables = new Map<number, DeckTableRow[]>();
    for (const row of rows) if (row.columns === "months") tables.set(row.table, [...(tables.get(row.table) ?? []), row]);

    for (const tableRows of tables.values()) {
        const byField = new Map<TableField, DeckTableRow>();
        for (const row of tableRows) if (!byField.has(row.field)) byField.set(row.field, row);
        const { page, period } = tableRows[0]!;
        const columns = Math.min(...[...byField.values()].map((r) => r.cells.length));
        const vision = tableRows.some((r) => r.from_vision);

        const report = (name: string, failures: { column: number; expected: number; found: number; gap: number }[], explain: (worst: { column: number; expected: number; found: number }) => string) => {
            const worst = failures.sort((a, b) => b.gap - a.gap)[0];
            const severity = worst ? internalSeverity(worst.gap, config) : null;
            const location = `pitch deck page ${page}: ${name} (${periodLabel(period!)})`;
            checks.push({ check: name, document: "pitch_deck", location, expected: worst?.expected ?? 0, found: worst?.found ?? 0, passed: severity === null });
            if (worst && severity) findings.push({ location, severity, explanation: `${explain(worst)} ${failures.length} of ${columns} months disagree.`, vision });
        };

        for (const identity of IDENTITIES) {
            const found = byField.get(identity.found);
            const inputs = identity.needs.map((f) => byField.get(f));
            if (!found || inputs.some((r) => !r)) continue;
            const failures = [];
            for (let i = 0; i < columns; i++) {
                const expected = identity.expected((f) => byField.get(f)!.cells[i]!);
                const gap = gapPct(found.cells[i]!, expected);
                if (internalSeverity(gap, config)) failures.push({ column: i, expected, found: found.cells[i]!, gap });
            }
            report(identity.name, failures, (w) => `On page ${page}, ${identity.name} does not hold: month ${w.column + 1} prints ${LABEL[identity.found]} ${fmt(w.found)} where the other rows give ${fmt(w.expected)}.`);
        }

        // With a stated tax rate, profit after tax cannot exceed EBITDA x (1 - rate) while EBITDA is positive.
        const tax = taxRates.get(period!);
        const net = byField.get("net_profit");
        const ebitda = byField.get("ebitda");
        if (!tax || !net || !ebitda) continue;
        const failures = [];
        for (let i = 0; i < columns; i++) {
            const e = ebitda.cells[i]!;
            if (e <= 0) continue;
            const ceiling = e * (1 - tax.value / 100);
            const gap = gapPct(net.cells[i]!, ceiling);
            if (net.cells[i]! > ceiling && internalSeverity(gap, config)) failures.push({ column: i, expected: ceiling, found: net.cells[i]!, gap });
        }
        report(`net profit after a ${tax.value}% tax <= EBITDA x (1 - ${tax.value}%)`, failures,
            (w) => `On page ${page}, net profit after tax is higher than a ${tax.value}% tax allows (rate stated at ${tax.where}): month ${w.column + 1} shows ${fmt(w.found)}, at most ${fmt(w.expected)} is possible from EBITDA of ${fmt(ebitda.cells[w.column]!)}.`);
    }
}

function repeatedFigures(deck: DeckExtraction): Map<string, Candidate[]> {
    const groups = new Map<string, Candidate[]>();
    const add = (field: FigureField, period: string, candidate: Candidate) => {
        const key = `${field}|${period}`;
        groups.set(key, [...(groups.get(key) ?? []), candidate]);
    };
    for (const f of deck.figures) {
        if (f.record.value !== null) add(f.field, f.period, { value: f.record.value, where: `page ${f.record.page}`, vision: f.from_vision });
    }
    for (const row of deck.tables) {
        if (row.columns === "years") {
            row.cells.forEach((value, i) => add(row.field, row.column_periods[i]!, { value, where: `page ${row.page}, ${LABEL[row.field]} row, ${periodLabel(row.column_periods[i]!)} column`, vision: row.from_vision }));
        } else if (row.printed_total !== null) {
            add(row.field, row.period!, { value: row.printed_total, where: `page ${row.page}, ${LABEL[row.field]} row total`, vision: row.from_vision });
        } else {
            // No printed total: the row's sum is what this table says the period comes to.
            add(row.field, row.period!, { value: sum(row.cells), where: `page ${row.page}, calculated as the sum of the ${row.cells.length} monthly ${LABEL[row.field]} cells`, vision: row.from_vision });
        }
    }
    return groups;
}

function repeatedChecks(deck: DeckExtraction, config: ForensicsConfig["internal"], checks: ConsistencyCheck[], findings: InternalFinding[]): void {
    for (const [key, candidates] of repeatedFigures(deck)) {
        if (candidates.length < 2) continue;
        const [field, period] = key.split("|") as [FigureField, string];
        const first = candidates[0]!;
        const farthest = candidates.reduce((a, b) => (spreadPct(b.value, first.value) > spreadPct(a.value, first.value) ? b : a));
        const gap = Math.max(...candidates.flatMap((a) => candidates.map((b) => spreadPct(a.value, b.value))));
        const severity = internalSeverity(gap, config);
        const label = `${LABEL[field]} for ${periodLabel(period)}`;
        const pages = [...new Set(candidates.map((c) => Number(/^page (\d+)/.exec(c.where)?.[1])))].sort((a, b) => a - b);
        const location = `pitch deck: ${label}, pages ${pages.join(", ")}`;
        checks.push({ check: `${label} is the same wherever the deck gives it`, document: "pitch_deck", location, expected: first.value, found: farthest.value, passed: severity === null });
        if (!severity) continue;
        // Equal values are listed together so the reader sees which slides agree with which.
        const byValue = new Map<number, string[]>();
        for (const c of candidates) byValue.set(c.value, [...(byValue.get(c.value) ?? []), c.where]);
        findings.push({
            location,
            severity,
            explanation: `The deck gives ${label} ${byValue.size} different ways: ${[...byValue].map(([v, wheres]) => `${fmt(v)} (${wheres.join("; ")})`).join(", ")}. The largest gap is ${round(gap, 1)}%.`,
            vision: candidates.some((c) => c.vision),
        });
    }
}

export function internalConsistency(deck: DeckExtraction, config: ForensicsConfig["internal"]): { checks: ConsistencyCheck[]; findings: InternalFinding[] } {
    const checks: ConsistencyCheck[] = [];
    const findings: InternalFinding[] = [];
    const taxRates = new Map(deck.figures
        .filter((f) => f.field === "tax_rate_pct" && f.record.value !== null)
        .map((f) => [f.period, { value: f.record.value!, where: `page ${f.record.page}`, vision: f.from_vision }] as const));
    totalChecks(deck.tables, config, checks, findings);
    identityChecks(deck.tables, taxRates, config, checks, findings);
    repeatedChecks(deck, config, checks, findings);
    return { checks, findings };
}
