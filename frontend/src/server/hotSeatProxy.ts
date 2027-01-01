// Passes interview requests from the website to the backend.
import { hasAccess } from './access';
import { callBackend, errorResponse, fromOtherSite, readObject, type ProxyTarget } from './backend';

export const PROXY_PREFIX = '/api/hotseat';

/** The bundled sample startup, open to everyone. */
const SAMPLE_RUN_ID = 'orc_20261230T000000Z_abc123';
const DIFFICULTIES = ['friendly', 'realistic', 'tough'];
/** An answer is at most 5,000 characters. */
const MAX_BODY_CHARS = 25_000;
/** Above the slowest step, making the speech. */
const TIMEOUT_MS = 60_000;
const TROUBLE = { unreachable: 'The interviewer can’t be reached right now.', unavailable: 'The interviewer isn’t available right now.' };

const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** Everything else on the backend stays out of reach. */
const ALLOWED: [method: string, path: RegExp][] = [
  ['POST', /^$/],
  ['POST', new RegExp(`^/${ID}/(answers|stop)$`)],
  ['GET', new RegExp(`^/${ID}(/(introduction|reaction|question)-audio|/phrases/[a-z-]{1,30})?$`)],
];

export const isStart = (request: Request): boolean =>
  request.method === 'POST' && new URL(request.url).pathname === PROXY_PREFIX;

export async function proxyHotSeat(request: Request, target: ProxyTarget): Promise<Response> {
  const path = new URL(request.url).pathname.slice(PROXY_PREFIX.length);
  if (!ALLOWED.some(([method, pattern]) => method === request.method && pattern.test(path))) return errorResponse(404, 'No such endpoint.');
  if (fromOtherSite(request)) return errorResponse(403, 'This request did not come from the website.');

  let body: string | undefined;
  if (request.method === 'POST') {
    const sent = await readObject(request, MAX_BODY_CHARS);
    if (!sent) return errorResponse(400, 'The request is not valid or is too long.');
    if (isStart(request)) {
      const runId = sent.runId === undefined ? SAMPLE_RUN_ID : String(sent.runId);
      if (runId !== SAMPLE_RUN_ID && !(await hasAccess(request, runId, target.apiKey))) {
        return errorResponse(404, 'This evaluation can’t be opened here. It only opens in the browser that started it.');
      }
      const difficulty = DIFFICULTIES.includes(String(sent.difficulty)) ? sent.difficulty : 'realistic';
      // The speech is fetched separately, so the text never waits for it.
      body = JSON.stringify({ runId, difficulty, includeAudio: false });
    } else body = JSON.stringify({ text: sent.text, transcriptSource: sent.transcriptSource, includeAudio: false });
  }
  return callBackend(target, `/interviews${path}`, { method: request.method, body, timeoutMs: TIMEOUT_MS }, TROUBLE);
}
