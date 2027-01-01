// src\tests\financialForensics\live\financialForensics.live.test.ts
// Real Gemini on generated PDFs (a model, a deck and a term sheet with a real text layer). Checks the extraction
// guardrail end to end: every stated value must quote its page. Skipped unless a Gemini key is configured.
// Run: npm run test:financial-forensics-live
import assert from "node:assert/strict";
import test from "node:test";
import { runFinancialForensicsAgent } from "../../../agents/financialForensics/financialForensicsAgent";
import { FinancialForensicsOutputSchema, type ValueRecord } from "../../../types/financialForensics";
import { writeLinesPdf } from "../fixtures/linesPdf";
import { capTableDocument, deckDocument, defaultModel, modelDocument } from "../harness";

const configured = Object.keys(process.env).some((k) => /^GEMINI_KEY_\d+$/.test(k));

test("live: model + deck + term sheet PDFs give a schema-valid, quote-backed output", { skip: !configured && "GEMINI_KEY_n not set", timeout: 900_000 }, async () => {
    const pages = (doc: { pages: { text: string }[] }) => doc.pages.map((p) => p.text.split("\n"));
    const files = [
        writeLinesPdf(pages(modelDocument(defaultModel()).doc), "model.pdf"),
        writeLinesPdf(pages(deckDocument({ arr: "$762K", burn: "$61K", runway: "26 months" }).doc), "deck.pdf"),
        writeLinesPdf(pages(capTableDocument().doc), "round.pdf"),
    ];
    const out = await runFinancialForensicsAgent({ company_id: "live-test", stage: "seed", category: "saas", files }, { cacheDir: null });

    assert.doesNotThrow(() => FinancialForensicsOutputSchema.parse(out));
    assert.notEqual(out.status, "failed", out.findings.limitations.join("\n"));
    const records: ValueRecord[] = [
        ...Object.values(out.extracted_data?.company_metrics ?? {}),
        ...(out.extracted_data?.financial_model?.actuals.flatMap((r) => [r.revenue, r.cogs, r.opex, r.cash_balance]) ?? []),
    ];
    for (const r of records.filter((v) => v.status === "stated")) assert.ok(r.quote && r.page, "every stated value has a page and quote");
    console.log(JSON.stringify(out, null, 2));
});
