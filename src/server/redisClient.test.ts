import assert from "node:assert/strict";
import test from "node:test";
import { getLatestMarketTick, getRedisHealth, getRedisPrefix } from "./redisClient";

test("redisClient defaults to traderprofx: prefix and graceful memory fallback when REDIS_URL is unset", async () => {
  const prevUrl = process.env.REDIS_URL;
  delete process.env.REDIS_URL;
  try {
    assert.equal(getRedisPrefix(), "traderprofx:");
    const health = getRedisHealth();
    assert.equal(health.configured, false);
    assert.equal(health.connected, false);
    assert.equal(health.mode, "memory");
    assert.equal(health.status, "unconfigured");
    const tick = await getLatestMarketTick("1HZ10V");
    assert.equal(tick, null);
  } finally {
    if (prevUrl !== undefined) process.env.REDIS_URL = prevUrl;
  }
});
