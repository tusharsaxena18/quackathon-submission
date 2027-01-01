import { Annotation } from "@langchain/langgraph";
import type { TraceEvent } from "../../../types/businessModel";
import type { PdfDocument } from "../../../types/pdf";
import type {
    Anomaly,
    ClassifiedDocument,
    Extraction,
    FinancialDocType,
    FinancialForensicsInput,
    FinancialForensicsOutput,
    Scenarios,
    Tier,
    ValuationSanity,
} from "../../../types/financialForensics";
import type { BenchmarkHit } from "../tools/calibration";
import type { FillResult } from "../tools/fillMissing";
import type { InternalFinding } from "../tools/internalChecks";

const last = <T>(initial: () => T) => Annotation<T>({ reducer: (_previous: T, next: T) => next, default: initial });
const concat = <T>() => Annotation<T[]>({ reducer: (a: T[], b: T[]) => a.concat(b), default: () => [] });

export const ForensicsState = Annotation.Root({
    rawInput: last<unknown>(() => null),
    runId: last<string>(() => ""),
    fatalError: last<string | null>(() => null),
    input: last<FinancialForensicsInput | null>(() => null),
    docs: last<PdfDocument[]>(() => []),
    /** One classified document per type, in the order given. */
    selected: last<ClassifiedDocument[]>(() => []),
    /** Written by the parallel extractors, one entry each. */
    extractions: concat<Extraction>(),
    failedExtractions: concat<FinancialDocType>(),
    tier: last<Tier | null>(() => null),
    fill: last<FillResult | null>(() => null),
    /** The deck's own figures that contradict each other; turned into anomalies with the tier's method confidence. */
    internalFindings: last<InternalFinding[]>(() => []),
    benchmark: last<BenchmarkHit | null>(() => null),
    scenarios: last<Scenarios | null>(() => null),
    anomalies: last<Anomaly[]>(() => []),
    valuation: last<ValuationSanity | null>(() => null),
    confidence: last<number>(() => 0),
    status: last<"success" | "partial">(() => "partial"),
    flags: concat<string>(),
    limitations: concat<string>(),
    trace: concat<TraceEvent>(),
    output: last<FinancialForensicsOutput | null>(() => null),
});

export type ForensicsGraphState = typeof ForensicsState.State;
export type ForensicsUpdate = typeof ForensicsState.Update;
