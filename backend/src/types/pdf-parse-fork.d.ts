// Minimal typings for the subset of pdf-parse-fork the ingestion step uses (the package ships none).
declare module "pdf-parse-fork" {
    interface PdfTextItem {
        str: string;
        /** pdf.js transform matrix; index 5 is the baseline's y position, used to keep lines apart. */
        transform: number[];
    }

    interface PdfPageData {
        pageNumber: number;
        getTextContent(options?: { normalizeWhitespace?: boolean }): Promise<{ items: PdfTextItem[] }>;
    }

    interface PdfParseOptions {
        pagerender?: (pageData: PdfPageData) => Promise<string>;
        max?: number;
    }

    interface PdfParseResult {
        numpages: number;
        text: string;
    }

    function pdfParse(dataBuffer: Uint8Array, options?: PdfParseOptions): Promise<PdfParseResult>;
    export = pdfParse;
}
