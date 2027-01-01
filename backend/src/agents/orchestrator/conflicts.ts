// Finds where agents disagree. Only figures that mean the same thing are compared, and values are never averaged.
import { SOURCE_STRENGTHS, type AgentName, type AgentResult, type Conflict, type RevenueClaim } from "../../types/orchestrator";
import { formatNumber } from "./adapters/adapter";

/** Decks round their figures, so differences up to this share are not a disagreement. */
const ROUNDING_TOLERANCE = 0.01;

const fourDigits = (year: string): string => (year.length === 2 ? `20${year}` : year);

/** "FY25", "fy_2025", "FY 2024-25" and "2025" all become "FY2025"; null when the text names no single year. */
export function normalizeFiscalPeriod(period: string): string | null {
    const match = /^(?:fy|year)?[\s_'-]*(\d{4}|\d{2})(?:\s*[-/]\s*(\d{4}|\d{2}))?$/i.exec(period.trim());
    if (!match) return null;
    const [, start, end] = match;
    // A split year such as 2024-25 is named after the year it ends in.
    return `FY${fourDigits(end ?? start!)}`;
}

interface Claimed extends RevenueClaim { agent: AgentName }

const describe = (c: Claimed) => ({ agent: c.agent, value: `${c.currency} ${formatNumber(c.value)} (${c.period})`, source: c.source });
const differs = (a: number, b: number): boolean => Math.abs(a - b) > ROUNDING_TOLERANCE * Math.max(Math.abs(a), Math.abs(b));

function revenueConflicts(results: readonly AgentResult[]): Conflict[] {
    const claims: Claimed[] = results.flatMap((r) => (r.comparable.revenue ?? []).map((c) => ({ ...c, agent: r.agent_name })));
    const conflicts: Conflict[] = [];
    const agents = [...new Set(claims.map((c) => c.agent))];

    for (const [i, first] of agents.entries()) {
        for (const second of agents.slice(i + 1)) {
            const ofFirst = claims.filter((c) => c.agent === first);
            const ofSecond = claims.filter((c) => c.agent === second);
            const pairs = ofFirst.flatMap((a) => ofSecond.map((b) => [a, b] as const)).filter(([a, b]) => {
                const period = normalizeFiscalPeriod(a.period);
                return period !== null && period === normalizeFiscalPeriod(b.period) && a.currency.toUpperCase() === b.currency.toUpperCase();
            });
            if (pairs.length === 0) {
                conflicts.push({
                    field: "revenue", status: "not_comparable", values: [ofFirst[0]!, ofSecond[0]!].map(describe),
                    resolution: "The figures cover different periods or currencies, so they cannot be compared.",
                });
            }
            for (const [a, b] of pairs) {
                if (!differs(a.value, b.value)) continue;
                const gap = SOURCE_STRENGTHS.indexOf(a.strength) - SOURCE_STRENGTHS.indexOf(b.strength);
                const stronger = gap > 0 ? a : b;
                conflicts.push({
                    field: "revenue", values: [describe(a), describe(b)],
                    ...(gap === 0
                        ? { status: "unresolved" as const, resolution: "Both figures come from equally strong sources, so neither is preferred." }
                        : { status: "resolved" as const, resolution: `Used ${describe(stronger).value} from ${stronger.agent}: a ${stronger.strength.replace(/_/g, " ")} is the stronger source.` }),
                });
            }
        }
    }
    return conflicts;
}

const nameKey = (name: string): string => name.toLowerCase().replace(/\.(com|io|ai|in|co)$/, "").replace(/[^\p{L}\p{N}]/gu, "");

function competitorConflicts(results: readonly AgentResult[]): Conflict[] {
    const lists = results.filter((r) => r.comparable.competitors?.length).map((r) => ({ agent: r.agent_name, names: r.comparable.competitors!, sources: r.sources_used }));
    const conflicts: Conflict[] = [];
    for (const [i, a] of lists.entries()) {
        for (const b of lists.slice(i + 1)) {
            const missingFrom = (from: string[], other: string[]): string[] => from.filter((n) => !other.some((o) => nameKey(o) === nameKey(n)));
            const onlyA = missingFrom(a.names, b.names);
            const onlyB = missingFrom(b.names, a.names);
            if (onlyA.length === 0 && onlyB.length === 0) continue;
            const parts = [[a.agent, onlyA], [b.agent, onlyB]] as const;
            conflicts.push({
                field: "competitors", status: "unresolved",
                values: [a, b].map((l) => ({ agent: l.agent, value: l.names.join(", "), source: l.sources.join(", ") || "none given" })),
                resolution: `The lists differ (${parts.filter(([, names]) => names.length).map(([agent, names]) => `only ${agent}: ${names.join(", ")}`).join("; ")}). Both are kept; confirm which ones customers really compare.`,
            });
        }
    }
    return conflicts;
}

export const findConflicts = (results: readonly AgentResult[]): Conflict[] => [...revenueConflicts(results), ...competitorConflicts(results)];
