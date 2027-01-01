// src\types\orchestrator.ts
// Contracts of the orchestrator: the company profile every agent is fed from, the common agent result, and the report.
import { z } from "zod";
import { AUDIT_MODES } from "./aiVisibility";
import { FF_CATEGORIES } from "./financialForensics";
import { MarketIntelInputSchema, STAGES } from "./marketIntelligence";
import { FounderDnaInputSchema } from "./founderDna";
import { TractionInputSchema } from "./traction";
import { AIVisibilityInputSchema } from "./schema";

export const AGENT_NAMES = [
    "business_model",
    "traction",
    "market_intelligence",
    "founder_dna",
    "financial_forensics",
    "ai_visibility",
    "ai_visibility_advisor",
] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

// ==================== Request ====================

const text = z.string().trim().min(1);

/**
 * One set of company facts, mapped by the adapters to each agent's own input. Facts are optional: a missing one means the
 * agents that need it are skipped and the report says so. Agents' own schemas are reused where a fact has the same shape.
 */
export const CompanyProfileSchema = z.object({
    startup_name: text,
    /** Where the facts come from unless `sources` names something more specific, e.g. "founder input form". */
    default_source: text,
    /** Source per field, e.g. { "founding_year": "https://example.com/about" }. */
    sources: z.record(z.string(), text).default({}),
    /** An identifier, not a fact; derived from the name when absent. */
    company_id: text.optional(),
    website_url: z.url().optional(),
    description: text.optional(),
    stage: z.enum(STAGES).optional(),
    category: text.optional(),
    /** Financial Forensics only accepts these; it is asked for rather than guessed from `category`. */
    financial_category: z.enum(FF_CATEGORIES).optional(),
    /** Benchmark lookup key for Business Model, e.g. "saas". */
    sector: text.optional(),
    icp: text.optional(),
    problem_statement: text.optional(),
    geography: text.optional(),
    /** Country code for app-store lookups, e.g. "in". */
    country: text.optional(),
    /** What a customer would search for to find this product. */
    search_keyword: text.optional(),
    /** Google Play app ID of the startup's own app, e.g. "com.acme.app". */
    play_package: TractionInputSchema.shape.playPackage,
    /** An empty list means "none known", which is different from leaving it out. */
    competitors: z.array(text).optional(),
    unit_economics: MarketIntelInputSchema.shape.unit_economics.optional(),
    sam_constraints: MarketIntelInputSchema.shape.sam_constraints.optional(),
    claimed_som: MarketIntelInputSchema.shape.claimed_som,
    founders: FounderDnaInputSchema.shape.founders.optional(),
    /** Paths to PDFs on this machine. Never fill these from an HTTP request body: see README.md. */
    deck_path: text.optional(),
    financial_files: z.array(text).min(1).optional(),
    /** Deck text, for when there is no PDF. */
    deck_text: text.optional(),
    founder_claims: z.array(text).optional(),
    claimed_traction: TractionInputSchema.shape.claimed,
    /** What is true about the product today, for checking what AI models say. */
    product_facts: AIVisibilityInputSchema.shape.ground_truth.optional(),
    public_surfaces: AIVisibilityInputSchema.shape.public_surfaces,
}).strict();
export type CompanyProfile = z.infer<typeof CompanyProfileSchema>;
export type ProfileField = Exclude<keyof CompanyProfile, "sources" | "default_source">;

export const OrchestratorRequestSchema = z.object({
    profile: CompanyProfileSchema,
    /** Agents to run. Left out: every agent whose required facts are present. */
    agents: z.array(z.enum(AGENT_NAMES)).min(1).optional(),
    /** The question the outcome should answer. */
    question: text.optional(),
    /** An earlier AI Visibility run for the advisor to use instead of a new audit. */
    audit_run_id: text.optional(),
    audit_mode: z.enum(AUDIT_MODES).default("quick"),
}).strict();
export type OrchestratorRequest = z.input<typeof OrchestratorRequestSchema>;
export type ParsedRequest = z.output<typeof OrchestratorRequestSchema>;

// ==================== Pipeline ====================

export const EXTERNAL_SERVICES = ["gemini", "searxng", "openpagerank", "apify"] as const;
export type ExternalService = (typeof EXTERNAL_SERVICES)[number];

/** A named value one agent produces and a later one needs. */
export type HandoffKey = "audit_run_id";
export type Handoff = Partial<Record<HandoffKey, string>>;

export interface PipelineEntry {
    agent: AgentName;
    stage: number;
    depends_on: readonly AgentName[];
    /** Profile facts the agent cannot run without. A nested list means any one of them is enough. */
    inputs: readonly (ProfileField | readonly ProfileField[])[];
    outputs: readonly HandoffKey[];
    /** Extra attempts after a failure. Timeouts and invalid input are never retried. */
    retries: number;
    timeout_ms: number;
    services: readonly ExternalService[];
    /** Why the agent sits in this stage. */
    reason: string;
}

// ==================== Plan ====================

export type SkipKind = "not_requested" | "missing_input" | "existing_audit" | "dependency";
export interface SkippedAgent {
    agent: AgentName;
    kind: SkipKind;
    reason: string;
    /** The facts to add, for kind "missing_input". */
    missing?: string[];
}

export interface PlanStage {
    stage: number;
    mode: "parallel" | "sequential";
    agents: AgentName[];
}

export interface ServiceWarning {
    service: ExternalService;
    agents: AgentName[];
    message: string;
}

export interface Plan {
    stages: PlanStage[];
    skipped: SkippedAgent[];
    /** Agents added because a requested one depends on them. */
    added: { agent: AgentName; reason: string }[];
    warnings: ServiceWarning[];
}

// ==================== Agent results ====================

export type FindingSeverity = "critical" | "warning" | "info";
export interface Finding {
    severity: FindingSeverity;
    text: string;
    sources: string[];
}

/** How directly a figure was obtained; only a stronger source can settle a conflict. */
export const SOURCE_STRENGTHS = ["web_estimate", "pitch_deck", "financial_document"] as const;
export type SourceStrength = (typeof SOURCE_STRENGTHS)[number];

export interface RevenueClaim {
    value: number;
    currency: string;
    period: string;
    source: string;
    strength: SourceStrength;
}

export interface AgentResult {
    agent_name: AgentName;
    status: "success" | "partial" | "failed";
    summary: string;
    findings: Finding[];
    /** null when the agent does not report one. */
    confidence: number | null;
    sources_used: string[];
    raw_trace_id: string | null;
    errors: string[];
    /** Checks that did not run or could not be confirmed. */
    not_verified: string[];
    open_questions: string[];
    /** Figures other agents may also report, used to find conflicts. */
    comparable: { revenue?: RevenueClaim[]; competitors?: string[] };
    handoff: Handoff;
    /** The agent's own suggestion for what to do next, if it makes one. */
    next_action?: string;
}

/** What happened to one planned agent. */
export interface AgentRun {
    agent: AgentName;
    stage: number;
    status: AgentResult["status"] | "skipped";
    attempts: number;
    timed_out: boolean;
    started_at: string;
    duration_ms: number;
    /** Why it failed or was skipped. */
    reason: string | null;
    result: AgentResult | null;
    input: unknown;
    /** The agent's own output, unchanged. */
    raw_output: unknown;
}

// ==================== Report ====================

export interface MergedFinding extends Finding {
    agents: AgentName[];
    /** The same fact in other agents' words. */
    also_reported_as?: { agents: AgentName[]; text: string }[];
}

export interface Conflict {
    field: "revenue" | "competitors";
    values: { agent: AgentName; value: string; source: string }[];
    status: "resolved" | "unresolved" | "not_comparable";
    resolution: string;
}

export interface StatusRow {
    agent: AgentName;
    stage: number;
    mode: PlanStage["mode"];
    status: AgentRun["status"];
    duration_ms: number;
}

export interface OrchestratorResult {
    run_id: string;
    status: "success" | "partial" | "failed";
    startup_name: string;
    outcome: string;
    outcome_written_by: "llm" | "template";
    merged_results: MergedFinding[];
    conflicts: Conflict[];
    status_table: StatusRow[];
    failures: { failed: string[]; skipped: string[]; not_verified: string[] };
    decisions: { needed: string[]; next_step: string };
}

// ==================== Progress and saved runs ====================

export type ProgressEvent =
    | { type: "planned"; run_id: string; plan: Plan }
    | { type: "stage_started"; stage: number; mode: PlanStage["mode"]; agents: AgentName[] }
    | { type: "agent_started"; stage: number; agent: AgentName }
    | { type: "agent_retrying"; stage: number; agent: AgentName; reason: string }
    | { type: "agent_finished"; stage: number; agent: AgentName; status: AgentRun["status"]; duration_ms: number; reason: string | null }
    | { type: "stage_finished"; stage: number; duration_ms: number };

export interface RunMetadata {
    run_id: string;
    started_at: string;
    ended_at: string | null;
    requested_agents: AgentName[] | null;
    startup_name: string;
    question: string | null;
}

export interface RunTimings {
    total_ms: number;
    stages: { stage: number; duration_ms: number }[];
    agents: { agent: AgentName; started_at: string; duration_ms: number; attempts: number }[];
}

export interface RunDetail {
    metadata: RunMetadata;
    plan: Plan;
    agents: AgentRun[];
    /** null while a run is unfinished, or when it stopped before the report. */
    timings: RunTimings | null;
    diagram: string | null;
    report: OrchestratorResult | null;
}
