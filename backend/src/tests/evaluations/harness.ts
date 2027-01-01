// In-memory stores and a real HTTP server around fake runs.
import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import express, { Router } from "express";
import { createMainRouter } from "../../routes/mainRoutes";
import { EvaluationService, type EvaluationServiceDeps } from "../../services/evaluations/evaluationService";
import { UploadStore } from "../../services/evaluations/uploadStore";
import type { EvaluationRecord, EvaluationStore, UploadRecord, UploadRecordStore } from "../../types/evaluations";
import type { OrchestratorResult, Plan } from "../../types/orchestrator";
import type { OrchestratorRunStore } from "../../services/persistence/orchestratorRunStore";

/** The parts of any answer the tests look at. */
export interface Reply {
    run_id: string;
    state: string;
    upload_id: string;
    message: string;
    reason: string | null;
    progress: EvaluationRecord["progress"];
    report: OrchestratorResult | null;
    stages: Plan["stages"];
    error: { code: string; message: string; issues?: string[] };
}

export const API_KEY = "test-key-".padEnd(40, "x");
export const PDF = Buffer.from("%PDF-1.4 a deck");
export const REQUEST = { profile: { startup_name: "Acme", default_source: "founder input", stage: "seed" } };

export const PLAN: Plan = { stages: [{ stage: 1, mode: "parallel", agents: ["traction", "founder_dna"] }], skipped: [], added: [], warnings: [] };

export const reportFor = (runId: string, extra: Partial<OrchestratorResult> = {}): OrchestratorResult => ({
    run_id: runId, status: "success", startup_name: "Acme", outcome: "Fine.", outcome_written_by: "template", merged_results: [], conflicts: [],
    status_table: [], failures: { failed: [], skipped: [], not_verified: [] }, decisions: { needed: [], next_step: "Review." }, ...extra,
});

export class MemoryStore implements EvaluationStore, OrchestratorRunStore {
    readonly records = new Map<string, EvaluationRecord>();
    /** Set to make every write fail, as when the database is down. */
    down = false;
    private check(): void {
        if (this.down) throw new Error("connect ECONNREFUSED mongodb://admin:hunter2@db");
    }
    async create(record: EvaluationRecord) { this.check(); this.records.set(record.run_id, structuredClone(record)); }
    async read(runId: string) { return structuredClone(this.records.get(runId) ?? null); }
    async update(runId: string, changes: Partial<EvaluationRecord>) { this.check(); Object.assign(this.records.get(runId)!, structuredClone(changes)); }
    async unfinished() { return [...this.records.values()].filter((r) => r.state === "queued" || r.state === "running"); }
    async remove(runId: string) { this.records.delete(runId); }
    async get() { return null; }
    async start() {}
    async saveAgent() {}
    async finish() {}
}

export class MemoryUploads implements UploadRecordStore {
    readonly records = new Map<string, UploadRecord>();
    async add(record: UploadRecord) { this.records.set(record.upload_id, { ...record }); }
    async has(id: string) { return this.records.has(id); }
    async remove(id: string) { this.records.delete(id); }
    async setDeleteAfter(id: string, at: string | null) {
        const record = this.records.get(id);
        if (record) record.delete_after = at;
        return record !== undefined;
    }
    async takeExpired(now: string) {
        const found = [...this.records.values()].find((r) => r.delete_after !== null && r.delete_after <= now) ?? null;
        if (found) this.records.delete(found.upload_id);
        return found;
    }
}

/** A run that waits until the test lets it finish. */
export function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => { open = resolve; });
    return { open, opened };
}

export async function setup(deps: Partial<EvaluationServiceDeps> = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "api-uploads-"));
    const clock = { now: Date.parse("2027-01-04T10:00:00Z") };
    const store = new MemoryStore();
    const uploadRecords = new MemoryUploads();
    const uploads = new UploadStore(uploadRecords, dir, () => clock.now);
    const service = new EvaluationService({
        store, uploads, now: () => clock.now, sleep: async () => {}, plan: async () => PLAN, run: async (_request, options) => reportFor(options!.runId!), ...deps,
    });

    const app = express();
    app.use("/api", createMainRouter({ apiKey: API_KEY, evaluations: service, aiVisibility: Router().get("/ping", (_req, res) => { res.json({}); }) }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

    const send = async (method: string, url: string, init: { body?: unknown; type?: string; key?: string | null } = {}) => {
        const { body, type = "application/json", key = API_KEY } = init;
        const response = await fetch(base + url, {
            method,
            headers: { ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...(body === undefined ? {} : { "content-type": type }) },
            ...(body === undefined ? {} : { body: Buffer.isBuffer(body) ? new Uint8Array(body) : typeof body === "string" ? body : JSON.stringify(body) }),
        });
        const text = await response.text();
        return { status: response.status, json: (text ? JSON.parse(text) : {}) as Reply, text };
    };
    const upload = async (): Promise<string> => (await send("POST", "/uploads", { body: PDF, type: "application/pdf" })).json.upload_id;
    const close = async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await fs.rm(dir, { recursive: true, force: true });
    };
    return { service, store, uploads, uploadRecords, dir, clock, send, upload, close };
}
