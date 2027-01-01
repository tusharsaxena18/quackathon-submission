// Mistral Small (open weights, served by Cloudflare Workers AI) audited next to Gemini and the Groq open model.
import { createCloudflareModel, MISTRAL_SMALL_MODEL } from "../../../services/cloudflare";
import { createOpenModelClient, type OpenChat } from "./openModel";
import type { ProviderClient } from "./types";

export const MISTRAL_PROVIDER_ID = "mistral";

export function createMistralProviderClient(options: { model?: OpenChat } = {}): ProviderClient {
    return createOpenModelClient(MISTRAL_PROVIDER_ID, MISTRAL_SMALL_MODEL, options.model ?? createCloudflareModel(MISTRAL_SMALL_MODEL));
}
