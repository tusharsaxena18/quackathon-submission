export interface GithubClaim {
  owner: string;
  repo: string;
  kind: "stars";
  claimed: number;
}

const REPO_URL_RE = /github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i;
// Both parts need a letter, so "24/7" is not read as a repository.
const REPO_RE = /(?<![\w./-])((?=[\w.-]*[A-Za-z])[\w.-]+)\/((?=[\w.-]*[A-Za-z])[\w.-]+)/;
const STARS_RE = /(\d[\d,]*(?:\.\d+)?)\s*(k)?\+?\s*(?:github\s+)?(?:stars?|stargazers?)\b/i;

function parseNumber(raw: string, suffix?: string): number {
  const n = Number(raw.replace(/,/g, ""));
  if (suffix && /k/i.test(suffix)) return Math.round(n * 1000);
  return n;
}

function cleanRepoPart(part: string): string {
  // Strip trailing sentence punctuation and any leading/trailing dots.
  return part.replace(/[.,;:!?)]+$/, "").replace(/^\.+/, "");
}

export function extractGithubStarClaim(text: string): GithubClaim | null {
  const repoMatch = REPO_URL_RE.exec(text) ?? REPO_RE.exec(text);
  if (!repoMatch) return null;
  const owner = cleanRepoPart(repoMatch[1]!);
  const repo = cleanRepoPart(repoMatch[2]!);

  if (!owner || !repo) return null;

  const starsMatch = STARS_RE.exec(text);
  if (!starsMatch) return null;

  const claimed = parseNumber(starsMatch[1]!, starsMatch[2]);
  if (!Number.isFinite(claimed)) return null;

  return { owner, repo, kind: "stars", claimed };
}