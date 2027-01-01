// The API over a real HTTP server, with fake runs.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { readApiKey } from "../../routes/requireApiKey";
import { InvalidRequestError } from "../../agents/orchestrator/orchestratorAgent";
import { MAX_UPLOAD_BYTES } from "../../services/evaluations/uploadStore";
import type { OrchestratorRequest } from "../../types/orchestrator";
import { API_KEY, PDF, PLAN, REQUEST, gate, reportFor, setup } from "./harness";

const UNKNOWN_RUN = "orc_20270101T000000Z_abcdef";
const UNKNOWN_UPLOAD = `upl_${"0".repeat(32)}`;

test("every route refuses a request without the right key", async () => {
    const t = await setup();
    const routes = [
        ["GET", "/health"], ["POST", "/uploads"], ["POST", "/evaluations"], ["POST", "/evaluations/plan"], ["GET", `/evaluations/${UNKNOWN_RUN}`],
        ["DELETE", `/evaluations/${UNKNOWN_RUN}`], ["GET", "/ai-visibility/ping"], ["GET", "/no-such-route"],
    ] as const;
    for (const [method, url] of routes) {
        for (const key of [null, "", "wrong", `${API_KEY}x`]) {
            const reply = await t.send(method, url, { key });
            assert.equal(reply.status, 401, `${method} ${url}`);
            assert.equal(reply.json.error.code, "unauthorized");
        }
    }
    assert.equal((await t.send("GET", "/health")).status, 200);
    assert.equal((await t.send("GET", "/ai-visibility/ping")).status, 200);
    assert.equal((await t.send("GET", "/no-such-route")).status, 404);
    await t.close();
});

test("the server refuses to start without a long enough key", () => {
    assert.throws(() => readApiKey({}), /API_SECRET_KEY must be set/);
    assert.throws(() => readApiKey({ API_SECRET_KEY: "short" }), /at least 32/);
    assert.equal(readApiKey({ API_SECRET_KEY: ` ${API_KEY} ` }), API_KEY);
});

test("upload, start, follow and read an evaluation", async () => {
    const hold = gate();
    let seen: OrchestratorRequest | null = null;
    const t = await setup({ run: async (request, options) => {
        seen = request;
        options!.onProgress!({ type: "agent_started", stage: 1, agent: "traction" });
        options!.onProgress!({ type: "agent_started", stage: 1, agent: "founder_dna" });
        options!.onProgress!({ type: "agent_finished", stage: 1, agent: "traction", status: "success", duration_ms: 1, reason: null });
        await hold.opened;
        const file = request.profile.deck_path!;
        return reportFor(options!.runId!, { merged_results: [{ severity: "info", text: `Table missing at ${process.cwd()}/data/x.json`, sources: [`${file.split("/").pop()}, page 4`], agents: ["traction"] }] });
    } });
    const deck = await t.upload();
    const started = await t.send("POST", "/evaluations", { body: { ...REQUEST, question: "Ready?", deck_upload_id: deck } });
    assert.equal(started.status, 202);
    assert.equal(started.json.state, "queued");

    const url = `/evaluations/${started.json.run_id}`;
    const running = await t.send("GET", url);
    assert.equal(running.json.state, "running");
    assert.deepEqual(running.json.progress, { finished: 1, total: 2, running: ["founder_dna"] });
    assert.equal(running.json.report, null);
    assert.equal((await t.send("DELETE", url)).status, 409, "a running evaluation cannot be deleted");

    hold.open();
    await t.service.idle();
    const done = await t.send("GET", url);
    assert.equal(done.json.state, "finished");
    assert.deepEqual(done.json.report!.merged_results[0], { severity: "info", text: "Table missing at data/x.json", sources: ["pitch deck, page 4"], agents: ["traction"] });
    assert.ok(!done.text.includes(deck) && !done.text.includes(process.cwd()), "no file names or folders of ours");
    assert.equal(seen!.profile.deck_path, t.uploads.pathOf(deck));
    assert.equal(seen!.question, "Ready?");

    assert.equal((await t.send("DELETE", url)).status, 204);
    assert.equal((await t.send("GET", url)).status, 404);
    assert.deepEqual(await fs.readdir(t.dir), [], "its upload is gone too");
    await t.close();
});

test("the plan route runs nothing and saves nothing", async () => {
    const t = await setup({ run: async () => assert.fail("nothing may run") });
    const reply = await t.send("POST", "/evaluations/plan", { body: REQUEST });
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.json.stages, PLAN.stages);
    assert.equal(t.store.records.size, 0);
    await t.close();
});

test("bad requests get a clear answer and start nothing", async () => {
    const t = await setup({ run: async () => assert.fail("nothing may run") });
    const expect = async (init: Parameters<typeof t.send>[2], status: number, code: string, url = "/evaluations") => {
        const reply = await t.send("POST", url, init);
        assert.equal(reply.status, status, reply.text);
        assert.equal(reply.json.error.code, code);
        return reply;
    };
    const named = await expect({ body: { profile: { ...REQUEST.profile, deck_path: "/etc/passwd" } } }, 400, "invalid_input");
    assert.match(named.text, /deck_path/, "a caller can never name a file on the server");
    await expect({ body: { profile: { ...REQUEST.profile, financial_files: ["/etc/passwd"] } } }, 400, "invalid_input");
    await expect({ body: { ...REQUEST, deck_upload_id: "../../etc/passwd" } }, 400, "invalid_input");
    await expect({ body: { ...REQUEST, deck_upload_id: UNKNOWN_UPLOAD } }, 400, "invalid_input");
    await expect({ body: { profile: {} } }, 400, "invalid_input");
    await expect({}, 400, "invalid_input");
    await expect({ body: "{not json" }, 400, "invalid_input");
    await expect({ body: { profile: { ...REQUEST.profile, deck_text: "x".repeat(1_100_000) } } }, 413, "too_large");
    await expect({ body: "plain text", type: "application/pdf" }, 400, "invalid_input", "/uploads");
    await expect({ body: PDF, type: "text/plain" }, 400, "invalid_input", "/uploads");
    await expect({ body: Buffer.concat([PDF, Buffer.alloc(MAX_UPLOAD_BYTES)]), type: "application/pdf" }, 413, "too_large", "/uploads");
    assert.equal((await t.send("GET", "/evaluations/..%2F..%2Fetc")).status, 404);
    assert.equal((await t.send("DELETE", `/evaluations/${UNKNOWN_RUN}`)).status, 404);
    assert.equal(t.store.records.size, 0);
    await t.close();
});

test("a request no agent can use, or with an unusable file, is refused without naming server paths", async () => {
    const none = await setup({ plan: async () => ({ ...PLAN, stages: [], skipped: [{ agent: "traction", kind: "missing_input", reason: "Needs website_url." }] }) });
    const refused = await none.send("POST", "/evaluations", { body: REQUEST });
    assert.equal(refused.status, 400);
    assert.deepEqual(refused.json.error.issues, ["traction: Needs website_url."]);
    await none.close();

    const broken = await setup({ plan: async () => { throw new InvalidRequestError("Cannot read /srv/app/.uploads/x.pdf"); } });
    const reply = await broken.send("POST", "/evaluations", { body: REQUEST });
    assert.equal(reply.status, 400);
    assert.ok(!reply.text.includes("/srv"));
    await broken.close();
});

test("when the database is down nothing starts, and the answer hides the details", async () => {
    const t = await setup({ run: async () => assert.fail("nothing may run") });
    t.store.down = true;
    const reply = await t.send("POST", "/evaluations", { body: REQUEST });
    assert.equal(reply.status, 500);
    assert.equal(reply.json.error.code, "internal_error");
    assert.ok(!reply.text.includes("hunter2"));
    await t.close();
});
