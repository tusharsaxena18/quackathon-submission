// What the audited open-weights models share, whoever serves them (Groq, Cloudflare). They answer from training data alone: no search tool.
import { answerWithin, servedVersion, textOf, usageOf, type ChatAnswer } from "./chat";
import { toProviderError, type ProviderCallOptions, type ProviderCallResult, type ProviderClient } from "./types";

/** The slice of a chat model this provider uses, so tests can stand in for the API. */
export interface OpenChat {
    invoke(input: string): Promise<ChatAnswer>;
}

// Reasoning models can leak their thinking into the content when the API's reasoning_format is not honoured; it must never
// be scored as the answer (it names products the answer itself may not recommend).
const THINK_BLOCK = /<think>[\s\S]*?<\/think>/gi;
const withoutThinking = (text: string): string => text.replace(THINK_BLOCK, "").trim();

/** @param id the model family the answers are reported under */
export function createOpenModelClient(id: string, modelName: string, chat: OpenChat): ProviderClient {
    return {
        id,
        async call(query: string, callOptions: ProviderCallOptions): Promise<ProviderCallResult> {
            const started = Date.now();
            try {
                const message = await answerWithin(chat.invoke(query), callOptions.timeoutMs, id);
                const usage = usageOf(message);
                // "length" means the answer hit the max_tokens cap; mentions it would have made later are missing.
                const truncated = message.response_metadata?.finish_reason === "length";
                return {
                    text: withoutThinking(textOf(message.content)),
                    citations: [],
                    model: modelName,
                    model_version: servedVersion(message.response_metadata, modelName),
                    latency_ms: Date.now() - started,
                    input_tokens: usage.input,
                    output_tokens: usage.output,
                    ...(truncated ? { truncated: true } : {}),
                };
            } catch (error) {
                throw toProviderError(error);
            }
        },
    };
}
