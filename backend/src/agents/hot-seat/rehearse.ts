/**
 * Rehearsal driver: runs the 2-minute demo end-to-end against the Kettle run.
 *
 * Usage:
 *   npm run rehearse:hot-seat
 *   npm run rehearse:hot-seat -- --offline
 *
 * Default: real Gemini (HOT_SEAT_USE_LLM=1) + live GitHub fact-check (HOT_SEAT_LIVE_CHECK=1).
 * --offline: template questions and no scores, no network.
 */
import { startSession, submitAnswer, stopSession } from "./interviewLoop";
import { loadDryRun } from "./runLoader";
import { LlmQuestionWriter, TemplateQuestionWriter, type QuestionWriter } from "./questionWriter";
import { LlmAnswerJudge, UnscoredAnswerJudge, type AnswerJudge } from "./answerJudge";

const offline = process.argv.includes("--offline");
const liveCheckEnabled = !offline;

function makeDeps(): { writer: QuestionWriter; judge: AnswerJudge; liveCheckEnabled: boolean } {
  if (offline) {
    return {
      writer: new TemplateQuestionWriter(),
      judge: new UnscoredAnswerJudge(),
      liveCheckEnabled: false,
    };
  }
  return {
    writer: new LlmQuestionWriter(),
    judge: new LlmAnswerJudge(),
    liveCheckEnabled,
  };
}

const SCRIPTED_ANSWERS = [
  "Signed contracts. We've collected $12k this month.",         // revenue
  "We sized the market from bottom-up clinic counts.",           // market
  "The deck has a typo; the company was founded in 2024.",       // founding (matches truth 2024)
  "We have 5000 stars on octocat/Hello-World.",                  // traffic (also triggers live check)
  "Tom Ellery is our CTO; his record is public.",                // Tom Ellery
];

async function main() {
  const run = loadDryRun();
  const deps = makeDeps();

  console.log(`\n=== Hot-Seat rehearsal (${offline ? "OFFLINE" : "LIVE"}) ===`);
  console.log(`startup: ${run.startup_name}  run: ${run.run_id}\n`);

  const session = await startSession(run, "realistic", deps);
  console.log(`Investor: ${session.introduction}\n`);
  let current = session.questions[0]!;
  let done = false;
  let idx = 0;

  while (!done) {
    if (current.reaction) console.log(`Investor: ${current.reaction}`);
    console.log(`Q${idx + 1}: ${current.text}`);
    console.log(`   evidence [${current.sourceType}] ${current.evidenceRef.agent}: ${current.evidenceRef.evidence}`);
    if (current.followUpOf) console.log(`   (follow-up to ${current.followUpOf})`);

    const answer = SCRIPTED_ANSWERS[Math.min(idx, SCRIPTED_ANSWERS.length - 1)]!;
    console.log(`A${idx + 1}: ${answer}\n`);

    const res = await submitAnswer(session.id, answer, deps);
    done = res.done;
    const next = res.session.questions.find((q) => q.id === res.session.currentQuestionId);
    if (next) current = next;
    idx += 1;

    // The interview itself ends after 12 questions.
    if (idx > 12) {
      console.log("Safety stop: too many turns.");
      break;
    }
  }

  const finalSession = await stopSession(session.id);
  const sc = finalSession.scorecard!;

  console.log("\n=== SCORECARD ===");
  if (finalSession.closingRemark) console.log(`Investor: ${finalSession.closingRemark}`);
  console.log(`total score: ${sc.totalScore} out of ${sc.maxScore ?? 0}`);
  for (const a of sc.answers) {
    const label = a.labels
      ? `direct=${a.labels.direct} specific=${a.labels.specific} consistent=${a.labels.consistent}`
      : "not scored";
    console.log(`\n- ${a.questionText}`);
    console.log(`  answer: ${a.answerText}`);
    console.log(`  labels: ${label}`);
    console.log(`  evidence: ${a.evidence.evidence}`);
    if (a.liveCheck) {
      console.log(`  liveCheck [${a.liveCheck.verdict}]: ${a.liveCheck.evidence}`);
    }
    if (a.uncheckedClaims.length) {
      console.log(`  unchecked: ${a.uncheckedClaims.join("; ")}`);
    }
  }
  console.log("\n=== TOP 3 FIXES ===");
  for (const f of sc.top3Fixes) console.log(`- ${f.text}`);
  console.log("\n=== END ===\n");
}

main().catch((err) => {
  console.error("rehearsal failed:", err);
  process.exit(1);
});