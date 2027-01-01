// Tells "nothing was found" apart from "the search engines were blocked". SearXNG answers HTTP 200 with thin or
// irrelevant results when its engines are suspended, so without this a blocked search looks like a real finding.
import { z } from "zod";
import type { SearchCategory, SearchHealth } from "../../types/search";

const EngineStatusSchema = z.object({
    results: z.array(z.object({ engines: z.array(z.string()).optional() }).loose()).default([]),
    /** Pairs of engine name and reason, e.g. ["brave", "Suspended: too many requests"]. */
    unresponsive_engines: z.array(z.array(z.string()).min(1)).default([]),
}).loose();

export interface EngineStatus {
    /** At least as many engines were blocked as returned results. */
    degraded: boolean;
    blocked: string[];
}

export function engineStatus(response: unknown): EngineStatus {
    const parsed = EngineStatusSchema.safeParse(response);
    if (!parsed.success) return { degraded: false, blocked: [] };
    const blocked = [...new Set(parsed.data.unresponsive_engines.map((e) => e[0]!))];
    const answered = new Set(parsed.data.results.flatMap((r) => r.engines ?? []));
    return { degraded: blocked.length > 0 && blocked.length >= answered.size, blocked };
}

/** Collects the engine status of every search in one run. */
export class SearchHealthLog {
    private readonly entries: (EngineStatus & { category: SearchCategory })[] = [];

    record(category: SearchCategory, response: unknown): void {
        this.entries.push({ category, ...engineStatus(response) });
    }

    read(category: SearchCategory): SearchHealth {
        const entries = this.entries.filter((e) => e.category === category);
        const degraded = entries.filter((e) => e.degraded);
        return { searches: entries.length, degraded: degraded.length, blocked_engines: [...new Set(degraded.flatMap((e) => e.blocked))] };
    }
}

export const mostlyBlocked = (health: SearchHealth | undefined): boolean =>
    health !== undefined && health.degraded > 0 && health.degraded >= health.searches / 2;

/** A sentence for the report, or null when search worked. */
export function blockedSearchNote(health: SearchHealth | undefined): string | null {
    if (!health || health.degraded === 0) return null;
    return `Web search was ${mostlyBlocked(health) ? "mostly" : "partly"} blocked: in ${health.degraded} of ${health.searches} searches, at least half of the engines did not respond (${health.blocked_engines.join(", ")}). Missing results are not evidence that nothing exists; run this again later.`;
}
