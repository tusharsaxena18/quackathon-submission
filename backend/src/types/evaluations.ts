// The HTTP side of the orchestrator (docs/api.md): what a caller may send, what is stored, and what is returned.
import { z } from "zod";
import { CompanyProfileSchema, OrchestratorRequestSchema, type AgentName, type OrchestratorResult, type RunDetail } from "./orchestrator";

const uploadId = z.string().regex(/^upl_[0-9a-f]{32}$/, "must be an upload_id returned by POST /uploads");

/** The orchestrator's request without its file paths: a caller names uploads and can never name a file on the server. */
export const EvaluationRequestSchema = OrchestratorRequestSchema.extend({
    profile: CompanyProfileSchema.omit({ deck_path: true, financial_files: true }),
    deck_upload_id: uploadId.optional(),
    financial_upload_ids: z.array(uploadId).min(1).max(10).optional(),
}).strict();
export type EvaluationRequest = z.output<typeof EvaluationRequestSchema>;

export type EvaluationState = "queued" | "running" | "finished" | "interrupted";

export interface EvaluationProgress {
    finished: number;
    total: number;
    running: AgentName[];
}

export interface EvaluationRecord {
    run_id: string;
    state: EvaluationState;
    startup_name: string;
    created_at: string;
    started_at: string | null;
    ended_at: string | null;
    upload_ids: string[];
    progress: EvaluationProgress;
    /** Why the run was interrupted, in words safe to show a caller. */
    reason: string | null;
    report: OrchestratorResult | null;
}

export type EvaluationView = Omit<EvaluationRecord, "upload_ids">;

/** Where evaluations live. The saved plan, agent results and timings come in through the orchestrator's own run store. */
export interface EvaluationStore {
    create(record: EvaluationRecord): Promise<void>;
    read(runId: string): Promise<EvaluationRecord | null>;
    update(runId: string, changes: Partial<Omit<EvaluationRecord, "run_id">>): Promise<void>;
    /** Queued and running evaluations. */
    unfinished(): Promise<EvaluationRecord[]>;
    /** Also deletes everything its agents saved. */
    remove(runId: string): Promise<void>;
    get(runId: string): Promise<RunDetail | null>;
}

export interface UploadRecord {
    upload_id: string;
    size_bytes: number;
    created_at: string;
    /** When the file may be deleted; null while an evaluation needs it. */
    delete_after: string | null;
}

export interface UploadRecordStore {
    add(record: UploadRecord): Promise<void>;
    /** False when there is no such upload. */
    setDeleteAfter(uploadId: string, deleteAfter: string | null): Promise<boolean>;
    has(uploadId: string): Promise<boolean>;
    remove(uploadId: string): Promise<void>;
    /** Removes and returns one record whose time has come, or null when there is none. */
    takeExpired(now: string): Promise<UploadRecord | null>;
}

export type EvaluationErrorCode = "invalid_input" | "unauthorized" | "not_found" | "conflict" | "too_large" | "too_busy";

/** An error the caller should see. Anything else is logged and answered with a plain 500. */
export class EvaluationError extends Error {
    constructor(readonly code: EvaluationErrorCode, message: string, readonly issues: string[] = []) {
        super(message);
    }
}
