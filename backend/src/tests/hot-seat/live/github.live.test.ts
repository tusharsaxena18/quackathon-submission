import assert from "node:assert/strict";
import test from "node:test";
import { verifyStarClaim } from "../../../services/produck/githubCheck";

// Run manually with a real key:
//   PRODUCK_API_KEY=... node --require dotenv/config --require ts-node/register --test src/tests/hot-seat/live/github.live.test.ts
test("live: verifies a GitHub star claim against a public repo", async () => {
  // torvalds/linux is public and has a stable-ish star count; we just assert the check ran.
  const res = await verifyStarClaim({ owner: "octocat", repo: "Hello-World", kind: "stars", claimed: 1 });
  assert.ok(["matches", "contradicts", "not_verified"].includes(res.verdict));
  assert.ok(res.evidence.length > 0);
});