// Facts read from a deck: only what is really on a page survives.
import assert from "node:assert/strict";
import test from "node:test";
import { readDeckFacts, verifyFacts } from "../../services/evaluations/deckFacts";
import type { ExtractedFacts } from "../../types/deckFacts";
import type { PdfDocument } from "../../types/pdf";
import { setup } from "./harness";

const DOC: PdfDocument = {
    file: "deck.pdf", page_count: 2, text_layer: true, vision: "skipped", notes: [],
    pages: [
        { page: 1, text: "Acme\nScheduling for small clinics\nacme.in | Raising our seed round", source: "pdf-text" },
        { page: 2, text: "₹1,999 per clinic per month\nAlternatives: Practo, Excel\nAsha Rao, CEO, ex-Stripe", source: "pdf-text" },
    ],
};
const found = (facts: ExtractedFacts["facts"], extra: Partial<ExtractedFacts> = {}) => verifyFacts({ facts, competitors: [], founders: [], ...extra }, DOC);

test("facts are kept with the page their quote is on, and put in the form an evaluation needs", () => {
    const { facts } = found([
        { field: "startup_name", value: "Acme", quote: "Acme", page: 1 },
        { field: "website_url", value: "acme.in", quote: "acme.in", page: 2 },
        { field: "stage", value: "seed", quote: "raising our SEED round", page: 1 },
        { field: "price_amount", value: "1999", quote: "₹1,999 per clinic per month", page: 2 },
    ]);
    assert.deepEqual(facts.website_url, { value: "https://acme.in", quote: "acme.in", page: 1 });
    assert.equal(facts.stage?.value, "seed");
    assert.equal(facts.price_amount?.value, "1999");
});

test("made-up quotes, values that are not in their quote and unknown choices are dropped", () => {
    const { facts, competitors, founders } = found([
        { field: "icp", value: "Hospitals", quote: "We sell to hospitals", page: 1 },
        { field: "price_amount", value: "2999", quote: "₹1,999 per clinic per month", page: 2 },
        { field: "website_url", value: "https://evil.example", quote: "acme.in", page: 1 },
        { field: "stage", value: "series_z", quote: "Raising our seed round", page: 1 },
    ], {
        competitors: [{ name: "Practo", quote: "Alternatives: Practo, Excel", page: 2 }, { name: "Zocdoc", quote: "Alternatives: Practo, Excel", page: 2 }],
        founders: [
            { name: "Asha Rao", role: "CEO", background: "ex-Stripe", linkedin_url: "linkedin.com/in/asha", quote: "Asha Rao, CEO, ex-Stripe", page: 2 },
            { name: "John Doe", role: "CTO", background: "", linkedin_url: "", quote: "Asha Rao, CEO", page: 2 },
        ],
    });
    assert.deepEqual(facts, {});
    assert.deepEqual(competitors.map((c) => c.name), ["Practo"]);
    assert.deepEqual(founders.map((f) => [f.name, f.linkedin_url]), [["Asha Rao", null]]);
});

test("a deck that cannot be read gives an empty form, not an error", async () => {
    const unreadable = await readDeckFacts("x", { read: async () => { throw new Error("broken"); }, extract: async () => assert.fail("nothing to extract") });
    assert.match(unreadable.problem ?? "", /couldn’t read/);
    const failed = await readDeckFacts("x", { read: async () => DOC, extract: async () => { throw new Error("quota"); } });
    assert.match(failed.problem ?? "", /yourself/);
});

test("the route reads an uploaded deck and refuses an unknown one", async () => {
    let read = "";
    const t = await setup({ readFacts: async (file) => { read = file; return { facts: {}, competitors: [], founders: [], problem: null }; } });
    const id = await t.upload();
    assert.equal((await t.send("POST", `/uploads/${id}/facts`)).status, 200);
    assert.ok(read.endsWith(`${id}.pdf`));
    assert.equal((await t.send("POST", `/uploads/upl_${"0".repeat(32)}/facts`)).status, 400);
    assert.equal((await t.send("POST", "/uploads/..%2F..%2Fetc/facts")).status, 400);
    assert.equal((await t.send("POST", `/uploads/${id}/facts`, { key: null })).status, 401);
    await t.close();
});
