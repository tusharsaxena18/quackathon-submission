// Where the agents of one orchestrator run save their own data in MongoDB: step-by-step traces, AI Visibility audits and
// advisor plans. Everything is linked to the run, so deleting the run can delete it too. The command line does not use this.
import type { Collection, Db } from "mongodb";
import type { TraceStore } from "../../agents/businessModel/tools/trace";
import type { CallLogEntry, ParsedResponse, RawResponse, VisibilityQuery } from "../../types/aiVisibility";
import type { AdvisorPlan } from "../../types/aiVisibilityAdvisor";
import type { TraceEvent } from "../../types/businessModel";
import type { AgentName } from "../../types/orchestrator";
import { MongoAdvisorStore, type AdvisorStore } from "./advisorStore";
import { redactSecrets } from "./orchestratorRunStore";
import { MongoVisibilityStore, type QuerySetKey, type StoredRun, type VisibilityStore } from "./visibilityStore";

/** The stores handed to the agents of one run. */
export interface AgentStorage {
    traces: (agent: AgentName) => TraceStore;
    visibilityStore: VisibilityStore;
    advisorStore: AdvisorStore;
}

/** What a run saved outside its own records, kept on the run's record. */
export interface LinkedData {
    audit_ids?: string[];
    plan_ids?: string[];
    query_sets?: QuerySetKey[];
}

interface TraceDocument {
    run_id: string;
    agent: AgentName;
    trace_id: string;
    events: TraceEvent[];
}

type Link = (field: keyof LinkedData, value: string | QuerySetKey) => Promise<void>;

/** Plain JSON with configured secrets removed. MongoDB would also turn an undefined value into null, which the schemas refuse. */
export const cleanForMongo = <T>(value: T): T => JSON.parse(redactSecrets(JSON.stringify(value))) as T;

const tracesOf = (db: Db): Collection<TraceDocument> => db.collection<TraceDocument>("orchestrator_traces");

/**
 * Notes on the run's record what is about to be saved. An agent that timed out keeps working and may only save after its
 * run was deleted; there is no record then, and the error stops the save.
 */
const createLink = (db: Db, runId: string): Link => async (field, value) => {
    const { matchedCount } = await db.collection("orchestrator_runs").updateOne({ run_id: runId }, { $addToSet: { [`linked.${field}`]: value } });
    if (matchedCount === 0) throw new Error(`Run ${runId} no longer exists`);
};

class RunVisibilityStore extends MongoVisibilityStore {
    constructor(db: Db, private readonly link: Link) {
        super(db);
    }
    override async saveRun(run: StoredRun): Promise<void> {
        await this.link("audit_ids", run.run_id);
        await super.saveRun(cleanForMongo(run));
    }
    override async saveRawResponses(auditId: string, rows: RawResponse[]): Promise<void> {
        await this.link("audit_ids", auditId);
        await super.saveRawResponses(auditId, cleanForMongo(rows));
    }
    override async saveParsedResults(auditId: string, rows: ParsedResponse[]): Promise<void> {
        await this.link("audit_ids", auditId);
        await super.saveParsedResults(auditId, cleanForMongo(rows));
    }
    override async saveTrace(auditId: string, entries: CallLogEntry[]): Promise<void> {
        await this.link("audit_ids", auditId);
        await super.saveTrace(auditId, cleanForMongo(entries));
    }
    override async saveQuerySet(startupId: string, inputsHash: string, queries: VisibilityQuery[]): Promise<void> {
        await this.link("query_sets", { startup_id: startupId, inputs_hash: inputsHash });
        await super.saveQuerySet(startupId, inputsHash, cleanForMongo(queries));
    }
}

class RunAdvisorStore extends MongoAdvisorStore {
    constructor(db: Db, private readonly link: Link) {
        super(db);
    }
    override async savePlan(plan: AdvisorPlan): Promise<void> {
        await this.link("plan_ids", plan.plan_id);
        await super.savePlan(cleanForMongo(plan));
    }
    override async saveTrace(planId: string, entries: CallLogEntry[]): Promise<void> {
        await this.link("plan_ids", planId);
        await super.saveTrace(planId, cleanForMongo(entries));
    }
}

export function createMongoAgentStorage(db: Db, runId: string): AgentStorage {
    const link = createLink(db, runId);
    return {
        traces: (agent) => ({
            save: async (traceId, events) => {
                if (!(await db.collection("orchestrator_runs").findOne({ run_id: runId }, { projection: { _id: 1 } }))) throw new Error(`Run ${runId} no longer exists`);
                await tracesOf(db).replaceOne({ run_id: runId, trace_id: traceId }, cleanForMongo({ run_id: runId, agent, trace_id: traceId, events }), { upsert: true });
            },
        }),
        visibilityStore: new RunVisibilityStore(db, link),
        advisorStore: new RunAdvisorStore(db, link),
    };
}

export async function ensureAgentStorageIndexes(db: Db): Promise<void> {
    await Promise.all([
        tracesOf(db).createIndex({ run_id: 1, trace_id: 1 }, { unique: true }),
        new MongoVisibilityStore(db).ensureIndexes(),
        new MongoAdvisorStore(db).ensureIndexes(),
    ]);
}

/** Deletes everything the agents of a run saved. Plans go with the audit they were made from, whoever asked for them. */
export async function removeAgentData(db: Db, runId: string, { audit_ids = [], plan_ids = [], query_sets = [] }: LinkedData = {}): Promise<void> {
    await tracesOf(db).deleteMany({ run_id: runId });
    await new MongoAdvisorStore(db).deletePlans(plan_ids, audit_ids);
    await new MongoVisibilityStore(db).deleteRuns(audit_ids, query_sets);
}
