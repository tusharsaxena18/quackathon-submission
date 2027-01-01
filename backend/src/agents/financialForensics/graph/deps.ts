// The single injection point: tests replace the PDF reader, LLM steps, benchmarks, FX, trace store and clock here.
import path from "path";
import { FileTraceStore, type TraceStore } from "../../businessModel/tools/trace";
import { timeAsyncMethods, type CallTiming } from "../../../services/callTimings";
import { loadVersionedTable } from "../../../services/data/versionedTable";
import { createGeminiModel } from "../../../services/gemini";
import { readPdfDocument } from "../../../services/pdf/readPdf";
import { createPageTranscriber } from "../../../services/pdf/visionTranscript";
import type { ForensicsLlmSteps } from "../../../types/financialForensics";
import { FxFileSchema } from "../../../types/marketIntelligence";
import type { PdfDocument } from "../../../types/pdf";
import { resolveConfig, type ForensicsConfig, type ForensicsConfigOverrides } from "../config";
import { loadBenchmarks, type Benchmarks } from "../tools/calibration";
import { createGeminiLlmSteps } from "../tools/llmSteps";

/** USD value of an amount, or null when the currency is not in the FX table. */
export type ToUsd = (amount: number, currency: string) => number | null;

export interface ForensicsDeps {
    config: ForensicsConfig;
    readPdf: (filePath: string) => Promise<PdfDocument>;
    llm: ForensicsLlmSteps;
    benchmarks: Benchmarks;
    toUsd: ToUsd;
    /** Set when the FX table could not be loaded, so currency mismatches can say why they were not compared. */
    fxWarning: string | null;
    traceStore: TraceStore;
    /** Every LLM step's duration and outcome for this run; deps are created per run, so this is too. */
    llmCalls: CallTiming[];
    now: () => Date;
}

export interface ForensicsOptions {
    config?: ForensicsConfigOverrides;
    readPdf?: (filePath: string) => Promise<PdfDocument>;
    llm?: ForensicsLlmSteps;
    benchmarks?: Benchmarks;
    toUsd?: ToUsd;
    traceStore?: TraceStore;
    /** Content-hash cache for PDF reads; null turns it off. Defaults to .cache/financial-forensics. */
    cacheDir?: string | null;
    now?: () => Date;
}

function loadFx(file: string): { toUsd: ToUsd; warning: string | null } {
    const table = loadVersionedTable(file, FxFileSchema, "FX table");
    return {
        toUsd(amount, currency) {
            const code = currency.trim().toUpperCase();
            if (code === "USD") return amount;
            const rate = table.entries.find((e) => e.currency.toUpperCase() === code);
            return rate ? amount * rate.usd_per_unit : null;
        },
        warning: table.warning,
    };
}

export function createForensicsDeps(options: ForensicsOptions = {}): ForensicsDeps {
    const config = resolveConfig(options.config);
    const now = options.now ?? (() => new Date());
    const llmCalls: CallTiming[] = [];
    const cacheDir = options.cacheDir === undefined ? path.join(process.cwd(), ".cache", "financial-forensics") : options.cacheDir;
    const fx = options.toUsd ? { toUsd: options.toUsd, warning: null } : loadFx(config.fx_file);
    // Built only when the real reader is used, so injected readers never need a Gemini key.
    const defaultReader = (): ((filePath: string) => Promise<PdfDocument>) => {
        const vision = timeAsyncMethods({ transcribe: createPageTranscriber([createGeminiModel(config.vision_model)]) }, llmCalls, () => now().getTime());
        return (filePath) => readPdfDocument(filePath, {
            transcribe: (pdf) => vision.transcribe(pdf),
            maxVisionPages: config.pdf.max_vision_pages,
            cacheDir,
            cacheTag: config.vision_model,
        });
    };
    return {
        config,
        readPdf: options.readPdf ?? defaultReader(),
        llm: timeAsyncMethods(options.llm ?? createGeminiLlmSteps(config.model), llmCalls, () => now().getTime()),
        benchmarks: options.benchmarks ?? loadBenchmarks(config.benchmarks.file, now(), config.benchmarks.max_age_days),
        toUsd: fx.toUsd,
        fxWarning: fx.warning,
        traceStore: options.traceStore ?? new FileTraceStore(path.join(process.env.TRACE_DIR ?? path.join(process.cwd(), ".traces"), "financial-forensics")),
        llmCalls,
        now,
    };
}
