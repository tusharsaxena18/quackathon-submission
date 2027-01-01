// The MongoDB stores against a real server (docker compose up -d mongodb), in a database of their own. Skipped without one.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { MongoClient } from "mongodb";
import { runOrchestrator } from "../../agents/orchestrator/orchestratorAgent";
import { MongoRunStore, MongoUploadRecordStore } from "../../services/persistence/mongoRunStore";
import type { EvaluationRecord } from "../../types/evaluations";
import { FULL_PROFILE, agentResult, setup as setupRun } from "../orchestrator/harness";

const client = new MongoClient(process.env.TEST_MONGO_URI ?? "mongodb://127.0.0.1:27017", { serverSelectionTimeoutMS: 1500 });
const db = client.db(`underlay_test_${process.pid}`);
const reachable = client.connect().then(() => true, () => false);
after(async () => {
    if (await reachable) await db.dropDatabase();
    await client.close();
});

const RUN = "orc_20270104T100000Z_abc123";
const record: EvaluationRecord = {
    run_id: RUN, state: "queued", startup_name: "Acme", created_at: "2027-01-04T10:00:00.000Z", started_at: null, ended_at: null,
    upload_ids: ["upl_1"], progress: { finished: 0, total: 2, running: [] }, reason: null, report: null,
};

test("a real orchestrator run is saved and read back, without secrets, then deleted", async (t) => {
    if (!(await reachable)) return t.skip("MongoDB is not running");
    process.env.MONGOTEST_API_KEY = "super-secret-value";
    const store = new MongoRunStore(db);
    await store.ensureIndexes();
    await store.create(record);
    await assert.rejects(store.create(record), /duplicate/i);
    assert.deepEqual(await store.read(RUN), record);
    assert.deepEqual((await store.unfinished()).map((r) => r.run_id), [RUN]);

    const run = await setupRun({ traction: async () => agentResult("traction", { summary: "failed at https://x?key=super-secret-value" }) });
    const report = await runOrchestrator({ profile: FULL_PROFILE, agents: ["founder_dna", "traction"] }, { ...run.options, store, runId: RUN });
    assert.equal(report.run_id, RUN);
    await store.update(RUN, { state: "finished", report });

    const saved = await store.get(RUN);
    assert.deepEqual(saved!.agents.map((a) => a.agent).sort(), ["founder_dna", "traction"]);
    assert.equal(saved!.plan.stages.length, 1);
    assert.ok(saved!.timings && saved!.diagram && saved!.metadata.ended_at);
    assert.ok(!JSON.stringify([saved, await store.read(RUN)]).includes("super-secret-value"));
    assert.deepEqual((await store.read(RUN))!.upload_ids, ["upl_1"], "the run's own writes leave the API's fields alone");
    assert.deepEqual(await store.unfinished(), []);

    await store.remove(RUN);
    assert.equal(await store.read(RUN), null);
    assert.equal(await db.collection("orchestrator_agent_runs").countDocuments(), 0);
    assert.equal(await store.read("not-a-run-id"), null);
    delete process.env.MONGOTEST_API_KEY;
    await run.cleanup();
});

test("upload records: only expired ones are taken, never those in use", async (t) => {
    if (!(await reachable)) return t.skip("MongoDB is not running");
    const uploads = new MongoUploadRecordStore(db);
    await uploads.ensureIndexes();
    const upload = (upload_id: string, delete_after: string | null) => ({ upload_id, size_bytes: 1, created_at: "", delete_after });
    await uploads.add(upload("old", "2027-01-01T00:00:00.000Z"));
    await uploads.add(upload("new", "2027-01-09T00:00:00.000Z"));
    await uploads.add(upload("used", null));
    const now = "2027-01-05T00:00:00.000Z";
    assert.deepEqual(await uploads.takeExpired(now), upload("old", "2027-01-01T00:00:00.000Z"));
    assert.equal(await uploads.takeExpired(now), null);
    assert.equal(await uploads.has("old"), false);
    assert.equal(await uploads.setDeleteAfter("used", now), true);
    assert.equal(await uploads.setDeleteAfter("gone", now), false);
    assert.equal((await uploads.takeExpired(now))!.upload_id, "used");
    await uploads.remove("new");
    assert.equal(await uploads.has("new"), false);
});
