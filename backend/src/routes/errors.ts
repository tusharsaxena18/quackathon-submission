// Turns errors into the API's one error shape. Only messages written for the caller are sent; the rest is logged.
import type { ErrorRequestHandler, RequestHandler } from "express";
import { EvaluationError, type EvaluationErrorCode } from "../types/evaluations";

const STATUS: Record<EvaluationErrorCode, number> = { invalid_input: 400, unauthorized: 401, not_found: 404, conflict: 409, too_large: 413, too_busy: 429 };

/** Express's body readers mark their errors with a type. */
function fromBodyReader(error: unknown): EvaluationError | null {
    const type = (error as { type?: unknown } | null)?.type;
    if (type === "entity.too.large") return new EvaluationError("too_large", "The file or request is too large.");
    if (type === "entity.parse.failed") return new EvaluationError("invalid_input", "The request body is not valid JSON.");
    return null;
}

export const handleErrors: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (res.headersSent) return next(error);
    const known = error instanceof EvaluationError ? error : fromBodyReader(error);
    if (known) {
        res.status(STATUS[known.code]).json({ error: { code: known.code, message: known.message, ...(known.issues.length > 0 ? { issues: known.issues } : {}) } });
        return;
    }
    console.error("[API] Request failed:", error instanceof Error ? error.message : String(error));
    res.status(500).json({ error: { code: "internal_error", message: "Something went wrong. Please try again later." } });
};

export const handleUnknownPath: RequestHandler = (_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "No such endpoint." } });
};
