// src\agents\aiVisibility\standalone.ts
// Runs audits without the orchestrator: `npm run audit:ai-visibility -- [--full | --research] input.json [more.json]`.
// Quick (12 questions) by default; --full asks the whole battery, --research also asks the slow Groq open model.
// Point cron (or any scheduler) at that command. Persistence is MongoDB when MONGO_URI is set, otherwise JSON files, and
// runs are checkpointed so one that crashes can be resumed.
import dotenv from "dotenv";
dotenv.config();

import fs from "fs/promises";
import { MongoCheckpointSaver } from "../../services/persistence/mongoCheckpointSaver";
import { FileVisibilityStore, MongoVisibilityStore, type VisibilityStore } from "../../services/persistence/visibilityStore";
import { closeDb, getDb } from "../../config/dbConn";
import { runVisibilityAudit, type AuditOptions } from "./aiVisibilityAgent";
import type { AuditMode } from "../../types/aiVisibility";
import type { AIVisibilityOutput } from "../../types/schema";
import { runVisibilityAdvisor } from "./advisor/advisorAgent";
import { renderPlan } from "./advisor/standalone";
import { createDefaultAdvisorStores } from "./advisor/stores";
import { renderReport } from "./tools/analysis/renderAnalysis";

/** Runs the given inputs one after another and returns every output; one failure never stops the rest. */
export async function runScheduledAudits(inputs: unknown[], options: AuditOptions = {}): Promise<AIVisibilityOutput[]> {
    const outputs: AIVisibilityOutput[] = [];
    for (const input of inputs) outputs.push(await runVisibilityAudit(input, options));
    return outputs;
}

const MODE_FLAGS: Record<string, AuditMode> = { "--quick": "quick", "--full": "full", "--research": "research" };

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const flags = args.filter((a) => a.startsWith("--"));
    const files = args.filter((a) => !a.startsWith("--"));
    if (files.length === 0 || flags.length > 1 || flags.some((f) => !(f in MODE_FLAGS))) {
        console.error("Usage: npm run audit:ai-visibility -- [--quick | --full | --research] <input.json> [more.json ...]");
        process.exit(2);
    }

    const inputs = await Promise.all(files.map(async (file) => JSON.parse(await fs.readFile(file, "utf-8")) as unknown));
    const mode = MODE_FLAGS[flags[0] ?? "--quick"] ?? "quick";
    const options: AuditOptions = { mode };
    let store: VisibilityStore = new FileVisibilityStore();

    if (process.env.MONGO_URI) {
        // The application's own connection helper; this entry point is the "application" when run standalone.
        const db = await getDb();
        const mongoStore = new MongoVisibilityStore(db);
        const checkpointer = new MongoCheckpointSaver(db);
        await Promise.all([mongoStore.ensureIndexes(), checkpointer.ensureIndexes()]);
        store = mongoStore;
        options.checkpointer = checkpointer;
    }
    options.store = store;

    for (const input of inputs) {
        const [output] = await runScheduledAudits([input], options);
        if (!output) continue;
        console.log(`${renderReport(output)}\n`);
        if (output.status === "failed") continue;
        // The analysis is already on screen; the action plan follows. A quick audit skips its drafted copy to stay quick.
        const plan = await runVisibilityAdvisor({ run_id: output.run_id }, { ...(await createDefaultAdvisorStores()), ...(mode === "quick" ? { draft: null } : {}) });
        console.log(`${renderPlan(plan)}\n`);
    }
    await closeDb();
}

if (require.main === module) {
    main().then(() => process.exit(0)).catch((error: unknown) => {
        console.error("Scheduled audit failed:", error instanceof Error ? error.message : error);
        process.exit(1);
    });
}
