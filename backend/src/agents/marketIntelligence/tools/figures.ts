// src\agents\marketIntelligence\tools\figures.ts
// Metadata discipline at collection time (spec §6 step 1, §9). A figure is kept only when its number, quote,
// publish year and methodology can all be found in the source itself. Everything the LLM read is checked here.
import { publisherOf } from "../../../services/search/domains";
import { quoteInSource, sourceAt } from "../../../services/search/sourceText";
import { amountInText, currencyCode, scaleInText, scaled } from "../../../services/text/numbers";
import type {
    DiscardedFigure,
    FigureRead,
    MarketFigure,
    PopulationCount,
    PopulationRead,
    SourceText,
} from "../../../types/marketIntelligence";

const yearFromDate = (date: string | null): number | null => {
    const match = date ? /\b(19|20)\d{2}\b/.exec(date) : null;
    return match ? Number(match[0]) : null;
};

const sourceBody = (source: SourceText): string => `${source.title} ${source.text} ${source.url}`;

export interface FigureCheck {
    figures: MarketFigure[];
    discarded: DiscardedFigure[];
    /** Reads whose number checks out but whose publish year or methodology is missing: worth one page fetch. */
    needsPage: { read: FigureRead; source: SourceText; missing: string }[];
}

export function checkFigureReads(reads: FigureRead[], sources: SourceText[], round: number, idPrefix: string, currentYear: number): FigureCheck {
    const out: FigureCheck = { figures: [], discarded: [], needsPage: [] };
    reads.forEach((read, i) => {
        const source = sourceAt(sources, read.source_index);
        if (!source) return;
        const discard = (reason: string) => out.discarded.push({ url: source.url, quote: read.quote, reason });

        if (!(read.amount > 0)) return discard("no positive amount");
        if (!quoteInSource(read.quote, source)) return discard("quote not found in the source");
        if (!amountInText(read.amount, read.quote) || !scaleInText(read.scale, read.quote)) return discard("the number is not in the quote");
        const currency = currencyCode(read.currency, read.quote);
        if (!currency) return discard("no currency stated");
        if (!read.definition.trim()) return discard("no market definition");

        const body = sourceBody(source);
        const publishYear = yearFromDate(source.published_at)
            ?? (read.publish_year !== null && body.includes(String(read.publish_year)) ? read.publish_year : null);
        const methodologyFound = read.methodology !== null && read.methodology_quote !== null && quoteInSource(read.methodology_quote, source);
        if (publishYear === null || !methodologyFound) {
            out.needsPage.push({ read, source, missing: publishYear === null ? "publish year" : "methodology" });
            return;
        }
        if (publishYear > currentYear) return discard("publish year is in the future");

        const cagr = read.cagr_pct !== null && amountInText(read.cagr_pct, body) ? read.cagr_pct / 100 : null;
        out.figures.push({
            id: `${idPrefix}${i}`,
            value: scaled(read.amount, read.scale),
            currency,
            // A figure that names no year describes the market when it was published.
            market_year: read.market_year ?? publishYear,
            publish_year: publishYear,
            definition: read.definition.trim(),
            geography: read.geography?.trim() || "unspecified",
            methodology: read.methodology!,
            stated_cagr: cagr,
            quote: read.quote,
            url: source.url,
            publisher: publisherOf(source.url) ?? source.url,
            round,
        });
    });
    return out;
}

export function checkPopulationReads(reads: PopulationRead[], sources: SourceText[]): { counts: PopulationCount[]; rejected: number } {
    const counts: PopulationCount[] = [];
    let rejected = 0;
    reads.forEach((read, i) => {
        const source = sourceAt(sources, read.source_index);
        const valid = source && read.amount > 0 && quoteInSource(read.quote, source) && amountInText(read.amount, read.quote) && scaleInText(read.scale, read.quote);
        if (!valid) {
            rejected++;
            return;
        }
        counts.push({
            id: `p${i}`,
            count: Math.round(scaled(read.amount, read.scale)),
            description: read.description.trim(),
            geography: read.geography?.trim() || "unspecified",
            year: read.year,
            quote: read.quote,
            url: source.url,
            publisher: publisherOf(source.url) ?? source.url,
        });
    });
    return { counts, rejected };
}
