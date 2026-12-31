import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/app.mjs";
import { DEFAULT_DB_POOL_MAX, readConfig } from "../src/config.mjs";
import { MemoryRepository, PostgresRepository } from "../src/repository.mjs";
import { hashPassword } from "../src/security.mjs";

const baseConfig = {
  port: 0,
  databaseURL: "",
  appOrigin: "https://meal.test",
  corsOrigin: "https://meal.test",
  trustProxy: false,
  aiBaseURL: "https://llm.test/v1",
  aiKey: "sk-query-test",
  aiModel: "deepseek-chat",
  aiVisionBaseURL: "",
  aiVisionKey: "",
  aiVisionModel: "",
  amapApiKey: "",
  amapMaxQps: 2,
  amapCacheTtlHours: 24,
  aiTimeoutMs: 10000,
  aiDailyLimit: 100,
  aiMaxConcurrent: 4,
  aiMaxQueue: 16,
  vapidPublicKey: "",
  vapidPrivateKey: "",
  vapidSubject: "mailto:test@meal.test",
  defaultTimezone: "Asia/Shanghai",
};

/**
 * Wraps a MemoryRepository and counts both repository method invocations and
 * the exact equivalent SQL statements PostgresRepository executes per method.
 */
function createInstrumentedRepository() {
  const inner = new MemoryRepository();
  const tracker = {
    enabled: false,
    sqlQueries: 0,
    authQueries: 0,
    calls: {},
    reset() {
      this.sqlQueries = 0;
      this.authQueries = 0;
      this.calls = {};
    },
  };

  function sqlCost(method, result) {
    if (method === "listMealsInRange" || method === "listMealsByDate") {
      return Array.isArray(result) && result.length > 0 ? 2 : 1;
    }
    if (method === "listSavedPlaces") {
      return Array.isArray(result) && result.length > 0 ? 2 : 1;
    }
    if (method === "getMealById") {
      return result ? 2 : 1;
    }
    if (method === "upsertDayStatus" || method === "applyRemediationPlan") {
      return 2;
    }
    return 1;
  }

  const proxy = new Proxy(inner, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return async (...args) => {
        const result = await value.apply(target, args);
        if (tracker.enabled) {
          if (prop === "authenticate") {
            tracker.authQueries += 1;
          } else {
            tracker.calls[prop] = (tracker.calls[prop] || 0) + 1;
            tracker.sqlQueries += sqlCost(prop, result);
          }
        }
        return result;
      };
    },
  });

  return { repository: proxy, inner, tracker };
}

async function createAuthedUser(app, repository, username = "alice", displayName = "Alice") {
  const passwordHash = await hashPassword("Pass1234567!");
  const user = await repository.createUser({ username, passwordHash, displayName });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: "Pass1234567!" },
  });
  const { token } = login.json();
  return { user, headers: { authorization: `Bearer ${token}` } };
}

function makeJsonTextResponse(text) {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-qc-1",
      object: "chat.completion",
      model: "deepseek-chat",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: text },
          finish_reason: "stop",
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

test("config & PostgresRepository: DB_POOL_MAX 可配置、校验非法值并安全回退默认值", async () => {
  const defaultCfg = readConfig({});
  assert.equal(defaultCfg.dbPoolMax, DEFAULT_DB_POOL_MAX);

  const customCfg = readConfig({ DB_POOL_MAX: "32" });
  assert.equal(customCfg.dbPoolMax, 32);

  assert.throws(() => readConfig({ DB_POOL_MAX: "0" }), /DB_POOL_MAX/);
  assert.throws(() => readConfig({ DB_POOL_MAX: "101" }), /DB_POOL_MAX/);
  assert.throws(() => readConfig({ DB_POOL_MAX: "not-a-number" }), /DB_POOL_MAX/);

  const repoDefault = new PostgresRepository("postgres://user:pass@127.0.0.1:5432/db");
  const repoCustom = new PostgresRepository("postgres://user:pass@127.0.0.1:5432/db", {
    poolMax: 28,
  });
  const repoFallback = new PostgresRepository("postgres://user:pass@127.0.0.1:5432/db", {
    poolMax: -1,
  });
  try {
    assert.equal(repoDefault.pool.options.max, DEFAULT_DB_POOL_MAX);
    assert.equal(repoCustom.pool.options.max, 28);
    assert.equal(repoFallback.pool.options.max, DEFAULT_DB_POOL_MAX);
  } finally {
    await Promise.all([repoDefault.close(), repoCustom.close(), repoFallback.close()]);
  }
});

test("PostgresRepository.getProfile 通过单次 SQL LEFT JOIN 读取资料与昵称", async () => {
  const repo = new PostgresRepository("postgres://user:pass@127.0.0.1:5432/db");
  const executedSql = [];
  const now = new Date("2026-12-28T00:00:00.000Z");

  // Intercept drizzle query execution through pg.Pool.query
  repo.pool.query = async (queryConfig) => {
    const text = typeof queryConfig === "string" ? queryConfig : queryConfig.text;
    executedSql.push(text);
    const values = [
      "00000000-0000-4000-8000-000000000001", // user_id
      "male", // sex
      28, // age
      175, // height_cm
      72, // weight_kg
      null, // body_fat_pct
      "moderate", // activity_level
      "cut", // goal
      -18, // goal_rate_pct
      "mifflin_st_jeor", // bmr_formula
      true, // training_day_carb_split
      2.0, // protein_g_per_kg
      0.75, // fat_g_per_kg
      null, // current_tdee_kcal
      null, // goal_changed_at
      "Asia/Shanghai", // timezone
      true, // onboarding_completed
      now, // created_at
      now, // updated_at
      "Alice Join", // users.display_name
    ];
    return {
      rows: [values],
      rowCount: 1,
      fields: [],
    };
  };

  try {
    const profile = await repo.getProfile("00000000-0000-4000-8000-000000000001");
    assert.equal(executedSql.length, 1, "getProfile 应仅执行 1 条 SQL 查询");
    assert.match(executedSql[0], /left join\s+"profiles"/i);
    assert.equal(profile.userId, "00000000-0000-4000-8000-000000000001");
    assert.equal(profile.displayName, "Alice Join");
    assert.equal(profile.goal, "cut");
    assert.equal(profile.createdAt, now.toISOString());
  } finally {
    await repo.close();
  }
});

test("GET /api/v1/today 合并查询后 <= 6 条 SQL（含周一跨周边界与多日餐食）", async () => {
  const { repository, tracker } = createInstrumentedRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  // 2026-12-28 is a Monday; yesterday (2026-12-27) is Sunday of the previous week.
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-27",
    dayType: "training",
    eventType: "normal",
    bufferKcal: 0,
  });
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-28",
    dayType: "rest",
    eventType: "feast",
    bufferKcal: 200,
  });
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-29",
    dayType: "training",
    eventType: "normal",
    bufferKcal: 0,
  });
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-30",
    dayType: "rest",
    eventType: "normal",
    bufferKcal: 0,
  });
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-31",
    dayType: "training",
    eventType: "normal",
    bufferKcal: 0,
  });

  await repository.createMeal(alice.user.id, {
    logDate: "2026-12-25",
    mealSlot: "lunch",
    title: "牛肉饭",
    source: "manual",
    confidence: "high",
    oilTier: "normal",
    rinsed: false,
    totalGrams: 400,
    kcal: 650,
    proteinG: 42,
    carbsG: 75,
    fatG: 18,
    items: [
      {
        name: "牛肉饭",
        state: "cooked_stirfried",
        weightBasis: "edible",
        grams: 400,
        kcal: 650,
        proteinG: 42,
        carbsG: 75,
        fatG: 18,
      },
    ],
  });
  await repository.createMeal(alice.user.id, {
    logDate: "2026-12-27",
    mealSlot: "dinner",
    title: "周日鸡胸沙拉",
    source: "manual",
    confidence: "high",
    oilTier: "light",
    rinsed: false,
    totalGrams: 550,
    kcal: 1850,
    proteinG: 145,
    carbsG: 205,
    fatG: 48,
    items: [
      {
        name: "鸡胸沙拉",
        state: "ready_to_eat",
        weightBasis: "edible",
        grams: 550,
        kcal: 1850,
        proteinG: 145,
        carbsG: 205,
        fatG: 48,
      },
    ],
  });
  await repository.createMeal(alice.user.id, {
    logDate: "2026-12-28",
    mealSlot: "breakfast",
    title: "周一燕麦蛋",
    source: "manual",
    confidence: "high",
    oilTier: "light",
    rinsed: false,
    totalGrams: 260,
    kcal: 380,
    proteinG: 24,
    carbsG: 45,
    fatG: 10,
    items: [
      {
        name: "燕麦蛋",
        state: "cooked_boiled",
        weightBasis: "edible",
        grams: 260,
        kcal: 380,
        proteinG: 24,
        carbsG: 45,
        fatG: 10,
      },
    ],
  });

  tracker.reset();
  tracker.enabled = true;
  const res = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-28",
    headers: alice.headers,
  });
  tracker.enabled = false;

  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.date, "2026-12-28");
  assert.equal(body.dayType, "rest");
  assert.equal(body.meals.length, 1);
  assert.equal(body.meals[0].title, "周一燕麦蛋");
  assert.equal(body.yesterdayMeals.length, 1);
  assert.equal(body.yesterdayMeals[0].title, "周日鸡胸沙拉");
  assert.equal(body.weekBudget.consumedKcal, 2880);
  assert.equal(
    body.yesterdayHandoff?.kind,
    "training_check",
    "周一应正确读取上周日排班并触发训练确认衔接",
  );

  assert.ok(
    tracker.sqlQueries <= 6,
    `GET /api/v1/today 应 <= 6 条 SQL，实际 ${tracker.sqlQueries}`,
  );
  assert.equal(tracker.calls.getProfile, 1);
  assert.equal(tracker.calls.listMealsByDate || 0, 0);
  assert.equal(tracker.calls.listMealsInRange, 1);
  assert.equal(tracker.calls.getWeeklySchedule || 0, 0);
  assert.equal(tracker.calls.listWeeklySchedules, 1);
  assert.equal(tracker.calls.getDayStatus || 0, 0);
  assert.equal(tracker.calls.getDayStatusesInRange, 1);

  await app.close();
});

test("POST /api/v1/today/handoff：flip_page 与 gentle_spread 均 <= 12 条 SQL 且输出语义一致", async () => {
  const { repository, tracker } = createInstrumentedRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository);

  // Seed excess meal on Sunday 2026-12-27 -> handoff on Monday 2026-12-28 (cross-week boundary)
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-27",
    dayType: "rest",
    eventType: "normal",
    bufferKcal: 0,
  });
  await repository.upsertWeeklySchedule(alice.user.id, {
    planDate: "2026-12-28",
    dayType: "training",
    eventType: "normal",
    bufferKcal: 0,
  });
  await repository.createMeal(alice.user.id, {
    logDate: "2026-12-27",
    mealSlot: "dinner",
    title: "火锅聚餐",
    source: "manual",
    confidence: "high",
    oilTier: "heavy",
    rinsed: false,
    totalGrams: 900,
    kcal: 2800,
    proteinG: 120,
    carbsG: 180,
    fatG: 165,
    items: [
      {
        name: "火锅",
        state: "cooked_boiled",
        weightBasis: "edible",
        grams: 900,
        kcal: 2800,
        proteinG: 120,
        carbsG: 180,
        fatG: 165,
      },
    ],
  });

  // 1. flip_page on 2026-12-28
  tracker.reset();
  tracker.enabled = true;
  const flipRes = await app.inject({
    method: "POST",
    url: "/api/v1/today/handoff",
    headers: alice.headers,
    payload: { date: "2026-12-28", action: "flip_page" },
  });
  tracker.enabled = false;

  assert.equal(flipRes.statusCode, 200);
  const flipBody = flipRes.json();
  assert.equal(flipBody.yesterdayHandoff, null);
  assert.equal(flipBody.activeRemediation, null);
  assert.equal((await repository.getDayStatus(alice.user.id, "2026-12-27")).dayStatus, "feast");
  assert.ok(tracker.sqlQueries <= 12, `flip_page 应 <= 12 条 SQL，实际 ${tracker.sqlQueries}`);
  assert.equal(tracker.calls.getProfile, 1);

  // 2. gentle_spread on 2026-12-30 after excess on 2026-12-29
  await repository.createMeal(alice.user.id, {
    logDate: "2026-12-29",
    mealSlot: "dinner",
    title: "烧烤大餐",
    source: "manual",
    confidence: "high",
    oilTier: "heavy",
    rinsed: false,
    totalGrams: 850,
    kcal: 2700,
    proteinG: 125,
    carbsG: 170,
    fatG: 155,
    items: [
      {
        name: "烧烤",
        state: "cooked_baked",
        weightBasis: "edible",
        grams: 850,
        kcal: 2700,
        proteinG: 125,
        carbsG: 170,
        fatG: 155,
      },
    ],
  });

  tracker.reset();
  tracker.enabled = true;
  const spreadRes = await app.inject({
    method: "POST",
    url: "/api/v1/today/handoff",
    headers: alice.headers,
    payload: { date: "2026-12-30", action: "gentle_spread" },
  });
  tracker.enabled = false;

  assert.equal(spreadRes.statusCode, 200);
  const spreadBody = spreadRes.json();
  assert.equal(spreadBody.yesterdayHandoff, null);
  assert.equal(spreadBody.activeRemediation?.optionCode, "B");
  assert.equal(spreadBody.activeRemediation?.remainingDays, 3);
  assert.ok(spreadBody.targets.remediationDeltaKcal < 0);
  assert.ok(tracker.sqlQueries <= 12, `gentle_spread 应 <= 12 条 SQL，实际 ${tracker.sqlQueries}`);
  assert.equal(tracker.calls.getProfile, 1);

  // Verify standalone GET /api/v1/today matches the handoff response identically
  const verifyToday = await app.inject({
    method: "GET",
    url: "/api/v1/today?date=2026-12-30",
    headers: alice.headers,
  });
  assert.equal(verifyToday.statusCode, 200);
  assert.deepEqual(verifyToday.json(), spreadBody);

  await app.close();
});

test("POST /api/v1/assistant/agent 模型调用前 <= 15 条 SQL 且仅 1 次 getProfile，同时保持多用户严格隔离", async () => {
  const { repository, tracker } = createInstrumentedRepository();
  let preLlmSnapshot = null;

  const fetchImpl = async () => {
    // Capture exact query metrics right before the LLM HTTP call starts
    preLlmSnapshot = {
      sqlQueries: tracker.sqlQueries,
      authQueries: tracker.authQueries,
      calls: { ...tracker.calls },
    };
    return makeJsonTextResponse("今天蛋白质摄入很稳，晚餐可以补点绿叶菜。");
  };

  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "alice_agent", "Alice");
  const bob = await createAuthedUser(app, repository, "bob_agent", "Bob");

  // Seed data for both Alice and Bob
  await repository.createMeal(alice.user.id, {
    logDate: "2026-12-27",
    mealSlot: "lunch",
    title: "Alice 昨日餐",
    source: "manual",
    confidence: "high",
    oilTier: "light",
    rinsed: false,
    totalGrams: 350,
    kcal: 550,
    proteinG: 40,
    carbsG: 60,
    fatG: 14,
    items: [
      {
        name: "鸡胸饭",
        state: "cooked_boiled",
        weightBasis: "edible",
        grams: 350,
        kcal: 550,
        proteinG: 40,
        carbsG: 60,
        fatG: 14,
      },
    ],
  });
  await repository.createMeal(bob.user.id, {
    logDate: "2026-12-27",
    mealSlot: "lunch",
    title: "Bob 私密餐",
    source: "manual",
    confidence: "high",
    oilTier: "heavy",
    rinsed: false,
    totalGrams: 600,
    kcal: 1200,
    proteinG: 50,
    carbsG: 100,
    fatG: 60,
    items: [
      {
        name: "烤肉",
        state: "cooked_baked",
        weightBasis: "edible",
        grams: 600,
        kcal: 1200,
        proteinG: 50,
        carbsG: 100,
        fatG: 60,
      },
    ],
  });
  await repository.createMealPlan(alice.user.id, {
    weekStartDate: "2026-12-28",
    title: "Alice 本周食谱",
    days: [],
    groceryList: [],
  });
  await repository.createMealPlan(bob.user.id, {
    weekStartDate: "2026-12-28",
    title: "Bob 私密食谱",
    days: [],
    groceryList: [],
  });

  // Verify listMealPlans with weekStartDates enforces strict user_id isolation
  const alicePlans = await repository.listMealPlans(alice.user.id, {
    weekStartDates: ["2026-12-28", "2027-01-04"],
  });
  assert.equal(alicePlans.length, 1);
  assert.equal(alicePlans[0].title, "Alice 本周食谱");
  assert.deepEqual(await repository.listMealPlans(alice.user.id, { weekStartDates: [] }), []);

  tracker.reset();
  tracker.enabled = true;
  const agentRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "帮我看看今天怎么吃",
      date: "2026-12-28",
      stream: false,
    },
  });
  tracker.enabled = false;

  assert.equal(agentRes.statusCode, 200);
  assert.ok(preLlmSnapshot, "应触发一次 LLM 调用并采集调用前查询快照");
  assert.ok(
    preLlmSnapshot.sqlQueries <= 15,
    `POST /api/v1/assistant/agent 模型调用前应 <= 15 条 SQL，实际 ${preLlmSnapshot.sqlQueries} (calls: ${JSON.stringify(preLlmSnapshot.calls)})`,
  );
  assert.equal(preLlmSnapshot.calls.getProfile, 1, "每轮对话应仅调用 1 次 getProfile");
  assert.equal(preLlmSnapshot.calls.listMealsInRange, 1, "应合并为 1 次 listMealsInRange");
  assert.equal(preLlmSnapshot.calls.listMealsByDate || 0, 0, "不应再单独调用 listMealsByDate");
  assert.equal(
    preLlmSnapshot.calls.getDayStatusesInRange,
    1,
    "应合并为 1 次 getDayStatusesInRange",
  );
  assert.equal(preLlmSnapshot.calls.listWeeklySchedules, 1, "应合并为 1 次 listWeeklySchedules");
  assert.equal(preLlmSnapshot.calls.listMealPlans, 1, "应合并为 1 次 listMealPlans");
  assert.equal(
    preLlmSnapshot.calls.getActiveRemediationPlan,
    1,
    "应合并为 1 次 getActiveRemediationPlan",
  );

  // Verify standalone trends and weekly-plan endpoints still work without preloaded bag
  const [trendRes, weekRes] = await Promise.all([
    app.inject({ method: "GET", url: "/api/v1/trend?days=20", headers: alice.headers }),
    app.inject({
      method: "GET",
      url: "/api/v1/plan/week?startDate=2026-12-28",
      headers: alice.headers,
    }),
  ]);
  assert.equal(trendRes.statusCode, 200);
  assert.equal(weekRes.statusCode, 200);
  assert.equal(weekRes.json().mealPlan?.title, "Alice 本周食谱");

  await app.close();
});
