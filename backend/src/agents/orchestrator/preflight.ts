// Checks the outside services before a run, so weak results are explained up front instead of discovered afterwards.
// A missing service never stops an agent: each one already copes without it, with fewer checks.
import type { ExternalService, PipelineEntry, ServiceWarning } from "../../types/orchestrator";

const PING_TIMEOUT_MS = 2_000;

export type Preflight = (pipeline: readonly PipelineEntry[]) => Promise<ServiceWarning[]>;

export function createPreflight(env: NodeJS.ProcessEnv = process.env, fetchFn: typeof fetch = fetch): Preflight {
    const searxngProblem = async (): Promise<string | null> => {
        if (!env.SEARXNG_URL) return "SEARXNG_URL is not set, so web search is off.";
        try {
            await fetchFn(env.SEARXNG_URL, { signal: AbortSignal.timeout(PING_TIMEOUT_MS) });
            return null;
        } catch {
            return "SearXNG is not reachable, so web search will fail. Is Docker running?";
        }
    };
    const checks: Record<ExternalService, () => Promise<string | null>> = {
        gemini: async () => Object.keys(env).some((k) => /^GEMINI_KEY_\d+$/.test(k) && env[k]) ? null : "No GEMINI_KEY_n is set, so LLM steps will fail.",
        searxng: searxngProblem,
        openpagerank: async () => (env.OPENPAGERANK_API_KEY ? null : "OPENPAGERANK_API_KEY is not set, so web traffic cannot be checked."),
        apify: async () => (env.APIFY_TOKEN ? null : "APIFY_TOKEN is not set, so LinkedIn data cannot be read."),
    };

    return async (pipeline) => {
        const services = [...new Set(pipeline.flatMap((e) => e.services))];
        const messages = await Promise.all(services.map(async (service) => ({ service, message: await checks[service]() })));
        return messages.flatMap(({ service, message }) => (message === null
            ? []
            : [{ service, message, agents: pipeline.filter((e) => e.services.includes(service)).map((e) => e.agent) }]));
    };
}
