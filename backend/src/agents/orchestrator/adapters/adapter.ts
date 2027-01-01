// The common shape of an adapter: company profile in, the agent's own input and output kept, a common result out.
import type { z } from "zod";
import type { AgentName, AgentResult, CompanyProfile, Handoff } from "../../../types/orchestrator";
import type { AuditMode } from "../../../types/aiVisibility";
import type { AgentStorage } from "../../../services/persistence/mongoAgentStorage";
import type { TraceStore } from "../../businessModel/tools/trace";

export interface AdapterContext {
    handoff: Handoff;
    audit_mode: AuditMode;
    /** Where the agents save their own data. Left out, each one uses its local files. */
    storage?: AgentStorage;
}

export interface PreparedRun {
    input: unknown;
    execute: () => Promise<{ raw: unknown; result: AgentResult }>;
}

export interface AgentAdapter {
    /** Throws InvalidAgentInputError when the profile cannot be turned into valid input. */
    prepare: (profile: CompanyProfile, context: AdapterContext) => PreparedRun;
}
export type AdapterMap = Record<AgentName, AgentAdapter>;

/** Retrying cannot fix bad input, so it is told apart from other failures. */
export class InvalidAgentInputError extends Error {}

export function createAdapter<S extends z.ZodType, O>(spec: {
    schema: S;
    buildInput: (profile: CompanyProfile, context: AdapterContext) => z.input<S>;
    run: (input: z.output<S>, context: AdapterContext) => Promise<O>;
    toResult: (output: O, input: z.output<S>) => AgentResult;
}): AgentAdapter {
    return {
        prepare(profile, context) {
            const parsed = spec.schema.safeParse(spec.buildInput(profile, context));
            if (!parsed.success) {
                const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
                throw new InvalidAgentInputError(`Invalid input: ${issues}`);
            }
            const input = parsed.data;
            return {
                input,
                execute: async () => {
                    const raw = await spec.run(input, context);
                    return { raw, result: spec.toResult(raw, input) };
                },
            };
        },
    };
}

/** Drops undefined values, so optional facts are left out instead of being passed on as undefined. */
export function defined<T extends Record<string, unknown>>(facts: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
    return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

/** For facts the planner has already checked are present; reaching the error means pipeline.ts and the adapter disagree. */
export function need<T>(value: T | undefined, field: string): T {
    if (value === undefined) throw new InvalidAgentInputError(`Missing from the company profile: ${field}`);
    return value;
}

export const companyId = (profile: CompanyProfile): string =>
    profile.company_id ?? (profile.startup_name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || profile.startup_name);

export const traceOptions = ({ storage }: AdapterContext, agent: AgentName): { traceStore?: TraceStore } => (storage ? { traceStore: storage.traces(agent) } : {});

export const traceSource = (id: string): string => `trace ${id}`;

export const formatNumber = (value: number): string => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
