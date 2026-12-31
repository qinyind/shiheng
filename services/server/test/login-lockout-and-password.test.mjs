import assert from "node:assert/strict";
import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import test from "node:test";
import { promisify } from "node:util";
import { buildApp } from "../src/app.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import {
  DEFAULT_LOGIN_LOCKOUT_BASE_SEC,
  DEFAULT_LOGIN_LOCKOUT_MAX_SEC,
  DEFAULT_LOGIN_LOCKOUT_PRUNE_INTERVAL_MS,
  DEFAULT_LOGIN_LOCKOUT_THRESHOLD,
  DEFAULT_LOGIN_LOCKOUT_WINDOW_HOURS,
  readConfig,
} from "../src/config.mjs";
import { MemoryRepository } from "../src/repository.mjs";
import { hashPassword, validatePasswordPolicy, verifyPassword } from "../src/security.mjs";

const scryptAsync = promisify(scryptCallback);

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
};

test("readConfig parses login lockout defaults and validates bounds", () => {
  const defaults = readConfig({});
  assert.equal(defaults.loginLockoutThreshold, DEFAULT_LOGIN_LOCKOUT_THRESHOLD);
  assert.equal(defaults.loginLockoutBaseSec, DEFAULT_LOGIN_LOCKOUT_BASE_SEC);
  assert.equal(defaults.loginLockoutMaxSec, DEFAULT_LOGIN_LOCKOUT_MAX_SEC);
  assert.equal(defaults.loginLockoutWindowHours, DEFAULT_LOGIN_LOCKOUT_WINDOW_HOURS);
  assert.equal(defaults.loginLockoutPruneIntervalMs, DEFAULT_LOGIN_LOCKOUT_PRUNE_INTERVAL_MS);

  const custom = readConfig({
    LOGIN_LOCKOUT_THRESHOLD: "3",
    LOGIN_LOCKOUT_BASE_SEC: "60",
    LOGIN_LOCKOUT_MAX_SEC: "1800",
    LOGIN_LOCKOUT_WINDOW_HOURS: "12",
    LOGIN_LOCKOUT_PRUNE_INTERVAL_MS: "60000",
  });
  assert.equal(custom.loginLockoutThreshold, 3);
  assert.equal(custom.loginLockoutBaseSec, 60);
  assert.equal(custom.loginLockoutMaxSec, 1800);
  assert.equal(custom.loginLockoutWindowHours, 12);
  assert.equal(custom.loginLockoutPruneIntervalMs, 60_000);

  assert.throws(() => readConfig({ LOGIN_LOCKOUT_THRESHOLD: "0" }), /LOGIN_LOCKOUT_THRESHOLD/);
  assert.throws(() => readConfig({ LOGIN_LOCKOUT_BASE_SEC: "0" }), /LOGIN_LOCKOUT_BASE_SEC/);
  assert.throws(
    () => readConfig({ LOGIN_LOCKOUT_BASE_SEC: "600", LOGIN_LOCKOUT_MAX_SEC: "300" }),
    /LOGIN_LOCKOUT_MAX_SEC/,
  );
  assert.throws(
    () => readConfig({ LOGIN_LOCKOUT_WINDOW_HOURS: "0" }),
    /LOGIN_LOCKOUT_WINDOW_HOURS/,
  );
  assert.throws(
    () => readConfig({ LOGIN_LOCKOUT_PRUNE_INTERVAL_MS: "1000" }),
    /LOGIN_LOCKOUT_PRUNE_INTERVAL_MS/,
  );
});

test("distributed IP brute-force against one normalized username triggers progressive lockout with Retry-After", async () => {
  let nowMs = Date.parse("2026-06-01T10:00:00.000Z");
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: baseConfig,
    repository,
    nowImpl: () => new Date(nowMs),
    logger: false,
  });

  await createUserAccount({
    repository,
    username: "alice",
    password: "StrongPassword#2026",
    displayName: "Alice",
  });

  // Attempts 1..4 from distinct rotating IPs and varied username casing -> HTTP 401
  const usernameVariants = ["alice", "ALICE", "  Alice  ", "aLiCe"];
  for (let i = 0; i < 4; i += 1) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `198.51.100.${i + 1}`,
      payload: { username: usernameVariants[i], password: "WrongPassword#1" },
    });
    assert.equal(res.statusCode, 401);
  }

  // Attempt 5 from a 5th distinct IP hits threshold -> HTTP 429 + Retry-After: 300 (5 min)
  const locked5 = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: "198.51.100.5",
    payload: { username: "alice", password: "WrongPassword#1" },
  });
  assert.equal(locked5.statusCode, 429);
  assert.equal(locked5.headers["retry-after"], "300");
  assert.match(locked5.json().error, /临时锁定/);

  // While locked, even the correct password from a fresh IP is blocked with decreasing Retry-After
  nowMs += 60_000; // +1 min -> 240s remaining
  const blockedValid = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: "198.51.100.6",
    payload: { username: "alice", password: "StrongPassword#2026" },
  });
  assert.equal(blockedValid.statusCode, 429);
  assert.equal(blockedValid.headers["retry-after"], "240");

  // Progressive doubling after cooldown expiry: 10m -> 20m -> 40m -> 60m cap -> stays 60m
  const expectedCooldownsSec = [600, 1200, 2400, 3600, 3600];
  let prevCooldownSec = 300;
  for (let i = 0; i < expectedCooldownsSec.length; i += 1) {
    nowMs += prevCooldownSec * 1_000 + 1_000;
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `198.51.100.${10 + i}`,
      payload: { username: "alice", password: "WrongPassword#2" },
    });
    assert.equal(res.statusCode, 429);
    assert.equal(res.headers["retry-after"], String(expectedCooldownsSec[i]));
    prevCooldownSec = expectedCooldownsSec[i];
  }

  // Once the 60m cooldown expires, a valid password succeeds and resets the lockout state
  nowMs += prevCooldownSec * 1_000 + 1_000;
  const recovered = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: "198.51.100.99",
    payload: { username: "alice", password: "StrongPassword#2026" },
  });
  assert.equal(recovered.statusCode, 200);
  assert.ok(recovered.json().token);
  assert.equal(await repository.getLoginLockout("alice", { now: new Date(nowMs) }), null);

  await app.close();
});

test("valid login before lockout threshold resets failure counter immediately", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });

  await createUserAccount({
    repository,
    username: "bob",
    password: "StrongPassword#2026",
    displayName: "Bob",
  });

  // 4 failures (just below threshold 5)
  for (let i = 0; i < 4; i += 1) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `203.0.113.${i + 1}`,
      payload: { username: "bob", password: "WrongPassword#1" },
    });
    assert.equal(res.statusCode, 401);
  }

  // Legitimate login succeeds and clears counter
  const ok = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: "203.0.113.5",
    payload: { username: "bob", password: "StrongPassword#2026" },
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(await repository.getLoginLockout("bob"), null);

  // Next 4 failures still return 401 (counter started fresh from 0)
  for (let i = 0; i < 4; i += 1) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `203.0.113.${10 + i}`,
      payload: { username: "bob", password: "WrongPassword#2" },
    });
    assert.equal(res.statusCode, 401);
  }

  await app.close();
});

test("lockout state survives server process restart when backed by persistent repository", async () => {
  let nowMs = Date.parse("2026-06-01T12:00:00.000Z");
  const sharedRepository = new MemoryRepository();
  await createUserAccount({
    repository: sharedRepository,
    username: "carol",
    password: "StrongPassword#2026",
    displayName: "Carol",
  });

  const app1 = await buildApp({
    config: baseConfig,
    repository: sharedRepository,
    nowImpl: () => new Date(nowMs),
    logger: false,
  });

  for (let i = 0; i < 5; i += 1) {
    const res = await app1.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `198.51.100.${i + 1}`,
      payload: { username: "carol", password: "WrongPassword#1" },
    });
    assert.equal(res.statusCode, i < 4 ? 401 : 429);
  }
  await app1.close();

  // Simulate container restart with a fresh Fastify app instance reading from the same store
  nowMs += 30_000;
  const app2 = await buildApp({
    config: baseConfig,
    repository: sharedRepository,
    nowImpl: () => new Date(nowMs),
    logger: false,
  });

  const stillLocked = await app2.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: "198.51.100.50",
    payload: { username: "carol", password: "StrongPassword#2026" },
  });
  assert.equal(stillLocked.statusCode, 429);
  assert.equal(stillLocked.headers["retry-after"], "270");

  await app2.close();
});

test("unknown usernames exhibit identical lockout status, Retry-After, and error body as existing usernames", async () => {
  const nowMs = Date.parse("2026-06-01T14:00:00.000Z");
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: baseConfig,
    repository,
    nowImpl: () => new Date(nowMs),
    logger: false,
  });

  await createUserAccount({
    repository,
    username: "existing_user",
    password: "StrongPassword#2026",
    displayName: "Existing",
  });

  const runSequence = async (username, ipPrefix) => {
    const results = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: `${ipPrefix}.${i + 1}`,
        payload: { username, password: "WrongPassword#1" },
      });
      results.push({
        statusCode: res.statusCode,
        retryAfter: res.headers["retry-after"] ?? null,
        body: res.json(),
      });
    }
    return results;
  };

  const existingResults = await runSequence("existing_user", "198.51.100");
  const unknownResults = await runSequence("nonexistent_user", "203.0.113");

  assert.deepEqual(unknownResults, existingResults);
  assert.deepEqual(
    unknownResults.map((r) => r.statusCode),
    [401, 401, 401, 401, 429, 429],
  );
  assert.equal(unknownResults[4].retryAfter, "300");
  assert.equal(unknownResults[5].retryAfter, "300");

  await app.close();
});

test("expired lockout rows are pruned cleanly and stale records reset on next failure", async () => {
  const repository = new MemoryRepository();
  const t0 = new Date("2026-06-01T00:00:00.000Z");
  const t1 = new Date("2026-06-01T12:00:00.000Z");
  const tAfterWindow = new Date("2026-06-02T01:00:00.000Z"); // > 24h after t0, < 24h after t1

  await repository.recordLoginFailure("stale_user", { now: t0 });
  await repository.recordLoginFailure("stale_user", { now: t0 });
  await repository.recordLoginFailure("recent_user", { now: t1 });

  // Stale user is treated as expired at tAfterWindow even before pruning
  assert.equal(await repository.getLoginLockout("stale_user", { now: tAfterWindow }), null);

  // Prune removes stale_user but keeps recent_user
  const pruned = await repository.pruneExpiredLoginLockouts({ now: tAfterWindow });
  assert.equal(pruned, 1);
  assert.equal(repository.loginLockouts.has("stale_user"), false);
  assert.equal(repository.loginLockouts.has("recent_user"), true);

  // If a stale record hasn't been pruned yet, a new failure resets failedAttempts to 1
  await repository.recordLoginFailure("lazy_reset_user", { now: t0 });
  await repository.recordLoginFailure("lazy_reset_user", { now: t0 });
  const resetState = await repository.recordLoginFailure("lazy_reset_user", { now: tAfterWindow });
  assert.equal(resetState.failedAttempts, 1);
  assert.equal(resetState.lockoutCount, 0);
  assert.equal(resetState.lockedUntil, null);
});

test("strengthened password policy rejects weak passwords, accepts strong passwords/passphrases, and preserves legacy 8-char scrypt login", async () => {
  // Weak passwords rejected
  for (const weak of [
    "",
    "12345678",
    "Pass123456!", // 11 chars (< 12)
    "            ", // whitespace-only
    "abcdefghijkl", // 1 class only
    "123456789012", // 1 class only
    "password1234", // 12 chars, only 2 classes
    "my-secret-pass", // 14 chars, only 2 classes
    "Aa1!Aa1!Aa1!", // 4 classes but only 4 unique chars
    "a-a-a-a-a-a-a-a-a", // >=16 chars but only 2 unique chars
    "A".repeat(129), // > 128 chars
  ]) {
    assert.equal(
      validatePasswordPolicy(weak).ok,
      false,
      `Expected weak password rejected: ${weak}`,
    );
    await assert.rejects(() => hashPassword(weak));
  }

  // CLI createUserAccount rejects weak passwords with clear guidance
  const repository = new MemoryRepository();
  await assert.rejects(
    () =>
      createUserAccount({
        repository,
        username: "weakuser",
        password: "password123",
      }),
    /12-128 位/,
  );

  // Strong passwords and passphrases accepted
  for (const strong of [
    "MealMeter2026", // 13 chars, 3 classes (upper + lower + digit), >= 6 unique
    "Pass1234567!", // 12 chars, 4 classes
    "correct-horse-battery", // 21 chars, 2 classes, >= 8 unique (passphrase)
  ]) {
    assert.equal(
      validatePasswordPolicy(strong).ok,
      true,
      `Expected strong password accepted: ${strong}`,
    );
    const hash = await hashPassword(strong);
    assert.equal(await verifyPassword(strong, hash), true);
  }

  // Legacy 8-character scrypt hash continues to verify and sign in via /api/v1/auth/login
  const legacyPassword = "oldpass8";
  const salt = randomBytes(16);
  const derived = await scryptAsync(legacyPassword, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const legacyHash = `scrypt$16384$8$1$${salt.toString("base64")}$${Buffer.from(derived).toString("base64")}`;
  assert.equal(await verifyPassword(legacyPassword, legacyHash), true);

  await repository.createUser({
    username: "legacy_user",
    displayName: "Legacy User",
    passwordHash: legacyHash,
  });

  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const loginRes = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "legacy_user", password: legacyPassword },
  });
  assert.equal(loginRes.statusCode, 200);
  assert.ok(loginRes.json().token);
  await app.close();
});
