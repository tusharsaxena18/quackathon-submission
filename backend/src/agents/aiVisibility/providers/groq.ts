// An open-weights model (gpt-oss or Qwen, served by Groq) audited next to Gemini. It answers from training data alone: no search tool.
import { createGroqModel, DEFAULT_GROQ_AUDIT_MODEL, GROQ_AUDIT_MAX_TOKENS, type GroqChat } from "../../../services/groq";
import { createOpenModelClient, type OpenChat } from "./openModel";
import type { ProviderClient } from "./types";

// Results are reported under the model family, like "gemini", so they compare across runs whatever the exact version.
const FAMILIES: { pattern: RegExp; id: string }[] = [
    { pattern: /gpt-oss/i, id: "gpt_oss" },
    { pattern: /qwen/i, id: "qwen" },
];

/** The provider id a Groq model is reported under; throws for a family the report does not know. */
export function openModelFamily(modelName: string): string {
    const family = FAMILIES.find((f) => f.pattern.test(modelName));
    // Reporting another family's answers under a known name would silently corrupt the per-model results.
    if (!family) throw new Error(`GROQ_AUDIT_MODEL must be a gpt-oss or Qwen model, the families the report knows; got "${modelName}"`);
    return family.id;
}

export interface GroqProviderOptions {
    model?: OpenChat;
}

/**
 * The audited model, unthrottled because the audit's dispatcher spaces calls. Only Qwen is capped (GROQ_AUDIT_MAX_TOKENS), for
 * its 1,000 output-tokens-a-minute limit; gpt-oss has no output limit, so its answers are never cut short.
 */
export function createAuditChat(modelName: string): GroqChat {
    return createGroqModel(modelName, openModelFamily(modelName) === "qwen" ? { maxTokens: GROQ_AUDIT_MAX_TOKENS } : {});
}

export function createGroqProviderClient(
    modelName: string = process.env.GROQ_AUDIT_MODEL || DEFAULT_GROQ_AUDIT_MODEL,
    options: GroqProviderOptions = {},
): ProviderClient {
    const id = openModelFamily(modelName);
    const chat: OpenChat = options.model ?? createAuditChat(modelName);

    return createOpenModelClient(id, modelName, chat);
}
