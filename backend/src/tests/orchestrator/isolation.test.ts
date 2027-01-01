// Agents are LangGraph graphs themselves. LangGraph hands its config to graphs started inside a node, so without isolation
// the orchestrator's step limit would stop an agent that needs more steps (this happened on the first live run).
import assert from "node:assert/strict";
import test from "node:test";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runOrchestrator } from "../../agents/orchestrator/orchestratorAgent";
import { agentResult, FULL_PROFILE, setup } from "./harness";

const STEPS = 20;
const longGraph = new StateGraph(Annotation.Root({ n: Annotation<number> }))
    .addNode("step", async (s: { n: number }) => ({ n: s.n + 1 }))
    .addEdge(START, "step")
    .addConditionalEdges("step", (s: { n: number }) => (s.n < STEPS ? "step" : END), ["step", END])
    .compile();

test("an agent's own graph keeps its own step limit", async () => {
    const t = await setup({ founder_dna: async () => agentResult("founder_dna", { summary: `${(await longGraph.invoke({ n: 0 })).n} steps` }) });
    const report = await runOrchestrator({ profile: FULL_PROFILE, agents: ["founder_dna"] }, t.options);
    assert.deepEqual(report.failures.failed, []);
    assert.match(report.outcome, /20 steps/);
    await t.cleanup();
});
