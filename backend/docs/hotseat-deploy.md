# Putting evaluations and HotSeat online

Visitor's browser → website (Cloudflare) → backend → Gemini, Produck, MongoDB and the agents' other services.

A founder uploads a deck on the home page, checks what was read from it (`/check`), watches the agents and reads the report (`/evaluation?run=…`), then takes the hot seat about it (`/hotseat/live?run=…`). `/hotseat` itself still shows the sample startup, Kettle Clinic.

## Try it on your computer

1. `.env` belongs in `backend/`. It needs `API_SECRET_KEY`, the `GEMINI_KEY_…` values and `PRODUCK_API_KEY`.
2. In `backend/`: `docker compose up -d` (MongoDB and SearXNG), then `node --require ts-node/register src/server.ts`. `npm run hot-seat:server` is not enough: it has no evaluations.
3. In `frontend/`: `npm run dev`
4. Open `http://localhost:3000` in Chrome, add a PDF deck and press "Evaluate".

The website finds the backend on port 5050, or on `PORT` if `backend/.env` sets it.

## Put it online

1. **Database:** create a MongoDB that the internet can reach, such as MongoDB Atlas. The Docker one exists only on your computer.
2. **Backend:** run `backend/` on a host that keeps a Node server running and gives it an `https://` address. Cloudflare's static hosting can't run it.
   - Install: `npm ci` (include dev dependencies: the server starts through `ts-node`)
   - Start: `node --require ts-node/register src/server.ts`
   - Settings: `MONGO_URI`, `API_SECRET_KEY`, the `GEMINI_KEY_…` values and `PRODUCK_API_KEY`, plus the agents' own settings in `.env.example` (`SEARXNG_URL`, Apify, OpenPageRank). Most hosts set `PORT` themselves.
   - Uploaded decks are kept on the server's disk in `.uploads/` until 30 minutes after their evaluation ends, so the host needs a writable disk.
3. **Website,** in `frontend/`, with Wrangler 4.36 or later:
   - `npm run build`
   - `npx wrangler deploy`
   - `npx wrangler secret put BACKEND_URL` (the backend's address, without `/api`)
   - `npx wrangler secret put API_SECRET_KEY` (the same key as the backend)
4. Open `/hotseat` on the live site and press "Take the seat", then evaluate a deck from the home page. "This part of the site isn't connected yet" means a secret is missing. "Can't be reached" means the address is wrong or the backend is down. "Isn't available" usually means the two keys differ.

## Who can open a report

There are no accounts. The website gives the browser that starts an evaluation a signed cookie for it, which scripts can't read and which lasts 30 days (`frontend/src/server/access.ts`). Without that cookie, neither the report nor an interview about it opens, even for someone who knows the ID. So a report opens only in the browser that started it, and changing `API_SECRET_KEY` locks out all earlier ones.

## Limits

- **One evaluation runs at a time,** with up to 5 waiting. Each takes up to about 20 minutes.

- **Gemini's free quota is shared by all visitors.** Each answer uses about 2 calls. When it runs out, questions fall back to simpler wording and answers show as not scored.
- The website allows 3 new interviews a minute per visitor and 5 a minute in total. Uploading, reading and starting an evaluation are 3 requests; 9 a minute are allowed per visitor and 30 in total (`frontend/wrangler.jsonc`). Cloudflare can't limit per day.
- Spoken answers need a browser with speech recognition, such as Chrome, Edge or Safari. In others, visitors type.
- Free hosts often put an idle server to sleep, so the first interview after a quiet spell can start slowly.
