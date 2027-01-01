// Uploaded PDFs: the files on disk, and a record of each that says when it may be deleted.
import { randomBytes } from "crypto";
import fs from "fs/promises";
import path from "path";
import { EvaluationError, type UploadRecord, type UploadRecordStore } from "../../types/evaluations";

const MINUTE = 60_000;
/** An agent that timed out may still be reading its file after the run has ended. */
const KEEP_AFTER_RUN_MS = 30 * MINUTE;
const KEEP_UNUSED_MS = 24 * 60 * MINUTE;

/** Larger PDFs no longer fit in one Gemini request once encoded, so the agents would miss their charts and images. */
export const MAX_UPLOAD_BYTES = 14 * 1024 * 1024;

export class UploadStore {
    constructor(
        private readonly records: UploadRecordStore,
        private readonly dir: string = path.join(process.cwd(), ".uploads"),
        private readonly now: () => number = Date.now,
    ) {}

    /** The name is always one we made, so a caller has no influence on where a file goes. */
    pathOf(uploadId: string): string {
        if (!/^upl_[0-9a-f]{32}$/.test(uploadId)) throw new Error("Invalid upload id");
        return path.join(this.dir, `${uploadId}.pdf`);
    }

    async save(content: Buffer): Promise<UploadRecord> {
        if (content.subarray(0, 5).toString("latin1") !== "%PDF-") throw new EvaluationError("invalid_input", "The file is not a PDF.");
        const now = this.now();
        const record: UploadRecord = {
            upload_id: `upl_${randomBytes(16).toString("hex")}`, size_bytes: content.length,
            created_at: new Date(now).toISOString(), delete_after: new Date(now + KEEP_UNUSED_MS).toISOString(),
        };
        // The record comes first: a record without a file is cleaned up later, a file without a record never would be.
        await this.records.add(record);
        await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
        await fs.writeFile(this.pathOf(record.upload_id), content, { mode: 0o600 });
        return record;
    }

    async assertExist(uploadIds: readonly string[]): Promise<void> {
        const missing: string[] = [];
        for (const id of uploadIds) if (!(await this.records.has(id))) missing.push(id);
        if (missing.length > 0) throw unknownUploads(missing);
    }

    /** Keeps the files until they are released. */
    async claim(uploadIds: readonly string[]): Promise<void> {
        for (const [i, id] of uploadIds.entries()) {
            if (await this.records.setDeleteAfter(id, null)) continue;
            await this.release(uploadIds.slice(0, i));
            throw unknownUploads([id]);
        }
    }

    async release(uploadIds: readonly string[]): Promise<void> {
        const deleteAfter = new Date(this.now() + KEEP_AFTER_RUN_MS).toISOString();
        for (const id of uploadIds) await this.records.setDeleteAfter(id, deleteAfter);
    }

    async remove(uploadIds: readonly string[]): Promise<void> {
        for (const id of uploadIds) {
            await fs.rm(this.pathOf(id), { force: true });
            await this.records.remove(id);
        }
    }

    async deleteExpired(): Promise<void> {
        const now = new Date(this.now()).toISOString();
        for (let record = await this.records.takeExpired(now); record; record = await this.records.takeExpired(now)) {
            await fs.rm(this.pathOf(record.upload_id), { force: true });
        }
    }
}

const unknownUploads = (ids: string[]): EvaluationError =>
    new EvaluationError("invalid_input", "Some uploads do not exist or have expired. Upload the files again.", ids);
