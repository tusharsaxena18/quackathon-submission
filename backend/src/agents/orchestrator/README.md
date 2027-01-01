# Orchestrator

Picks the agents a request needs, runs them in stages, and returns one combined report. The design and its reasons are in [docs/orchestrate.md](../../../docs/orchestrate.md).

## Run it

```bash
npm run orchestrate -- --dry-run request.json               # show the plan, call no agent
npm run orchestrate -- request.json                         # run it
npm run orchestrate -- --agents founder_dna request.json    # only these agents
npm run orchestrate -- --json request.json > report.json    # progress still prints to the terminal
```

A request:

```json
{
  "question": "Are the founders credible?",
  "agents": ["founder_dna"],
  "profile": {
    "startup_name": "Acme",
    "default_source": "founder input form",
    "sources": { "founders": "pitch deck, slide 4" },
    "website_url": "https://acme.com",
    "founders": [{ "claimed_name": "Asha Rao", "claimed_role": "CEO", "claimed_background": "Ex-Stripe engineer" }]
  }
}
```

- Leave out `agents` to run every agent whose facts are in the profile. The dry run lists what is missing for the others.
- All profile fields are in `CompanyProfileSchema` in [src/types/orchestrator.ts](../../types/orchestrator.ts).
- Each run is saved in `.orchestrator/runs/<run_id>/`, which git ignores.

## Use it from code

```typescript
import { getRun, planRun, runOrchestrator } from "./agents/orchestrator/orchestratorAgent";

const report = await runOrchestrator(request, { onProgress: (event) => console.log(event.type) });
```

It throws `InvalidRequestError` for a bad request. An agent that fails is part of the report instead.

`deck_path` and `financial_files` are read from this machine's disk. An API must never copy them from a request body: accept an upload and set the path itself.

## Add an agent

1. **Name it.** Add the name to `AGENT_NAMES` in `src/types/orchestrator.ts`. The type checker then points to the places that need the new agent.
2. **Add its facts.** If it needs a company fact the profile lacks, add an optional field to `CompanyProfileSchema`.
3. **Write the adapter** in `adapters/<agent>.ts` with `createAdapter`, and list it in `adapters/index.ts`:
   - `schema`: the agent's own input schema.
   - `buildInput`: maps the profile to that input. Use `need()` for required facts, and never fill a gap with a guess.
   - `run`: calls the agent.
   - `toResult`: maps its output to `AgentResult`. Every finding names a source, anything unchecked goes in `not_verified`, and `confidence` is `null` if the agent has none.
4. **Add a row to `pipeline.ts`:** stage, dependencies, required facts, retries, time limit, services and the reason for its stage.
   - Same stage as other agents: it runs in parallel with them, so it must not need their output or write to the same files.
   - Needs another agent's output: put it in a later stage, list the agent in `depends_on`, and pass the value through `handoff`.
5. **Test it:** add its input and output to `src/tests/orchestrator/adapters.test.ts`, run `npm run test:orchestrator`, then try `--dry-run`.

The graph does not change: it reads the stages from the table.
