// Open-weights models served by Cloudflare Workers AI through its OpenAI-compatible API. Used to audit Mistral Small next to Gemini.
import { ChatOpenAI } from "@langchain/openai";

export const MISTRAL_SMALL_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

/**
 * Workers AI cuts answers at 256 tokens unless told otherwise, which would silently drop brands named later in an answer.
 * High enough for a full answer, low enough that one runaway answer cannot spend much of the free 10,000 neurons a day.
 */
export const CLOUDFLARE_MAX_TOKENS = 2_048;

/**
 * True when both Cloudflare settings are present. Only one of them is a setup mistake, so it is refused: skipping the model
 * quietly would look like a normal run without it.
 */
export function hasCloudflareCredentials(): boolean {
    const account = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID);
    const token = Boolean(process.env.CLOUDFLARE_API_TOKEN);
    if (account !== token) {
        throw new Error(`${account ? "CLOUDFLARE_API_TOKEN" : "CLOUDFLARE_ACCOUNT_ID"} is not set: Cloudflare Workers AI needs both the account id and an API token.`);
    }
    return account;
}

export function createCloudflareModel(modelName: string): ChatOpenAI {
    if (!hasCloudflareCredentials()) throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are not set.");
    return new ChatOpenAI({
        model: modelName,
        apiKey: process.env.CLOUDFLARE_API_TOKEN,
        configuration: { baseURL: `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1` },
        temperature: 0.2,
        maxTokens: CLOUDFLARE_MAX_TOKENS,
        // The audit's dispatcher retries; retrying here too would multiply calls on a 429.
        maxRetries: 0,
    });
}
