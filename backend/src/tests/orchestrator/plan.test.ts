// Choosing agents and stages, and checking a request. No agent is called.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { InvalidRequestError, planRun } from "../../agents/orchestrator/orchestratorAgent";
import { checkPipeline, PIPELINE } from "../../agents/orchestrator/pipeline";
import { createPreflight } from "../../agents/orchestrator/preflight";
import { AGENT_NAMES } from "../../types/orchestrator";
import { FULL_PROFILE, setup } from "./harness";

const noWarnings = { preflight: async () => [] };

test("the pipeline table is sound and lists every agent", () => {
    assert.deepEqual(checkPipeline(PIPELINE), []);
    assert.deepEqual(PIPELINE.map((e) => e.agent).sort(), [...AGENT_NAMES].sort());
    const swapped = PIPELINE.map((e) => (e.agent === "ai_visibility" ? { ...e, stage: 3 } : e));
    assert.match(checkPipeline(swapped).join(), /ai_visibility_advisor .* later stage than ai_visibility/);
});

test("planning calls no agent", async () => {
    const t = await setup();
    await planRun({ profile: FULL_PROFILE }, t.options);
    assert.deepEqual(t.log, []);
    assert.deepEqual(await fs.readdir(t.root), [], "a dry run saves nothing");
    await t.cleanup();
});

test("without an agents list, everything whose facts are present runs, in stage order", async () => {
    const plan = await planRun({ profile: FULL_PROFILE }, noWarnings);
    assert.deepEqual(plan.stages, [
        { stage: 1, mode: "parallel", agents: ["business_model", "traction", "market_intelligence", "founder_dna"] },
        { stage: 2, mode: "sequential", agents: ["ai_visibility"] },
        { stage: 3, mode: "sequential", agents: ["ai_visibility_advisor"] },
    ]);
    assert.deepEqual(plan.skipped, [{ agent: "financial_forensics", kind: "missing_input", reason: "Missing from the company profile: financial_files or deck_path.", missing: ["financial_files or deck_path"] }]);
});

test("only the requested agent runs", async () => {
    const plan = await planRun({ profile: FULL_PROFILE, agents: ["founder_dna"] }, noWarnings);
    assert.deepEqual(plan.stages.map((s) => s.agents), [["founder_dna"]]);
    assert.equal(plan.skipped.length, 6);
    assert.ok(plan.skipped.every((s) => s.kind === "not_requested"));
});

test("the advisor brings the audit with it, unless an existing audit is given", async () => {
    const fresh = await planRun({ profile: FULL_PROFILE, agents: ["ai_visibility_advisor"] }, noWarnings);
    assert.deepEqual(fresh.stages.map((s) => s.agents), [["ai_visibility"], ["ai_visibility_advisor"]]);
    assert.equal(fresh.added[0]?.agent, "ai_visibility");

    const existing = await planRun({ profile: FULL_PROFILE, agents: ["ai_visibility_advisor"], audit_run_id: "run_old" }, noWarnings);
    assert.deepEqual(existing.stages.map((s) => s.agents), [["ai_visibility_advisor"]]);

    const everything = await planRun({ profile: FULL_PROFILE, audit_run_id: "run_old" }, noWarnings);
    assert.equal(everything.skipped.find((s) => s.agent === "ai_visibility")?.kind, "existing_audit");
});

test("when the audit's facts are missing, the advisor is skipped with it", async () => {
    const { competitors: _competitors, ...profile } = FULL_PROFILE;
    const plan = await planRun({ profile, agents: ["ai_visibility_advisor"] }, noWarnings);
    assert.deepEqual(plan.stages, []);
    assert.deepEqual(plan.skipped.filter((s) => s.kind !== "not_requested").map((s) => [s.agent, s.kind]), [["ai_visibility", "missing_input"], ["ai_visibility_advisor", "dependency"]]);
    assert.deepEqual(plan.added, []);
});

test("bad requests are refused before anything runs", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orchestrator-plan-"));
    const notPdf = path.join(dir, "deck.txt");
    await fs.writeFile(notPdf, "hello");
    const refuse = (request: unknown, message: RegExp) => assert.rejects(planRun(request as Parameters<typeof planRun>[0], noWarnings), (e: Error) => e instanceof InvalidRequestError && message.test(e.message));
    await refuse({ profile: { ...FULL_PROFILE, deck_path: path.join(dir, "missing.pdf") } }, /Cannot read/);
    await refuse({ profile: { ...FULL_PROFILE, deck_path: notPdf } }, /Not a PDF/);
    await refuse({ profile: FULL_PROFILE, agents: ["nobody"] }, /agents\.0/);
    await refuse({ profile: { ...FULL_PROFILE, financial_category: "edtech" } }, /financial_category/);
    await refuse({ profile: { startup_name: "Acme" } }, /default_source/);
    await fs.rm(dir, { recursive: true });
});

test("missing services become warnings, only for agents that will run", async () => {
    const down = (async () => { throw new Error("refused"); }) as typeof fetch;
    const preflight = createPreflight({ GEMINI_KEY_1: "k", SEARXNG_URL: "http://localhost:1" }, down);
    const plan = await planRun({ profile: FULL_PROFILE, agents: ["founder_dna"] }, { preflight });
    assert.deepEqual(plan.warnings.map((w) => [w.service, w.agents]), [["searxng", ["founder_dna"]], ["apify", ["founder_dna"]]]);
    assert.match(plan.warnings[0]!.message, /not reachable/);
});
