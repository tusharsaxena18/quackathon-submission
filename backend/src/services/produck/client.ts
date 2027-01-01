/**
 * Minimal Produck REST client.
 * - Bearer auth from PRODUCK_API_KEY, required only when a call is made
 * - Allowlist of route_ids (Produck /call takes `route_id`, snake_case)
 * - Per-call timeout
 * - Per-session call cap
 */

export interface ProduckCallResult {
  status: number;
  ok: boolean;
  body: unknown;
}

const BASE = process.env.PRODUCK_BASE_URL ?? "https://agentic.tryproduck.com/api/v1";

const ALLOWED_ROUTE_IDS = new Set<string>([
  "deepgram:post:/v1/listen",
  "deepgram:post:/v1/speak",
  "github:get:/repos/{owner}/{repo}",
]);

export function isAllowedRouteId(routeId: string): boolean {
  return ALLOWED_ROUTE_IDS.has(routeId);
}

export interface ProduckCallInput {
  routeId: string;
  path_params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
}

export class ProduckClient {
  private callsThisSession = 0;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxCallsPerSession: number;

  constructor(opts?: { apiKey?: string; timeoutMs?: number; maxCallsPerSession?: number }) {
    this.apiKey = opts?.apiKey ?? process.env.PRODUCK_API_KEY;
    this.timeoutMs = opts?.timeoutMs ?? 30_000;
    this.maxCallsPerSession = opts?.maxCallsPerSession ?? 20;
  }

  get calls(): number {
    return this.callsThisSession;
  }

  resetSessionCounter(): void {
    this.callsThisSession = 0;
  }

  private requireKey(): string {
    if (!this.apiKey) throw new Error("PRODUCK_API_KEY is not set");
    return this.apiKey;
  }

  private bumpOrThrow(): void {
    if (this.callsThisSession >= this.maxCallsPerSession) {
      throw new Error(`Produck call cap reached (${this.maxCallsPerSession})`);
    }
    this.callsThisSession += 1;
  }

  async search(query: string, provider?: string): Promise<unknown> {
    this.bumpOrThrow();
    return this.post("search", { query, ...(provider ? { provider } : {}) });
  }

  async call(input: ProduckCallInput): Promise<ProduckCallResult> {
    this.bumpOrThrow();
    if (!isAllowedRouteId(input.routeId)) {
      throw new Error(`Route not allowlisted: ${input.routeId}`);
    }
    // Produck /call wants snake_case `route_id`; we keep camelCase in TS and map here.
    const payload = {
      route_id: input.routeId,
      ...(input.path_params ? { path_params: input.path_params } : {}),
      ...(input.query ? { query: input.query } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
    };
    const res = await this.fetchWithTimeout(`${BASE}/call`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(payload),
    });
    const body = await safeJson(res);
    return { status: res.status, ok: res.ok, body };
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.requireKey()}`,
      "Content-Type": "application/json",
    };
  }

  private async post(endpoint: string, body: unknown): Promise<unknown> {
    const res = await this.fetchWithTimeout(`${BASE}/${endpoint}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    const parsed = await safeJson(res);
    if (!res.ok) {
      throw new Error(`Produck ${endpoint} failed (${res.status}): ${JSON.stringify(parsed)}`);
    }
    return parsed;
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}

async function safeJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

let _produck: ProduckClient | undefined;
export function getProduck(): ProduckClient {
  _produck ??= new ProduckClient();
  return _produck;
}