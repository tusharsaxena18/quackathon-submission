import { z } from "zod";

export const SourceTypeSchema = z.enum([
  "conflict",
  "critical",
  "warning",
  "unverified",
  "open_question",
]);
export type SourceType = z.infer<typeof SourceTypeSchema>;

export const EvidenceRefSchema = z.object({
  agent: z.string(),
  evidence: z.string(),
  source: z.string().optional(),
  severity: z.enum(["critical", "warning", "info"]).optional(),
});
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;

export const DifficultySchema = z.enum(["friendly", "realistic", "tough"]);
export type Difficulty = z.infer<typeof DifficultySchema>;

export const TopicSchema = z.object({
  sourceType: SourceTypeSchema,
  text: z.string(),
  evidenceRef: EvidenceRefSchema,
});
export type Topic = z.infer<typeof TopicSchema>;

export const QuestionSchema = z.object({
  id: z.string(),
  text: z.string(),
  sourceType: SourceTypeSchema,
  evidenceRef: EvidenceRefSchema,
  /** The topic's first question, when this is a follow-up. */
  followUpOf: z.string().nullable(),
  /** What the investor says about the previous answer before asking this. Absent on the first question. */
  reaction: z.string().nullable().optional(),
  /** How often it was explained because the founder asked. The text is then the newest wording. */
  clarified: z.number().optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

export const ScoreLabelSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
export type ScoreLabel = z.infer<typeof ScoreLabelSchema>;

export const AnswerLabelsSchema = z.object({
  direct: ScoreLabelSchema,
  specific: ScoreLabelSchema,
  consistent: ScoreLabelSchema,
});
export type AnswerLabels = z.infer<typeof AnswerLabelsSchema>;

export const LiveCheckSchema = z.object({
  verdict: z.enum(["matches", "contradicts", "not_verified"]),
  evidence: z.string(),
  provider: z.string(),
  routeId: z.string(),
});
export type LiveCheck = z.infer<typeof LiveCheckSchema>;

export const AnswerSchema = z.object({
  questionId: z.string(),
  text: z.string(),
  transcriptSource: z.enum(["typed", "voice"]),
  labels: AnswerLabelsSchema.nullable(),
  uncheckedClaims: z.array(z.string()),
  founderSaidNotVerified: z.array(z.string()),
  liveCheck: LiveCheckSchema.nullable().optional(),
});
export type Answer = z.infer<typeof AnswerSchema>;

export const FixSchema = z.object({
  text: z.string(),
  questionId: z.string().optional(),
  evidence: EvidenceRefSchema.optional(),
});
export type Fix = z.infer<typeof FixSchema>;

export const ScorecardCheckSchema = z.object({
  questionId: z.string(),
  questionText: z.string(),
  answerText: z.string(),
  labels: AnswerLabelsSchema.nullable(),
  evidence: EvidenceRefSchema,
  uncheckedClaims: z.array(z.string()),
  liveCheck: LiveCheckSchema.nullable().optional(),
  followUpOf: z.string().nullable().optional(),
  /** Whether this is the topic's best answer, the only one that adds to the total. */
  counted: z.boolean().optional(),
});
export type ScorecardCheck = z.infer<typeof ScorecardCheckSchema>;

export const ScorecardSchema = z.object({
  totalScore: z.number(),
  /** 6 points per scored topic. Optional so that older saved interviews still load. */
  maxScore: z.number().optional(),
  answers: z.array(ScorecardCheckSchema),
  top3Fixes: z.array(FixSchema).max(3),
});
export type Scorecard = z.infer<typeof ScorecardSchema>;

export const SessionStatusSchema = z.enum(["active", "finished"]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const InterviewSessionSchema = z.object({
  id: z.string(),
  runId: z.string(),
  startupName: z.string(),
  difficulty: DifficultySchema,
  status: SessionStatusSchema,
  questions: z.array(QuestionSchema),
  answers: z.array(AnswerSchema),
  currentQuestionId: z.string().nullable(),
  askedCount: z.number(),
  createdAt: z.string(),
  scorecard: ScorecardSchema.nullable(),
  /** Said before the first question. Optional so that older saved interviews still load. */
  introduction: z.string().optional(),
  /** The investor's response to the last answer. Null when the founder stopped early. */
  closingRemark: z.string().nullable().optional(),
  fixFirstHints: z.array(z.string()).optional().default([]),
  topics: z.array(TopicSchema).optional().default([]),
});
export type InterviewSession = z.infer<typeof InterviewSessionSchema>;

export const RunSchema = z
  .object({
    run_id: z.string(),
    startup_name: z.string(),
    status: z.string(),
    disagreements: z
      .array(
        z.object({
          topic: z.string(),
          status: z.string(),
          sides: z.array(z.object({ agent: z.string(), value: z.string(), source: z.string() })),
          resolution: z.string().optional(),
        })
      )
      .optional()
      .default([]),
    fix_first: z.array(z.object({ text: z.string(), agents: z.array(z.string()) })).optional().default([]),
    cards: z
      .array(
        z.object({
          agent: z.string(),
          run_status: z.string(),
          stamp: z.string().nullable().optional(),
          headline: z.string().optional(),
          evidence: z
            .array(z.object({ severity: z.string(), text: z.string(), sources: z.array(z.string()) }))
            .optional()
            .default([]),
          not_checked: z.array(z.string()).optional().default([]),
          hotseat_questions: z.array(z.string()).optional().default([]),
          is_private: z.boolean().optional().default(false),
        })
      )
      .optional()
      .default([]),
  })
  .passthrough();
export type Run = z.infer<typeof RunSchema>;