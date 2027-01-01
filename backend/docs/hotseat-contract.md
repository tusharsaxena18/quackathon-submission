# Hot-Seat — Frontend API Contract

**Backend:** `backend/`. The main server (`src/server.ts`) includes these routes and saves interviews in MongoDB.
**Start it alone:** `npm run hot-seat:server` → `http://localhost:8787`, which also shows a basic test page and saves interviews in files
**Used by:** `frontend/src/server/hotSeatProxy.ts`, which the website calls at `/api/hotseat`
**All routes are under `/api/interviews`.** JSON in, JSON out.

**Every route needs the secret key:** send `Authorization: Bearer <API_SECRET_KEY>`. Without it the answer is `401` with `{ "error": { "code", "message" } }`; every other error is `{ "error": "reason" }`. The server does not start unless `API_SECRET_KEY` (32+ characters) is in `.env`.

The key must never reach a visitor's browser, so the real frontend calls these routes from its own server. That also avoids CORS, which is not configured. The test page asks for the key only because it is for local use; the `hot-seat:server` accepts connections from the same computer only.

---

## 1. Flow

```
1. User picks a saved Underlay run → POST /api/interviews { run, difficulty }
2. Server returns sessionId + introduction + first question (+ optional audio, one clip each)
3. User answers (typed or voice) → POST /api/interviews/:id/answers { text }
4. Response has a reaction + next question, or done:true + closing remark + scorecard
5. Repeat until done, or user stops → POST /api/interviews/:id/stop
6. GET /api/interviews/:id any time for the full session + scorecard
```

**No auto-run:** the frontend starts a session explicitly with a run payload. The backend does not chain off Underlay.

---

## 2. Start a session

**`POST /api/interviews`**

Request body (either form):

```jsonc
{
  "run": { /* Underlay run JSON, see §7 */ },
  "difficulty": "realistic",  // "friendly" | "realistic" | "tough", default "realistic"
  "includeAudio": true        // default true; false returns the text at once, see §6
}
```

or the ID of an evaluation saved by `POST /api/evaluations`, which is what the website sends. The bundled sample has an ID too:

```jsonc
{ "runId": "orc_20261230T000000Z_abc123", "difficulty": "realistic" }
```

**200 response:**

```jsonc
{
  "sessionId": "8f3c…-uuid",
  "startupName": "Kettle Clinic",
  "introduction": "Hi, I'm Dot, your AI investor. Welcome to the HotSeat. …",  // show and speak before the first question
  "question": {
    "id": "8f3c…-q1",
    "text": "Your deck claims USD 40,000 in monthly revenue, but your financial model shows USD 12,000. Can you explain the discrepancy?",
    "sourceType": "conflict",              // conflict | critical | warning | unverified | open_question
    "evidenceRef": {
      "agent": "traction",
      "evidence": "traction: USD 40,000 (month) — deck, page 9 | financial_forensics: USD 12,000 (month) — model, page 2",
      "source": "deck, page 9; model, page 2",
      "severity": "critical"
    },
    "followUpOf": null,                    // on a follow-up: id of the topic's first question
    "reaction": null                       // response to the previous answer; null on the first question
  },
  "introductionAudio": { "kind": "data-url", "value": "data:audio/mpeg;base64,…" },  // or null; play before questionAudio
  "questionAudio": { "kind": "data-url", "value": "data:audio/mpeg;base64,…" }  // or null
}
```

**413** if the run JSON is over 2 MB. **400** on invalid/missing run or bad difficulty:

```jsonc
{ "error": "Invalid Underlay run JSON: this is not a finished Underlay report." }
```

---

## 3. Submit an answer

**`POST /api/interviews/:id/answers`**

```jsonc
{ "text": "Signed contracts. We've collected $12k this month." }
```

`text` is required, up to 5,000 characters. For voice, send the **transcript** here with `"transcriptSource": "voice"` (see §6). `includeAudio` works as in §2.

**200 response (more questions):**

```jsonc
{
  "done": false,
  "question": { …same shape as §2… },
  "questionAudio": { "kind": "data-url", "value": "data:audio/mpeg;base64,…" } // or null
}
```

Show `question.reaction` above `question.text`; the audio speaks both. A weak answer (dodges, has no facts, or contradicts the evidence) gets up to 3 follow-ups on the same topic. An interview has at most 3 topics and 12 questions in total, so don't show a fixed "question 2 of 5".

**200 response (finished):**

```jsonc
{
  "done": true,
  "question": null,
  "questionAudio": null,
  "closingRemark": "Thanks, those are all my questions.",  // response to the last answer; text only
  "scorecard": { …see §5… }
}
```

**400** if `text` is missing/empty, or a clear error if the session is unknown (**404**).

---

## 4. Get / stop

**`GET /api/interviews/:id`** → `{ "session": { …full session incl. questions, answers, topics, scorecard… } }`

**`POST /api/interviews/:id/stop`** → `{ "session": { …status:"finished", scorecard set… } }`
Stopping mid-session still returns a scorecard for what was answered. No body required.

---

## 5. Scorecard shape

`scorecard` appears in the final `/answers` response, in `/stop`, and in the session from `GET`.

```jsonc
{
  "totalScore": 12,
  "maxScore": 18,                       // 6 per scored topic
  "answers": [
    {
      "questionId": "…-q1",
      "questionText": "Your deck claims USD 40,000…",
      "answerText": "Signed contracts. We've collected $12k this month.",
      "labels": { "direct": 2, "specific": 2, "consistent": 1 },  // or null => "not scored"
      "evidence": { "agent": "traction", "evidence": "…", "source": "…", "severity": "critical" },
      "followUpOf": null,                 // on a follow-up: id of the topic's first question
      "counted": true,                    // the topic's best answer; only these add to totalScore
      "uncheckedClaims": ["Signed contracts"],
      "liveCheck": {
        "verdict": "matches",            // "matches" | "contradicts" | "not_verified"
        "evidence": "Claimed 5000 stars; GitHub shows 5127 stars for octocat/Hello-World",
        "provider": "github",
        "routeId": "github:get:/repos/{owner}/{repo}"
      }                                   // or null when no live check fired
    }
  ],
  "top3Fixes": [
    { "text": "Put collected revenue on the slide, not signed contracts." },
    { "text": "Fix answer: …", "questionId": "…", "evidence": { … } }
  ]
}
```

**Rendering rules:**
- Show `totalScore` out of `maxScore`. Each topic counts once, by its best answer, so follow-ups never add extra points. `maxScore: 0` → show "Not scored".
- `labels === null` → show **"Not scored"** (judge failed; never a guessed score).
- `uncheckedClaims` → show as "founder said, not verified" — **never** as evidence.
- `liveCheck.verdict === "not_verified"` → show "Not verified" and continue; not an error.
- `top3Fixes` is capped at 3; first one is usually the run's `fix_first` hint.

---

## 6. Speech (voice)

**Questions (TTS):** when present, `questionAudio` is:

```jsonc
{ "kind": "data-url", "value": "data:audio/mpeg;base64,…" }   // play via <audio src=value>
```

or `{ "kind": "url", "value": "https://…" }`, or `null`.

- **TTS is slow (6–9 s in the last checks).** Send `includeAudio: false` with start and answers, show the question **text immediately**, then call `GET /api/interviews/:id/audio` → `{ "questionId", "questionAudio" }` and play it. At the start, also call `GET /api/interviews/:id/introduction-audio` → `{ "introductionAudio" }` at the same time, and play it first. Do **not** block the next question on audio.
- **Shorter clips are ready sooner.** `GET /:id/reaction-audio` and `GET /:id/question-audio` → `{ "audio" }` give the two halves separately: ask for both at once and play the reaction while the question is being made. After the last answer, `reaction-audio` is the closing remark.
- `GET /:id/phrases/:name` → `{ "text", "audio" }`: fixed short lines to play at once, such as `one-second` after an answer and `check-in` when the founder stops mid-thought (`PHRASES` in `routes.ts`).
- **Questions back to Dot:** when the founder asks about the question instead of answering, `/answers` returns the same question `id` with a new `text`, a `reaction` that explains it, and `clarified` raised by 1. Nothing is scored. This happens at most twice per question.
- If `questionAudio` is `null`, just show text.
- For a hands-free feel, turn the microphone on when the audio ends, and keep it off while the audio plays so it doesn't hear the investor. The test page does this.
- Autoplay may need a user gesture — play after the first click/answer interaction.

**Answers (STT):** `POST /:id/transcribe` currently returns **501** — no server-side STT. Use **browser STT** (Web Speech API), show the transcript in an **editable** box, then send the edited text to `POST /:id/answers`. Some browsers send the audio to their maker to transcribe it, so tell the founder. If speech is missing or fails, ask them to type.

---

## 7. Underlay run JSON (the `run` payload)

Send any of these, unchanged (`src/agents/hot-seat/runInput.ts` reads them):

1. the orchestrator's `report.json`
2. the main API's `GET /evaluations/:run_id` response, once it has a report
3. the card layout below, checked against `RunSchema` (`src/agents/hot-seat/types.ts`)

`GET /api/sample-run` returns a sample in the card layout. Its shape:

```jsonc
{
  "run_id": "orc_…",
  "startup_name": "Kettle Clinic",
  "status": "partial",
  "disagreements": [
    {
      "topic": "revenue",
      "status": "resolved",
      "sides": [
        { "agent": "traction", "value": "USD 40,000 (month)", "source": "deck, page 9" },
        { "agent": "financial_forensics", "value": "USD 12,000 (month)", "source": "model, page 2" }
      ],
      "resolution": "Used the financial document…"   // optional
    }
  ],
  "fix_first": [ { "text": "Put collected revenue on the slide…", "agents": ["traction"] } ],
  "cards": [
    {
      "agent": "financial_forensics",
      "run_status": "success",          // "skipped" cards are ignored
      "headline": "…",                  // used if a card has no evidence[]
      "evidence": [ { "severity": "critical", "text": "…", "sources": ["deck, page 9"] } ],
      "not_checked": ["Web traffic: page rank measures links, not visits"],
      "hotseat_questions": ["$40k or $12k: which is right?"],
      "is_private": false
    }
  ]
}
```

**What the topic picker uses:** `disagreements[]` (≥2 sides), `cards[].evidence[]` with `severity` `critical`/`warning`, `cards[].headline` (only when a card has no `evidence[]`), `cards[].not_checked[]`, `cards[].hotseat_questions[]`, `fix_first[]`, `startup_name`, `run_id`. Other fields (`visual`, `stamp`, `confidence`, `outcome`, `next_step`, `hotseat`) are ignored. Any run that validates is accepted — **not just the Kettle example** (see the `anyRun` tests).

---

## 8. Env flags (server-side)

Defaults are **on** (live). Set to `"0"` to force offline for testing:

| Flag | Default | Effect of `"0"` |
|---|---|---|
| `HOT_SEAT_USE_LLM` | on | template questions, and every answer is "not scored" |
| `HOT_SEAT_LIVE_CHECK` | on | no GitHub fact-check (liveCheck null) |
| `HOT_SEAT_USE_TTS` | on | `questionAudio` always null |

`API_SECRET_KEY` (required), `HOT_SEAT_PORT` (default `8787`), `PRODUCK_API_KEY` (needed for TTS + fact-check), Gemini keys via `GEMINI_KEY_1..N` (needed for LLM path).

---

## 9. Minimal page checklist

- Input/select: which saved Underlay run → `POST /api/interviews { run, difficulty }`; difficulty picker (friendly / realistic / tough).
- Show: reaction, question text **and** an evidence panel (`question.sourceType`, `evidenceRef.agent`, `evidenceRef.evidence`). Show a "follow-up" badge when `followUpOf !== null`.
- Answer: text box **and** record button (browser STT → editable transcript → `text`). Submit → `/answers`.
- Play `questionAudio` when present (text-first).
- Stop button → `/stop`; still show scorecard.
- Scorecard view: per answer → score labels, evidence, `uncheckedClaims` ("founder said, not verified"), `liveCheck` badge; then `top3Fixes`; then `totalScore`.
- Show "You are talking to an AI" and a stock voice (PRD requirement).

---

That's the contract. Two things worth telling the frontend person explicitly: **TTS is slow → text-first**, and **`/transcribe` is 501 → browser STT + editable transcript**. Everything else is plain JSON.