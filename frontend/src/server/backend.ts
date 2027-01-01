// What every proxied request shares. The website passes requests to the backend and adds the secret key on the way, so
// that no browser ever sees it. Used by the Cloudflare Worker on the live site and by the development server.

export interface ProxyTarget {
  backendUrl: string;
  apiKey: string;
}

/** What visitors are told when the backend itself is the problem. */
export interface Trouble {
  unreachable: string;
  unavailable: string;
}

export const errorResponse = (status: number, error: string): Response =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

/** Only this website's own pages may start work that costs AI calls. */
export function fromOtherSite(request: Request): boolean {
  const origin = request.headers.get('origin');
  // Browsers always send an origin with a POST.
  if (origin === null) return request.method === 'POST';
  return !URL.canParse(origin) || new URL(origin).host !== new URL(request.url).host;
}

/** The request's JSON object, or null when it is too long or not one. */
export async function readObject(request: Request, maxChars: number): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > maxChars) return null;
  try {
    const parsed: unknown = JSON.parse(text || '{}');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The evaluation API wraps its errors as { error: { message, issues } }; the pages expect { error: "text" }. */
async function flatError(response: Response): Promise<Response> {
  const body = (await response.json().catch(() => null)) as { error?: string | { message?: string } } | null;
  const error = typeof body?.error === 'string' ? body.error : body?.error?.message;
  return errorResponse(response.status, error ?? 'Something went wrong. Please try again.');
}

export async function callBackend(
  target: ProxyTarget,
  path: string,
  init: { method: string; body?: string | ArrayBuffer; type?: string; timeoutMs: number },
  trouble: Trouble,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${target.backendUrl.replace(/\/+$/, '')}/api${path}`, {
      method: init.method,
      headers: { Authorization: `Bearer ${target.apiKey}`, 'Content-Type': init.type ?? 'application/json' },
      body: init.body,
      signal: AbortSignal.timeout(init.timeoutMs),
    });
  } catch {
    return errorResponse(502, trouble.unreachable);
  }
  // A wrong key is this site's own set-up problem; its details are not the visitor's business.
  if (response.status === 401 || response.status >= 500) return errorResponse(502, trouble.unavailable);
  if (!response.ok) return flatError(response);
  return new Response(response.body, {
    status: response.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
