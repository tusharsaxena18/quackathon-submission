// Turns the JSON of a finished Underlay run into the Run an interview is built from.
import { z } from "zod";
import { RunSchema, type Run } from "./types";

/** The parts of the orchestrator's report (OrchestratorResult in src/types/orchestrator.ts) an interview uses. */
const OrchestratorReportSchema = z.object({
  run_id: z.string().min(1),
  startup_name: z.string().min(1),
  status: z.string(),
  merged_results: z.array(
    z.object({ severity: z.string(), text: z.string(), sources: z.array(z.string()), agents: z.array(z.string()).min(1) })
  ),
  conflicts: z.array(
    z.object({
      field: z.string(),
      status: z.string(),
      values: z.array(z.object({ agent: z.string(), value: z.string(), source: z.string() })),
      resolution: z.string(),
    })
  ),
  failures: z.object({ not_verified: z.array(z.string()) }),
});
type OrchestratorReport = z.infer<typeof OrchestratorReportSchema>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Signs that a note is about our own tools and settings, not something a founder can answer. */
const SETUP_SIGNS = [
  /(?:^|\s)(?:\/|[A-Za-z]:\\)\S+/, // a file on our server
  /\bdata\/\S+\.json\b/,
  /\b[A-Z]+_(?:[A-Z]+_)*(?:KEY|TOKEN|URL)\b|\bnot configured\b/,
  /\bError\]|\bError fetching\b|\bfailed for some calls\b/,
  /^Web search was mostly blocked/,
  /\bground_truth\.|\bplay_package\b|\bModels not queried\b|\bNo previous run is stored\b|\bnot (?:be )?evalua(?:ble|ted) for this run\b/,
];
const isSetupNote = (note: string): boolean => SETUP_SIGNS.some((sign) => sign.test(note));

function fromReport(report: OrchestratorReport): Run {
  const cards = new Map<string, Run["cards"][number]>();
  const cardOf = (agent: string): Run["cards"][number] => {
    const existing = cards.get(agent);
    if (existing) return existing;
    const card = { agent, run_status: "success", evidence: [], not_checked: [], hotseat_questions: [], is_private: false };
    cards.set(agent, card);
    return card;
  };

  for (const { agents, severity, text, sources } of report.merged_results) {
    if (!isSetupNote(text)) cardOf(agents[0]!).evidence.push({ severity, text, sources });
  }
  for (const entry of report.failures.not_verified) {
    // The orchestrator writes these as "agent_name: note".
    const [, agent, note] = /^([a-z_]+): (.+)$/s.exec(entry) ?? [];
    if (agent && note && !isSetupNote(note)) cardOf(agent).not_checked.push(note);
  }

  return RunSchema.parse({
    run_id: report.run_id,
    startup_name: report.startup_name,
    status: report.status,
    disagreements: report.conflicts
      .filter((c) => c.status !== "not_comparable")
      .map((c) => ({ topic: c.field, status: c.status, sides: c.values, resolution: c.resolution })),
    cards: [...cards.values()],
  });
}

/**
 * Accepts the orchestrator's report.json, the API's GET /evaluations/:run_id response that wraps it, or the card layout of
 * dry-run.json. Throws with a readable reason for anything else.
 */
export function parseRunPayload(input: unknown): Run {
  if (!isRecord(input)) throw new Error("Invalid Underlay run JSON: expected an object.");
  if ("report" in input) {
    if (!isRecord(input.report)) throw new Error("Invalid Underlay run JSON: this evaluation has no report yet.");
    return parseRunPayload(input.report);
  }

  const isReport = "merged_results" in input;
  if (!isReport && !("cards" in input) && !("disagreements" in input)) {
    throw new Error("Invalid Underlay run JSON: this is not a finished Underlay report.");
  }
  const parsed = isReport
    ? OrchestratorReportSchema.transform(fromReport).safeParse(input)
    : RunSchema.safeParse(input);
  if (!parsed.success) throw new Error(`Invalid Underlay run JSON: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
