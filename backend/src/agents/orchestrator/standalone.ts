// Runs the orchestrator from the command line:
//   npm run orchestrate -- [--dry-run] [--json] [--agents a,b] request.json
import dotenv from "dotenv";
dotenv.config();

import fs from "fs/promises";
import type { OrchestratorRequest } from "../../types/orchestrator";
import { planRun, runOrchestrator } from "./orchestratorAgent";
import { renderPlan, renderProgress, renderReport } from "./render";

const USAGE = "Usage: npm run orchestrate -- [--dry-run] [--json] [--agents business_model,founder_dna] <request.json>";

function parseArgs(args: string[]): { file: string; dryRun: boolean; json: boolean; agents: string[] | null } | null {
    const files: string[] = [];
    let dryRun = false;
    let json = false;
    let agents: string[] | null = null;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        if (arg === "--dry-run") dryRun = true;
        else if (arg === "--json") json = true;
        else if (arg === "--agents") agents = (args[++i] ?? "").split(",").map((a) => a.trim()).filter(Boolean);
        else if (arg.startsWith("--")) return null;
        else files.push(arg);
    }
    return files.length === 1 && files[0] && agents?.length !== 0 ? { file: files[0], dryRun, json, agents } : null;
}

async function main(): Promise<number> {
    const args = parseArgs(process.argv.slice(2));
    if (!args) {
        console.error(USAGE);
        return 2;
    }
    const fromFile = JSON.parse(await fs.readFile(args.file, "utf-8")) as OrchestratorRequest;
    // Validated by the orchestrator, which rejects unknown agent names.
    const request = (args.agents ? { ...fromFile, agents: args.agents } : fromFile) as OrchestratorRequest;

    if (args.dryRun) {
        const plan = await planRun(request);
        console.log(args.json ? JSON.stringify(plan, null, 2) : renderPlan(plan));
        return 0;
    }
    // Progress goes to stderr so that --json output can be piped.
    const report = await runOrchestrator(request, { onProgress: (event) => {
        const line = renderProgress(event);
        if (line) console.error(line);
    } });
    console.log(args.json ? JSON.stringify(report, null, 2) : `\n${renderReport(report)}`);
    return report.status === "failed" ? 1 : 0;
}

if (require.main === module) {
    // Exits explicitly: an agent that timed out may still be running and would keep the process alive.
    main().then((code) => process.exit(code)).catch((err: unknown) => {
        console.error(err instanceof Error ? err.message : err);
        process.exit(1);
    });
}
