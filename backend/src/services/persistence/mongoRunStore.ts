// MongoDB storage for the orchestrator API. One record per run, and one per agent, because MongoDB limits a record to
// 16 MB and the agents' own output can be large. It uses the application's existing Db and never connects on its own.
import type { Collection, Db } from "mongodb";
import type { EvaluationRecord, EvaluationStore, UploadRecord, UploadRecordStore } from "../../types/evaluations";
import type { AgentRun, Plan, RunDetail, RunMetadata, RunTimings } from "../../types/orchestrator";
import { cleanForMongo as clean, removeAgentData, type LinkedData } from "./mongoAgentStorage";
import { isRunId, type OrchestratorRunStore, type RunSummary } from "./orchestratorRunStore";

interface RunDocument extends EvaluationRecord {
    metadata?: RunMetadata;
    plan?: Plan;
    timings?: RunTimings;
    diagram?: string;
    linked?: LinkedData;
}
type AgentDocument = AgentRun & { run_id: string };

export class MongoRunStore implements OrchestratorRunStore, EvaluationStore {
    private readonly runs: Collection<RunDocument>;
    private readonly agents: Collection<AgentDocument>;

    constructor(private readonly db: Db) {
        this.runs = db.collection<RunDocument>("orchestrator_runs");
        this.agents = db.collection<AgentDocument>("orchestrator_agent_runs");
    }

    async ensureIndexes(): Promise<void> {
        await this.runs.createIndex({ run_id: 1 }, { unique: true });
        await this.runs.createIndex({ state: 1 });
        await this.agents.createIndex({ run_id: 1, agent: 1 }, { unique: true });
    }

    async create(record: EvaluationRecord): Promise<void> {
        await this.runs.insertOne(clean(record));
    }

    async read(runId: string): Promise<EvaluationRecord | null> {
        if (!isRunId(runId)) return null;
        return this.runs.findOne<EvaluationRecord>({ run_id: runId }, { projection: { _id: 0, metadata: 0, plan: 0, timings: 0, diagram: 0, linked: 0 } });
    }

    async update(runId: string, changes: Partial<Omit<EvaluationRecord, "run_id">>): Promise<void> {
        await this.runs.updateOne({ run_id: runId }, { $set: clean(changes) });
    }

    async unfinished(): Promise<EvaluationRecord[]> {
        return this.runs.find<EvaluationRecord>({ state: { $in: ["queued", "running"] } }, { projection: { _id: 0 } }).toArray();
    }

    async remove(runId: string): Promise<void> {
        await this.agents.deleteMany({ run_id: runId });
        // The run's own record goes last, so that a deletion that fails halfway can be repeated.
        await removeAgentData(this.db, runId, (await this.runs.findOne({ run_id: runId }))?.linked);
        const removed = await this.runs.findOneAndDelete({ run_id: runId });
        // Again, for anything a timed-out agent saved in the meantime. Without a record it can save nothing more.
        await removeAgentData(this.db, runId, removed?.linked);
    }

    // The orchestrator's side: called while a run is in progress.

    async start(metadata: RunMetadata, plan: Plan): Promise<void> {
        await this.runs.updateOne({ run_id: metadata.run_id }, { $set: clean({ metadata, plan }) });
    }

    async saveAgent(runId: string, run: AgentRun): Promise<void> {
        await this.agents.replaceOne({ run_id: runId, agent: run.agent }, clean({ ...run, run_id: runId }), { upsert: true });
    }

    async finish({ metadata, timings, diagram }: RunSummary): Promise<void> {
        // The report is saved with the "finished" state by the evaluation service, so the two can never disagree.
        await this.runs.updateOne({ run_id: metadata.run_id }, { $set: clean({ metadata, timings, diagram }) });
    }

    async get(runId: string): Promise<RunDetail | null> {
        if (!isRunId(runId)) return null;
        const run = await this.runs.findOne({ run_id: runId });
        if (!run?.metadata || !run.plan) return null;
        const agents = await this.agents.find<AgentRun>({ run_id: runId }, { projection: { _id: 0, run_id: 0 } }).toArray();
        const order = run.plan.stages.flatMap((s) => s.agents);
        return {
            metadata: run.metadata, plan: run.plan, timings: run.timings ?? null, diagram: run.diagram ?? null, report: run.report,
            agents: agents.sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent)),
        };
    }
}

export class MongoUploadRecordStore implements UploadRecordStore {
    private readonly uploads: Collection<UploadRecord>;

    constructor(db: Db) {
        this.uploads = db.collection<UploadRecord>("orchestrator_uploads");
    }

    async ensureIndexes(): Promise<void> {
        await this.uploads.createIndex({ upload_id: 1 }, { unique: true });
        await this.uploads.createIndex({ delete_after: 1 });
    }

    async add(record: UploadRecord): Promise<void> {
        await this.uploads.insertOne({ ...record });
    }

    async setDeleteAfter(uploadId: string, deleteAfter: string | null): Promise<boolean> {
        return (await this.uploads.updateOne({ upload_id: uploadId }, { $set: { delete_after: deleteAfter } })).matchedCount === 1;
    }

    async has(uploadId: string): Promise<boolean> {
        return (await this.uploads.countDocuments({ upload_id: uploadId }, { limit: 1 })) === 1;
    }

    async remove(uploadId: string): Promise<void> {
        await this.uploads.deleteOne({ upload_id: uploadId });
    }

    async takeExpired(now: string): Promise<UploadRecord | null> {
        return this.uploads.findOneAndDelete({ delete_after: { $ne: null, $lte: now } }, { projection: { _id: 0 } });
    }
}
