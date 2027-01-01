// The queue, restarts and upload clean-up.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { EvaluationError } from "../../types/evaluations";
import { PDF, REQUEST, gate, reportFor, setup } from "./harness";

const HOUR = 3_600_000;

test("evaluations run one at a time, and only five may wait", async () => {
    const hold = gate();
    let atOnce = 0;
    let most = 0;
    const t = await setup({ run: async (_request, options) => {
        most = Math.max(most, ++atOnce);
        await hold.opened;
        atOnce -= 1;
        return reportFor(options!.runId!);
    } });
    await t.service.start(REQUEST);
    // Sent together, so the limit must also hold for requests that are still being checked.
    const results = await Promise.allSettled(Array.from({ length: 7 }, () => t.service.start(REQUEST)));
    const refused = results.filter((r) => r.status === "rejected");
    assert.equal(refused.length, 2);
    assert.ok(refused.every((r) => r.reason instanceof EvaluationError && r.reason.code === "too_busy"));
    assert.equal((await t.send("POST", "/evaluations", { body: REQUEST })).status, 429);

    hold.open();
    await t.service.idle();
    assert.equal(most, 1);
    assert.equal(t.store.records.size, 6);
    assert.ok([...t.store.records.values()].every((r) => r.state === "finished"));
    await t.close();
});

test("a run that breaks is marked interrupted without details, and the next one still runs", async () => {
    let calls = 0;
    const t = await setup({ run: async (_request, options) => {
        if (++calls === 1) throw new Error("secret internals");
        return reportFor(options!.runId!);
    } });
    const [first, second] = [await t.service.start(REQUEST), await t.service.start(REQUEST)];
    await t.service.idle();
    const broken = await t.service.read(first.run_id);
    assert.equal(broken.state, "interrupted");
    assert.ok(!broken.reason!.includes("secret"));
    assert.equal((await t.service.read(second.run_id)).state, "finished");
    await t.close();
});

test("a restart marks unfinished runs interrupted, does not rerun them, and releases their files", async () => {
    const t = await setup({ run: async () => assert.fail("must not run again") });
    const upload = (await t.service.upload(PDF)).upload_id;
    await t.uploads.claim([upload]);
    const record = { startup_name: "Acme", created_at: "", started_at: null, ended_at: null, upload_ids: [upload], progress: { finished: 0, total: 2, running: [] }, reason: null, report: null };
    await t.store.create({ ...record, run_id: "orc_20270104T090000Z_aaaaaa", state: "running" });
    await t.store.create({ ...record, run_id: "orc_20270104T090000Z_bbbbbb", state: "queued" });
    await t.service.recover();
    for (const run of t.store.records.values()) assert.equal(run.state, "interrupted");
    assert.equal(t.uploadRecords.records.get(upload)!.delete_after, "2027-01-04T10:30:00.000Z");
    await t.close();
});

test("saving the report is retried, and a run that could not be saved does not look like it is still going", async () => {
    const waits: number[] = [];
    const t = await setup({
        run: async (_request, options) => { t.store.down = true; return reportFor(options!.runId!); },
        sleep: async (ms) => { if (waits.push(ms) === 2) t.store.down = false; },
    });
    const saved = await t.service.start(REQUEST);
    await t.service.idle();
    assert.equal((await t.service.read(saved.run_id)).state, "finished");

    waits.push(0, 0);
    const lost = await t.service.start(REQUEST);
    await t.service.idle();
    assert.equal((await t.service.read(lost.run_id)).state, "interrupted");
    await t.close();
});

test("files are kept while an evaluation needs them, then deleted; unused ones go after a day", async () => {
    const hold = gate();
    const t = await setup({ run: async (_request, options) => { await hold.opened; return reportFor(options!.runId!); } });
    const [used, unused] = [await t.upload(), await t.upload()];
    await t.service.start({ ...REQUEST, deck_upload_id: used, financial_upload_ids: [used] });
    t.clock.now += 25 * HOUR;
    await t.service.deleteExpiredUploads();
    assert.deepEqual(await fs.readdir(t.dir), [`${used}.pdf`], `${unused} was never used`);

    hold.open();
    await t.service.idle();
    await t.service.deleteExpiredUploads();
    assert.equal((await fs.readdir(t.dir)).length, 1, "a timed-out agent may still be reading it");
    t.clock.now += HOUR;
    await t.service.deleteExpiredUploads();
    assert.deepEqual(await fs.readdir(t.dir), []);
    await t.close();
});

test("a file shared by two evaluations is kept until the second one ends", async () => {
    const hold = gate();
    let calls = 0;
    const t = await setup({ run: async (_request, options) => { if (++calls === 2) await hold.opened; return reportFor(options!.runId!); } });
    const deck = await t.upload();
    const first = await t.service.start({ ...REQUEST, deck_upload_id: deck });
    await t.service.start({ ...REQUEST, deck_upload_id: deck });
    while (calls < 2) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.uploadRecords.records.get(deck)!.delete_after, null);
    await t.service.remove(first.run_id);
    assert.equal((await fs.readdir(t.dir)).length, 1, "deleting the first run must not break the second");
    hold.open();
    await t.service.idle();
    assert.notEqual(t.uploadRecords.records.get(deck)!.delete_after, null);
    await t.close();
});
