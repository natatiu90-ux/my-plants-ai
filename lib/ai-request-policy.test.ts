import { test } from "node:test";
import assert from "node:assert/strict";
import { analysisRequestKey, analysisUsage, createAnalysisRequestGuard } from "./ai-request-policy";

test("AI guard: identical concurrent requests are not billed twice; success is cached per user", async () => {
  const guard = createAnalysisRequestGuard();
  const file = new File(["photo"], "a.jpg");
  const key = await analysisRequestKey("u1", "v1", { mode: "plant_checkin" }, [file]);
  const duplicate = await analysisRequestKey("u1", "v1", { mode: "plant_checkin" }, [new File(["photo"], "renamed.jpg")]);
  assert.equal(key, duplicate);
  assert.notEqual(key, await analysisRequestKey("u2", "v1", { mode: "plant_checkin" }, [file]));
  assert.notEqual(key, await analysisRequestKey("u1", "v1", { mode: "plant_checkin" }, [new File(["new photo"], "a.jpg")]));
  assert.notEqual(key, await analysisRequestKey("u1", "v1", { mode: "initial_add_fast" }, [file]));
  assert.equal(guard.begin("u1", key).kind, "new");
  assert.equal(guard.begin("u1", duplicate).kind, "pending");
  assert.equal(guard.begin("u1", "different").kind, "limited");
  guard.complete(key, { ok: true });
  assert.deepEqual(guard.begin("u1", key), { kind: "cached", result: { ok: true } });
});
test("AI guard: failed requests can be retried but count toward the fixed hourly limit", () => {
  let now = 100;
  const guard = createAnalysisRequestGuard({ limit: 2, windowMs: 1000, ttlMs: 200, now: () => now });
  assert.equal(guard.begin("u", "a").kind, "new");
  guard.fail("a");
  assert.equal(guard.begin("u", "a").kind, "new");
  guard.complete("a", { ok: true });
  now += 201;
  assert.equal(guard.begin("u", "a").kind, "limited");
  now += 1000;
  assert.equal(guard.begin("u", "a").kind, "new");
});
test("AI usage: cached input discounted; reasoning tokens already included in output", () => {
  const usage = analysisUsage("gpt-6.1-terra", { input_tokens: 5000, output_tokens: 1000, input_tokens_details: { cached_tokens: 1000 }, output_tokens_details: { reasoning_tokens: 400 } });
  assert.equal(usage.estimatedCostUsd, 0.00905);
  assert.equal(usage.reasoningTokens, 400);
  assert.equal(analysisUsage("different-model", { input_tokens: 1, output_tokens: 1 }).estimatedCostUsd, null);
  assert.equal(analysisUsage("gpt-6.1-terra", null).estimatedCostUsd, null);
});
