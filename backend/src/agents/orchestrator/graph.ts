// The orchestrator graph. It walks the plan's stages in a loop, so adding an agent means editing pipeline.ts, not this file:
//
//   START -> startStage --Send per agent--> runAgent -> finishStage --more stages--> startStage
//                      \--nothing to run--------------> finishStage --done---------> report -> END
//
// All agents of a stage are sent in one step, and LangGraph runs finishStage only after every one of them has returned.
import { Annotation, END, Send, START, StateGraph } from "@langchain/langgraph";
import type {
    AgentName, AgentRun, Handoff, OrchestratorResult, ParsedRequest, PipelineEntry, Plan, PlanStage, ProgressEvent,
} from "../../types/orchestrator";
import type { AgentStorage } from "../../services/persistence/mongoAgentStorage";
import type { AdapterMap } from "./adapters/adapter";
import { joinSameFindings, type GroupFindingsFn } from "./dedupe";
import { writeOutcome, type WriteOutcomeFn } from "./outcome";
import { pipelineEntry } from "./pipeline";
import { buildReport, usableResults } from "./results";
import { runAgent } from "./runAgent";

export interface GraphDeps {
    adapters: AdapterMap;
    pipeline: readonly PipelineEntry[];
    now: () => number;
    isolate: <T>(work: () => T) => T;
    writeOutcome: WriteOutcomeFn | null;
    groupFindings: GroupFindingsFn | null;
    progress: (event: ProgressEvent) => void;
    storage?: AgentStorage;
    /** Called as each agent finishes, so a run that stops early still has its results saved. */
    onAgentFinished: (run: AgentRun) => Promise<void>;
}

const lastValue = <T>(initial: () => T) => Annotation<T>({ reducer: (_previous: T, next: T) => next, default: initial });

const State = Annotation.Root({
    runId: Annotation<string>,
    request: Annotation<ParsedRequest>,
    plan: Annotation<Plan>,
    stageIndex: lastValue<number>(() => 0),
    stageStartedAt: lastValue<number>(() => 0),
    // Parallel agents write here in the same step, hence the concat reducer.
    runs: Annotation<AgentRun[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
    stageTimes: Annotation<{ stage: number; duration_ms: number }[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
    report: lastValue<OrchestratorResult | null>(() => null),
});
type StateType = typeof State.State;
type Update = typeof State.Update;

/** What one parallel branch receives. */
interface AgentTask {
    agent: AgentName;
    request: ParsedRequest;
    handoff: Handoff;
}

export function createOrchestratorGraph(deps: GraphDeps) {
    const currentStage = (state: StateType): PlanStage | undefined => state.plan.stages[state.stageIndex];

    const finishAgent = async (run: AgentRun): Promise<void> => {
        deps.progress({ type: "agent_finished", stage: run.stage, agent: run.agent, status: run.status, duration_ms: run.duration_ms, reason: run.reason });
        await deps.onAgentFinished(run);
    };

    /** Announces the stage and marks agents whose dependency did not deliver as skipped. */
    const startStage = async (state: StateType): Promise<Update> => {
        const stage = currentStage(state);
        const startedAt = deps.now();
        if (!stage) return { stageStartedAt: startedAt };
        deps.progress({ type: "stage_started", stage: stage.stage, mode: stage.mode, agents: stage.agents });

        const skipped = stage.agents.flatMap((agent): AgentRun[] => {
            const blockers = pipelineEntry(agent, deps.pipeline).depends_on.filter((d) => state.runs.some((r) => r.agent === d && (r.status === "failed" || r.status === "skipped")));
            if (blockers.length === 0) return [];
            return [{
                agent, stage: stage.stage, status: "skipped", attempts: 0, timed_out: false, started_at: new Date(startedAt).toISOString(), duration_ms: 0,
                reason: `Needs ${blockers.join(", ")}, which did not finish.`, result: null, input: null, raw_output: null,
            }];
        });
        for (const run of skipped) await finishAgent(run);
        return { stageStartedAt: startedAt, runs: skipped };
    };

    const sendAgents = (state: StateType): Send[] | "finishStage" => {
        const handoff: Handoff = Object.assign(
            state.request.audit_run_id ? { audit_run_id: state.request.audit_run_id } : {},
            ...usableResults(state.runs).map((r) => r.handoff),
        );
        const tasks = (currentStage(state)?.agents ?? [])
            .filter((agent) => !state.runs.some((r) => r.agent === agent))
            .map((agent) => new Send("runAgent", { agent, request: state.request, handoff } satisfies AgentTask));
        return tasks.length > 0 ? tasks : "finishStage";
    };

    const runOne = async (task: AgentTask): Promise<Update> => {
        const entry = pipelineEntry(task.agent, deps.pipeline);
        deps.progress({ type: "agent_started", stage: entry.stage, agent: entry.agent });
        const run = await runAgent({
            entry, adapter: deps.adapters[task.agent], profile: task.request.profile, now: deps.now, isolate: deps.isolate,
            context: { handoff: task.handoff, audit_mode: task.request.audit_mode, ...(deps.storage ? { storage: deps.storage } : {}) },
            onRetry: (reason) => deps.progress({ type: "agent_retrying", stage: entry.stage, agent: entry.agent, reason }),
        });
        await finishAgent(run);
        return { runs: [run] };
    };

    const finishStage = async (state: StateType): Promise<Update> => {
        const stage = currentStage(state);
        if (!stage) return {};
        const duration_ms = deps.now() - state.stageStartedAt;
        deps.progress({ type: "stage_finished", stage: stage.stage, duration_ms });
        return { stageIndex: state.stageIndex + 1, stageTimes: [{ stage: stage.stage, duration_ms }] };
    };

    const report = async (state: StateType): Promise<Update> => {
        const base = buildReport({
            runId: state.runId, startupName: state.request.profile.startup_name, plan: state.plan, runs: state.runs, requested: state.request.agents !== undefined,
        });
        // Neither step needs the other's result, so they run together.
        const [merged_results, outcome] = await Promise.all([
            joinSameFindings(base.merged_results, deps.groupFindings),
            writeOutcome(base, usableResults(state.runs), state.request.question, deps.writeOutcome),
        ]);
        return { report: { ...base, merged_results, ...outcome } };
    };

    return new StateGraph(State)
        .addNode("startStage", startStage)
        .addNode("runAgent", runOne)
        .addNode("finishStage", finishStage)
        .addNode("writeReport", report)
        .addEdge(START, "startStage")
        .addConditionalEdges("startStage", sendAgents, ["runAgent", "finishStage"])
        .addEdge("runAgent", "finishStage")
        .addConditionalEdges("finishStage", (state: StateType) => (currentStage(state) ? "startStage" : "writeReport"), ["startStage", "writeReport"])
        .addEdge("writeReport", END)
        .compile({ name: "orchestrator" });
}
