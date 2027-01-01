// Shared PDF reading types: what any agent gets back from src/services/pdf.
import { z } from "zod";

export interface PdfPage {
    /** 1-based PDF page number. */
    page: number;
    /** Text-layer pages keep their line breaks, so table rows and ledger rows stay on separate lines. */
    text: string;
    source: "pdf-text" | "vision";
}

export type VisionStatus = "succeeded" | "failed" | "skipped";

export interface PdfDocument {
    /** File name only; full paths are never put in outputs or traces. */
    file: string;
    page_count: number;
    /** Text-layer pages and vision-transcript pages; a page can appear once from each source. */
    pages: PdfPage[];
    text_layer: boolean;
    vision: VisionStatus;
    /** Why the vision pass was skipped or failed, and cache hits, for the caller's trace. */
    notes: string[];
}

export const PageTranscriptSchema = z.object({
    pages: z.array(z.object({ page: z.number().int().min(1), text: z.string() })),
});
export type PageTranscript = z.infer<typeof PageTranscriptSchema>;
