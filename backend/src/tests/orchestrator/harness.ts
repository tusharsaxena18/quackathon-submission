// Fake agents and an in-memory setup, so the whole flow runs offline.
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { FileOrchestratorRunStore } from "../../services/persistence/orchestratorRunStore";
import type { AdapterContext, AdapterMap } from "../../agents/orchestrator/adapters/adapter";
import type { OrchestratorOptions } from "../../agents/orchestrator/orchestratorAgent";
import { AGENT_NAMES, type AgentName, type AgentResult, type OrchestratorRequest, type ProgressEvent } from "../../types/orchestrator";

export const FULL_PROFILE: OrchestratorRequest["profile"] = {
    startup_name: "Acme", default_source: "founder input", website_url: "https://www.acme.com/about", stage: "seed", category: "invoicing software",
    financial_category: "saas", sector: "saas", icp: "small shops", problem_statement: "late invoices", geography: "India", country: "in",
    search_keyword: "invoicing", competitors: ["Zoho"], unit_economics: { target_price_point: 20 }, deck_text: "Acme sells invoicing.",
    founders: [{ claimed_name: "Asha Rao", claimed_role: "CEO" }],
};

export function agentResult(agent: AgentName, extra: Partial<AgentResult> = {}): AgentResult {
    return {
        agent_name: agent, status: "success", summary: `${agent} summary.`, findings: [], confidence: 0.5, sources_used: [], raw_trace_id: `${agent}_trace`,
        errors: [], not_verified: [], open_questions: [], comparable: {}, handoff: agent === "ai_visibility" ? { audit_run_id: "run_new" } : {}, ...extra,
    };
}

export const tick = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Behaviour = (attempt: number, context: AdapterContext) => Promise<AgentResult>;

export async function setup(behaviours: Partial<Record<AgentName, Behaviour>> = {}) {
    const log: string[] = [];
    const events: ProgressEvent[] = [];
    const calls: Partial<Record<AgentName, number>> = {};
    const adapters = Object.fromEntries(AGENT_NAMES.map((agent) => [agent, {
        prepare: (_profile: unknown, context: AdapterContext) => ({
            input: { agent, handoff: context.handoff },
            execute: async () => {
                const attempt = (calls[agent] = (calls[agent] ?? 0) + 1);
                log.push(`start ${agent}`);
                await tick();
                try {
                    const result = await (behaviours[agent]?.(attempt, context) ?? agentResult(agent));
                    return { raw: { original: agent }, result };
                } finally {
                    log.push(`end ${agent}`);
                }
            },
        }),
    }])) as AdapterMap;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "orchestrator-test-"));
    const store = new FileOrchestratorRunStore(root);
    const options: OrchestratorOptions = { adapters, store, preflight: async () => [], writeOutcome: null, groupFindings: null, onProgress: (e) => events.push(e) };
    return { options, store, root, log, events, calls, cleanup: () => fs.rm(root, { recursive: true, force: true }) };
}
