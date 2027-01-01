// Development only: where the local backend is, and its key. The published site uses worker/index.ts instead.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { errorResponse, type ProxyTarget } from './backend';

const ENV_FILES = ['../backend/.env', '../.env'];

/** Takes the two settings it needs from the backend's own .env, so the key is not copied anywhere. */
function readSettings(): { key?: string; port?: string } {
  for (const name of ENV_FILES) {
    const file = join(process.cwd(), name);
    if (!existsSync(file)) continue;
    const env = parseEnv(readFileSync(file, 'utf8'));
    if (env.API_SECRET_KEY) return { key: env.API_SECRET_KEY, port: env.PORT };
  }
  return { key: process.env.API_SECRET_KEY };
}

export const devHandler = (proxy: (request: Request, target: ProxyTarget) => Promise<Response>) => async (request: Request): Promise<Response> => {
  const { key, port } = readSettings();
  if (!key) return errorResponse(500, 'API_SECRET_KEY was not found in backend/.env.');
  return proxy(request, { backendUrl: process.env.DEV_BACKEND_URL ?? `http://127.0.0.1:${port || 5050}`, apiKey: key });
};
