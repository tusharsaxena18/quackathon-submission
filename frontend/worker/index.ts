// Runs on Cloudflare beside the static site: serves the pages, and passes evaluation and interview requests to the backend.
import { errorResponse, type ProxyTarget } from '../src/server/backend';
import { EVALUATION_PREFIX, proxyEvaluation } from '../src/server/evaluationProxy';
import { isStart, PROXY_PREFIX, proxyHotSeat } from '../src/server/hotSeatProxy';

interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Set in Cloudflare, never in this repository. */
  BACKEND_URL?: string;
  API_SECRET_KEY?: string;
  VISITOR_LIMIT: RateLimit;
  START_LIMIT: RateLimit;
  ALL_STARTS_LIMIT: RateLimit;
  EVALUATION_LIMIT: RateLimit;
  ALL_EVALUATIONS_LIMIT: RateLimit;
}

const under = (pathname: string, prefix: string): boolean => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The costly requests are also limited for everyone together: the AI's free quota is shared. */
async function overLimit(request: Request, env: Env, evaluating: boolean): Promise<boolean> {
  const visitor = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const checks = [env.VISITOR_LIMIT.limit({ key: visitor })];
  if (evaluating && request.method === 'POST') checks.push(env.EVALUATION_LIMIT.limit({ key: visitor }), env.ALL_EVALUATIONS_LIMIT.limit({ key: 'all' }));
  if (isStart(request)) checks.push(env.START_LIMIT.limit({ key: visitor }), env.ALL_STARTS_LIMIT.limit({ key: 'all' }));
  return (await Promise.all(checks)).some((check) => !check.success);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const evaluating = under(pathname, EVALUATION_PREFIX);
    if (!evaluating && !under(pathname, PROXY_PREFIX)) return env.ASSETS.fetch(request);
    if (!env.BACKEND_URL || !env.API_SECRET_KEY) return errorResponse(503, 'This part of the site isn’t connected yet.');
    if (await overLimit(request, env, evaluating)) return errorResponse(429, 'We’re busy right now. Wait a minute, then try again.');
    const target: ProxyTarget = { backendUrl: env.BACKEND_URL, apiKey: env.API_SECRET_KEY };
    return evaluating ? proxyEvaluation(request, target) : proxyHotSeat(request, target);
  },
};
