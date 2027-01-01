import type { Server } from "node:http";
import { createHotSeatApp, type HotSeatAppOptions } from "../../agents/hot-seat/server";

export const TEST_KEY = "test-key-".padEnd(40, "x");

export interface TestServer {
  baseUrl: string;
  /** fetch with the API key. */
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  close: () => void;
}

/** No network calls: template questions, no scores, no speech and no GitHub check. */
export async function startOfflineServer(options: Partial<HotSeatAppOptions> = {}): Promise<TestServer> {
  const app = createHotSeatApp({ apiKey: TEST_KEY, useLlm: false, useTts: false, liveCheck: false, ...options });
  const server = await new Promise<Server>((resolve) => {
    const s: Server = app.listen(0, () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    baseUrl: `http://localhost:${address.port}`,
    fetch: (url, init = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${TEST_KEY}`);
      return globalThis.fetch(url, { ...init, headers });
    },
    close: () => server.close(),
  };
}
