// The full flow with fake agents: order, retries, timeouts, skipped dependents and saved runs.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { getRun, runOrchestrator } from "../../agents/orchestrator/orchestratorAgent";
import { PIPELINE } from "../../agents/orchestrator/pipeline";
import { InvalidAgentInputError } from "../../agents/orchestrator/adapters/adapter";
import { isRunId, redactSecrets } from "../../services/persistence/orchestratorRunStore";
import type { AgentName } from "../../types/orchestrator";
import { agentResult, FULL_PROFILE, setup, tick } from "./harness";

const AUDIT_ONLY: AgentName[] = ["ai_visibility", "ai_visibility_advisor"];

test("stage 1 agents run together, and stage 2 waits for all of them", async () => {
    const t = await setup({ traction: async () => { await tick(40); return agentResult("traction"); } });
    const report = await runOrchestrator({ profile: FULL_PROFILE }, t.options);

    assert.ok(t.log.slice(0, 4).every((l) => l.startsWith("start ")), `all four start before any ends: ${t.log.join(", ")}`);
    assert.ok(t.log.indexOf("end traction") < t.log.indexOf("start ai_visibility"), "stage 2 waits for the slowest agent");
    assert.ok(t.log.indexOf("end ai_visibility") < t.log.indexOf("start ai_visibility_advisor"));
    assert.equal(report.status, "success");
    assert.deepEqual(report.status_table.map((r) => [r.agent, r.stage, r.mode]).at(-1), ["ai_visibility_advisor", 3, "sequential"]);
    assert.deepEqual(t.events.filter((e) => e.type === "stage_started" || e.type === "stage_finished").map((e) => `${e.type} ${e.stage}`), [
        "stage_started 1", "stage_finished 1", "stage_started 2", "stage_finished 2", "stage_started 3", "stage_finished 3",
    ]);
    await t.cleanup();
});

test("the advisor receives the audit's run id", async () => {
    const seen: (string | undefined)[] = [];
    const t = await setup({ ai_visibility_advisor: async (_n, context) => { seen.push(context.handoff.audit_run_id); return agentResult("ai_visibility_advisor"); } });
    await runOrchestrator({ profile: FULL_PROFILE, agents: AUDIT_ONLY }, t.options);
    await runOrchestrator({ profile: FULL_PROFILE, agents: ["ai_visibility_advisor"], audit_run_id: "run_old" }, t.options);
    assert.deepEqual(seen, ["run_new", "run_old"]);
    await t.cleanup();
});

test("a failed agent is retried once, only its dependents are skipped, and the report says so", async () => {
    const t = await setup({ ai_visibility: async () => { throw new Error("quota exhausted"); } });
    const report = await runOrchestrator({ profile: FULL_PROFILE }, t.options);

    assert.equal(t.calls.ai_visibility, 2);
    assert.equal(t.calls.ai_visibility_advisor, undefined);
    assert.equal(report.status, "partial");
    assert.equal(report.status_table.filter((r) => r.status === "success").length, 4, "the other agents finish");
    assert.deepEqual(report.failures.failed, ["ai_visibility: quota exhausted (2 attempts)"]);
    assert.ok(report.failures.skipped.includes("ai_visibility_advisor: Needs ai_visibility, which did not finish."));
    assert.match(report.decisions.next_step, /re-run ai_visibility/);
    assert.equal(t.events.filter((e) => e.type === "agent_retrying").length, 1);
    await t.cleanup();
});

test("a second attempt that works counts as a success", async () => {
    const t = await setup({ founder_dna: async (n) => agentResult("founder_dna", n === 1 ? { status: "failed", errors: ["blip"] } : {}) });
    const report = await runOrchestrator({ profile: FULL_PROFILE, agents: ["founder_dna"] }, t.options);
    assert.equal(report.status, "success");
    assert.deepEqual(report.failures.failed, []);
    assert.equal(t.calls.founder_dna, 2);
    await t.cleanup();
});

test("a timed-out agent is not retried and the rest of the run continues", async () => {
    const t = await setup({ market_intelligence: async () => { await tick(150); return agentResult("market_intelligence"); } });
    const pipeline = PIPELINE.map((e) => (e.agent === "market_intelligence" ? { ...e, timeout_ms: 30 } : e));
    const report = await runOrchestrator({ profile: FULL_PROFILE }, { ...t.options, pipeline });
    assert.equal(t.calls.market_intelligence, 1);
    assert.equal(report.status, "partial");
    assert.match(report.failures.failed[0]!, /^market_intelligence: Timed out/);
    assert.equal(report.status_table.find((r) => r.agent === "ai_visibility_advisor")?.status, "success");
    await t.cleanup();
});

test("invalid input is not retried", async () => {
    const t = await setup();
    let prepared = 0;
    const adapters = { ...t.options.adapters!, founder_dna: { prepare: () => { prepared += 1; throw new InvalidAgentInputError("Invalid input: founders"); } } };
    const report = await runOrchestrator({ profile: FULL_PROFILE, agents: ["founder_dna"] }, { ...t.options, adapters });
    assert.equal(prepared, 1);
    assert.equal(report.status, "failed", "no agent returned a usable result");
    await t.cleanup();
});

test("a requested agent that cannot run makes the result partial; one nobody asked for does not", async () => {
    const t = await setup();
    const asked = await runOrchestrator({ profile: FULL_PROFILE, agents: ["founder_dna", "financial_forensics"] }, t.options);
    assert.equal(asked.status, "partial");
    assert.ok(asked.decisions.needed.some((d) => d.includes("financial_files or deck_path")));
    const none = await runOrchestrator({ profile: FULL_PROFILE, agents: ["financial_forensics"] }, t.options);
    assert.equal(none.status, "failed");
    assert.match(none.outcome, /No agent could run/);
    await t.cleanup();
});

test("a run is saved with its plan, inputs, outputs, timings, diagram and report, and can be read back", async () => {
    const t = await setup({ ai_visibility: async () => { throw new Error("down"); } });
    const report = await runOrchestrator({ profile: FULL_PROFILE, agents: AUDIT_ONLY, question: "Do AI models know Acme?" }, t.options);
    assert.ok(isRunId(report.run_id));
    assert.deepEqual((await fs.readdir(path.join(t.root, report.run_id))).sort(), ["diagram.mmd", "inputs", "metadata.json", "outputs", "plan.json", "report.json", "timings.json"]);

    const saved = await getRun(report.run_id, t.store);
    assert.deepEqual(saved?.report, report);
    assert.equal(saved?.metadata.question, "Do AI models know Acme?");
    assert.deepEqual(saved?.agents.map((a) => a.status), ["failed", "skipped"]);
    assert.match(saved?.diagram ?? "", /ai_visibility<br\/>failed/);
    assert.equal(saved?.timings?.stages.length, 2);
    await t.cleanup();
});

test("ids that are not run ids never reach the file system", async () => {
    const t = await setup();
    for (const id of ["../../etc", "orc_20260101T000000Z_abc123/../x", "", "orc_20260101T000000Z_zzzzzz"]) assert.equal(await getRun(id, t.store), null);
    await t.cleanup();
});

test("a broken store or progress listener does not lose the results", async () => {
    const t = await setup();
    const fail = async (): Promise<never> => { throw new Error("disk full"); };
    const report = await runOrchestrator({ profile: FULL_PROFILE, agents: ["founder_dna"] }, {
        ...t.options, store: { start: fail, saveAgent: fail, finish: fail, get: fail }, onProgress: () => { throw new Error("listener"); },
    });
    assert.equal(report.status, "success");
    await t.cleanup();
});

test("configured secrets are removed from saved files", () => {
    const env = { GEMINI_KEY_1: "abcdefgh123", APIFY_TOKEN: "tok_987654321", PORT: "50505050" };
    assert.equal(redactSecrets("GET ?key=abcdefgh123&t=tok_987654321 on 50505050", env), "GET ?key=[redacted]&t=[redacted] on 50505050");
});
