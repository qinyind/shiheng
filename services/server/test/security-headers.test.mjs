import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import { MemoryRepository } from "../src/repository.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const caddyfilePath = path.resolve(__dirname, "../reverse-proxy/Caddyfile");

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

function assertBaselineSecurityHeaders(headers) {
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin");
}

function assertApiNoStoreHeaders(headers) {
  assertBaselineSecurityHeaders(headers);
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(headers["pragma"], "no-cache");
}

async function createAuthedUser(app, repository) {
  const created = await createUserAccount({
    repository,
    username: "sec-alice",
    password: "strong-password-1",
    displayName: "Alice",
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "sec-alice", password: "strong-password-1", deviceName: "iPhone 16" },
  });
  assert.equal(login.statusCode, 200);
  assertApiNoStoreHeaders(login.headers);
  const { token } = login.json();
  return { user: created, headers: { authorization: `Bearer ${token}` } };
}

test("API routes return Cache-Control: no-store and baseline security headers", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  try {
    const { headers } = await createAuthedUser(app, repository);

    const meRes = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers });
    assert.equal(meRes.statusCode, 200);
    assertApiNoStoreHeaders(meRes.headers);

    const profileRes = await app.inject({ method: "GET", url: "/api/v1/profile", headers });
    assert.equal(profileRes.statusCode, 200);
    assertApiNoStoreHeaders(profileRes.headers);

    const updateProfileRes = await app.inject({
      method: "PUT",
      url: "/api/v1/profile",
      headers,
      payload: { targetWeightKg: 65 },
    });
    assert.equal(updateProfileRes.statusCode, 200);
    assertApiNoStoreHeaders(updateProfileRes.headers);

    const exportRes = await app.inject({ method: "GET", url: "/api/v1/export", headers });
    assert.equal(exportRes.statusCode, 200);
    assertApiNoStoreHeaders(exportRes.headers);

    const todayRes = await app.inject({ method: "GET", url: "/api/v1/today", headers });
    assert.equal(todayRes.statusCode, 200);
    assertApiNoStoreHeaders(todayRes.headers);

    // Unauthenticated 401 API responses should also include no-store + security headers
    const unauthRes = await app.inject({ method: "GET", url: "/api/v1/profile" });
    assert.equal(unauthRes.statusCode, 401);
    assertApiNoStoreHeaders(unauthRes.headers);

    // Non-API /health response includes baseline security headers
    const healthRes = await app.inject({ method: "GET", url: "/health" });
    assert.equal(healthRes.statusCode, 200);
    assertBaselineSecurityHeaders(healthRes.headers);
  } finally {
    await app.close();
  }
});

test("SSE assistant chat route preserves Cache-Control: no-cache, no-transform", async () => {
  const repository = new MemoryRepository();
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: "建议午餐补充优质蛋白和绿叶蔬菜。",
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const app = await buildApp({
    config: baseConfig,
    repository,
    fetchImpl: mockFetch,
    logger: false,
  });

  try {
    const { headers } = await createAuthedUser(app, repository);
    const sseRes = await app.inject({
      method: "POST",
      url: "/api/v1/assistant/chat",
      headers: {
        ...headers,
        accept: "text/event-stream",
      },
      payload: { message: "中午吃什么比较合适？" },
    });

    assert.equal(sseRes.statusCode, 200);
    assert.equal(sseRes.headers["content-type"], "text/event-stream; charset=utf-8");
    assert.equal(sseRes.headers["cache-control"], "no-cache, no-transform");
    assert.equal(sseRes.headers["x-accel-buffering"], "no");
    assertBaselineSecurityHeaders(sseRes.headers);
    assert.match(sseRes.body, /event: done/);
  } finally {
    await app.close();
  }
});

test("Caddyfile enforces strict self-hosted CSP, Permissions-Policy, and API fallback no-store", async () => {
  const caddyfile = await readFile(caddyfilePath, "utf8");

  // No external Google Fonts origins
  assert.doesNotMatch(caddyfile, /fonts\.googleapis\.com/i);
  assert.doesNotMatch(caddyfile, /fonts\.gstatic\.com/i);

  // Strict CSP directives
  const cspMatch = caddyfile.match(/Content-Security-Policy\s+"([^"]+)"/);
  assert.ok(cspMatch, "Caddyfile must define Content-Security-Policy");
  const csp = cspMatch[1];
  for (const directive of [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ]) {
    assert.ok(csp.includes(directive), `CSP missing directive: ${directive}`);
  }

  // Permissions-Policy disables unused browser APIs
  const ppMatch = caddyfile.match(/Permissions-Policy\s+"([^"]+)"/);
  assert.ok(ppMatch, "Caddyfile must define Permissions-Policy");
  for (const api of ["camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()"]) {
    assert.ok(ppMatch[1].includes(api), `Permissions-Policy missing ${api}`);
  }

  // API handler sets fallback Cache-Control: no-store without overriding SSE cache-control or breaking flush
  assert.match(caddyfile, /handle @api \{[\s\S]*?header \?Cache-Control "no-store"/);
  assert.match(caddyfile, /handle @api \{[\s\S]*?flush_interval -1/);
});
