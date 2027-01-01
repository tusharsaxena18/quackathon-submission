// src\agents\aiVisibility\graph\outputNodes.ts
// build_output and persist_longitudinal. Output is built first (it needs the previous run for deltas), then the finished
// run is persisted, so the next run's deltas compare against exactly what was reported.
import { SCORING_VERSION } from "../../../types/aiVisibility";
import { deriveStartupId, type StoredRun } from "../../../services/persistence/visibilityStore";
import { collectFacts } from "../tools/analysis/collectFacts";
import { buildAnalysis, type AnalysisDraft } from "../tools/analysis/writeAnalysis";
import { assembleReport } from "../tools/assembleReport";
import { computeDeltas, NO_BASELINE, type LongitudinalResult } from "../tools/compareLongitudinalRuns";
import { inputsHash } from "../tools/generateQueries";
import { errorMessage, nodeLog } from "./context";
import type { AuditDeps } from "./deps";
import type { State, Update } from "./state";

export function createOutputNodes(deps: AuditDeps) {
    const buildOutput = async (state: State): Promise<Update> => {
        const limitations: string[] = [];
        const errors: NonNullable<Update["errors"]> = [];

        // First build without deltas to know the current metrics, then compare against the previous stored run.
        const base = {
            runId: state.runId,
            runTimestamp: state.startedAt,
            startupName: state.startupName,
            fatalError: state.fatalError,
            groundTruthCompleteness: state.groundTruthCompleteness,
            groundTruth: state.groundTruth,
            queriesGenerated: state.queries.length,
            raw: state.rawResponses,
            providerStats: state.providerStats,
            parsed: state.parsed,
            accuracyEntries: state.accuracyEntries,
            cutoffFlags: state.cutoffFlags,
            sourceTrace: state.sourceTrace,
            surfaces: state.surfaces,
            consistencyIssues: state.consistencyIssues,
            score: state.scoreResult,
            competitorStats: state.competitorStats,
            recommendations: state.recommendations,
            errors: state.errors,
            limitations: state.limitations,
            budget: state.budget,
            escalations: state.escalations,
            serpUsed: state.serpUsed,
            config: deps.config,
            mode: deps.mode,
        };
        let output = assembleReport({ ...base, deltas: NO_BASELINE });

        if (output.status !== "failed" && state.input) {
            let longitudinal: LongitudinalResult = { deltas: NO_BASELINE, limitations: [] };
            try {
                const previous = await deps.store.getLatestRun(deriveStartupId(state.input.startup_name), state.runId, deps.mode);
                longitudinal = computeDeltas(output, previous ? { run_id: previous.run_id, output: previous.output } : null, deps.config.longitudinal.swing_threshold);
            } catch (error) {
                errors.push({ node: "build_output", message: `could not load the previous run: ${errorMessage(error)}` });
            }
            limitations.push(...longitudinal.limitations);
            output = assembleReport({ ...base, errors: [...state.errors, ...errors], limitations: [...state.limitations, ...limitations], deltas: longitudinal.deltas });
        }
        return { output, errors, limitations, callLog: [nodeLog(state.runId, "build_output", { status: output.status, confidence: output.confidence })] };
    };

    /** Adds the written analysis to a finished report. A failed LLM call falls back to the template and never fails the run. */
    const writeAnalysis = async (state: State): Promise<Update> => {
        const output = state.output;
        if (!output || output.status === "failed" || !state.groundTruth) return {};
        const facts = collectFacts({ output, raw: state.rawResponses, parsed: state.parsed, groundTruth: state.groundTruth });
        let draft: AnalysisDraft | null = null;
        let failure: string | undefined;
        try {
            draft = deps.analyze ? await deps.analyze(output.startup_name, facts) : null;
        } catch (error) {
            failure = errorMessage(error);
            deps.logger.warn("writing the analysis failed; using the template", { run_id: state.runId, error: failure });
        }
        const analysis = buildAnalysis(output, facts, draft);
        return {
            output: { ...output, findings: { ...output.findings, analysis } },
            callLog: [nodeLog(state.runId, "write_analysis", { facts: facts.length, written_by: analysis.written_by, ...(failure ? { error: failure } : {}) })],
        };
    };

    /** Saves the run, its raw answers, parsed results and full call log, so `raw_trace_id` resolves to a stored trace. */
    const persistLongitudinal = async (state: State): Promise<Update> => {
        const output = state.output;
        if (!output || !state.input) return {};
        const startupId = deriveStartupId(state.input.startup_name);
        const entries = [...state.callLog, nodeLog(state.runId, "persist_longitudinal", { status: output.status })];

        try {
            await deps.store.saveRawResponses(state.runId, state.rawResponses);
            await deps.store.saveParsedResults(state.runId, state.parsed);
            await deps.store.saveTrace(state.runId, entries);
            // A failed run is kept out of the longitudinal series: it would become the next run's baseline of zeros.
            if (output.status !== "failed") {
                const run: StoredRun = {
                    run_id: state.runId,
                    startup_id: startupId,
                    startup_name: state.input.startup_name,
                    run_timestamp: state.startedAt,
                    scoring_version: SCORING_VERSION,
                    status: output.status,
                    inputs_hash: inputsHash(state.input),
                    input_snapshot: state.input,
                    output,
                };
                await deps.store.saveRun(run);
            }
            return {};
        } catch (error) {
            deps.logger.error("persisting the run failed", { run_id: state.runId, error: errorMessage(error) });
            const message = `The run could not be persisted (${errorMessage(error)}), so it will not appear in longitudinal comparisons.`;
            return {
                output: {
                    ...output,
                    status: output.status === "failed" ? "failed" : "partial",
                    limitations: [...output.limitations, message],
                    findings: { ...output.findings, flags: [...output.findings.flags, message], flag_details: [...output.findings.flag_details, { code: "persistence_failed", severity: "warning", message }] },
                },
                errors: [{ node: "persist_longitudinal", message }],
            };
        }
    };

    return { buildOutput, writeAnalysis, persistLongitudinal };
}
