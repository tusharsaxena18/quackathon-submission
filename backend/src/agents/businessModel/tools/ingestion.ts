import fs from "fs/promises";
import path from "path";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
    NormalizedDoc,
    SourcedMetric,
    SourcedTable,
    SourcedText,
    TraceEvent,
    VisionExtraction,
    VisionExtractionSchema,
} from "../../../types/businessModel";
import {
    base64Size,
    cacheFilePath,
    extractTextLayer,
    fitsInline,
    hasPdfHeader,
    isFile,
    readJsonCache,
    writeJsonCache,
} from "../../../services/pdf/readPdf";
import { invokeStructured } from "../../../services/structuredLlm";
import { traceEvent } from "./trace";

// Bump when the NormalizedDoc shape or the vision prompt changes, so stale cache entries are ignored.
const CACHE_VERSION = "v4";

export interface IngestionOptions {
    extractVision: (pdfBase64: string) => Promise<VisionExtraction>;
    /** Directory for the content-hash cache of complete ingestion results; null disables caching. */
    cacheDir: string | null;
    /** Identifies the vision setup (e.g. model names), so switching models does not replay another model's extraction. */
    cacheTag: string;
    /** Whether the document is a PDF path or text; guessed from its ending when left out. */
    kind?: "path" | "text";
}

export interface IngestionResult {
    doc: NormalizedDoc;
    events: TraceEvent[];
}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Carries the events logged before the failure, so the trace shows why ingestion gave up. */
export class IngestionError extends Error {
    constructor(message: string, readonly events: TraceEvent[]) {
        super(message);
        this.name = "IngestionError";
    }
}

const VISION_PROMPT = `You are reading a startup pitch deck PDF. Slide numbers are the PDF page numbers (1-based).
1. "slides": for every slide, transcribe the key text and numbers as plain prose (multi-column layouts in reading order).
2. "tables": reproduce every literal table with its slide, title, headers, and one string per row with cells joined by " | ".
3. "metrics": every financial or unit-economics figure visible (CAC, LTV, payback, price, gross margin, COGS, revenue,
   churn, ARPU, marketing spend, new customers, ...). "read_from" is where it appears: "text", "table", or "chart"
   (read off a graph or infographic). For chart reads give your best low/high estimate around the value; otherwise
   low and high are null. Keep the deck's own currency and units; do not convert.`;

/**
 * Vision-model pass over the whole PDF: catches tables and numbers that only exist inside charts.
 * Takes a primary model plus fallbacks, so a stronger model with a small free quota can be tried first.
 */
export function createVisionExtractor(models: [BaseChatModel, ...BaseChatModel[]]) {
    return (pdfBase64: string): Promise<VisionExtraction> =>
        invokeStructured(
            models,
            VisionExtractionSchema,
            "business_model_vision_extraction",
            [
                { type: "file", mimeType: "application/pdf", data: pdfBase64 },
                { type: "text", text: VISION_PROMPT },
            ],
            // Reading a whole deck takes longer, and each retry re-sends the PDF, so keep retries low.
            // The timeout covers the fallback model too, hence the extra headroom.
            { timeoutMs: 300_000, attempts: 2 },
        );
}

/**
 * Splits a raw text deck into sections on "Slide N" / "Page N" headings so citations keep
 * their slide numbers; text with no headings becomes a single unnumbered block.
 */
export function parseTextBlob(text: string): SourcedText[] {
    const sections: { page: number | null; lines: string[] }[] = [{ page: null, lines: [] }];
    for (const line of text.split(/\r?\n/)) {
        const heading = line.match(/^\s*(?:slide|page)\s+(\d+)\b/i);
        if (heading?.[1]) sections.push({ page: Number(heading[1]), lines: [] });
        sections[sections.length - 1]!.lines.push(line);
    }

    return sections
        .map((s) => ({ page: s.page, text: s.lines.join("\n").trim() }))
        .filter((s) => s.text.length > 0)
        .map((s, i) => ({ id: `tb${i + 1}`, page: s.page, text: s.text, source: "text-blob" as const }));
}

/** The shared text layer, flattened to one line per slide as the field mapper has always read it. */
async function extractPdfText(buffer: Buffer): Promise<SourcedText[]> {
    const { pages } = await extractTextLayer(buffer);
    return pages.map((p) => ({ id: `pt${p.page}`, page: p.page, text: p.text.replace(/\s+/g, " ").trim(), source: "pdf-text" as const }));
}

export function normalizeVision(vision: VisionExtraction): Pick<NormalizedDoc, "texts" | "tables" | "metrics"> {
    const texts: SourcedText[] = vision.slides
        .filter((s) => s.text.trim().length > 0)
        .map((s, i) => ({ id: `vt${i + 1}`, page: s.slide, text: s.text.trim(), source: "vision" }));

    const tables: SourcedTable[] = vision.tables.map((t, i) => ({
        id: `tbl${i + 1}`,
        page: t.slide,
        title: t.title,
        headers: t.headers,
        rows: t.rows,
    }));

    const metrics: SourcedMetric[] = vision.metrics.map((m, i) => ({
        id: `m${i + 1}`,
        label: m.label,
        value: m.value,
        // Only chart reads are estimates; text and table values are exact as written.
        range: m.read_from === "chart" && m.low !== null && m.high !== null ? { low: m.low, high: m.high } : null,
        unit: m.unit,
        page: m.slide,
        readFrom: m.read_from,
        context: m.context,
    }));

    return { texts, tables, metrics };
}

// An entry from an older or corrupted write is ignored rather than fed into the pipeline.
const isCompleteDoc = (value: unknown): value is NormalizedDoc => {
    const doc = value as Partial<NormalizedDoc> | null;
    return doc !== null && typeof doc === "object"
        && Array.isArray(doc.texts) && Array.isArray(doc.tables) && Array.isArray(doc.metrics)
        && Array.isArray(doc.sourcesUsed) && doc.visionSucceeded === true;
};

/**
 * Document ingestion + normalization. A PDF path gets a text-layer pass and a vision pass
 * (slides, tables and chart values); anything else is treated as an already-extracted text blob.
 */
export async function ingestDocument(document: string, options: IngestionOptions): Promise<IngestionResult> {
    const events: TraceEvent[] = [];
    // Text that merely ends in ".pdf" must never be opened as a file.
    const looksLikePdf = options.kind !== "text" && document.trim().toLowerCase().endsWith(".pdf");

    if (!looksLikePdf) {
        // A bare path to a non-PDF file would otherwise be analysed as if the path itself were the deck.
        const candidate = document.trim();
        if (options.kind !== "text" && !/\s/.test(candidate) && (await isFile(path.resolve(candidate)))) {
            throw new Error(`Unsupported document type: ${path.basename(candidate)} (expected a PDF path or extracted text)`);
        }
        const texts = parseTextBlob(document);
        events.push(traceEvent("ingestion", "Input treated as a text blob; vision pass skipped", {
            sections: texts.length,
            chars: document.length,
        }));
        return {
            doc: { texts, tables: [], metrics: [], sourcesUsed: ["text-blob"], visionAttempted: false, visionSucceeded: false },
            events,
        };
    }

    const filePath = path.resolve(document.trim());
    if (!(await isFile(filePath))) throw new Error(`PDF file not found: ${path.basename(filePath)}`);

    const buffer = await fs.readFile(filePath);
    if (!hasPdfHeader(buffer)) {
        throw new Error(`File is not a valid PDF: ${path.basename(filePath)}`);
    }

    let cacheFile: string | null = null;
    if (options.cacheDir) {
        cacheFile = cacheFilePath(options.cacheDir, buffer, CACHE_VERSION, options.cacheTag);
        const cached = await readJsonCache(cacheFile, isCompleteDoc);
        if (cached) {
            events.push(traceEvent("ingestion", "Using cached ingestion result", { hash: path.basename(cacheFile).split(".")[0] }));
            return { doc: cached, events };
        }
    }

    let pdfTexts: SourcedText[] = [];
    try {
        pdfTexts = await extractPdfText(buffer);
        events.push(traceEvent("ingestion", `Text layer: ${pdfTexts.length} pages with text`));
    } catch (err) {
        // A broken text layer is recoverable: the vision pass can still read the slides.
        events.push(traceEvent("ingestion", "Text layer extraction failed", { error: errorMessage(err) }));
    }

    let vision: Pick<NormalizedDoc, "texts" | "tables" | "metrics"> = { texts: [], tables: [], metrics: [] };
    let visionSucceeded = false;
    const base64Bytes = base64Size(buffer.length);
    if (!fitsInline(buffer)) {
        events.push(traceEvent("ingestion", "Vision pass skipped: PDF exceeds the inline request size limit", {
            bytes: buffer.length,
            base64_bytes: base64Bytes,
        }));
    } else {
        try {
            vision = normalizeVision(VisionExtractionSchema.parse(await options.extractVision(buffer.toString("base64"))));
            visionSucceeded = true;
            events.push(traceEvent("ingestion", "Vision pass complete", {
                slides: vision.texts.length,
                tables: vision.tables.length,
                metrics: vision.metrics.length,
                chart_reads: vision.metrics.filter((m) => m.readFrom === "chart").length,
            }));
        } catch (err) {
            events.push(traceEvent("ingestion", "Vision pass failed", { error: errorMessage(err) }));
        }
    }

    if (pdfTexts.length === 0 && !visionSucceeded) {
        throw new IngestionError("No content could be extracted: the PDF has no text layer and the vision pass did not succeed.", events);
    }

    const doc: NormalizedDoc = {
        texts: [...pdfTexts, ...vision.texts],
        tables: vision.tables,
        metrics: vision.metrics,
        sourcesUsed: [
            ...(pdfTexts.length ? ["pdf-parse-fork"] : []),
            ...(visionSucceeded ? ["gemini-vision-extraction"] : []),
        ],
        visionAttempted: true,
        visionSucceeded,
    };

    // Only complete results are cached; a degraded run should be retried, not replayed.
    if (cacheFile && visionSucceeded) {
        await writeJsonCache(cacheFile, doc);
    }
    return { doc, events };
}

/** Renders the normalized doc as labelled text for the LLM steps, keeping slide numbers visible. */
export function renderNormalizedDoc(doc: NormalizedDoc, maxChars = 120_000): string {
    const parts: string[] = ["=== TEXT (labelled by source and slide) ==="];
    for (const t of doc.texts) {
        parts.push(`[${t.source}${t.page !== null ? ` slide ${t.page}` : ""}] ${t.text}`);
    }

    if (doc.tables.length) {
        parts.push("\n=== TABLES ===");
        for (const tb of doc.tables) {
            parts.push(`[table slide ${tb.page ?? "?"}] ${tb.title}`, tb.headers.join(" | "), ...tb.rows);
        }
    }

    if (doc.metrics.length) {
        parts.push("\n=== FIGURES SEEN BY THE VISION PASS (read-from tagged) ===");
        for (const m of doc.metrics) {
            const range = m.range ? ` (estimated range ${m.range.low} to ${m.range.high})` : "";
            parts.push(`[slide ${m.page ?? "?"}, read from ${m.readFrom}] ${m.label} = ${m.value ?? "n/a"} ${m.unit ?? ""}${range}. ${m.context}`);
        }
    }

    const out = parts.join("\n");
    return out.length > maxChars ? `${out.slice(0, maxChars)}\n[truncated]` : out;
}
