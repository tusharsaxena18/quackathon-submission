import express, { Router } from "express";
import type { EvaluationService } from "../services/evaluations/evaluationService";
import { createAiVisibilityRouter } from "./aiVisibilityRoutes";
import { handleErrors, handleUnknownPath } from "./errors";
import { createEvaluationRouter } from "./evaluationRoutes";
import { requireApiKey } from "./requireApiKey";

export interface MainRouterOptions {
    apiKey: string;
    evaluations: EvaluationService;
    aiVisibility?: Router;
    /** Hot Seat practice interviews. */
    interviews?: Router;
}

export function createMainRouter({ apiKey, evaluations, aiVisibility = createAiVisibilityRouter(), interviews }: MainRouterOptions): Router {
    const router = Router();

    // First, so that every route needs the key, /health and unknown paths included, and no body is read without it.
    router.use(requireApiKey(apiKey));

    router.get("/health", (_req, res) => {
        res.json({ message: "API is running" });
    });

    // The limit leaves room for deck text.
    router.use(express.json({ limit: "1mb" }));
    router.use(createEvaluationRouter(evaluations));
    router.use("/ai-visibility", aiVisibility);
    if (interviews) router.use("/interviews", interviews);

    router.use(handleUnknownPath);
    router.use(handleErrors);
    return router;
}
