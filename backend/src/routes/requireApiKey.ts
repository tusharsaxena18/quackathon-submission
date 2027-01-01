// One shared secret key for the whole API. Only our own server holds it; it must never reach a browser.
import { createHash, timingSafeEqual } from "crypto";
import type { RequestHandler } from "express";

const MIN_KEY_LENGTH = 32;

/** Throws when no usable key is set, so the server cannot start unprotected by accident. */
export function readApiKey(env: NodeJS.ProcessEnv = process.env): string {
    const key = env.API_SECRET_KEY?.trim() ?? "";
    if (key.length < MIN_KEY_LENGTH) {
        throw new Error(`API_SECRET_KEY must be set to a secret of at least ${MIN_KEY_LENGTH} characters. Create one with: openssl rand -hex 32`);
    }
    return key;
}

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

export function requireApiKey(key: string): RequestHandler {
    const expected = digest(key);
    return (req, res, next) => {
        const given = /^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "";
        // Hashes have equal length, so the comparison takes the same time however close the guess is.
        if (timingSafeEqual(digest(given), expected)) return next();
        res.status(401).json({ error: { code: "unauthorized", message: "Missing or wrong API key." } });
    };
}
