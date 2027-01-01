// src\tests\financialForensics\pdf.test.ts
// The shared PDF reader on real PDF bytes: line breaks kept, non-PDFs refused, vision skipped for long documents.
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import test from "node:test";
import { readPdfDocument } from "../../services/pdf/readPdf";
import { writeLinesPdf } from "./fixtures/linesPdf";

const writePdf = (lines: string[]) => writeLinesPdf([lines], "ledger.pdf");

const LINES = [
    "Date Description Amount Balance",
    "2025-01-05 Stripe payout 41230.00 1912400.00",
    "2025-01-12 AWS hosting -9812.00 1902588.00",
];

test("the text layer keeps one line per row", async () => {
    const doc = await readPdfDocument(writePdf(LINES), { transcribe: null, maxVisionPages: 40, cacheDir: null, cacheTag: "t" });
    assert.equal(doc.text_layer, true);
    assert.equal(doc.vision, "skipped");
    assert.deepEqual(doc.pages[0]!.text.split("\n"), LINES);
    assert.equal(doc.file, "ledger.pdf");
});

test("a non-PDF file is refused, and long text-layer documents skip the vision pass", async () => {
    const notPdf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ff-pdf-")), "fake.pdf");
    fs.writeFileSync(notPdf, "hello");
    await assert.rejects(readPdfDocument(notPdf, { transcribe: null, maxVisionPages: 40, cacheDir: null, cacheTag: "t" }), /not a valid PDF/);

    let calls = 0;
    const transcribe = async () => {
        calls++;
        return { pages: [{ page: 1, text: "vision text" }] };
    };
    const skipped = await readPdfDocument(writePdf(LINES), { transcribe, maxVisionPages: 0, cacheDir: null, cacheTag: "t" });
    assert.equal(calls, 0);
    assert.match(skipped.notes[0]!, /read from text only/);

    const both = await readPdfDocument(writePdf(LINES), { transcribe, maxVisionPages: 40, cacheDir: null, cacheTag: "t" });
    assert.equal(calls, 1);
    assert.deepEqual(both.pages.map((p) => p.source), ["pdf-text", "vision"]);
});

test("a complete read is cached by content; a failed vision pass is not", async () => {
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "ff-cache-"));
    const file = writePdf(LINES);
    let calls = 0;
    const failing = async (): Promise<{ pages: { page: number; text: string }[] }> => {
        calls++;
        throw new Error("quota");
    };
    const first = await readPdfDocument(file, { transcribe: failing, maxVisionPages: 40, cacheDir, cacheTag: "t" });
    assert.equal(first.vision, "failed");
    await readPdfDocument(file, { transcribe: failing, maxVisionPages: 40, cacheDir, cacheTag: "t" });
    assert.equal(calls, 2, "a failed pass is retried, not replayed");

    const ok = async () => ({ pages: [{ page: 1, text: "vision text" }] });
    await readPdfDocument(file, { transcribe: ok, maxVisionPages: 40, cacheDir, cacheTag: "t" });
    const cached = await readPdfDocument(file, { transcribe: failing, maxVisionPages: 40, cacheDir, cacheTag: "t" });
    assert.equal(cached.vision, "succeeded");
    assert.match(cached.notes.join(" "), /cache/);
    assert.equal(calls, 2);
});
