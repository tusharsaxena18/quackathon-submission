import assert from "node:assert/strict";
import test from "node:test";
import { compareStars } from "../../services/produck/githubCheck";

test("compareStars: exact match", () => {
  assert.equal(compareStars(5000, 5000), "matches");
});

test("compareStars: within 10% tolerance", () => {
  assert.equal(compareStars(5000, 4900), "matches");
  assert.equal(compareStars(5000, 5200), "matches");
});

test("compareStars: beyond tolerance contradicts", () => {
  assert.equal(compareStars(5000, 4000), "contradicts");
  assert.equal(compareStars(500, 1000), "contradicts");
});

test("compareStars: small counts use floor of 10", () => {
  assert.equal(compareStars(5, 5), "matches");
  assert.equal(compareStars(5, 20), "contradicts");
});