// src\server.ts
import express from "express";
import dotenv from "dotenv";
import { createInterviewRouter, readHotSeatOptions } from "./agents/hot-seat/routes";
import { connectDB } from "./config/dbConn";
import { createMainRouter } from "./routes/mainRoutes";
import { readApiKey } from "./routes/requireApiKey";
import { EvaluationError } from "./types/evaluations";
import { EvaluationService } from "./services/evaluations/evaluationService";
import { UploadStore } from "./services/evaluations/uploadStore";
import { createMongoAgentStorage, ensureAgentStorageIndexes } from "./services/persistence/mongoAgentStorage";
import { MongoInterviewStore } from "./services/persistence/mongoInterviewStore";
import { MongoRunStore, MongoUploadRecordStore } from "./services/persistence/mongoRunStore";

dotenv.config();

const PORT = process.env.PORT || 5050;
const UPLOAD_CLEANUP_MS = 10 * 60_000;

const startServer = async () => {
    const apiKey = readApiKey();
    const db = await connectDB();

    const store = new MongoRunStore(db);
    const uploadRecords = new MongoUploadRecordStore(db);
    const interviewStore = new MongoInterviewStore(db);
    await Promise.all([store.ensureIndexes(), interviewStore.ensureIndexes(), uploadRecords.ensureIndexes(), ensureAgentStorageIndexes(db)]);

    const evaluations = new EvaluationService({ store, uploads: new UploadStore(uploadRecords), storage: (runId) => createMongoAgentStorage(db, runId) });
    await evaluations.recover();
    setInterval(() => {
        evaluations.deleteExpiredUploads().catch((err: unknown) => console.error("[API] Upload clean-up failed:", err instanceof Error ? err.message : err));
    }, UPLOAD_CLEANUP_MS).unref();

    /** Dot asks about a saved evaluation; an unknown ID may still be the bundled sample. */
    const loadEvaluation = async (runId: string): Promise<unknown> => {
        try {
            return await evaluations.read(runId);
        } catch (err) {
            if (err instanceof EvaluationError && err.code === "not_found") return null;
            throw err;
        }
    };

    const app = express();
    app.use("/api", createMainRouter({ apiKey, evaluations, interviews: createInterviewRouter(readHotSeatOptions(), interviewStore, loadEvaluation) }));
    app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
};

startServer().catch((err: unknown) => {
    console.error("Server could not start:", err instanceof Error ? err.message : err);
    process.exit(1);
});
