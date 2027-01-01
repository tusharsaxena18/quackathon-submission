// src\agents\financialForensics\tools\benford.ts
// First-digit Benford test on ledger amounts, scored by mean absolute deviation (Nigrini's conformity bands).
// It only means something on hundreds of naturally occurring amounts, so callers gate it on row count.

/** Benford's expected share of each first digit 1-9: log10(1 + 1/d). */
export const BENFORD_EXPECTED = Array.from({ length: 9 }, (_, i) => Math.log10(1 + 1 / (i + 1)));

/** "4.5e+2" starts with the first significant digit; zero has none. */
export const firstDigit = (value: number): number | null => {
    const d = Number(Math.abs(value).toExponential()[0]);
    return d >= 1 && d <= 9 ? d : null;
};

export interface BenfordResult {
    n: number;
    mad: number;
    observed: number[];
}

/** Amounts below 10 are dropped, as is usual: their first digit is not drawn from a wide enough range. */
export function benfordTest(amounts: number[]): BenfordResult {
    const digits = amounts.filter((a) => Math.abs(a) >= 10).map(firstDigit).filter((d): d is number => d !== null);
    const counts = Array(9).fill(0) as number[];
    for (const d of digits) counts[d - 1]!++;
    const n = digits.length;
    const observed = counts.map((c) => (n === 0 ? 0 : c / n));
    const mad = n === 0 ? 0 : observed.reduce((sum, p, i) => sum + Math.abs(p - BENFORD_EXPECTED[i]!), 0) / 9;
    return { n, mad, observed };
}
