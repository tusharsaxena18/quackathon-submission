// Who may open an evaluation. There are no accounts, so the browser that started one gets a signed cookie for it, which
// scripts on the page can't read. Without that cookie an evaluation can't be opened, even by someone who has its ID.

export const RUN_ID = /^orc_\d{8}T\d{6}Z_[0-9a-f]+$/;
const KEEP_SECONDS = 30 * 24 * 60 * 60;

const cookieName = (runId: string): string => `underlay_${runId}`;

function signingKey(secret: string, use: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use]);
}

/** Named for its purpose, so a signature made for anything else with the same secret is never valid here. */
const message = (runId: string) => new TextEncoder().encode(`open-evaluation:${runId}`);

export async function grantAccess(runId: string, secret: string, secure: boolean): Promise<string> {
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(secret, 'sign'), message(runId)));
  const value = Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${cookieName(runId)}=${value}; Path=/api; Max-Age=${KEEP_SECONDS}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export async function hasAccess(request: Request, runId: string, secret: string): Promise<boolean> {
  if (!RUN_ID.test(runId)) return false;
  const prefix = `${cookieName(runId)}=`;
  const cookie = (request.headers.get('cookie') ?? '').split(/;\s*/).find((part) => part.startsWith(prefix));
  const value = cookie?.slice(prefix.length) ?? '';
  if (!/^[0-9a-f]{64}$/.test(value)) return false;
  const signature = Uint8Array.from(value.match(/../g)!, (hex) => parseInt(hex, 16));
  return crypto.subtle.verify('HMAC', await signingKey(secret, 'verify'), signature, message(runId));
}
