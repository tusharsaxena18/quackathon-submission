import type { EvidenceRef, Run, SourceType, Topic } from "./types";

const MAX_TOPICS = 5;

function conflictTopics(run: Run): Topic[] {
  const out: Topic[] = [];
  for (const d of run.disagreements) {
    const [first, second] = d.sides;
    if (!first || !second) continue;
    const ref: EvidenceRef = {
      agent: first.agent,
      evidence: d.sides.map((s) => `${s.agent}: ${s.value} — ${s.source}`).join(" | "),
      source: d.sides.map((s) => s.source).join("; "),
      severity: "critical",
    };
    out.push({
      sourceType: "conflict",
      text: `${first.value} vs ${second.value} (${d.topic})`,
      evidenceRef: ref,
    });
  }
  return out;
}

function cardTopics(run: Run, severity: "critical" | "warning"): Topic[] {
  const out: Topic[] = [];
  for (const card of run.cards) {
    if (card.run_status === "skipped") continue;
    for (const ev of card.evidence) {
      if (ev.severity !== severity) continue;
      out.push({
        sourceType: severity === "critical" ? "critical" : "warning",
        text: ev.text,
        evidenceRef: {
          agent: card.agent,
          evidence: ev.text,
          source: ev.sources.join("; "),
          severity,
        },
      });
    }
  }
  return out;
}

/** Cards that have a headline but no evidence[] entries still yield one topic. */
function cardHeadlineTopics(run: Run): Topic[] {
  const out: Topic[] = [];
  for (const card of run.cards) {
    if (card.run_status === "skipped") continue;
    if (card.evidence.length > 0) continue; // already covered by cardTopics
    const headline = card.headline?.trim();
    if (!headline) continue;
    out.push({
      sourceType: "warning",
      text: headline,
      evidenceRef: { agent: card.agent, evidence: headline, severity: "warning" },
    });
  }
  return out;
}

function unverifiedTopics(run: Run): Topic[] {
  const out: Topic[] = [];
  for (const card of run.cards) {
    if (card.run_status === "skipped") continue;
    for (const nc of card.not_checked) {
      out.push({
        sourceType: "unverified",
        text: nc,
        evidenceRef: { agent: card.agent, evidence: nc, severity: "warning" },
      });
    }
  }
  return out;
}

function openQuestionTopics(run: Run): Topic[] {
  const out: Topic[] = [];
  for (const card of run.cards) {
    if (card.run_status === "skipped") continue;
    for (const q of card.hotseat_questions) {
      out.push({
        sourceType: "open_question",
        text: q,
        evidenceRef: { agent: card.agent, evidence: q, severity: "info" },
      });
    }
  }
  return out;
}

const TOPIC_KEYWORDS = new Set([
  "revenue", "market", "traffic", "founding", "founder", "founders",
  "customer", "customers", "churn", "cac", "ltv", "valuation",
  "competitor", "competitors", "runway", "burn", "margin", "growth",
]);

const textOf = (t: Topic): string => `${t.text} ${t.evidenceRef.evidence}`.toLowerCase();

/** Figures specific enough to identify a subject: "$40k" and "40,000" match; small numbers and years do not count. */
function figuresIn(text: string): Set<number> {
  const figures = new Set<number>();
  for (const [, digits, unit] of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|m|b)?\b/g)) {
    const value = Number(digits!.replace(/,/g, "")) * (unit === "k" ? 1e3 : unit === "m" ? 1e6 : unit === "b" ? 1e9 : 1);
    const isYear = !unit && !digits!.includes(",") && value >= 1900 && value <= 2100;
    if (value >= 100 && !isYear) figures.add(value);
  }
  return figures;
}

const wordsIn = (text: string): Set<string> => new Set(text.match(/[a-z]{4,}/g) ?? []);

/**
 * Whether two topics would lead to the same question. A shared subject word is only enough next to a conflict, which
 * already covers its subject; two separate findings about the market are both worth asking about.
 */
function overlaps(a: Topic, b: Topic): boolean {
  const [ta, tb] = [textOf(a), textOf(b)];
  const figures = figuresIn(tb);
  if ([...figuresIn(ta)].some((n) => figures.has(n))) return true;

  const [wa, wb] = [wordsIn(ta), wordsIn(tb)];
  const shared = [...wa].filter((w) => wb.has(w));
  if (a.sourceType === "conflict" || b.sourceType === "conflict") return shared.some((w) => TOPIC_KEYWORDS.has(w));
  return shared.length > 0 && shared.length / Math.min(wa.size, wb.size) >= 0.6;
}

export function pickTopics(run: Run): Topic[] {
  const ordered: Topic[] = [
    ...conflictTopics(run),
    ...cardTopics(run, "critical"),
    ...cardTopics(run, "warning"),
    ...cardHeadlineTopics(run),
    ...unverifiedTopics(run),
    ...openQuestionTopics(run),
  ];
  const kept: Topic[] = [];
  for (const t of ordered) {
    if (kept.some((k) => overlaps(k, t))) continue;
    kept.push(t);
    if (kept.length >= MAX_TOPICS) break;
  }
  return kept;
}