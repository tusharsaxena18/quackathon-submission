# Orchestrator API

**Status:** built and tested on 31 December 2026, including real runs through the API with a PDF: Financial Forensics alone (56 seconds), and with a quick AI Visibility audit and the Advisor (53 seconds). A run with all seven agents through the API has not been done yet.

This API lets our own server start an evaluation, follow its progress and read the report. The orchestrator itself is described in [orchestrate.md](orchestrate.md).

## Using it

1. Create a key with `openssl rand -hex 32` and set it as `API_SECRET_KEY` in `.env`. The server does not start without one.
2. Start MongoDB with `docker compose up -d mongodb`, then the server with `npx ts-node src/server.ts`. The address below uses the default port; `PORT` changes it.
3. Upload, check, start, then ask every 5-10 seconds until `state` is `finished` or `interrupted`:

```bash
API=http://localhost:5050/api
AUTH="Authorization: Bearer $API_SECRET_KEY"   # set this variable in your shell first

curl -H "$AUTH" -H "Content-Type: application/pdf" --data-binary @pitch_deck.pdf $API/uploads
curl -H "$AUTH" -H "Content-Type: application/json" -d @request.json $API/evaluations/plan
curl -H "$AUTH" -H "Content-Type: application/json" -d @request.json $API/evaluations
curl -H "$AUTH" $API/evaluations/<run_id>
```

`request.json` is described in "Starting an evaluation". Call `/evaluations/plan` first: it names the facts each agent still needs, and costs nothing.

**For the frontend:** the browser talks to our own server, and only that server calls this API. The key must never reach the browser.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Storage | MongoDB, through the app's existing connection | The project already uses it, and hosted servers can lose local files |
| Access | One secret key, known only to our own server | Simple to start with. A key in website code could be copied, so browsers never call this API directly |
| Waiting | Start a run, then ask for its status | A run takes minutes, longer than a web request should stay open |
| Uploads | One PDF per request, sent as the raw request body | Express can do this already, so there is no new package |
| Runs at once | One, with up to 5 waiting | Every run shares the same free Gemini, Apify and search allowance |

## How it works

```mermaid
sequenceDiagram
    participant S as Our server
    participant A as API
    participant M as MongoDB
    participant O as Orchestrator
    S->>A: POST /uploads (PDF)
    A-->>S: upload_id
    S->>A: POST /evaluations (facts, upload_id)
    A->>M: Save the run as queued
    A-->>S: 202, run_id
    A->>O: Run when its turn comes
    O->>M: Save each agent's result
    S->>A: GET /evaluations/:run_id
    A-->>S: running, 3 of 7 agents finished
    O->>M: Save the report
    S->>A: GET /evaluations/:run_id
    A-->>S: finished, with the report
```

## Endpoints

All paths start with `/api`. **Every one of them needs `Authorization: Bearer <key>`**, including `/health` and the existing `/ai-visibility` routes.

| Endpoint | What it does | Success |
|---|---|---|
| `POST /uploads` | Takes one PDF of up to 14 MB (`Content-Type: application/pdf`). In larger files the agents cannot read charts and images | `201` with `upload_id` |
| `POST /uploads/:upload_id/facts` | Reads the company's facts from the deck, for the founder to check. Each has its page and a quote found in the deck; what the deck doesn't say is left out. Takes about 5 to 30 seconds, longer for decks made of pictures | `200` with `facts`, `competitors`, `founders` and `problem` |
| `POST /evaluations/plan` | Shows which agents would run and which facts are missing. Runs no agent | `200` with the plan |
| `POST /evaluations` | Checks the request, saves it and queues it | `202` with `run_id` |
| `GET /evaluations/:run_id` | Status, progress and, once finished, the report | `200` |
| `DELETE /evaluations/:run_id` | Deletes a finished run and its uploads | `204` |
| `GET /health` | Says whether the server is up | `200` |

### Starting an evaluation

The body is the orchestrator's own request, except that files are named by `upload_id`:

```json
{
  "question": "Is this startup ready for investment?",
  "deck_upload_id": "upl_3f9c...",
  "financial_upload_ids": ["upl_81ab..."],
  "profile": {
    "startup_name": "Acme",
    "default_source": "founder input form",
    "website_url": "https://acme.com",
    "stage": "seed"
  }
}
```

`deck_path` and `financial_files` are refused, so a caller can never name a file on the server.

### Reading an evaluation

```json
{
  "run_id": "orc_20270104T101500Z_a1b2c3",
  "state": "running",
  "created_at": "2027-01-04T10:15:00Z",
  "progress": { "finished": 3, "total": 7, "running": ["market_intelligence"] },
  "report": null
}
```

`state` says where the run is. The report's own `status` (`success`, `partial` or `failed`) says how well it went.

| State | Meaning |
|---|---|
| `queued` | Waiting for its turn |
| `running` | Agents are working |
| `finished` | The report is ready |
| `interrupted` | The server stopped, or the run broke, before the report. Start a new one |

The response never includes server file paths, agent inputs or raw agent output.

### Errors

Errors use the shape the AI Visibility routes already use: `{ "error": { "code", "message", "issues" } }`.

| Status | When |
|---|---|
| `400` | Invalid facts, an unknown `upload_id`, or a file that is not a PDF |
| `401` | Missing or wrong key |
| `404` | No such run |
| `409` | Deleting a run that has not finished |
| `413` | File or request too large |
| `429` | Five runs are already waiting |
| `500` | Anything unexpected. Details are logged, not returned |

## Security

**Two older problems were fixed before the routes went in.** They did little harm from the command line, where the user owns the machine, but an API caller could have used them.

1. **Deck text can open a file.** Business Model received the deck path and the deck text through one field, and treated anything ending in `.pdf` as a path. A caller could have sent `/some/private/file.pdf` as deck text. *Fix:* the adapter now says explicitly whether it is passing a path or text.
2. **Internal addresses can be fetched.** The guard on website addresses missed some internal ones, such as `[::ffff:127.0.0.1]`, `[fd00::1]` and public names that point to `127.0.0.1`. Redirects were followed without a second check. MongoDB and SearXNG run without passwords on such addresses. *Fix:* one shared guard that checks the resolved address, repeated for every redirect. One gap remains: a DNS server that changes its answer between the check and the fetch. A deployed server should also block outgoing traffic to internal networks.

Also:

- The key is compared in constant time. Without a key configured, the server refuses to start, so it can never run open by accident.
- Uploads are checked for a PDF header, saved under a random name we choose, and kept outside any public folder.
- Keys and tokens are removed from everything saved, as they are now.
- The deployed server must use HTTPS and a MongoDB with a password.

## Storage

| Collection | Contents |
|---|---|
| `orchestrator_runs` | One record per run: state, request details, plan, timings and report. Progress is kept in memory while a run is going, and saved when it ends |
| `orchestrator_agent_runs` | One record per agent per run, because MongoDB limits a record to 16 MB |
| `orchestrator_traces` | The step-by-step log of Business Model, Market Intelligence, Founder DNA and Financial Forensics, one record per agent attempt |
| `ai_visibility_*` | AI Visibility audits and advisor plans, in the same collections the `/ai-visibility` routes use, so those routes can read what a run saved |
| `orchestrator_uploads` | Upload ID, size, date and when the file may be deleted. The PDF itself stays on disk |

How long things are kept:

- **PDFs:** deleted 30 minutes after their run ends. Not at once, because an agent that timed out may still be reading them. Uploads no run used are deleted after 24 hours.
- **Runs:** kept until deleted through the API. That also deletes their traces, audits and plans, including plans made later from those audits. An agent that timed out cannot save anything once its run is deleted.
- **Text taken from decks:** `.cache/` on the server keeps a copy, so the same PDF is not sent to Gemini twice. `DELETE` does not remove it yet (see "Decided"). API runs write nothing to `.traces/`.

## Files

| File | Contents |
|---|---|
| `src/routes/evaluationRoutes.ts` | The endpoints. Thin: checks the request and calls the service |
| `src/routes/requireApiKey.ts`, `errors.ts` | The key check, and the shared error format |
| `src/services/evaluations/evaluationService.ts` | Queue, starting runs, progress, and clean-up after a restart |
| `src/services/evaluations/uploadStore.ts` | Saving, finding and deleting PDFs |
| `src/services/persistence/mongoRunStore.ts` | MongoDB version of the existing run store |
| `src/services/persistence/mongoAgentStorage.ts` | Saves the agents' traces, audits and plans in MongoDB, linked to their run |
| `src/services/search/urlSafety.ts` | The shared address guard |
| `src/types/evaluations.ts` | Request and response types |
| `src/tests/evaluations/` | Tests |

Changes to existing files:

- `runOrchestrator` accepts a `run_id`, so the caller can have the ID before the run starts, and the stores its agents save to.
- The Business Model adapter and its document reader, for security problem 1.
- Both page fetchers use the shared guard, for security problem 2.
- `mainRoutes.ts` and `server.ts` mount the routes and fix `/health`.
- `.env.example` gains `API_SECRET_KEY`, `package.json` gains `test:api`, and `.gitignore` gains `.uploads/`.

The command line keeps saving to local files.

## When things go wrong

| Problem | What happens |
|---|---|
| The server restarts during a run | On start-up, queued and running runs become `interrupted`. They are not restarted, because that would spend the free allowance twice |
| MongoDB is down when a run is requested | The request fails. Nothing starts that could not be saved |
| MongoDB fails during a run | The report is saved again a few times. If that fails, the run becomes `interrupted` once the database is back |
| An agent fails or times out | As today: the report is `partial` and names the agent |

## Tests

- **Routes, with fake agents:** every endpoint, every error status, and no access without the key.
- **Security:** deck text ending in `.pdf` is never opened, `deck_path` is refused, internal addresses and redirects to them are blocked, and a file that is not a PDF is refused.
- **Queue:** one run at a time, the sixth waiting run gets `429`, and a restart marks runs `interrupted`.
- **Storage:** the MongoDB store behaves like the file store, checked against the MongoDB in Docker.
- **One real run** through the API with a PDF.
- All existing suites still pass.

## Decided

- Every route needs the key, without exception. A hosting service that checks `/health` must be set up to send it.
- Deleting a run will also remove the text copies in `.cache/`. This is a follow-up, not built yet.
- `API_SECRET_KEY` is a new environment setting.

## Not in this version

- User accounts and per-user access. With one key, whoever holds it can read every run.
- Cancelling a run. Agents cannot be stopped midway today.
- Several servers at once. The queue lives in one server's memory.
- Live updates pushed to the browser. Asking every 5-10 seconds is enough for runs that take minutes.
