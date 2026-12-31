import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Writable } from "node:stream";
import test from "node:test";
import {
  AMAP_RADIUS_BUCKETS,
  AmapClient,
  DEFAULT_AMAP_FOOD_TYPE,
  TokenBucketRateLimiter,
  normalizeAmapRadiusM,
  normalizeAmapTypes,
  redactKey,
  sanitizeAmapError,
} from "../src/amap.mjs";
import { buildApp } from "../src/app.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import {
  DEFAULT_AMAP_CACHE_MAX_ENTRIES,
  DEFAULT_AMAP_DAILY_LIMIT,
  DEFAULT_AMAP_MAX_QUEUE,
  readConfig,
} from "../src/config.mjs";
import { MemoryRepository, PostgresRepository } from "../src/repository.mjs";

const baseConfig = {
  nodeEnv: "test",
  port: 0,
  appOrigin: "https://meal.example.com",
  corsOrigin: "https://meal.example.com",
  aiBaseURL: "https://llm.test/v1",
  aiKey: "",
  aiModel: "deepseek-chat",
  aiVisionBaseURL: "",
  aiVisionKey: "",
  aiVisionModel: "",
  aiTimeoutMs: 10_000,
  aiDailyLimit: 50,
  aiMaxConcurrent: 4,
  aiMaxQueue: 16,
  amapApiKey: "",
  amapMaxQps: 2,
  amapDailyLimit: DEFAULT_AMAP_DAILY_LIMIT,
  amapMaxQueue: DEFAULT_AMAP_MAX_QUEUE,
  amapCacheTtlHours: 24,
  amapCacheMaxEntries: DEFAULT_AMAP_CACHE_MAX_ENTRIES,
  vapidPublicKey: "",
  vapidPrivateKey: "",
  vapidSubject: "mailto:test@example.com",
  defaultTimezone: "Asia/Shanghai",
};

async function createAuthedUser(
  app,
  repository,
  { username = "alice", password = "strong-password-1", displayName = "Alice" } = {},
) {
  const created = await createUserAccount({ repository, username, password, displayName });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password, deviceName: "iPhone 16" },
  });
  assert.equal(login.statusCode, 200);
  const body = login.json();
  return {
    user: created,
    token: body.token,
    headers: { authorization: `Bearer ${body.token}` },
  };
}

function makeAmapFetchMock(calledUrls = []) {
  return async (url) => {
    const urlStr = String(url);
    calledUrls.push(urlStr);
    if (urlStr.includes("/coordinate/convert")) {
      return new Response(JSON.stringify({ status: "1", locations: "121.478200,31.228500" }), {
        status: 200,
      });
    }
    return new Response(
      JSON.stringify({
        status: "1",
        pois: [
          {
            id: "B001SALAD",
            name: "清蒸鸡胸轻食馆",
            type: "餐饮服务;轻食沙拉",
            address: "南京西路100号",
            location: "121.479000,31.229000",
            distance: "150",
            business: { cost: "42", opentime_today: "09:00-21:00", rating: "4.7" },
          },
        ],
      }),
      { status: 200 },
    );
  };
}

function makeSseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function makeToolCallChunks(toolCallId, name, argsObj) {
  return [
    {
      id: "chatcmpl-tc",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: toolCallId,
                type: "function",
                function: { name, arguments: JSON.stringify(argsObj) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      id: "chatcmpl-tc",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    },
  ];
}

function makeTextChunks(text) {
  return [
    {
      id: "chatcmpl-text",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
    },
    {
      id: "chatcmpl-text",
      object: "chat.completion.chunk",
      model: "deepseek-chat",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    },
  ];
}

test("AMap config validation, migration 0005 DDL, and compose/env alignment", async () => {
  const cfg = readConfig({});
  assert.equal(cfg.amapMaxQps, 2);
  assert.equal(cfg.amapDailyLimit, DEFAULT_AMAP_DAILY_LIMIT);
  assert.equal(cfg.amapMaxQueue, DEFAULT_AMAP_MAX_QUEUE);
  assert.equal(cfg.amapCacheMaxEntries, DEFAULT_AMAP_CACHE_MAX_ENTRIES);

  const custom = readConfig({
    AMAP_MAX_QPS: "3",
    AMAP_DAILY_LIMIT: "45",
    AMAP_MAX_QUEUE: "8",
    AMAP_CACHE_MAX_ENTRIES: "500",
  });
  assert.equal(custom.amapMaxQps, 3);
  assert.equal(custom.amapDailyLimit, 45);
  assert.equal(custom.amapMaxQueue, 8);
  assert.equal(custom.amapCacheMaxEntries, 500);

  // Guardrails: 3 QPS hard cap and bounds validation
  assert.throws(() => readConfig({ AMAP_MAX_QPS: "3.1" }), /AMAP_MAX_QPS/);
  assert.throws(() => readConfig({ AMAP_DAILY_LIMIT: "0" }), /AMAP_DAILY_LIMIT/);
  assert.throws(() => readConfig({ AMAP_DAILY_LIMIT: "10001" }), /AMAP_DAILY_LIMIT/);
  assert.throws(() => readConfig({ AMAP_DAILY_LIMIT: "12.5" }), /AMAP_DAILY_LIMIT/);
  assert.throws(() => readConfig({ AMAP_MAX_QUEUE: "-1" }), /AMAP_MAX_QUEUE/);
  assert.throws(() => readConfig({ AMAP_MAX_QUEUE: "201" }), /AMAP_MAX_QUEUE/);
  assert.throws(() => readConfig({ AMAP_CACHE_MAX_ENTRIES: "5" }), /AMAP_CACHE_MAX_ENTRIES/);
  assert.throws(() => readConfig({ AMAP_CACHE_MAX_ENTRIES: "100001" }), /AMAP_CACHE_MAX_ENTRIES/);

  const ddl = await readFile(
    new URL("../drizzle/0005_v2_amap_daily_usage.sql", import.meta.url),
    "utf8",
  );
  assert.match(ddl, /CREATE TABLE IF NOT EXISTS amap_user_daily_usage\b/);
  assert.match(ddl, /PRIMARY KEY\s*\(user_id,\s*usage_date\)/);
  assert.match(ddl, /REFERENCES users\(id\) ON DELETE CASCADE/);
});

test("AMap radiusM bucket quantization (1000/1500/3000) and food POI types allowlist", async () => {
  assert.deepEqual(AMAP_RADIUS_BUCKETS, [1000, 1500, 3000]);
  assert.equal(normalizeAmapRadiusM(undefined), 1500);
  assert.equal(normalizeAmapRadiusM(0), 1500);
  assert.equal(normalizeAmapRadiusM(-100), 1500);
  assert.equal(normalizeAmapRadiusM(300), 1000);
  assert.equal(normalizeAmapRadiusM(1000), 1000);
  assert.equal(normalizeAmapRadiusM(1200), 1000);
  assert.equal(normalizeAmapRadiusM(1300), 1500);
  assert.equal(normalizeAmapRadiusM(1500), 1500);
  assert.equal(normalizeAmapRadiusM(2200), 1500);
  assert.equal(normalizeAmapRadiusM(2300), 3000);
  assert.equal(normalizeAmapRadiusM(5000), 3000);

  assert.equal(normalizeAmapTypes(undefined), DEFAULT_AMAP_FOOD_TYPE);
  assert.equal(normalizeAmapTypes("050000"), "050000");
  assert.equal(normalizeAmapTypes(" 050300 "), "050300");
  assert.equal(normalizeAmapTypes("120000"), DEFAULT_AMAP_FOOD_TYPE); // non-food category
  assert.equal(normalizeAmapTypes("050000|090000"), DEFAULT_AMAP_FOOD_TYPE); // cache-busting compound
  assert.equal(normalizeAmapTypes("arbitrary-text"), DEFAULT_AMAP_FOOD_TYPE);

  // Verify cache key canonicalization in AmapClient: varying radiusM within the same bucket
  // or passing non-allowlisted types hits the exact same cache entry without extra upstream calls.
  const repository = new MemoryRepository();
  const calledUrls = [];
  const client = new AmapClient({
    apiKey: "test-amap-secret",
    repository,
    fetchImpl: makeAmapFetchMock(calledUrls),
    rateLimiter: new TokenBucketRateLimiter({ maxQps: 2, nowFn: () => 0, sleepFn: async () => {} }),
  });

  const first = await client.searchNearby({
    lat: 31.2304,
    lng: 121.4737,
    radiusM: 1499,
    types: "120000",
  });
  assert.equal(first.cacheHit, false);
  assert.equal(calledUrls.length, 2);
  const aroundUrl = new URL(calledUrls[1]);
  assert.equal(aroundUrl.searchParams.get("radius"), "1500");
  assert.equal(aroundUrl.searchParams.get("types"), "050000");

  // Slight radius variation (1501m) + another non-allowlisted type -> cache hit!
  const second = await client.searchNearby({
    lat: 31.2304,
    lng: 121.4737,
    radiusM: 1501,
    types: "050000|999999",
  });
  assert.equal(second.cacheHit, true);
  assert.equal(calledUrls.length, 2);
});

test("Dedicated per-user daily AMap quota: cache hits are free, misses charge quota, AI quota stays separate, fallback returns saved places", async () => {
  const repository = new MemoryRepository();
  const calledUrls = [];
  const app = await buildApp({
    config: {
      ...baseConfig,
      amapApiKey: "amap-quota-secret-key",
      amapDailyLimit: 2,
      aiDailyLimit: 5,
    },
    repository,
    fetchImpl: makeAmapFetchMock(calledUrls),
    logger: false,
  });

  const alice = await createAuthedUser(app, repository, { username: "alice_amap" });
  const bob = await createAuthedUser(app, repository, { username: "bob_amap" });

  // Save a nearby place for Alice so fallback returns it
  await app.inject({
    method: "POST",
    url: "/api/v1/places/saved",
    headers: alice.headers,
    payload: {
      poiId: "B00_SAVED_SH",
      name: "常去轻食沙拉",
      category: "轻食",
      address: "南京西路1号",
      lat: 31.2304,
      lng: 121.4737,
      oilRating: "light",
    },
  });

  // 1st cache miss (Shanghai, 1500m) -> consumes 1 AMap quota
  const r1 = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1500 },
  });
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.json().cacheHit, false);
  assert.equal(r1.json().discoveredPlaces.length, 1);
  assert.equal((await repository.peekAmapQuota(alice.user.id, 2)).usedToday, 1);
  assert.equal((await repository.peekAIQuota(alice.user.id, 5)).usedToday, 0);

  // Repeated request in same geohash6 + bucket (even with radiusM=1520 & non-food type) -> cache hit, FREE!
  const r1Hit = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1520, types: "990000" },
  });
  assert.equal(r1Hit.statusCode, 200);
  assert.equal(r1Hit.json().cacheHit, true);
  assert.equal((await repository.peekAmapQuota(alice.user.id, 2)).usedToday, 1);

  // 2nd cache miss (different bucket 3000m) -> consumes 2nd AMap quota
  const r2 = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 3000 },
  });
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.json().cacheHit, false);
  assert.equal((await repository.peekAmapQuota(alice.user.id, 2)).usedToday, 2);

  const callsBeforeLimit = calledUrls.length;

  // 3rd cache miss (1000m bucket) -> quota reached! Skips upstream AMap, returns saved places + notice!
  const r3 = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1000 },
  });
  assert.equal(r3.statusCode, 200);
  assert.equal(calledUrls.length, callsBeforeLimit, "Must not call upstream AMap after quota");
  assert.equal(r3.json().discoveredPlaces.length, 0);
  assert.equal(r3.json().savedPlaces.length, 1);
  assert.equal(r3.json().savedPlaces[0].poiId, "B00_SAVED_SH");
  assert.match(r3.json().notice, /上限|白名单/);
  // AI quota remains completely untouched!
  assert.equal((await repository.peekAIQuota(alice.user.id, 5)).usedToday, 0);

  // Cached cell still works for Alice even when daily AMap quota is exhausted!
  const rCachedAfterLimit = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1500 },
  });
  assert.equal(rCachedAfterLimit.statusCode, 200);
  assert.equal(rCachedAfterLimit.json().cacheHit, true);
  assert.equal(calledUrls.length, callsBeforeLimit);

  // Bob has his own separate AMap daily quota and can still query an uncached cell!
  const rBob = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: bob.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1000 },
  });
  assert.equal(rBob.statusCode, 200);
  assert.equal(rBob.json().cacheHit, false);
  assert.ok(calledUrls.length > callsBeforeLimit);
  assert.equal((await repository.peekAmapQuota(bob.user.id, 2)).usedToday, 1);

  await app.close();
});

test("Agent searchNearbyPlaces enforces per-user daily AMap quota and snaps radiusM to supported buckets", async () => {
  const repository = new MemoryRepository();
  const amapUrls = [];
  let llmCallCount = 0;

  const fetchImpl = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes("restapi.amap.com")) {
      return makeAmapFetchMock(amapUrls)(url);
    }
    llmCallCount += 1;
    // Odd LLM calls emit search_nearby_places tool call with arbitrary radiusM=4500 (must snap to 3000)
    if (llmCallCount % 2 === 1) {
      return makeSseResponse(
        makeToolCallChunks(`tc_${llmCallCount}`, "search_nearby_places", { radiusM: 4500 }),
      );
    }
    return makeSseResponse(makeTextChunks("已为你查好附近门店。"));
  };

  const app = await buildApp({
    config: {
      ...baseConfig,
      aiKey: "sk-agent-amap-test",
      amapApiKey: "amap-agent-secret-key",
      amapDailyLimit: 1,
      aiDailyLimit: 20,
    },
    repository,
    fetchImpl,
    logger: false,
  });

  const alice = await createAuthedUser(app, repository, { username: "agent_alice" });
  await app.inject({
    method: "POST",
    url: "/api/v1/places/saved",
    headers: alice.headers,
    payload: {
      poiId: "B00_AGENT_SAVED",
      name: "常去牛肉面馆",
      category: "中餐",
      address: "浦东大道1号",
      lat: 31.2304,
      lng: 121.4737,
    },
  });

  // 1st agent request: cache miss on Shanghai, radiusM=4500 snaps to 3000, consumes 1 AMap quota
  const res1 = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "附近找一家高蛋白餐厅",
      lat: 31.2304,
      lng: 121.4737,
    },
  });
  assert.equal(res1.statusCode, 200);
  const aroundUrls = amapUrls.filter((u) => u.includes("/v5/place/around"));
  assert.equal(aroundUrls.length, 1);
  assert.equal(new URL(aroundUrls[0]).searchParams.get("radius"), "3000");
  assert.equal((await repository.peekAmapQuota(alice.user.id, 1)).usedToday, 1);

  // 2nd agent request at a different location (Beijing -> cache miss) hits AMap quota limit!
  const amapCallsBefore2nd = amapUrls.length;
  const res2 = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "再帮我看看附近有什么吃的",
      lat: 39.9042,
      lng: 116.4074,
    },
  });
  assert.equal(res2.statusCode, 200);
  assert.equal(
    amapUrls.length,
    amapCallsBefore2nd,
    "Agent searchNearbyPlaces must skip upstream AMap when daily AMap quota is reached",
  );
  assert.match(res2.body, /上限/);
  assert.match(res2.body, /常去牛肉面馆/);

  await app.close();
});

test("TokenBucketRateLimiter enforces AMAP_MAX_QUEUE, rejects excess with AMAP_QUEUE_FULL, cleans up aborted callers, and caps QPS at 3", async () => {
  // 3 QPS hard cap
  const capped = new TokenBucketRateLimiter({ maxQps: 10, maxQueue: 2 });
  assert.equal(capped.maxQps, 3);

  // Controllable sleep gate
  const pendingSleeps = [];
  let fakeNow = 1000;
  const limiter = new TokenBucketRateLimiter({
    maxQps: 1,
    maxQueue: 2,
    nowFn: () => fakeNow,
    sleepFn: (ms, signal) =>
      new Promise((resolve, reject) => {
        if (signal?.aborted) {
          return reject(signal.reason || new DOMException("Aborted", "AbortError"));
        }
        const entry = {
          ms,
          resolve: () => {
            signal?.removeEventListener("abort", onAbort);
            fakeNow += ms;
            resolve();
          },
        };
        const onAbort = () => {
          reject(signal.reason || new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        pendingSleeps.push(entry);
      }),
  });

  // 1st acquire consumes the initial token immediately
  await limiter.acquire();
  assert.equal(limiter.stats.queued, 0);

  // 2nd acquire starts sleeping inside #pump() (active waiter)
  const pActive = limiter.acquire();
  assert.equal(pendingSleeps.length, 1);

  // 3rd & 4th acquire fill the bounded queue (maxQueue = 2)
  const abortCtrl = new AbortController();
  const pQueued1 = limiter.acquire(abortCtrl.signal);
  const pQueued2 = limiter.acquire();
  assert.equal(limiter.stats.queued, 2);

  // 5th acquire exceeds maxQueue -> immediate AMAP_QUEUE_FULL rejection!
  await assert.rejects(
    () => limiter.acquire(),
    (err) => err?.code === "AMAP_QUEUE_FULL",
  );

  // Aborting pQueued1 removes it from waiters immediately and frees a queue slot
  abortCtrl.abort();
  await assert.rejects(() => pQueued1, { name: "AbortError" });
  assert.equal(limiter.stats.queued, 1);

  // Now a new caller can take the freed slot!
  const pQueued3 = limiter.acquire();
  assert.equal(limiter.stats.queued, 2);

  // Drain remaining sleeps: pActive, pQueued2, pQueued3 (pQueued1 was dropped without sleeping!)
  while (pendingSleeps.length > 0) {
    const next = pendingSleeps.shift();
    next.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
  await Promise.all([pActive, pQueued2, pQueued3]);
  assert.equal(limiter.waitCount, 3);
  assert.equal(limiter.stats.queued, 0);
});

test("Cache TTL expiration cleanup and AMAP_CACHE_MAX_ENTRIES cap in MemoryRepository and PostgresRepository SQL", async () => {
  const mem = new MemoryRepository({ amapCacheMaxEntries: 3 });
  const t0 = new Date("2026-06-01T00:00:00.000Z");

  // Save 3 entries: k1 expires in 1h, k2 expires in 2h, k3 expires in 3h
  await mem.saveAmapPoiCache("k1", { latGcj: 31.1, lngGcj: 121.1, pois: [], ttlHours: 1, now: t0 });
  await mem.saveAmapPoiCache("k2", { latGcj: 31.2, lngGcj: 121.2, pois: [], ttlHours: 2, now: t0 });
  await mem.saveAmapPoiCache("k3", { latGcj: 31.3, lngGcj: 121.3, pois: [], ttlHours: 3, now: t0 });
  assert.equal(mem.amapPoiCache.size, 3);

  // Save 4th entry (k4, 4h TTL) -> cap of 3 evicts k1 (earliest expiry)
  await mem.saveAmapPoiCache("k4", { latGcj: 31.4, lngGcj: 121.4, pois: [], ttlHours: 4, now: t0 });
  assert.equal(mem.amapPoiCache.size, 3);
  assert.equal(mem.amapPoiCache.has("k1"), false);
  assert.equal(mem.amapPoiCache.has("k2"), true);
  assert.equal(mem.amapPoiCache.has("k3"), true);
  assert.equal(mem.amapPoiCache.has("k4"), true);

  // Proactive expiration cleanup at t0 + 2.5h removes k2 even when querying a different key (k4)
  const tLater = new Date(t0.getTime() + 2.5 * 3_600_000);
  const k4Hit = await mem.getAmapPoiCache("k4", tLater);
  assert.ok(k4Hit);
  assert.equal(mem.amapPoiCache.has("k2"), false);
  assert.equal(mem.amapPoiCache.size, 2);

  // Verify PostgresRepository SQL queries for consumeAmapQuota & pruneAmapPoiCache using mock pool
  const queries = [];
  const fakePgRepo = Object.create(PostgresRepository.prototype);
  fakePgRepo.amapCacheMaxEntries = 50;
  fakePgRepo.pool = {
    async query(sqlText, params) {
      queries.push({ sqlText: String(sqlText), params });
      if (String(sqlText).includes("amap_user_daily_usage")) {
        return { rows: [{ request_count: 1 }] };
      }
      return { rows: [] };
    },
  };

  const pgQuota = await fakePgRepo.consumeAmapQuota("user-1", 10);
  assert.equal(pgQuota.allowed, true);
  assert.equal(pgQuota.usedToday, 1);
  assert.match(queries[0].sqlText, /INSERT INTO amap_user_daily_usage/);
  assert.match(queries[0].sqlText, /WHERE amap_user_daily_usage\.request_count < \$3/);

  await fakePgRepo.pruneAmapPoiCache(tLater, 25);
  assert.match(queries[1].sqlText, /DELETE FROM amap_poi_cache WHERE expires_at <= \$1/);
  assert.match(queries[2].sqlText, /DELETE FROM amap_poi_cache/);
  assert.match(queries[2].sqlText, /ORDER BY expires_at DESC, fetched_at DESC/);
  assert.deepEqual(queries[2].params, [25]);
});

test("AMAP_API_KEY is strictly redacted in thrown fetch errors (including cause) and Fastify logs", async () => {
  const secretKey = "AMAP_TOP_SECRET_KEY_987654321";

  // Direct helper checks
  assert.equal(
    redactKey(
      `request to https://restapi.amap.com/v5/place/around?key=${secretKey}&radius=1500`,
      secretKey,
    ).includes(secretKey),
    false,
  );
  const nested = new Error(
    `fetch failed for https://restapi.amap.com/v3/assistant/coordinate/convert?key=${secretKey}`,
    {
      cause: new Error(`socket hang up url=...key=${secretKey}`),
    },
  );
  const sanitized = sanitizeAmapError(nested, secretKey);
  assert.equal(sanitized.message.includes(secretKey), false);
  assert.equal(sanitized.cause.message.includes(secretKey), false);
  assert.match(sanitized.message, /\[REDACTED\]/);
  assert.match(sanitized.cause.message, /\[REDACTED\]/);

  // 1) convertWgs84ToGcj02 fetch error redaction
  const failingConvertClient = new AmapClient({
    apiKey: secretKey,
    fetchImpl: async (url) => {
      throw new Error(`network error on ${url}`, {
        cause: new Error(`ECONNRESET ${url}`),
      });
    },
    rateLimiter: new TokenBucketRateLimiter({ maxQps: 2, nowFn: () => 0, sleepFn: async () => {} }),
  });
  await assert.rejects(
    () => failingConvertClient.convertWgs84ToGcj02(31.2304, 121.4737),
    (err) => {
      assert.equal(err.message.includes(secretKey), false);
      assert.equal(String(err.cause?.message || "").includes(secretKey), false);
      assert.equal(String(err.stack || "").includes(secretKey), false);
      return true;
    },
  );

  // 2) searchNearby fetch error redaction (overseas coord skips convert and hits place/around directly)
  const failingAroundClient = new AmapClient({
    apiKey: secretKey,
    fetchImpl: async (url) => {
      throw new Error(`ETIMEDOUT ${url}`, {
        cause: new Error(`upstream ${url}`),
      });
    },
    rateLimiter: new TokenBucketRateLimiter({ maxQps: 2, nowFn: () => 0, sleepFn: async () => {} }),
  });
  await assert.rejects(
    () => failingAroundClient.searchNearby({ lat: 35.6762, lng: 139.6503, radiusM: 1500 }),
    (err) => {
      assert.equal(err.message.includes(secretKey), false);
      assert.equal(String(err.cause?.message || "").includes(secretKey), false);
      assert.equal(String(err.stack || "").includes(secretKey), false);
      return true;
    },
  );

  // 3) End-to-end Fastify log capture: POST /api/v1/places/nearby must NEVER log AMAP_API_KEY
  const logChunks = [];
  const logStream = new Writable({
    write(chunk, _encoding, callback) {
      logChunks.push(chunk.toString("utf8"));
      callback();
    },
  });

  const repository = new MemoryRepository();
  const app = await buildApp({
    config: {
      ...baseConfig,
      amapApiKey: secretKey,
    },
    repository,
    fetchImpl: async (url) => {
      throw new Error(`DNS failure fetching ${url}`, {
        cause: new Error(`ENOTFOUND ${url}`),
      });
    },
    logger: {
      level: "error",
      stream: logStream,
    },
  });

  const alice = await createAuthedUser(app, repository, { username: "log_alice" });
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/places/nearby",
    headers: alice.headers,
    payload: { lat: 31.2304, lng: 121.4737, radiusM: 1500 },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.includes(secretKey), false);
  assert.match(res.json().notice, /繁忙|白名单/);

  const allLogs = logChunks.join("");
  assert.ok(allLogs.length > 0, "Expected error log to be emitted");
  assert.equal(
    allLogs.includes(secretKey),
    false,
    "AMAP_API_KEY must never appear in Fastify logs",
  );
  assert.match(allLogs, /\[REDACTED\]/);

  await app.close();
});
