import express, { type Express } from "express";
import { join } from "node:path";
import { requireApiKey } from "../../routes/requireApiKey";
import { createInterviewRouter, handleBodyErrors, type HotSeatOptions } from "./routes";
import { loadDryRun } from "./runLoader";

export interface HotSeatAppOptions extends Partial<HotSeatOptions> {
  apiKey: string;
}

/** The interview API, every route behind the secret key, plus a test page that holds no data or key of its own. */
export function createHotSeatApp({ apiKey, ...options }: HotSeatAppOptions): Express {
  const app = express();
  app.get("/", (_req, res) => res.sendFile(join(__dirname, "test-page.html")));

  // The key is checked before any body is read.
  app.use("/api", requireApiKey(apiKey), express.json({ limit: "2mb" }));
  app.get("/api/sample-run", (_req, res) => {
    res.json(loadDryRun());
  });
  app.use("/api/interviews", createInterviewRouter({ useLlm: true, useTts: true, liveCheck: true, ...options }));
  app.use(handleBodyErrors);
  return app;
}
