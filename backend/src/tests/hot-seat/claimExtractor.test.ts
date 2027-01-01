import assert from "node:assert/strict";
import test from "node:test";
import { extractGithubStarClaim } from "../../agents/hot-seat/claimExtractor";

test("extracts owner/repo + stars", () => {
  const c = extractGithubStarClaim("We have 5000 stars on acme/clinic-app.");
  assert.deepEqual(c, { owner: "acme", repo: "clinic-app", kind: "stars", claimed: 5000 });
});

test("extracts k-suffixed stars", () => {
  const c = extractGithubStarClaim("Our repo acme/app has 5k stars already");
  assert.equal(c?.claimed, 5000);
});

test("extracts from github.com URL", () => {
  const c = extractGithubStarClaim("See github.com/acme/app, it has 1,200 stars");
  assert.equal(c?.owner, "acme");
  assert.equal(c?.repo, "app");
  assert.equal(c?.claimed, 1200);
});

test("returns null when no star claim", () => {
  assert.equal(extractGithubStarClaim("We are growing fast on acme/app"), null);
});

test("returns null when no repo", () => {
  assert.equal(extractGithubStarClaim("We have 5k stars"), null);
});