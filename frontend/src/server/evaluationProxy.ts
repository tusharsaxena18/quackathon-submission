// Passes a visitor's deck and evaluation requests from the website to the backend.
import { grantAccess, hasAccess } from './access';
import { callBackend, errorResponse, fromOtherSite, readObject, type ProxyTarget } from './backend';

export const EVALUATION_PREFIX = '/api/evaluations';

/** The same limit as the backend's: in larger files the agents can't see charts and images. */
const MAX_DECK_BYTES = 14 * 1024 * 1024;
const MAX_BODY_CHARS = 50_000;
const UPLOAD_ID = /^upl_[0-9a-f]{32}$/;
const TROUBLE = {
  unreachable: 'The evaluation service can’t be reached right now. Try again in a minute.',
  unavailable: 'The evaluation service isn’t available right now. Try again in a minute.',
};
const TOO_LARGE = 'This PDF is larger than 14 MB. Export a smaller version and try again.';

async function upload(request: Request, target: ProxyTarget): Promise<Response> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_DECK_BYTES) return errorResponse(413, TOO_LARGE);
  const deck = await request.arrayBuffer();
  if (deck.byteLength > MAX_DECK_BYTES) return errorResponse(413, TOO_LARGE);
  if (new TextDecoder('latin1').decode(deck.slice(0, 5)) !== '%PDF-') return errorResponse(400, 'This file isn’t a PDF. Export your deck as a PDF and try again.');
  return callBackend(target, '/uploads', { method: 'POST', body: deck, type: 'application/pdf', timeoutMs: 60_000 }, TROUBLE);
}

async function start(request: Request, target: ProxyTarget): Promise<Response> {
  const body = await readObject(request, MAX_BODY_CHARS);
  if (!body || typeof body.profile !== 'object' || body.profile === null || !UPLOAD_ID.test(String(body.uploadId))) {
    return errorResponse(400, 'The request is not valid or is too long.');
  }
  // Only these parts are passed on. The backend checks every fact in the profile.
  const wanted = { profile: { ...body.profile, default_source: 'founder input form' }, deck_upload_id: body.uploadId, audit_mode: 'quick' };
  const response = await callBackend(target, '/evaluations', { method: 'POST', body: JSON.stringify(wanted), timeoutMs: 30_000 }, TROUBLE);
  if (!response.ok) return response;
  const started = (await response.json()) as { run_id: string };
  const cookie = await grantAccess(started.run_id, target.apiKey, new URL(request.url).protocol === 'https:');
  return Response.json({ run_id: started.run_id }, { status: 202, headers: { 'Cache-Control': 'no-store', 'Set-Cookie': cookie } });
}

export async function proxyEvaluation(request: Request, target: ProxyTarget): Promise<Response> {
  if (fromOtherSite(request)) return errorResponse(403, 'This request did not come from the website.');
  const [first = '', second = '', ...rest] = new URL(request.url).pathname.slice(EVALUATION_PREFIX.length).split('/').filter(Boolean);

  if (rest.length === 0 && request.method === 'POST') {
    if (!first) return start(request, target);
    if (first === 'deck' && !second) return upload(request, target);
    // An upload's ID is long and random, and only its uploader is told it, so it needs no cookie.
    if (UPLOAD_ID.test(first) && second === 'facts') {
      return callBackend(target, `/uploads/${first}/facts`, { method: 'POST', timeoutMs: 95_000 }, TROUBLE);
    }
  }
  if (rest.length === 0 && request.method === 'GET' && first && !second) {
    if (!(await hasAccess(request, first, target.apiKey))) {
      return errorResponse(404, 'This evaluation can’t be opened here. It only opens in the browser that started it.');
    }
    return callBackend(target, `/evaluations/${first}`, { method: 'GET', timeoutMs: 30_000 }, TROUBLE);
  }
  return errorResponse(404, 'No such endpoint.');
}
