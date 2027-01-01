// What the agents of an API run save, against a real MongoDB (docker compose up -d mongodb) in a database of its own.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { MongoClient } from "mongodb";
import { ADAPTERS } from "../../agents/orchestrator/adapters";
import { runOrchestrator } from "../../agents/orchestrator/orchestratorAgent";
import { MongoAdvisorStore } from "../../services/persistence/advisorStore";
import { createMongoAgentStorage, ensureAgentStorageIndexes } from "../../services/persistence/mongoAgentStorage";
import { MongoRunStore } from "../../services/persistence/mongoRunStore";
import { MongoVisibilityStore } from "../../services/persistence/visibilityStore";
import type { EvaluationRecord } from "../../types/evaluations";
import { CompanyProfileSchema } from "../../types/orchestrator";
import { INPUT_SNAPSHOT, QUERIES, auditOutput, storedRun } from "../aiVisibility/advisor/fixtures";
import { asRun, parsedFor, rawFor } from "../aiVisibility/advisor/progressFixtures";
import { FULL_PROFILE, setup } from "../orchestrator/harness";
import { gate, reportFor, setup as setupApi } from "./harness";

const client = new MongoClient(process.env.TEST_MONGO_URI ?? "mongodb://127.0.0.1:27017", { serverSelectionTimeoutMS: 1500 });
const db = client.db(`underlay_test_storage_${process.pid}`);
const reachable = client.connect().then(() => ensureAgentStorageIndexes(db)).then(() => true, () => false);
after(async () => {
    if (await reachable) await db.dropDatabase();
    await client.close();
});

const runs = new MongoRunStore(db);
const audits = new MongoVisibilityStore(db);
const plans = new MongoAdvisorStore(db);
const recordFor = (run_id: string): EvaluationRecord => ({
    run_id, state: "finished", startup_name: "Ledgerly", created_at: "2027-01-04T10:00:00.000Z", started_at: null, ended_at: null,
    upload_ids: [], progress: { finished: 0, total: 1, running: [] }, reason: null, report: null,
});
const [A, B, C, D] = ["a", "b", "c", "d"].map((c) => `orc_20270104T100000Z_${c.repeat(6)}`) as [string, string, string, string];

/** The real format: the question set of a quick audit adds "_quick" to it. */
const HASH = "a080d0f5fd3cfcc8";

/** Saves an audit the way the AI Visibility agent does. */
async function saveAudit(runId: string, auditId: string): Promise<void> {
    const store = createMongoAgentStorage(db, runId).visibilityStore;
    const run = { ...storedRun(asRun(auditOutput(), auditId, "2027-01-04T10:00:00.000Z")), inputs_hash: HASH };
    await store.saveQuerySet(run.startup_id, `${run.inputs_hash}_quick`, QUERIES);
    await store.saveRawResponses(auditId, rawFor(auditId, "v1"));
    await store.saveParsedResults(auditId, parsedFor([]).map((p) => ({ ...p, response_id: `${auditId}_${p.response_id}` })));
    await store.saveTrace(auditId, []);
    await store.saveRun(run);
}

/** Every collection that still holds anything. */
async function leftovers(): Promise<Record<string, number>> {
    const names = (await db.listCollections().toArray()).map((c) => c.name);
    const counts = await Promise.all(names.map(async (name) => [name, await db.collection(name).countDocuments()] as const));
    return Object.fromEntries(counts.filter(([, count]) => count > 0));
}

test("an audit and its plan are found through the ordinary stores, and deleted with their run only", async (t) => {
    if (!(await reachable)) return t.skip("MongoDB is not running");
    await Promise.all([runs.create(recordFor(A)), runs.create(recordFor(B))]);
    await saveAudit(A, "run_a");
    await saveAudit(B, "run_b");
    const before = await leftovers();

    // The real advisor, reading the audit from the run's storage and saving its plan there.
    const h = await setup();
    const report = await runOrchestrator(
        { profile: { startup_name: "Ledgerly", default_source: "test" }, agents: ["ai_visibility_advisor"], audit_run_id: "run_a", audit_mode: "quick" },
        { ...h.options, adapters: ADAPTERS, store: runs, runId: A, storage: createMongoAgentStorage(db, A) },
    );
    assert.notEqual(report.status, "failed", JSON.stringify(report.failures));
    const [plan] = await plans.listPlans();
    assert.equal(plan!.run_id, "run_a");
    assert.ok(await plans.getTrace(plan!.plan_id));
    assert.deepEqual((await audits.getRun("run_a"))!.input_snapshot, INPUT_SNAPSHOT, "what the /ai-visibility routes read");
    assert.ok(!("linked" in (await runs.read(A))!), "the links are not part of an answer");

    // What the /ai-visibility routes add later goes too.
    await plans.saveActionEvent({ event_id: "e1", plan_id: plan!.plan_id, ts: "2027-01-05T00:00:00.000Z" } as Parameters<typeof plans.saveActionEvent>[0]);

    await runs.remove(A);
    assert.equal(await audits.getRun("run_a"), null);
    assert.ok((await audits.getRun("run_b")) && (await audits.getRawResponses("run_b")) && (await audits.getParsedResults("run_b")));
    assert.ok(await audits.getQuerySet("ledgerly", `${HASH}_quick`), "run B still uses the shared question set");
    assert.deepEqual(await plans.listPlans(), []);
    assert.ok(Object.keys(before).length > 0);

    await runs.remove(B);
    assert.deepEqual(await leftovers(), {});
    await h.cleanup();
});

test("an agent's trace goes to MongoDB instead of a file, without secrets", async (t) => {
    if (!(await reachable)) return t.skip("MongoDB is not running");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "agent-traces-"));
    const saved = process.env.TRACE_DIR;
    process.env.TRACE_DIR = dir;
    process.env.STORAGETEST_API_KEY = "super-secret-value";
    try {
        await runs.create(recordFor(C));
        const storage = createMongoAgentStorage(db, C);
        // Fails on its unreadable file, which needs no model, and saves its trace like any other run.
        const { result } = await ADAPTERS.financial_forensics.prepare(
            CompanyProfileSchema.parse({ ...FULL_PROFILE, financial_files: [path.join(dir, "missing.pdf")] }),
            { handoff: {}, audit_mode: "quick", storage },
        ).execute();
        const trace = await db.collection("orchestrator_traces").findOne({ run_id: C, trace_id: result.raw_trace_id! });
        assert.equal(trace!.agent, "financial_forensics");
        assert.ok((trace!.events as unknown[]).length > 0);
        assert.deepEqual(await fs.readdir(dir), []);

        await storage.traces("traction").save("t1", [{ ts: "", stage: "s", message: "https://x?key=super-secret-value" }]);
        assert.ok(!JSON.stringify(await db.collection("orchestrator_traces").findOne({ trace_id: "t1" })).includes("super-secret-value"));
        await runs.remove(C);
        assert.deepEqual(await leftovers(), {});
    } finally {
        if (saved === undefined) delete process.env.TRACE_DIR;
        else process.env.TRACE_DIR = saved;
        delete process.env.STORAGETEST_API_KEY;
        await fs.rm(dir, { recursive: true, force: true });
    }
});

test("an agent that timed out cannot save anything after its run was deleted", async (t) => {
    if (!(await reachable)) return t.skip("MongoDB is not running");
    await runs.create(recordFor(D));
    const storage = createMongoAgentStorage(db, D);
    await runs.remove(D);
    await assert.rejects(saveAudit(D, "run_d"), /no longer exists/);
    await assert.rejects(storage.traces("traction").save("late", []), /no longer exists/);
    await assert.rejects(storage.advisorStore.saveTrace("plan_late", []), /no longer exists/);
    assert.deepEqual(await leftovers(), {});
});

test("the API gives every run its own storage", async () => {
    const asked: string[] = [];
    const done = gate();
    const api = await setupApi({
        storage: (runId) => { asked.push(runId); return createMongoAgentStorage(db, runId); },
        run: async (_request, options) => { assert.ok(options!.storage); done.open(); return reportFor(options!.runId!); },
    });
    const { run_id } = await api.service.start({ profile: { startup_name: "Acme", default_source: "test", stage: "seed" } });
    await done.opened;
    await api.service.idle();
    assert.deepEqual(asked, [run_id]);
    assert.equal((await api.service.read(run_id)).state, "finished");
    await api.close();
});
