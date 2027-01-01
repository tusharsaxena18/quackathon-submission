// Starts evaluations for the API and answers questions about them. Runs go one at a time, because they share the same free
// Gemini, Apify and search allowance. The queue lives in this process, so only one server may run at a time.
import path from "path";
import { InvalidRequestError, makeOrchestratorRunId, planRun, runOrchestrator } from "../../agents/orchestrator/orchestratorAgent";
import {
    EvaluationError, EvaluationRequestSchema, type EvaluationProgress, type EvaluationRecord, type EvaluationRequest,
    type EvaluationStore, type EvaluationView, type UploadRecord,
} from "../../types/evaluations";
import type { OrchestratorRequest, OrchestratorResult, Plan, ProgressEvent } from "../../types/orchestrator";
import type { AgentStorage } from "../persistence/mongoAgentStorage";
import type { OrchestratorRunStore } from "../persistence/orchestratorRunStore";
import type { DeckFacts } from "../../types/deckFacts";
import { readDeckFacts } from "./deckFacts";
import type { UploadStore } from "./uploadStore";

const MAX_WAITING = 5;
const SAVE_ATTEMPTS = 4;
const SAVE_RETRY_MS = 2_000;

export interface EvaluationServiceDeps {
    store: EvaluationStore & OrchestratorRunStore;
    uploads: UploadStore;
    /** Where the agents of a run save their own data. */
    storage?: (runId: string) => AgentStorage;
    run?: typeof runOrchestrator;
    plan?: typeof planRun;
    readFacts?: (filePath: string) => Promise<DeckFacts>;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

interface Job {
    runId: string;
    request: OrchestratorRequest;
    uploadIds: string[];
    /** How to name each upload in the report, where the caller would otherwise see our file names. */
    labels: Map<string, string>;
    progress: EvaluationProgress;
}

const RESTARTED = "The server stopped before this evaluation finished. Start a new one.";
const BROKE = "The evaluation stopped because of an internal problem. Start a new one.";

const logError = (what: string, err: unknown): void => console.error(`[Evaluations] ${what}: ${err instanceof Error ? err.message : String(err)}`);

export class EvaluationService {
    private readonly waiting: Job[] = [];
    private current: Job | null = null;
    /** Requests still being checked; they hold a place so that a burst cannot overfill the queue. */
    private starting = 0;
    /** Uploads of evaluations that are being saved, so that a run ending at that moment does not release them. */
    private readonly entering = new Set<Job>();
    private draining: Promise<void> | null = null;
    private readonly run: typeof runOrchestrator;
    private readonly planRun: typeof planRun;
    private readonly now: () => number;
    private readonly sleep: (ms: number) => Promise<void>;

    constructor(private readonly deps: EvaluationServiceDeps) {
        this.run = deps.run ?? runOrchestrator;
        this.planRun = deps.plan ?? planRun;
        this.now = deps.now ?? Date.now;
        this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    }

    /** Call once at start-up. Runs left over from the last process are not restarted: that would spend the allowance twice. */
    async recover(): Promise<void> {
        for (const record of await this.deps.store.unfinished()) {
            await this.deps.store.update(record.run_id, { state: "interrupted", reason: RESTARTED, ended_at: this.timestamp() });
            await this.deps.uploads.release(record.upload_ids);
        }
        await this.deps.uploads.deleteExpired();
    }

    upload(content: Buffer): Promise<UploadRecord> {
        return this.deps.uploads.save(content);
    }

    /** What the deck says about the company, for the founder to check before starting. */
    async deckFacts(uploadId: string): Promise<DeckFacts> {
        await this.deps.uploads.assertExist([uploadId]);
        return (this.deps.readFacts ?? readDeckFacts)(this.deps.uploads.pathOf(uploadId));
    }

    async plan(body: unknown): Promise<Plan> {
        return presentable(await this.check(parse(body)), new Map());
    }

    async start(body: unknown): Promise<EvaluationView> {
        const input = parse(body);
        if (this.waiting.length + this.starting >= MAX_WAITING) {
            throw new EvaluationError("too_busy", `${MAX_WAITING} evaluations are already waiting. Try again later.`);
        }
        this.starting += 1;
        try {
            const plan = await this.check(input);
            if (plan.stages.length === 0) {
                throw new EvaluationError("invalid_input", "No agent can run with these facts.", plan.skipped.map((s) => `${s.agent}: ${s.reason}`));
            }
            const { ids, labels } = uploadsOf(input);
            const record: EvaluationRecord = {
                run_id: makeOrchestratorRunId(new Date(this.now())), state: "queued", startup_name: input.profile.startup_name,
                created_at: this.timestamp(), started_at: null, ended_at: null, upload_ids: ids,
                progress: { finished: 0, total: plan.stages.flatMap((s) => s.agents).length, running: [] }, reason: null, report: null,
            };
            const job: Job = { runId: record.run_id, request: this.toOrchestratorRequest(input), uploadIds: ids, labels, progress: record.progress };
            this.entering.add(job);
            try {
                await this.deps.uploads.claim(ids);
                await this.deps.store.create(record);
            } catch (err) {
                this.entering.delete(job);
                await this.release(ids);
                throw err;
            }
            this.waiting.push(job);
            this.entering.delete(job);
            this.drain();
            return view(record);
        } finally {
            this.starting -= 1;
        }
    }

    async read(runId: string): Promise<EvaluationView> {
        // Looked up before the record is read: a run leaves this list only after its final state is saved.
        const job = this.active(runId);
        const record = await this.deps.store.read(runId);
        if (!record) throw notFound(runId);
        if (job) return view({ ...record, progress: isOver(record) ? record.progress : job.progress });
        // Its last save failed, for example because the database went away.
        if (!isOver(record)) return view({ ...record, state: "interrupted", reason: BROKE });
        return view(record);
    }

    async remove(runId: string): Promise<void> {
        if (this.active(runId)) throw new EvaluationError("conflict", "This evaluation has not finished yet.");
        const record = await this.deps.store.read(runId);
        if (!record) throw notFound(runId);
        await this.deps.uploads.remove(record.upload_ids.filter((id) => !this.inUse(id)));
        await this.deps.store.remove(runId);
    }

    deleteExpiredUploads(): Promise<void> {
        return this.deps.uploads.deleteExpired();
    }

    /** Resolves when nothing is running or waiting. */
    async idle(): Promise<void> {
        while (this.draining) await this.draining;
    }

    // ==================== Queue ====================

    private drain(): void {
        this.draining ??= (async () => {
            for (let job = this.waiting.shift(); job; job = this.waiting.shift()) {
                this.current = job;
                await this.runJob(job);
                this.current = null;
                await this.release(job.uploadIds);
            }
            this.draining = null;
        })();
    }

    /** Never throws, so one broken run cannot stop the queue. */
    private async runJob(job: Job): Promise<void> {
        let outcome: Partial<EvaluationRecord>;
        try {
            await this.deps.store.update(job.runId, { state: "running", started_at: this.timestamp() });
            const storage = this.deps.storage?.(job.runId);
            const report = await this.run(job.request, {
                runId: job.runId, store: this.deps.store, onProgress: (event) => track(job.progress, event), ...(storage ? { storage } : {}),
            });
            outcome = { state: "finished", report: presentable<OrchestratorResult>(report, job.labels) };
        } catch (err) {
            logError(`${job.runId} broke`, err);
            outcome = { state: "interrupted", reason: BROKE };
        }
        const changes = { ...outcome, ended_at: this.timestamp(), progress: { ...job.progress, running: [] } };
        for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt++) {
            try {
                await this.deps.store.update(job.runId, changes);
                return;
            } catch (err) {
                logError(`${job.runId} could not be saved (attempt ${attempt})`, err);
                if (attempt < SAVE_ATTEMPTS) await this.sleep(SAVE_RETRY_MS * attempt);
            }
        }
    }

    private active(runId: string): Job | undefined {
        return this.current?.runId === runId ? this.current : this.waiting.find((j) => j.runId === runId);
    }

    private inUse(uploadId: string): boolean {
        return [...(this.current ? [this.current] : []), ...this.waiting, ...this.entering].some((j) => j.uploadIds.includes(uploadId));
    }

    private async release(uploadIds: readonly string[]): Promise<void> {
        try {
            await this.deps.uploads.release(uploadIds.filter((id) => !this.inUse(id)));
        } catch (err) {
            logError("uploads could not be released", err);
        }
    }

    // ==================== Requests ====================

    /** Everything that can be wrong with a request is found here, before a run is saved. */
    private async check(input: EvaluationRequest): Promise<Plan> {
        await this.deps.uploads.assertExist(uploadsOf(input).ids);
        try {
            return await this.planRun(this.toOrchestratorRequest(input));
        } catch (err) {
            if (!(err instanceof InvalidRequestError)) throw err;
            // Its message can name a path on this server.
            logError("request refused", err);
            throw new EvaluationError("invalid_input", "The request or one of its files could not be used.");
        }
    }

    private toOrchestratorRequest({ deck_upload_id, financial_upload_ids, ...request }: EvaluationRequest): OrchestratorRequest {
        const { uploads } = this.deps;
        return {
            ...request,
            profile: {
                ...request.profile,
                ...(deck_upload_id ? { deck_path: uploads.pathOf(deck_upload_id) } : {}),
                ...(financial_upload_ids ? { financial_files: financial_upload_ids.map((id) => uploads.pathOf(id)) } : {}),
            },
        } as OrchestratorRequest;
    }

    private timestamp(): string {
        return new Date(this.now()).toISOString();
    }
}

const isOver = (record: EvaluationRecord): boolean => record.state === "finished" || record.state === "interrupted";
const notFound = (runId: string): EvaluationError => new EvaluationError("not_found", `No evaluation ${runId}.`);
const view = ({ upload_ids: _uploads, ...rest }: EvaluationRecord): EvaluationView => rest;

function parse(body: unknown): EvaluationRequest {
    const parsed = EvaluationRequestSchema.safeParse(body ?? {});
    if (parsed.success) return parsed.data;
    throw new EvaluationError("invalid_input", "Invalid evaluation request.", parsed.error.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`));
}

function uploadsOf(input: EvaluationRequest): { ids: string[]; labels: Map<string, string> } {
    const labels = new Map<string, string>();
    if (input.deck_upload_id) labels.set(input.deck_upload_id, "pitch deck");
    for (const [i, id] of (input.financial_upload_ids ?? []).entries()) if (!labels.has(id)) labels.set(id, `financial file ${i + 1}`);
    return { ids: [...labels.keys()], labels };
}

function track(progress: EvaluationProgress, event: ProgressEvent): void {
    if (event.type === "agent_started") progress.running = [...progress.running, event.agent];
    if (event.type === "agent_finished") {
        progress.running = progress.running.filter((agent) => agent !== event.agent);
        progress.finished += 1;
    }
}

/** Replaces our file names with readable ones and drops this server's folder names from any text. */
function presentable<T>(value: T, labels: ReadonlyMap<string, string>): T {
    // Paths are compared in their JSON form, where a Windows path has doubled backslashes.
    const root = JSON.stringify(process.cwd() + path.sep).slice(1, -1);
    let text = JSON.stringify(value).split(root).join("");
    for (const [id, label] of labels) text = text.split(`.uploads/${id}.pdf`).join(label).split(`${id}.pdf`).join(label);
    return JSON.parse(text) as T;
}
