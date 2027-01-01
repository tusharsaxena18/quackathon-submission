// Saved orchestrator runs. Local JSON files for now; the interface lets a database replace them later.
import fs from "fs/promises";
import path from "path";
import type { AgentRun, OrchestratorResult, Plan, RunDetail, RunMetadata, RunTimings } from "../../types/orchestrator";

export interface RunSummary {
    metadata: RunMetadata;
    timings: RunTimings;
    diagram: string;
    report: OrchestratorResult;
}

export interface OrchestratorRunStore {
    start: (metadata: RunMetadata, plan: Plan) => Promise<void>;
    saveAgent: (runId: string, run: AgentRun) => Promise<void>;
    finish: (summary: RunSummary) => Promise<void>;
    get: (runId: string) => Promise<RunDetail | null>;
}

/** Run ids become folder names, so anything that is not exactly one of ours is refused. */
export const isRunId = (value: string): boolean => /^orc_\d{8}T\d{6}Z_[0-9a-f]{6}$/.test(value);

const SECRET_NAME = /(KEY(_\d+)?|TOKEN|SECRET|PASSWORD|MONGO_URI)$/;

/** Provider errors can echo a request URL with its key, so configured secrets are removed before anything is written. */
export function redactSecrets(text: string, env: NodeJS.ProcessEnv = process.env): string {
    let clean = text;
    for (const [name, value] of Object.entries(env)) {
        if (value && value.length >= 8 && SECRET_NAME.test(name)) clean = clean.split(value).join("[redacted]");
    }
    return clean;
}

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException | null)?.code === "ENOENT";

export class FileOrchestratorRunStore implements OrchestratorRunStore {
    constructor(private readonly root: string = path.join(process.cwd(), ".orchestrator", "runs")) {}

    private dir(runId: string): string {
        if (!isRunId(runId)) throw new Error(`Invalid run id: ${runId}`);
        return path.join(this.root, runId);
    }

    private async write(runId: string, file: string, content: unknown): Promise<void> {
        const target = path.join(this.dir(runId), file);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, redactSecrets(typeof content === "string" ? content : JSON.stringify(content, null, 2)), "utf-8");
    }

    private async read<T>(runId: string, file: string): Promise<T | null> {
        try {
            return JSON.parse(await fs.readFile(path.join(this.dir(runId), file), "utf-8")) as T;
        } catch (err) {
            if (isMissing(err)) return null;
            throw err;
        }
    }

    async start(metadata: RunMetadata, plan: Plan): Promise<void> {
        await Promise.all([this.write(metadata.run_id, "metadata.json", metadata), this.write(metadata.run_id, "plan.json", plan)]);
    }

    async saveAgent(runId: string, run: AgentRun): Promise<void> {
        const { input, ...output } = run;
        await Promise.all([this.write(runId, `inputs/${run.agent}.json`, input), this.write(runId, `outputs/${run.agent}.json`, output)]);
    }

    async finish({ metadata, timings, diagram, report }: RunSummary): Promise<void> {
        const id = metadata.run_id;
        await Promise.all([
            this.write(id, "metadata.json", metadata), this.write(id, "timings.json", timings),
            this.write(id, "diagram.mmd", diagram), this.write(id, "report.json", report),
        ]);
    }

    async get(runId: string): Promise<RunDetail | null> {
        if (!isRunId(runId)) return null;
        const [metadata, plan] = await Promise.all([this.read<RunMetadata>(runId, "metadata.json"), this.read<Plan>(runId, "plan.json")]);
        if (!metadata || !plan) return null;

        const agents = await Promise.all(plan.stages.flatMap((s) => s.agents).map(async (agent) => {
            const output = await this.read<Omit<AgentRun, "input">>(runId, `outputs/${agent}.json`);
            return output ? [{ ...output, input: await this.read<unknown>(runId, `inputs/${agent}.json`) }] : [];
        }));
        const diagram = await fs.readFile(path.join(this.dir(runId), "diagram.mmd"), "utf-8").catch((err: unknown) => {
            if (isMissing(err)) return null;
            throw err;
        });
        return {
            metadata, plan, agents: agents.flat(), diagram,
            timings: await this.read<RunTimings>(runId, "timings.json"), report: await this.read<OrchestratorResult>(runId, "report.json"),
        };
    }
}
