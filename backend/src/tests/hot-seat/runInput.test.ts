import assert from "node:assert/strict";
import test from "node:test";
import { loadDryRun } from "../../agents/hot-seat/runLoader";
import { parseRunPayload } from "../../agents/hot-seat/runInput";
import { pickTopics } from "../../agents/hot-seat/topicPicker";
import type { OrchestratorResult } from "../../types/orchestrator";

// Typed as the orchestrator's own report, so a change to that shape breaks this file at compile time.
const report: OrchestratorResult = {
  run_id: "orc_1",
  status: "partial",
  startup_name: "Acme",
  outcome: "x",
  outcome_written_by: "template",
  merged_results: [
    { severity: "info", text: "Founded in 2024", sources: ["deck, page 1"], agents: ["traction"] },
    { severity: "warning", text: "Only one source names the competitors", sources: ["trace mi_1"], agents: ["market_intelligence"] },
  ],
  conflicts: [
    {
      field: "revenue",
      status: "unresolved",
      resolution: "Ask the founder",
      values: [
        { agent: "traction", value: "USD 40,000 (month)", source: "deck, page 9" },
        { agent: "financial_forensics", value: "USD 12,000 (month)", source: "model, page 2" },
      ],
    },
    { field: "competitors", status: "not_comparable", resolution: "", values: [
      { agent: "traction", value: "A", source: "s" }, { agent: "market_intelligence", value: "B", source: "s" },
    ] },
  ],
  status_table: [],
  failures: {
    failed: [],
    skipped: [],
    not_verified: ["traction: Web traffic: not measured", "market_intelligence: CAGR table not found at /srv/data/market_cagr.json."],
  },
  decisions: { needed: [], next_step: "x" },
};

test("the orchestrator's report gives topics in priority order, without server set-up notes", () => {
  const topics = pickTopics(parseRunPayload(report));
  assert.deepEqual(topics.map((t) => t.sourceType), ["conflict", "warning", "unverified"]);
  assert.match(topics[0]!.evidenceRef.evidence, /40,000.*12,000/);
  assert.equal(topics[1]!.evidenceRef.source, "trace mi_1");
  assert.equal(topics[2]!.text, "Web traffic: not measured");
});

test("the API's evaluation response is unwrapped, and one without a report is refused", () => {
  assert.equal(parseRunPayload({ run_id: "orc_1", state: "finished", report }).startup_name, "Acme");
  assert.throws(() => parseRunPayload({ run_id: "orc_1", state: "running", report: null }), /no report yet/);
});

test("the card layout is still accepted", () => {
  assert.equal(parseRunPayload(loadDryRun()).startup_name, "Kettle Clinic");
});

test("anything else is refused with the reason", () => {
  assert.throws(() => parseRunPayload([]), /expected an object/);
  assert.throws(() => parseRunPayload({ run_id: "x", startup_name: "y", status: "success" }), /not a finished Underlay report/);
  assert.throws(() => parseRunPayload({ ...report, startup_name: 5 }), /startup_name/);
});

test("notes about our own tools never become questions, and real gaps still do", () => {
  const ours = [
    "traction: Revenue extraction failed: [GoogleGenerativeAI Error]: Error fetching from https://example.com: [400 Bad Request]",
    "traction: App ranking: no Google Play app ID provided (play_package)",
    "market_intelligence: CAGR table not found at data/market_cagr.json.",
    "market_intelligence: Company and report pages failed for some calls; dependent results are incomplete, not negative.",
    "ai_visibility: position could not be evaluated for this run.",
    "ai_visibility: ground_truth.founding_year is missing; checks that depend on it are not evaluable.",
    "ai_visibility: The models returned no citations and SerpAPI is not configured (SERPAPI_API_KEY), so there is no source trace.",
  ];
  const blocked = { severity: "warning", text: "Web search was mostly blocked: in 27 of 30 searches, engines did not respond.", sources: ["trace"], agents: ["market_intelligence"] };
  const topics = pickTopics(parseRunPayload({ ...report, conflicts: [], merged_results: [blocked], failures: { not_verified: [...ours, "business_model: CAC: not found"] } }));
  assert.deepEqual(topics.map((t) => t.text), ["CAC: not found"]);
});
