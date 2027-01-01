// src\agents\financialForensics\tools\classify.ts
// Document classification and the data tier. The LLM names a document type with a quote; code checks the quote,
// picks one document per type, and derives the tier deterministically from what is present (PRD §6).
import type { PdfDocument } from "../../../types/pdf";
import type { ClassificationRead, ClassifiedDocument, FinancialDocType, Tier } from "../../../types/financialForensics";
import { quoteOnPage } from "./verify";

const EXCERPT_CHARS = 6_000;

/** The first two pages, text layer first: enough to tell a deck from a model, a ledger or a cap table. */
export function classificationExcerpt(doc: PdfDocument): string {
    const pages = doc.pages.filter((p) => p.page <= 2).sort((a, b) => a.page - b.page || a.source.localeCompare(b.source));
    return pages.map((p) => `=== page ${p.page} ===\n${p.text}`).join("\n\n").slice(0, EXCERPT_CHARS);
}

export function checkClassification(doc: PdfDocument, read: ClassificationRead): ClassifiedDocument {
    const verified = read.page <= Math.max(2, doc.page_count) && quoteOnPage(doc, read.page, read.quote);
    return { doc, doc_type: read.doc_type, evidence: verified ? { page: read.page, quote: read.quote } : null };
}

/** One document per type (the first given); extra copies are reported, not merged. */
export function selectDocuments(classified: ClassifiedDocument[]): { selected: ClassifiedDocument[]; notes: string[] } {
    const notes: string[] = [];
    const selected: ClassifiedDocument[] = [];
    for (const c of classified) {
        if (c.doc_type === "other") {
            notes.push(`${c.doc.file} is not a financial model, deck, ledger or cap table and was not used.`);
            continue;
        }
        if (selected.some((s) => s.doc_type === c.doc_type)) {
            notes.push(`${c.doc.file} is a second ${c.doc_type.replace("_", " ")}; only the first one given is used.`);
            continue;
        }
        if (!c.evidence) notes.push(`${c.doc.file} was classified as ${c.doc_type.replace("_", " ")} without a verifiable quote.`);
        selected.push(c);
    }
    return { selected, notes };
}

/** The tier rests on documents that yielded data, not on file names: a deck with no readable numbers counts as absent. */
export function tierFor(present: Set<FinancialDocType>): Tier | null {
    const model = present.has("financial_model");
    if (model && present.has("ledger_export")) return "ledger";
    if (model && present.has("pitch_deck")) return "model_and_deck";
    if (model) return "model_only";
    if (present.has("ledger_export")) return "ledger_only";
    if (present.has("pitch_deck")) return "deck_only";
    return null;
}
