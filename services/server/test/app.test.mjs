import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildApp } from "../src/app.mjs";
import { createUserAccount } from "../src/cli-create-user.mjs";
import { MemoryRepository } from "../src/repository.mjs";
import {
  addDays,
  calculateDailyTargets,
  calculateTrendAndCalibration,
  estimateBodyFatFromCircumference,
  estimateDecomposedTdee,
  formatDateInTimeZone,
} from "../src/nutritionDomain.mjs";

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

function buildMultipartPayload({ fields = {}, file = null }) {
  const boundary = `----MealMeterBoundary${Math.random().toString(16).slice(2)}`;
  const chunks = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field || "image"}"; filename="${file.filename || "meal.jpg"}"\r\nContent-Type: ${file.mime || "image/jpeg"}\r\n\r\n`,
      ),
    );
    chunks.push(file.buffer);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

test("健康检查、登录、me、登出及旧版 /v1/sync 与注册接口不存在", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });

  const health = await app.inject({ method: "GET", url: "/health" });
  assert.equal(health.statusCode, 200);
  assert.equal(health.json().version, "2.0.0");

  // Legacy /v1/sync and public signup must not exist
  const legacySync = await app.inject({ method: "GET", url: "/v1/sync" });
  assert.equal(legacySync.statusCode, 404);
  const publicRegister = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { username: "bob", password: "password123" },
  });
  assert.equal(publicRegister.statusCode, 401);

  await createUserAccount({
    repository,
    username: "alice",
    password: "correct-password",
    displayName: "爱丽丝",
  });
  const wrong = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "alice", password: "wrong-password" },
  });
  assert.equal(wrong.statusCode, 401);

  const ok = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "alice", password: "correct-password", deviceName: "Safari PWA" },
  });
  assert.equal(ok.statusCode, 200);
  const { token, user } = ok.json();
  assert.ok(token.startsWith("mm_"));
  assert.equal(user.displayName, "爱丽丝");
  assert.equal("webhookToken" in user, false);

  const headers = { authorization: `Bearer ${token}` };
  const me = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().device.deviceName, "Safari PWA");
  assert.equal(me.json().memory.maxLength, 300);

  const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers });
  assert.equal(logout.statusCode, 200);
  const afterLogout = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers });
  assert.equal(afterLogout.statusCode, 401);

  await app.close();
});

test("登录接口限制暴力尝试（10次/15分钟）", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  await createUserAccount({ repository, username: "alice", password: "correct-password" });
  for (let i = 0; i < 10; i += 1) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "alice", password: "bad-password" },
    });
    assert.equal(res.statusCode, 401);
  }
  const blocked = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username: "alice", password: "bad-password" },
  });
  assert.equal(blocked.statusCode, 429);
  await app.close();
});

test("trustProxy=1 时伪造 X-Forwarded-For 无法绕过登录接口限流（10次/15分钟）", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: { ...baseConfig, trustProxy: 1 },
    repository,
    logger: false,
  });
  await createUserAccount({ repository, username: "alice", password: "correct-password" });

  // Under Fastify >=5.12.1 (GHSA-3m5p-2c4r-xxw2 fix), numeric hop-count trustProxy fails closed
  // so rotating spoofed X-Forwarded-For values cannot bypass the 10-request / 15-minute login limit.
  for (let i = 0; i < 10; i += 1) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "x-forwarded-for": `198.51.100.${i + 1}, 203.0.113.${i + 1}` },
      payload: { username: "alice", password: "bad-password" },
    });
    assert.equal(res.statusCode, 401);
  }

  const blocked = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { "x-forwarded-for": "198.51.100.99" },
    payload: { username: "alice", password: "bad-password" },
  });
  assert.equal(blocked.statusCode, 429);

  await app.close();
});

test("严格多用户 user_id 数据隔离：餐次、模板、记忆、食物库互不可见", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, { username: "alice" });
  const bob = await createAuthedUser(app, repository, { username: "bob" });

  // Alice creates a meal, a private team food, and memory
  const mealRes = await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      logDate: "2026-12-26",
      mealSlot: "lunch",
      title: "Alice 午餐",
      items: [
        {
          name: "熟鸡胸肉",
          state: "cooked_boiled",
          grams: 150,
          kcal: 235,
          proteinG: 46.5,
          carbsG: 0.8,
          fatG: 4.8,
        },
      ],
    },
  });
  assert.equal(mealRes.statusCode, 201);
  const mealId = mealRes.json().meal.id;

  await app.inject({
    method: "PUT",
    url: "/api/v1/memory",
    headers: alice.headers,
    payload: { summaryText: "Alice 不吃香菜" },
  });

  await app.inject({
    method: "POST",
    url: "/api/v1/foods/team",
    headers: alice.headers,
    payload: {
      name: "Alice 私藏能量棒",
      barcode: "690000111222",
      kcalPer100g: 380,
      proteinPer100g: 25,
      carbsPer100g: 40,
      fatPer100g: 13,
      sharedWithTeam: false,
    },
  });

  // Bob cannot patch or delete Alice's meal, cannot see Alice's memory or private barcode food
  const bobPatch = await app.inject({
    method: "PATCH",
    url: `/api/v1/meals/${mealId}`,
    headers: bob.headers,
    payload: { title: "Hijack" },
  });
  assert.equal(bobPatch.statusCode, 404);
  const bobDel = await app.inject({
    method: "DELETE",
    url: `/api/v1/meals/${mealId}`,
    headers: bob.headers,
  });
  assert.equal(bobDel.statusCode, 404);
  const bobToday = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-26",
    headers: bob.headers,
  });
  assert.equal(bobToday.json().meals.length, 0);
  const bobMem = await app.inject({ method: "GET", url: "/api/v1/memory", headers: bob.headers });
  assert.equal(bobMem.json().summaryText, "");
  const bobBarcode = await app.inject({
    method: "GET",
    url: "/api/v1/foods/barcode/690000111222",
    headers: bob.headers,
  });
  assert.equal(bobBarcode.statusCode, 404);

  await app.close();
});

test("今日总览、餐次增删改（含油度重算）、复用昨天、切换力训日状态", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  // Create yesterday lunch
  const yestRes = await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      logDate: "2026-12-25",
      mealSlot: "lunch",
      title: "鸡胸糙米饭",
      oilTier: "normal",
      items: [
        {
          name: "煎鸡胸肉",
          state: "cooked_stirfried",
          grams: 150,
          rawEquivGrams: 200,
          porosityClass: "dense",
          absorbedOilG: 9,
          kcal: 328.5,
          proteinG: 46.5,
          carbsG: 0.9,
          fatG: 14.4,
        },
        {
          name: "熟米饭",
          state: "cooked_steamed",
          grams: 180,
          porosityClass: "none",
          absorbedOilG: 0,
          kcal: 208.8,
          proteinG: 4.7,
          carbsG: 46.6,
          fatG: 0.5,
        },
      ],
    },
  });
  assert.equal(yestRes.statusCode, 201);

  // Repeat yesterday into 2026-12-26
  const repeat = await app.inject({
    method: "POST",
    url: "/api/v1/meals/repeat-yesterday",
    headers: alice.headers,
    payload: { date: "2026-12-26", mealSlot: "lunch" },
  });
  assert.equal(repeat.statusCode, 201);
  assert.equal(repeat.json().copiedCount, 1);
  const copiedId = repeat.json().meals[0].id;
  const originalKcal = repeat.json().meals[0].kcal;

  // Toggle oilTier to light + rinsed -> recalculates absorbed oil downwards
  const patched = await app.inject({
    method: "PATCH",
    url: `/api/v1/meals/${copiedId}`,
    headers: alice.headers,
    payload: { oilTier: "light", rinsed: true },
  });
  assert.equal(patched.statusCode, 200);
  assert.equal(patched.json().meal.oilTier, "light");
  assert.equal(patched.json().meal.rinsed, true);
  assert.ok(patched.json().meal.kcal < originalKcal);

  // Toggle training day -> returns updated TodayResponse with higher carb target
  const restDay = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-26",
    headers: alice.headers,
  });
  const restTargetKcal = restDay.json().targets.kcal;
  assert.ok(restDay.json().yesterdayLunch);

  const trainDay = await app.inject({
    method: "POST",
    url: "/api/v1/days/2026-12-26/status",
    headers: alice.headers,
    payload: { dayType: "training" },
  });
  assert.equal(trainDay.statusCode, 200);
  assert.equal(trainDay.json().dayType, "training");
  assert.ok(trainDay.json().targets.kcal > restTargetKcal);
  assert.ok(trainDay.json().weekBudget.daysLogged >= 2);

  // Delete meal
  const del = await app.inject({
    method: "DELETE",
    url: `/api/v1/meals/${copiedId}`,
    headers: alice.headers,
  });
  assert.equal(del.statusCode, 200);

  await app.close();
});

test("食物库搜索按 Tier 0 > Tier 1 > Tier 2 排序且严格按 state 过滤、条码与模板应用", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  // Add Tier 0 team food matching 鸡胸肉 raw
  const teamFoodRes = await app.inject({
    method: "POST",
    url: "/api/v1/foods/team",
    headers: alice.headers,
    payload: {
      name: "山姆鲜切鸡胸肉",
      brand: "Member's Mark",
      barcode: "6912345678901",
      state: "raw",
      kcalPer100g: 115,
      proteinPer100g: 24,
      carbsPer100g: 0.5,
      fatPer100g: 1.8,
    },
  });
  assert.equal(teamFoodRes.statusCode, 201);

  // Reject inconsistent Atwater macros in team food
  const badFood = await app.inject({
    method: "POST",
    url: "/api/v1/foods/team",
    headers: alice.headers,
    payload: {
      name: "错误标签",
      kcalPer100g: 600,
      proteinPer100g: 10,
      carbsPer100g: 10,
      fatPer100g: 1,
    },
  });
  assert.equal(badFood.statusCode, 422);

  // Search strict state=raw for 鸡胸肉 -> Tier 0 (team) -> Tier 1 (CFCT) -> Tier 2 (USDA), ZERO cooked items
  const search = await app.inject({
    method: "GET",
    url: `/api/v1/foods/search?q=${encodeURIComponent("鸡胸肉")}&state=raw`,
    headers: alice.headers,
  });
  assert.equal(search.statusCode, 200);
  const foods = search.json().foods;
  assert.ok(foods.length >= 3);
  assert.equal(foods[0].tier, 0);
  assert.equal(foods[1].tier, 1);
  assert.equal(foods[foods.length - 1].tier, 2);
  assert.ok(foods.every((f) => f.state === "raw"));

  // Barcode lookup
  const barcode = await app.inject({
    method: "GET",
    url: "/api/v1/foods/barcode/6912345678901",
    headers: alice.headers,
  });
  assert.equal(barcode.statusCode, 200);
  assert.equal(barcode.json().found, true);
  assert.equal(barcode.json().food.name, "山姆鲜切鸡胸肉");

  // Template create & apply with scale=1.5
  const tplRes = await app.inject({
    method: "POST",
    url: "/api/v1/templates",
    headers: alice.headers,
    payload: {
      name: "练后标准餐",
      mealSlot: "dinner",
      items: [
        {
          name: "熟米饭",
          state: "cooked_steamed",
          grams: 200,
          kcal: 232,
          proteinG: 5.2,
          carbsG: 51.8,
          fatG: 0.6,
        },
        {
          name: "熟鸡胸肉",
          state: "cooked_boiled",
          grams: 150,
          kcal: 235.5,
          proteinG: 46.5,
          carbsG: 0.8,
          fatG: 4.8,
        },
      ],
    },
  });
  assert.equal(tplRes.statusCode, 201);
  const tplId = tplRes.json().template.id;

  const applied = await app.inject({
    method: "POST",
    url: `/api/v1/templates/${tplId}/apply`,
    headers: alice.headers,
    payload: { date: "2026-12-24", scale: 1.5, oilTier: "light", rinsed: true },
  });
  assert.equal(applied.statusCode, 201);
  assert.equal(applied.json().template.useCount, 1);
  assert.equal(applied.json().meal.logDate, "2026-12-24");
  assert.equal(applied.json().meal.oilTier, "light");
  assert.equal(applied.json().meal.rinsed, true);
  assert.equal(applied.json().meal.totalGrams, 525);

  await app.close();
});

test("体重记录、20 日 EMA 趋势与数据导出", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  const todayDate = formatDateInTimeZone(new Date(), baseConfig.defaultTimezone);
  const twoDaysAgo = addDays(todayDate, -2);

  // Manual weight log using `date` alias
  const w1 = await app.inject({
    method: "POST",
    url: "/api/v1/weights",
    headers: alice.headers,
    payload: { date: twoDaysAgo, weightKg: 72.0 },
  });
  assert.equal(w1.statusCode, 201);
  assert.equal(w1.json().weightLog.logDate, twoDaysAgo);

  const w2 = await app.inject({
    method: "POST",
    url: "/api/v1/weights",
    headers: alice.headers,
    payload: { date: todayDate, weightKg: 72.5, bodyFatPct: 16.5 },
  });
  assert.equal(w2.statusCode, 201);

  // Profile does not expose removed webhook fields
  const profileRes = await app.inject({
    method: "GET",
    url: "/api/v1/profile",
    headers: alice.headers,
  });
  assert.ok(profileRes.json().safetyFloors.minKcal >= 1500);
  assert.equal("webhookToken" in profileRes.json(), false);
  assert.equal("webhookConnected" in profileRes.json(), false);

  // Legacy weight webhook endpoint is removed (guarded by auth)
  const legacyHook = await app.inject({
    method: "POST",
    url: "/api/v1/webhooks/weight/any-token",
    payload: { weightKg: 72.0 },
  });
  assert.equal(legacyHook.statusCode, 401);

  // Trend endpoint
  const trend = await app.inject({
    method: "GET",
    url: "/api/v1/trend?days=20",
    headers: alice.headers,
  });
  assert.equal(trend.statusCode, 200);
  assert.equal(trend.json().days, 20);
  assert.equal(trend.json().series.length, 20);
  assert.equal(trend.json().calibration.status, "cold_start_locked");

  // Full export
  const exported = await app.inject({
    method: "GET",
    url: "/api/v1/export",
    headers: alice.headers,
  });
  assert.equal(exported.statusCode, 200);
  assert.equal(exported.json().version, "2.0.0");
  assert.equal(exported.json().weightLogs.length, 2);

  await app.close();
});

test("确定性聚餐安全补救预览与应用：守住 IOC 底线、每日扣减封顶、生效到次日预算", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  const putProfileRes = await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: {
      sex: "male",
      age: 28,
      heightCm: 178,
      weightKg: 75,
      activityLevel: "active",
      goal: "cut",
      goalRatePct: -18,
    },
  });
  assert.equal(putProfileRes.statusCode, 200);
  assert.ok(putProfileRes.json().safetyFloors.minKcal >= 1500);

  const previewRes = await app.inject({
    method: "POST",
    url: "/api/v1/remediation/preview",
    headers: alice.headers,
    payload: { date: "2026-12-26", excessKcal: 1200, proteinDeficitG: 26, spreadDays: 3 },
  });
  assert.equal(previewRes.statusCode, 200);
  const preview = previewRes.json();
  assert.equal(preview.options.length, 3);
  assert.equal(preview.proteinRescue.triggered, true);

  const optB = preview.options.find((o) => o.code === "B");
  const optC = preview.options.find((o) => o.code === "C");
  // Hard cap: <= 300 kcal/day, remainder written off rather than stretching > 4 days
  assert.ok(Math.abs(optB.dailyDeltaKcal) <= 300);
  assert.ok(optB.writtenOffKcal > 0);
  assert.ok(optB.dailyAdjustments.every((d) => d.targetKcal >= preview.safetyFloors.minKcal));
  assert.ok(optC.exerciseNetKcal <= 300);

  // Apply option B -> affects 2026-12-27 target in GET /api/v1/today
  const applyRes = await app.inject({
    method: "POST",
    url: "/api/v1/remediation/apply",
    headers: alice.headers,
    payload: { date: "2026-12-26", optionCode: "B", excessKcal: 1200, spreadDays: 3 },
  });
  assert.equal(applyRes.statusCode, 201);

  const nextDay = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-27",
    headers: alice.headers,
  });
  assert.equal(nextDay.statusCode, 200);
  assert.ok(nextDay.json().activeRemediation);
  assert.ok(nextDay.json().targets.remediationDeltaKcal < 0);
  assert.ok(nextDay.json().targets.kcal >= preview.safetyFloors.minKcal);

  await app.close();
});

test("AI 助手 parse-meal（multipart 二进制图片 + 记忆注入 + 双轨 40% 自检 + 严禁写库 + 3MB 上限）", async () => {
  const repository = new MemoryRepository();
  let capturedPrompt = "";
  const fetchImpl = async (_url, options) => {
    const reqBody = JSON.parse(options.body);
    const userMsg = reqBody.messages.find((m) => m.role === "user");
    capturedPrompt = Array.isArray(userMsg?.content)
      ? userMsg.content[0].text
      : String(userMsg?.content || "");
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "米饭配炒鸡胸",
                confidence: "high",
                summary: "已拆解熟米饭与炒鸡胸，待确认入账。",
                ingredients: [
                  // Matches CFCT cooked_steamed 熟米饭 (200g -> 232 kcal) while AI estimates 500 kcal (>40% deviation -> needsConfirmation!)
                  {
                    name: "熟米饭",
                    state: "cooked_steamed",
                    weightBasis: "edible",
                    grams: 200,
                    porosityClass: "none",
                    kcal: 500,
                    proteinG: 5,
                    carbsG: 110,
                    fatG: 1,
                  },
                  {
                    name: "鸡胸肉",
                    state: "cooked_stirfried",
                    weightBasis: "edible",
                    grams: 150,
                    porosityClass: "dense",
                    kcal: 320,
                    proteinG: 45,
                    carbsG: 1,
                    fatG: 14,
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  await app.inject({
    method: "PUT",
    url: "/api/v1/memory",
    headers: alice.headers,
    payload: { summaryText: "我家用小号陶瓷碗，一碗熟米饭约 180g，习惯少油" },
  });

  // 1) Multipart binary upload (valid minimal JPEG container)
  const fakeJpeg = Buffer.concat([
    Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00,
      0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    ]),
    Buffer.alloc(1024, 0x11),
    Buffer.from([0xff, 0xd9]),
  ]);
  const mp = buildMultipartPayload({
    fields: { description: "一碗米饭和炒鸡胸", mealSlot: "lunch", oilTier: "normal" },
    file: { field: "image", filename: "lunch.jpg", mime: "image/jpeg", buffer: fakeJpeg },
  });
  const parsed = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: { ...alice.headers, ...mp.headers },
    payload: mp.payload,
  });
  assert.equal(parsed.statusCode, 200);
  assert.match(capturedPrompt, /小号陶瓷碗/);
  const preview = parsed.json().preview;
  assert.equal(preview.needsConfirmation, true); // >40% dual-track deviation triggered!
  assert.ok(preview.items.some((i) => i.absorbedOilG > 0));
  assert.equal(parsed.json().quota.remaining, 99);

  // Must NEVER write directly into meal_logs!
  const mealsAfterParse = await repository.listMealsInRange(
    alice.user.id,
    "2020-01-01",
    "2030-01-01",
  );
  assert.equal(mealsAfterParse.length, 0);

  // 2) Oversized image (>3MB) rejected with 413
  const bigJpeg = Buffer.alloc(3 * 1024 * 1024 + 512, 2);
  const bigMp = buildMultipartPayload({
    fields: { description: "大图" },
    file: { field: "image", filename: "big.jpg", mime: "image/jpeg", buffer: bigJpeg },
  });
  const tooBig = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: { ...alice.headers, ...bigMp.headers },
    payload: bigMp.payload,
  });
  assert.equal(tooBig.statusCode, 413);

  await app.close();
});

test("AI 助手 ocr-label（GB 28050 kJ 自动转 kcal 与超 25% 阻断）、decide 与 SSE chat 流式输出", async () => {
  const repository = new MemoryRepository();
  let callNum = 0;
  const fetchImpl = async (_url, options) => {
    callNum += 1;
    const req = JSON.parse(options.body);
    // Call 1: OCR kJ label (valid)
    if (callNum === 1) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "0蔗糖希腊酸奶",
                  brand: "简爱",
                  basis: "per_100g",
                  servingSizeG: 135,
                  energyValue: 264,
                  energyUnit: "kJ",
                  proteinG: 10.0,
                  carbsG: 4.0,
                  fatG: 0.8,
                  fiberG: 0,
                  sodiumMg: 45,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // Call 2: Decide mode
    if (callNum === 2) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply:
                    "第一行：今晚重点补足蛋白质。\n第二行：优先选清蒸或少油做法。\n第三行应该被截断",
                  recommendations: [
                    {
                      id: "rec-1",
                      title: "鸡胸肉配西兰花",
                      subtitle: "高蛋白低脂稳收尾",
                      kcal: 420,
                      proteinG: 46,
                      carbsG: 32,
                      fatG: 10,
                      tags: ["高蛋白"],
                      items: ["熟鸡胸肉 150g", "西兰花 200g"],
                      reason: "完美贴合剩余预算",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    // Call 3: SSE Streaming Chat returning delta + memory_suggestion card
    assert.equal(req.stream, true);
    const sseChunks = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: "好的，已为你整理" } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: "饮食记忆卡更新建议。" } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '<CARD_JSON>{"type":"memory_suggestion","payload":{"proposedSummaryText":"平时外食偏好少油，蛋白粉每勺30g","reason":"便于后续精准估算"}}</CARD_JSON>' } }] })}\n\n`,
      `data: [DONE]\n\n`,
    ].join("");
    return new Response(sseChunks, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  // 1) OCR label
  const ocr = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/ocr-label",
    headers: alice.headers,
    payload: { rawText: "每100g 能量 264kJ 蛋白质 10g 碳水 4g 脂肪 0.8g", barcode: "6988888" },
  });
  assert.equal(ocr.statusCode, 200);
  assert.equal(ocr.json().preview.convertedFromKj, true);
  assert.equal(ocr.json().preview.blocked, false);
  assert.ok(Math.abs(ocr.json().preview.per100g.kcal - 63.1) < 0.2);

  // 2) Decide
  const decide = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/decide",
    headers: alice.headers,
    payload: { mode: "fridge", prompt: "冰箱有鸡胸肉和西兰花" },
  });
  assert.equal(decide.statusCode, 200);
  assert.equal(decide.json().reply.split("\n").length, 2); // Capped strictly at 2 lines
  assert.equal(decide.json().recommendations.length, 1);

  // 3) SSE chat
  const chat = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/chat",
    headers: { ...alice.headers, accept: "text/event-stream" },
    payload: { message: "记住我蛋白粉一勺 30 克，外食偏少油" },
  });
  assert.equal(chat.statusCode, 200);
  assert.match(chat.headers["content-type"], /text\/event-stream/);
  assert.match(chat.body, /event: delta/);
  assert.match(chat.body, /event: card/);
  assert.match(chat.body, /memory_suggestion/);
  assert.match(chat.body, /event: done/);

  // Memory card MUST NOT have been auto-mutated by AI chat!
  const mem = await app.inject({ method: "GET", url: "/api/v1/memory", headers: alice.headers });
  assert.equal(mem.json().summaryText, "");

  await app.close();
});

test("AI 轻量 FIFO 等待队列（第 3 个并发不直接 503，按顺序放行）与客户端断连自动 Abort 上游", async () => {
  const repository = new MemoryRepository();
  const order = [];
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise((r) => {
    markFirstStarted = r;
  });
  const firstHold = new Promise((r) => {
    releaseFirst = r;
  });

  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    const userMsg = body.messages.find((m) => m.role === "user");
    const text = String(userMsg?.content || "");
    if (text.includes("第一餐")) {
      order.push("start-1");
      markFirstStarted();
      await firstHold;
      order.push("end-1");
    } else {
      order.push("start-2");
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "测试餐",
                confidence: "high",
                summary: "OK",
                ingredients: [
                  {
                    name: "苹果",
                    state: "raw",
                    weightBasis: "edible",
                    grams: 150,
                    porosityClass: "none",
                    kcal: 78,
                    proteinG: 0.4,
                    carbsG: 20,
                    fatG: 0.3,
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const app = await buildApp({
    config: { ...baseConfig, aiMaxConcurrent: 1, aiMaxQueue: 4 },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const req1 = app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice.headers,
    payload: { description: "第一餐苹果" },
  });
  await firstStarted;
  // Second concurrent request queues cleanly in FIFO instead of immediate 503!
  const req2 = app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice.headers,
    payload: { description: "第二餐苹果" },
  });
  await new Promise((r) => setTimeout(r, 20));
  const statusWhileQueued = await app.inject({
    method: "GET",
    url: "/api/v1/ai/status",
    headers: alice.headers,
  });
  assert.equal(statusWhileQueued.json().activeRequests, 1);
  assert.equal(statusWhileQueued.json().queuedRequests, 1);

  releaseFirst();
  const [res1, res2] = await Promise.all([req1, req2]);
  assert.equal(res1.statusCode, 200);
  assert.equal(res2.statusCode, 200);
  assert.deepEqual(order, ["start-1", "end-1", "start-2"]);
  await app.close();
});

test("AI 同输入并发 in-flight 去重（只调一次上游、只扣一次额度）与队列满返回 503", async () => {
  const repository = new MemoryRepository();
  let calls = 0;
  let releaseReq;
  let markStarted;
  const started = new Promise((r) => {
    markStarted = r;
  });
  const hold = new Promise((r) => {
    releaseReq = r;
  });

  const fetchImpl = async () => {
    calls += 1;
    markStarted();
    await hold;
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: "苹果",
                confidence: "high",
                summary: "OK",
                ingredients: [
                  {
                    name: "苹果",
                    state: "raw",
                    weightBasis: "edible",
                    grams: 150,
                    porosityClass: "none",
                    kcal: 78,
                    proteinG: 0.4,
                    carbsG: 20.7,
                    fatG: 0.3,
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const app = await buildApp({
    config: { ...baseConfig, aiDailyLimit: 5, aiMaxConcurrent: 1, aiMaxQueue: 0 },
    repository,
    fetchImpl,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const r1 = app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice.headers,
    payload: { description: "一个红富士苹果" },
  });
  await started;
  // Identical concurrent request coalesces in-flight without consuming a second slot or quota
  const r2 = app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice.headers,
    payload: { description: "一个红富士苹果" },
  });
  // Different concurrent request when maxQueue=0 immediately gets 503
  const busy = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/parse-meal",
    headers: alice.headers,
    payload: { description: "一根香蕉" },
  });
  assert.equal(busy.statusCode, 503);

  releaseReq();
  const [res1, res2] = await Promise.all([r1, r2]);
  assert.equal(res1.statusCode, 200);
  assert.equal(res2.statusCode, 200);
  assert.equal(calls, 1);
  assert.equal(res1.json().cached, false);
  assert.equal(res2.json().cached, true);
  assert.equal(res1.json().quota.remaining, 4);
  assert.equal(res2.json().quota.remaining, 4);

  await app.close();
});

test("聚餐补救方案 A 一键翻篇标记当日为 feast；chat 非流式 JSON 返回改账预览卡且不直接修改数据库", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content:
                '已为你预览改成少油版，点击下方确认生效。<CARD_JSON>{"type":"meal_edit_preview","payload":{"oilTier":"light","rinsed":false,"note":"改成少油"}}</CARD_JSON>',
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository);

  const mealRes = await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      logDate: "2026-12-26",
      mealSlot: "dinner",
      title: "火锅聚餐",
      oilTier: "heavy",
      items: [
        {
          name: "肥牛卷",
          state: "cooked_boiled",
          grams: 300,
          kcal: 960,
          proteinG: 48,
          carbsG: 2,
          fatG: 84,
        },
      ],
    },
  });
  const mealId = mealRes.json().meal.id;

  // Apply Option A -> dayStatus becomes 'feast'
  const applyA = await app.inject({
    method: "POST",
    url: "/api/v1/remediation/apply",
    headers: alice.headers,
    payload: { date: "2026-12-26", optionCode: "A", excessKcal: 650 },
  });
  assert.equal(applyA.statusCode, 201);
  const todayAfter = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-26",
    headers: alice.headers,
  });
  assert.equal(todayAfter.json().dayStatus, "feast");

  // Non-streaming JSON chat returns meal_edit_preview without mutating DB
  const chatJson = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/chat",
    headers: alice.headers,
    payload: { message: "把晚餐改成少油", mealId, stream: false },
  });
  assert.equal(chatJson.statusCode, 200);
  assert.equal(chatJson.json().card.type, "meal_edit_preview");
  const mealUnchanged = await repository.getMealById(alice.user.id, mealId);
  assert.equal(mealUnchanged.oilTier, "heavy");

  await app.close();
});

test("真实 HTTP 客户端断开连接时中止上游 AI 请求并释放队列槽位", async () => {
  const repository = new MemoryRepository();
  let upstreamAborted = false;
  let markStarted;
  const started = new Promise((r) => {
    markStarted = r;
  });
  let callIndex = 0;

  const app = await buildApp({
    config: { ...baseConfig, aiMaxConcurrent: 1, aiMaxQueue: 2 },
    repository,
    logger: false,
    fetchImpl: async (_url, opts) => {
      callIndex += 1;
      if (callIndex === 1) {
        markStarted();
        return new Promise((_res, rej) => {
          opts.signal.addEventListener(
            "abort",
            () => {
              upstreamAborted = true;
              rej(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: "香蕉",
                  confidence: "high",
                  summary: "OK",
                  ingredients: [
                    {
                      name: "香蕉",
                      state: "raw",
                      weightBasis: "edible",
                      grams: 100,
                      porosityClass: "none",
                      kcal: 89,
                      proteinG: 1.1,
                      carbsG: 22.8,
                      fatG: 0.3,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  await createUserAccount({ repository, username: "alice", password: "strong-password-1" });
  const baseURL = await app.listen({ host: "127.0.0.1", port: 0 });
  try {
    const loginRes = await fetch(`${baseURL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "alice", password: "strong-password-1" }),
    });
    const { token } = await loginRes.json();

    const ac = new AbortController();
    const abortedCall = fetch(`${baseURL}/api/v1/assistant/parse-meal`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ description: "一根香蕉" }),
      signal: ac.signal,
    }).catch((e) => e);

    await started;
    ac.abort();
    const err = await abortedCall;
    assert.equal(err.name, "AbortError");

    for (let i = 0; i < 30 && !upstreamAborted; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(upstreamAborted, true);

    const followUp = await fetch(`${baseURL}/api/v1/assistant/parse-meal`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ description: "另一根香蕉" }),
    });
    assert.equal(followUp.status, 200);
    assert.equal((await followUp.json()).preview.title, "香蕉");
  } finally {
    await app.close();
  }
});

test("推送订阅与低打扰提醒配置（maxPerDay 硬限 <= 2）与清除缓存", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({
    config: { ...baseConfig, pushAllowedHosts: ["push.example.com"] },
    repository,
    pushLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    logger: false,
  });
  const alice = await createAuthedUser(app, repository);

  const subRes = await app.inject({
    method: "POST",
    url: "/api/v1/push/subscribe",
    headers: alice.headers,
    payload: {
      subscription: {
        endpoint: "https://push.example.com/sub/abc",
        keys: { p256dh: "p256dh-key", auth: "auth-key" },
      },
    },
  });
  assert.equal(subRes.statusCode, 201);
  assert.equal(subRes.json().vapidPublicKey, "BTestVapidPublicKey123");

  const putRemInvalid = await app.inject({
    method: "PUT",
    url: "/api/v1/reminders",
    headers: alice.headers,
    payload: { enabled: true, maxPerDay: 9, lunchTime: "12:15", dinnerTime: "18:45" },
  });
  assert.equal(putRemInvalid.statusCode, 400);

  const putRem = await app.inject({
    method: "PUT",
    url: "/api/v1/reminders",
    headers: alice.headers,
    payload: { enabled: true, maxPerDay: 2, lunchTime: "12:15", dinnerTime: "18:45" },
  });
  assert.equal(putRem.statusCode, 200);
  assert.equal(putRem.json().rule.maxPerDay, 2);
  assert.equal(putRem.json().vapidPublicKey, "BTestVapidPublicKey123");
  assert.equal(putRem.json().pushSubscribed, true);
  assert.equal(putRem.json().subscriptionCount, 1);

  const getRem = await app.inject({
    method: "GET",
    url: "/api/v1/reminders",
    headers: alice.headers,
  });
  assert.equal(getRem.statusCode, 200);
  assert.equal(getRem.json().pushSubscribed, true);
  assert.equal(getRem.json().vapidPublicKey, "BTestVapidPublicKey123");

  await repository.saveAnalysis(alice.user.id, "parse_meal", "h1", { dummy: true });
  const cleared = await app.inject({
    method: "DELETE",
    url: "/api/v1/ai/cache",
    headers: alice.headers,
  });
  assert.equal(cleared.statusCode, 200);
  assert.equal(cleared.json().analysesCleared, 1);

  await app.close();
});

test("POST /api/v1/push/subscribe 严格拦截非 HTTPS、非 443、凭证、IP 字面量、非白名单与内网解析，并强制单用户 5 订阅上限", async () => {
  const repository = new MemoryRepository();
  const dnsMap = new Map([
    ["fcm.googleapis.com", [{ address: "142.250.190.10", family: 4 }]],
    ["updates.push.services.mozilla.com", [{ address: "34.117.65.55", family: 4 }]],
    ["web.push.apple.com", [{ address: "17.57.144.22", family: 4 }]],
    ["wns2-bl2p.notify.windows.com", [{ address: "52.168.117.169", family: 4 }]],
    ["rebind.push.apple.com", [{ address: "169.254.169.254", family: 4 }]],
    ["private.notify.windows.com", [{ address: "10.0.0.5", family: 4 }]],
    ["ipv6-ula.push.services.mozilla.com", [{ address: "fd12:3456:789a::1", family: 6 }]],
    ["nxdomain.push.apple.com", null],
  ]);
  const pushLookup = async (hostname) => {
    const entry = dnsMap.get(hostname);
    if (!entry) {
      const err = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
      err.code = "ENOTFOUND";
      throw err;
    }
    return entry;
  };

  const app = await buildApp({ config: baseConfig, repository, pushLookup, logger: false });
  const alice = await createAuthedUser(app, repository);

  const rejectedEndpoints = [
    "http://cli-proxy-api:8317/v1",
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "https://169.254.169.254/latest/meta-data/",
    "https://127.0.0.1/push",
    "https://[::1]/push",
    "https://evil.example.com/push",
    "https://evilfcm.googleapis.com/fcm/send/abc",
    `https://fcm.googleapis.com/fcm/send/${"a".repeat(2050)}`,
    "https://rebind.push.apple.com/sub/meta",
    "https://private.notify.windows.com/sub/rfc1918",
    "https://ipv6-ula.push.services.mozilla.com/sub/ula",
    "https://nxdomain.push.apple.com/sub/missing",
  ];

  for (const endpoint of rejectedEndpoints) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/push/subscribe",
      headers: alice.headers,
      payload: {
        subscription: {
          endpoint,
          keys: { p256dh: "p256dh-key", auth: "auth-key" },
        },
      },
    });
    assert.equal(res.statusCode, 400, `Expected 400 for ${endpoint}`);
    const bodyText = res.body;
    assert.equal(bodyText.includes("169.254.169.254"), false, "Must not leak metadata IP");
    assert.equal(bodyText.includes("10.0.0.5"), false, "Must not leak private IP");
    assert.equal(bodyText.includes("fd12:3456"), false, "Must not leak IPv6 ULA");
    assert.equal(bodyText.includes("ENOTFOUND"), false, "Must not leak DNS error details");
  }
  assert.equal((await repository.listPushSubscriptions(alice.user.id)).length, 0);

  // Legitimate browser endpoints succeed and cap at 5 subscriptions per user
  const validEndpoints = [
    "https://fcm.googleapis.com/fcm/send/sub-1",
    "https://updates.push.services.mozilla.com/wpush/v2/sub-2",
    "https://web.push.apple.com/sub-3",
    "https://wns2-bl2p.notify.windows.com/w/?token=sub-4",
    "https://fcm.googleapis.com:443/fcm/send/sub-5",
    "https://web.push.apple.com/sub-6",
  ];
  for (const endpoint of validEndpoints) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/push/subscribe",
      headers: alice.headers,
      payload: {
        subscription: {
          endpoint,
          keys: { p256dh: "p256dh-key", auth: "auth-key" },
        },
      },
    });
    assert.equal(res.statusCode, 201, `Expected 201 for ${endpoint}`);
  }

  const stored = await repository.listPushSubscriptions(alice.user.id);
  assert.equal(stored.length, 5);
  assert.equal(
    stored.some((s) => s.endpoint === validEndpoints[0]),
    false,
    "Oldest subscription should be evicted",
  );
  assert.equal(
    stored.some((s) => s.endpoint === validEndpoints[5]),
    true,
    "6th subscription should be retained",
  );

  await app.close();
});

test("能量定标引擎与闭环校准：US Navy 围度体脂、NEAT 分解、周守恒碳循、7天早期纠偏及 apply 路由", async () => {
  // 1. Hodgdon & Beckett (1984) US Navy body fat equation
  const maleBf = estimateBodyFatFromCircumference({
    sex: "male",
    heightCm: 180,
    waistCm: 88,
    neckCm: 37,
  });
  assert.equal(maleBf?.method, "us_navy_1984");
  assert.ok(maleBf.bodyFatPct > 17 && maleBf.bodyFatPct < 21, `male BF=${maleBf.bodyFatPct}`);
  const femaleBf = estimateBodyFatFromCircumference({
    sex: "female",
    heightCm: 165,
    waistCm: 72,
    neckCm: 32,
    hipCm: 95,
  });
  assert.equal(femaleBf?.method, "us_navy_1984");
  assert.ok(
    femaleBf.bodyFatPct > 23 && femaleBf.bodyFatPct < 29,
    `female BF=${femaleBf.bodyFatPct}`,
  );

  // 2. Decomposed TDEE: sedentary/light office worker (6000 steps, 2x lift) << old flat 1.55 (2658)
  const baseProfile = {
    sex: "male",
    age: 28,
    heightCm: 180,
    weightKg: 72.5,
    bodyFatPct: null,
    activityLevel: "moderate",
    goal: "maintain",
    goalRatePct: 0,
    bmrFormula: "mifflin_st_jeor",
    trainingDayCarbSplit: true,
    proteinGPerKg: 2.0,
    fatGPerKg: 0.75,
    currentTdeeKcal: null,
  };
  const decomposed = estimateDecomposedTdee({
    profile: baseProfile,
    dailySteps: 6000,
    trainingSessionsPerWeek: 2,
    physiqueHint: "soft_midsection",
  });
  assert.equal(decomposed.resolvedNeatBand, "light");
  assert.equal(decomposed.bmrFormulaUsed, "katch_mcardle");
  assert.equal(decomposed.bodyFatPct, 23);
  assert.ok(
    decomposed.formulaTdeeKcal < 2350 && decomposed.formulaTdeeKcal > 1950,
    `formula=${decomposed.formulaTdeeKcal}`,
  );

  // 3. Weekly-conserved carb split: 2 training + 5 rest ~= 7 * avg
  const calProfile = { ...baseProfile, currentTdeeKcal: 2200, goal: "cut", goalRatePct: -10 };
  const tTrain = calculateDailyTargets(calProfile, { dayType: "training", trainingDaysPerWeek: 2 });
  const tRest = calculateDailyTargets(calProfile, { dayType: "rest", trainingDaysPerWeek: 2 });
  assert.equal(tTrain.goalRatePct, -10);
  const weeklyActual = 2 * tTrain.kcal + 5 * tRest.kcal;
  const weeklyAvg = 7 * Math.round(2200 * 0.9);
  assert.ok(
    Math.abs(weeklyActual - weeklyAvg) <= 15,
    `weekly conservation off: ${weeklyActual} vs ${weeklyAvg}`,
  );

  // 4. 7-day early check triggers when observed intake vs EMA diverges by >= 200 kcal
  const endDate = "2026-12-27";
  const weightLogs = [];
  const dailyCaloriesByDate = new Map();
  const dailyLowConfCaloriesByDate = new Map();
  const dayStatusesByDate = new Map();
  for (let i = 7; i >= 0; i -= 1) {
    const d = addDays(endDate, -i);
    weightLogs.push({ logDate: d, weightKg: 72.5, bodyFatPct: null, source: "manual" });
    if (i < 7) dailyCaloriesByDate.set(d, 2000);
    dayStatusesByDate.set(d, { date: d, dayStatus: "complete", dayType: "rest" });
  }
  const early = calculateTrendAndCalibration({
    profile: baseProfile, // cold start = 2658
    weightLogs,
    dailyCaloriesByDate,
    dailyLowConfCaloriesByDate,
    dayStatusesByDate,
    days: 20,
    todayDate: endDate,
  });
  assert.equal(early.calibration.status, "early_check");
  assert.equal(early.calibration.canApplyCalibration, true);
  assert.ok(early.calibration.recommendedTdeeKcal < 2658);

  // 5. HTTP POST /api/v1/trend/calibration/apply persists currentTdeeKcal & rejects cold start without override
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const bob = await createAuthedUser(app, repository, { username: "bob_cal" });

  const coldReject = await app.inject({
    method: "POST",
    url: "/api/v1/trend/calibration/apply",
    headers: bob.headers,
    payload: {},
  });
  assert.equal(coldReject.statusCode, 409);

  const manualApply = await app.inject({
    method: "POST",
    url: "/api/v1/trend/calibration/apply",
    headers: bob.headers,
    payload: { tdeeKcal: 2180 },
  });
  assert.equal(manualApply.statusCode, 200);
  assert.equal(manualApply.json().profile.currentTdeeKcal, 2180);
  assert.equal(manualApply.json().targets.tdeeKcal, 2180);
  assert.equal(manualApply.json().calibration.tdeeSource, "calibrated");

  const invalidTdee = await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: bob.headers,
    payload: { currentTdeeKcal: 500 },
  });
  assert.equal(invalidTdee.statusCode, 400);

  await app.close();
});

test("次日早间轻量衔接（漏记保护 mark_rough / 超标衔接 flip_page & gentle_spread / 力训确认与顺延 defer_training_to_today）", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, { username: "alice_handoff" });

  await app.inject({
    method: "PUT",
    url: "/api/v1/profile",
    headers: alice.headers,
    payload: {
      sex: "male",
      age: 28,
      heightCm: 180,
      weightKg: 72,
      activityLevel: "light",
      goal: "cut",
      goalRatePct: -15,
      currentTdeeKcal: 2200,
      trainingDayCarbSplit: true,
      onboardingCompleted: true,
    },
  });

  // 1. Flow A: Suspected incomplete log (620 kcal on 2026-12-21) -> morning of 2026-12-22 prompts incomplete_log -> mark_rough excludes from calibration
  await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-21",
      mealSlot: "breakfast",
      title: "只记了早饭",
      oilTier: "light",
      rinsed: false,
      items: [
        {
          name: "全麦吐司+鸡蛋",
          state: "ready_to_eat",
          grams: 240,
          kcal: 620,
          proteinG: 32,
          carbsG: 68,
          fatG: 18,
        },
      ],
    },
  });
  const day22 = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-22",
    headers: alice.headers,
  });
  assert.equal(day22.statusCode, 200);
  assert.equal(day22.json().yesterdayHandoff?.kind, "incomplete_log");
  assert.equal(day22.json().yesterdayHandoff?.yesterdayDate, "2026-12-21");

  const resolveRough = await app.inject({
    method: "POST",
    url: "/api/v1/today/handoff",
    headers: alice.headers,
    payload: { date: "2026-12-22", action: "mark_rough" },
  });
  assert.equal(resolveRough.statusCode, 200);
  assert.equal(resolveRough.json().yesterdayHandoff, null);
  const status21 = await repository.getDayStatus(alice.user.id, "2026-12-21");
  assert.equal(status21.dayStatus, "rough");

  // 2. Flow B1: Excess budget (2550 kcal on 2026-12-23) -> flip_page resolves and does NOT linger on activeRemediation next day
  await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-23",
      mealSlot: "dinner",
      title: "周末火锅聚餐",
      oilTier: "heavy",
      rinsed: false,
      items: [
        {
          name: "火锅套餐",
          state: "cooked_boiled",
          grams: 900,
          kcal: 2550,
          proteinG: 120,
          carbsG: 210,
          fatG: 130,
        },
      ],
    },
  });
  const day24 = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-24",
    headers: alice.headers,
  });
  assert.equal(day24.json().yesterdayHandoff?.kind, "excess_budget");
  const flipRes = await app.inject({
    method: "POST",
    url: "/api/v1/today/handoff",
    headers: alice.headers,
    payload: { date: "2026-12-24", action: "flip_page" },
  });
  assert.equal(flipRes.statusCode, 200);
  assert.equal(flipRes.json().yesterdayHandoff, null);
  assert.equal(
    flipRes.json().activeRemediation,
    null,
    "方案 A 翻篇不应在次日永久占据 activeRemediation",
  );
  assert.equal((await repository.getDayStatus(alice.user.id, "2026-12-23")).dayStatus, "feast");

  // 3. Flow B2: Excess budget (2600 kcal on 2026-12-25) -> gentle_spread applies 3-day deduction starting today (2026-12-26)
  await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-25",
      mealSlot: "dinner",
      title: "聚餐大餐",
      oilTier: "heavy",
      rinsed: false,
      items: [
        {
          name: "烤肉大餐",
          state: "cooked_baked",
          grams: 850,
          kcal: 2600,
          proteinG: 130,
          carbsG: 180,
          fatG: 145,
        },
      ],
    },
  });
  const day26Before = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-26",
    headers: alice.headers,
  });
  assert.equal(day26Before.json().yesterdayHandoff?.kind, "excess_budget");
  const spreadRes = await app.inject({
    method: "POST",
    url: "/api/v1/today/handoff",
    headers: alice.headers,
    payload: { date: "2026-12-26", action: "gentle_spread" },
  });
  assert.equal(spreadRes.statusCode, 200);
  assert.equal(spreadRes.json().yesterdayHandoff, null);
  assert.equal(spreadRes.json().activeRemediation?.optionCode, "B");
  assert.ok(spreadRes.json().targets.remediationDeltaKcal < 0);

  // 4. Flow C: Scheduled training on 2026-12-30 (no active remediation left by 2026-12-31) + rest on 2026-12-31 -> defer_training_to_today flips both & boosts today carbs
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-30",
    dayType: "training",
    eventType: "normal",
    bufferKcal: 0,
  });
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-31",
    dayType: "rest",
    eventType: "normal",
    bufferKcal: 0,
  });
  await app.inject({
    method: "POST",
    url: "/api/v1/meals",
    headers: alice.headers,
    payload: {
      date: "2026-12-30",
      mealSlot: "lunch",
      title: "常规饮食",
      oilTier: "light",
      rinsed: false,
      items: [
        {
          name: "鸡胸米饭",
          state: "cooked_boiled",
          grams: 550,
          kcal: 1850,
          proteinG: 145,
          carbsG: 205,
          fatG: 48,
        },
      ],
    },
  });

  const day31Before = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-31",
    headers: alice.headers,
  });
  assert.equal(day31Before.json().dayType, "rest");
  assert.equal(day31Before.json().yesterdayHandoff?.kind, "training_check");
  const restCarbs = day31Before.json().targets.carbsG;

  const deferRes = await app.inject({
    method: "POST",
    url: "/api/v1/today/handoff",
    headers: alice.headers,
    payload: { date: "2026-12-31", action: "defer_training_to_today" },
  });
  assert.equal(deferRes.statusCode, 200);
  assert.equal(deferRes.json().yesterdayHandoff, null);
  assert.equal(deferRes.json().dayType, "training");
  assert.ok(deferRes.json().targets.carbsG > restCarbs, "顺延力训到今天后，今日碳水配额应立即上调");
  assert.equal((await repository.getWeeklySchedule(alice.user.id, "2026-12-30"))?.dayType, "rest");
  assert.equal(
    (await repository.getWeeklySchedule(alice.user.id, "2026-12-31"))?.dayType,
    "training",
  );

  await app.close();
});

test("多餐次复用昨天：支持早饭/晚饭/加餐、无午饭兜底及 yesterdayMeals 预览返回", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  // Seed yesterday (2026-12-25) with breakfast, dinner, and snack (NO lunch)
  const seedMeals = [
    {
      logDate: "2026-12-25",
      mealSlot: "breakfast",
      title: "水煮蛋燕麦",
      oilTier: "light",
      items: [
        {
          name: "燕麦",
          state: "dried",
          grams: 50,
          kcal: 189,
          proteinG: 6.9,
          carbsG: 33.1,
          fatG: 3.4,
        },
      ],
    },
    {
      logDate: "2026-12-25",
      mealSlot: "dinner",
      title: "香煎鸡胸糙米饭",
      oilTier: "light",
      items: [
        {
          name: "鸡胸肉",
          state: "cooked_stirfried",
          grams: 160,
          kcal: 308,
          proteinG: 42.5,
          carbsG: 1.0,
          fatG: 10.2,
        },
      ],
    },
    {
      logDate: "2026-12-25",
      mealSlot: "snack",
      title: "乳清蛋白配香蕉",
      oilTier: "light",
      items: [
        {
          name: "乳清蛋白粉",
          state: "dried",
          grams: 40,
          kcal: 152,
          proteinG: 32,
          carbsG: 2,
          fatG: 1,
        },
      ],
    },
  ];

  for (const payload of seedMeals) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/meals",
      headers: alice.headers,
      payload,
    });
    assert.equal(res.statusCode, 201);
  }

  // GET /api/v1/today returns yesterdayMeals with mealSlot and preserves yesterdayLunch with mealSlot
  const todayRes = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-26",
    headers: alice.headers,
  });
  assert.equal(todayRes.statusCode, 200);
  const todayBody = todayRes.json();
  assert.equal(todayBody.yesterdayMeals.length, 3);
  assert.deepEqual(
    todayBody.yesterdayMeals.map((m) => m.mealSlot),
    ["breakfast", "dinner", "snack"],
  );
  assert.ok(
    todayBody.yesterdayMeals.every((m) =>
      Boolean(m.id && m.title && typeof m.kcal === "number" && typeof m.proteinG === "number"),
    ),
  );
  assert.ok(todayBody.yesterdayLunch);
  assert.equal(todayBody.yesterdayLunch.mealSlot, "snack");

  // Repeat breakfast, dinner, and snack explicitly -> all succeed with HTTP 201
  for (const [slot, expectedTitle] of [
    ["breakfast", "水煮蛋燕麦"],
    ["dinner", "香煎鸡胸糙米饭"],
    ["snack", "乳清蛋白配香蕉"],
  ]) {
    const rep = await app.inject({
      method: "POST",
      url: "/api/v1/meals/repeat-yesterday",
      headers: alice.headers,
      payload: { date: "2026-12-26", mealSlot: slot },
    });
    assert.equal(rep.statusCode, 201);
    assert.equal(rep.json().copiedCount, 1);
    assert.equal(rep.json().meals[0].mealSlot, slot);
    assert.equal(rep.json().meals[0].title, expectedTitle);
  }

  // Requesting absent lunch slot explicitly returns HTTP 404
  const missingLunch = await app.inject({
    method: "POST",
    url: "/api/v1/meals/repeat-yesterday",
    headers: alice.headers,
    payload: { date: "2026-12-26", mealSlot: "lunch" },
  });
  assert.equal(missingLunch.statusCode, 404);

  // Omitting mealSlot when lunch is absent still succeeds via time-aware / latest-meal fallback
  const omittedSlot = await app.inject({
    method: "POST",
    url: "/api/v1/meals/repeat-yesterday",
    headers: alice.headers,
    payload: { date: "2026-12-26" },
  });
  assert.equal(omittedSlot.statusCode, 201);
  assert.equal(omittedSlot.json().copiedCount, 1);
  assert.ok(["breakfast", "dinner", "snack"].includes(omittedSlot.json().meals[0].mealSlot));

  await app.close();
});

test("安全回归：team_foods 严格按 userId 隔离，忽略 sharedWithTeam: true，且迁移脚本幂等重置旧数据", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, {
    username: "alice_iso",
    displayName: "Alice Iso",
  });
  const bob = await createAuthedUser(app, repository, {
    username: "bob_iso",
    displayName: "Bob Iso",
  });

  // 1. User A posts a food with sharedWithTeam: true and forceSave: true (mismatched macros allowed for own private food)
  const createAliceFood = await app.inject({
    method: "POST",
    url: "/api/v1/foods/team",
    headers: alice.headers,
    payload: {
      name: "熟鸡胸肉",
      brand: "PoisonBrand",
      barcode: "699999000111",
      state: "cooked_boiled",
      kcalPer100g: 999,
      proteinPer100g: 1,
      carbsPer100g: 1,
      fatPer100g: 1,
      forceSave: true,
      sharedWithTeam: true,
    },
  });
  assert.equal(createAliceFood.statusCode, 201);
  const aliceFood = createAliceFood.json().food;
  assert.equal(
    aliceFood.sharedWithTeam,
    false,
    "POST /api/v1/foods/team must always persist sharedWithTeam: false",
  );

  // Direct repository.createTeamFood with sharedWithTeam: true also persists false
  const directFood = await repository.createTeamFood(alice.user.id, {
    name: "Alice 直写食品",
    barcode: "699999000222",
    state: "ready_to_eat",
    kcalPer100g: 200,
    proteinPer100g: 20,
    carbsPer100g: 20,
    fatPer100g: 4,
    sharedWithTeam: true,
  });
  assert.equal(directFood.sharedWithTeam, false);

  // Even if a pre-migration legacy row has sharedWithTeam: true in storage, read paths must still isolate by userId
  const rawLegacy = repository.teamFoods.get(aliceFood.id);
  rawLegacy.sharedWithTeam = true;

  // User B creates one private food of their own
  const createBobFood = await app.inject({
    method: "POST",
    url: "/api/v1/foods/team",
    headers: bob.headers,
    payload: {
      name: "Bob 自用酸奶",
      barcode: "698888000111",
      state: "ready_to_eat",
      kcalPer100g: 80,
      proteinPer100g: 6,
      carbsPer100g: 8,
      fatPer100g: 2.5,
      sharedWithTeam: true,
    },
  });
  assert.equal(createBobFood.statusCode, 201);
  const bobFood = createBobFood.json().food;
  assert.equal(bobFood.sharedWithTeam, false);

  // 2. User A still sees their own food at tier 0 via search, barcode, and findBestFoodMatch
  const aliceSearch = await app.inject({
    method: "GET",
    url: "/api/v1/foods/search?q=PoisonBrand",
    headers: alice.headers,
  });
  assert.equal(aliceSearch.statusCode, 200);
  assert.equal(aliceSearch.json().foods[0]?.id, aliceFood.id);
  assert.equal(aliceSearch.json().foods[0]?.tier, 0);

  const aliceBarcode = await app.inject({
    method: "GET",
    url: "/api/v1/foods/barcode/699999000111",
    headers: alice.headers,
  });
  assert.equal(aliceBarcode.statusCode, 200);
  assert.equal(aliceBarcode.json().food.id, aliceFood.id);

  // 3. User B NEVER sees User A's foods in search, ScannedFoodsSheet list, barcode lookup, or findBestFoodMatch
  const bobSearchPoison = await app.inject({
    method: "GET",
    url: "/api/v1/foods/search?q=PoisonBrand",
    headers: bob.headers,
  });
  assert.equal(bobSearchPoison.statusCode, 200);
  assert.equal(
    bobSearchPoison.json().foods.some((f) => f.id === aliceFood.id),
    false,
  );

  // ScannedFoodsSheet.tsx calls api.searchFoods("", "all") -> GET /api/v1/foods/search? and filters tier === 0 || Boolean(barcode)
  const bobSheetRes = await app.inject({
    method: "GET",
    url: "/api/v1/foods/search?",
    headers: bob.headers,
  });
  assert.equal(bobSheetRes.statusCode, 200);
  const bobSheetFoods = bobSheetRes.json().foods.filter((f) => f.tier === 0 || Boolean(f.barcode));
  assert.equal(bobSheetFoods.length, 1);
  assert.equal(bobSheetFoods[0].id, bobFood.id);
  assert.equal(
    bobSheetFoods.some((f) => f.id === aliceFood.id || f.id === directFood.id),
    false,
  );

  // User B can edit & delete every item in their ScannedFoodsSheet list, but gets 404 on User A's food
  const bobPatchAlice = await app.inject({
    method: "PATCH",
    url: `/api/v1/foods/team/${aliceFood.id}`,
    headers: bob.headers,
    payload: { name: "Tampered" },
  });
  assert.equal(bobPatchAlice.statusCode, 404);
  const bobDeleteAlice = await app.inject({
    method: "DELETE",
    url: `/api/v1/foods/team/${aliceFood.id}`,
    headers: bob.headers,
  });
  assert.equal(bobDeleteAlice.statusCode, 404);

  const bobPatchOwn = await app.inject({
    method: "PATCH",
    url: `/api/v1/foods/team/${bobFood.id}`,
    headers: bob.headers,
    payload: { servingSizeG: 150 },
  });
  assert.equal(bobPatchOwn.statusCode, 200);
  assert.equal(bobPatchOwn.json().food.servingSizeG, 150);

  const bobDeleteOwn = await app.inject({
    method: "DELETE",
    url: `/api/v1/foods/team/${bobFood.id}`,
    headers: bob.headers,
  });
  assert.equal(bobDeleteOwn.statusCode, 200);

  // User B barcode lookup never returns User A's barcode
  const bobBarcode = await app.inject({
    method: "GET",
    url: "/api/v1/foods/barcode/699999000111",
    headers: bob.headers,
  });
  assert.equal(bobBarcode.statusCode, 404);

  // User B findBestFoodMatch for "熟鸡胸肉" must NOT match User A's poisoned tier-0 row
  const bobBestMatch = await repository.findBestFoodMatch(bob.user.id, {
    name: "熟鸡胸肉",
    state: "cooked_boiled",
  });
  assert.notEqual(bobBestMatch.matchedFood?.id, aliceFood.id);
  assert.notEqual(bobBestMatch.matchedFood?.kcalPer100g, 999);

  // 4. Verify idempotent migration 0004 resets shared_with_team without deleting rows
  const migrationSql = await readFile(
    new URL("../drizzle/0004_v2_isolate_team_foods.sql", import.meta.url),
    "utf8",
  );
  assert.match(
    migrationSql,
    /UPDATE\s+team_foods\s+SET\s+shared_with_team\s*=\s*false\s+WHERE\s+shared_with_team\s*=\s*true/i,
  );
  assert.doesNotMatch(migrationSql, /\bDELETE\s+FROM\b/i);
  assert.doesNotMatch(migrationSql, /\bDROP\s+COLUMN\b/i);

  await app.close();
});

test("体重日期边界校验与历史极端日期防护：拒绝越界日期并返回快速有界的趋势与助手响应", async () => {
  const repository = new MemoryRepository();
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: "趋势正常，继续保持稳定记录。" } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  const app = await buildApp({
    config: baseConfig,
    repository,
    fetchImpl: mockFetch,
    logger: false,
  });
  const alice = await createAuthedUser(app, repository, "weight_bounds_user");
  const todayDate = formatDateInTimeZone(new Date(), baseConfig.defaultTimezone);

  // 1. Out-of-range dates return HTTP 400 (both logDate and date alias)
  const invalidPayloads = [
    { logDate: "0001-01-01", weightKg: 72.0 },
    { logDate: "0100-01-01", weightKg: 72.0 },
    { date: "1999-01-01", weightKg: 72.0 },
    { logDate: "9999-12-31", weightKg: 72.0 },
    { date: addDays(todayDate, 2), weightKg: 72.0 },
    { logDate: addDays(todayDate, -3651), weightKg: 72.0 },
  ];
  for (const payload of invalidPayloads) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/weights",
      headers: alice.headers,
      payload,
    });
    assert.equal(res.statusCode, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
  }

  // 2. Omitted logDate defaults to today; valid recent date and tomorrow (+1d) are accepted
  const defaultTodayRes = await app.inject({
    method: "POST",
    url: "/api/v1/weights",
    headers: alice.headers,
    payload: { weightKg: 72.1 },
  });
  assert.equal(defaultTodayRes.statusCode, 201);
  assert.equal(defaultTodayRes.json().weightLog.logDate, todayDate);

  const tomorrowRes = await app.inject({
    method: "POST",
    url: "/api/v1/weights",
    headers: alice.headers,
    payload: { logDate: addDays(todayDate, 1), weightKg: 72.0 },
  });
  assert.equal(tomorrowRes.statusCode, 201);

  // 3. Legacy extreme dates already stored in repository do not stall /api/v1/trend or /api/v1/assistant/chat
  await repository.upsertWeightLog(alice.user.id, {
    logDate: "0001-01-01",
    weightKg: 80.0,
    source: "manual",
  });
  await repository.upsertWeightLog(alice.user.id, {
    logDate: "9999-12-31",
    weightKg: 55.0,
    source: "manual",
  });

  const trendStart = Date.now();
  const trendRes = await app.inject({
    method: "GET",
    url: "/api/v1/trend?days=20",
    headers: alice.headers,
  });
  const trendElapsedMs = Date.now() - trendStart;
  assert.equal(trendRes.statusCode, 200);
  assert.equal(trendRes.json().series.length, 20);
  assert.equal(trendRes.json().latestWeightKg, 72.1);
  assert.ok(trendElapsedMs < 500, `Expected fast /api/v1/trend (<500ms), got ${trendElapsedMs}ms`);

  const chatStart = Date.now();
  const chatRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/chat",
    headers: alice.headers,
    payload: { message: "帮我看一下最近的体重趋势" },
  });
  const chatElapsedMs = Date.now() - chatStart;
  assert.equal(chatRes.statusCode, 200);
  assert.ok(
    chatElapsedMs < 1000,
    `Expected fast /api/v1/assistant/chat (<1000ms), got ${chatElapsedMs}ms`,
  );

  await app.close();
});
