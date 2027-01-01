// src\agents\financialForensics\financialForensicsAgent.ts
// Financial Forensics agent: checks that a startup's deck, financial model and ledger agree with each other and
// are normal for the stage. Verification is the product. Plan and architecture: docs/financialForensics.md.
import { randomUUID } from "crypto";
import type { FinancialForensicsOutput } from "../../types/financialForensics";
import { createForensicsDeps, type ForensicsDeps, type ForensicsOptions } from "./graph/deps";
import { createForensicsGraph, failedOutput } from "./graph/forensicsGraph";

export type { ForensicsOptions };

export function makeForensicsRunId(now: Date = new Date()): string {
    const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    return `ff_${stamp}_${randomUUID().slice(0, 6)}`;
}

export const createFinancialForensicsGraph = (deps: ForensicsDeps) => createForensicsGraph(deps);

/** Entry point for the orchestrator. Always resolves to a schema-valid output, status "failed" included. */
export async function runFinancialForensicsAgent(rawInput: unknown, options: ForensicsOptions = {}): Promise<FinancialForensicsOutput> {
    const now = options.now ?? (() => new Date());
    const runId = makeForensicsRunId(now());
    try {
        const deps = createForensicsDeps(options);
        const result = await createForensicsGraph(deps).invoke({ rawInput, runId });
        if (!result.output) throw new Error("graph finished without an output");
        return result.output;
    } catch (err) {
        console.error("[FinancialForensicsAgent] Unexpected failure:", err);
        return failedOutput(runId, err instanceof Error ? err.message : String(err), now());
    }
}
