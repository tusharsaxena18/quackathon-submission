// src\services\pdf\visionTranscript.ts
// Per-page vision transcription of a whole PDF: the OCR step for scanned pages and chart images. It only
// transcribes; agents locate values in the transcript and code checks every quote against it.
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { invokeStructured } from "../structuredLlm";
import { PageTranscriptSchema, type PageTranscript } from "../../types/pdf";

const TRANSCRIBE_PROMPT = `Transcribe this PDF page by page. "page" is the 1-based PDF page number.
- Copy every piece of text and every number exactly as printed, in reading order. Do not summarise, convert or round.
- Tables: one line per row, cells joined with " | ", header row first. Keep row labels and column headings.
- Charts: write the title, axis labels and every data label shown. Where a chart has no data labels, read the
  values off the axes and write each one as "approx. <value>" so it is never mistaken for a printed number.`;

export function createPageTranscriber(models: [BaseChatModel, ...BaseChatModel[]]) {
    return (pdfBase64: string): Promise<PageTranscript> =>
        invokeStructured(
            models,
            PageTranscriptSchema,
            "pdf_page_transcript",
            [
                { type: "file", mimeType: "application/pdf", data: pdfBase64 },
                { type: "text", text: TRANSCRIBE_PROMPT },
            ],
            // Each retry re-sends the PDF, so retries stay low; the timeout covers a fallback model too.
            { timeoutMs: 300_000, attempts: 2 },
        );
}
