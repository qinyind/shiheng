import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import {
  DEFAULT_MAX_ACTIVE_DEVICES_PER_USER,
  DEFAULT_TOKEN_IDLE_TTL_DAYS,
  DEFAULT_TOKEN_TTL_DAYS,
  readConfig,
} from "../src/config.mjs";
import { MemoryRepository } from "../src/repository.mjs";
import { hashToken } from "../src/security.mjs";

const baseConfig = {
  nodeEnv: "test",
  port: 0,
  appOrigin: "https://meal.example.com",
  corsOrigin: "https://meal.example.com",
  aiBaseURL: "http://cpa.internal:8317/v1/",
  aiKey: "test-key",
  aiModel: "gemini-3.7-flash-high",
  aiTimeoutMs: 55_000,
  aiDailyLimit: 100,
  aiMaxConcurrent: 4,
  aiMaxQueue: 16,
  vapidPublicKey: "BTestVapidPublicKey123",
  vapidPrivateKey: "TestVapidPrivateKey123",
  vapidSubject: "mailto:test@example.com",
  defaultTimezone: "Asia/Shanghai",
  tokenTtlDays: 30,
  tokenIdleTtlDays: 14,
  maxActiveDevicesPerUser: 10,
};

const fakePushLookup = async () => [{ address: "142.250.190.78", family: 4 }];

test("readConfig parses token expiration and active device cap defaults and validates bounds", () => {
  const defaults = readConfig({});
  assert.equal(defaults.tokenTtlDays, DEFAULT_TOKEN_TTL_DAYS);
  assert.equal(defaults.tokenIdleTtlDays, DEFAULT_TOKEN_IDLE_TTL_DAYS);
  assert.equal(defaults.maxActiveDevicesPerUser, DEFAULT_MAX_ACTIVE_DEVICES_PER_USER);

  const custom = readConfig({
    TOKEN_TTL_DAYS: "45",
    TOKEN_IDLE_TTL_DAYS: "7",
    MAX_ACTIVE_DEVICES_PER_USER: "5",
  });
  assert.equal(custom.tokenTtlDays, 45);
  assert.equal(custom.tokenIdleTtlDays, 7);
  assert.equal(custom.maxActiveDevicesPerUser, 5);

  assert.throws(() => readConfig({ TOKEN_TTL_DAYS: "0" }), /TOKEN_TTL_DAYS/);
  assert.throws(() => readConfig({ TOKEN_IDLE_TTL_DAYS: "400" }), /TOKEN_IDLE_TTL_DAYS/);
  assert.throws(
    () => readConfig({ MAX_ACTIVE_DEVICES_PER_USER: "0" }),
    /MAX_ACTIVE_DEVICES_PER_USER/,
  );
});

test("enforces absolute expiration and idle inactivity timeout with HTTP 401", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: { ...baseConfig, tokenTtlDays: 30, tokenIdleTtlDays: 14 },
    repository,
    logger: false,
  });

  await createUserAccount({
    repository,
    username: "alice",
    password: "strong-password-1",
    displayName: "Alice",
  });

  const loginRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "alice", password: "strong-password-1", deviceName: "iPhone 16" },
  });
  assert.equal(loginRes.statusCode, 200);
  const { token, expiresAt } = loginRes.json();
  assert.ok(expiresAt, "login response should include expiresAt");

  // Valid immediately
  const okMe = await app.inject({
    method: "GET",
    url: "/api/v1/auth/me",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(okMe.statusCode, 200);

  // Exceed idle inactivity timeout (> 14 days) -> 401
  const record = repository.devices.get(hashToken(token));
  record.lastUsedAt = new Date(Date.now() - 15 * 86_400_000).toISOString();
  const idleRejected = await app.inject({
    method: "GET",
    url: "/api/v1/auth/me",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(idleRejected.statusCode, 401);

  // Restore recent activity, then expire absolute expiresAt -> 401
  record.lastUsedAt = new Date().toISOString();
  record.expiresAt = new Date(Date.now() - 1_000).toISOString();
  const expiredRejected = await app.inject({
    method: "GET",
    url: "/api/v1/auth/me",
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(expiredRejected.statusCode, 401);

  await app.close();
});

test("enforces per-user active device cap on login by revoking oldest excess sessions", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: { ...baseConfig, maxActiveDevicesPerUser: 3 },
    repository,
    logger: false,
  });

  await createUserAccount({
    repository,
    username: "bob",
    password: "strong-password-2",
    displayName: "Bob",
  });

  const tokens = [];
  for (let i = 1; i <= 4; i += 1) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "bob",
        password: "strong-password-2",
        deviceName: `Device ${i}`,
      },
    });
    assert.equal(res.statusCode, 200);
    tokens.push(res.json().token);
  }

  // Oldest device (Device 1) must be revoked
  const oldestRes = await app.inject({
    method: "GET",
    url: "/api/v1/auth/me",
    headers: { authorization: `Bearer ${tokens[0]}` },
  });
  assert.equal(oldestRes.statusCode, 401);

  // Newest 3 devices (Device 2, 3, 4) remain active
  for (const t of tokens.slice(1)) {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${t}` },
    });
    assert.equal(res.statusCode, 200);
  }

  const listRes = await app.inject({
    method: "GET",
    url: "/api/v1/devices",
    headers: { authorization: `Bearer ${tokens[3]}` },
  });
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.json().devices.length, 3);

  await app.close();
});

test("POST /api/v1/auth/logout deletes push subscriptions bound to current device or endpoint", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: baseConfig,
    repository,
    pushLookup: fakePushLookup,
    logger: false,
  });

  const user = await createUserAccount({
    repository,
    username: "carol",
    password: "strong-password-3",
    displayName: "Carol",
  });

  const login1 = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "carol", password: "strong-password-3", deviceName: "Phone" },
  });
  const login2 = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "carol", password: "strong-password-3", deviceName: "Laptop" },
  });
  const token1 = login1.json().token;
  const token2 = login2.json().token;

  // Subscribe push on Device 1 and Device 2, plus an unbound legacy endpoint
  const sub1 = await app.inject({
    method: "POST",
    url: "/api/v1/push/subscribe",
    headers: { authorization: `Bearer ${token1}` },
    payload: {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-1-sub",
      keys: { p256dh: "p256dh-1", auth: "auth-1" },
    },
  });
  assert.equal(sub1.statusCode, 201);

  const sub2 = await app.inject({
    method: "POST",
    url: "/api/v1/push/subscribe",
    headers: { authorization: `Bearer ${token2}` },
    payload: {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-2-sub",
      keys: { p256dh: "p256dh-2", auth: "auth-2" },
    },
  });
  assert.equal(sub2.statusCode, 201);

  await repository.upsertPushSubscription(user.id, {
    endpoint: "https://fcm.googleapis.com/fcm/send/legacy-endpoint",
    p256dh: "p256dh-legacy",
    auth: "auth-legacy",
    deviceId: null,
  });

  // Logout Device 1 and pass the legacy endpoint explicitly
  const logoutRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/logout",
    headers: { authorization: `Bearer ${token1}` },
    payload: { endpoint: "https://fcm.googleapis.com/fcm/send/legacy-endpoint" },
  });
  assert.equal(logoutRes.statusCode, 200);
  assert.equal(logoutRes.json().ok, true);
  assert.equal(logoutRes.json().pushSubscriptionsDeleted, 2);

  // Device 1 token is revoked; Device 2 token and its push subscription remain intact
  const me1 = await app.inject({
    method: "GET",
    url: "/api/v1/auth/me",
    headers: { authorization: `Bearer ${token1}` },
  });
  assert.equal(me1.statusCode, 401);

  const me2 = await app.inject({
    method: "GET",
    url: "/api/v1/auth/me",
    headers: { authorization: `Bearer ${token2}` },
  });
  assert.equal(me2.statusCode, 200);

  const remainingSubs = await repository.listPushSubscriptions(user.id);
  assert.equal(remainingSubs.length, 1);
  assert.equal(remainingSubs[0].endpoint, "https://fcm.googleapis.com/fcm/send/device-2-sub");

  await app.close();
});

test("POST /api/v1/auth/logout-all revokes all active tokens and deletes all push subscriptions for current user only", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: baseConfig,
    repository,
    pushLookup: fakePushLookup,
    logger: false,
  });

  const alice = await createUserAccount({
    repository,
    username: "alice",
    password: "strong-password-4",
    displayName: "Alice",
  });
  const bob = await createUserAccount({
    repository,
    username: "bob",
    password: "strong-password-5",
    displayName: "Bob",
  });

  const a1 = (
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "alice", password: "strong-password-4", deviceName: "Alice Phone" },
    })
  ).json().token;
  const a2 = (
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "alice", password: "strong-password-4", deviceName: "Alice Web" },
    })
  ).json().token;
  const b1 = (
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "bob", password: "strong-password-5", deviceName: "Bob Phone" },
    })
  ).json().token;

  await app.inject({
    method: "POST",
    url: "/api/v1/push/subscribe",
    headers: { authorization: `Bearer ${a1}` },
    payload: {
      endpoint: "https://fcm.googleapis.com/fcm/send/alice-1",
      keys: { p256dh: "p1", auth: "a1" },
    },
  });
  await app.inject({
    method: "POST",
    url: "/api/v1/push/subscribe",
    headers: { authorization: `Bearer ${a2}` },
    payload: {
      endpoint: "https://fcm.googleapis.com/fcm/send/alice-2",
      keys: { p256dh: "p2", auth: "a2" },
    },
  });
  await app.inject({
    method: "POST",
    url: "/api/v1/push/subscribe",
    headers: { authorization: `Bearer ${b1}` },
    payload: {
      endpoint: "https://fcm.googleapis.com/fcm/send/bob-1",
      keys: { p256dh: "p3", auth: "a3" },
    },
  });

  const logoutAll = await app.inject({
    method: "POST",
    url: "/api/v1/auth/logout-all",
    headers: { authorization: `Bearer ${a1}` },
  });
  assert.equal(logoutAll.statusCode, 200);
  assert.deepEqual(logoutAll.json(), {
    ok: true,
    revokedDevices: 2,
    deletedPushSubscriptions: 2,
  });

  // Both of Alice's tokens return 401 and Alice has 0 push subscriptions
  for (const t of [a1, a2]) {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${t}` },
    });
    assert.equal(res.statusCode, 401);
  }
  assert.equal((await repository.listPushSubscriptions(alice.id)).length, 0);

  // Bob is completely unaffected
  const bobMe = await app.inject({
    method: "GET",
    url: "/api/v1/auth/me",
    headers: { authorization: `Bearer ${b1}` },
  });
  assert.equal(bobMe.statusCode, 200);
  assert.equal((await repository.listPushSubscriptions(bob.id)).length, 1);

  await app.close();
});
