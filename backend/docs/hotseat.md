# PRD: Hot-Seat Live Hardening

**Date:** 2027-01-01 · **Branch:** `monorepo`
**Status:** Backend and website page done (§2–§7, 102/102 tests, typecheck clean). Open: trying voice with a real microphone, and putting it online ([steps](hotseat-deploy.md)).

---

## 1. Summary

Hot-Seat is a practice interview that reads a finished Underlay run (JSON), asks up to 3 evidence-backed questions, reacts to each answer, follows up to 3 times on weak ones (at most 12 questions in total), runs a live GitHub fact-check, speaks questions, and ends with a scorecard.

**Backend is done for the demo** — any valid Underlay run works end-to-end, live by default (LLM, GitHub fact-check, Deepgram TTS). Founders can type or speak their answers. The interview opens with a spoken introduction, and the test page turns the microphone on after each question. The website's speaking page is `/hotseat/live` (§7).

---

## 2. Key decision: Hot-Seat does NOT auto-run after Underlay — ✅ DONE

**Requirement:** Underlay finishes and saves its run JSON. Hot-Seat is invoked later by the user via the frontend and receives that JSON. No automatic chaining.

**Implemented:**
- `POST /api/interviews` accepts `{ run: <Underlay run JSON>, difficulty }` (or `{ runId }` fallback).
- `parseRunPayload` (`runInput.ts`) reads the orchestrator's `report.json`, the API's evaluation response, or the `RunSchema` card layout; malformed input → 400 with a clear reason.
- Every route needs `API_SECRET_KEY`.
- The session is **self-contained**: `topics` and `fixFirstHints` are persisted at start, so answers/stop never need to reload the run. A foreign `run_id` works end-to-end (tested).
- No entry point other than explicit user action.

**Acceptance:** ✅ met — `anyRun.test.ts` proves a run with an unknown `run_id` starts and answers through to a scorecard.

---

## 3. LLM path live by default — ✅ DONE

**Implemented:**
- LLM is **on by default** (`HOT_SEAT_USE_LLM !== "0"`). On failure, questions fall back to the template and answers are "not scored". Turning it off does the same.
- `LlmQuestionWriter` uses `createGeminiModel()`; `LlmAnswerJudge` uses the shared `invokeStructured` (schema, timeout, retry) and sees the question as well as the answer. On any failure → `NOT_SCORED`, never a guessed score.
- **Grounded-question guard**: `numbersGrounded()` rejects any number in a generated question that isn't in the evidence; falls back to the template. Fixes the founding-year hallucination.
- Live rehearsal confirmed real labels (e.g. `direct=2 specific=2 consistent=2`) and a real total score.
- Invariant holds: anything not in evidence → `founderSaidNotVerified`, never evidence.

**Acceptance:** ✅ met (live rehearsal + tests).

---

## 4. GitHub fact-check live by default — ✅ DONE

**Implemented:**
- Live check **on by default** (`HOT_SEAT_LIVE_CHECK !== "0"`).
- `claimExtractor` finds `owner/repo` + "N stars" claims; `githubCheck.verifyStarClaim` calls `github:get:/repos/{owner}/{repo}` via Produck; `compareStars` (10% tolerance, min 10) → `matches`/`contradicts`.
- On failure → `verdict: "not_verified"`, interview continues.
- `liveCheck` surfaced in the scorecard card.
- Rehearsal showed `matches` (claimed 5000, GitHub 5127); `not_verified` observed once (rate-limit) — documented fallback, acceptable.

**Acceptance:** ✅ met.

---

## 5. TTS live by default — ✅ DONE

**Implemented:**
- TTS **on by default** (`HOT_SEAT_USE_TTS !== "0"`).
- `speak()` → Deepgram `deepgram:post:/v1/speak` via Produck → `{ body: { audio: base64 } }` → `audio-bytes`; route returns `questionAudio: { kind: "data-url", value: "data:audio/mpeg;base64,…" }`.
- Latency ~3.1s → frontend contract says **text-first, play audio when it arrives**.
- TTS failure → `null`, text-only, no error.

**Acceptance:** ✅ met (live test + contract doc).

---

## 6. STT — ✅ BUILT as option B (browser speech recognition)

**Current:** the test page turns speech into editable text in the browser and sends it with `transcriptSource: "voice"`. Not tried with a real microphone yet. `POST /:id/transcribe` returns 501 with a message pointing at browser STT. Deepgram STT exists on Produck (`deepgram:post:/v1/listen`, `auth: instant`) but is **URL-only** — needs audio hosted at a URI.

**The two paths considered (B chosen: no tunnel and no audio hosting):**
- **A. Deepgram upload hop:** browser records → `POST /:id/transcribe` → backend writes temp file + serves it statically → tunnel (ngrok/cloudflared) public URL → Produck Deepgram `{ url }` → transcript. ~1–2 hrs backend. **Needs a tunnel running during the demo** (no storage bucket available).
- **B. Browser STT:** Web Speech API in the frontend; editable transcript → `POST /:id/answers { text }`. **0 backend work.** PRD's documented fallback.

**Acceptance (either):** founder can answer by voice or type; transcript editable; STT failure → prompt to type; STT never blocks the session.

---

## 7. Frontend — ✅ BUILT

- **Page:** `/hotseat/live` in `frontend/`, opened by "Take the seat" on `/hotseat`. The investor is called Dot. Dot speaks, the words appear as they are spoken, and the founder answers by voice or by typing. About 3.5 seconds of silence ends a spoken answer; if it stops in the middle of a sentence, Dot first asks "Is that everything?" (rules in `frontend/src/lib/turnTaking.ts`). It ends with a scorecard.
- **Secret key:** the page calls `/api/hotseat` on its own site. A Cloudflare Worker (`frontend/worker/index.ts`) adds the key and passes the request to the backend, so the key never reaches a browser. `npm run dev` does the same on your computer.
- **Startup:** the founder's own when opened from their report (`/hotseat/live?run=…`), otherwise the bundled sample, Kettle Clinic. Only the browser that started an evaluation can open it: see "Who can open a report" in [hotseat-deploy.md](hotseat-deploy.md).
- **Basic test page:** still at `npm run hot-seat:server`.

---

## 8. Already done (do not rebuild)

- Typed interview core: types, topic picker (cap 5, PRD order, dedupe, headline fallback), question writer (template + LLM + grounded guard), answer judge (fake + LLM), scoring, top-3 fixes, up to 3 follow-ups per topic (stops when the answer is good enough or the founder doesn't know), a reaction before each question, best-answer-per-topic scoring, base-question cap at 3, stop-anytime, persistence.
- Routes behind the secret key; run-as-input; session self-contained (topics + hints persisted).
- Produck client: lazy key, allowlist (`deepgram:post:/v1/speak`, `deepgram:post:/v1/listen`, `github:get:/repos/{owner}/{repo}`), `route_id` snake_case mapping, 30s timeout, call cap.
- Deepgram TTS — live. GitHub fact-check — live. LLM path — live, grounded.
- **102/102 tests, typecheck clean.**
- Frontend contract doc.
- ElevenLabs removed (Produck 503 — documented).

---

## 9. Out of scope

- Investment advice / raise prediction.
- Imitating a real investor's name/voice/face.
- Judging accent, emotion, personality.
- Video avatars, phone calls, team interviews.
- Replay/score-over-time, investor styles, mentor comments (later).
- Automatic chaining after Underlay (rejected — §2).

---

## 10. Open questions

- [x] STT: browser (B), so no tunnel is needed.
- [x] Hot-Seat is part of the main API server and saves interviews in MongoDB (`hot_seat_interviews`). `npm run hot-seat:server` still runs it alone, with files.
- [x] The speaking page is built (§7).
- [x] Gemini keys confirmed working (`GEMINI_KEY_1..N`) — yes, rehearsal proved it.

---

## 11. Remaining work, in order

| # | Item | Blocked by |
|---|---|---|
| 1 | Try voice answers with a real microphone | none |
| 2 | Put it online ([steps](hotseat-deploy.md)) | choosing where the backend runs |
| 3 | Interviews on visitors' own reports | the orchestrator being connected to the website, and logins |

---

**Status one-liner:** Backend works for any valid Underlay run; the website page works on the sample startup; a real microphone test and going online remain.