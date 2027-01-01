// Mistral Small (open weights) audited through Cloudflare Workers AI, next to Gemini and gpt-oss. Offline: chat models are
// stand-ins or never invoked, so no credentials or quota are needed.
import assert from "node:assert/strict";
import test from "node:test";
import { runVisibilityAudit } from "../../agents/aiVisibility/aiVisibilityAgent";
import { resolveConfig } from "../../agents/aiVisibility/config";
import { createAuditDeps } from "../../agents/aiVisibility/graph/deps";
import { createMistralProviderClient, MISTRAL_PROVIDER_ID } from "../../agents/aiVisibility/providers/cloudflare";
import type { OpenChat } from "../../agents/aiVisibility/providers/openModel";
import { ProviderCallError, toProviderError } from "../../agents/aiVisibility/providers/types";
import { CLOUDFLARE_MAX_TOKENS, createCloudflareModel, MISTRAL_SMALL_MODEL } from "../../services/cloudflare";
import type { AuditMode } from "../../types/aiVisibility";
import { createHelperModel } from "../../services/llm";
import { auditOptions, fakeProvider, FULL_INPUT } from "./harness";

const ENV_KEYS = ["GEMINI_KEY_1", "GROQ_API_KEY", "LLM_HELPER_PROVIDER", "GROQ_AUDIT_MODEL", "AI_VISIBILITY_OPEN_MODEL", "AI_VISIBILITY_GROUNDED", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"] as const;
type EnvKey = (typeof ENV_KEYS)[number];
const FAKE_KEY = "test-key-not-real";

function withEnv<T>(env: Partial<Record<EnvKey, string>>, fn: () => T): T {
    const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    const apply = (values: Partial<Record<EnvKey, string | undefined>>) => {
        for (const key of ENV_KEYS) {
            const value = values[key];
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    };
    apply(env);
    try {
        return fn();
    } finally {
        apply(saved);
    }
}

const CLOUDFLARE = { CLOUDFLARE_ACCOUNT_ID: "test-account", CLOUDFLARE_API_TOKEN: FAKE_KEY };
const ids = (env: Partial<Record<EnvKey, string>>, mode: AuditMode = "full") => withEnv(env, () => createAuditDeps({ serp: null, mode }).providers.map((p) => p.id));

const mistralChat = (finishReason: string): OpenChat => ({
    async invoke() {
        return {
            content: "Canva is the easiest choice.",
            response_metadata: { model_name: MISTRAL_SMALL_MODEL, finish_reason: finishReason },
            usage_metadata: { input_tokens: 20, output_tokens: 700 },
        };
    },
});

test("Mistral runs next to Gemini and gpt-oss only when open models are on and Cloudflare credentials are set", () => {
    assert.deepEqual(ids({ GEMINI_KEY_1: FAKE_KEY, ...CLOUDFLARE }), ["gemini"], "credentials alone do not add it");
    assert.deepEqual(ids({ GEMINI_KEY_1: FAKE_KEY, AI_VISIBILITY_OPEN_MODEL: "true" }), ["gemini"]);
    assert.deepEqual(ids({ GEMINI_KEY_1: FAKE_KEY, AI_VISIBILITY_OPEN_MODEL: "true", ...CLOUDFLARE }), ["gemini", "mistral"], "no Groq key needed");
    const all = { GEMINI_KEY_1: FAKE_KEY, GROQ_API_KEY: FAKE_KEY, AI_VISIBILITY_OPEN_MODEL: "true", ...CLOUDFLARE };
    assert.deepEqual(ids(all, "research"), ["gemini", "mistral", "gpt_oss"]);
    assert.deepEqual(ids(all, "full"), ["gemini", "mistral"], "the slow Groq model holds up the whole audit, so only research runs wait for it");
    assert.deepEqual(ids(all, "quick"), ["gemini", "mistral"]);
});

test("half-configured Cloudflare credentials are refused, naming the missing one", () => {
    const base = { GEMINI_KEY_1: FAKE_KEY, AI_VISIBILITY_OPEN_MODEL: "true" };
    assert.throws(() => ids({ ...base, CLOUDFLARE_ACCOUNT_ID: "test-account" }), /CLOUDFLARE_API_TOKEN is not set/);
    assert.throws(() => ids({ ...base, CLOUDFLARE_API_TOKEN: FAKE_KEY }), /CLOUDFLARE_ACCOUNT_ID is not set/);
});

test("the request raises Cloudflare's 256-token default, targets the account and leaves retries to the dispatcher", () => {
    const model = withEnv(CLOUDFLARE, () => createCloudflareModel(MISTRAL_SMALL_MODEL));
    const params: Record<string, unknown> = { ...model.invocationParams({}) };
    assert.equal(params.max_tokens, CLOUDFLARE_MAX_TOKENS);
    assert.ok(CLOUDFLARE_MAX_TOKENS >= 2_000);
    assert.equal(params.model, MISTRAL_SMALL_MODEL);
    assert.equal(model.clientConfig.baseURL, "https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1");
    assert.equal(model.caller["maxRetries"], 0);
});

test("the provider reports as mistral and marks an answer cut at the length cap", async () => {
    const client = createMistralProviderClient({ model: mistralChat("stop") });
    assert.equal(client.id, MISTRAL_PROVIDER_ID);
    const result = await client.call("best design tool", { timeoutMs: 1_000 });
    assert.equal(result.text, "Canva is the easiest choice.");
    assert.equal(result.model, MISTRAL_SMALL_MODEL);
    assert.equal(result.output_tokens, 700);
    assert.deepEqual(result.citations, []);
    assert.equal(result.truncated, undefined);
    assert.equal((await createMistralProviderClient({ model: mistralChat("length") }).call("q", { timeoutMs: 1_000 })).truncated, true);
});

test("a spent daily allowance is not retried, but a brief capacity shortage is", () => {
    const spent = toProviderError(new Error('429 {"errors":[{"message":"you have used up your daily free allocation of 10,000 neurons","code":4006}]}'));
    assert.ok(spent instanceof ProviderCallError);
    assert.deepEqual([spent.code, spent.retryable], ["daily_quota_exhausted", false]);
    const busy = toProviderError(new Error('429 {"errors":[{"message":"Capacity temporarily exceeded, please try again.","code":3040}]}'));
    assert.deepEqual([busy.code, busy.retryable], ["rate_limited", true]);
});

test("an audit reports Mistral's mention rate; without Mistral it is null, not 0", async () => {
    assert.ok(resolveConfig().providers.mistral, "a default config entry, so calls are not refused as unconfigured");
    const all = await runVisibilityAudit(FULL_INPUT, auditOptions({ providers: [fakeProvider("gemini"), fakeProvider("gpt_oss"), fakeProvider("mistral")] }));
    assert.deepEqual([...all.run_stats.models_queried].sort(), ["gemini", "gpt_oss", "mistral"]);
    assert.equal(typeof all.findings.metrics.mention_rate_by_model.mistral, "number");
    const geminiOnly = await runVisibilityAudit(FULL_INPUT, auditOptions({ providers: [fakeProvider("gemini")] }));
    assert.equal(geminiOnly.findings.metrics.mention_rate_by_model.mistral, null);
});

test("re-reads run 12 at once on Cloudflare only; other helpers' free limits cannot take it", () => {
    const parallel = (env: Partial<Record<EnvKey, string>>) => withEnv(env, () => createAuditDeps({ serp: null }).config.parse.escalation_concurrency);
    assert.equal(parallel({ GEMINI_KEY_1: FAKE_KEY, LLM_HELPER_PROVIDER: "cloudflare", ...CLOUDFLARE }), 12);
    assert.equal(parallel({ GEMINI_KEY_1: FAKE_KEY, GROQ_API_KEY: FAKE_KEY, LLM_HELPER_PROVIDER: "groq" }), 3);
});

test("LLM_HELPER_PROVIDER=cloudflare moves helper work to Mistral Small, and fails loudly without credentials", () => {
    withEnv({ LLM_HELPER_PROVIDER: "cloudflare", ...CLOUDFLARE }, () => assert.equal((createHelperModel() as unknown as { model: string }).model, MISTRAL_SMALL_MODEL));
    withEnv({ LLM_HELPER_PROVIDER: "cloudflare" }, () => assert.throws(() => createHelperModel(), /CLOUDFLARE_ACCOUNT_ID/));
});
