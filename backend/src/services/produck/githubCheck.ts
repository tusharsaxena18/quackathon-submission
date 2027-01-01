import { getProduck, type ProduckClient } from "./client";
import type { LiveCheck } from "../../agents/hot-seat/types";
import type { GithubClaim } from "../../agents/hot-seat/claimExtractor";

const GITHUB_ROUTE_ID = "github:get:/repos/{owner}/{repo}";

export interface RepoMeta {
  stargazers_count: number;
  created_at?: string;
  pushed_at?: string;
  description?: string | null;
}

/** Pure comparison: does `actual` fall within 10% (min 10) of `claimed`? */
export function compareStars(claimed: number, actual: number): "matches" | "contradicts" {
  const tolerance = Math.max(10, Math.round(claimed * 0.1));
  return Math.abs(actual - claimed) <= tolerance ? "matches" : "contradicts";
}

/** Calls GitHub GET /repos/{owner}/{repo} through Produck. Returns null on failure. */
export async function fetchRepoMeta(owner: string, repo: string, client?: ProduckClient): Promise<RepoMeta | null> {
  try {
    const res = await (client ?? getProduck()).call({
      routeId: GITHUB_ROUTE_ID,
      path_params: { owner, repo },
    });
    if (!res.ok) return null;
    const outer = res.body as any;
    const inner = outer?.body ?? outer;
    if (!inner || typeof inner !== "object") return null;
    if (typeof inner.stargazers_count !== "number") return null;
    return inner as RepoMeta;
  } catch {
    return null;
  }
}

/** Verifies a claimed star count against live repo metadata. Always returns a LiveCheck. */
export async function verifyStarClaim(claim: GithubClaim, client?: ProduckClient): Promise<LiveCheck> {
  const meta = await fetchRepoMeta(claim.owner, claim.repo, client);
  if (!meta) {
    return {
      verdict: "not_verified",
      evidence: `Could not fetch ${claim.owner}/${claim.repo} from GitHub`,
      provider: "github",
      routeId: GITHUB_ROUTE_ID,
    };
  }

  const actual = meta.stargazers_count;
  const verdict = compareStars(claim.claimed, actual);

  return {
    verdict,
    evidence: `Claimed ${claim.claimed} stars; GitHub shows ${actual} stars for ${claim.owner}/${claim.repo}`,
    provider: "github",
    routeId: GITHUB_ROUTE_ID,
  };
}