// HTTP interface of the orchestrator (docs/api.md). Thin: the service does the work and its errors become status codes.
import express, { Router, type NextFunction, type Request, type Response } from "express";
import type { EvaluationService } from "../services/evaluations/evaluationService";
import { MAX_UPLOAD_BYTES } from "../services/evaluations/uploadStore";
import { EvaluationError } from "../types/evaluations";

type Handler = (service: EvaluationService, req: Request, res: Response) => Promise<void>;

export function createEvaluationRouter(service: EvaluationService): Router {
    const router = Router();
    const route = (handler: Handler) => (req: Request, res: Response, next: NextFunction): void => {
        handler(service, req, res).catch(next);
    };
    const runId = (req: Request): string => String(req.params.runId ?? "");

    router.post("/uploads", express.raw({ type: "application/pdf", limit: MAX_UPLOAD_BYTES }), route(async (evaluations, req, res) => {
        // Without a matching content type Express leaves the body unread.
        if (!Buffer.isBuffer(req.body)) throw new EvaluationError("invalid_input", "Send the PDF as the request body, with Content-Type: application/pdf.");
        const { upload_id, size_bytes, delete_after } = await evaluations.upload(req.body);
        res.status(201).json({ upload_id, size_bytes, expires_at: delete_after });
    }));

    router.post("/uploads/:uploadId/facts", route(async (evaluations, req, res) => {
        res.json(await evaluations.deckFacts(String(req.params.uploadId ?? "")));
    }));

    router.post("/evaluations/plan", route(async (evaluations, req, res) => {
        res.json(await evaluations.plan(req.body));
    }));

    router.post("/evaluations", route(async (evaluations, req, res) => {
        res.status(202).json(await evaluations.start(req.body));
    }));

    router.get("/evaluations/:runId", route(async (evaluations, req, res) => {
        res.json(await evaluations.read(runId(req)));
    }));

    router.delete("/evaluations/:runId", route(async (evaluations, req, res) => {
        await evaluations.remove(runId(req));
        res.status(204).end();
    }));

    return router;
}
