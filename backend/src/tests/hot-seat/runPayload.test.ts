import assert from "node:assert/strict";
import test from "node:test";
import { parseRunPayload } from "../../agents/hot-seat/runInput";
import { loadDryRun } from "../../agents/hot-seat/runLoader";

test("valid Underlay run JSON is accepted", () => {
  const run = loadDryRun();
  const parsed = parseRunPayload(run);
  assert.equal(parsed.run_id, run.run_id);
});

test("malformed run JSON is rejected with a clear error", () => {
  assert.throws(
    () => parseRunPayload({ startup_name: "X" }),
    /Invalid Underlay run JSON/
  );
});

test("missing run_id is rejected", () => {
  const run = loadDryRun();
  const { run_id, ...withoutId } = run;
  assert.throws(() => parseRunPayload(withoutId), /Invalid Underlay run JSON/);
});