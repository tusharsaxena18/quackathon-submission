import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RunSchema, type Run } from "./types";

const DRY_RUN_PATH = join(__dirname, "dry-run.json");

export function loadDryRun(): Run {
  const raw = JSON.parse(readFileSync(DRY_RUN_PATH, "utf8"));
  return RunSchema.parse(raw);
}

/** Loads the rehearsal run by ID. Real runs are sent as JSON in the start request: see runInput.ts. */
export async function runLoader(runId: string): Promise<Run> {
  const run = loadDryRun();
  if (run.run_id !== runId) {
    throw new Error(`Unknown run id: ${runId}`);
  }
  return run;
}
