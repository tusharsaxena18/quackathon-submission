// Public entry points of the orchestrator: planRun, runOrchestrator and getRun. Nothing here knows about HTTP, so the
// command-line runner and a later API can share it.
import { AsyncLocalStorage } from "async_hooks";
import { randomBytes } from "crypto";
import fs from "fs/promises";
import { FileOrchestratorRunStore, isRunId, type OrchestratorRunStore } from "../../services/persistence/orchestratorRunStore";
import {
    OrchestratorRequestSchema, type OrchestratorRequest, type OrchestratorResult, type ParsedRequest, type PipelineEntry, type Plan,
    type ProgressEvent, type RunDetail, type RunMetadata,
} from "../../types/orchestrator";
import type { AgentStorage } from "../../services/persistence/mongoAgentStorage";
import { ADAPTERS } from "./adapters";
import type { AdapterMap } from "./adapters/adapter";
import { renderDiagram } from "./diagram";
import { createOrchestratorGraph } from "./graph";
import { createFindingGrouper, type GroupFindingsFn } from "./dedupe";
import { createOutcomeWriter, type WriteOutcomeFn } from "./outcome";
import { PIPELINE } from "./pipeline";
import { buildPlan } from "./plan";
import { createPreflight, type Preflight } from "./preflight";

export interface OrchestratorOptions {
    onProgress?: (event: ProgressEvent) => void;
    store?: OrchestratorRunStore;
    adapters?: AdapterMap;
    pipeline?: readonly PipelineEntry[];
    preflight?: Preflight;
    /** null turns the LLM wording off and uses the template. */
    writeOutcome?: WriteOutcomeFn | null;
    /** Finds findings that say the same thing in different words; null merges by wording only. */
    groupFindings?: GroupFindingsFn | null;
    now?: () => number;
    /** The id to run under, for callers that need it before the run starts. */
    runId?: string;
    /** Where the agents save traces, audits and plans. Left out, each one uses its local files. */
    storage?: AgentStorage;
}

/** The only error runOrchestrator and planRun throw on purpose; agent failures are part of the result. */
export class InvalidRequestError extends Error {}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function makeOrchestratorRunId(now: Date = new Date()): string {
    const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    return `orc_${stamp}_${randomBytes(3).toString("hex")}`;
}

/** Checked up front because Business Model would read a mistyped path as the deck's text. */
async function assertReadablePdf(file: string): Promise<void> {
    let handle: fs.FileHandle | undefined;
    try {
        handle = await fs.open(file, "r");
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(5), 0, 5, 0);
        if (buffer.subarray(0, bytesRead).toString("latin1") !== "%PDF-") throw new InvalidRequestError(`Not a PDF: ${file}`);
    } catch (err) {
        throw err instanceof InvalidRequestError ? err : new InvalidRequestError(`Cannot read ${file}: ${errorMessage(err)}`);
    } finally {
        await handle?.close();
    }
}

async function parseRequest(request: OrchestratorRequest): Promise<ParsedRequest> {
    const parsed = OrchestratorRequestSchema.safeParse(request);
    if (!parsed.success) {
        throw new InvalidRequestError(`Invalid request: ${parsed.error.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; ")}`);
    }
    const { deck_path, financial_files = [] } = parsed.data.profile;
    await Promise.all([...(deck_path ? [deck_path] : []), ...financial_files].map(assertReadablePdf));
    return parsed.data;
}

async function plan(request: ParsedRequest, options: OrchestratorOptions): Promise<Plan> {
    const pipeline = options.pipeline ?? PIPELINE;
    const warnings = await (options.preflight ?? createPreflight())(pipeline);
    return buildPlan(request, pipeline, warnings);
}

/** The agents, stages, skipped agents and warnings for a request. Calls no agent. */
export async function planRun(request: OrchestratorRequest, options: OrchestratorOptions = {}): Promise<Plan> {
    return plan(await parseRequest(request), options);
}

export async function runOrchestrator(rawRequest: OrchestratorRequest, options: OrchestratorOptions = {}): Promise<OrchestratorResult> {
    const now = options.now ?? Date.now;
    const store = options.store ?? new FileOrchestratorRunStore();
    const request = await parseRequest(rawRequest);
    const runPlan = await plan(request, options);

    const startedAt = now();
    const runId = options.runId ?? makeOrchestratorRunId(new Date(startedAt));
    if (!isRunId(runId)) throw new InvalidRequestError(`Not a valid run id: ${runId}`);
    const metadata: RunMetadata = {
        run_id: runId, started_at: new Date(startedAt).toISOString(), ended_at: null,
        requested_agents: request.agents ?? null, startup_name: request.profile.startup_name, question: request.question ?? null,
    };

    // Neither a full disk nor a faulty progress listener should cost the caller results that took minutes to produce.
    const save = async (work: () => Promise<void>): Promise<void> => {
        try {
            await work();
        } catch (err) {
            console.warn(`[Orchestrator] Could not save run ${runId}: ${errorMessage(err)}`);
        }
    };
    const progress = (event: ProgressEvent): void => {
        try {
            options.onProgress?.(event);
        } catch (err) {
            console.warn(`[Orchestrator] Progress listener failed: ${errorMessage(err)}`);
        }
    };

    await save(() => store.start(metadata, runPlan));
    progress({ type: "planned", run_id: runId, plan: runPlan });

    const graph = createOrchestratorGraph({
        adapters: options.adapters ?? ADAPTERS,
        pipeline: options.pipeline ?? PIPELINE,
        now,
        // LangGraph passes its config, step limit included, to any graph started inside a node. The agents are graphs with
        // their own limits, so they run in the async context captured here, before the orchestrator's graph starts.
        isolate: AsyncLocalStorage.snapshot(),
        writeOutcome: options.writeOutcome === undefined ? createOutcomeWriter() : options.writeOutcome,
        groupFindings: options.groupFindings === undefined ? createFindingGrouper() : options.groupFindings,
        progress,
        ...(options.storage ? { storage: options.storage } : {}),
        onAgentFinished: (run) => save(() => store.saveAgent(runId, run)),
    });
    // Three steps per stage plus the report; LangGraph's default limit of 25 would cap the pipeline at eight stages.
    const state = await graph.invoke({ runId, request, plan: runPlan }, { recursionLimit: 3 * runPlan.stages.length + 10 });
    const report = state.report;
    if (!report) throw new Error("the orchestrator graph finished without a report");

    const endedAt = now();
    await save(() => store.finish({
        metadata: { ...metadata, ended_at: new Date(endedAt).toISOString() },
        timings: {
            total_ms: endedAt - startedAt,
            stages: state.stageTimes,
            agents: state.runs.map(({ agent, started_at, duration_ms, attempts }) => ({ agent, started_at, duration_ms, attempts })),
        },
        diagram: renderDiagram(runPlan, state.runs),
        report,
    }));
    return report;
}

/** A saved run, or null when there is none with that id (including ids that are not valid). */
export const getRun = (runId: string, store: OrchestratorRunStore = new FileOrchestratorRunStore()): Promise<RunDetail | null> => store.get(runId);
