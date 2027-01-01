// src\services\pdf\readPdf.ts
// PDF reading shared by every agent that takes uploaded documents: file checks, the text layer (with line breaks
// kept), the size limit for inline vision requests, and a content-hash cache for complete results.
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import pdfParse from "pdf-parse-fork";
import type { PageTranscript, PdfDocument, PdfPage } from "../../types/pdf";
import { PageTranscriptSchema } from "../../types/pdf";

// Gemini caps a whole inline request at 20 MB and the PDF travels base64-encoded (about 4/3 of its size),
// so the encoded size is what is checked, with headroom for the prompt. Larger files need the Files API.
export const MAX_INLINE_BASE64_BYTES = 19 * 1024 * 1024;
export const MIN_TEXT_LAYER_CHARS = 50;
// Bump when PdfDocument's shape or the transcription prompt changes, so stale cache entries are ignored.
const DOC_CACHE_VERSION = "v1";

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export async function isFile(p: string): Promise<boolean> {
    try {
        return (await fs.stat(p)).isFile();
    } catch {
        // A missing path just means the input is not a file path.
        return false;
    }
}

export const hasPdfHeader = (buffer: Buffer): boolean => buffer.subarray(0, 5).toString("latin1") === "%PDF-";
export const base64Size = (bytes: number): number => Math.ceil(bytes / 3) * 4;
export const fitsInline = (buffer: Buffer): boolean => base64Size(buffer.length) <= MAX_INLINE_BASE64_BYTES;

/**
 * The text layer, one entry per page with text. Items on the same baseline are joined with spaces and a new
 * baseline starts a new line, so table rows stay intact. Image-only PDFs often yield a few stray characters;
 * that counts as no text layer and returns [].
 */
export async function extractTextLayer(buffer: Buffer): Promise<{ pages: PdfPage[]; pageCount: number }> {
    const pages: PdfPage[] = [];
    // Small Buffers can be views into Node's shared pool; pdf.js reads the underlying ArrayBuffer and
    // ignores the view offset ("bad XRef entry"), so it gets a standalone copy of the bytes.
    const result = await pdfParse(new Uint8Array(buffer), {
        pagerender: async (pageData) => {
            const content = await pageData.getTextContent({ normalizeWhitespace: true });
            const lines: string[] = [];
            let current: string[] = [];
            let lastY: number | null = null;
            for (const item of content.items) {
                const y = item.transform[5] ?? null;
                // Half a point of tolerance: items on one visual line can differ by rounding.
                if (lastY !== null && y !== null && Math.abs(y - lastY) > 0.5 && current.length) {
                    lines.push(current.join(" "));
                    current = [];
                }
                current.push(item.str);
                lastY = y;
            }
            if (current.length) lines.push(current.join(" "));
            const text = lines.map((l) => l.replace(/[ \t]+/g, " ").trim()).filter((l) => l.length > 0).join("\n");
            pages.push({ page: pageData.pageNumber, text, source: "pdf-text" });
            return text;
        },
    });
    const withText = pages.filter((p) => p.text.length > 0).sort((a, b) => a.page - b.page);
    const totalChars = withText.reduce((n, p) => n + p.text.length, 0);
    return { pages: totalChars >= MIN_TEXT_LAYER_CHARS ? withText : [], pageCount: result.numpages };
}

/** Cache file for one PDF's bytes, the result format version, and the setup that produced it (e.g. model names). */
export function cacheFilePath(cacheDir: string, buffer: Buffer, version: string, tag: string): string {
    const hash = crypto.createHash("sha256").update(buffer).digest("hex");
    const tagHash = crypto.createHash("sha256").update(tag).digest("hex").slice(0, 12);
    return path.join(cacheDir, `${hash}.${version}.${tagHash}.json`);
}

/** An unreadable or invalid entry is ignored, so a stale write never feeds the pipeline. */
export async function readJsonCache<T>(file: string, isValid: (value: unknown) => value is T): Promise<T | null> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(await fs.readFile(file, "utf-8"));
    } catch {
        // Cache miss or unreadable entry: the caller reads the file afresh.
        return null;
    }
    return isValid(parsed) ? parsed : null;
}

export async function writeJsonCache(file: string, value: unknown): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(value), "utf-8");
}

export interface ReadPdfOptions {
    /** Per-page vision transcription (see visionTranscript.ts); null turns the vision pass off. */
    transcribe: ((pdfBase64: string) => Promise<PageTranscript>) | null;
    /** Files with a usable text layer and more pages than this skip vision: long ledgers are read from text. */
    maxVisionPages: number;
    cacheDir: string | null;
    cacheTag: string;
}

const isPdfDocument = (value: unknown): value is PdfDocument => {
    const doc = value as Partial<PdfDocument> | null;
    return doc !== null && typeof doc === "object" && Array.isArray(doc.pages) && typeof doc.file === "string"
        && typeof doc.page_count === "number" && (doc.vision === "succeeded" || doc.vision === "skipped");
};

/**
 * Reads one PDF into per-page text from the text layer and, where useful, a vision transcript (scanned pages,
 * chart images). Throws only for a missing or non-PDF file, or when neither pass produced any text.
 */
export async function readPdfDocument(filePath: string, options: ReadPdfOptions): Promise<PdfDocument> {
    const file = path.basename(filePath);
    if (!(await isFile(filePath))) throw new Error(`PDF file not found: ${file}`);
    const buffer = await fs.readFile(filePath);
    if (!hasPdfHeader(buffer)) throw new Error(`File is not a valid PDF: ${file}`);

    const cacheFile = options.cacheDir ? cacheFilePath(options.cacheDir, buffer, DOC_CACHE_VERSION, options.cacheTag) : null;
    if (cacheFile) {
        const cached = await readJsonCache(cacheFile, isPdfDocument);
        if (cached) return { ...cached, file, notes: [...cached.notes, "Read from the content-hash cache."] };
    }

    const notes: string[] = [];
    let textPages: PdfPage[] = [];
    let pageCount = 0;
    try {
        const layer = await extractTextLayer(buffer);
        textPages = layer.pages;
        pageCount = layer.pageCount;
    } catch (err) {
        // A broken text layer is recoverable: the vision pass can still read the pages.
        notes.push(`Text layer extraction failed (${errorMessage(err)}).`);
    }

    let visionPages: PdfPage[] = [];
    let vision: PdfDocument["vision"] = "skipped";
    if (!options.transcribe) {
        notes.push("Vision pass is switched off.");
    } else if (!fitsInline(buffer)) {
        notes.push(`Vision pass skipped: the PDF exceeds the inline request size limit (${buffer.length} bytes).`);
    } else if (textPages.length > 0 && pageCount > options.maxVisionPages) {
        notes.push(`Vision pass skipped: ${pageCount} pages with a text layer; long documents are read from text only.`);
    } else {
        try {
            const transcript = PageTranscriptSchema.parse(await options.transcribe(buffer.toString("base64")));
            visionPages = transcript.pages
                .filter((p) => p.text.trim().length > 0)
                .map((p) => ({ page: p.page, text: p.text.trim(), source: "vision" as const }));
            vision = "succeeded";
        } catch (err) {
            vision = "failed";
            notes.push(`Vision pass failed (${errorMessage(err)}).`);
        }
    }

    if (textPages.length === 0 && visionPages.length === 0) {
        throw new Error(`No text could be read from ${file}: no text layer, and the vision pass ${vision === "failed" ? "failed" : "did not run"}.`);
    }

    const doc: PdfDocument = {
        file,
        page_count: Math.max(pageCount, ...textPages.map((p) => p.page), ...visionPages.map((p) => p.page)),
        pages: [...textPages, ...visionPages],
        text_layer: textPages.length > 0,
        vision,
        notes,
    };
    // Only complete results are cached; a failed vision pass should be retried, not replayed.
    if (cacheFile && vision !== "failed") await writeJsonCache(cacheFile, { ...doc, notes: [] });
    return doc;
}
