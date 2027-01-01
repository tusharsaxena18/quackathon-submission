import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { InterviewSessionSchema, type InterviewSession } from "./types";

// Sessions hold founders' answers and run data, so they live in the Git-ignored cache folder, not in the source tree.
const SESSION_DIR = join(process.cwd(), ".cache", "hot-seat");

/** IDs arrive from the URL; anything but a UUID could point outside the session folder. */
export const isSessionId = (id: string): boolean => z.uuid().safeParse(id).success;

function ensureDir() {
  if (!existsSync(SESSION_DIR)) mkdirSync(SESSION_DIR, { recursive: true });
}

function pathFor(id: string) {
  if (!isSessionId(id)) throw new Error("Invalid session id");
  return join(SESSION_DIR, `${id}.json`);
}

export function saveSession(session: InterviewSession): void {
  ensureDir();
  writeFileSync(pathFor(session.id), JSON.stringify(session, null, 2), "utf8");
}

export function loadSession(id: string): InterviewSession | null {
  if (!isSessionId(id)) return null;
  const p = pathFor(id);
  if (!existsSync(p)) return null;
  const raw = JSON.parse(readFileSync(p, "utf8"));
  const parsed = InterviewSessionSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Where interviews are kept between answers. */
export interface InterviewStore {
  save(session: InterviewSession): Promise<void>;
  load(id: string): Promise<InterviewSession | null>;
}

/** Files on this computer, for local testing. The hosted API keeps interviews in MongoDB: see mongoInterviewStore.ts. */
export const fileInterviewStore: InterviewStore = {
  save: async (session) => saveSession(session),
  load: async (id) => loadSession(id),
};
