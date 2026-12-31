import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.mjs";
import {
  DEFAULT_MEAL_PLANS_LIMIT,
  MAX_MEAL_PLANS_PER_USER,
  MemoryRepository,
  PostgresRepository,
  TEAM_FOODS_SEARCH_LIMIT,
  escapeLikePattern,
} from "../src/repository.mjs";
import { hashPassword } from "../src/security.mjs";

const baseConfig = {
  port: 0,
  host: "127.0.0.1",
  aiBaseURL: "https://mock-ai.internal/v1",
  aiKey: "test-ai-key",
  aiModel: "gpt-4o-mini",
  aiTimeoutMs: 5000,
  aiMaxConcurrent: 4,
  aiMaxQueue: 16,
  aiDailyLimit: 50,
  defaultTimezone: "Asia/Shanghai",
  vapidPublicKey: "BTestVapidKey",
  vapidPrivateKey: "test-private-key",
  vapidSubject: "mailto:test@example.com",
  trustProxy: false,
  corsOrigin: "",
};

async function createAuthedUser(app, repository, username = "phase2_bounds_user") {
  const passwordHash = await hashPassword("correct-horse-battery");
  const user = await repository.createUser({
    username,
    passwordHash,
    displayName: "测试用户",
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { username, password: "correct-horse-battery", deviceName: "Test" },
  });
  assert.equal(login.statusCode, 200);
  const { token } = login.json();
  return { user, token, headers: { authorization: `Bearer ${token}` } };
}

function makeMinimalMeal(index = 0) {
  return {
    mealSlot: "lunch",
    title: `均衡餐 ${index + 1}`,
    kcal: 450,
    proteinG: 35,
    carbsG: 45,
    fatG: 12,
    ingredients: [{ name: "鸡胸肉", edibleGrams: 150 }],
  };
}

function makeMinimalDay(dayOffset = 0, overrides = {}) {
  const day = String(21 + dayOffset).padStart(2, "0");
  return {
    planDate: `2026-12-${day}`,
    meals: [makeMinimalMeal(0)],
    ...overrides,
  };
}

function makeMinimalPlanPayload(overrides = {}) {
  return {
    weekStartDate: "2026-12-21",
    title: "标准周食谱",
    days: [makeMinimalDay(0)],
    ...overrides,
  };
}

function buildMultipartPayload({ fields = {}, file = null }) {
  const boundary = "----MealMeterPhase2BoundsBoundary";
  const chunks = [];
  for (const [key, val] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${val}\r\n`,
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

function buildMinimalValidJpeg() {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22,
    0xff, 0xd9,
  ]);
}

test("POST /api/v1/plan/recipes/save & PATCH /grocery reject oversized arrays and strings with HTTP 400 VALIDATION_ERROR", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, "plan_bounds_alice");

  // 1. days > 7
  const tooManyDays = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({
      days: Array.from({ length: 8 }, (_, idx) => makeMinimalDay(idx % 7)),
    }),
  });
  assert.equal(tooManyDays.statusCode, 400);
  assert.equal(tooManyDays.json().code, "VALIDATION_ERROR");

  // 2. meals per day > 8
  const tooManyMeals = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({
      days: [makeMinimalDay(0, { meals: Array.from({ length: 9 }, (_, i) => makeMinimalMeal(i)) })],
    }),
  });
  assert.equal(tooManyMeals.statusCode, 400);
  assert.equal(tooManyMeals.json().code, "VALIDATION_ERROR");

  // 3. ingredients per meal > 30
  const tooManyIngredients = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({
      days: [
        makeMinimalDay(0, {
          meals: [
            {
              ...makeMinimalMeal(0),
              ingredients: Array.from({ length: 31 }, (_, i) => ({
                name: `食材${i}`,
                edibleGrams: 50,
              })),
            },
          ],
        }),
      ],
    }),
  });
  assert.equal(tooManyIngredients.statusCode, 400);
  assert.equal(tooManyIngredients.json().code, "VALIDATION_ERROR");

  // 4. groceryList > 200
  const tooManyGrocery = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({
      groceryList: Array.from({ length: 201 }, (_, i) => ({
        id: `g_${i}`,
        name: `食材${i}`,
        category: "veg",
        categoryLabel: "蔬菜",
        edibleGrams: 100,
        purchaseGrams: 120,
      })),
    }),
  });
  assert.equal(tooManyGrocery.statusCode, 400);
  assert.equal(tooManyGrocery.json().code, "VALIDATION_ERROR");

  // 5. usedInDays > 7
  const tooManyUsedInDays = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({
      groceryList: [
        {
          id: "g_1",
          name: "鸡胸肉",
          category: "protein",
          categoryLabel: "蛋白",
          edibleGrams: 150,
          purchaseGrams: 150,
          usedInDays: [
            "2026-12-21",
            "2026-12-22",
            "2026-12-23",
            "2026-12-24",
            "2026-12-25",
            "2026-12-26",
            "2026-12-27",
            "2026-12-28",
          ],
        },
      ],
    }),
  });
  assert.equal(tooManyUsedInDays.statusCode, 400);
  assert.equal(tooManyUsedInDays.json().code, "VALIDATION_ERROR");

  // 6. dislikes > 12 items and dislike string > 40 chars
  const tooManyDislikes = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({
      preferences: {
        dislikes: Array.from({ length: 13 }, (_, i) => `忌口${i}`),
      },
    }),
  });
  assert.equal(tooManyDislikes.statusCode, 400);
  assert.equal(tooManyDislikes.json().code, "VALIDATION_ERROR");

  const tooLongDislike = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({
      preferences: {
        dislikes: ["忌".repeat(41)],
      },
    }),
  });
  assert.equal(tooLongDislike.statusCode, 400);
  assert.equal(tooLongDislike.json().code, "VALIDATION_ERROR");

  // 7. Valid save succeeds, then PATCH /grocery rejects items > 200
  const validSave = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload(),
  });
  assert.equal(validSave.statusCode, 201);
  const plan = validSave.json().mealPlan;

  const oversizedGroceryPatch = await app.inject({
    method: "PATCH",
    url: `/api/v1/plan/recipes/${plan.id}/grocery`,
    headers: alice.headers,
    payload: {
      items: Array.from({ length: 201 }, (_, i) => ({ id: `g_${i}`, checked: true })),
    },
  });
  assert.equal(oversizedGroceryPatch.statusCode, 400);
  assert.equal(oversizedGroceryPatch.json().code, "VALIDATION_ERROR");

  const validPatch = await app.inject({
    method: "PATCH",
    url: `/api/v1/plan/recipes/${plan.id}/grocery`,
    headers: alice.headers,
    payload: {
      items: [{ id: plan.groceryList[0].id, checked: true }],
    },
  });
  assert.equal(validPatch.statusCode, 200);
  assert.equal(validPatch.json().mealPlan.groceryList[0].checked, true);

  await app.close();
});

test("Seven remaining Phase 2 write routes validate via parseWithSchema and preserve multipart /assistant/agent", async () => {
  const repository = new MemoryRepository();
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: "收到，已为你分析。" } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  const app = await buildApp({ config: baseConfig, repository, fetchImpl, logger: false });
  const alice = await createAuthedUser(app, repository, "phase2_seven_routes");

  // 1. POST /api/v1/foods/team
  const badTeamFood = await app.inject({
    method: "POST",
    url: "/api/v1/foods/team",
    headers: alice.headers,
    payload: { name: "超长".repeat(120), kcalPer100g: 100 },
  });
  assert.equal(badTeamFood.statusCode, 400);
  assert.equal(badTeamFood.json().code, "VALIDATION_ERROR");

  const goodTeamFood = await app.inject({
    method: "POST",
    url: "/api/v1/foods/team",
    headers: alice.headers,
    payload: {
      name: "低脂酸奶",
      kcalPer100g: 60,
      proteinPer100g: 4,
      carbsPer100g: 7,
      fatPer100g: 1.5,
    },
  });
  assert.equal(goodTeamFood.statusCode, 201);
  const foodId = goodTeamFood.json().food.id;

  // 2. PATCH /api/v1/foods/team/:id
  const badPatchFood = await app.inject({
    method: "PATCH",
    url: `/api/v1/foods/team/${foodId}`,
    headers: alice.headers,
    payload: { servingSizeG: 99999 },
  });
  assert.equal(badPatchFood.statusCode, 400);
  assert.equal(badPatchFood.json().code, "VALIDATION_ERROR");

  // 3. POST /api/v1/templates
  const badTemplate = await app.inject({
    method: "POST",
    url: "/api/v1/templates",
    headers: alice.headers,
    payload: {
      name: "超大模板",
      mealSlot: "lunch",
      items: Array.from({ length: 31 }, (_, i) => ({
        name: `食材${i}`,
        state: "ready_to_eat",
        grams: 100,
        kcal: 100,
        proteinG: 10,
        carbsG: 10,
        fatG: 2,
      })),
    },
  });
  assert.equal(badTemplate.statusCode, 400);
  assert.equal(badTemplate.json().code, "VALIDATION_ERROR");

  // 4. POST /api/v1/plan/generate-recipes
  const badGenRecipes = await app.inject({
    method: "POST",
    url: "/api/v1/plan/generate-recipes",
    headers: alice.headers,
    payload: {
      daysCount: 10,
      dislikes: ["太长了".repeat(20)],
    },
  });
  assert.equal(badGenRecipes.statusCode, 400);
  assert.equal(badGenRecipes.json().code, "VALIDATION_ERROR");

  // 5. POST /api/v1/places/saved
  const badPlace = await app.inject({
    method: "POST",
    url: "/api/v1/places/saved",
    headers: alice.headers,
    payload: {
      poiId: "B001",
      name: "测试门店",
      lat: 123,
      lng: 121.47,
    },
  });
  assert.equal(badPlace.statusCode, 400);
  assert.equal(badPlace.json().code, "VALIDATION_ERROR");

  const goodPlace = await app.inject({
    method: "POST",
    url: "/api/v1/places/saved",
    headers: alice.headers,
    payload: {
      poiId: "B001",
      name: "轻食门店",
      lat: 31.23,
      lng: 121.47,
    },
  });
  assert.equal(goodPlace.statusCode, 201);

  // 6. POST /api/v1/places/:poiId/dishes
  const badDish = await app.inject({
    method: "POST",
    url: "/api/v1/places/B001/dishes",
    headers: alice.headers,
    payload: {
      name: "鸡胸碗",
      grams: 6000,
      kcal: 400,
      proteinG: 40,
      carbsG: 30,
      fatG: 10,
    },
  });
  assert.equal(badDish.statusCode, 400);
  assert.equal(badDish.json().code, "VALIDATION_ERROR");

  // 7. POST /api/v1/assistant/agent (JSON validation + multipart preservation)
  const badAgentJson = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: alice.headers,
    payload: {
      message: "你好",
      lat: 999,
      stream: false,
    },
  });
  assert.equal(badAgentJson.statusCode, 400);
  assert.equal(badAgentJson.json().code, "VALIDATION_ERROR");

  const badAgentMultipart = buildMultipartPayload({
    fields: { message: "a".repeat(2001), stream: "false" },
  });
  const badAgentMpRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice.headers, ...badAgentMultipart.headers },
    payload: badAgentMultipart.payload,
  });
  assert.equal(badAgentMpRes.statusCode, 400);
  assert.equal(badAgentMpRes.json().code, "VALIDATION_ERROR");

  const validAgentMultipart = buildMultipartPayload({
    fields: {
      message: "帮我看看这顿饭",
      date: "2026-12-21",
      mealSlot: "lunch",
      rinsed: "true",
      lat: "31.23",
      lng: "121.47",
      stream: "false",
    },
    file: {
      field: "image",
      filename: "meal.jpg",
      mime: "image/jpeg",
      buffer: buildMinimalValidJpeg(),
    },
  });
  const validAgentMpRes = await app.inject({
    method: "POST",
    url: "/api/v1/assistant/agent",
    headers: { ...alice.headers, ...validAgentMultipart.headers },
    payload: validAgentMultipart.payload,
  });
  assert.equal(validAgentMpRes.statusCode, 200);

  await app.close();
});

test("GET /api/v1/foods/search caps q at 100 chars, treats %, _, \\ literally, and PostgresRepository pushes SQL filtering + limit", async () => {
  assert.equal(escapeLikePattern("100%_raw\\mix"), "100\\%\\_raw\\\\mix");

  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, "food_search_bounds");

  // Create a normal custom food and one with literal % and _
  await repository.createTeamFood(alice.user.id, {
    name: "普通鸡胸肉",
    brand: "农场",
    state: "raw",
    kcalPer100g: 115,
    proteinPer100g: 24,
    carbsPer100g: 0,
    fatPer100g: 2,
  });
  await repository.createTeamFood(alice.user.id, {
    name: "100%_纯燕麦",
    brand: "Oat_Co",
    state: "ready_to_eat",
    kcalPer100g: 360,
    proteinPer100g: 12,
    carbsPer100g: 60,
    fatPer100g: 7,
  });

  // q > 100 chars rejected with 400
  const longQueryRes = await app.inject({
    method: "GET",
    url: `/api/v1/foods/search?q=${encodeURIComponent("a".repeat(101))}`,
    headers: alice.headers,
  });
  assert.equal(longQueryRes.statusCode, 400);
  assert.equal(longQueryRes.json().code, "VALIDATION_ERROR");

  // Wildcard '%' only matches food literally containing '%'
  const pctRes = await app.inject({
    method: "GET",
    url: `/api/v1/foods/search?q=${encodeURIComponent("%")}`,
    headers: alice.headers,
  });
  assert.equal(pctRes.statusCode, 200);
  assert.deepEqual(
    pctRes.json().foods.map((f) => f.name),
    ["100%_纯燕麦"],
  );

  // Wildcard '_' only matches food literally containing '_' (never acts as empty query)
  const underscoreRes = await app.inject({
    method: "GET",
    url: `/api/v1/foods/search?q=${encodeURIComponent("_")}`,
    headers: alice.headers,
  });
  assert.equal(underscoreRes.statusCode, 200);
  assert.deepEqual(
    underscoreRes.json().foods.map((f) => f.name),
    ["100%_纯燕麦"],
  );

  // Verify PostgresRepository.searchFoods SQL escapes %, _, \ and filters + limits team_foods
  const capturedQueries = [];
  const mockPgRepo = Object.create(PostgresRepository.prototype);
  mockPgRepo.pool = {
    async query(sqlText, params) {
      capturedQueries.push({ sqlText, params });
      return { rows: [] };
    },
  };
  mockPgRepo.listYieldFactors = async () => [];

  await mockPgRepo.searchFoods("user-1", { q: "100%_raw\\x", state: "raw", limit: 15 });
  assert.equal(capturedQueries.length, 2);

  const teamQuery = capturedQueries.find((q) => q.sqlText.includes("FROM team_foods"));
  assert.ok(teamQuery, "team_foods should be queried with SQL filtering");
  assert.match(teamQuery.sqlText, /ILIKE \$\d+ ESCAPE '\\'/);
  assert.match(teamQuery.sqlText, /LIMIT \$\d+/);
  assert.ok(teamQuery.params.includes("%100\\%\\_raw\\\\x%"));
  assert.ok(teamQuery.params.includes(TEAM_FOODS_SEARCH_LIMIT));

  const canonicalQuery = capturedQueries.find((q) => q.sqlText.includes("FROM canonical_foods"));
  assert.ok(canonicalQuery, "canonical_foods should be queried with escaped ILIKE");
  assert.match(canonicalQuery.sqlText, /ILIKE \$2 ESCAPE '\\'/);
  assert.equal(canonicalQuery.params[1], "%100\\%\\_raw\\\\x%");

  await app.close();
});

test("Per-user meal plan cap (50) returns HTTP 422 and listMealPlans enforces row limits", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, "plan_cap_alice");
  const bob = await createAuthedUser(app, repository, "plan_cap_bob");

  for (let i = 0; i < MAX_MEAL_PLANS_PER_USER; i += 1) {
    await repository.createMealPlan(alice.user.id, {
      weekStartDate: "2026-12-21",
      title: `方案 ${i + 1}`,
      days: [makeMinimalDay(0)],
      groceryList: [],
    });
  }

  // 51st plan rejected via repository with 422
  await assert.rejects(
    () =>
      repository.createMealPlan(alice.user.id, {
        weekStartDate: "2026-12-21",
        title: "第 51 个方案",
        days: [makeMinimalDay(0)],
        groceryList: [],
      }),
    (err) => err.statusCode === 422 && err.code === "MEAL_PLAN_LIMIT_EXCEEDED",
  );

  // 51st plan rejected via HTTP route with 422
  const overCapRes = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: alice.headers,
    payload: makeMinimalPlanPayload({ title: "第 51 个方案" }),
  });
  assert.equal(overCapRes.statusCode, 422);

  // Bob is unaffected by Alice's cap
  const bobRes = await app.inject({
    method: "POST",
    url: "/api/v1/plan/recipes/save",
    headers: bob.headers,
    payload: makeMinimalPlanPayload({ title: "Bob 方案" }),
  });
  assert.equal(bobRes.statusCode, 201);

  // listMealPlans enforces default and explicit limits
  const defaultList = await repository.listMealPlans(alice.user.id);
  assert.equal(defaultList.length, DEFAULT_MEAL_PLANS_LIMIT);
  const limitedList = await repository.listMealPlans(alice.user.id, { limit: 10 });
  assert.equal(limitedList.length, 10);

  await app.close();
});

test("GET /api/v1/export enforces stricter per-route rate limit (5 req/min -> 6th returns 429)", async () => {
  const repository = new MemoryRepository();
  const app = await buildApp({ config: baseConfig, repository, logger: false });
  const alice = await createAuthedUser(app, repository, "export_rl_alice");

  for (let i = 0; i < 5; i += 1) {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/export",
      headers: alice.headers,
    });
    assert.equal(res.statusCode, 200, `Export call #${i + 1} should succeed`);
  }

  const sixth = await app.inject({
    method: "GET",
    url: "/api/v1/export",
    headers: alice.headers,
  });
  assert.equal(sixth.statusCode, 429);

  await app.close();
});
